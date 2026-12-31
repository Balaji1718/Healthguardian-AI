import { getQualifiedProviderAllowlist as resolveQualifiedAllowlist } from "./provider-qualification.js";

export const DEFAULT_PROVIDER_ALLOWLIST = Object.freeze([]);

export const ROUTE_PURPOSE_MAP = Object.freeze({
  "/complete": "assistantChat",
  "/search": "webSearch",
  "/interpret": "aiCheckin",
  "/extract-checkin": "aiCheckin",
  "/improve-transcript": "voice",
  "/understand-document": "remoteOcr",
});

/**
 * During INC-0/INC-5, environment variables alone MUST NOT qualify any external provider.
 * The default qualified provider allowlist is always empty until OAD-004 13-point sign-off.
 */
export function getQualifiedProviderAllowlist(records) {
  if (Array.isArray(records)) {
    return resolveQualifiedAllowlist(records);
  }
  return [...DEFAULT_PROVIDER_ALLOWLIST];
}

export async function assertPurposeConsent(db, uid, purpose) {
  if (!db || !uid || !purpose) {
    return { ok: false, status: 503, code: "CONSENT_STORE_UNAVAILABLE" };
  }
  try {
    const snap = await db
      .collection("users")
      .doc(uid)
      .collection("healthProfile")
      .doc("main")
      .get();
    if (!snap.exists) {
      return { ok: false, status: 403, code: "CONSENT_REQUIRED" };
    }
    const data = snap.data();
    const consents = data?.consents;
    if (!consents || typeof consents !== "object" || consents[purpose] !== true) {
      return { ok: false, status: 403, code: "CONSENT_REQUIRED" };
    }
    return { ok: true, consentRevision: data.consentRevision ?? 0 };
  } catch {
    return { ok: false, status: 503, code: "CONSENT_STORE_UNAVAILABLE" };
  }
}

/**
 * Strict purpose-specific outbound data allowlist (WP04-R003).
 * Never relies on key-removal alone: only explicitly allowlisted, non-sensitive
 * fields survive. If trackerDefinitions cannot be queried or a tracker is missing/sensitive,
 * custom tracker data is blocked (omitted).
 */
export async function sanitizeOutboundAiContext(db, uid, purpose, rawContext) {
  if (!db || !uid || !purpose) {
    return { ok: false, context: {} };
  }
  if (!rawContext || typeof rawContext !== "object" || Array.isArray(rawContext)) {
    return { ok: true, context: {} };
  }

  const allowedContext = {};
  if (typeof rawContext.preferredLanguage === "string" && ["en", "ta", "hi"].includes(rawContext.preferredLanguage)) {
    allowedContext.preferredLanguage = rawContext.preferredLanguage;
  }
  if (typeof rawContext.timezone === "string" && rawContext.timezone.length <= 64) {
    allowedContext.timezone = rawContext.timezone;
  }

  if (purpose === "aiCheckin" && rawContext.customValues && typeof rawContext.customValues === "object") {
    let nonSensitiveIds;
    try {
      const snap = await db
        .collection("users")
        .doc(uid)
        .collection("trackerDefinitions")
        .get();
      nonSensitiveIds = new Set();
      for (const doc of snap.docs) {
        const def = doc.data();
        if (def && def.isSensitive === false) {
          nonSensitiveIds.add(doc.id);
        }
      }
    } catch {
      return { ok: false, context: {} };
    }

    const safeCustomValues = {};
    for (const [trackerId, entry] of Object.entries(rawContext.customValues)) {
      if (!nonSensitiveIds.has(trackerId)) continue;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const safeEntry = {};
      if (typeof entry.numericValue === "number" && Number.isFinite(entry.numericValue)) {
        safeEntry.numericValue = entry.numericValue;
      }
      if (typeof entry.booleanValue === "boolean") {
        safeEntry.booleanValue = entry.booleanValue;
      }
      if (typeof entry.unit === "string" && entry.unit.length <= 20) {
        safeEntry.unit = entry.unit;
      }
      if (Object.keys(safeEntry).length > 0) {
        safeCustomValues[trackerId] = safeEntry;
      }
    }
    if (Object.keys(safeCustomValues).length > 0) {
      allowedContext.customValues = safeCustomValues;
    }
  }

  return { ok: true, context: allowedContext };
}
