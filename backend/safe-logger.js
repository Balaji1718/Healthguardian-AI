const ALLOWED_LOG_FIELDS = new Set([
  "uid",
  "uidPresent",
  "ticketId",
  "requestId",
  "forwarded",
  "emailForwarded",
  "forwardingStatus",
  "reason",
  "code",
  "status",
  "purpose",
  "route",
  "method",
  "duplicate",
]);

export function redactString(input) {
  let s = String(input ?? "");
  s = s.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED_TOKEN]");
  s = s.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_JWT]");
  s = s.replace(
    /\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,}|re_[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|nvapi-[A-Za-z0-9_-]{8,})\b/g,
    "[REDACTED_KEY]",
  );
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]");
  return s;
}

export function sanitizeLogMeta(meta) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    if (!ALLOWED_LOG_FIELDS.has(k)) continue;
    if (typeof v === "string") {
      out[k] = redactString(v).slice(0, 160);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    }
  }
  return out;
}

export function safeLog(level, event, meta = {}, sink = console) {
  const safeMeta = sanitizeLogMeta(meta);
  const payload = {
    ...safeMeta,
    ts: new Date().toISOString(),
    level: String(level),
    event: String(event),
  };
  const fn = level === "error" ? sink.error : level === "warn" ? sink.warn : sink.log;
  fn.call(sink, JSON.stringify(payload));
  return payload;
}

export function sendSafeError(res, status, code, message) {
  return res.status(status).json({
    ok: false,
    code,
    error: redactString(message),
  });
}
