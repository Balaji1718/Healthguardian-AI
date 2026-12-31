import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

const ALLOWED_CONFIRMED_ACTIONS = new Set([
  "createGoal",
  "createNotification",
  "createSupportRequest",
  "scheduleReminder",
  "logCheckinDraft",
]);

function isSafeDocId(id) {
  return typeof id === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(id) && id !== "." && id !== "..";
}

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

export function registerWp18Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb =
    deps.getDb ??
    (() => {
      const app = getAdmin();
      return app ? getFirestore(app) : null;
    });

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
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in before using assistant persistence.");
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
        "Cannot access assistant persistence while account deletion or wipe is active.",
      );
      return null;
    }
    const dataGeneration =
      typeof lcSnap.data()?.dataGeneration === "number" ? lcSnap.data().dataGeneration : 1;
    return { uid: user.uid, db, dataGeneration };
  }

  targetApp.post("/api/assistant/sessions/:sessionId/messages", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db, dataGeneration } = ctx;
      const sessionId = req.params?.sessionId;
      if (!isSafeDocId(sessionId)) {
        return sendSafeError(res, 400, "INVALID_SESSION_ID", "Invalid assistant session ID.");
      }

      const body = req.body && typeof req.body === "object" ? req.body : {};
      const content = body.content;
      const operationId = body.operationId;
      if (!isSafeDocId(operationId)) {
        return sendSafeError(res, 400, "INVALID_OPERATION_ID", "Invalid operationId.");
      }
      if (typeof content !== "string" || content.trim().length < 1 || content.length > 8000) {
        return sendSafeError(
          res,
          400,
          "INVALID_MESSAGE_CONTENT",
          "Message content must be 1 to 8000 characters.",
        );
      }

      const sessionRef = db.doc(`users/${uid}/agentSessions/${sessionId}`);
      const messageId = `msg_${operationId}`.slice(0, 128);
      const msgRef = sessionRef.collection("messages").doc(messageId);

      const outcome = await db.runTransaction(async (tx) => {
        const [sessionSnap, msgSnap] = await Promise.all([tx.get(sessionRef), tx.get(msgRef)]);
        if (!sessionSnap.exists) {
          return { status: 404, code: "SESSION_NOT_FOUND" };
        }
        if (sessionSnap.data()?.isTemporary === true) {
          return { status: 400, code: "TEMPORARY_SESSION_NOT_PERSISTED" };
        }
        if (msgSnap.exists) {
          return { status: 200, duplicate: true, messageId };
        }
        tx.set(msgRef, {
          role: "assistant",
          content,
          operationId,
          schemaVersion: 2,
          dataGeneration,
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.update(sessionRef, {
          messageCount: FieldValue.increment(1),
          lastActivityAt: FieldValue.serverTimestamp(),
        });
        return { status: 200, duplicate: false, messageId };
      });

      if (outcome.status !== 200) {
        return sendSafeError(
          res,
          outcome.status,
          outcome.code,
          outcome.code === "SESSION_NOT_FOUND"
            ? "Assistant session not found."
            : "Temporary sessions cannot be persisted.",
        );
      }

      return res.json({
        ok: true,
        duplicate: outcome.duplicate,
        messageId: outcome.messageId,
      });
    } catch (err) {
      safeLog("error", "assistant_message_persist_failed", { message: err?.message });
      return sendSafeError(
        res,
        500,
        "ASSISTANT_MESSAGE_FAILED",
        "Could not persist assistant reply.",
      );
    }
  });

  targetApp.post("/api/assistant/sessions/:sessionId/delete", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db } = ctx;
      const sessionId = req.params?.sessionId;
      if (!isSafeDocId(sessionId)) {
        return sendSafeError(res, 400, "INVALID_SESSION_ID", "Invalid assistant session ID.");
      }

      const sessionRef = db.doc(`users/${uid}/agentSessions/${sessionId}`);
      const sessionSnap = await sessionRef.get();
      if (!sessionSnap.exists) {
        return sendSafeError(res, 404, "SESSION_NOT_FOUND", "Assistant session not found.");
      }

      for (;;) {
        const msgSnap = await sessionRef.collection("messages").limit(250).get();
        if (msgSnap.empty) break;
        const batch = db.batch();
        for (const d of msgSnap.docs) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
      await sessionRef.delete();

      safeLog("info", "assistant_session_deleted", { uid, sessionId });
      return res.json({ ok: true, deleted: true, sessionId });
    } catch (err) {
      safeLog("error", "assistant_session_delete_failed", { message: err?.message });
      return sendSafeError(
        res,
        500,
        "ASSISTANT_SESSION_DELETE_FAILED",
        "Could not delete assistant session.",
      );
    }
  });

  targetApp.post("/api/assistant/actions/confirm", async (req, res) => {
    try {
      const ctx = await authenticateAndCheckLifecycle(req, res);
      if (!ctx) return;
      const { uid, db, dataGeneration } = ctx;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const actionName = body.actionName;
      const operationId = body.operationId;
      const sessionId = body.sessionId;

      if (typeof actionName !== "string" || !ALLOWED_CONFIRMED_ACTIONS.has(actionName)) {
        return sendSafeError(
          res,
          400,
          "DISALLOWED_ACTION",
          "Requested assistant action is not in the confirmed allowlist.",
        );
      }
      if (!isSafeDocId(operationId)) {
        return sendSafeError(res, 400, "INVALID_OPERATION_ID", "Invalid operationId.");
      }
      if (sessionId !== undefined && sessionId !== null && !isSafeDocId(sessionId)) {
        return sendSafeError(res, 400, "INVALID_SESSION_ID", "Invalid sessionId.");
      }

      const receiptId = `action_${operationId}`.slice(0, 128);
      const receiptRef = db.doc(`users/${uid}/operationReceipts/${receiptId}`);

      const outcome = await db.runTransaction(async (tx) => {
        const snap = await tx.get(receiptRef);
        if (snap.exists) {
          return { duplicate: true, receiptId };
        }
        tx.set(receiptRef, {
          receiptId,
          operationId,
          actionName,
          ...(sessionId ? { sessionId } : {}),
          status: "confirmed",
          dataGeneration,
          createdAt: FieldValue.serverTimestamp(),
        });
        return { duplicate: false, receiptId };
      });

      return res.json({
        ok: true,
        duplicate: outcome.duplicate,
        receiptId: outcome.receiptId,
        actionName,
      });
    } catch (err) {
      safeLog("error", "assistant_action_confirm_failed", { message: err?.message });
      return sendSafeError(
        res,
        500,
        "ACTION_CONFIRM_FAILED",
        "Could not record confirmed assistant action.",
      );
    }
  });
}
