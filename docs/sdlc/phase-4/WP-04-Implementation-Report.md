# `WP-04` Implementation Report — Fail-Closed OTP, Authenticated Support API, Server Consent Enforcement & Redacting Logger

## 1. Work Package Scope & Traceability
- **Work Package:** `WP-04` (`INC-0`, P0 Foundation)
- **Requirements / Gaps / Decisions:** `FR-003`, `FR-049`, `FR-050` (early server guard), `NFR-002`, `NFR-003`, `NFR-004` (early server guard) | `GAP-003`, `GAP-006`, `GAP-019`, `GAP-025` | `OAD-003`, `OAD-004`

## 2. Reverse-Engineered Baseline Findings & Changes
- **Created:**
  - `backend/safe-logger.js` — Strict `ALLOWED_LOG_FIELDS` allowlisted structured logger (`safeLog`, `sanitizeLogMeta`, `redactString`, `sendSafeError`) protecting `ts`/`level`/`event` from override and excluding `rawOtp`, `text`, `pages`, credentials, emails, and PHI.
  - `backend/consent-guard.js` — Server-side `OAD-004` gate (`getQualifiedProviderAllowlist()` always `[]` in `INC-0`), `assertPurposeConsent`, and `sanitizeOutboundAiContext` strict purpose-specific outbound allowlist verifying `isSensitive === false` in Firestore `trackerDefinitions`.
  - `backend/wp04-routes.js` — Single authoritative Express route registration (`registerWp04Routes`) mounted by `server.js` (zero duplication), normalizing case/trailing slashes, returning `404 UNKNOWN_AI_ROUTE` on unknown `/api/ai/*`, gating `/api/ai/diagnostics` to `[]`, and persisting support tickets via atomic `db.runTransaction` (`supportTickets/{uid}_{requestId}` + `supportRateLimits`).
  - `backend/test-wp04-security.js` — `6` comprehensive security suites covering `WP04-R001`–`WP04-R007`.
- **Modified:**
  - `backend/auth-otp.js` — Atomic `db.runTransaction` OTP issuance & durable `otpRate_{emailHash}` / `otpIp_{ipHash}` cooldown/abuse counters surviving lockout/expiry; HMAC-SHA256 server-secret hashing; email delivery strictly outside transaction with `8s` timeout.
  - `backend/server.js` — Imports and mounts `registerWp04Routes` from `./wp04-routes.js` (removed duplicate routes & `/api/ai/diagnostics` loop); global error handler uses `safeLog` + `sendSafeError`.
  - `backend/ai-provider-router.js` & `backend/test-ai-router-mocks.js` — `routeCompletion` & `testProvider` fail closed when `allowlist` is missing or empty (`OAD-004`).
  - `frontend/src/routes/app/support.tsx` — Single authoritative `POST /api/support/email` submission with Bearer auth and stable `requestId` (removed duplicate direct Firestore write).
  - `scripts/run-unit-tests.mjs` — Added `backend/test-wp04-security.js` to `test:ci:unit`.

## 3. Security & Policy Boundaries
- **Empty Provider Allowlist (`OAD-004`):** `DEFAULT_PROVIDER_ALLOWLIST = []`; existing adapters remain preserved but disabled until 13-point qualification.
- **External Web Search Disabled (`INC-0`):** `/api/ai/search` returns `403 WEB_SEARCH_DISABLED` unless `ALLOW_WEB_SEARCH === 'true'` and consent + allowlist pass.
- **Support Email Forwarding (`OAD-003`):** Hardcoded recipient removed; forwarding requires `emailForwardingConsent === true`, configured `SUPPORT_EMAIL_TO`, and `RESEND_API_KEY` (disabled by default).
- **No Paid TTL / No Live Emails:** Application-managed `otpSessions` retention only; `0` real emails or live AI calls executed.
