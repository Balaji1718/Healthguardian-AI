# WP-07 — Implementation Report: `DEC-034` Offline Sync, `syncLeases`, `operationReceipts`, `tombstones` & `expired_review` UX (Final Review Update)

## 1. Scope & Baseline

- **Work Package:** `WP-07` (`INC-0` Step 4)
- **Requirements Covered:** `FR-018`, `FR-058`, `NFR-005`, `NFR-006`, `FE-013`, `FE-045`, `GAP-010`, `GAP-028`, `DEC-034`
- **Status:** **Implemented & Verified (Pending Independent Review)**
- **Boundary:** No `WP-05`, `WP-02`, or `INC-1` work started; `firestore.rules` was not weakened; `CLINICAL_REVIEW_APPROVED = false` and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` preserved.

---

## 2. Review Corrections Implemented (`WP07-R001`–`WP07-R005`)

1. **`WP07-R001` (Runtime `DurableSyncQueue` + Drain Loop):**
   - Wired `submitCheckin` in `frontend/src/services/firebase/repositories.ts` to acquire/reuse a cached server-issued `syncLease` (`getOrAcquireSyncLease` -> `POST /api/sync/session-lease`) and enqueue into UID-scoped `DurableSyncQueue` (`hg-sync-queue`) without calling legacy `queued(...)` (`WP07-FINAL-001`) or duplicating `drainSyncQueueForUser` (`WP07-FINAL-002`).
   - Wired `CheckinSync.tsx` as the single drain owner: triggers `drainSyncQueueForUser(uid, buildDrainDeps())` on mount, `window` `online`, `BroadcastChannel("hg-sync-queue")`, and reactively whenever `useSyncQueueStore` receives a new `queued` operation for `uid`, transitioning `200 confirmed` -> `confirmed` (running `refreshReadings(qc, uid)`, `toast.success`, and `refreshCheckin` idempotently), `409` -> `expired_review` (`ReviewOperationCard` Export / Discard), and `5xx`/network errors -> `failed` with **Retry Sync** (`retryFailedOperation`).
   - Preserved `tracking.test.mjs` unit-test compatibility via fallback when `firebase/auth` is mocked without `getAuth`.
2. **`WP07-R002` (`lease.expiresAtMs`, Payload Allowlist & `null` Metric Clearing):**
   - Updated `POST /api/sync/commit-checkin` in `backend/wp07-routes.js` to reject `nowMs > lease.expiresAtMs` with `409 EXPIRED_OFFLINE_OP` (`expired_review`), strictly validate/allowlist `payload` keys/types against the `dailyCheckins` schema (`400 INVALID_SYNC_REQUEST` on unknown/malformed fields), and remove explicitly `null` fields from `dailyCheckins/{day}` while deleting linked `healthRecords/{day}_{metric}`.
3. **`WP07-R003` (Unified Canonical `healthRecords` Metric IDs & Units):**
   - Aligned `METRIC_FIELDS` in `backend/wp07-routes.js` with `repositories.ts`: `weight` (`kg`), `sleep` (`h`), `water` (`glasses`), `exercise` (`min`), `glucose` (`payload.bloodGlucoseUnit || ""` with `glucoseContext`), `systolicBP` (`mmHg`), and `diastolicBP` (`mmHg`).
4. **`WP07-R004` (Atomic `healthRecords` Cleanup & Lifecycle Guards in `POST /api/sync/delete-entity`):**
   - Enforced `lcSnap.exists` (`409 LIFECYCLE_UNINITIALIZED`) and `lc.deletionState === "none"` (`409 DELETION_IN_PROGRESS`), and atomically deleted all 7 linked `healthRecords/{day}_{metric}` documents alongside `dailyCheckins/{day}` when writing `tombstones/checkin_{day}`.
5. **`WP07-R005` (Canonical `date` Timestamp & `recordedAt`):**
   - Written `date: Timestamp.fromDate(new Date("${day}T00:00:00.000Z"))` on `dailyCheckins/{day}` and `recordedAt` on linked `healthRecords` so `listCheckins` (`orderBy("date", "desc")`) returns synced check-ins.
