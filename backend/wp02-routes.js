import { createHash, randomUUID } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

export const REAUTH_MAX_AGE_SECONDS = 300; // 5 minutes (WP-02)
const BATCH_LIMIT = 200;

const HEALTH_SUBCOLLECTIONS = [
  "dailyCheckins",
  "healthRecords",
  "medicalReports",
  "goals",
  "riskAssessments",
  "specialistGuidance",
  "notifications",
  "supportRequests",
  "agentSessions",
  "syncLeases",
  "operationReceipts",
  "tombstones",
];

const ACCOUNT_EXTRA_SUBCOLLECTIONS = ["backupSnapshots", "profile", "healthProfile", "migrationCheckpoint"];

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

async function deleteCollectionDocs(db, colRef) {
  while (true) {
    const snap = await colRef.limit(BATCH_LIMIT).get();
    if (snap.empty) break;
    const batch = db.batch();
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
    if (snap.size < BATCH_LIMIT) break;
  }
}

async function deleteQueryDocs(db, queryRef) {
  while (true) {
    const snap = await queryRef.limit(BATCH_LIMIT).get();
    if (snap.empty) break;
    const batch = db.batch();
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
    if (snap.size < BATCH_LIMIT) break;
  }
}

async function deleteNestedSubcollection(db, parentColRef, nestedName) {
  const parents = await parentColRef.get();
  for (const parentDoc of parents.docs) {
    await deleteCollectionDocs(db, parentDoc.ref.collection(nestedName));
  }
}

export function registerWp02Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const getAuthAdmin = deps.getAuthAdmin ?? (() => (getAdmin() ? getAuth(getAdmin()) : null));
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());
  const failOnStep = deps.failOnStep ?? null;

  async function requireAuth(req, res) {
    const token = parseBearerToken(req);
    if (!token) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to manage account lifecycle.");
      return null;
    }
    if (!getAdmin() && !deps.verifyIdToken) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Account lifecycle service is unavailable.");
      return null;
    }
    const user = await verifyToken(token);
    if (!user?.uid) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
      return null;
    }
    const db = getDb();
    if (!db) {
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Account database is unavailable.");
      return null;
    }
    return { user, uid: user.uid, db };
  }

  async function runResumableSteps({ db, uid, jobRef, steps, initialCompleted }) {
    const completed = new Set(initialCompleted || []);
    const failed = [];

    for (const [stepName, fn] of steps) {
      if (completed.has(stepName)) continue;
      try {
        if (typeof failOnStep === "function" && failOnStep(stepName, uid)) {
          throw new Error(`Injected lifecycle failure at step: ${stepName}`);
        }
        await fn();
        completed.add(stepName);
        await jobRef.set(
          {
            completedCollections: Array.from(completed),
            failedCollections: failed,
            updatedAt: new Date(nowMsFn()).toISOString(),
          },
          { merge: true },
        );
      } catch (err) {
        failed.push({
          step: stepName,
          error: err instanceof Error ? err.message : "Step deletion failed.",
        });
        await jobRef.set(
          {
            state: "failed",
            completedCollections: Array.from(completed),
            failedCollections: failed,
            lastError: failed[failed.length - 1].error,
            updatedAt: new Date(nowMsFn()).toISOString(),
          },
          { merge: true },
        );
        return {
          ok: false,
          completedCollections: Array.from(completed),
          failedCollections: failed,
        };
      }
    }

    return {
      ok: true,
      completedCollections: Array.from(completed),
      failedCollections: [],
    };
  }

  function buildHealthWipeSteps(db, uid) {
    const userRef = db.collection("users").doc(uid);
    const steps = [
      ["medicalReports.results", () => deleteNestedSubcollection(db, userRef.collection("medicalReports"), "results")],
      ["agentSessions.messages", () => deleteNestedSubcollection(db, userRef.collection("agentSessions"), "messages")],
      ["goals.scheduleVersions", () => deleteNestedSubcollection(db, userRef.collection("goals"), "scheduleVersions")],
      ["goals.periodLogs", () => deleteNestedSubcollection(db, userRef.collection("goals"), "periodLogs")],
      ...HEALTH_SUBCOLLECTIONS.map((col) => [
        col,
        () => deleteCollectionDocs(db, userRef.collection(col)),
      ]),
      [
        "notificationSchedules",
        () => db.collection("notificationSchedules").doc(uid).delete(),
      ],
      [
        "notificationJobs",
        () => deleteQueryDocs(db, db.collection("notificationJobs").where("uid", "==", uid)),
      ],
    ];
    return steps;
  }

  // WP-02: Server-locked, resumable health-data-only wipe (keeps account & login intact)
  targetApp.post("/api/account/wipe-health", async (req, res) => {
    try {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const nowMs = nowMsFn();
      const nowIso = new Date(nowMs).toISOString();
      const lifecycleRef = db.doc(`users/${uid}/lifecycleState/main`);

      const lockOutcome = await db.runTransaction(async (tx) => {
        const lcSnap = await tx.get(lifecycleRef);
        const lc = lcSnap.exists ? lcSnap.data() || {} : {};
        if (lc.deletionState === "deleting_account") {
          return { ok: false, status: 409, code: "ACCOUNT_DELETION_IN_PROGRESS" };
        }

        const resuming = lc.deletionState === "wiping_health" && typeof lc.activeDeletionJobId === "string";
        const jobId = resuming ? lc.activeDeletionJobId : `wipe_${randomUUID()}`;
        const jobRef = db.doc(`users/${uid}/deletionJobs/${jobId}`);
        const existingJobSnap = resuming ? await tx.get(jobRef) : null;
        const existingCompleted = existingJobSnap?.exists
          ? existingJobSnap.data()?.completedCollections || []
          : [];

        const nextGen = resuming
          ? typeof lc.dataGeneration === "number"
            ? lc.dataGeneration
            : 1
          : (typeof lc.dataGeneration === "number" ? lc.dataGeneration : 1) + 1;

        tx.set(
          lifecycleRef,
          {
            dataGeneration: nextGen,
            deletionState: "wiping_health",
            activeDeletionJobId: jobId,
            minAcceptedTimeMs: nowMs,
            minAcceptedTime: nowIso,
            schemaVersion: 2,
            updatedAt: nowIso,
          },
          { merge: true },
        );
        tx.set(
          jobRef,
          {
            jobId,
            jobType: "health_wipe",
            state: "running",
            completedCollections: existingCompleted,
            failedCollections: [],
            lastError: null,
            startedAt: existingJobSnap?.exists ? existingJobSnap.data()?.startedAt : nowIso,
            completedAt: null,
            updatedAt: nowIso,
          },
          { merge: true },
        );

        return { ok: true, jobId, nextGen, existingCompleted };
      });

      if (!lockOutcome.ok) {
        return sendSafeError(res, lockOutcome.status, lockOutcome.code, "Account deletion is already in progress.");
      }

      const { jobId, nextGen, existingCompleted } = lockOutcome;
      const jobRef = db.doc(`users/${uid}/deletionJobs/${jobId}`);
      const wipeRes = await runResumableSteps({
        db,
        uid,
        jobRef,
        steps: buildHealthWipeSteps(db, uid),
        initialCompleted: existingCompleted,
      });

      if (!wipeRes.ok) {
        safeLog("warn", "health_wipe_incomplete", { uid, jobId });
        return res.status(503).json({
          ok: false,
          code: "WIPE_INCOMPLETE",
          jobId,
          completedCollections: wipeRes.completedCollections,
          failedCollections: wipeRes.failedCollections,
          error: "Health data wipe was interrupted. Retry to resume.",
        });
      }

      const doneIso = new Date(nowMsFn()).toISOString();
      await jobRef.set(
        { state: "completed", completedAt: doneIso, updatedAt: doneIso },
        { merge: true },
      );
      await lifecycleRef.set(
        {
          deletionState: "none",
          activeDeletionJobId: null,
          lastWipedAt: doneIso,
          updatedAt: doneIso,
        },
        { merge: true },
      );

      safeLog("info", "health_wipe_completed", { uid, jobId, dataGeneration: nextGen });
      return res.status(200).json({
        ok: true,
        jobId,
        dataGeneration: nextGen,
        completedCollections: wipeRes.completedCollections,
      });
    } catch (err) {
      safeLog("error", "health_wipe_failed", { code: err?.code || "WIPE_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Health data wipe failed.");
    }
  });

  // WP-02: Reauth-gated, server-locked permanent account deletion (GAP-001B)
  targetApp.post("/api/account/delete", async (req, res) => {
    try {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const { user, uid, db } = ctx;

      const nowMs = nowMsFn();
      const nowSec = Math.floor(nowMs / 1000);
      if (
        typeof user.auth_time !== "number" ||
        !Number.isFinite(user.auth_time) ||
        user.auth_time <= 0 ||
        nowSec - user.auth_time > REAUTH_MAX_AGE_SECONDS ||
        user.auth_time > nowSec + 60
      ) {
        safeLog("warn", "account_delete_stale_reauth", { uid });
        return res.status(403).json({
          ok: false,
          code: "REAUTH_REQUIRED",
          error: "Recent password verification is required before deleting your account.",
        });
      }

      const authAdmin = getAuthAdmin();
      if (!authAdmin) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Authentication admin service unavailable.");
      }

      const nowIso = new Date(nowMs).toISOString();
      const lifecycleRef = db.doc(`users/${uid}/lifecycleState/main`);
      const lockOutcome = await db.runTransaction(async (tx) => {
        const lcSnap = await tx.get(lifecycleRef);
        const lc = lcSnap.exists ? lcSnap.data() || {} : {};
        const resuming =
          lc.deletionState === "deleting_account" && typeof lc.activeDeletionJobId === "string";
        const jobId = resuming ? lc.activeDeletionJobId : `del_${randomUUID()}`;
        const jobRef = db.doc(`users/${uid}/deletionJobs/${jobId}`);
        const existingJobSnap = resuming ? await tx.get(jobRef) : null;
        const existingCompleted = existingJobSnap?.exists
          ? existingJobSnap.data()?.completedCollections || []
          : [];

        const nextGen = resuming
          ? typeof lc.dataGeneration === "number"
            ? lc.dataGeneration
            : 1
          : (typeof lc.dataGeneration === "number" ? lc.dataGeneration : 1) + 1;

        tx.set(
          lifecycleRef,
          {
            dataGeneration: nextGen,
            deletionState: "deleting_account",
            activeDeletionJobId: jobId,
            minAcceptedTimeMs: nowMs,
            minAcceptedTime: nowIso,
            schemaVersion: 2,
            updatedAt: nowIso,
          },
          { merge: true },
        );
        tx.set(
          jobRef,
          {
            jobId,
            jobType: "account_delete",
            state: "running",
            completedCollections: existingCompleted,
            failedCollections: [],
            lastError: null,
            startedAt: existingJobSnap?.exists ? existingJobSnap.data()?.startedAt : nowIso,
            completedAt: null,
            updatedAt: nowIso,
          },
          { merge: true },
        );
        return { jobId, existingCompleted };
      });

      const { jobId, existingCompleted } = lockOutcome;
      const userRef = db.collection("users").doc(uid);
      const jobRef = db.doc(`users/${uid}/deletionJobs/${jobId}`);

      const steps = [
        ...buildHealthWipeSteps(db, uid),
        [
          "notificationControls",
          () => db.collection("notificationControls").doc(uid).delete(),
        ],
        [
          "deviceTokensAndOwners",
          async () => {
            await deleteQueryDocs(db, db.collection("pushTokenOwners").where("uid", "==", uid));
            const tokensSnap = await userRef.collection("deviceTokens").get();
            for (const tDoc of tokensSnap.docs) {
              const directRef = db.collection("pushTokenOwners").doc(String(tDoc.id));
              const directSnap = await directRef.get();
              if (directSnap.exists && directSnap.data()?.uid === uid) {
                await directRef.delete();
              }
              const tokenHash = createHash("sha256").update(String(tDoc.id)).digest("hex");
              const ownerRef = db.collection("pushTokenOwners").doc(tokenHash);
              const ownerSnap = await ownerRef.get();
              if (ownerSnap.exists && ownerSnap.data()?.uid === uid) {
                await ownerRef.delete();
              }
              await tDoc.ref.delete();
            }
          },
        ],
        [
          "otpSessions",
          () => db.collection("otpSessions").doc(`otpGen_${uid}`).delete(),
        ],
        [
          "supportTickets",
          () => deleteQueryDocs(db, db.collection("supportTickets").where("uid", "==", uid)),
        ],
        [
          "trackerDefinitions.versions",
          () => deleteNestedSubcollection(db, userRef.collection("trackerDefinitions"), "versions"),
        ],
        [
          "trackerDefinitions",
          () => deleteCollectionDocs(db, userRef.collection("trackerDefinitions")),
        ],
        ...ACCOUNT_EXTRA_SUBCOLLECTIONS.map((col) => [
          col,
          () => deleteCollectionDocs(db, userRef.collection(col)),
        ]),
      ];

      const wipeRes = await runResumableSteps({
        db,
        uid,
        jobRef,
        steps,
        initialCompleted: existingCompleted,
      });

      if (!wipeRes.ok) {
        safeLog("warn", "account_delete_incomplete", { uid, jobId });
        return res.status(503).json({
          ok: false,
          code: "ACCOUNT_DELETE_INCOMPLETE",
          jobId,
          completedCollections: wipeRes.completedCollections,
          failedCollections: wipeRes.failedCollections,
          error: "Account deletion was interrupted. Retry to finish removing remaining data.",
        });
      }

      // Finalize deletion of operational lock/job docs, user root, and Auth user
      await deleteCollectionDocs(db, userRef.collection("deletionJobs"));
      await lifecycleRef.delete();
      await userRef.delete();
      try {
        await authAdmin.deleteUser(uid);
      } catch (err) {
        if (err?.code !== "auth/user-not-found") throw err;
      }

      safeLog("info", "account_deleted", { uid, jobId });
      return res.status(200).json({ ok: true, jobId, deleted: true });
    } catch (err) {
      safeLog("error", "account_delete_failed", { code: err?.code || "DELETE_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Account deletion failed.");
    }
  });

  // WP-02: Inspect current lifecycle state & resumable deletion jobs
  targetApp.get("/api/account/deletion-status", async (req, res) => {
    try {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const [lcSnap, jobsSnap] = await Promise.all([
        db.doc(`users/${uid}/lifecycleState/main`).get(),
        db.collection(`users/${uid}/deletionJobs`).get(),
      ]);
      return res.status(200).json({
        ok: true,
        lifecycleState: lcSnap.exists ? lcSnap.data() : null,
        deletionJobs: jobsSnap.docs.map((d) => d.data()),
      });
    } catch (err) {
      safeLog("error", "deletion_status_failed", { code: err?.code || "STATUS_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Could not read deletion status.");
    }
  });
}
