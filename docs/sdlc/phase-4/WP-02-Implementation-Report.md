# HealthGuardian AI — WP-02 Implementation Report

**Work Package:** `WP-02` (`INC-0` Step 6 — Reauth-First Account Deletion & Server-Locked Resumable Wipe)
**Status:** Implemented & Verified (Pending Independent Review)
**Branch:** `review/tracking-reliability`
**Baseline Commit:** `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
**Addressed Findings & Scope:** `FR-052`, `FR-053`, `NFR-002`, `GAP-001B`, `GAP-027`, `DEC-034`, `WP05-OBS-007`, `WP02-R001`–`WP02-R003`

---

## 1. Summary of Changes

`WP-02` closes `GAP-001B` (destructive health-data wipe running before password reauthentication) and replaces legacy client-side `deleteDoc` loops with server-locked, resumable backend lifecycle endpoints backed by `lifecycleState/main` and `deletionJobs/{jobId}`. It also resolves `WP05-OBS-007` (clearing `PENDING_KEY` in `register()` on failure) and all three independent review corrections (`WP02-R001`–`WP02-R003`).

---

## 2. Modified & Created Files

### 2.1 Backend
1. `backend/wp02-routes.js` (new)
   - `registerWp02Routes(app)` mounts authenticated (`verifyIdToken` + UID binding) lifecycle endpoints:
     - `POST /api/account/wipe-health`:
       - Atomically acquires `lifecycleState/main` lock (`deletionState: "wiping_health"`), increments `dataGeneration` (`+ 1`), advances `minAcceptedTimeMs`, and creates/resumes `deletionJobs/{jobId}`.
       - Rejects concurrent `deleting_account` with `409 DELETION_IN_PROGRESS`.
       - Performs bounded, resumable batch deletion of `medicalReports.results`, `agentSessions.messages`, 12 owner health subcollections, `notificationSchedules/{uid}`, and `notificationJobs`, recording step checkpoints in `deletionJobs/{jobId}`.
       - Unlocks `lifecycleState/main` (`deletionState: "none"`) only after all wipe steps succeed; on partial failure returns `503 WIPE_INCOMPLETE` while keeping the generation bump and lock/checkpoint resumable.
     - `POST /api/account/delete`:
       - Enforces fresh reauthentication (`typeof user.auth_time === "number" && Number.isFinite(user.auth_time) && user.auth_time > 0 && nowSec - user.auth_time <= 300`), returning `403 REAUTH_REQUIRED` before any lock or deletion if missing/invalid/stale.
       - Acquires `lifecycleState/main` lock (`deletionState: "deleting_account"`), resumably deletes health collections, `notificationControls`, `deviceTokens` + `pushTokenOwners/{tokenHash}` (**only if** `ownerSnap.exists && ownerSnap.data()?.uid === uid`, protecting shared-device tokens owned by another user), `otpSessions/otpGen_${uid}`, `supportTickets`, `backupSnapshots`, `profile`, `healthProfile`, `migrationCheckpoint`, `deletionJobs`, `lifecycleState`, `users/{uid}`, and `auth.deleteUser(uid)` (treating `auth/user-not-found` as idempotent retry success).
       - **Operational Retention Scope Note:** Security/abuse rate-limit and quota operational counters (`supportRateLimits` and `aiUsage`) are bounded operational records retained under their own retention/rate-limit policy rather than user health/profile data.
     - `GET /api/account/deletion-status`:
       - Returns current `lifecycleState/main` and latest `deletionJobs` status for the authenticated user.
2. `backend/server.js`
   - Registers `registerWp02Routes(app)` alongside existing `WP-04`, `WP-06`, and `WP-07` route modules.

### 2.2 Frontend
1. `frontend/src/services/firebase/auth.ts`
   - Added `reauthenticateWithPassword(password)` (`reauthenticateWithCredential` + `user.getIdToken(true)`).
   - Updated `deleteAccount(password, options?: { onReset?: () => void })` (`WP02-R001`) to execute in strict order:
     1. `reauthenticateWithPassword(password)` (aborts on wrong password with zero deletions).
     2. Bounded `unsubscribeWebPush(user.uid)` (`<= 3s`).
     3. `POST /api/account/delete` with fresh ID token.
     4. `await signOut(getFirebaseAuth()).catch(() => {})` (before Firestore termination).
     5. `clearPendingDeviceMode()`.
     6. `await clearSharedDeviceLocalState(user.uid)`.
     7. `options?.onReset?.()` or `window.location.replace("/")` when running in a browser.
   - Resolved `WP05-OBS-007`: wrapped `register()` in `try/catch` to call `clearPendingDeviceMode()` if registration fails or throws.
2. `frontend/src/services/firebase/repositories.ts`
   - Replaced legacy client-side `deleteDoc` loops in `deleteAllHealthData(uid)` / `deleteUserDocuments` with `wipeHealthDataOnServer(uid)` calling `POST /api/account/wipe-health`.
   - Clears cached `hg.sync.lease.${uid}` only after successful wipe; preserves lease on `WIPE_INCOMPLETE` so stale-generation enforcement (`409 STALE_GENERATION`) remains testable and explicit.
   - Added `getDeletionStatus(idToken)`.
3. `frontend/src/routes/app/settings.tsx`
   - Updated `wipe()` (`WP02-R002`) to invoke `deleteAllHealthData(uid)` (server-locked), inspect `Promise.allSettled([deleteAllLocalDocuments(uid), cacheClear(uid), removeFolderHandle(uid)])`, clear `syncQueue`, invalidate queries, and show a `toast.warning(...)` if any local cleanup rejected instead of unconditional full-success messaging.
   - Fixed `GAP-001B` + `WP02-R001` in `removeAccount()` so `await deleteAccount(password, { onReset: () => { qc.clear(); ... } })` runs reauth-first and clears `qc.clear()` cleanly before page reset instead of bare SPA `navigate` after Firestore termination.

### 2.3 Security Rules & Tests
- `firestore.rules`: Unchanged (server-write-only `lifecycleState` and `deletionJobs` locks preserved).
- `frontend/tests/wp02-account-lifecycle.test.mjs` (new, `3` tests): wrong-password abort, strict `WP02-R001` deletion order + `WP05-OBS-007` `PENDING_KEY` cleanup, and `WIPE_INCOMPLETE` lease preservation.
- `frontend/tests/wp05-device-isolation.test.mjs` (`4` tests): Test #4 updated for `WP02-R001` order (`reauth -> unsubscribe -> server_delete -> signOut -> terminate -> clearIndexedDbPersistence -> onReset`).
- `scripts/tests/wp02-emulator.test.mjs` (`3` tests): stale `auth_time` rejection, resumable `wipe-health` + `STALE_GENERATION`, and full `POST /api/account/delete` including shared-device `pushTokenOwners` preservation for `demo-user-b`, `otpSessions/otpGen_${delUid}` deletion, and idempotent retry after `auth/user-not-found`.

---

## 3. Hard Boundaries Preserved

- Did not start `WP-08` or any `INC-1`–`INC-6` work.
- Did not weaken `firestore.rules`, install dependencies, deploy, commit/push, or access production data/credentials.
- Kept `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`).
