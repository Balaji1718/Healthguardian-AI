import { createHash } from "node:crypto";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import {
  VALID_NOTIFICATION_CATEGORIES,
  assertNoPhiInPushPayload,
  buildGenericPushPayload,
  getLocalDateKey,
  isValidHhMm,
  isValidTimezone,
  isWithinQuietHours,
  nextAllowedSendMs,
} from "./notification-policy.js";
import { nextReminderTime } from "./notification-jobs.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

const DEFAULT_CONTROLS = {
  enabled: false,
  pushEnabled: false,
  quietHoursEnabled: false,
  quietStart: "22:00",
  quietEnd: "07:00",
  timezone: "UTC",
  dailyReminderTime: "20:00",
  maxPerDay: 5,
};

const SAFE_LEGACY_TOKEN_ID_RE = /^[A-Za-z0-9._:-]{1,1500}$/;

function hashPushToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

function normalizeControls(controlsDoc, scheduleDoc) {
  const c = controlsDoc || {};
  const s = scheduleDoc || {};
  return {
    enabled: typeof c.enabled === "boolean" ? c.enabled : Boolean(s.enabled),
    pushEnabled: typeof c.pushEnabled === "boolean" ? c.pushEnabled : false,
    quietHoursEnabled: typeof c.quietHoursEnabled === "boolean" ? c.quietHoursEnabled : false,
    quietStart: isValidHhMm(c.quietStart) ? c.quietStart : DEFAULT_CONTROLS.quietStart,
    quietEnd: isValidHhMm(c.quietEnd) ? c.quietEnd : DEFAULT_CONTROLS.quietEnd,
    timezone: isValidTimezone(c.timezone)
      ? c.timezone
      : isValidTimezone(s.timezone)
        ? s.timezone
        : DEFAULT_CONTROLS.timezone,
    dailyReminderTime: isValidHhMm(c.dailyReminderTime)
      ? c.dailyReminderTime
      : isValidHhMm(s.time)
        ? s.time
        : DEFAULT_CONTROLS.dailyReminderTime,
    maxPerDay:
      typeof c.maxPerDay === "number" &&
      Number.isInteger(c.maxPerDay) &&
      c.maxPerDay >= 1 &&
      c.maxPerDay <= 10
        ? c.maxPerDay
        : DEFAULT_CONTROLS.maxPerDay,
  };
}

export function registerWp17Routes(targetApp, deps = {}) {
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
      sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Authentication service is unavailable.");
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
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in before managing notifications.");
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
        "Cannot manage notifications while account deletion or wipe is active.",
      );
      return null;
    }
    const dataGeneration =
      typeof lcSnap.data()?.dataGeneration === "number" ? lcSnap.data().dataGeneration : 1;
    return { uid: user.uid, db, dataGeneration };
  }

  targetApp.get("/api/notifications/controls", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const [controlsSnap, scheduleSnap] = await Promise.all([
        db.collection("notificationControls").doc(uid).get(),
        db.collection("notificationSchedules").doc(uid).get(),
      ]);
      return res.json({
        ok: true,
        controls: normalizeControls(
          controlsSnap.exists ? controlsSnap.data() : null,
          scheduleSnap.exists ? scheduleSnap.data() : null,
        ),
      });
    } catch (err) {
      safeLog("error", "notification_controls_read_failed", { message: err?.message });
      return sendSafeError(
        res,
        500,
        "NOTIFICATION_CONTROLS_FAILED",
        "Could not load notification controls.",
      );
    }
  });

  targetApp.put("/api/notifications/controls", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const body = req.body && typeof req.body === "object" ? req.body : {};

      const enabled = body.enabled;
      const pushEnabled = body.pushEnabled ?? false;
      const quietHoursEnabled = body.quietHoursEnabled ?? false;
      const quietStart = body.quietStart ?? DEFAULT_CONTROLS.quietStart;
      const quietEnd = body.quietEnd ?? DEFAULT_CONTROLS.quietEnd;
      const timezone = body.timezone ?? DEFAULT_CONTROLS.timezone;
      const dailyReminderTime = body.dailyReminderTime ?? DEFAULT_CONTROLS.dailyReminderTime;
      const maxPerDay = body.maxPerDay ?? DEFAULT_CONTROLS.maxPerDay;

      if (
        typeof enabled !== "boolean" ||
        typeof pushEnabled !== "boolean" ||
        typeof quietHoursEnabled !== "boolean" ||
        !isValidHhMm(quietStart) ||
        !isValidHhMm(quietEnd) ||
        !isValidTimezone(timezone) ||
        !isValidHhMm(dailyReminderTime) ||
        typeof maxPerDay !== "number" ||
        !Number.isInteger(maxPerDay) ||
        maxPerDay < 1 ||
        maxPerDay > 10
      ) {
        return sendSafeError(
          res,
          400,
          "INVALID_NOTIFICATION_CONTROLS",
          "Invalid notification controls or quiet-hours configuration.",
        );
      }

      const dueAt = enabled
        ? nextReminderTime(dailyReminderTime, timezone, nowMsFn())
        : new Date("9999-01-01T00:00:00.000Z");

      const nextControls = {
        enabled,
        pushEnabled,
        quietHoursEnabled,
        quietStart,
        quietEnd,
        timezone,
        dailyReminderTime,
        maxPerDay,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      batch.set(db.collection("notificationControls").doc(uid), nextControls, { merge: true });
      batch.set(
        db.collection("notificationSchedules").doc(uid),
        {
          enabled,
          time: dailyReminderTime,
          timezone,
          dueAt,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      await batch.commit();

      safeLog("info", "notification_controls_updated", {
        uid,
        enabled,
        quietHoursEnabled,
      });

      return res.json({
        ok: true,
        controls: {
          enabled,
          pushEnabled,
          quietHoursEnabled,
          quietStart,
          quietEnd,
          timezone,
          dailyReminderTime,
          maxPerDay,
        },
      });
    } catch (err) {
      safeLog("error", "notification_controls_update_failed", { message: err?.message });
      return sendSafeError(
        res,
        500,
        "NOTIFICATION_CONTROLS_FAILED",
        "Could not save notification controls.",
      );
    }
  });

  targetApp.post("/api/notifications/tokens/register", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db, dataGeneration } = ctx;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const token = body.token;
      const origin = typeof body.origin === "string" ? body.origin.trim() : "";
      const reqOrigin = req.get("origin");

      if (
        typeof token !== "string" ||
        !token.trim() ||
        token.length > 4096 ||
        !origin ||
        (reqOrigin && origin !== reqOrigin)
      ) {
        return sendSafeError(
          res,
          400,
          "INVALID_PUSH_TOKEN",
          "Valid push token and matching origin are required.",
        );
      }

      const tokenHash = hashPushToken(token);
      const ownerRef = db.collection("pushTokenOwners").doc(tokenHash);
      const userTokenRef = db.doc(`users/${uid}/deviceTokens/${tokenHash}`);
      const controlsRef = db.collection("notificationControls").doc(uid);

      await db.runTransaction(async (tx) => {
        const prev = await tx.get(ownerRef);
        if (prev.exists && prev.data()?.uid && prev.data().uid !== uid) {
          const prevUid = prev.data().uid;
          tx.delete(db.doc(`users/${prevUid}/deviceTokens/${tokenHash}`));
          if (SAFE_LEGACY_TOKEN_ID_RE.test(token)) {
            tx.delete(db.doc(`users/${prevUid}/deviceTokens/${token}`));
          }
        }
        tx.set(ownerRef, {
          uid,
          origin,
          revoked: false,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(userTokenRef, {
          token,
          origin,
          schemaVersion: 2,
          dataGeneration,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(
          controlsRef,
          { preferredTokenHash: tokenHash, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
      });

      safeLog("info", "push_token_registered", { uid, tokenHash });
      return res.json({ ok: true, tokenHash });
    } catch (err) {
      safeLog("error", "push_token_register_failed", { message: err?.message });
      return sendSafeError(res, 500, "PUSH_TOKEN_REGISTER_FAILED", "Could not register push token.");
    }
  });

  targetApp.post("/api/notifications/tokens/revoke", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const token = body.token;
      const tokenHashParam = body.tokenHash;

      let tokenHash = "";
      if (typeof tokenHashParam === "string" && /^[0-9a-f]{64}$/i.test(tokenHashParam)) {
        tokenHash = tokenHashParam.toLowerCase();
      } else if (typeof token === "string" && token.trim() && token.length <= 4096) {
        tokenHash = hashPushToken(token);
      } else {
        return sendSafeError(res, 400, "INVALID_PUSH_TOKEN", "Valid token or tokenHash is required.");
      }

      const ownerRef = db.collection("pushTokenOwners").doc(tokenHash);
      const userTokenRef = db.doc(`users/${uid}/deviceTokens/${tokenHash}`);

      const outcome = await db.runTransaction(async (tx) => {
        const ownerSnap = await tx.get(ownerRef);
        if (ownerSnap.exists && ownerSnap.data()?.uid && ownerSnap.data().uid !== uid) {
          return { forbidden: true };
        }
        if (ownerSnap.exists) {
          tx.set(
            ownerRef,
            { revoked: true, revokedAt: FieldValue.serverTimestamp() },
            { merge: true },
          );
        }
        tx.delete(userTokenRef);
        if (typeof token === "string" && SAFE_LEGACY_TOKEN_ID_RE.test(token.trim())) {
          tx.delete(db.doc(`users/${uid}/deviceTokens/${token.trim()}`));
        }
        return { forbidden: false };
      });

      if (outcome.forbidden) {
        return sendSafeError(
          res,
          403,
          "FORBIDDEN_TOKEN_OWNER",
          "Cannot revoke a push token owned by another account.",
        );
      }

      safeLog("info", "push_token_revoked", { uid, tokenHash });
      return res.json({ ok: true, revoked: true, tokenHash });
    } catch (err) {
      safeLog("error", "push_token_revoke_failed", { message: err?.message });
      return sendSafeError(res, 500, "PUSH_TOKEN_REVOKE_FAILED", "Could not revoke push token.");
    }
  });

  targetApp.post("/api/notifications/schedule", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db, dataGeneration } = ctx;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const category = body.category ?? "general";
      const language = body.language ?? "en";
      const nowMs = nowMsFn();
      const requestedDueMs = body.dueAtMs === undefined ? nowMs : body.dueAtMs;

      if (
        !VALID_NOTIFICATION_CATEGORIES.has(category) ||
        typeof requestedDueMs !== "number" ||
        !Number.isFinite(requestedDueMs) ||
        requestedDueMs < nowMs - 60_000 ||
        requestedDueMs > nowMs + 30 * 86_400_000
      ) {
        return sendSafeError(
          res,
          400,
          "INVALID_NOTIFICATION_SCHEDULE",
          "Invalid notification category or schedule time.",
        );
      }

      const payload = buildGenericPushPayload(category, language);
      assertNoPhiInPushPayload(payload);

      const eventKey =
        typeof body.eventKey === "string" && body.eventKey.trim()
          ? body.eventKey.trim().slice(0, 128)
          : `${category}:${Math.floor(requestedDueMs / 60_000)}`;
      const jobId = createHash("sha256").update(`${uid}:${eventKey}`).digest("hex");

      const controlsRef = db.collection("notificationControls").doc(uid);
      const inboxRef = db.doc(`users/${uid}/notifications/${jobId}`);
      const jobRef = db.collection("notificationJobs").doc(jobId);

      const txResult = await db.runTransaction(async (tx) => {
        const [controlsSnap, existingInbox] = await Promise.all([
          tx.get(controlsRef),
          tx.get(inboxRef),
        ]);
        const controls = normalizeControls(
          controlsSnap.exists ? controlsSnap.data() : null,
          null,
        );
        if (!controls.enabled) {
          return { ok: false, status: 409, code: "NOTIFICATIONS_DISABLED" };
        }
        if (existingInbox.exists) {
          return {
            ok: true,
            duplicate: true,
            jobId,
            dueAtMs: requestedDueMs,
            deferredByQuietHours: false,
          };
        }

        const cData = controlsSnap.exists ? controlsSnap.data() || {} : {};
        const dayKey = getLocalDateKey(nowMs, controls.timezone);
        const currentDayCount = cData.dailyCountKey === dayKey ? Number(cData.dailyCount || 0) : 0;
        if (currentDayCount >= controls.maxPerDay) {
          return { ok: false, status: 429, code: "DAILY_NOTIFICATION_LIMIT" };
        }

        const deferredByQuietHours = isWithinQuietHours(requestedDueMs, controls);
        const effectiveDueMs = deferredByQuietHours
          ? nextAllowedSendMs(requestedDueMs, controls)
          : requestedDueMs;

        tx.set(inboxRef, {
          type: "reminder",
          category: payload.category,
          title: payload.title,
          message: payload.body,
          priority: "low",
          status: "scheduled",
          scheduledAt: new Date(effectiveDueMs),
          schemaVersion: 2,
          dataGeneration,
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(jobRef, {
          uid,
          notificationId: jobId,
          title: payload.title,
          body: payload.body,
          dueAt: new Date(effectiveDueMs),
          expiresAt: new Date(effectiveDueMs + 3_600_000),
          state: "pending",
          category: payload.category,
          attempts: 0,
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(
          controlsRef,
          {
            dailyCountKey: dayKey,
            dailyCount: currentDayCount + 1,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        return {
          ok: true,
          duplicate: false,
          jobId,
          dueAtMs: effectiveDueMs,
          deferredByQuietHours,
        };
      });

      if (!txResult.ok) {
        return sendSafeError(
          res,
          txResult.status,
          txResult.code,
          txResult.code === "NOTIFICATIONS_DISABLED"
            ? "Notifications are currently disabled in your controls."
            : "Daily notification limit reached.",
        );
      }

      return res.json({
        ok: true,
        jobId: txResult.jobId,
        dueAtMs: txResult.dueAtMs,
        deferredByQuietHours: txResult.deferredByQuietHours,
        payload: { title: payload.title, body: payload.body, category: payload.category },
      });
    } catch (err) {
      safeLog("error", "notification_schedule_failed", { message: err?.message });
      return sendSafeError(
        res,
        500,
        "NOTIFICATION_SCHEDULE_FAILED",
        "Could not schedule notification.",
      );
    }
  });
}
