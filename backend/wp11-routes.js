import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { evaluateGoalProgress, isValidCivilDate } from "./routine-evaluator.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

function todayCivilInTimezone(timeZone, nowMs) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "Asia/Kolkata" }).format(
      new Date(nowMs),
    );
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

export function registerWp11Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());

  targetApp.post("/api/goals/evaluate", async (req, res) => {
    try {
      const token = parseBearerToken(req);
      if (!token) {
        return sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to evaluate routines.");
      }
      if (!getAdmin() && !deps.verifyIdToken) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Routine service is unavailable.");
      }
      const user = await verifyToken(token);
      if (!user?.uid) {
        return sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
      }
      const db = getDb();
      if (!db) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Routine database is unavailable.");
      }

      const uid = user.uid;
      const nowMs = nowMsFn();
      const nowIso = new Date(nowMs).toISOString();
      const body = req.body ?? {};
      const requestedGoalIds = Array.isArray(body.goalIds)
        ? new Set(body.goalIds.filter((id) => typeof id === "string"))
        : null;

      const [lcSnap, profileSnap, goalsSnap, checkinsSnap] = await Promise.all([
        db.doc(`users/${uid}/lifecycleState/main`).get(),
        db.doc(`users/${uid}/profile/main`).get(),
        db.collection(`users/${uid}/goals`).limit(100).get(),
        db.collection(`users/${uid}/dailyCheckins`).orderBy("date", "desc").limit(1830).get(),
      ]);

      if (!lcSnap.exists) {
        return sendSafeError(
          res,
          409,
          "LIFECYCLE_UNINITIALIZED",
          "Account lifecycle state is not initialized.",
        );
      }
      if (lcSnap.data()?.deletionState !== "none") {
        return sendSafeError(
          res,
          409,
          "DELETION_IN_PROGRESS",
          "Cannot evaluate routines while account deletion or wipe is active.",
        );
      }

      const tz = profileSnap.exists ? profileSnap.data()?.timezone || "Asia/Kolkata" : "Asia/Kolkata";
      const todayCivil =
        typeof body.todayCivil === "string" && isValidCivilDate(body.todayCivil)
          ? body.todayCivil
          : todayCivilInTimezone(tz, nowMs);

      const checkinsByDay = {};
      for (const cDoc of checkinsSnap.docs) {
        const d = cDoc.data() || {};
        const day = typeof d.dateCivil === "string" ? d.dateCivil : cDoc.id;
        if (isValidCivilDate(day)) {
          checkinsByDay[day] = d;
        }
      }

      const results = [];
      const batch = db.batch();
      let updates = 0;

      for (const gDoc of goalsSnap.docs) {
        if (requestedGoalIds && !requestedGoalIds.has(gDoc.id)) continue;
        const goal = { id: gDoc.id, ...(gDoc.data() || {}) };
        if (goal.status === "archived" || goal.status === "paused") continue;

        const [versionsSnap, logsSnap] = await Promise.all([
          gDoc.ref.collection("scheduleVersions").orderBy("version", "asc").get(),
          gDoc.ref.collection("periodLogs").get(),
        ]);

        const scheduleVersions = versionsSnap.docs.map((v) => v.data());
        const periodLogsByMonth = {};
        for (const lDoc of logsSnap.docs) {
          periodLogsByMonth[lDoc.id] = lDoc.data();
        }

        const evalRes = evaluateGoalProgress({
          goal,
          scheduleVersions,
          periodLogsByMonth,
          checkinsByDay,
          todayCivil,
        });

        batch.update(gDoc.ref, {
          progressValue: evalRes.progressValue,
          status: evalRes.status,
          lastEvaluatedAt: nowIso,
          updatedAt: nowIso,
        });
        updates++;
        results.push({
          goalId: gDoc.id,
          progressValue: evalRes.progressValue,
          status: evalRes.status,
          evaluatedVersion: evalRes.evaluatedVersion,
        });
      }

      if (updates > 0) {
        await batch.commit();
      }

      safeLog("info", "goals_evaluated", { uid, count: results.length, todayCivil });
      return res.status(200).json({ ok: true, todayCivil, evaluated: results });
    } catch (err) {
      safeLog("error", "goals_evaluate_failed", { code: err?.code || "GOALS_EVAL_ERROR" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Routine evaluation failed.");
    }
  });
}
