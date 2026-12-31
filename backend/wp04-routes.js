import { createHash, randomUUID } from "node:crypto";
import { getFirestore } from "firebase-admin/firestore";
import { routeCompletion } from "./ai-provider-router.js";
import { reserveBudget } from "./ai-capacity.js";
import { executeWebSearch } from "./web-search.js";
import { convertAndImproveTranscript } from "./conversational-checkin.js";
import { interpretUserInput } from "./interpretation-orchestrator.js";
import { understandMedicalDocument } from "./document-understanding.js";
import { verifyIdToken, getAdminApp } from "./firebase-admin.js";
import { sendPasswordResetOtp, verifyPasswordResetOtp, resetPasswordWithToken } from "./auth-otp.js";
import {
  assertPurposeConsent,
  getQualifiedProviderAllowlist,
  ROUTE_PURPOSE_MAP,
  sanitizeOutboundAiContext,
} from "./consent-guard.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

export const SUPPORT_EMAIL_FORWARDING_ENABLED = false;
export const ALLOWED_SUPPORT_TYPES = Object.freeze([
  "question",
  "bug",
  "data_correction",
  "account",
  "feedback",
  "feature",
]);

function normalizeAiSubpath(pathStr) {
  const cleaned = String(pathStr || "").replace(/\/+$/, "").toLowerCase();
  return cleaned || "/";
}

export function registerWp04Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const checkBudget = deps.reserveBudget ?? reserveBudget;
  const runCompletion = deps.routeCompletion ?? routeCompletion;
  const runInterpret = deps.interpretUserInput ?? interpretUserInput;
  const runTranscript = deps.convertAndImproveTranscript ?? convertAndImproveTranscript;
  const runUnderstandDoc = deps.understandMedicalDocument ?? understandMedicalDocument;
  const runSearch = deps.executeWebSearch ?? executeWebSearch;
  const sendEmail = deps.sendSupportEmailFn ?? deps.sendEmail ?? null;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const getSupportTo = () => (deps.supportEmailTo !== undefined ? deps.supportEmailTo : process.env.SUPPORT_EMAIL_TO || "");
  const getResendKey = () => (deps.resendApiKey !== undefined ? deps.resendApiKey : process.env.RESEND_API_KEY || "");
  const getWebhookUrl = () => (deps.supportWebhookUrl !== undefined ? deps.supportWebhookUrl : process.env.SUPPORT_EMAIL_WEBHOOK_URL || "");
  const isForwardingEnabled = () =>
    deps.supportEmailForwardingEnabled !== undefined
      ? deps.supportEmailForwardingEnabled === true
      : SUPPORT_EMAIL_FORWARDING_ENABLED && process.env.SUPPORT_EMAIL_FORWARDING_ENABLED === "true";

  // Authenticated & OAD-004 guarded diagnostics (never calls testProvider when allowlist is empty)
  targetApp.use("/api/ai", async (req, res, next) => {
    try {
      const token = /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1];
      if (!token) return sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to use AI features.");
      if (!getAdmin() && !deps.verifyIdToken) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "AI authentication is unavailable.");
      }
      const user = await verifyToken(token);
      if (!user?.uid) return sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to use AI features.");

      const subpath = normalizeAiSubpath(req.path);
      if (subpath === "/diagnostics") {
        if (user.admin !== true) return res.sendStatus(403);
        const allowlist = deps.allowlist ?? getQualifiedProviderAllowlist();
        return res.status(200).json({
          ok: true,
          providers: [],
          qualifiedCount: allowlist.length,
          message: allowlist.length === 0 ? "No qualified external AI providers enabled (OAD-004)." : "Diagnostics available.",
        });
      }

      const purpose = ROUTE_PURPOSE_MAP[subpath];
      if (!purpose) {
        return sendSafeError(res, 404, "UNKNOWN_AI_ROUTE", "Unknown AI endpoint.");
      }

      const db = getDb();
      if (purpose === "webSearch") {
        return sendSafeError(res, 403, "WEB_SEARCH_DISABLED", "External web search is disabled.");
      }
      const consent = await assertPurposeConsent(db, user.uid, purpose);
      if (!consent.ok) {
        return sendSafeError(res, consent.status, consent.code, "Explicit purpose consent is required.");
      }

      const allowlist = deps.allowlist ?? getQualifiedProviderAllowlist();
      if (allowlist.length === 0) {
        return res.status(503).json({
          ok: false,
          code: "PROVIDER_NOT_QUALIFIED",
          fallback: true,
          error: "No qualified external AI provider is enabled.",
        });
      }

      const requestedProvider = req.body?.provider ? String(req.body.provider).toLowerCase() : null;
      if (requestedProvider && !allowlist.includes(requestedProvider)) {
        return sendSafeError(res, 403, "PROVIDER_NOT_QUALIFIED", "Requested AI provider is not qualified.");
      }

      const userKey = createHash("sha256").update(user.uid).digest("hex");
      if (!(await checkBudget([{ id: "user-" + userKey, window: Math.floor(nowFn() / 60000), cost: 1, limit: 20 }]))) {
        return sendSafeError(res, 429, "RATE_LIMITED", "AI request limit reached. Try again shortly.");
      }

      const sanitized = await sanitizeOutboundAiContext(db, user.uid, purpose, req.body?.userContext);
      if (!sanitized.ok) {
        return sendSafeError(res, 503, "CONSENT_STORE_UNAVAILABLE", "Unable to verify outbound tracker policy.");
      }

      req.authUser = user;
      req.aiAllowlist = allowlist;
      req.sanitizedUserContext = sanitized.context;
      next();
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "AI access is temporarily unavailable.");
    }
  });

  targetApp.post("/api/ai/complete", async (req, res) => {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    if (messages.some((m) => !m || typeof m.content !== "string" || !["user", "assistant", "system"].includes(m.role))) {
      return sendSafeError(res, 400, "INVALID_REQUEST", "Invalid chat message.");
    }
    if (!messages.length) return sendSafeError(res, 400, "INVALID_REQUEST", "At least one message is required.");
    try {
      return res.status(200).json(await runCompletion({
        task: req.body?.task === "insights" ? "insights" : "assistant",
        reserveBudget: checkBudget,
        allowlist: req.aiAllowlist,
        messages,
        temperature: req.body?.temperature,
        maxTokens: Math.max(1, Math.min(3500, Math.floor(Number(req.body?.maxTokens ?? req.body?.max_tokens) || 900))),
        json: req.body?.json === true,
      }));
    } catch {
      return sendSafeError(res, 500, "AI_FAILED", "AI completion failed.");
    }
  });

  targetApp.post("/api/ai/search", async (req, res) => {
    const query = typeof req.body?.query === "string" ? req.body.query : "";
    if (!query.trim()) return sendSafeError(res, 400, "INVALID_REQUEST", "Query is required.");
    try {
      return res.status(200).json(await runSearch(query));
    } catch {
      return sendSafeError(res, 500, "SEARCH_FAILED", "Web search failed.");
    }
  });

  targetApp.post("/api/ai/interpret", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    const language = typeof req.body?.language === "string" ? req.body.language : "en";
    if (!text.trim()) return sendSafeError(res, 400, "INVALID_REQUEST", "Text is required.");
    try {
      return res.status(200).json(await runInterpret(text, language, req.sanitizedUserContext, { reserveBudget: checkBudget }));
    } catch {
      return sendSafeError(res, 500, "INTERPRET_FAILED", "Interpretation failed.");
    }
  });

  targetApp.post("/api/ai/extract-checkin", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    const language = typeof req.body?.language === "string" ? req.body.language : "en";
    if (!text.trim()) return sendSafeError(res, 400, "INVALID_REQUEST", "Text is required.");
    try {
      return res.status(200).json(await runInterpret(text, language, req.sanitizedUserContext, { reserveBudget: checkBudget, documentInput: req.body?.documentInput === true }));
    } catch {
      return sendSafeError(res, 500, "EXTRACT_FAILED", "Conversational extraction failed.");
    }
  });

  targetApp.post("/api/ai/improve-transcript", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    const language = typeof req.body?.language === "string" ? req.body.language : "en";
    if (!text.trim()) return sendSafeError(res, 400, "INVALID_REQUEST", "Text is required.");
    try {
      return res.status(200).json(await runTranscript(text, language, { reserveBudget: checkBudget }));
    } catch {
      return sendSafeError(res, 500, "TRANSCRIPT_FAILED", "Transcript improvement failed.");
    }
  });

  targetApp.post("/api/ai/understand-document", async (req, res) => {
    const pages = Array.isArray(req.body?.pages) ? req.body.pages : [];
    const reportMeta = req.body?.reportMeta || {};
    if (pages.some((page) => !page || typeof page.text !== "string")) {
      return sendSafeError(res, 400, "INVALID_REQUEST", "Invalid document page.");
    }
    if (!pages.length) return sendSafeError(res, 400, "INVALID_REQUEST", "At least one page is required.");
    try {
      const outcome = await runUnderstandDoc(pages, reportMeta, { reserveBudget: checkBudget });
      return res.status(200).json({ ok: true, data: outcome });
    } catch {
      return sendSafeError(res, 500, "DOCUMENT_FAILED", "Document understanding failed.");
    }
  });

  // Authoritative Support Ticket Endpoint (OAD-003): persistent rate limit + idempotent requestId
  targetApp.post("/api/support/email", async (req, res) => {
    let user;
    try {
      const token = /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1];
      if (!token) return sendSafeError(res, 401, "UNAUTHENTICATED", "Authentication is required for support requests.");
      if (!getAdmin() && !deps.verifyIdToken) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Support authentication is unavailable.");
      }
      user = await verifyToken(token);
      if (!user?.uid) return sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Support authentication is unavailable.");
    }

    const body = req.body ?? {};
    if (body.uid !== undefined && body.uid !== user.uid) {
      return sendSafeError(res, 403, "FORBIDDEN_IDENTITY", "Forged user identity rejected.");
    }
    if (body.recipient !== undefined) {
      return sendSafeError(res, 400, "FORBIDDEN_RECIPIENT", "Client-supplied recipient is not permitted.");
    }

    const type = typeof body.type === "string" ? body.type : "question";
    const priority = typeof body.priority === "string" ? body.priority : "normal";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const emailForwardingConsent = body.emailForwardingConsent === true;
    const rawRequestId = typeof body.requestId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(body.requestId)
      ? body.requestId
      : randomUUID();

    if (!ALLOWED_SUPPORT_TYPES.includes(type)) {
      return sendSafeError(res, 400, "INVALID_REQUEST", "Invalid support request type.");
    }
    if (!["low", "normal", "high"].includes(priority)) {
      return sendSafeError(res, 400, "INVALID_REQUEST", "Invalid support priority.");
    }
    if (reason.length < 3 || reason.length > 200 || message.length > 2000) {
      return sendSafeError(res, 400, "INVALID_REQUEST", "Support summary (3-200 chars) and details (<=2000 chars) are required.");
    }

    const db = getDb();
    if (!db) {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Support ticket storage is unavailable.");
    }

    const now = nowFn();
    const hourWindow = Math.floor(now / 3600000);
    const ticketId = `${user.uid}_${rawRequestId}`;
    const ticketRef = db.collection("supportTickets").doc(ticketId);
    const rateRef = db.collection("supportRateLimits").doc(`${user.uid}_${hourWindow}`);

    let txResult;
    try {
      txResult = await db.runTransaction(async (tx) => {
        const existingTicket = await tx.get(ticketRef);
        if (existingTicket.exists) {
          return { ok: true, duplicate: true, ticketId };
        }
        const rateSnap = await tx.get(rateRef);
        const rateCount = rateSnap.exists ? (rateSnap.data()?.count || 0) : 0;
        if (rateCount >= 5) {
          return { ok: false, status: 429, code: "RATE_LIMITED" };
        }
        tx.set(rateRef, {
          uid: user.uid,
          hourWindow,
          count: rateCount + 1,
          expiresAt: now + 2 * 3600000,
        });
        tx.set(ticketRef, {
          uid: user.uid,
          requestId: rawRequestId,
          type,
          priority,
          summary: reason,
          details: message,
          emailForwardingConsented: emailForwardingConsent,
          emailForwarded: false,
          status: "received",
          createdAt: new Date(now),
        });
        return { ok: true, duplicate: false, ticketId };
      });
    } catch {
      safeLog("error", "support_ticket_transaction_failed", { uid: user.uid, code: "SERVICE_UNAVAILABLE" });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Could not persist support ticket.");
    }

    if (!txResult.ok) {
      return sendSafeError(res, 429, "RATE_LIMITED", "Support request limit (5 per hour) reached.");
    }
    if (txResult.duplicate) {
      safeLog("info", "support_ticket_duplicate", { uid: user.uid, ticketId, duplicate: true });
      return res.status(200).json({
        ok: true,
        duplicate: true,
        ticketId,
        stored: true,
        emailForwarded: false,
        forwardingStatus: "duplicate_ignored",
      });
    }

    const configuredRecipient = getSupportTo();
    const apiKey = getResendKey();
    const webhookUrl = getWebhookUrl();
    if (!isForwardingEnabled()) {
      safeLog("info", "support_ticket_stored", { uid: user.uid, ticketId: ticketRef.id, forwarded: false, reason: "forwarding_disabled_inc0" });
      return res.status(200).json({ ok: true, ticketId: ticketRef.id, stored: true, emailForwarded: false, forwardingDisabledByGate: "OAD-003", forwardingStatus: "forwarding_disabled_inc0" });
    }
    if (!emailForwardingConsent) {
      safeLog("info", "support_ticket_stored", { uid: user.uid, ticketId, forwarded: false, reason: "consent_not_granted" });
      return res.status(200).json({ ok: true, ticketId, stored: true, emailForwarded: false, forwardingStatus: "consent_not_granted" });
    }
    if (!sendEmail && !webhookUrl && (!configuredRecipient || !apiKey)) {
      safeLog("info", "support_ticket_stored", { uid: user.uid, ticketId, forwarded: false, reason: "forwarding_unconfigured" });
      return res.status(200).json({ ok: true, ticketId, stored: true, emailForwarded: false, forwardingStatus: "forwarding_unconfigured" });
    }

    const nonPhiMetadata = {
      ticketId,
      category: type,
      priority,
      createdAt: new Date(now).toISOString(),
    };

    try {
      const dispatch = sendEmail
        ? await sendEmail(nonPhiMetadata)
        : webhookUrl
          ? await fetch(webhookUrl, {
              method: "POST",
              signal: AbortSignal.timeout(8000),
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(nonPhiMetadata),
            })
          : await fetch("https://api.resend.com/emails", {
              method: "POST",
              signal: AbortSignal.timeout(8000),
              headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
              body: JSON.stringify({
                from: process.env.SUPPORT_EMAIL_FROM || "HealthGuardian Support <onboarding@resend.dev>",
                to: [configuredRecipient],
                subject: `[HealthGuardian Support] Ticket ${ticketId} (${type})`,
                text: `Ticket ID: ${ticketId}\nCategory: ${type}\nPriority: ${priority}\nCreated: ${nonPhiMetadata.createdAt}`,
              }),
            });
      const ok = Boolean(dispatch?.ok);
      if (ok) {
        await ticketRef.update({ emailForwarded: true });
      }
      safeLog("info", "support_ticket_forwarded", { uid: user.uid, ticketId, emailForwarded: ok });
      return res.status(200).json({ ok: true, ticketId, stored: true, emailForwarded: ok, forwardingStatus: ok ? "forwarded" : "forwarding_failed" });
    } catch {
      safeLog("warn", "support_email_dispatch_failed", { uid: user.uid, ticketId, reason: "forwarding_failed" });
      return res.status(200).json({ ok: true, ticketId, stored: true, emailForwarded: false, forwardingStatus: "forwarding_failed" });
    }
  });

  targetApp.get("/api/support/tickets", async (req, res) => {
    try {
      const token = /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1];
      if (!token) return sendSafeError(res, 401, "UNAUTHENTICATED", "Authentication is required.");
      const user = await verifyToken(token);
      if (!user?.uid) return sendSafeError(res, 401, "UNAUTHENTICATED", "Invalid authentication token.");
      const db = getDb();
      if (!db) return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Support ticket storage is unavailable.");
      const snap = await db.collection("supportTickets").where("uid", "==", user.uid).get();
      return res.status(200).json({
        ok: true,
        tickets: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      });
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Support ticket storage is unavailable.");
    }
  });

  const otpDeps = deps.otpDeps ?? {};
  targetApp.post("/api/auth/otp/send", async (req, res) => {
    try {
      const result = await sendPasswordResetOtp(req.body?.email, req.ip || "", otpDeps);
      return res.status(result.status || (result.ok ? 200 : 400)).json(result);
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Password reset service is temporarily unavailable.");
    }
  });

  targetApp.post("/api/auth/otp/verify", async (req, res) => {
    try {
      const result = await verifyPasswordResetOtp(req.body?.email, req.body?.otp, otpDeps);
      return res.status(result.status || (result.ok ? 200 : 400)).json(result);
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Password reset service is temporarily unavailable.");
    }
  });

  targetApp.post("/api/auth/otp/reset-password", async (req, res) => {
    try {
      const result = await resetPasswordWithToken(req.body?.resetSessionToken, req.body?.newPassword, otpDeps);
      return res.status(result.status || (result.ok ? 200 : 400)).json(result);
    } catch {
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Password reset service is temporarily unavailable.");
    }
  });
}
