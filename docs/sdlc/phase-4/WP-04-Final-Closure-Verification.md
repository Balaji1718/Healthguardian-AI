# `WP-04` Final Closure Verification (`WP04-FINAL-001`–`WP04-FINAL-005`)

- **Status:** `WP-04` is **Conditionally Accepted** under this authorization, subject to later formal integration and production validation (`OAD-003` / `OAD-004` / Phase 5–6 gates).
- **Mandatory Closure Gate Commands & Measured Results:**
  - `node --check` (7 backend files): `SYNTAX_EXIT=0`
  - `eslint` on changed frontend files (`support.tsx`, `schemas.ts`, `sampleProfile.ts`, `dashboard.tsx`): `FE_LINT_EXIT=0` (`0` errors, `0` warnings)
  - `tsc --noEmit`: `TSC_EXIT=0` (`0` errors)
  - `npm run test:ci:unit`: `CI_UNIT_EXIT=0` (`ci-unit-smoke.test.mjs` `10/10`, `test-wp04-security.js` `9/9`, `sample-sandbox.test.mjs` `6/6`, `tracking.test.mjs` `9/9`, `test:ai-router` `7/7`, `test:i18n` `309/309`)
  - `npm run test:ci:emulator`: `CI_EMU_EXIT=0` (`emulator-smoke.test.mjs` `1/1` + `firestore-rules.test.mjs` `16/16` = `17/17` passed)
  - `npm run build`: `BUILD_EXIT=0` (`✓ built in 8.79s`)

| Safeguard ID | Implementation | Verification Outcome |
|---|---|---|
| **WP04-FINAL-001** | `callProvider`, `routeCompletion`, and `testProvider` in `backend/ai-provider-router.js` enforce `getQualifiedProviderAllowlist()` (`[]` in `INC-0`), ignoring caller-supplied `allowlist` and env vars. | `test-wp04-security.js` (`WP04-FINAL-001`): `0` external `fetch` calls with synthetic `OPENAI_API_KEY` set; `test:ai-router` `7/7` pass via isolated `_mockRouterTest`. |
| **WP04-FINAL-002** | Removed ephemeral random fallback secret from `backend/auth-otp.js`; `getOtpServerSecret` requires `>=32`-char `OTP_HMAC_SECRET` or fails closed `503 SERVICE_UNAVAILABLE`. | `test-wp04-security.js` (`WP04-FINAL-002`): missing secret returns `503`; shared DB + secret across two independent instances verifies & resets cleanly. |
| **WP04-FINAL-003** | Account-bound `otpGen_{uid}` `recoveryGeneration` stored on `reset_session` and atomically incremented on password reset consumption (`backend/auth-otp.js`). | `test-wp04-security.js` (`WP04-FINAL-003`): resetting with token 2 invalidates token 1 (`400`) while preserving User B's recovery session (`200`). |
| **WP04-FINAL-004** | `SUPPORT_EMAIL_FORWARDING_ENABLED = false` in `backend/wp04-routes.js` blocks outbound email forwarding during `INC-0` even with consent + recipient + API key configured. | `test-wp04-security.js` (`WP04-FINAL-004`): `stored: true`, `emailForwarded: false`, `forwardingStatus: "forwarding_disabled_inc0"`, `0` emails sent. |
| **WP04-FINAL-005** | Reconciled `ALLOWED_SUPPORT_TYPES` across `schemas.ts`, `support.tsx`, and `wp04-routes.js`; `support.tsx` maintains stable `pendingRequestId` across retries, merges `GET /api/support/tickets` with legacy history, and removes staffed-review claim. | `test-wp04-security.js` (`WP04-FINAL-005`): all 5 displayed categories return `200` (`stored: true`); retry with same `requestId` deduplicated (`duplicate: true`). |
