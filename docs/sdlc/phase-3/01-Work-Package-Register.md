# Work package register (`WP-01`–`WP-22`)

Every Work Package specifies all 15 required planning attributes: ID, Objective/Value, Affected `FR`/`NFR`s, Affected `FE`s, Related `GAP`s, Dependencies, Existing Files/Modules, Proposed Changes, DB/Migration Impact, Security/Privacy, Acceptance Criteria, Verification Approach, Rollback/Recovery, Priority & Complexity (`Low`/`Medium`/`High`/`Very High`), and Independence (`Yes`/`No`).

---

## Increment 0 — P0 Security, Ownership, Sync & Verification Foundation

### `WP-20A` — Early Verification Infrastructure & Baseline Capture (`P3-R002`, part of `WP-20`)
- **Objective & Value:** Establish isolated Firebase Emulator, synthetic fixtures, separated CI test scripts, and honest baseline capture before any critical code edits.
- **Reqs / Features / Gaps:** `NFR-018` | `FE-049` | `GAP-029`, `GAP-030`
- **Dependencies:** None (First WP executed in `INC-0`).
- **Existing Files:** `package.json`, `scripts/*`, `frontend/eslint.config.js`, `firebase.json` (new emulator config)
- **Proposed Changes:** Capture baseline `tsc`, production build, and full-lint status (honestly recording baseline `90` formatting errors and `11` warnings); configure Firebase Auth + Firestore Emulator; create synthetic non-PII fixture builders; separate `test:ci:unit` and `test:ci:emulator` from `test:live`.
- **DB / Migration:** Emulator-only; zero production DB impact.
- **Security / Privacy:** Enforce zero production credentials or real health records in test fixtures (`13` §1).
- **Acceptance Criteria:** Clean emulator startup, `test:ci:unit` & `test:ci:emulator` harness operational, baseline metrics recorded.
- **Verification:** CI harness smoke run (`TC-CI-01`).
- **Rollback:** Non-destructive config files only.
- **Priority / Complexity / Independent:** **P0** | **Low** | **Yes**

### `WP-01` — Isolate sample/demo data sandbox (`GAP-001A`)
- **Objective & Value:** Prevent demo mode from polluting real health records or wiping personal data on clear.
- **Reqs / Features / Gaps:** `FR-054` | `FE-046` | `GAP-001A`, `GAP-002`
- **Dependencies:** `WP-20A` (synthetic test harness).
- **Existing Files:** `F/services/sampleData/sampleProfile.ts` (`loadSampleHealthProfile`, `clearSampleHealthProfile`), `F/routes/app/dashboard.tsx`
- **Proposed Changes:** Route demo writes into UID-scoped IDB/memory `demoSandbox:{uid}`; replace `deleteAllHealthData(uid)` in `clearSampleHealthProfile` with sandbox-only clear; keep P3 gated.
- **DB / Migration:** Removes demo writes from `dailyCheckins`/`goals`; zero migration needed.
- **Security / Privacy:** UID-namespace demo flag so Account B never sees Account A's demo banner.
- **Acceptance Criteria:** Loading and clearing sample data in an account with existing records modifies/deletes `0` real records.
- **Verification:** Unit + IDB mock test with real+sample records.
- **Rollback:** Feature-flag disable demo button; never roll back to `0dc3e7b` `deleteAllHealthData` call.
- **Priority / Complexity / Independent:** **P0** | **Low** | **Yes**

### `WP-02` — Reauth-first account deletion & server-locked resumable health wipe (`GAP-001B`)
- **Objective & Value:** Guarantee wrong password never wipes data and deletions are resumable, write-locked, and verified before success.
- **Reqs / Features / Gaps:** `FR-052`, `FR-053`, `NFR-008` | `FE-040`, `FE-041` | `GAP-001B`, `GAP-027`
- **Dependencies:** `WP-03`, `WP-04`, `WP-05`, `WP-07` (`DEC-034` sync/generation safeguards precede deletion integration).
- **Existing Files:** `F/routes/app/settings.tsx` (`removeAccount`, wipe handler), `F/services/firebase/auth.ts` (`deleteAccount`), `F/services/firebase/repositories.ts` (`deleteAllHealthData`, `deleteUserDocuments`), `B/server.js`
- **Proposed Changes:** Require `reauthenticateWithCredential` (`auth_time <= 5m`) **first**; add `POST /api/account/wipe-health`, `POST /api/account/delete-server-data`, `GET /api/account/deletion-status`; implement `deletionState` write-lock, `dataGeneration++`, `deletionJobs/{jobId}` checkpoints, `deleteUserDocuments` integration, and post-verify success toast.
- **DB / Migration:** Adds `lifecycleState/main` and `deletionJobs/{jobId}`.
- **Security / Privacy:** Ordinary writes blocked (`409`); deletion endpoints permitted; inaccessible-device disclosure shown.
- **Acceptance Criteria:** Wrong password aborts with `0` deletions; interrupted wipe resumes via `deletion-status`; success shown only after verified empty.
- **Verification:** Firebase Auth + Firestore Emulator interruption & wrong-password suite.
- **Rollback:** Disable wipe/delete UI if server endpoint fails; never roll back to pre-reauth wipe order.
- **Priority / Complexity / Independent:** **P0** | **High** | **No** (`WP-03`, `WP-04`)

### `WP-03` — Least-privilege `firestore.rules`, composite indexes & operational isolation
- **Objective & Value:** Eliminate `GAP-005` recursive wildcard overlap and enforce `schemaVersion >= 2`, `dataGeneration`, and immutable version subcollections at the DB boundary.
- **Reqs / Features / Gaps:** `FR-001`, `FR-007`, `NFR-001` | `FE-047` | `GAP-005`
- **Dependencies:** `WP-20A` (emulator config).
- **Existing Files:** `docs/Firebase-rules.js` (reference), new `firestore.rules` & `firestore.indexes.json`
- **Proposed Changes:** Replace recursive `match /{document=**}` with explicit per-subcollection rules; lock `role`/`accountStatus`; block client writes when `deletionState != "none"` or `schemaVersion < 2`; enforce `allow update, delete: if false` on `versions`/`scheduleVersions` and `allow: if false` on operational collections; add composite indexes for `healthRecords`, `dailyCheckins`, `agentSessions`, `backupSnapshots`.
- **DB / Migration:** Deployable rules & indexes manifest (executed in Phase 6; tested in Phase 4–5 emulator).
- **Security / Privacy:** Prevents old v1 clients from bypassing lifecycle controls (`DEC-034`).
- **Acceptance Criteria:** Emulator 2-UID + unauth + privilege-escalation + old-client matrix passes 100%.
- **Verification:** Firebase Emulator rules unit suite.
- **Rollback:** Keep prior rules snapshot; never re-enable recursive wildcard.
- **Priority / Complexity / Independent:** **P0** | **Medium** | **Yes**

### `WP-04` — Fail-closed OTP, authenticated `/api/support/email`, server consent gate & redacting logger (`P3-R004`)
- **Objective & Value:** Close `GAP-003` unauthenticated email/ticket abuse, `GAP-006` in-memory OTP/mock fallback, PII logging risks, and introduce early server-side consent & unvetted-provider blocks in `INC-0`.
- **Reqs / Features / Gaps:** `FR-003`, `FR-049`, `FR-050` (early server guard), `NFR-002`, `NFR-003`, `NFR-004` (early server guard) | `FE-003`, `FE-035` (early gate), `FE-038` | `GAP-003`, `GAP-006`, `GAP-019`, `GAP-025`
- **Dependencies:** `WP-03` (`otpSessions` deny-client rule).
- **Existing Files:** `B/auth-otp.js`, `B/server.js` (`/api/support/email`, `/api/ai/*`), `B/ai-provider-router.js`, `F/routes/app/support.tsx`, `F/lib/runtime-reporting.ts`
- **Proposed Changes:** Fail closed (`503`) if Admin/Resend missing; move OTPs to `otpSessions/{emailHash}` with TTL & single-use replay guard; add Bearer auth + 5/hr rate limit + verified-UID binding + cancel/close UI + honest availability banner to support; add redacting structured logger; **early `INC-0` safety guard (`P3-R004`):** set default `PROVIDER_ALLOWLIST = []` (disabling all 11 unvetted providers) and enforce server-side `consents.{purpose}` (`403 CONSENT_REQUIRED`) on `/api/ai/*`.
- **DB / Migration:** Adds `otpSessions/{emailHash}` (Admin-only); `supportTickets` bounded by `OAD-001` (180d).
- **Security / Privacy:** Zero OTPs/PII in logs; `forwardEmailConsent` required for Resend (`OAD-003`).
- **Acceptance Criteria:** Unauth `/api/support/email` returns `401`; OTP survives restart and rejects missing Admin with `503`.
- **Verification:** Express Supertest + mocked Resend/Admin suite.
- **Rollback:** Disable OTP/email forwarding independently without affecting core tracking.
- **Priority / Complexity / Independent:** **P0** | **Medium** | **No** (`WP-03`)

### `WP-05` — Shared-device isolation, UID-scoped IDB & logout unsynced guard
- **Objective & Value:** Prevent cross-account browser storage leaks and silent loss of unsynced offline records on sign-out.
- **Reqs / Features / Gaps:** `FR-006`, `FR-016`, `FR-024` | `FE-002`, `FE-010`, `FE-017` | `GAP-002`, `GAP-015`
- **Dependencies:** `WP-07` (`hg-sync-queue` check on logout).
- **Existing Files:** `F/components/layout/AppShell.tsx`, `F/services/localStorage/{documents,folderAccess}.ts`, `F/services/firebase/config.ts`, `F/services/firebase/auth.ts`
- **Proposed Changes:** Add Trusted vs. Shared Device Mode toggle; UID-namespace `folder_handles` & all IDB stores; enforce `uid` check on `deleteLocalDocument`; decouple logout from blocking push deregistration; intercept logout when `hg-sync-queue` has pending ops (`Sync Now / Export / Discard`).
- **DB / Migration:** IDB v3 schema upgrade (UID-namespaced stores).
- **Security / Privacy:** Account switch exposes `0` files/handles/cache from prior user; Shared Mode clears local persistence.
- **Acceptance Criteria:** 2-account same-browser switch test & offline/pending logout test pass 100%.
- **Verification:** Browser integration test (Playwright + fake IDB).
- **Rollback:** Default to Shared Mode (non-persistent cache) if IDB upgrade fails.
- **Priority / Complexity / Independent:** **P0** | **Medium** | **No** (`WP-07` for queue check)

### `WP-06` — Idempotent bootstrap, legacy snapshot export, consent schema & early clinical/search guards (`P3-R003`, `P3-R004`)
- **Objective & Value:** Fix partial registration (`GAP-004`), `healthPreferences` overwrite (`GAP-007`), establish the 6-flag `consents` + `consentRevision` contract, provide an independent pre-migration legacy JSON snapshot (`P3-R003`), and enforce early `INC-0` safety gates (`P3-R004`).
- **Reqs / Features / Gaps:** `FR-002`, `FR-004`, `FR-005`, `FR-030` (early disable), `FR-045` (early guard), `FR-048` (early disable), `FR-050`, `FR-051` (legacy snapshot), `NFR-004`, `NFR-015` (early gate) | `FE-001`, `FE-002`, `FE-004`, `FE-005`, `FE-022`, `FE-024`, `FE-034`, `FE-037`, `FE-039` (legacy snapshot) | `GAP-004`, `GAP-007`, `GAP-018`, `GAP-019`
- **Dependencies:** `WP-03`.
- **Existing Files:** `F/services/firebase/repositories.ts` (`ensureUserRoot`), `F/routes/app/settings.tsx`, `F/models/index.ts`, `F/store/app.ts`, `F/features/healthRisk/engine.ts`, `F/features/agent/tools.ts`
- **Proposed Changes:** Make `ensureUserRoot` idempotently create/repair `users/{uid}`, `profile/main`, `healthProfile/main`, `lifecycleState/main`; unify `preferredLanguage`/`timezone` source of truth; preserve `healthPreferences` on save; add `consents` (6 booleans default `false`) + `consentRevision`; **early `INC-0` snapshot (`P3-R003`):** add standalone paginated legacy JSON snapshot export (no `WP-14` dependency); **early `INC-0` safety guards (`P3-R004`):** hard-set `CLINICAL_REVIEW_APPROVED = false` (disabling unreviewed clinical scores/thresholds/specialist/anatomy outputs) and enforce `webSearchEnabled` block inside `tools.ts` executor (`GAP-019`).
- **DB / Migration:** Read-time upcaster defaults missing `consents` to `false`.
- **Security / Privacy:** Explicit `adultConfirmed: true` (`Q-001`); zero external AI/OCR/search/docBackup without consent.
- **Acceptance Criteria:** Interrupted bootstrap repairs cleanly on next login; settings save preserves omitted preferences.
- **Verification:** Emulator failure-injection bootstrap + round-trip settings tests.
- **Rollback:** Read-time defaults remain compatible with existing profiles.
- **Priority / Complexity / Independent:** **P0** | **Medium** | **No** (`WP-03`)

### `WP-07` — `DEC-034` offline sync contract (`syncLeases`, `hg-sync-queue`, `operationReceipts`, `dataGeneration`, `minAcceptedTime`) *(Moved to `INC-0` per `P3-R001`)*
- **Objective & Value:** Consolidate `saveCheckin`→`submitCheckin`, guarantee idempotent deduplication across intervening writes, and permanently block stale offline replays after deletion/wipe/restore before dependent logout (`WP-05`) and deletion (`WP-02`) integration.
- **Reqs / Features / Gaps:** `FR-018`, `FR-058`, `NFR-005`, `NFR-006` | `FE-013`, `FE-045` | `GAP-010`, `GAP-028`
- **Dependencies:** `WP-03`, `WP-04`, `WP-06`.
- **Existing Files:** `F/services/firebase/repositories.ts` (`saveCheckin`, `submitCheckin`, `commitDay`), `F/features/checkin/{pending.ts,CheckinSync.tsx}`, `P/sw.js`, `B/server.js`
- **Proposed Changes:** Retire `saveCheckin`; add `POST /api/sync/session-lease` (`syncLeases`); implement UID-IDB `hg-sync-queue` with Web Locks + BroadcastChannel; update `runTransaction` to enforce `deletionState`, exact `baseGeneration === dataGeneration`, `serverIssuedAt >= minAcceptedTime`, `operationReceipts/{operationId}` lookup *first*, `tombstones` check, and `baseFieldValues` conflict diff; build `expired_review` draft recovery UI; remove CDN imports from `sw.js`.
- **DB / Migration:** Adds `operationReceipts/{id}`, `tombstones/{key}`, `syncLeases/{id}`.
- **Security / Privacy:** Server-issued lease timestamps prevent client-clock spoofing (`DEC-034`).
- **Acceptance Criteria:** All 5 `DEC-034` sequence diagrams + negative/boundary tests pass (`0` duplicate writes, `0` stale recreations).
- **Verification:** Firestore Emulator + multi-tab Playwright offline/crash/expiry suite.
- **Rollback:** Disable offline queue writes (online-only mode) if critical sync bug found; never revert to `saveCheckin`.
- **Priority / Complexity / Independent:** **P0** | **Very High** | **No** (`WP-03`, `WP-04`, `WP-06`)

---

## Increment 1 — P1 Canonical Data Validation, Historical Edits & 5-Year History

### `WP-08` — Canonical validation, historical date/TZ editing, explicit `null` clear & multi-reading IDs
- **Objective & Value:** Enable backdating, explicit clearing distinct from omission, same-day multiple readings, and eliminate stale capture state.
- **Reqs / Features / Gaps:** `FR-009`, `FR-010`, `FR-011`, `FR-012`, `FR-019` | `FE-006`, `FE-012`, `FE-014` | `GAP-008`, `GAP-009`
- **Dependencies:** `WP-07`.
- **Existing Files:** `F/core/validation/schemas.ts`, `F/features/checkin/{CaptureReview,UnifiedCheckinComposer}.tsx`, `F/features/checkin/reviewPatch.ts`, `F/routes/app/checkin.tsx`
- **Proposed Changes:** Add past-date picker (reject future observation dates) + `recordedTimezone`; support explicit `null` clear in `reviewPatch`; enforce paired BP (`systolic > diastolic`) & unit enums; reset form state on date/mode switch; support `{date}_{metric}_{occurrenceId}` multi-reading IDs & per-field `fieldProvenance`.
- **DB / Migration:** Additive `dateCivil`, `recordedTimezone`, `fieldProvenance`, `occurrenceId`; lazy v1→v2 upcast.
- **Security / Privacy:** Preserves `report`-verified field provenance on partial daily edits.
- **Acceptance Criteria:** `0` vs `undefined` vs `null` fixtures, multi-reading same-day, and AI-outage manual entry pass 100%.
- **Verification:** Unit + emulator integration tests (`M-02`).
- **Rollback:** Hide multi-reading UI toggle while keeping `healthRecords` mapper compatible.
- **Priority / Complexity / Independent:** **P1** | **High** | **No** (`WP-07`)

### `WP-09` — Query error propagation & unbounded 5-year cursor pagination
- **Objective & Value:** Remove `120`/`200` history caps, stop masking Firestore errors as empty data, and add accessible chart tables.
- **Reqs / Features / Gaps:** `FR-020`, `FR-021`, `FR-022`, `NFR-009` | `FE-014`, `FE-015`, `FE-048` | `GAP-013`, `GAP-014`
- **Dependencies:** `WP-03` (composite indexes).
- **Existing Files:** `F/routes/app/history.tsx`, `F/features/health/queries.ts`, `F/services/firebase/repositories.ts` (`listAllVerifiedResults`), `F/core/glucose.ts`
- **Proposed Changes:** Replace `catch { return [] }` with explicit error propagation + retry UI; implement `startAfter` cursor pagination & date-range filter (`day`/`week`/`month`/`year`/`custom`); enforce unit-safe chart grouping + accessible tabular equivalent.
- **DB / Migration:** Uses composite indexes from `WP-03`.
- **Security / Privacy:** Strict owner-UID query scope.
- **Acceptance Criteria:** 5-year synthetic dataset (`1,825+` days, `200+` reports) paginates 100% (`M-04`); simulated index error shows error state.
- **Verification:** Emulator 5-year seed + negative index-error test.
- **Rollback:** Adjust page size without data impact.
- **Priority / Complexity / Independent:** **P1** | **Medium** | **No** (`WP-03`)

---

## Increment 2 — P1 Configurable Personal Trackers & Flexible Routines (Personal Recovery Core)

### `WP-10` — Configurable personal tracker definitions, 6 value types & immutable versions
- **Objective & Value:** Deliver user-defined private habit/wellness trackers (`Q-002`) without hardcoding personal medical/behavioral data.
- **Reqs / Features / Gaps:** `FR-008`, `FR-050` (sensitive exclusion), `NFR-007` | `FE-006`, `FE-012`, `FE-014` | `Q-002`
- **Dependencies:** `WP-08`.
- **Existing Files:** `F/models/index.ts`, `F/core/constants/health.ts`, `F/features/checkin/{UnifiedCheckinComposer,CaptureReview}.tsx`, new `F/features/trackers/`
- **Proposed Changes:** Build `TrackerManager` UI & `trackerDefinitions/{id}/versions/{v}` repository (6 value kinds: `number`, `duration`, `boolean`, `rating`, `categorical`, `text`; custom labels/units; `isSensitive` flag; archive without history loss; incompatible edit creates `v+1`).
- **DB / Migration:** New `trackerDefinitions` + immutable `versions` subcollection.
- **Security / Privacy:** `isSensitive: true` trackers excluded from external AI unless authorized (`FR-050`); custom trackers never auto-receive clinical interpretations.
- **Acceptance Criteria:** All 6 tracker kinds record/archive/version cleanly offline without AI (`NFR-007`).
- **Verification:** Unit + emulator + AI-outage E2E using generic synthetic trackers.
- **Rollback:** Disable custom tracker creation UI while preserving existing `customValues` read rendering.
- **Priority / Complexity / Independent:** **P1** | **High** | **No** (`WP-08`)

### `WP-11` — Flexible routines, 90-day plans, immutable `scheduleVersions/{v}` & deterministic period progress
- **Objective & Value:** Deliver configurable routines, finite 90-day plans, `pause`/`skip`/`missed`/`completed`, and idempotent recalculation (`Q-004`, `FCC-002`).
- **Reqs / Features / Gaps:** `FR-034`, `FR-035`, `FR-036` | `FE-025`, `FE-026` | `GAP-017`
- **Dependencies:** `WP-08`, `WP-10`.
- **Existing Files:** `F/routes/app/goals.tsx`, `F/services/firebase/repositories.ts` (`syncCheckinToGoals`), `F/core/validation/schemas.ts`
- **Proposed Changes:** Implement `goals/{id}/scheduleVersions/{v}` (immutable) + bounded `periodLogs/{YYYY-MM}`; pure `evaluateGoalPeriod()` supporting daily/weekdays/weekly/monthly/once, 90-day finite `[startDate, endDate]`, DST/TZ/month-end clamping, future-dated planned routines, non-retroactive future revisions, and goal reopening on historical edits.
- **DB / Migration:** Lazy read-time upcast of v1 goals into `scheduleVersions/1`.
- **Security / Privacy:** Rules enforce `scheduleVersions` immutability (`WP-03`).
- **Acceptance Criteria:** 100% pass on DST, month-end, 90-day, pause/skip, and goal-reopen fixtures (`M-05`).
- **Verification:** Deterministic calendar fixture suite + emulator integration.
- **Rollback:** Keep legacy daily/weekly fallback evaluator behind feature flag if needed.
- **Priority / Complexity / Independent:** **P1** | **High** | **No** (`WP-08`, `WP-10`)

---

## Increment 3 — P1 Medical Reports, Verification, Clinical Safety Gates & Dashboard

### `WP-12` — Report intake, recoverable drafts, scanned-PDF OCR & verification/re-verification/atomic delete
- **Objective & Value:** Fix scanned PDF gaps (`GAP-011`), mid-review reload loss, missing verified correction (`GAP-012`), and stale `verifiedMedicalResults` cache (`GAP-013`).
- **Reqs / Features / Gaps:** `FR-017`, `FR-023`–`FR-028`, `NFR-008` | `FE-011`, `FE-016`–`FE-020` | `GAP-011`, `GAP-012`, `GAP-013`, `GAP-015`
- **Dependencies:** `WP-05`, `WP-07`, `WP-09`.
- **Existing Files:** `F/routes/app/reports.tsx`, `F/features/reports/ReportVerificationPanel.tsx`, `F/features/checkin/FilePreviewModal.tsx`, `F/services/ocr/ocr.ts`, `F/services/firebase/repositories.ts` (`confirmReportResults`, `deleteReport`)
- **Proposed Changes:** Persist candidate drafts in UID-IDB `reportDrafts`; add PDF-page-to-canvas local Tesseract fallback for `<20`-char pages (provisional `15 MiB`/`20p`); allow `confirmReportResults` re-verification; implement `deleteReportAtomic` with tombstone + 5-key Query invalidation (`reports`, `healthRecords`, `verifiedMedicalResults`, `analysis`, `assessments`); dispose Object URLs on modal close.
- **DB / Migration:** Additive `reportDrafts` IDB store + `tombstones/report_{id}`.
- **Security / Privacy:** Raw blobs stay device-local (`consents.remoteOcr` required for remote semantics).
- **Acceptance Criteria:** Scanned PDF fallback, reload recovery, re-verification, and atomic delete pass in emulator.
- **Verification:** Synthetic PDF/image + emulator transaction + Object URL leak tests.
- **Rollback:** Disable canvas-OCR fallback if memory spike on Android; manual entry remains available.
- **Priority / Complexity / Independent:** **P1** | **High** | **No** (`WP-05`, `WP-07`, `WP-09`)

### `WP-13` — AI-independent emergency gate, dashboard coverage & disabled unreviewed clinical outputs
- **Objective & Value:** Enforce `emergency.ts` on all entry paths, fix sparse-data 100-score bias (`GAP-016`), and hard-gate unreviewed clinical outputs (`Q-010`).
- **Reqs / Features / Gaps:** `FR-029`–`FR-032`, `FR-047`, `FR-048`, `NFR-015`, `NFR-016` | `FE-021`–`FE-023`, `FE-036`, `FE-037` | `GAP-016`, `GAP-018`
- **Dependencies:** `WP-09`, `WP-12`.
- **Existing Files:** `F/core/emergency.ts`, `F/features/healthRisk/engine.ts`, `F/core/adaptive/*`, `F/routes/app/{dashboard,risk,checkin}.tsx`
- **Proposed Changes:** Wire `emergency.ts` synchronously into manual quick check-in; gate numeric scores, clinical thresholds, and specialist suggestions behind `CLINICAL_REVIEW_APPROVED = false` (`CLINICAL_MODEL_VERSION = "0.1.0-unreviewed"`); link both check-in & lab IDs in `RiskAssessment` + detect stale snapshots; decouple dashboard from 3D/AI failures.
- **DB / Migration:** Additive `sourceRecordIds[]`, `clinicalReviewApproved`, `stale` on `riskAssessments`.
- **Security / Privacy:** Zero unreviewed clinical claims exposed (`Q-010`).
- **Acceptance Criteria:** Offline emergency gate triggers on all paths; unreviewed clinical outputs remain disabled.
- **Verification:** Offline synthetic emergency suite + `CLINICAL_REVIEW_APPROVED=false` assertions.
- **Rollback:** Gate remains `false` by default until `OAD-005` external clinical sign-off.
- **Priority / Complexity / Independent:** **P0/P1** | **Medium** | **No** (`WP-09`, `WP-12`)

---

## Increment 4 — P1/P2 Export, Encrypted Backup & Multi-Device Restoration (`OAD-001`, `OAD-002`)

### `WP-14` — Versioned export, `AES-256-GCM` manual backup, dry-run restore preview & multi-device recovery
- **Objective & Value:** Deliver complete paginated export, encrypted manual backups, conflict-handled restoration, and cross-device restore (`FR-051`, `FR-059`, `FR-060`, `FR-063`, `NFR-019`).
- **Reqs / Features / Gaps:** `FR-051`, `FR-059`, `FR-060`, `FR-063`, `NFR-019` | `FE-039` | `GAP-027`
- **Dependencies:** `WP-07`, `WP-10`, `WP-11`, `WP-12`.
- **Existing Files:** `F/routes/app/settings.tsx`, new `F/services/backup/{format,crypto,export,restore}.ts`
- **Proposed Changes:** Build paginated v2 JSON export (removing `500`/`50` caps); implement `AES-256-GCM` + `PBKDF2-SHA256` (`>=600k` iters) / `Argon2id` + 16B salt + 12B IV + Recovery Key; build dry-run restore preview (`Skip`/`Overwrite`/`Merge`) + `dataGeneration++` + Goal recompute.
- **DB / Migration:** Uses `backupSnapshots/{backupId}`; v1→v2 export upcaster.
- **Security / Privacy:** Zero-knowledge passphrase; server never stores key.
- **Acceptance Criteria:** 5-year export matches source counts 100%; cancel restore does `0` writes; wrong passphrase fails cleanly.
- **Verification:** Crypto round-trip, upcaster, and emulator restore preview tests.
- **Rollback:** Disable restore UI while retaining read-only export.
- **Priority / Complexity / Independent:** **P1** | **High** | **No** (`WP-07`, `WP-10`–`WP-12`)

### `WP-15` — `BackupDestinationAdapter`, scheduled backup (`N=3`), `docBackup` consent & app-managed cleanup
- **Objective & Value:** Implement `OAD-001` (`N=3`, bounded cleanup) and `OAD-002` (`local_download`, `fs_access_folder`, optional Google Drive candidate after verification) without paid storage.
- **Reqs / Features / Gaps:** `FR-061`, `FR-062`, `NFR-017` | `FE-017`, `FE-039` | `GAP-026`, `GAP-027`
- **Dependencies:** `WP-14`, `WP-07` (`minAcceptedTime`).
- **Existing Files:** New `F/services/backup/{adapters,scheduler,docBackup}.ts`, `B/notification-jobs.js` / cleanup runner
- **Proposed Changes:** Implement `BackupDestinationAdapter` with 11-flag `DestinationCapabilities`; enforce separate revocable `consents.docBackup`; prune auto backups to latest `3`; implement bounded cleanup (`<=200 deletes/run`) advancing `minAcceptedTime` before pruning `operationReceipts`/`tombstones` (`90d`), `aiUsage` (`35d`), `notificationJobs` (`30d`), `supportTickets` (`180d`), `agentSessions` (`90d`).
- **DB / Migration:** Updates `backupSnapshots` (`deletionStatus`) and operational collections.
- **Security / Privacy:** Independent downloads never claim verified remote delete; reminders never report completed backup.
- **Acceptance Criteria:** `docBackup=false` transfers `0` raw docs; pruning respects `minAcceptedTime` & `N=3` (`<=200 deletes/run`).
- **Verification:** Adapter capability tests + emulator cleanup/watermark boundary tests; Drive OAuth feasibility check before enabling Drive adapter.
- **Rollback:** Keep `local_download` only if Drive OAuth/quota check fails.
- **Priority / Complexity / Independent:** **P2** | **High** | **No** (`WP-14`, `WP-07`)

---

## Increment 5 — P1/P2 Localization, Accessibility, Notifications, Qualified AI & CI

### `WP-16` — `en`/`ta`/`hi` runtime completeness, guide accuracy, Windows/Android UI & WCAG 2.1 AA
- **Objective & Value:** Eliminate hardcoded English strings (`GAP-020`), align guide content, and meet WCAG 2.1 AA targets on Windows & Android (`Q-001`, `Q-013`, `Q-016`).
- **Reqs / Features / Gaps:** `FR-055`, `FR-056`, `FR-057`, `NFR-010`, `NFR-012`, `NFR-013`, `NFR-014` | `FE-042`, `FE-043`, `FE-044` | `GAP-020`, `GAP-028`
- **Dependencies:** `WP-08`–`WP-14` (UI screens stabilized).
- **Existing Files:** `F/locales/{en,ta,hi}.json`, `F/features/guide/*`, `F/routes/app/*.tsx`, `F/components/ui/*`
- **Proposed Changes:** Replace hardcoded strings in `checkin`, `support`, `notifications`; update guide to match v2 flows; add keyboard/focus/ARIA & tabular chart equivalents; lazy-load P3 chunks.
- **DB / Migration:** None.
- **Security / Privacy:** Scope tour flag per UID.
- **Acceptance Criteria:** `0` raw keys in `en`/`ta`/`hi`; 360px Android & Windows desktop keyboard/contrast checks pass (`M-09`).
- **Verification:** i18n runtime audit + axe/keyboard Playwright + manual assistive-tech check.
- **Rollback:** Standard UI patch rollback.
- **Priority / Complexity / Independent:** **P1** | **Medium** | **No** (`WP-08`–`WP-14`)

### `WP-17` — Notification inbox (snooze/dismiss), single `sw.js`, token isolation, quiet hours & lockscreen safety
- **Objective & Value:** Consolidate service workers, isolate shared-device FCM tokens, add quiet hours & snooze, and enforce generic lockscreen payloads (`Q-011`).
- **Reqs / Features / Gaps:** `FR-037`, `FR-038`, `FR-039`, `FR-041` | `FE-027`, `FE-028`, `FE-029` | `GAP-021`, `GAP-022`, `GAP-029`
- **Dependencies:** `WP-05`, `WP-15` (cleanup).
- **Existing Files:** `F/routes/app/notifications.tsx`, `F/services/notifications/{notifications,webPush}.ts`, `P/sw.js`, `P/firebase-messaging-sw.js`, `B/notification-jobs.js`
- **Proposed Changes:** Retire duplicate `firebase-messaging-sw.js`; add snooze + quiet hours in user TZ; enforce generic lockscreen payloads; clear `pushTokenOwners` on unregister/account switch; honestly label `accepted` vs `delivered`/`read`.
- **DB / Migration:** Additive `quietHours` on `notificationSchedules`.
- **Security / Privacy:** Zero health values/diagnoses in FCM payloads (`FR-041`).
- **Acceptance Criteria:** Quiet hours & cancelled schedules emit `0` pushes (`M-08`); 2-account token switch isolates pushes.
- **Verification:** Notification worker mock + payload audit + Phase 6 cron verification.
- **Rollback:** Inbox-only mode (disable FCM push) without losing reminders.
- **Priority / Complexity / Independent:** **P2** | **Medium** | **No** (`WP-05`)

### `WP-18` — Multi-session assistant, read-only tools, confirmed writes & `webSearch` executor guard
- **Objective & Value:** Wire session list/search/rename/delete/temporary mode (`Q-012`), enforce `webSearchEnabled` in executor (`GAP-019`), and keep health records read-only to AI.
- **Reqs / Features / Gaps:** `FR-042`, `FR-043`, `FR-044`, `FR-045` | `FE-031`, `FE-032`, `FE-033`, `FE-034` | `GAP-019`, `GAP-023`, `GAP-024`
- **Dependencies:** `WP-06`, `WP-19`.
- **Existing Files:** `F/routes/app/assistant.tsx`, `F/features/agent/{agent,tools,action-validation}.ts`, `B/web-search.js`
- **Proposed Changes:** Wire `useSessions` (search, rename, delete, `isTemporary` 0-write mode); decouple deterministic fallback from Firestore session writes; enforce `webSearchEnabled` inside `tools.ts` executor (`GAP-019`); bind pending confirmation to `{ uid, sessionId, operationId }`; enforce hard 60s/5-iter deadline; remove V1 agent path.
- **DB / Migration:** Additive `isTemporary`, `expiresAt` (`90d` default `OAD-001`) on `agentSessions`.
- **Security / Privacy:** Zero health-record mutation/deletion tools in registry (`Q-012`).
- **Acceptance Criteria:** Temp session writes `0` docs; disabled `webSearch` blocked in executor; double-click confirm creates `1` record.
- **Verification:** Agent tool-validation + mock router + Firestore-offline fallback tests.
- **Rollback:** Deterministic fallback mode remains active if AI disabled.
- **Priority / Complexity / Independent:** **P2** | **Medium** | **No** (`WP-06`, `WP-19`)

### `WP-19` — Dynamic verified provider allowlist router, server consent/sensitive filter & assisted capture
- **Objective & Value:** Enforce `OAD-004` (disable 11 unverified adapters until 13-point qualification), server-side consent + `consentRevision` cache invalidation, and sensitive custom-tracker filtering.
- **Reqs / Features / Gaps:** `FR-013`, `FR-015`, `FR-046`, `FR-050`, `NFR-004`, `NFR-011` | `FE-007`, `FE-009`, `FE-035` | `GAP-019`, `GAP-026`, `GAP-029`
- **Dependencies:** `WP-04`, `WP-06`, `WP-10`.
- **Existing Files:** `B/ai-provider-router.js`, `B/ai-capacity.js`, `B/server.js`, `B/conversational-checkin.js`, `F/services/ai/*`, `F/services/ai/providers.server.ts` (legacy)
- **Proposed Changes:** Implement dynamic allowlist config (all 11 providers disabled by default until qualified); add server-side `consents.{purpose}` + `consentRevision` check (`403 CONSENT_REQUIRED`); strip `isSensitive` custom-tracker terms + client pre-flight free-text warning; remove client `system` role override; retire legacy `providers.server.ts`.
- **DB / Migration:** Uses `aiUsage` (`35d` cleanup in `WP-15`).
- **Security / Privacy:** Equivalent privacy across primary & fallback providers (`OAD-004`).
- **Acceptance Criteria:** Unconsented requests return `403`; unvetted providers cannot be called; timeout falls back deterministically.
- **Verification:** Express Supertest + mock provider timeout/429 suite.
- **Rollback:** Allowlist = `[]` disables all external AI cleanly while keeping `NFR-007` core operational.
- **Priority / Complexity / Independent:** **P2** | **Medium** | **No** (`WP-04`, `WP-06`, `WP-10`)

### `WP-20B` — Later Build Optimization, Formatting Cleanup & Bundle Splitting (`P3-R002`, part of `WP-20`)
- **Objective & Value:** Resolve remaining nonessential Prettier formatting errors, chunk-size warnings (`>500 kB`), and P3 lazy-loading optimization in `INC-5` without delaying `INC-0` verification infrastructure.
- **Reqs / Features / Gaps:** `NFR-010`, `NFR-018` | `FE-049` | `GAP-028`, `GAP-029`, `GAP-030`
- **Dependencies:** `WP-20A`, `WP-16`.
- **Existing Files:** `package.json`, `frontend/vite.config.ts`, `frontend/eslint.config.js`
- **Proposed Changes:** Fix remaining formatting errors across unrelated files (`90` baseline formatting errors); optimize Vite manualChunks & dynamic imports for heavy P3 assets.
- **DB / Migration:** None.
- **Security / Privacy:** Zero secrets in CI scripts.
- **Acceptance Criteria:** Full-repo `lint`, `tsc`, `vite build` (chunks within budget), and `test:ci` pass with exit `0`.
- **Verification:** Clean CI pipeline run (`TC-CI-02`).
- **Rollback:** Non-destructive build config.
- **Priority / Complexity / Independent:** **P1** | **Low** | **No** (`WP-20A`, `WP-16`)

---

## Increment 6 — P3 Deferred Optional Capabilities (Gated Post-P1/P2)

### `WP-21` — P3 voice capture, adaptive push & external web search enablement
- **Objective & Value:** Safely enable deferred P3 interaction modes only after P0–P2 exit and `OAD-004` qualification (`Q-015`).
- **Reqs / Features / Gaps:** `FR-014`, `FR-040`, `FR-045` | `FE-008`, `FE-030`, `FE-034` | `GAP-019`, `GAP-020`
- **Dependencies:** `INC-0`–`INC-5` exit + `OAD-004` provider qualification.
- **Existing Files:** `F/features/checkin/{VoiceRecorderWaveform,useSpeechRecognition}.tsx/ts`, `F/services/notifications/adaptive.ts`, `B/web-search.js`
- **Proposed Changes:** Enable feature flags after real-device multilingual voice QA, adaptive opt-in/quiet-hours QA, and qualified search provider verification.
- **DB / Migration:** None.
- **Security / Privacy:** `consents.voice` / `consents.webSearch` enforced (`FR-050`).
- **Acceptance Criteria:** Real-device voice fallback, adaptive suppression on retracted data, and search PII-scrub pass.
- **Verification:** Phase 5 real-device & E2E validation.
- **Rollback:** Flip P3 feature flags off without affecting P1/P2 core.
- **Priority / Complexity / Independent:** **P3** | **Medium** | **No** (`INC-5`, `OAD-004`)

### `WP-22` — P3 3D anatomy & asset pipeline enablement
- **Objective & Value:** Enable 3D anatomy interpretation only after `OAD-005` clinical review and Android performance/a11y proof (`Q-010`, `Q-015`).
- **Reqs / Features / Gaps:** `FR-033` | `FE-024`, `FE-050` | `GAP-018`, `GAP-028`
- **Dependencies:** `INC-3` (`WP-13`), `OAD-005` clinical sign-off, `NFR-010`/`NFR-012` perf/a11y proof.
- **Existing Files:** `F/features/anatomy/*`, `3d-output/*`, `3d-validation-viewer/*`
- **Proposed Changes:** Lazy-load Three.js/GLB chunk on demand; retain `NO_DATA` neutral + accessible 2D fallback; enable clinical organ mappings only when `CLINICAL_REVIEW_APPROVED === true`.
- **DB / Migration:** None.
- **Security / Privacy:** Asset license & clinical language verified.
- **Acceptance Criteria:** Unmeasured organs show `NO_DATA`; WebGL failure falls back to 2D; Android RAM within calibrated budget.
- **Verification:** Phase 5 Android profiling + `OAD-005` clinical sign-off.
- **Rollback:** Keep 2D fallback active and 3D chunk disabled.
- **Priority / Complexity / Independent:** **P3** | **Low** | **No** (`WP-13`, `OAD-005`)
