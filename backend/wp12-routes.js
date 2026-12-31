import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

const VALID_FLAGS = new Set(["normal", "high", "low", "abnormal", "unknown"]);
const MAX_CONFIRMED_ROWS = 200;

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

function formatCivilDateInTz(date, timeZone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "Asia/Kolkata" }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function toJsDate(val, fallbackMs) {
  if (!val) return new Date(fallbackMs);
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? new Date(fallbackMs) : val;
  if (typeof val.toDate === "function") {
    const d = val.toDate();
    return Number.isNaN(d.getTime()) ? new Date(fallbackMs) : d;
  }
  if (typeof val === "object" && typeof val.seconds === "number") {
    return new Date(val.seconds * 1000);
  }
  if (typeof val === "string" || typeof val === "number") {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? new Date(fallbackMs) : d;
  }
  return new Date(fallbackMs);
}

function validateConfirmedRows(rawRows) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: "At least one verified result row is required." };
  }
  if (rawRows.length > MAX_CONFIRMED_ROWS) {
    return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `At most ${MAX_CONFIRMED_ROWS} result rows are allowed per report.` };
  }
  const normalized = [];
  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row || typeof row !== "object") {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} is invalid.` };
    }
    if (row.userVerified !== true) {
      return { ok: false, code: "UNVERIFIED_ROW", status: 400, error: `Row ${i + 1} must be explicitly userVerified.` };
    }
    const testName = typeof row.testName === "string" ? row.testName.trim() : "";
    if (!testName || testName.length > 120) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} testName must be 1–120 characters.` };
    }
    const rawValue =
      typeof row.resultValue === "string"
        ? row.resultValue
        : typeof row.value === "string"
          ? row.value
          : "";
    const resultValue = rawValue.trim();
    if (!resultValue || resultValue.length > 80) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} resultValue must be 1–80 characters.` };
    }
    const numericValue =
      row.numericValue === null || row.numericValue === undefined
        ? null
        : typeof row.numericValue === "number" && Number.isFinite(row.numericValue)
          ? row.numericValue
          : NaN;
    if (Number.isNaN(numericValue)) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} numericValue must be finite or null.` };
    }
    const unit = typeof row.unit === "string" ? row.unit.trim() : "";
    if (unit.length > 30) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} unit must be <= 30 characters.` };
    }
    const referenceLow =
      row.referenceLow === null || row.referenceLow === undefined
        ? null
        : typeof row.referenceLow === "number" && Number.isFinite(row.referenceLow)
          ? row.referenceLow
          : NaN;
    const referenceHigh =
      row.referenceHigh === null || row.referenceHigh === undefined
        ? null
        : typeof row.referenceHigh === "number" && Number.isFinite(row.referenceHigh)
          ? row.referenceHigh
          : NaN;
    if (Number.isNaN(referenceLow) || Number.isNaN(referenceHigh)) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} reference bounds must be finite or null.` };
    }
    const referenceText = typeof row.referenceText === "string" ? row.referenceText.trim().slice(0, 160) : "";
    const flag = typeof row.flag === "string" && row.flag ? row.flag : "unknown";
    if (!VALID_FLAGS.has(flag)) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} has invalid flag '${flag}'.` };
    }
    const sourcePage =
      row.sourcePage === undefined || row.sourcePage === null
        ? 1
        : typeof row.sourcePage === "number" && Number.isInteger(row.sourcePage) && row.sourcePage >= 1
          ? row.sourcePage
          : 0;
    if (sourcePage < 1) {
      return { ok: false, code: "INVALID_REPORT_RESULTS", status: 400, error: `Row ${i + 1} sourcePage must be >= 1.` };
    }
    normalized.push({
      testName,
      resultValue,
      numericValue,
      unit,
      referenceLow,
      referenceHigh,
      referenceText,
      flag,
      sourcePage,
      userEdited: Boolean(row.userEdited),
      userVerified: true,
    });
  }
  return { ok: true, rows: normalized };
}

class RouteHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function registerWp12Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());

  async function authenticate(req, res) {
    const token = parseBearerToken(req);
    if (!token) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to manage medical reports.");
      return null;
    }
    if (!getAdmin() && !deps.verifyIdToken) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Report service is unavailable.");
      return null;
    }
    const user = await verifyToken(token);
    if (!user?.uid) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
      return null;
    }
    const db = getDb();
    if (!db) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Report database is unavailable.");
      return null;
    }
    const reportId = typeof req.params?.reportId === "string" ? req.params.reportId.trim() : "";
    if (!reportId || reportId.length > 128 || reportId.includes("/")) {
      sendSafeError(res, 400, "INVALID_REPORT_ID", "Invalid report ID.");
      return null;
    }
    return { uid: user.uid, db, reportId };
  }

  targetApp.post("/api/reports/:reportId/confirm", async (req, res) => {
    try {
      const authCtx = await authenticate(req, res);
      if (!authCtx) return;
      const { uid, db, reportId } = authCtx;

      const validation = validateConfirmedRows(req.body?.results);
      if (!validation.ok) {
        return sendSafeError(res, validation.status, validation.code, validation.error);
      }

      const nowMs = nowMsFn();
      const nowTs = Timestamp.fromMillis(nowMs);
      const lcRef = db.doc(`users/${uid}/lifecycleState/main`);
      const profileRef = db.doc(`users/${uid}/profile/main`);
      const reportRef = db.doc(`users/${uid}/medicalReports/${reportId}`);
      const resultsColRef = db.collection(`users/${uid}/medicalReports/${reportId}/results`);
      const linkedHrQuery = db
        .collection(`users/${uid}/healthRecords`)
        .where("sourceType", "==", "medical_report")
        .where("sourceId", "==", reportId);

      const outcome = await db.runTransaction(async (tx) => {
        // All reads before writes
        const [lcSnap, profileSnap, reportSnap, existingResultsSnap, existingHrSnap] =
          await Promise.all([
            tx.get(lcRef),
            tx.get(profileRef),
            tx.get(reportRef),
            tx.get(resultsColRef),
            tx.get(linkedHrQuery),
          ]);

        if (!lcSnap.exists) {
          throw new RouteHttpError(
            409,
            "LIFECYCLE_UNINITIALIZED",
            "Account lifecycle state is not initialized.",
          );
        }
        if (lcSnap.data()?.deletionState !== "none") {
          throw new RouteHttpError(
            409,
            "DELETION_IN_PROGRESS",
            "Cannot verify reports while account deletion or wipe is active.",
          );
        }
        if (!reportSnap.exists) {
          throw new RouteHttpError(404, "REPORT_NOT_FOUND", "Medical report not found.");
        }

        const report = reportSnap.data() || {};
        const wasVerified = report.verificationStatus === "verified";
        const dataGeneration =
          typeof lcSnap.data()?.dataGeneration === "number" ? lcSnap.data().dataGeneration : 1;
        const tz =
          profileSnap.exists && typeof profileSnap.data()?.timezone === "string"
            ? profileSnap.data().timezone
            : "Asia/Kolkata";
        const recordedAtDate = toJsDate(report.reportDate, nowMs);
        const recordedAtTs = Timestamp.fromDate(recordedAtDate);
        const recordedCivilDate = formatCivilDateInTz(recordedAtDate, tz);

        const existingResultCreatedAt = new Map();
        for (const d of existingResultsSnap.docs) {
          existingResultCreatedAt.set(d.id, d.data()?.createdAt || nowTs);
        }
        const existingHrCreatedAt = new Map();
        for (const d of existingHrSnap.docs) {
          existingHrCreatedAt.set(d.id, d.data()?.createdAt || nowTs);
        }

        const keepResultIds = new Set();
        const keepHrIds = new Set();

        for (let i = 0; i < validation.rows.length; i++) {
          const row = validation.rows[i];
          const rowId = `row-${i}`;
          const hrId = `${reportId}_${rowId}`;
          keepResultIds.add(rowId);
          keepHrIds.add(hrId);

          const refRangeDisplay =
            row.referenceLow != null && row.referenceHigh != null
              ? `${row.referenceLow} - ${row.referenceHigh}`
              : row.referenceText || "";

          tx.set(resultsColRef.doc(rowId), {
            testName: row.testName,
            value: row.resultValue,
            resultValue: row.resultValue,
            numericValue: row.numericValue,
            unit: row.unit,
            referenceLow: row.referenceLow,
            referenceHigh: row.referenceHigh,
            referenceText: row.referenceText,
            referenceRange: refRangeDisplay,
            flag: row.flag,
            sourcePage: row.sourcePage,
            userVerified: true,
            verified: true,
            userEdited: row.userEdited,
            verifiedAt: nowTs,
            schemaVersion: 2,
            dataGeneration,
            createdAt: existingResultCreatedAt.get(rowId) || nowTs,
          });

          tx.set(db.doc(`users/${uid}/healthRecords/${hrId}`), {
            metric: row.testName,
            valueKind: row.numericValue !== null ? "number" : "text",
            numericValue: row.numericValue,
            valueText: row.resultValue,
            unit: row.unit,
            referenceLow: row.referenceLow,
            referenceHigh: row.referenceHigh,
            referenceText: row.referenceText,
            flag: row.flag,
            sourceType: "medical_report",
            sourceId: reportId,
            sourceName: typeof report.reportTitle === "string" ? report.reportTitle : "Medical Report",
            sourcePage: row.sourcePage,
            userVerified: true,
            recordedAt: recordedAtTs,
            recordedCivilDate,
            recordedTimezone: tz,
            schemaVersion: 2,
            dataGeneration,
            createdAt: existingHrCreatedAt.get(hrId) || nowTs,
          });
        }

        // Remove stale rows & stale canonical healthRecords when re-verifying with fewer rows
        for (const d of existingResultsSnap.docs) {
          if (!keepResultIds.has(d.id)) {
            tx.delete(d.ref);
          }
        }
        for (const d of existingHrSnap.docs) {
          if (!keepHrIds.has(d.id)) {
            tx.delete(d.ref);
          }
        }

        tx.update(reportRef, {
          verificationStatus: "verified",
          verifiedAt: nowTs,
          schemaVersion: 2,
          dataGeneration,
        });

        return {
          reverified: wasVerified,
          rowCount: validation.rows.length,
        };
      });

      safeLog("info", "wp12_report_confirmed", {
        uid,
        reportId,
        reverified: outcome.reverified,
        rowCount: outcome.rowCount,
      });
      return res.json({ ok: true, reportId, ...outcome });
    } catch (err) {
      if (err instanceof RouteHttpError) {
        return sendSafeError(res, err.status, err.code, err.message);
      }
      safeLog("error", "wp12_report_confirm_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return sendSafeError(res, 500, "INTERNAL_ERROR", "Failed to confirm report results.");
    }
  });

  targetApp.post("/api/reports/:reportId/delete", async (req, res) => {
    try {
      const authCtx = await authenticate(req, res);
      if (!authCtx) return;
      const { uid, db, reportId } = authCtx;

      const nowMs = nowMsFn();
      const nowIso = new Date(nowMs).toISOString();
      const lcRef = db.doc(`users/${uid}/lifecycleState/main`);
      const reportRef = db.doc(`users/${uid}/medicalReports/${reportId}`);
      const resultsColRef = db.collection(`users/${uid}/medicalReports/${reportId}/results`);
      const linkedHrQuery = db
        .collection(`users/${uid}/healthRecords`)
        .where("sourceType", "==", "medical_report")
        .where("sourceId", "==", reportId);
      const tombstoneRef = db.doc(`users/${uid}/tombstones/report_${reportId}`);

      const outcome = await db.runTransaction(async (tx) => {
        const [lcSnap, reportSnap, resultsSnap, hrSnap] = await Promise.all([
          tx.get(lcRef),
          tx.get(reportRef),
          tx.get(resultsColRef),
          tx.get(linkedHrQuery),
        ]);

        if (!lcSnap.exists) {
          throw new RouteHttpError(
            409,
            "LIFECYCLE_UNINITIALIZED",
            "Account lifecycle state is not initialized.",
          );
        }
        if (lcSnap.data()?.deletionState !== "none") {
          throw new RouteHttpError(
            409,
            "DELETION_IN_PROGRESS",
            "Cannot delete report while account deletion or wipe is active.",
          );
        }

        const dataGeneration =
          typeof lcSnap.data()?.dataGeneration === "number" ? lcSnap.data().dataGeneration : 1;

        for (const d of resultsSnap.docs) {
          tx.delete(d.ref);
        }
        for (const d of hrSnap.docs) {
          tx.delete(d.ref);
        }
        if (reportSnap.exists) {
          tx.delete(reportRef);
        }
        tx.set(tombstoneRef, {
          entityType: "medical_report",
          entityId: reportId,
          deletedInGeneration: dataGeneration,
          deletedAtMs: nowMs,
          deletedAt: nowIso,
        });

        return {
          deletedReport: reportSnap.exists,
          deletedResults: resultsSnap.size,
          deletedHealthRecords: hrSnap.size,
        };
      });

      safeLog("info", "wp12_report_deleted", {
        uid,
        reportId,
        ...outcome,
      });
      return res.json({ ok: true, reportId, ...outcome });
    } catch (err) {
      if (err instanceof RouteHttpError) {
        return sendSafeError(res, err.status, err.code, err.message);
      }
      safeLog("error", "wp12_report_delete_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return sendSafeError(res, 500, "INTERNAL_ERROR", "Failed to delete medical report.");
    }
  });
}
