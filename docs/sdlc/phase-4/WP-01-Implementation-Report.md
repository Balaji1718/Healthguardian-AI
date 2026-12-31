# `WP-01` Implementation Report — Isolate Sample/Demo Data Sandbox (`GAP-001A`)

## 1. Work Package Scope & Traceability
- **Work Package:** `WP-01` (`INC-0`, P0 Foundation)
- **Requirements / Capabilities / Gaps:** `FR-054` | `FE-046` | `GAP-001A`, `GAP-002`

## 2. Reverse-Engineered Demo-Data Paths (Step 1)
- `frontend/src/services/sampleData/sampleProfile.ts`:
  - Previously used un-namespaced `SAMPLE_STORAGE_KEY = "healthguardian_is_sample_profile"` in `localStorage`.
  - `loadSampleHealthProfile(uid)` previously wrote 7 check-ins via `saveCheckin(uid, ...)` and 1 goal via `createGoal(uid, ...)` into real Firestore collections.
  - `clearSampleHealthProfile(uid)` previously called `deleteAllHealthData(uid)` (**GAP-001A**), wiping all real user health records, goals, reports, and risk assessments.
- `frontend/src/routes/app/dashboard.tsx`:
  - Consumed `isSampleProfileActive()`, `loadSampleHealthProfile(uid)`, `clearSampleHealthProfile(uid)` and triggered `syncPatternNotifications` / `syncAdaptiveNotifications` against displayed check-ins.
- `frontend/src/features/health/queries.ts` & `frontend/src/services/firebase/auth.ts`:
  - `useAnalysis` / `useGoals` read Firestore repositories; `logout` does not clear `localStorage` flags, causing global `SAMPLE_STORAGE_KEY` to leak across accounts.

## 3. Files Created & Modified
- **Modified:**
  - `frontend/src/services/sampleData/sampleProfile.ts` — Removed all `repositories.ts` imports (`deleteAllHealthData`, `saveCheckin`, `createGoal`). Implemented an **isolated UID-namespaced in-memory sandbox** (`memorySandboxes` Map; resets on page reload so `localStorage.removeItem`/`setItem` failures can never resurrect cleared demo state), `isSampleProfileActive(uid)`, `getSampleCheckins(uid)`, `getSampleGoals(uid)`, read-only `hasLegacySampleFlag()`, `selectDashboardDemoScope(...)`, non-Firestore `loadSampleHealthProfile(uid)`, and sandbox-only `clearSampleHealthProfile(uid)`.
  - `frontend/src/routes/app/dashboard.tsx` — Switched to `isSampleProfileActive(uid)` and `selectDashboardDemoScope(...)`, ensuring `verifiedResults` is `[]` (no real medical results mixed into `mapHealthDataToAnatomy` or lab cards), `allowNotificationSync` is `false`, and `handleCompleteGoal` / `handleDeleteGoal` guard against `demo-*` IDs.
  - `scripts/run-unit-tests.mjs` — Added `frontend/tests/sample-sandbox.test.mjs` to `test:ci:unit`.
- **Created:**
  - `frontend/tests/sample-sandbox.test.mjs` — 6 regression tests covering `FCC-WP001`, `FCC-WP003`, `FCC-WP004`, repository boundaries, cross-UID isolation, and legacy preservation.

## 4. Acceptance Criteria & Legacy Preservation
- **Zero Personal Record Mutations:** Loading demo data writes only to `hg_demo_sandbox_v2:${uid}` (`0` Firestore writes).
- **Zero Destructive Deletion:** `clearSampleHealthProfile(uid)` never calls `deleteAllHealthData` and clears only `uid`'s sandbox.
- **Cross-Account Sandbox Isolation:** `hg_demo_sandbox_v2:${uid}` is keyed by `uid`; switching accounts exposes `0` demo records from another `uid`.
- **Legacy Preservation:** Pre-existing `healthguardian_is_sample_profile` and untagged/mixed Firestore records are never deleted or overwritten.
- **Scope Boundary:** Shared-device storage cleanup (`WP-05`), Firestore security rules (`WP-03`), and reauth-first account deletion/wipe (`WP-02`) remain **Not Started**.

## 5. Safe Rollback Condition
- Revert `frontend/src/services/sampleData/sampleProfile.ts` and `frontend/src/routes/app/dashboard.tsx` only by disabling the demo button; **never** roll back to `0dc3e7b`'s `deleteAllHealthData` implementation (`GAP-001A`).
