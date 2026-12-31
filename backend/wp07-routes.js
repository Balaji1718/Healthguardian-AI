import { randomUUID } from "node:crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

export const LEASE_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days (OAD-001 / DEC-034)

// Canonical metric IDs & units aligned with frontend/src/services/firebase/repositories.ts (WP07-R003)
export const METRIC_FIELDS = [
  ["weightKg", "weight", "kg"],
  ["sleepHours", "sleep", "h"],
  ["waterGlasses", "water", "glasses"],
  ["exerciseMinutes", "exercise", "min"],
  ["bloodGlucose", "glucose", ""],
  ["systolicBP", "systolicBP", "mmHg"],
  ["diastolicBP", "diastolicBP", "mmHg"],
];

const METRIC_BOUNDS = {
  sleepHours: [0, 24],
  waterGlasses: [0, 30],
  exerciseMinutes: [0, 600],
  weightKg: [20, 400],
  systolicBP: [60, 260],
  diastolicBP: [30, 200],
  bloodGlucose: [1, 900],
};

const VALID_GLUCOSE_UNITS = new Set(["", "mg/dL", "mmol/L"]);
const VALID_GLUCOSE_CONTEXTS = new Set(["fasting", "nonfasting", "unknown"]);

function isValidCivilDate(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function todayCivilInTimezone(timeZone, nowMs) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC" }).format(
      new Date(nowMs),
    );
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

const NULLABLE_NUMBER_FIELDS = new Set(Object.keys(METRIC_BOUNDS));

const NULLABLE_STRING_FIELDS = new Set([
  "exerciseType",
  "foodQuality",
  "bloodGlucoseUnit",
  "glucoseContext",
  "notes",
]);

const ALLOWED_PAYLOAD_KEYS = new Set([
  ...NULLABLE_NUMBER_FIELDS,
  ...NULLABLE_STRING_FIELDS,
  "symptoms",
  "tags",
  "wellbeing",
  "customValues",
  "fieldProvenance",
  "source",
  "verificationStatus",
]);

const VALID_TRACKER_KINDS = new Set([
  "number",
  "duration",
  "boolean",
  "rating",
  "categorical",
  "text",
]);

function sanitizeCustomValuesMap(rawMap) {
  if (rawMap === null) {
    return {
      ok: false,
      error: "Clear customValues per trackerId using { [trackerId]: null }.",
    };
  }
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
    return { ok: false, error: "Invalid customValues map." };
  }
  const entries = Object.entries(rawMap);
  if (entries.length > 30) {
    return { ok: false, error: "Too many customValues entries." };
  }
  const out = {};
  for (const [trackerId, rawEntry] of entries) {
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(trackerId)) {
      return { ok: false, error: `Invalid custom tracker ID: ${trackerId}` };
    }
    if (rawEntry === null) {
      out[trackerId] = null;
      continue;
    }
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      return { ok: false, error: `Invalid customValue entry for ${trackerId}` };
    }
    const kind = rawEntry.valueKind;
    const defVer = rawEntry.definitionVersion;
    if (!VALID_TRACKER_KINDS.has(kind) || !Number.isInteger(defVer) || defVer < 1) {
      return { ok: false, error: `Invalid valueKind or definitionVersion for ${trackerId}` };
    }
    const numVal = rawEntry.numericValue ?? null;
    const boolVal = rawEntry.booleanValue ?? null;
    const textVal = rawEntry.valueText ?? null;
    const unitVal = rawEntry.unit ?? null;
    if (unitVal !== null && (typeof unitVal !== "string" || unitVal.length > 24)) {
      return { ok: false, error: `Invalid unit for ${trackerId}` };
    }

    // Strict per-valueKind coherence (WP10-R003)
    if (kind === "number" || kind === "rating") {
      if (typeof numVal !== "number" || !Number.isFinite(numVal) || boolVal !== null || textVal !== null) {
        return { ok: false, error: `Invalid ${kind} payload for ${trackerId}` };
      }
    } else if (kind === "duration") {
      if (
        typeof numVal !== "number" ||
        !Number.isFinite(numVal) ||
        numVal < 0 ||
        numVal > 1440 ||
        boolVal !== null ||
        textVal !== null
      ) {
        return { ok: false, error: `Invalid duration payload for ${trackerId}` };
      }
    } else if (kind === "boolean") {
      if (typeof boolVal !== "boolean" || numVal !== null || textVal !== null) {
        return { ok: false, error: `Invalid boolean payload for ${trackerId}` };
      }
    } else if (kind === "categorical" || kind === "text") {
      if (
        typeof textVal !== "string" ||
        textVal.trim().length < 1 ||
        textVal.trim().length > 500 ||
        numVal !== null ||
        boolVal !== null
      ) {
        return { ok: false, error: `Invalid ${kind} payload for ${trackerId}` };
      }
    }

    out[trackerId] = {
      valueKind: kind,
      definitionVersion: defVer,
      numericValue: numVal,
      booleanValue: boolVal,
      valueText: typeof textVal === "string" ? textVal.trim() : null,
      unit: unitVal,
    };
  }
  return { ok: true, value: out };
}

function validateAndSanitizePayload(rawPayload) {
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    return { ok: false, error: "Payload must be a plain object." };
  }
  const sanitized = {};
  for (const [key, val] of Object.entries(rawPayload)) {
    if (!ALLOWED_PAYLOAD_KEYS.has(key)) {
      return { ok: false, error: `Disallowed payload field: ${key}` };
    }
    if (val === undefined) continue;

    if (NULLABLE_NUMBER_FIELDS.has(key)) {
      if (val !== null) {
        if (typeof val !== "number" || !Number.isFinite(val)) {
          return { ok: false, error: `Invalid numeric field: ${key}` };
        }
        const [min, max] = METRIC_BOUNDS[key];
        if (val < min || val > max) {
          return { ok: false, error: `Out-of-range numeric field: ${key}` };
        }
      }
      sanitized[key] = val;
    } else if (NULLABLE_STRING_FIELDS.has(key)) {
      if (val !== null && (typeof val !== "string" || val.length > 2000)) {
        return { ok: false, error: `Invalid string field: ${key}` };
      }
      if (key === "bloodGlucoseUnit" && val !== null && !VALID_GLUCOSE_UNITS.has(val)) {
        return { ok: false, error: "Invalid bloodGlucoseUnit enum." };
      }
      if (key === "glucoseContext" && val !== null && !VALID_GLUCOSE_CONTEXTS.has(val)) {
        return { ok: false, error: "Invalid glucoseContext enum." };
      }
      sanitized[key] = val;
    } else if (key === "symptoms" || key === "tags") {
      if (
        val !== null &&
        (!Array.isArray(val) || val.some((s) => typeof s !== "string" || s.length > 120))
      ) {
        return { ok: false, error: `Invalid ${key} array.` };
      }
      sanitized[key] = val;
    } else if (key === "wellbeing") {
      if (val !== null && typeof val !== "number" && typeof val !== "string") {
        return { ok: false, error: "Invalid wellbeing field." };
      }
      sanitized[key] = val;
    } else if (key === "source" || key === "verificationStatus") {
      if (typeof val !== "string" || val.length > 40) {
        return { ok: false, error: `Invalid ${key} field.` };
      }
      sanitized[key] = val;
    } else if (key === "customValues") {
      const cvCheck = sanitizeCustomValuesMap(val);
      if (!cvCheck.ok) {
        return { ok: false, error: cvCheck.error };
      }
      sanitized.customValues = cvCheck.value;
    } else if (key === "fieldProvenance") {
      if (val !== null && (typeof val !== "object" || Array.isArray(val))) {
        return { ok: false, error: `Invalid object field: ${key}` };
      }
      sanitized[key] = val;
    }
  }

  const hasSys = "systolicBP" in sanitized;
  const hasDia = "diastolicBP" in sanitized;
  if (hasSys || hasDia) {
    const sys = sanitized.systolicBP;
    const dia = sanitized.diastolicBP;
    if (sys === null && dia === null) {
      // Explicit paired null clear is valid
    } else if (typeof sys === "number" && typeof dia === "number") {
      if (sys <= dia) {
        return { ok: false, error: "Systolic BP must be greater than diastolic BP." };
      }
    } else {
      return {
        ok: false,
        error: "Both systolicBP and diastolicBP must be provided together or cleared together.",
      };
    }
  }

  return { ok: true, payload: sanitized };
}

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

export function registerWp07Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());

  async function requireAuth(req, res) {
    const token = parseBearerToken(req);
    if (!token) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to synchronize health data.");
      return null;
    }
    if (!getAdmin() && !deps.verifyIdToken) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Sync authentication is unavailable.");
      return null;
    }
    const user = await verifyToken(token);
    if (!user?.uid) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
      return null;
    }
    const db = getDb();
    if (!db) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Sync database is unavailable.");
      return null;
    }
    return { uid: user.uid, db };
  }

  // DEC-034: Issue server-owned sync lease (never trusts client clocks)
  targetApp.post("/api/sync/session-lease", async (req, res) => {
    try {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const nowMs = nowMsFn();
      const leaseId = `lease_${randomUUID()}`;
      const lifecycleRef = db.doc(`users/${uid}/lifecycleState/main`);
      const leaseRef = db.doc(`users/${uid}/syncLeases/${leaseId}`);

      const outcome = await db.runTransaction(async (tx) => {
        const lcSnap = await tx.get(lifecycleRef);
        if (!lcSnap.exists) {
          return { ok: false, status: 409, code: "LIFECYCLE_UNINITIALIZED" };
        }
        const lc = lcSnap.data() || {};
        if (lc.deletionState !== "none") {
          return { ok: false, status: 409, code: "DELETION_IN_PROGRESS" };
        }
        const dataGeneration = typeof lc.dataGeneration === "number" ? lc.dataGeneration : 1;
        const lease = {
          leaseId,
          uid,
          serverIssuedAtMs: nowMs,
          serverIssuedAt: new Date(nowMs).toISOString(),
          dataGeneration,
          expiresAtMs: nowMs + LEASE_TTL_MS,
          expiresAt: new Date(nowMs + LEASE_TTL_MS).toISOString(),
        };
        tx.set(leaseRef, lease);
        return { ok: true, lease };
      });

      if (!outcome.ok) {
        return sendSafeError(res, outcome.status, outcome.code, "Cannot issue sync lease.");
      }
      safeLog("info", "sync_lease_issued", { uid, leaseId, dataGeneration: outcome.lease.dataGeneration });
      return res.status(200).json({ ok: true, lease: outcome.lease });
    } catch (err) {
      safeLog("error", "sync_lease_failed", { code: err?.code || "SYNC_LEASE_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Sync lease issuance failed.");
    }
  });

  // DEC-034: Transactional offline/online check-in commit with lease, receipt, generation & tombstone guards
  targetApp.post("/api/sync/commit-checkin", async (req, res) => {
    try {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const body = req.body ?? {};

      const operationId = typeof body.operationId === "string" ? body.operationId.trim() : "";
      const syncLeaseId = typeof body.syncLeaseId === "string" ? body.syncLeaseId.trim() : "";
      const day = typeof body.day === "string" ? body.day.trim() : "";
      const occurrenceId =
        typeof body.occurrenceId === "string" && body.occurrenceId.trim()
          ? body.occurrenceId.trim()
          : null;
      const baseGeneration = Number(body.baseGeneration);
      const timezone =
        typeof body.recordedTimezone === "string" && body.recordedTimezone.trim()
          ? body.recordedTimezone.trim().slice(0, 64)
          : "Asia/Kolkata";
      const baseFieldValues =
        body.baseFieldValues && typeof body.baseFieldValues === "object"
          ? body.baseFieldValues
          : null;

      const nowMs = nowMsFn();
      const payloadCheck = validateAndSanitizePayload(body.payload);
      if (
        !/^[A-Za-z0-9_-]{8,80}$/.test(operationId) ||
        !/^[A-Za-z0-9_-]{8,80}$/.test(syncLeaseId) ||
        !isValidCivilDate(day) ||
        day > todayCivilInTimezone(timezone, nowMs) ||
        (occurrenceId !== null && !/^[A-Za-z0-9_-]{1,40}$/.test(occurrenceId)) ||
        !Number.isInteger(baseGeneration) ||
        !payloadCheck.ok
      ) {
        return sendSafeError(
          res,
          400,
          "INVALID_SYNC_REQUEST",
          !isValidCivilDate(day)
            ? "Invalid calendar date."
            : day > todayCivilInTimezone(timezone, nowMs)
              ? "Future-dated health observations are not allowed."
              : payloadCheck.ok
                ? "Invalid sync commit payload."
                : payloadCheck.error,
        );
      }

      const payload = payloadCheck.payload;
      const entityKey = `checkin_${day}`;
      const nowIso = new Date(nowMs).toISOString();
      const civilDateTs = Timestamp.fromDate(new Date(`${day}T00:00:00.000Z`));

      const lifecycleRef = db.doc(`users/${uid}/lifecycleState/main`);
      const leaseRef = db.doc(`users/${uid}/syncLeases/${syncLeaseId}`);
      const receiptRef = db.doc(`users/${uid}/operationReceipts/${operationId}`);
      const tombstoneRef = db.doc(`users/${uid}/tombstones/${entityKey}`);
      const checkinRef = db.doc(`users/${uid}/dailyCheckins/${day}`);

      const result = await db.runTransaction(async (tx) => {
        // 1. All reads MUST precede all writes in Firestore transactions
        const [lcSnap, leaseSnap, receiptSnap, tombstoneSnap, checkinSnap] = await Promise.all([
          tx.get(lifecycleRef),
          tx.get(leaseRef),
          tx.get(receiptRef),
          tx.get(tombstoneRef),
          tx.get(checkinRef),
        ]);

        // 2. Durable idempotency receipt lookup FIRST (TC-SYNC-08)
        if (receiptSnap.exists) {
          const existingReceipt = receiptSnap.data();
          if (existingReceipt.syncLeaseId && existingReceipt.syncLeaseId !== syncLeaseId) {
            return {
              ok: false,
              status: 409,
              code: "IMMUTABLE_LEASE_VIOLATION",
              reviewStatus: "expired_review",
            };
          }
          return { ok: true, idempotent: true, receipt: existingReceipt };
        }

        // 3. Lifecycle & active deletion guard
        if (!lcSnap.exists) {
          return {
            ok: false,
            status: 409,
            code: "LIFECYCLE_UNINITIALIZED",
            reviewStatus: "expired_review",
          };
        }
        const lc = lcSnap.data() || {};
        if (lc.deletionState !== "none") {
          return {
            ok: false,
            status: 409,
            code: "DELETION_IN_PROGRESS",
            reviewStatus: "expired_review",
          };
        }

        // 4. Exact server dataGeneration match (TC-SYNC-04, TC-SYNC-05)
        const serverGen = typeof lc.dataGeneration === "number" ? lc.dataGeneration : 1;
        if (baseGeneration !== serverGen) {
          return {
            ok: false,
            status: 409,
            code: "STALE_GENERATION",
            reviewStatus: "expired_review",
          };
        }

        // 5. Server-issued lease, minAcceptedTime, and expiresAtMs checks (WP07-R002 / TC-SYNC-01/03/06)
        if (!leaseSnap.exists) {
          return {
            ok: false,
            status: 409,
            code: "EXPIRED_OFFLINE_OP",
            reviewStatus: "expired_review",
          };
        }
        const lease = leaseSnap.data() || {};
        const leaseIssuedMs =
          typeof lease.serverIssuedAtMs === "number"
            ? lease.serverIssuedAtMs
            : Date.parse(String(lease.serverIssuedAt || 0));
        const leaseExpiresMs =
          typeof lease.expiresAtMs === "number"
            ? lease.expiresAtMs
            : Date.parse(String(lease.expiresAt || 0));
        const minAcceptedMs =
          typeof lc.minAcceptedTimeMs === "number"
            ? lc.minAcceptedTimeMs
            : Date.parse(String(lc.minAcceptedTime || 0));

        if (
          !Number.isFinite(leaseIssuedMs) ||
          !Number.isFinite(leaseExpiresMs) ||
          nowMs > leaseExpiresMs ||
          (Number.isFinite(minAcceptedMs) && leaseIssuedMs < minAcceptedMs)
        ) {
          return {
            ok: false,
            status: 409,
            code: "EXPIRED_OFFLINE_OP",
            reviewStatus: "expired_review",
          };
        }

        // 6. Individual deletion tombstone guard (TC-SYNC-07)
        if (tombstoneSnap.exists) {
          const tomb = tombstoneSnap.data() || {};
          const deletedAtMs =
            typeof tomb.deletedAtMs === "number"
              ? tomb.deletedAtMs
              : Date.parse(String(tomb.deletedAt || 0));
          if (tomb.deletedInGeneration === baseGeneration && deletedAtMs > leaseIssuedMs) {
            return {
              ok: false,
              status: 409,
              code: "STALE_AFTER_DELETE",
              reviewStatus: "expired_review",
            };
          }
        }

        // 7. Field-level conflict check when baseFieldValues is provided
        const existingCheckin = checkinSnap.exists ? checkinSnap.data() || {} : null;
        if (existingCheckin && baseFieldValues) {
          const conflictingFields = [];
          for (const [k, nextVal] of Object.entries(payload)) {
            if (
              k in baseFieldValues &&
              existingCheckin[k] !== baseFieldValues[k] &&
              existingCheckin[k] !== nextVal
            ) {
              conflictingFields.push(k);
            }
          }
          if (conflictingFields.length > 0) {
            return {
              ok: false,
              status: 409,
              code: "CONFLICT_DETECTED",
              reviewStatus: "expired_review",
              conflictingFields,
            };
          }
        }

        const nextRevision =
          existingCheckin && typeof existingCheckin.revision === "number"
            ? existingCheckin.revision + 1
            : 1;

        // Merge per-field provenance without overwriting untouched report-verified fields (WP-08)
        const mergedProvenance = {
          ...(existingCheckin?.fieldProvenance && typeof existingCheckin.fieldProvenance === "object"
            ? existingCheckin.fieldProvenance
            : {}),
          ...(payload.fieldProvenance && typeof payload.fieldProvenance === "object"
            ? payload.fieldProvenance
            : {}),
        };
        const provSource =
          typeof payload.source === "string" ? payload.source : "manual";
        const provStatus =
          typeof payload.verificationStatus === "string"
            ? payload.verificationStatus
            : "user_verified";
        for (const [k, val] of Object.entries(payload)) {
          if (k === "fieldProvenance" || k === "source" || k === "verificationStatus" || k === "tags") continue;
          if (val === null) {
            delete mergedProvenance[k];
          } else if (!(payload.fieldProvenance && k in payload.fieldProvenance)) {
            mergedProvenance[k] = {
              source: provSource,
              verificationStatus: provStatus,
              updatedAt: nowIso,
            };
          }
        }

        const nextDoc = {
          ...(existingCheckin || {}),
          ...payload,
          date: civilDateTs,
          dateCivil: day,
          recordedTimezone: existingCheckin?.recordedTimezone || timezone,
          revision: nextRevision,
          lastOperationId: operationId,
          schemaVersion: 2,
          dataGeneration: serverGen,
          createdAt: existingCheckin?.createdAt || nowIso,
          updatedAt: nowIso,
        };
        // Strip metadata-only fields so dailyCheckins/{day} strictly matches firestore.rules (WP08-R003)
        delete nextDoc.source;
        delete nextDoc.verificationStatus;
        delete nextDoc.tags;
        if (Object.keys(mergedProvenance).length > 0) {
          nextDoc.fieldProvenance = mergedProvenance;
        } else {
          delete nextDoc.fieldProvenance;
        }
        // Merge customValues per trackerId (WP-10: explicit null clears one tracker without wiping others)
        if (payload.customValues === null) {
          delete nextDoc.customValues;
        } else if (payload.customValues && typeof payload.customValues === "object") {
          const mergedCustom = {
            ...(existingCheckin?.customValues && typeof existingCheckin.customValues === "object"
              ? existingCheckin.customValues
              : {}),
          };
          for (const [tId, entry] of Object.entries(payload.customValues)) {
            if (entry === null) {
              delete mergedCustom[tId];
            } else {
              mergedCustom[tId] = { ...entry, updatedAt: nowIso };
            }
          }
          if (Object.keys(mergedCustom).length > 0) {
            nextDoc.customValues = mergedCustom;
          } else {
            delete nextDoc.customValues;
          }
        }
        // Explicit null metric/optional fields remove stale values from dailyCheckins (WP07-R002)
        for (const [k, val] of Object.entries(payload)) {
          if (val === null) {
            delete nextDoc[k];
          }
        }
        tx.set(checkinRef, nextDoc);

        // Sync or purge linked custom tracker healthRecords atomically (WP-10 / FR-008)
        if (payload.customValues && typeof payload.customValues === "object") {
          for (const [tId, entry] of Object.entries(payload.customValues)) {
            const customRecId = occurrenceId
              ? `${day}_custom_${tId}_${occurrenceId}`
              : `${day}_custom_${tId}`;
            const customRecRef = db.doc(`users/${uid}/healthRecords/${customRecId}`);
            if (entry === null) {
              tx.delete(customRecRef);
            } else {
              tx.set(customRecRef, {
                metric: `custom:${tId}`,
                ...(occurrenceId ? { occurrenceId } : {}),
                definitionVersion: entry.definitionVersion,
                valueKind: entry.valueKind,
                numericValue: entry.numericValue ?? null,
                ...(entry.booleanValue != null ? { booleanValue: entry.booleanValue } : {}),
                ...(entry.valueText != null ? { valueText: entry.valueText } : {}),
                ...(entry.unit ? { unit: entry.unit } : {}),
                sourceType: "daily_checkin",
                sourceId: day,
                userVerified: true,
                recordedAt: civilDateTs,
                recordedCivilDate: day,
                recordedTimezone: nextDoc.recordedTimezone,
                schemaVersion: 2,
                dataGeneration: serverGen,
                createdAt: nowIso,
              });
            }
          }
        }

        // Sync or purge linked metric healthRecords atomically (WP07-R002, WP07-R003, WP07-R005, WP-08 FR-019)
        for (const [field, metric, defaultUnit] of METRIC_FIELDS) {
          if (!(field in payload)) continue;
          const val = payload[field];
          const recId = occurrenceId ? `${day}_${metric}_${occurrenceId}` : `${day}_${metric}`;
          const recRef = db.doc(`users/${uid}/healthRecords/${recId}`);
          if (val === null) {
            tx.delete(recRef);
          } else if (typeof val === "number" && Number.isFinite(val)) {
            const unit =
              metric === "glucose" ? String(payload.bloodGlucoseUnit || "") : defaultUnit;
            tx.set(recRef, {
              metric,
              ...(occurrenceId ? { occurrenceId } : {}),
              numericValue: val,
              unit,
              sourceType: "daily_checkin",
              ...(metric === "glucose" && {
                glucoseContext: payload.glucoseContext ?? "unknown",
              }),
              sourceId: day,
              userVerified: true,
              recordedAt: civilDateTs,
              recordedCivilDate: day,
              recordedTimezone: nextDoc.recordedTimezone,
              schemaVersion: 2,
              dataGeneration: serverGen,
              createdAt: nowIso,
            });
          }
        }

        const receipt = {
          operationId,
          entityType: "checkin",
          entityKey,
          committedRevision: nextRevision,
          dataGeneration: serverGen,
          syncLeaseId,
          committedAtMs: nowMs,
          committedAt: nowIso,
          expiresAtMs: nowMs + LEASE_TTL_MS,
        };
        tx.set(receiptRef, receipt);

        return { ok: true, idempotent: false, receipt };
      });

      if (!result.ok) {
        return res.status(result.status).json({
          ok: false,
          code: result.code,
          status: result.reviewStatus,
          conflictingFields: result.conflictingFields || [],
        });
      }

      safeLog("info", "sync_checkin_committed", {
        uid,
        operationId,
        idempotent: result.idempotent,
      });
      return res.status(200).json({
        ok: true,
        status: "confirmed",
        idempotent: result.idempotent,
        receipt: result.receipt,
      });
    } catch (err) {
      safeLog("error", "sync_commit_failed", { code: err?.code || "SYNC_COMMIT_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Sync commit failed.");
    }
  });

  // DEC-034: Server-controlled entity deletion with durable tombstone & atomic healthRecords cleanup (WP07-R004)
  targetApp.post("/api/sync/delete-entity", async (req, res) => {
    try {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const body = req.body ?? {};
      const day = typeof body.day === "string" ? body.day.trim() : "";
      const operationId =
        typeof body.operationId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(body.operationId)
          ? body.operationId
          : `del_${randomUUID()}`;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return sendSafeError(res, 400, "INVALID_REQUEST", "Valid day (YYYY-MM-DD) is required.");
      }

      const entityKey = `checkin_${day}`;
      const nowMs = nowMsFn();
      const lifecycleRef = db.doc(`users/${uid}/lifecycleState/main`);
      const checkinRef = db.doc(`users/${uid}/dailyCheckins/${day}`);
      const tombstoneRef = db.doc(`users/${uid}/tombstones/${entityKey}`);

      const outcome = await db.runTransaction(async (tx) => {
        const dayRecordsQuery = db
          .collection(`users/${uid}/healthRecords`)
          .where("sourceId", "==", day);
        const [lcSnap, dayRecordsSnap] = await Promise.all([
          tx.get(lifecycleRef),
          tx.get(dayRecordsQuery),
        ]);
        if (!lcSnap.exists) {
          return { ok: false, status: 409, code: "LIFECYCLE_UNINITIALIZED" };
        }
        const lc = lcSnap.data() || {};
        if (lc.deletionState !== "none") {
          return { ok: false, status: 409, code: "DELETION_IN_PROGRESS" };
        }
        const gen = typeof lc.dataGeneration === "number" ? lc.dataGeneration : 1;

        tx.delete(checkinRef);
        for (const [, metric] of METRIC_FIELDS) {
          tx.delete(db.doc(`users/${uid}/healthRecords/${day}_${metric}`));
        }
        for (const recDoc of dayRecordsSnap.docs) {
          if (recDoc.data()?.sourceType === "daily_checkin") {
            tx.delete(recDoc.ref);
          }
        }
        tx.set(tombstoneRef, {
          entityKey,
          entityType: "checkin",
          deletedAtMs: nowMs,
          deletedAt: new Date(nowMs).toISOString(),
          deletedInGeneration: gen,
          deletedByOpId: operationId,
          expiresAtMs: nowMs + LEASE_TTL_MS,
        });
        return { ok: true };
      });

      if (!outcome.ok) {
        return sendSafeError(res, outcome.status, outcome.code, "Cannot delete entity during active lifecycle restriction.");
      }

      safeLog("info", "sync_entity_tombstoned", { uid, entityKey, operationId });
      return res.status(200).json({ ok: true, entityKey, operationId });
    } catch (err) {
      safeLog("error", "sync_delete_failed", { code: err?.code || "SYNC_DELETE_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Entity deletion failed.");
    }
  });
}
