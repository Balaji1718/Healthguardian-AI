# Subsystem design (`17 Subsystems` covering `FE-001`–`FE-050`)

This document specifies each of the 17 functional subsystems required by Phase 2, tracing all 50 capabilities (`FE-001`–`FE-050`) and explaining how subsystems interact. See [02 — Database](02-Database-and-Migration-Design.md) for full schemas, [03 — API Contracts](03-API-and-Interface-Contracts.md) for endpoints, and [04 — Security & Safety](04-Security-Privacy-and-Clinical-Safety.md) for controls.

---

### Subsystem 1 — Authentication, accounts and user profiles (`FE-001`–`FE-005`, `FE-047`)
- **Purpose & Reqs:** Single-owner 18+ adult identity (`Q-001`), fail-closed OTP recovery, personal/health profiles, shared-device isolation. (`FR-001`–`FR-007`, `NFR-001`–`NFR-002`)
- **Inputs / Outputs:** Email/password, OTP/reset tokens, profile/healthProfile edits → Firebase Auth session, `users/{uid}`, `profile/main`, `healthProfile/main`.
- **Existing Impl:** `auth.ts`, `useAuth.ts`, `repositories.ts` (`ensureUserRoot` uses separate non-atomic writes), `backend/auth-otp.js` (in-memory Maps), `settings.tsx` (overwrites `healthPreferences: {}`).
- **Proposed Architecture:** Transactional/idempotent `ensureUserRoot` ensuring all 3 docs exist; durable Firestore-backed `otpSessions` with TTL + IP/email rate limiting (fail closed with 503 if Admin/Resend missing); `settings.tsx` merges `healthPreferences` without clobbering; logout checks `SyncQueue` before clearing caches (`FR-006`).
- **Data Models & Validation:** `UserRoot` (`role: "user"`, `accountStatus: "active"` immutable by client), `Profile` (IANA `timezone`, `preferredLanguage: en|ta|hi`, `adultConfirmed: true`), `HealthProfile` (preserves `healthPreferences` & `consent` map).
- **Business Rules & State Transitions:** `Unauthenticated` → `Authenticated` → `BootstrapVerified` → `Active`. Failed bootstrap retries idempotently.
- **Error / Recovery & Privacy:** Never log OTPs; generic non-enumerating OTP response; logout completes ≤2s even offline (`FR-006`).
- **Dependencies & Edge Cases:** Feeds UID to all 16 other subsystems; edge cases: partial registration crash, offline login attempt (blocked), multi-tab logout.
- **Verification:** Firebase emulator 2-UID + unauth rule matrix; failure-injection on bootstrap; OTP restart/rate-limit tests.

### Subsystem 2 — Dashboard and daily check-in (`FE-006`–`FE-009`, `FE-012`, `FE-021`)
- **Purpose & Reqs:** AI-independent daily capture & overview (`Q-002`, `Q-003`). (`FR-009`–`FR-015`, `FR-029`, `NFR-007`)
- **Inputs / Outputs:** Manual form values, optional consented text/voice/file inputs → staged `CaptureReview` patch → `SyncEngine` (`FE-013`).
- **Existing Impl:** `UnifiedCheckinComposer.tsx`, `CaptureReview.tsx`, `reviewPatch.ts`, `dashboard.tsx`.
- **Proposed Architecture:** All capture modes normalize into one `ReviewDraft` validated by canonical `checkinSchema` (`FR-012`); emergency gate (`FR-047`) runs on *all* paths including manual; full draft state reset when switching date/mode (`GAP-009`). Dashboard decouples 3D/AI widgets so core cards render offline/without WebGL (`FR-029`).
- **Business Rules & Validation:** `0` preserved; blank/omitted untouched; explicit `null` clears; BP requires both systolic & diastolic (`systolic > diastolic`); future health dates rejected (`FR-010`).
- **Error / Recovery & Privacy:** External AI/OCR failure falls back cleanly to manual entry; consented text/file transfers exclude sensitive custom trackers unless authorized (`FR-050`).
- **Verification:** AI-outage manual check-in E2E; `0`/`undefined`/`null` fixture tests; stale-state reset test.

### Subsystem 3 — Custom personal health trackers (`FE-006`, `FE-012`, `FE-014`)
- **Purpose & Reqs:** User-defined tracking across 6 value kinds (`Q-002`). (`FR-008`, `FR-019`)
- **Inputs / Outputs:** Tracker definition (`label`, `valueKind`, `unit`, `scale`, `allowMultiplePerDay`, `sensitivity`, `archived`) → `users/{uid}/trackerDefinitions/{trackerId}` + `dailyCheckins` / `healthRecords`.
- **Existing Impl:** Fixed scalar fields in `DailyCheckin` only.
- **Proposed Architecture:** `trackerDefinitions` collection stores versioned definitions (`version: number`). Incompatible unit/scale edits increment `definitionVersion` or create a new definition while tagging historical records with the version/unit used at capture time.
- **Business Rules & Privacy:** 6 supported kinds: `number`, `duration`, `boolean`, `rating`, `categorical`, `text`. Custom metrics **never** auto-receive clinical interpretations (`Q-002`). Sensitive custom trackers (`isSensitive: true`) are excluded from external AI/search transfers unless explicitly authorized (`FR-050`).
- **Verification:** Create/archive/unit-change tests; multi-reading same-day persistence; external-AI payload exclusion audit.

### Subsystem 4 — Historical measurements and corrections (`FE-006`, `FE-012`, `FE-014`, `FE-015`)
- **Purpose & Reqs:** Backdating, explicit clearing, multi-reading identities, and conflict detection (`Q-002`, `Q-003`). (`FR-010`, `FR-011`, `FR-019`)
- **Inputs / Outputs:** Selected past `YYYY-MM-DD`, field edits or explicit clear (`null`), occurrence ID → `dailyCheckins` + `healthRecords`.
- **Existing Impl:** Quick check-in locked to today; `reviewPatch.ts` skips `null`; `healthRecords` uses `date_metric` only.
- **Proposed Architecture:** Date picker in `CaptureReview` (past & today only for observations; `recordedTimezone` stored). `healthRecords` supports `date_metric` (summary) and `date_metric_occurrenceId` (multi-reading). Optimistic concurrency check via `revision` / `updatedAt` detects incompatible remote edits and surfaces explicit conflict diff (`FR-010`).
- **Error / Recovery & Dependencies:** Triggers idempotent recalculation in Subsystem 6 (`FR-036`) and marks saved `riskAssessments` stale (`FR-031`).
- **Verification:** Backdated edit, explicit `null` clear preserving untouched report-verified fields, concurrent edit conflict UI test.

### Subsystem 5 — Routine, habit and goal management (`FE-025`)
- **Purpose & Reqs:** Flexible schedules, finite plans (e.g., 90-day program), pause/skip/reschedule (`Q-004`). (`FR-034`, `FR-035`)
- **Inputs / Outputs:** Routine/goal config (`frequency`, `weekdays`, `startDate`, `endDate`, `targetKind`, `targetValue`, `unit`, `comparator`) → `users/{uid}/goals/{goalId}` + immutable `scheduleVersions/{version}` + bounded `periodLogs/{YYYY-MM}`.
- **Existing Impl:** `goals.tsx`, `goals` collection (no monthly/selected-days/pause/skip/target-history).
- **Proposed Architecture:** `goals/{goalId}` stores `currentVersion`, `startDate`, `endDate`, and `status`, while immutable subcollection `scheduleVersions/{version}` stores `{ effectiveFrom, frequency, weekdays, targetValue, unit, comparator }` and `periodLogs/{YYYY-MM}` stores bounded monthly outcome maps (`completed | skipped | paused | missed`, max 31 keys/doc). Editing a future target appends `scheduleVersions/{version+1}` without mutating past period definitions (`FR-035`). Future-dated planned routines are permitted (`Q-003`).
- **Business Rules & State Transitions:** `active` ↔ `paused` → `completed` / `archived`. Explicit `skipped` and `paused` entries in `periodLogs/{YYYY-MM}` are tracked separately from `missed` or unrecorded days.
- **Verification:** 90-day plan creation, pause/resume, skip, future revision preserving past `scheduleVersions/{v}`.

### Subsystem 6 — Deterministic progress calculations (`FE-026`)
- **Purpose & Reqs:** Exact calendar-period progress and idempotent recalculation on source corrections (`Q-004`). (`FR-036`, `NFR-007`)
- **Inputs / Outputs:** Confirmed `dailyCheckins`/`healthRecords` + `goals/{goalId}/scheduleVersions/*` + `periodLogs/{YYYY-MM}` → updated `progressValue`, `status`, numerator/denominator breakdown.
- **Existing Impl:** `syncCheckinToGoals` handles daily/weekly only; freezes completed goals; ignores monthly.
- **Proposed Architecture:** Pure deterministic `evaluateGoalPeriod(goal, scheduleVersions, periodLogs, records, tz)` supporting daily, selected weekdays, weekly, monthly, and one-time/finite windows. Re-evaluates all overlapping periods idempotently whenever a historical check-in is edited/cleared, matching each period's dates against the `scheduleVersion` effective on those dates and reopening a completed goal if retracted data drops it below target (`FR-036`).
- **Verification:** Fixture suite covering DST, month-end, 90-day plan, backdated edit, and goal reopening (`M-05`).

### Subsystem 7 — Medical report management and OCR (`FE-011`, `FE-016`–`FE-020`)
- **Purpose & Reqs:** Digital/scanned/mixed PDF & image intake, local OCR + consented remote semantics, mandatory verification, verified correction, atomic deletion (`Q-008`). (`FR-017`, `FR-023`–`FR-028`)
- **Inputs / Outputs:** Local file (provisional ≤15 MiB, ≤20 pages) + metadata → UID-scoped IDB blob + recoverable `reportDrafts` → `medicalReports` + `results` + `healthRecords`.
- **Existing Impl:** `ocr.ts` skips scanned PDFs; `reports.tsx` loses drafts on reload; `confirmReportResults` blocks re-verification; `deleteReport` is non-atomic and misses `verifiedMedicalResults` invalidation.
- **Proposed Architecture:** Scanned/mixed PDF pages (<20 chars) render to canvas for local Tesseract OCR (`FR-025`). Candidate rows persist in UID-scoped IDB `reportDrafts` for reload recovery (`FR-023`). `confirmReportResults` supports both initial verification and re-verification (`FR-027`). `deleteReport` executes batch/resumable cleanup of `results`, `healthRecords`, metadata, and UID-verified local blob, invalidating all 5 query keys (`FR-028`).
- **Verification:** Scanned PDF fallback, reload mid-review, emulator re-verification, atomic delete & cache invalidation.

### Subsystem 8 — Trends, charts and longitudinal analysis (`FE-014`, `FE-015`)
- **Purpose & Reqs:** Unbounded multi-year history, unit-safe charts, accessible tables, honest errors (`Q-016`). (`FR-020`–`FR-022`, `NFR-009`)
- **Inputs / Outputs:** Date range (`day`/`week`/`month`/`year`/`custom`), metric/biomarker filter, cursor → paginated series + accessible table.
- **Existing Impl:** Hardcoded `120` check-in / `200` record caps; `listAllVerifiedResults` swallows errors returning `[]`.
- **Proposed Architecture:** Firestore cursor pagination (`startAfter` + `recordedAt` index) removing silent caps (`FR-020`). Unit-normalization gate groups compatible units (mg/dL ↔ mmol/L) and suppresses mixed incompatible series (`FR-021`). Query errors propagate to UI error/retry banners (`FR-022`).
- **Verification:** 5-year synthetic dataset (1,825+ days, 200+ reports) pagination; simulated index-error test (`M-04`).

### Subsystem 9 — Preventive health intelligence and safety boundaries (`FE-022`–`FE-024`, `FE-036`, `FE-037`, `FE-050`)
- **Purpose & Reqs:** Evidence-linked deterministic awareness, AI-independent emergency gate, and **clinical review gating** (`Q-010`). (`FR-030`–`FR-033`, `FR-047`, `FR-048`, `NFR-015`, `NFR-016`)
- **Inputs / Outputs:** Confirmed check-ins + verified `healthRecords` + symptom text → emergency alert or evidence-linked patterns/baselines.
- **Existing Impl:** `healthRisk/engine.ts` starts at 100 on sparse data; `emergency.ts` bypassed on manual entry; `anatomy` & `specialistGuidance` active without clinical sign-off.
- **Proposed Architecture:** Feature flag `CLINICAL_REVIEW_APPROVED` (default `false` in baseline) **disables** unreviewed numeric health scores, clinical thresholds, specialist suggestions, and clinical anatomical interpretations (`Q-010`), leaving descriptive trends, data coverage, and `NO_DATA` neutral 2D/3D anatomy active. `emergency.ts` runs synchronously before any AI or save across all paths (`FR-047`). Saved assessments link both check-in and lab IDs and detect stale snapshots (`FR-031`).
- **Verification:** Offline emergency corpus; sparse-data bias check; verification that unreviewed clinical outputs remain disabled.

### Subsystem 10 — AI assistant, sessions, context and bounded tools (`FE-031`–`FE-035`)
- **Purpose & Reqs:** Multi-session chat (search/rename/delete/temporary), bounded read tools, confirmed writes, vetted AI router (`Q-009`, `Q-012`, `Q-015`). (`FR-042`–`FR-046`, `FR-050`)
- **Inputs / Outputs:** User prompt + session mode + consent flags → bounded V2 loop (≤5 iterations, ≤60s hard deadline) → reply + optional confirmed action (`createGoal`, `createNotification`, `createSupportRequest`).
- **Existing Impl:** Sessions not retrievable/deletable in UI; `webSearch` bypasses disabled toggle in `tools.ts`; legacy `providers.server.ts` / V1 agent present.
- **Proposed Architecture:** Wire session list/search/rename/delete + ephemeral temporary mode (`FR-042`). Enforce `webSearchEnabled` in *both* catalogue and executor (`GAP-019`). Exclude health-record mutation/deletion tools (`Q-012`). Decouple deterministic fallback from Firestore session writes (`GAP-023`). Simplify router to vetted allowlisted providers (`Q-009`).
- **Verification:** Executor block when `webSearch` disabled; hard-deadline timeout fallback; double-click confirm idempotency.

### Subsystem 11 — Notifications and reminder scheduling (`FE-027`–`FE-030`)
- **Purpose & Reqs:** Schedules, quiet hours, persistent inbox, best-effort push, snooze/dismiss, lockscreen-safe payloads (`Q-011`). (`FR-037`–`FR-041`, `NFR-017`)
- **Inputs / Outputs:** Schedule/quiet-hours config + device FCM token → `notifications` inbox + `notificationSchedules` + `notificationJobs`.
- **Proposed Architecture:** Inbox (`FE-027`) is the guaranteed surface with read/dismiss/snooze (`FR-037`). Push (`FE-028`/`FE-029`) is best-effort via single consolidated `sw.js`, supporting preferred or multi-device tokens, quiet hours in user TZ, generic lockscreen payloads (`FR-041`), and 30-day TTL on terminal jobs. Adaptive push (`FE-030`) remains deferred to P3 (`Q-015`).
- **Verification:** Quiet-hours & cancelled-schedule suppression (`M-08`); 2-account token isolation; lockscreen payload audit.

### Subsystem 12 — Offline persistence and synchronization (`FE-013`, `FE-045`, `FE-048`)
- **Purpose & Reqs:** Trusted vs. shared device modes, durable pending queue, honest sync states (`Q-007`). (`FR-006`, `FR-018`, `FR-058`, `NFR-005`, `NFR-006`)
- **Details:** Fully specified in [05 — Offline Sync and Backup Architecture](05-Offline-Sync-and-Backup-Architecture.md).

### Subsystem 13 — Export, backup, import and restoration (`FE-039`, `FE-017`)
- **Purpose & Reqs:** Versioned export, dry-run restore preview, manual/auto structured & consent-gated document backup (`Q-005`/`Q-006` Option C). (`FR-051`, `FR-059`–`FR-063`, `NFR-019`)
- **Details:** Fully specified in [05 — Offline Sync and Backup Architecture](05-Offline-Sync-and-Backup-Architecture.md).

### Subsystem 14 — Multi-device access (`FE-017`, `FE-028`, `FE-039`, `FE-045`)
- **Purpose & Reqs:** Consistent structured sync, multi-device backup listing/restoration, honest local-file availability (`Q-006`, `Q-007`). (`FR-024`, `FR-038`, `FR-063`)
- **Proposed Architecture:** Structured records sync via Firestore; raw report metadata displays `"Available on original device"` vs `"Backed up"` badge depending on `FR-062` consent; second device can list/decrypt/restore authorized backups (`FR-063`).

### Subsystem 15 — Data lifecycle, account deletion and sample-data isolation (`FE-010`, `FE-040`, `FE-041`, `FE-046`)
- **Purpose & Reqs:** Fix `GAP-001A` and `GAP-001B` permanently (`Q-005`, `Q-015`). (`FR-016`, `FR-052`–`FR-054`)
- **Proposed Architecture:**
  - **Sample Isolation (`GAP-001A`):** `FE-046` writes only to an isolated in-memory/IDB `demoSandbox:{uid}` namespace (never real `dailyCheckins`/`goals`). Clearing demo resets only `demoSandbox` and never calls `deleteAllHealthData`.
  - **Resumable Health Wipe (`FR-052`):** Sets write-blocking `deletionState = "wiping_health"`, cancels server schedules/jobs, deletes health subcollections & local UID docs resumably, writes tombstones, and verifies zero remaining docs before success.
  - **Reauth-First Account Delete (`GAP-001B`, `FR-053`):** `reauthenticateWithCredential(password)` **must succeed first**, sets `deletionState = "deleting_account"`, runs complete owner cleanup (all subcollections, `profile`, `healthProfile`, root `users/{uid}`, `deviceTokens`, `pushTokenOwners`, `notificationControls`, `backupSnapshots`, local UID docs, `deleteUserDocuments`), then `deleteUser()`.

### Subsystem 16 — Support and feedback (`FE-038`)
- **Purpose & Reqs:** Authenticated owner-bound support & feedback (`Q-014`). (`FR-049`, `GAP-003`, `GAP-025`)
- **Proposed Architecture:** `/api/support/email` requires Firebase Bearer token + rate limit (`NFR-002`), binds `uid` from verified token, supports bug/feature/feedback categories, deduplicates by `requestId`, allows owner cancel/close (`updateSupportRequest`), and discloses best-effort unstaffed/non-medical nature.

### Subsystem 17 — Accessibility, localization and device compatibility (`FE-042`–`FE-044`, `FE-049`, `FE-050`)
- **Purpose & Reqs:** Windows/Android priority, `en`/`ta`/`hi`, WCAG 2.1 AA target, CI gates (`Q-001`, `Q-013`, `Q-016`). (`FR-055`–`FR-057`, `NFR-012`–`NFR-014`, `NFR-018`)
- **Proposed Architecture:** Remove hardcoded English strings (`GAP-020`); unify language preference in `profile/main` + local cache; add accessible tabular equivalents for all Recharts/3D views (`FR-021`, `FR-033`); code-split heavy P3 routes (`NFR-010`); enforce separated CI suites (`NFR-018`).
