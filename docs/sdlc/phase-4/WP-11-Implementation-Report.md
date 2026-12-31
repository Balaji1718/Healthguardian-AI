# WP-11 Implementation Report — Flexible Routines, 90-Day Plans, Immutable Schedule Versions & Deterministic Progress

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-11` (`INC-2` Step 2)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-035`, `FR-036`, `Q-004` (Option A), `GAP-017`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened (`goals` `allow delete: if false`, `currentVersion == 1` on create, `progressValue` & `lastEvaluatedAt` locked against client mutation per `WP03-FINAL-001` & `WP03-R006`, `scheduleVersions/{version}` `allow update, delete: if false`, `periodLogs/{monthKey}` `allow delete: if false`).
  - `WP-12` (`INC-3`) and later packages were **not** started.
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 Deterministic Server-Side Routine Evaluator (`backend/routine-evaluator.js`)
- Pure civil-date helpers (`isValidCivilDate`, `addDaysCivil`, `weekdayOfCivil`, `monthBoundsOfCivil`).
- `selectScheduleVersionForDate(day, scheduleVersions)` selects the active immutable schedule version with the highest `version` where `effectiveFrom <= day`, preserving historical schedule definitions when future versions are added (`FR-035`).
- `evaluateGoalProgress({ goal, scheduleVersions = [], periodLogsByMonth = {}, checkinsByDay = {}, todayCivil })` computes deterministic, idempotent progress across:
  - **5 cadences:** `daily`, `weekdays` (0–6, walking back up to 6 days within `[startDate, effectiveToday]` and returning `progressValue: 0, isCompleted: false` if no scheduled weekday falls in range), `weekly` (rolling 7-day window `[max(startDate, effectiveToday - 6), effectiveToday]`), `monthly` (calendar month bounded by `[startDate, endDate]`), `once` (`[startDate, effectiveToday]`).
  - **Version-accurate `daily`/`weekdays` evaluation (`WP11-R002`):** Resolves `verForDay` for the evaluated day (`evalDay`) and compares `progressValue` against `verForDay`'s `targetValue`, `comparator`, and `version` so future weekend revisions never rewrite earlier weekday evaluations.
  - **Comparators:** `at_least`, `at_most`, `exact`.
  - **Bounded plans (e.g., 90-day wellness plans):** Clamps evaluation strictly within `[startDate, endDate]`.
  - **Explicit states (`periodLogs/{YYYY-MM}`):** Supports `completed`, `skipped`, and `paused`, excluding paused/skipped days and avoiding false streak penalties on missing data.
  - **Reopen on historical correction:** Automatically reopens `completed -> active` when backdated check-in corrections reduce period progress below target (`FR-036`).

### 2.2 Authenticated Server Evaluation Endpoint (`backend/wp11-routes.js`, `backend/server.js`)
- Registered `POST /api/goals/evaluate` via `registerWp11Routes(app)` in `backend/server.js`.
- Enforces Firebase ID token authentication and checks `deletionState === "none"` before reading `goals`, `scheduleVersions`, `periodLogs`, `dailyCheckins`, and custom `healthRecords`, then updates `progressValue`, `status`, and `lastEvaluatedAt` atomically via Firebase Admin SDK (`WP03-FINAL-001` compliant).

### 2.3 Health Wipe Cascade (`backend/wp02-routes.js`)
- Extended `buildHealthWipeSteps` to delete nested `goals/{goalId}/scheduleVersions` and `goals/{goalId}/periodLogs` subcollections during server-locked health data wipe.

### 2.4 Frontend Models, Validation, Paths, Queries & Repositories
- `frontend/src/models/index.ts`: Added `GoalTargetKind`, `GoalFrequency`, `GoalComparator`, `GoalStatus`, `GoalScheduleVersion`, `GoalPeriodLogEntry`, `GoalPeriodLog`, and updated `Goal`.
- `frontend/src/core/validation/schemas.ts`: Added `GOAL_TARGET_KINDS`, `GOAL_FREQUENCIES`, `GOAL_COMPARATORS`, `GOAL_LOG_STATES`, `goalMetricUnitCompatible`, `goalScheduleRevisionSchema`, `goalPeriodLogEntrySchema` (strict `YYYY-(0[1-9]|1[0-2])` monthKey), and updated `goalSchema`.
- `frontend/src/services/firebase/paths.ts`: Added `goalScheduleVersionsCol` and `goalPeriodLogsCol`.
- `frontend/src/features/health/queryKeys.ts` & `frontend/src/features/health/queries.ts`: Added `goalScheduleVersions`, `goalPeriodLogs` query keys and `useGoalScheduleVersions`, `useGoalPeriodLogs` hooks.
- `frontend/src/services/firebase/repositories.ts`:
  - `createGoal` atomically writes `goals/{goalId}` (`currentVersion: 1`, `progressValue: 0`) and `scheduleVersions/1` in a `writeBatch`.
  - `updateGoal` strips `progressValue` and `lastEvaluatedAt` in runtime (`typeof getDb === "function"`) while preserving the pure unit-test fallback in `tracking.test.mjs`.
  - `setGoalStatus` & `deleteGoal` (archives instead of client delete).
  - `updateGoalSchedule` appends immutable `scheduleVersions/{v+1}` and increments `currentVersion` inside a transaction.
  - `upsertGoalPeriodLogEntry` writes monthly `periodLogs/{YYYY-MM}` entries inside a transaction.
  - `evaluateGoalsOnServer` & `syncCheckinToGoals` call `POST /api/goals/evaluate` when authenticated.
- `frontend/src/features/agent/tools.ts`: Updated `createGoal` call to pass `startDate` and `targetKind`.

### 2.5 Flexible Routines UI (`frontend/src/routes/app/goals.tsx`)
- Supports creating routines across all 5 cadences, `targetKind`, `comparator`, `startDate`/`endDate`, a 1-click **90-Day Plan** helper, weekday selector, Pause/Resume, Skip Today / Mark Done, Edit Schedule (`v+1` immutable revision), Recalculate (`POST /api/goals/evaluate`), and Archive.

---

## 3. Verification Summary
- `Prettier`, `ESLint`, `tsc --noEmit`, `node --check`, `npm run test:ci:unit` (**65/65** `node --test` assertions across 12 suites + `test:ai-router` + `test:i18n`), `npm run test:ci:emulator` (**35/35** passed), and `npm run build` all exited with code `0`. See [WP-11-Verification-Results.md](WP-11-Verification-Results.md) for verbatim details.
