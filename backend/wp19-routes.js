import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import {
  getQualificationStatusSummary,
  getQualifiedProviderAllowlist,
} from "./provider-qualification.js";
import { interpretUserInput } from "./interpretation-orchestrator.js";
import { sendSafeError } from "./safe-logger.js";

function parseBearerToken(req) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || null;
}

export function registerWp19Routes(targetApp, deps = {}) {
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
    if (!user?.uid) {
      sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to view AI qualification status.");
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
        "ACCOUNT_DELETION_PENDING",
        "AI assisted capture is unavailable while account deletion or wipe is active.",
      );
      return null;
    }
    return { user, db };
  }

  targetApp.get("/api/ai/qualification-status", async (req, res) => {
    try {
      const auth = await authenticateAndCheckLifecycle(req, res);
      if (!auth) return;
      const records = typeof deps.getRecords === "function" ? deps.getRecords() : undefined;
      return res.status(200).json({
        ok: true,
        fallbackMode: "deterministic_local",
        ...getQualificationStatusSummary(records),
      });
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Unable to evaluate AI qualification status.");
    }
  });

  targetApp.post("/api/ai/interpret-checkin", async (req, res) => {
    try {
      const auth = await authenticateAndCheckLifecycle(req, res);
      if (!auth) return;
      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      const rawLang = typeof req.body?.language === "string" ? req.body.language.trim().toLowerCase() : "en";
      const language = rawLang === "ta" || rawLang.startsWith("ta-") ? "ta" : rawLang === "hi" || rawLang.startsWith("hi-") ? "hi" : "en";
      if (!text) {
        return sendSafeError(res, 400, "INVALID_REQUEST", "Check-in text is required.");
      }
      if (text.length > 4000) {
        return sendSafeError(res, 400, "INVALID_REQUEST", "Check-in text exceeds 4000 character limit.");
      }

      const allowlist = getQualifiedProviderAllowlist();
      const result = await interpretUserInput(text, language, {}, {
        completionRouter: async () => ({
          ok: false,
          fallback: true,
          provider: null,
          model: null,
          error: "No qualified external AI provider is enabled (OAD-004).",
        }),
      });

      return res.status(200).json({
        ...result,
        oad004Gated: allowlist.length === 0,
        mode: "deterministic_local",
        qualifiedProviders: allowlist,
      });
    } catch {
      return sendSafeError(res, 500, "INTERPRET_FAILED", "Local check-in interpretation failed.");
    }
  });
}
