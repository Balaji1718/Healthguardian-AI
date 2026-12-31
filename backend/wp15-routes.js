import { FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

const MAX_CLEANUP_QUERY_LIMIT = 200;
const MIN_KEEP_LATEST = 1;
const MAX_KEEP_LATEST = 50;

function isSafeDocId(id) {
  return typeof id === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(id) && id !== "." && id !== "..";
}

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

function toMillis(val) {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === "object" && typeof val.toMillis === "function") return val.toMillis();
  if (typeof val === "object" && typeof val.toDate === "function") return val.toDate().getTime();
  if (val instanceof Date) return val.getTime();
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function scopeDisclosureForDestination(destinationId) {
  if (destinationId === "manual_download") {
    return "HealthGuardian snapshot record marked deleted. Any manually downloaded file on your device remains outside app-managed deletion and must be removed by you.";
  }
  if (destinationId === "connected_folder") {
    return "HealthGuardian snapshot record marked deleted. Connected-folder backup files can be removed locally when your folder is attached.";
  }
  return "HealthGuardian snapshot record marked deleted. External copies remain outside app-managed deletion.";
}

export function registerWp15Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb =
    deps.getDb ??
    (() => {
      const app = getAdmin();
      return app ? getFirestore(app) : null;
    });
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());

  async function authenticateAndCheckLifecycle(req, res) {
    if (!getAdmin() && !deps.verifyIdToken) {
      sendSafeError(
        res,
        503,
        "SERVICE_UNAVAILABLE",
        "Authentication service is unavailable.",
      );
      return null;
    }
    const db = getDb();
    if (!db) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Database service is unavailable.");
      return null;
    }
    const token = parseBearerToken(req);
    const user = token ? await verifyToken(token) : null;
    if (!user) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in before managing backup snapshots.");
      return null;
    }
    const lcSnap = await db.doc(`users/${user.uid}/lifecycleState/main`).get();
    if (!lcSnap.exists) {
      sendSafeError(
        res,
        409,
        "LIFECYCLE_UNINITIALIZED",
        "Account lifecycle state is not initialized yet.",
      );
      return null;
    }
    if (lcSnap.data()?.deletionState !== "none") {
      sendSafeError(
        res,
        409,
        "DELETION_IN_PROGRESS",
        "Cannot manage backup snapshots while account deletion or wipe is active.",
      );
      return null;
    }
    return { uid: user.uid, db };
  }

  targetApp.post("/api/backup/snapshots/:backupId/delete", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const backupId = req.params?.backupId;
      if (!isSafeDocId(backupId)) {
        return sendSafeError(res, 400, "INVALID_SNAPSHOT_ID", "Invalid backup snapshot ID.");
      }

      const snapRef = db.doc(`users/${uid}/backupSnapshots/${backupId}`);
      const outcome = await db.runTransaction(async (tx) => {
        const snap = await tx.get(snapRef);
        if (!snap.exists) {
          return { found: false };
        }
        const data = snap.data() || {};
        const destinationId =
          typeof data.destinationId === "string" ? data.destinationId : "manual_download";
        if (data.deletionStatus !== "deleted") {
          tx.update(snapRef, {
            deletionStatus: "deleted",
            deletedAt: FieldValue.serverTimestamp(),
          });
        }
        return { found: true, destinationId };
      });

      if (!outcome.found) {
        return sendSafeError(res, 404, "SNAPSHOT_NOT_FOUND", "Backup snapshot not found.");
      }

      safeLog("info", "backup_snapshot_marked_deleted", { uid, backupId });
      return res.json({
        ok: true,
        backupId,
        destinationId: outcome.destinationId,
        deletionStatus: "deleted",
        scopeDisclosure: scopeDisclosureForDestination(outcome.destinationId),
      });
    } catch (err) {
      safeLog("error", "backup_snapshot_delete_failed", { message: err?.message });
      return sendSafeError(res, 500, "SNAPSHOT_DELETE_FAILED", "Could not delete backup snapshot.");
    }
  });

  targetApp.post("/api/backup/cleanup", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const keepLatest = body.keepLatest === undefined ? 10 : body.keepLatest;
      const pruneExpired = body.pruneExpired === undefined ? true : body.pruneExpired;

      if (
        typeof keepLatest !== "number" ||
        !Number.isInteger(keepLatest) ||
        keepLatest < MIN_KEEP_LATEST ||
        keepLatest > MAX_KEEP_LATEST ||
        typeof pruneExpired !== "boolean"
      ) {
        return sendSafeError(
          res,
          400,
          "INVALID_CLEANUP_POLICY",
          `keepLatest must be an integer between ${MIN_KEEP_LATEST} and ${MAX_KEEP_LATEST}, and pruneExpired must be a boolean.`,
        );
      }

      const snap = await db
        .collection(`users/${uid}/backupSnapshots`)
        .orderBy("createdAt", "desc")
        .limit(MAX_CLEANUP_QUERY_LIMIT + 1)
        .get();

      const hasMore = snap.docs.length > MAX_CLEANUP_QUERY_LIMIT;
      const boundedDocs = hasMore ? snap.docs.slice(0, MAX_CLEANUP_QUERY_LIMIT) : snap.docs;

      const nowMs = nowMsFn();
      const activeDocs = boundedDocs.filter((d) => d.data()?.deletionStatus !== "deleted");

      const toPrune = [];
      let keptActive = 0;

      for (const docSnap of activeDocs) {
        const data = docSnap.data() || {};
        const expiresAtMs = toMillis(data.expiresAt);
        const isExpired = pruneExpired && expiresAtMs !== null && expiresAtMs <= nowMs;
        if (isExpired) {
          toPrune.push(docSnap);
          continue;
        }
        if (keptActive < keepLatest) {
          keptActive += 1;
        } else {
          toPrune.push(docSnap);
        }
      }

      const prunedIds = toPrune.map((d) => d.id);
      const prunedSnapshots = toPrune.map((d) => ({
        backupId: d.id,
        destinationId:
          typeof d.data()?.destinationId === "string"
            ? d.data().destinationId
            : "manual_download",
      }));

      if (toPrune.length > 0) {
        const batch = db.batch();
        for (const docSnap of toPrune) {
          batch.update(docSnap.ref, {
            deletionStatus: "deleted",
            deletedAt: FieldValue.serverTimestamp(),
          });
        }
        await batch.commit();
      }

      safeLog("info", "backup_cleanup_completed", {
        uid,
        prunedCount: prunedIds.length,
        retainedCount: activeDocs.length - prunedIds.length,
        hasMore,
      });

      return res.json({
        ok: true,
        prunedCount: prunedIds.length,
        retainedCount: activeDocs.length - prunedIds.length,
        prunedIds,
        prunedSnapshots,
        hasMore,
        scopeDisclosure:
          "App-managed cleanup updates HealthGuardian snapshot records and connected-folder backups; manually downloaded files on your device or external copies remain outside app control.",
      });
    } catch (err) {
      safeLog("error", "backup_cleanup_failed", { message: err?.message });
      return sendSafeError(res, 500, "BACKUP_CLEANUP_FAILED", "Could not run backup cleanup.");
    }
  });

  // OAD-001 Scheduled Backup Retention Cron Endpoint (internal-secret guarded, bounded <= 200 docs/run)
  targetApp.post("/api/backup/process-retention", async (req, res) => {
    const expectedSecret =
      deps.retentionSecret !== undefined
        ? String(deps.retentionSecret || "")
        : process.env.BACKUP_RETENTION_SECRET || process.env.FCM_INTERNAL_SECRET || "";
    const providedSecret = req.get("x-internal-cron-secret") || "";
    if (!expectedSecret || providedSecret !== expectedSecret) {
      return sendSafeError(res, 401, "UNAUTHENTICATED", "Valid internal cron secret is required.");
    }
    const db = getDb();
    if (!db) {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Database service is unavailable.");
    }

    try {
      const nowMs = nowMsFn();
      const usersSnap = await db.collection("users").limit(MAX_CLEANUP_QUERY_LIMIT).get();
      let scannedCount = 0;
      const toPrune = [];
      let hasMore = usersSnap.size >= MAX_CLEANUP_QUERY_LIMIT;

      for (const userDoc of usersSnap.docs) {
        if (toPrune.length >= MAX_CLEANUP_QUERY_LIMIT) {
          hasMore = true;
          break;
        }
        const snap = await userDoc.ref
          .collection("backupSnapshots")
          .where("deletionStatus", "==", "active")
          .limit(50)
          .get();
        for (const docSnap of snap.docs) {
          scannedCount += 1;
          const expiresAtMs = toMillis(docSnap.data()?.expiresAt);
          if (expiresAtMs !== null && expiresAtMs <= nowMs) {
            toPrune.push(docSnap);
            if (toPrune.length >= MAX_CLEANUP_QUERY_LIMIT) {
              hasMore = true;
              break;
            }
          }
        }
      }

      if (toPrune.length > 0) {
        const batch = db.batch();
        for (const docSnap of toPrune) {
          batch.update(docSnap.ref, {
            deletionStatus: "deleted",
            deletedAt: FieldValue.serverTimestamp(),
          });
        }
        await batch.commit();
      }

      safeLog("info", "backup_retention_processed", {
        scannedCount,
        prunedCount: toPrune.length,
        hasMore,
      });
      return res.status(200).json({
        ok: true,
        scannedCount,
        prunedCount: toPrune.length,
        hasMore,
      });
    } catch (err) {
      safeLog("error", "backup_retention_failed", { message: err?.message });
      return sendSafeError(res, 500, "RETENTION_FAILED", "Could not process backup retention.");
    }
  });
}
