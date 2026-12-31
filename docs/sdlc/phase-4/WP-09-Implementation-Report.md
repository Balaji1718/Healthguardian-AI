# HealthGuardian AI — WP-09 Implementation Report

**Work Package:** `WP-09` (`INC-1` Step 2 — Query Error Propagation, Shared Query-Key Invalidation & 5-Year Cursor Pagination)
**Status:** Implemented & Verified (Pending Independent Review)
**Branch:** `review/tracking-reliability`
**Baseline Commit:** `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
**Scope & Addressed Items:** `FR-020`, `FR-021`, `FR-022`, `NFR-009`, `FE-014`, `FE-015`, `FE-048`, `GAP-013`, `GAP-014`

---

## 1. Summary of Changes

`WP-09` removes silent query error masking (`GAP-013`), centralizes health React Query keys and invalidation helpers, fixes `useAnalysis` `refetch()` to refresh both check-ins and verified lab queries, replaces `120`/`200` History caps with Firestore `startAfter` cursor pagination and date-range filtering up to 5 years (`GAP-014`), separates verified lab queries from daily check-ins so dense check-ins cannot crowd out older lab results, enforces unit-safe biomarker charts, and links History rows directly to `WP-08`'s `/app/checkin?date=YYYY-MM-DD` backdate editor.

---

## 2. Modified & Created Files

### 2.1 Query Keys, Helpers & Repositories
1. `frontend/src/features/health/queryKeys.ts` (new)
   - Defines canonical `healthQueryKeys` (`checkins`, `checkinsHistory`, `reports`, `results`, `healthRecords`, `verifiedMedicalResults`, `verifiedLabHistory`, `goals`, `notifications`, `assessments`, `guidance`, `analysis`, `dashboard`, `risk`, `baselines`) and `invalidateReportRelatedQueries(qc, uid)`.
2. `frontend/src/features/health/historyHelpers.ts` (new)
   - `resolveHistoryDateWindow(preset, customStart, customEnd, now)`: supports `"30d"`, `"90d"`, `"1y"`, `"5y"`, and validated `"custom"` `YYYY-MM-DD` ranges.
   - `groupUnitSafeBiomarkerSeries(records)`: detects mixed incompatible units (blocking mixed-unit charts) and preserves explicit `0` vs missing `null`/`undefined`.
3. `frontend/src/services/firebase/repositories.ts`
   - Removed `try { ... } catch { return []; }` from `listAllVerifiedResults` so Firestore errors (missing index, permission-denied, network) propagate honestly (`GAP-013`).
   - Added `listCheckinsPage` and `listVerifiedLabRecordsPage` using Firestore `startAfter` cursor pagination and date-range bounds (`GAP-014`), leveraging existing `firestore.indexes.json` `(sourceType, recordedAt)` composite index.
4. `frontend/src/features/health/queries.ts`
   - Re-exports `healthQueryKeys` and `invalidateReportRelatedQueries`.
   - Added `useCheckinsHistory` and `useVerifiedLabHistory` (`useInfiniteQuery`).
   - Fixed `useAnalysis` so `refetch()` invokes `Promise.all([q.refetch(), qLabs.refetch()])` and exposes `error: q.error ?? qLabs.error`.

### 2.2 Cache Invalidation & History UI
1. `frontend/src/features/checkin/pending.ts`: updated `refreshReadings` to invalidate via `healthQueryKeys` (including `analysis` and `assessments`).
2. `frontend/src/routes/app/reports.tsx`: updated report verification and deletion to call `invalidateReportRelatedQueries(qc, uid)` (invalidating `reports`, `verifiedMedicalResults`, `healthRecords`, `analysis`, `dashboard`, `risk`, and `assessments`).
3. `frontend/src/routes/app/risk.tsx`: updated `runAndSave` to invalidate via `healthQueryKeys`.
4. `frontend/src/routes/app/history.tsx`:
   - Replaced `useCheckins(uid, 120)` and `useHealthRecords(uid, undefined, 200)` with `useCheckinsHistory` and `useVerifiedLabHistory`.
   - Added 30d / 90d / 1y / 5y / Custom date-range controls, `"Load older records"` / `"Load older lab results"` cursor pagination, explicit mixed-unit chart warning, explicit `0` vs `"—"` rendering, and direct `"Edit"` `<Link to="/app/checkin" search={{ date: civilDate }}>` per row.

### 2.3 Indexes, Rules & Tests
- `firestore.indexes.json` & `firestore.rules`: Unchanged (existing `(sourceType, recordedAt)` index supports dedicated lab pagination cleanly).
- `frontend/tests/wp09-history-pagination.test.mjs` (`3` unit tests) & `scripts/tests/wp09-emulator.test.mjs` (`1` emulator test seeding 135 check-ins across 4.5 years + 215 daily `healthRecords` + 3-year-old `HbA1c` lab record) wired into CI runners.
- Updated `frontend/tests/wp05-device-isolation.test.mjs` and `frontend/tests/wp07-sync-queue.test.mjs` mock maps for `@/features/health/queryKeys`.

---

## 3. Hard Boundaries Preserved

- Did not start `WP-10` or any later work package.
- Did not weaken `firestore.rules`, install dependencies, commit/push, or access production data/credentials.
- Kept `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`).
