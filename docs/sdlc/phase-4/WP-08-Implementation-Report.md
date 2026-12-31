# HealthGuardian AI — WP-08 Implementation Report

**Work Package:** `WP-08` (`INC-1` Step 1 — Canonical Check-in Validation, Historical Date/TZ Editing, Explicit `null` Clear & Multi-Reading IDs)
**Status:** Implemented & Verified (Pending Independent Review)
**Branch:** `review/tracking-reliability`
**Baseline Commit:** `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
**Scope & Addressed Items:** `FR-009`, `FR-010`, `FR-011`, `FR-012`, `FR-019`, `FE-006`, `FE-012`, `FE-014`, `GAP-008`, `GAP-009`, `WP08-R001`–`WP08-R004`, `WP08-FINAL-001`–`WP08-FINAL-002`

---

## 1. Summary of Changes

`WP-08` establishes canonical check-in validation parity across frontend Zod schemas and backend `WP-07` sync routes, adds direct historical/backdate calendar selection and `?date=YYYY-MM-DD` routing with clean state resets (`GAP-008`, `GAP-009`), separates **Keep/Exclude** vs **Set Value** vs **Explicit Clear (`null`)** in `CaptureReview` and `reviewPatch`, preserves per-field `fieldProvenance` on partial edits, and supports deterministic multi-reading `healthRecords` IDs (`{day}_{metric}_{occurrenceId}`).

---

## 2. Modified & Created Files

### 2.1 Validation, Domain Models & Sync Plumbing
1. `frontend/src/core/validation/schemas.ts`
   - Added `isValidCivilDate(day)`, `todayCivilInTimezone(timeZone)`, and `isFutureCivilDate(day, timeZone)`.
   - Tightened `checkinSchema`:
     - Optional `dateCivil` validated as a real `YYYY-MM-DD` calendar date (rejecting e.g. `2026-02-30`) and rejecting future-dated health observations (`Q-003`).
     - Cross-field `.superRefine(...)` enforcing paired BP (`systolicBP` and `diastolicBP` both present with `systolicBP > diastolicBP`, or both absent/`null`).
     - Enumerated `bloodGlucoseUnit` (`"" | "mg/dL" | "mmol/L" | null`) and `glucoseContext` (`"fasting" | "nonfasting" | "unknown" | null`).
     - Optional `occurrenceId` (`/^[A-Za-z0-9_-]{1,40}$/`) and nullable string/array fields for explicit `null` clears.
2. `frontend/src/models/index.ts`
   - Added `FieldProvenanceEntry` and optional `dateCivil`, `recordedTimezone`, `occurrenceId`, and `fieldProvenance` on `DailyCheckin`.
3. `frontend/src/features/checkin/syncQueue.ts`, `frontend/src/features/checkin/pending.ts`, `frontend/src/services/firebase/repositories.ts`
   - Forwarded optional `occurrenceId` through `SyncQueueOperation`, `drainSyncQueueForUser`, `commitCheckinOnServer`, and `submitCheckin`.
   - Added `tags`, `source`, and `verificationStatus` to `ALLOWED_SYNC_PAYLOAD_KEYS`.
   - Updated fallback `syncCheckinToHealthRecords` doc IDs to support `{checkinId}_{metric}_{occurrenceId}` when `occurrenceId` is present.

### 2.2 Backend Sync Parity & Per-Field Provenance
1. `backend/wp07-routes.js`
   - Mirrored `checkinSchema` rules in `validateAndSanitizePayload` and `POST /api/sync/commit-checkin`:
     - Real calendar date check (`isValidCivilDate`) and timezone-aware future-date rejection (`day > todayCivilInTimezone(timezone, nowMs)`).
     - Numeric bounds (`METRIC_BOUNDS`), BP pairing + `systolicBP > diastolicBP`, `bloodGlucoseUnit` and `glucoseContext` enum validation, and `occurrenceId` validation (`/^[A-Za-z0-9_-]{1,40}$/`).
   - Merged `fieldProvenance` per-field (skipping `fieldProvenance`, `source`, `verificationStatus`, and `tags` per `WP08-FINAL-002`) so partial daily edits preserve untouched `medical_report`-verified provenance and delete provenance keys on explicit `null` clear; explicitly `delete nextDoc.fieldProvenance` when `mergedProvenance` is empty (`WP08-R003`).
   - Stripped metadata-only keys (`source`, `verificationStatus`, `tags`) from `nextDoc` before `tx.set(checkinRef, nextDoc)` so written `dailyCheckins/{day}` documents strictly match `firestore.rules` `hasOnly` (`WP08-R003`).
   - Wrote distinct `healthRecords/{day}_{metric}_{occurrenceId}` when `occurrenceId` is provided (`FR-019`).
   - Updated `POST /api/sync/delete-entity` to atomically delete only `daily_checkin` `healthRecords` where `sourceId == day` alongside deterministic `{day}_{metric}` docs, preserving `medical_report` records (`WP08-R003`).

### 2.3 Review UI & Historical Date Routing
1. `frontend/src/features/checkin/reviewPatch.ts`
   - Added optional `cleared: Record<string, boolean> = {}` 3rd parameter:
     - Preserves 2-arg `reviewPatch(values, include)` behavior (`tracking.test.mjs`).
     - Emits explicit `null` for fields marked in `cleared` (deleting stored fields and linked `healthRecords`).
     - Omits excluded fields (`!include[key]`) and preserves explicit `0`.
2. `frontend/src/features/checkin/CaptureReview.tsx`
   - Added `clearedFields` state and explicit **Clear (Delete)** button alongside **Include/Exclude (Keep)** and inline BP pairing validation; updated Confirm button `disabled` check to pass `clearedFields` (`reviewPatch(editedValues, includedFields, clearedFields)`) so clear-only edits enable Confirm & Save (`WP08-R001`).
   - Replaced unstable `[date, data]` reset trigger with a real `useRef` (`latestDataRef`) and `[date, resetVersion]` dependency array (`WP08-R001` / `WP08-FINAL-001` / `GAP-009`) so inline edits never wipe `clearedFields` or `includedFields`.
3. `frontend/src/routes/app/checkin.tsx`
   - Added `validateSearch` for `?date=YYYY-MM-DD` (opening `"review"` mode directly on valid historical `searchDate` and syncing search-param changes), `<input type="date" max={todayCivilInTimezone()} />` historical date selector (`GAP-008`), `resetCaptureStateForDate(nextDate)` (`GAP-009`), and normalized `validation.data` submission through `WP-07` `submitCheckin`.
   - Unconditionally reset `selectedTags` and `symptoms` on `executeExtraction`, validated `extracted.date` before applying (`WP08-R002`), preserved selected historical date/loaded values when switching to Review (`WP08-R002`), and omitted blank `EMPTY` fields (`undefined` instead of `null`) in `getParsedData` (`WP08-R004`).

### 2.4 Security Rules & Tests
- `firestore.rules`: Unchanged (`dailyCheckins.fieldProvenance` and `healthRecords.occurrenceId` already permitted under least-privilege rules).
- `frontend/tests/wp08-checkin-integrity.test.mjs` (`3` unit tests) & `scripts/tests/wp08-emulator.test.mjs` (`3` emulator tests) added and wired into CI runners.

---

## 3. Hard Boundaries Preserved

- Did not start `WP-09` or any later work package.
- Did not modify `firestore.rules`, install dependencies, commit/push, or access production data/credentials.
- Kept `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`).
