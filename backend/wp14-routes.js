import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

const require = createRequire(import.meta.url);
const express = require("express");

const ARCHIVE_FORMAT_VERSION = "2.0";
const VALID_MODES = new Set(["merge_missing", "overwrite_matching"]);
const MAX_RESTORE_OPS = 12_000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isSafeDocId(id) {
  return typeof id === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(id) && id !== "." && id !== "..";
}

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalJson(item));
  }
  if (value && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v !== undefined) {
        sorted[key] = canonicalJson(v);
      }
    }
    return sorted;
  }
  return value;
}

function computePayloadSha256(collections) {
  return createHash("sha256")
    .update(JSON.stringify(canonicalJson(collections)))
    .digest("hex");
}

function serializeFirestoreValue(val) {
  if (val === null || val === undefined) return val;
  if (val instanceof Timestamp) {
    return { __hgType: "timestamp", iso: val.toDate().toISOString() };
  }
  if (typeof val === "object" && typeof val.toDate === "function") {
    return { __hgType: "timestamp", iso: val.toDate().toISOString() };
  }
  if (val instanceof Date) {
    return { __hgType: "timestamp", iso: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map((item) => serializeFirestoreValue(item));
  }
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

function deserializeFirestoreValue(val) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map((item) => deserializeFirestoreValue(item));
  }
  if (typeof val === "object") {
    if (val.__hgType === "timestamp" && typeof val.iso === "string") {
      const d = new Date(val.iso);
      return Number.isNaN(d.getTime()) ? val.iso : Timestamp.fromDate(d);
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      if (v !== undefined) out[k] = deserializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

function validateIncomingArchive(rawArchive) {
  if (!rawArchive || typeof rawArchive !== "object") {
    return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Archive must be an object." };
  }
  if (rawArchive.archiveFormatVersion !== ARCHIVE_FORMAT_VERSION) {
    return {
      ok: false,
      code: "UNSUPPORTED_ARCHIVE_VERSION",
      error: `Unsupported archive format version: ${String(rawArchive.archiveFormatVersion ?? "unknown")}.`,
    };
  }
  if (rawArchive.schemaVersion !== 2 || !rawArchive.collections || typeof rawArchive.collections !== "object") {
    return {
      ok: false,
      code: "INVALID_ARCHIVE_SCHEMA",
      error: "Archive must specify schemaVersion 2 and collections.",
    };
  }
  const cols = rawArchive.collections;
  for (const key of [
    "trackerDefinitions",
    "dailyCheckins",
    "healthRecords",
    "medicalReports",
    "goals",
    "notifications",
    "supportRequests",
  ]) {
    if (!Array.isArray(cols[key])) {
      return {
        ok: false,
        code: "INVALID_ARCHIVE_SCHEMA",
        error: `Archive collection '${key}' must be an array.`,
      };
    }
  }
  const expected = typeof rawArchive.payloadSha256 === "string" ? rawArchive.payloadSha256 : "";
  if (!/^[0-9a-f]{64}$/i.test(expected)) {
    return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Missing valid payloadSha256." };
  }
  const actual = computePayloadSha256(cols);
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    return {
      ok: false,
      code: "CHECKSUM_MISMATCH",
      error: "Archive payloadSha256 mismatch; archive may be corrupted or tampered with.",
    };
  }
  return { ok: true, archive: rawArchive };
}

function buildRestoreOperations(uid, cols, dataGeneration) {
  const ops = [];

  const pushOp = (path, data) => {
    ops.push({ path, data });
    if (ops.length > MAX_RESTORE_OPS) {
      return false;
    }
    return true;
  };

  const withGen = (rawObj) => {
    const clean = deserializeFirestoreValue(rawObj);
    if (!clean || typeof clean !== "object" || Array.isArray(clean)) return {};
    const copy = { ...clean };
    delete copy.id;
    copy.schemaVersion = 2;
    copy.dataGeneration = dataGeneration;
    return copy;
  };

  if (cols.profile !== null && cols.profile !== undefined) {
    if (typeof cols.profile !== "object" || Array.isArray(cols.profile)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Archive profile must be an object or null." };
    }
    if (!pushOp(`users/${uid}/profile/main`, withGen(cols.profile))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
  }
  if (cols.healthProfile !== null && cols.healthProfile !== undefined) {
    if (typeof cols.healthProfile !== "object" || Array.isArray(cols.healthProfile)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Archive healthProfile must be an object or null." };
    }
    if (!pushOp(`users/${uid}/healthProfile/main`, withGen(cols.healthProfile))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
  }

  for (const td of cols.trackerDefinitions) {
    if (!td || typeof td !== "object" || Array.isArray(td) || !isSafeDocId(td.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid trackerDefinition document ID." };
    }
    const versions = Array.isArray(td.versions) ? td.versions : [];
    const tdCopy = { ...td };
    delete tdCopy.versions;
    if (!pushOp(`users/${uid}/trackerDefinitions/${td.id}`, withGen(tdCopy))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
    for (const v of versions) {
      if (!v || typeof v !== "object" || Array.isArray(v) || !isSafeDocId(v.id)) {
        return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid trackerVersion document ID." };
      }
      if (!pushOp(`users/${uid}/trackerDefinitions/${td.id}/versions/${v.id}`, withGen(v))) {
        return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
      }
    }
  }

  for (const c of cols.dailyCheckins) {
    if (!c || typeof c !== "object" || Array.isArray(c) || !isSafeDocId(c.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid dailyCheckin document ID." };
    }
    if (!pushOp(`users/${uid}/dailyCheckins/${c.id}`, withGen(c))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
  }

  for (const hr of cols.healthRecords) {
    if (!hr || typeof hr !== "object" || Array.isArray(hr) || !isSafeDocId(hr.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid healthRecord document ID." };
    }
    if (!pushOp(`users/${uid}/healthRecords/${hr.id}`, withGen(hr))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
  }

  for (const rep of cols.medicalReports) {
    if (!rep || typeof rep !== "object" || Array.isArray(rep) || !isSafeDocId(rep.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid medicalReport document ID." };
    }
    const results = Array.isArray(rep.results) ? rep.results : [];
    const repCopy = { ...rep };
    delete repCopy.results;
    if (!pushOp(`users/${uid}/medicalReports/${rep.id}`, withGen(repCopy))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
    for (const r of results) {
      if (!r || typeof r !== "object" || Array.isArray(r) || !isSafeDocId(r.id)) {
        return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid medicalReport result document ID." };
      }
      if (!pushOp(`users/${uid}/medicalReports/${rep.id}/results/${r.id}`, withGen(r))) {
        return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
      }
    }
  }

  for (const g of cols.goals) {
    if (!g || typeof g !== "object" || Array.isArray(g) || !isSafeDocId(g.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid goal document ID." };
    }
    const scheduleVersions = Array.isArray(g.scheduleVersions) ? g.scheduleVersions : [];
    const periodLogs = Array.isArray(g.periodLogs) ? g.periodLogs : [];
    const gCopy = { ...g };
    delete gCopy.scheduleVersions;
    delete gCopy.periodLogs;
    if (!pushOp(`users/${uid}/goals/${g.id}`, withGen(gCopy))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
    for (const sv of scheduleVersions) {
      if (!sv || typeof sv !== "object" || Array.isArray(sv) || !isSafeDocId(sv.id)) {
        return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid goal scheduleVersion document ID." };
      }
      if (!pushOp(`users/${uid}/goals/${g.id}/scheduleVersions/${sv.id}`, withGen(sv))) {
        return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
      }
    }
    for (const pl of periodLogs) {
      if (!pl || typeof pl !== "object" || Array.isArray(pl) || !isSafeDocId(pl.id)) {
        return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid goal periodLog document ID." };
      }
      if (!pushOp(`users/${uid}/goals/${g.id}/periodLogs/${pl.id}`, withGen(pl))) {
        return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
      }
    }
  }

  for (const n of cols.notifications) {
    if (!n || typeof n !== "object" || Array.isArray(n) || !isSafeDocId(n.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid notification document ID." };
    }
    if (!pushOp(`users/${uid}/notifications/${n.id}`, withGen(n))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
  }

  for (const s of cols.supportRequests) {
    if (!s || typeof s !== "object" || Array.isArray(s) || !isSafeDocId(s.id)) {
      return { ok: false, code: "INVALID_ARCHIVE_SCHEMA", error: "Invalid supportRequest document ID." };
    }
    if (!pushOp(`users/${uid}/supportRequests/${s.id}`, withGen(s))) {
      return { ok: false, code: "ARCHIVE_TOO_LARGE", error: `Restore exceeds max ${MAX_RESTORE_OPS} operations.` };
    }
  }

  return { ok: true, ops };
}

export function registerWp14Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());

  targetApp.use("/api/backup/restore", express.json({ limit: "10mb" }));

  async function authenticateAndCheckLifecycle(req, res) {
    const token = parseBearerToken(req);
    if (!token) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to export or restore backups.");
      return null;
    }
    if (!getAdmin() && !deps.verifyIdToken) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Backup service is unavailable.");
      return null;
    }
    const user = await verifyToken(token);
    if (!user?.uid) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
      return null;
    }
    const db = getDb();
    if (!db) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Backup database is unavailable.");
      return null;
    }
    const lcSnap = await db.doc(`users/${user.uid}/lifecycleState/main`).get();
    if (!lcSnap.exists) {
      sendSafeError(
        res,
        409,
        "LIFECYCLE_UNINITIALIZED",
        "Account lifecycle state is not initialized.",
      );
      return null;
    }
    if (lcSnap.data()?.deletionState !== "none") {
      sendSafeError(
        res,
        409,
        "DELETION_IN_PROGRESS",
        "Cannot export or restore backups while account deletion or wipe is active.",
      );
      return null;
    }
    const dataGeneration =
      typeof lcSnap.data()?.dataGeneration === "number" ? lcSnap.data().dataGeneration : 1;
    return { uid: user.uid, db, dataGeneration };
  }

  // Bounded canonical v2 export (up to 2,000 check-ins, 5,000 healthRecords, 500 reports/goals/notifications)
  targetApp.get("/api/backup/export", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;

      const [
        profileSnap,
        healthSnap,
        trackersSnap,
        checkinsSnap,
        hrSnap,
        reportsSnap,
        goalsSnap,
        notifSnap,
        supportSnap,
      ] = await Promise.all([
        db.doc(`users/${uid}/profile/main`).get(),
        db.doc(`users/${uid}/healthProfile/main`).get(),
        db.collection(`users/${uid}/trackerDefinitions`).limit(201).get(),
        db.collection(`users/${uid}/dailyCheckins`).orderBy("date", "desc").limit(2001).get(),
        db.collection(`users/${uid}/healthRecords`).limit(5001).get(),
        db.collection(`users/${uid}/medicalReports`).limit(501).get(),
        db.collection(`users/${uid}/goals`).limit(501).get(),
        db.collection(`users/${uid}/notifications`).limit(501).get(),
        db.collection(`users/${uid}/supportRequests`).limit(201).get(),
      ]);

      const truncatedCollections = [];
      const sliceAndTrack = (snap, max, name) => {
        if (snap.docs.length > max) {
          truncatedCollections.push(name);
          return snap.docs.slice(0, max);
        }
        return snap.docs;
      };

      const trackerDocs = sliceAndTrack(trackersSnap, 200, "trackerDefinitions");
      const checkinDocs = sliceAndTrack(checkinsSnap, 2000, "dailyCheckins");
      const hrDocs = sliceAndTrack(hrSnap, 5000, "healthRecords");
      const reportDocs = sliceAndTrack(reportsSnap, 500, "medicalReports");
      const goalDocs = sliceAndTrack(goalsSnap, 500, "goals");
      const notifDocs = sliceAndTrack(notifSnap, 500, "notifications");
      const supportDocs = sliceAndTrack(supportSnap, 200, "supportRequests");

      const trackerDefinitions = await Promise.all(
        trackerDocs.map(async (d) => {
          const vSnap = await d.ref.collection("versions").get();
          return {
            id: d.id,
            ...serializeFirestoreValue(d.data()),
            versions: vSnap.docs.map((vd) => ({ id: vd.id, ...serializeFirestoreValue(vd.data()) })),
          };
        }),
      );

      const medicalReports = await Promise.all(
        reportDocs.map(async (d) => {
          const rSnap = await d.ref.collection("results").get();
          return {
            id: d.id,
            ...serializeFirestoreValue(d.data()),
            results: rSnap.docs.map((rd) => ({ id: rd.id, ...serializeFirestoreValue(rd.data()) })),
          };
        }),
      );

      const goals = await Promise.all(
        goalDocs.map(async (d) => {
          const [svSnap, plSnap] = await Promise.all([
            d.ref.collection("scheduleVersions").get(),
            d.ref.collection("periodLogs").get(),
          ]);
          return {
            id: d.id,
            ...serializeFirestoreValue(d.data()),
            scheduleVersions: svSnap.docs.map((sv) => ({
              id: sv.id,
              ...serializeFirestoreValue(sv.data()),
            })),
            periodLogs: plSnap.docs.map((pl) => ({
              id: pl.id,
              ...serializeFirestoreValue(pl.data()),
            })),
          };
        }),
      );

      const collections = {
        profile: profileSnap.exists ? serializeFirestoreValue(profileSnap.data()) : null,
        healthProfile: healthSnap.exists ? serializeFirestoreValue(healthSnap.data()) : null,
        trackerDefinitions,
        dailyCheckins: checkinDocs.map((d) => ({
          id: d.id,
          ...serializeFirestoreValue(d.data()),
        })),
        healthRecords: hrDocs.map((d) => ({
          id: d.id,
          ...serializeFirestoreValue(d.data()),
        })),
        medicalReports,
        goals,
        notifications: notifDocs.map((d) => ({
          id: d.id,
          ...serializeFirestoreValue(d.data()),
        })),
        supportRequests: supportDocs.map((d) => ({
          id: d.id,
          ...serializeFirestoreValue(d.data()),
        })),
      };

      const recordCounts = {
        profile: collections.profile ? 1 : 0,
        healthProfile: collections.healthProfile ? 1 : 0,
        trackerDefinitions: collections.trackerDefinitions.length,
        dailyCheckins: collections.dailyCheckins.length,
        healthRecords: collections.healthRecords.length,
        medicalReports: collections.medicalReports.length,
        goals: collections.goals.length,
        notifications: collections.notifications.length,
        supportRequests: collections.supportRequests.length,
      };

      const archive = {
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        schemaVersion: 2,
        exportedAt: new Date(nowMsFn()).toISOString(),
        sourceUidHint: uid,
        includesDocuments: false,
        recordCounts,
        payloadSha256: computePayloadSha256(collections),
        collections,
      };

      safeLog("info", "wp14_backup_exported", { uid, recordCounts, truncatedCollections });
      return res.json({ ok: true, archive, truncatedCollections });
    } catch (err) {
      safeLog("error", "wp14_backup_export_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return sendSafeError(res, 500, "INTERNAL_ERROR", "Failed to export backup archive.");
    }
  });

  // Strict read-only dry-run restore preview (0 writes)
  targetApp.post("/api/backup/restore/preview", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db, dataGeneration } = ctx;

      const mode = typeof req.body?.mode === "string" ? req.body.mode : "merge_missing";
      if (!VALID_MODES.has(mode)) {
        return sendSafeError(res, 400, "INVALID_RESTORE_MODE", "Invalid restore mode.");
      }

      const validation = validateIncomingArchive(req.body?.archive);
      if (!validation.ok) {
        return sendSafeError(res, 400, validation.code, validation.error);
      }
      const { archive } = validation;
      const built = buildRestoreOperations(uid, archive.collections, dataGeneration);
      if (!built.ok) {
        return sendSafeError(res, 400, built.code, built.error);
      }
      const { ops } = built;

      let willCreate = 0;
      let willUpdate = 0;
      let willSkip = 0;
      let conflicts = 0;

      // Read-only existence checks in chunks of 100
      for (let i = 0; i < ops.length; i += 100) {
        const chunk = ops.slice(i, i + 100);
        const snaps = await Promise.all(chunk.map((op) => db.doc(op.path).get()));
        for (const snap of snaps) {
          if (!snap.exists) {
            willCreate++;
          } else {
            conflicts++;
            if (mode === "overwrite_matching") {
              willUpdate++;
            } else {
              willSkip++;
            }
          }
        }
      }

      const warnings = [];
      if (archive.sourceUidHint && archive.sourceUidHint !== uid) {
        warnings.push(
          "Archive was exported from a different account ID and will be restored strictly into your current account.",
        );
      }

      return res.json({
        ok: true,
        preview: {
          mode,
          payloadSha256: archive.payloadSha256,
          willCreate,
          willUpdate,
          willSkip,
          conflicts,
          totalIncoming: ops.length,
          warnings,
        },
      });
    } catch (err) {
      safeLog("error", "wp14_restore_preview_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return sendSafeError(res, 500, "INTERNAL_ERROR", "Failed to preview restore.");
    }
  });

  // Explicit confirmed restore into req.user.uid
  targetApp.post("/api/backup/restore/apply", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db, dataGeneration } = ctx;

      if (req.body?.confirmRestore !== true) {
        return sendSafeError(
          res,
          400,
          "CONFIRMATION_REQUIRED",
          "Explicit user confirmation (confirmRestore: true) is required to apply restore.",
        );
      }
      const mode = typeof req.body?.mode === "string" ? req.body.mode : "merge_missing";
      if (!VALID_MODES.has(mode)) {
        return sendSafeError(res, 400, "INVALID_RESTORE_MODE", "Invalid restore mode.");
      }

      const validation = validateIncomingArchive(req.body?.archive);
      if (!validation.ok) {
        return sendSafeError(res, 400, validation.code, validation.error);
      }

      const built = buildRestoreOperations(uid, validation.archive.collections, dataGeneration);
      if (!built.ok) {
        return sendSafeError(res, 400, built.code, built.error);
      }
      const { ops } = built;
      let created = 0;
      let updated = 0;
      let skipped = 0;

      for (let i = 0; i < ops.length; i += 200) {
        const chunk = ops.slice(i, i + 200);
        const snaps = await Promise.all(chunk.map((op) => db.doc(op.path).get()));
        const batch = db.batch();
        let batchWrites = 0;

        for (let j = 0; j < chunk.length; j++) {
          const op = chunk[j];
          const snap = snaps[j];
          if (!snap.exists) {
            batch.set(db.doc(op.path), op.data);
            created++;
            batchWrites++;
          } else if (mode === "overwrite_matching") {
            batch.set(db.doc(op.path), op.data, { merge: false });
            updated++;
            batchWrites++;
          } else {
            skipped++;
          }
        }
        if (batchWrites > 0) {
          await batch.commit();
        }
      }

      safeLog("info", "wp14_restore_applied", {
        uid,
        mode,
        created,
        updated,
        skipped,
        dataGeneration,
      });
      return res.json({
        ok: true,
        applied: {
          mode,
          created,
          updated,
          skipped,
          dataGeneration,
        },
      });
    } catch (err) {
      safeLog("error", "wp14_restore_apply_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return sendSafeError(res, 500, "INTERNAL_ERROR", "Failed to apply restore.");
    }
  });
}
