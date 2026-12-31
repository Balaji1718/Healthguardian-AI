# WP-19 Implementation Report — 13-Point AI Provider Qualification & Assisted Capture (`OAD-004`)

- **Work Package:** `WP-19` (`INC-5` Step 4)
- **Status:** **Implemented & Verified (Pending Review)**
- **Branch:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Independent Review Corrections Applied:** `WP19-R001`–`WP19-R003`

## 1. Summary of Changes

1. **13-Point AI Provider Qualification Framework (`OAD-004`):**
   - Created `backend/provider-qualification.js` defining `QUALIFICATION_CRITERIA` (`Q01`–`Q13`), `evaluateProviderQualification(record)` (requiring all 13 passed criteria with non-empty `evidence`, `legalSignOff === true`, `dpaExecuted === true`, `zeroTrainingAttested === true`, non-empty `attestedBy`, and valid ISO `attestedAt`), `getQualifiedProviderAllowlist(records)`, `getQualificationStatusSummary(records)`, `runBehavioralQualificationChecks(providerAdapter)`, and `runSyntheticQualificationSuite(providerAdapter?)`.
   - Connected `backend/consent-guard.js` (`getQualifiedProviderAllowlist`) to `backend/provider-qualification.js` while keeping `DEFAULT_PROVIDER_ALLOWLIST = []` fail-closed (environment variables alone never qualify external providers).

2. **Deterministic Local Fallback & Authenticated Routes:**
   - Enhanced `interpretWithRules` and `interpretUserInput` in `backend/interpretation-orchestrator.js`:
     - Preserves explicit zero statements (`"no exercise"`, `"zero minutes of exercise"`, `"didn't sleep"`, `"0 hours of sleep"`, `"no water"`, `"zero glasses of water"` -> `0`) while leaving unmentioned fields `null`.
     - Enforces `sys > dia` (`60..260` / `30..200`) on BP parsing, unit-appropriate bounds on blood glucose (`mmol/L`: `1..35`; `mg/dL`: `20..600`), and returns `bloodGlucoseUnit: bloodGlucose != null ? bloodGlucoseUnit : null` so unmentioned glucose never emits a fabricated `"mg/dL"` unit.
     - Marks deterministic local fallback responses with `oad004Gated: true` and `mode: "deterministic_local"`.
   - Created `backend/wp19-routes.js` (`registerWp19Routes`) mounted before `registerWp04Routes` in `backend/server.js`:
     - `GET /api/ai/qualification-status`: authenticated (`verifyIdToken` -> `401`) and lifecycle-checked (`users/{uid}/lifecycleState/main` -> `409` if missing or `deletionState !== "none"`), returning `fallbackMode: "deterministic_local"` alongside the 13-point `OAD-004` summary (`qualifiedCount: 0`, `failClosed: true`).
     - `POST /api/ai/interpret-checkin`: authenticated and lifecycle-checked deterministic local check-in extraction, rejecting `text.length > 4000` with `400 INVALID_REQUEST`, normalizing `language` strictly to `"en" | "ta" | "hi"`, and preserving the immediate emergency safety gate without calling external providers.
   - `backend/wp04-routes.js` continues to enforce `403 CONSENT_REQUIRED` / `503 PROVIDER_NOT_QUALIFIED` on `/api/ai/extract-checkin` and all external AI routes when consent is absent or the allowlist is empty.

3. **Frontend Assisted Capture Fallback, Disclosure & `en`/`ta`/`hi` Parity:**
   - Updated `frontend/src/services/ai/conversational-checkin.ts` (`extractCheckinFromText`) to fall back to `POST /api/ai/interpret-checkin` on both `403` (`CONSENT_REQUIRED`) and `503` (`PROVIDER_NOT_QUALIFIED`).
   - Added a `role="status"` `aria-live="polite"` Deterministic Local Mode (`OAD-004`) disclosure banner in `frontend/src/routes/app/checkin.tsx` displaying `aiQualification.localModeTitle`, `aiQualification.localModeBanner`, and `aiQualification.privacyGuarantee`.
   - Added `aiQualification` (`localModeTitle`, `localModeBanner`, `privacyGuarantee`) with 100% key parity across `frontend/src/locales/en.json`, `ta.json`, and `hi.json` (`844` keys each, zero unused keys).

4. **Verification Coverage:**
   - Extended `frontend/tests/wp19-provider-qualification.test.mjs` (wired into `scripts/run-unit-tests.mjs`) with runtime tests for `attestedBy`/`attestedAt`, behavioral qualification checks, BP/glucose bounds & spoken zero parity, and runtime `extractCheckinFromText` `403 -> local fallback`.
   - Extended `scripts/tests/wp19-emulator.test.mjs` (wired into `scripts/run-emulator-tests.mjs`) with `409 LIFECYCLE_UNINITIALIZED` and `400 INVALID_REQUEST` (`text.length > 4000`) checks.

## 2. Unverified Areas & Open `OAD-004` External Gates

- **No External AI Provider Qualified:** `QUALIFIED_HEALTH_PROVIDERS` / `DEFAULT_PROVIDER_ALLOWLIST` remains `[]`. No external LLM vendor has completed the 13-point `OAD-004` legal, DPA/health-addendum, zero-training, and security sign-off (`attestedBy` + `attestedAt`).
- **Live Provider Execution Untested:** `npm run test:ai-providers` was intentionally excluded and not executed; live external AI routing, latency SLAs, and vendor-side payload handling remain unverified until `OAD-004` qualification authorization.
- **Clinical & Production Gates:** `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`), `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`), and production deployment/hosting remain outside `WP-19` scope.
