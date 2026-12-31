# HealthGuardian AI — WP-10 Implementation Report

**Work Package:** `WP-10` (`INC-2` Step 1 — Configurable Personal Tracker Definitions, 6 Value Types & Immutable Versions)
**Status:** Implemented & Verified (Pending Independent Review)
**Branch:** `review/tracking-reliability`
**Baseline Commit:** `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
**Scope & Addressed Items:** `FR-008`, `FR-050`, `NFR-007`, `FE-006`, `FE-012`, `FE-014`, `Q-002`, `WP09-OBS-001`, `WP09-OBS-003`, `WP10-R001`–`WP10-R004`

---

## 1. Summary of Changes

`WP-10` delivers configurable personal health/habit trackers across all 6 approved value types (`number`, `duration`, `boolean`, `rating`, `categorical`, `text`) with immutable schema versioning (`trackerDefinitions/{trackerId}/versions/{version}`), visibility/archiving without deleting historical data, privacy tagging (`isSensitive`), backend sync + canonical `healthRecords` persistence via `WP-07` `/api/sync/commit-checkin`, and the folded `WP-09` non-blocking cleanups (`WP09-OBS-001`, `WP09-OBS-003`).

---

## 2. Modified & Created Files

### 2.1 Models, Validation, Paths & Repositories
1. `frontend/src/models/index.ts`
   - Added `TrackerValueKind`, `TrackerDefinition`, `TrackerVersion`, `TrackerDefinitionWithVersion`, `CustomTrackerValueEntry`, and `DailyCheckin.customValues`.
2. `frontend/src/core/validation/schemas.ts`
   - Added `TRACKER_VALUE_KINDS`, `trackerDefinitionInputSchema` (strict `trackerId` slug, `label` `1`–`60` chars, nullable `description` `<= 200` chars, `scaleMin < scaleMax` for `rating`, non-empty unique `categories` for `categorical`), and `validateCustomTrackerValue(version, rawValue)`.
3. `frontend/src/services/firebase/paths.ts`
   - Added `trackerDefinitionsCol(uid)` and `trackerVersionsCol(uid, trackerId)`.
4. `frontend/src/services/firebase/repositories.ts`
   - Added `listTrackerDefinitions`, `listTrackerVersions`, `createTrackerDefinition` (atomic `trackerDefinitions/{id}` + `versions/1`), `updateTrackerDefinitionSchema` (transaction creating immutable `versions/{v+1}` and incrementing `currentVersion`), `setTrackerVisibility`, and `archiveTrackerDefinition` (updating metadata only without deleting history).
5. `frontend/src/features/health/queryKeys.ts` & `frontend/src/features/health/queries.ts`
   - Added `trackerDefinitions` & `trackerVersions` query keys and `useTrackerDefinitions` / `useTrackerVersions` hooks.

### 2.2 Backend Sync & Account Lifecycle
1. `backend/wp07-routes.js`
   - Added `sanitizeCustomValuesMap` in `validateAndSanitizePayload` for all 6 `valueKind`s with strict per-`valueKind` coherence (`number`/`rating` finite numeric, `duration` `[0, 1440]`, `boolean` boolean, `categorical`/`text` non-empty trimmed `1`–`500` chars; rejecting top-level `customValues: null` per `WP10-R003`) and explicit `null` clears per `trackerId`.
   - Merged `customValues` per `trackerId` on `dailyCheckins/{day}` and atomically wrote/deleted linked `healthRecords/{day}_custom_{trackerId}` (or `{day}_custom_{trackerId}_{occurrenceId}` when `occurrenceId` is present) with `definitionVersion`, `valueKind`, `numericValue`, `booleanValue`, `valueText`, and `unit`.
2. `backend/wp02-routes.js`
   - Added `trackerDefinitions.versions` and `trackerDefinitions` cleanup to `POST /api/account/delete` (preserving `trackerDefinitions` across health-only `wipe-health` while `wipe-health` deletes `dailyCheckins` and `healthRecords`).

### 2.3 Tracker Manager & Check-in UI
1. `frontend/src/features/trackers/TrackerManager.tsx` (new)
   - Accessible UI to create, edit (producing `v+1`), hide/show, and archive/restore custom trackers across all 6 `valueKind`s, including `isSensitive` flag, rating bounds, categorical options, `allowMultiplePerDay`, and `try/catch` + `busyTrackerId` pending state (`WP10-R004`).
2. `frontend/src/routes/app/settings.tsx`: mounted `<TrackerManager uid={uid} />` exactly once (`WP10-R001`).
3. `frontend/src/routes/app/checkin.tsx` & `frontend/src/features/checkin/CaptureReview.tsx`: integrated visible, non-archived custom trackers in `"review"` mode with `valueKind`-appropriate inputs, explicit Clear toggles, `hasCustomChanges` Confirm & Save enabling, Quick Check-in custom state reset (`WP10-R002`), and validation via `validateCustomTrackerValue`.

### 2.4 Folded `WP-09` Cleanups
1. `WP09-OBS-001` (`frontend/src/routes/app/history.tsx`): derived `effectiveSelectedBiomarker` so date-range changes reset stale filter pills to `"all"`.
2. `WP09-OBS-003` (`frontend/src/features/health/historyHelpers.ts`): treated mixed concrete + empty/missing units as incompatible in `groupUnitSafeBiomarkerSeries`.

### 2.5 Security Rules & Tests
- `firestore.rules`: Unchanged (`trackerDefinitions` `allow delete: if false` and `versions` `allow update, delete: if false` preserved strictly).
- `frontend/tests/wp10-custom-trackers.test.mjs` (`4` unit tests) & `scripts/tests/wp10-emulator.test.mjs` (`2` emulator tests) added and wired into CI runners.

---

## 3. Hard Boundaries Preserved

- Did not start `WP-11` or any later work package.
- Did not weaken `firestore.rules`, install dependencies, commit/push, or access production data/credentials.
- Kept `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`).
