# WP-05 — Implementation Report: Trusted vs. Shared Device Mode, UID-Scoped Local Stores & Logout Unsynced Guard

## 1. Scope & Baseline

- **Work Package:** `WP-05` (`INC-0` Step 5)
- **Requirements Covered:** `FR-006`, `FR-016`, `FR-024`, `FE-002`, `FE-010`, `FE-017`, `GAP-002`, `GAP-015`, `Q-007` Option B
- **Carry-Over Observations Addressed:** `WP07-OBS-001`, `WP07-OBS-002`, `WP07-OBS-003`, `WP06-OBS-002`
- **Status:** **Implemented & Verified (Pending Independent Review)**
- **Boundary:** No `WP-02`, `WP-08`, or `INC-1`–`INC-6` work started; `firestore.rules` unchanged; `CLINICAL_REVIEW_APPROVED = false` and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` preserved.

---

## 2. Implemented Changes

### 2.1 Trusted vs. Shared Device Mode (`deviceMode.ts`, `config.ts`, `auth.tsx`, `settings.tsx`, `models/index.ts`)
- Created `frontend/src/services/localStorage/deviceMode.ts` (`DeviceMode = "trusted" | "shared"`), defaulting safely to `"shared"` when unset/invalid; prevented `PENDING_KEY` bleed when `uid` is provided (`getDeviceMode(uid)` returns `"shared"` if `hg.device_mode.${uid}` is absent) and added `clearPendingDeviceMode()` on `/auth` mode switch and login failure (`WP05-R004`).
- Updated `frontend/src/services/firebase/config.ts` (`WP05-R001`): `getDb()` initializes Firestore with `memoryLocalCache()` in `"shared"` mode and `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` only in `"trusted"` mode.
- Added Device Mode selection UI on `/auth` (`frontend/src/routes/auth.tsx`) and `/app/settings` (`frontend/src/routes/app/settings.tsx`, awaiting `saveProfile(uid, { trustedDeviceDefault })` inside `try/catch` and updating `setPersistence` while signed in — `WP05-R002`).
- Configured Firebase Auth persistence in `frontend/src/services/firebase/auth.ts` (`browserLocalPersistence` for `"trusted"`, `browserSessionPersistence` for `"shared"`).

### 2.2 Strict UID Namespacing Across Local Stores (`GAP-002`)
- **Folder Access (`folderAccess.ts`, `ConnectedFolderPanel.tsx`, `UnifiedCheckinComposer.tsx`):** Scoped `saveFolderHandle(uid, handle)`, `getStoredFolderHandle(uid)`, `removeFolderHandle(uid)`, `scanFolderFiles(uid, handle)`, and `acknowledgeFolderFiles(uid, files)` strictly by `uid` (`folder_handle:${uid}` and `${uid}:${rawName}`), purging both legacy unscoped `health_folder_handle` and legacy unscoped `folder_file_meta` keys without a `:` delimiter (`WP05-R003`).
- **Local Documents (`documents.ts`, `reports.tsx`):** Enforced owner `uid` verification in `deleteLocalDocument(uid, id)` across both `memoryDocuments` and IndexedDB (`FORBIDDEN_LOCAL_DOC_ACCESS` on cross-UID attempts), avoided latching `idbUnavailable` on transient write failures, and surfaced `getLocalStorageError()` in `frontend/src/routes/app/reports.tsx` via a warning banner + toast (`WP05-R003`).
- **Web Push & Guide (`webPush.ts`, `NewUserGuidePrompt.tsx`):** Scoped `hg_push_token:${uid}` and `hasCompletedGuide:${uid}` by `uid` (purging legacy unscoped keys) and bounded `unsubscribeWebPush(uid)` with `AbortSignal.timeout(3000)` (`<= 3s`) + `finally` cleanup.

### 2.3 Non-Blocking Logout & Unsynced-Record Guard (`auth.ts`, `AppShell.tsx`)
- Exported `getUnsyncedOperationsForLogout(uid)` and `clearSharedDeviceLocalState(uid)` in `frontend/src/services/firebase/auth.ts`.
- Updated `AppShell.tsx` sign-out flow (`WP05-R004`) to check `getUnsyncedOperationsForLogout(user.uid)`: displays an explicit confirmation dialog with **Export Pending JSON**, **Stay Signed In**, **Keep Queued & Sign Out** (in `"trusted"` mode), and **Discard Unsynced & Sign Out**; moved `qc.clear()` after `await logout(...)` succeeds.
- Bounded push unregister during both `logout()` and `deleteAccount()` (`<= 3s` timeout) so offline/failed network calls never block sign-out/deletion; `"shared"` mode runs `signOut` -> `terminate` -> `clearIndexedDbPersistence` -> `onSharedReset` / `window.location.replace("/auth")` (`WP05-R001`).

### 2.4 Carry-Over Fixes (`WP07-OBS-001`, `WP07-OBS-002`, `WP07-OBS-003`, `WP06-OBS-002`)
- **`WP07-OBS-001` (`pending.ts`):** `drainSyncQueueForUser` loops to re-check for newly `queued` operations before releasing `activeDrains`.
- **`WP07-OBS-002` (`repositories.ts`):** `getOrAcquireSyncLease` throws typed `OFFLINE_NO_LEASE` when offline without a cached lease.
- **`WP06-OBS-002` (`repositories.ts`):** `ensureUserRoot` throws explicit `ACCOUNT_BOOTSTRAP_FAILED` when `/api/account/bootstrap` fails for an authenticated user instead of falling through silently.
- **`WP07-OBS-003` (`wp07-sync-queue.test.mjs`):** Removed unused local `queue` boilerplate from Test #4.

---

## 3. Unverified Areas

- Real multi-tab browser IndexedDB `clearIndexedDbPersistence` contention and physical mobile FCM token unregister remain unverified in this headless CLI run (covered via unit/mocked IDB and hung-push timeout tests in `wp05-device-isolation.test.mjs`).
