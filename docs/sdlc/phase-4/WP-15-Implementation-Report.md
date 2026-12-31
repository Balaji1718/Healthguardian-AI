# WP-15 Implementation Report — Pluggable `BackupDestinationAdapter` (`OAD-002`) & Bounded App-Managed Cleanup (`OAD-001`)

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-15` (`INC-4` Step 2)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-061`, `FR-062`, `FR-063`, `NFR-017`, `NFR-019`, `GAP-026`, `GAP-027`, `OAD-001`, `OAD-002`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened (`users/{uid}/backupSnapshots/{backupId}` preserves `deletionStatus == 'active'` on create, immutable `deletionStatus` on client update, and `allow delete: if false`).
  - `WP-16` (`INC-5` i18n/WCAG) and later packages were **not** started.
  - Zero new production dependencies installed.
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 Pluggable `BackupDestinationAdapter` (`frontend/src/features/backup/destinationAdapter.ts` — `OAD-002`)
- Defined the typed `BackupDestinationAdapter` contract (`destinationId`, `label`, `kind`, `supportsAppManagedDelete`, `isConfigured()`, `writeBackup`, `deleteBackup?`) and registry helpers (`getBackupDestinationAdapters`, `getBackupDestinationAdapter`).
- Implemented three built-in adapters:
  - **`ManualDownloadAdapter` (`destinationId: "manual_download"`):** `supportsAppManagedDelete: false`; triggers browser download and explicitly discloses that manually downloaded files are outside HealthGuardian app-managed deletion.
  - **`ConnectedFolderAdapter` (`destinationId: "connected_folder"`):** `supportsAppManagedDelete: true` when File System Access API + user-granted UID-scoped directory handle are available; blocks unencrypted backups (`UNENCRYPTED_FOLDER_BACKUP_BLOCKED`), writes UID-prefixed `.hgbackup.json` files (`hg-<uid>-*.hgbackup.json`), and restricts `deleteBackup` strictly to app-managed `.hgbackup.json` files owned by that UID.
  - **`ExternalCloudStubAdapter` (`destinationId: "external_cloud_unconfigured"`):** `isConfigured: () => false`; fails closed with `DESTINATION_NOT_CONFIGURED` (`0` network calls) until `OAD-002` OAuth credentials and explicit user consent are configured.

### 2.2 Server-Managed Bounded Backup Cleanup & Retention (`backend/wp15-routes.js`, `backend/server.js` — `OAD-001`)
- Mounted `registerWp15Routes(app)` in `backend/server.js`, guarded by Firebase Bearer ID token (`verifyIdToken`) and fail-closed `lifecycleState/main` checks (`409 LIFECYCLE_UNINITIALIZED`, `409 DELETION_IN_PROGRESS`).
- **`POST /api/backup/snapshots/:backupId/delete`:** Validates `backupId` with `isSafeDocId`, atomically transitions `deletionStatus: "deleted"` (with `deletedAt` server timestamp) via Admin SDK transaction (`404 SNAPSHOT_NOT_FOUND` if missing), and returns destination-specific `scopeDisclosure`.
- **`POST /api/backup/cleanup`:** Enforces bounded retention policy (`keepLatest` integer `1..50`, `pruneExpired` boolean; `400 INVALID_CLEANUP_POLICY` otherwise), queries up to `200` owner `backupSnapshots` ordered by `createdAt desc`, marks expired active snapshots and active snapshots beyond the newest `keepLatest` as `deletionStatus: "deleted"` in a batch, and returns `{ prunedCount, retainedCount, prunedIds, scopeDisclosure }`.

### 2.3 Destination Selector, Retention Metadata & Cleanup UI (`repositories.ts`, `BackupRestorePanel.tsx`)
- Extended `recordBackupSnapshot` in `frontend/src/services/firebase/repositories.ts` with default 90-day `expiresAt` (`Timestamp.fromDate(...)`) matching `firestore.rules`, and added `deleteBackupSnapshotOnServer` and `runBackupCleanupOnServer` (returning `hasMore` and `prunedSnapshots`).
- Updated `frontend/src/features/backup/BackupRestorePanel.tsx` to render destination cards from `getBackupDestinationAdapters()` (showing `Not configured (OAD-002)` for external cloud), route encrypted backups through the selected adapter, and provide per-snapshot **Mark Deleted** and **Prune Old Snapshots** controls with honest cleanup scope disclosure.

### 2.4 Independent Review Corrections (`WP15-R001`–`WP15-R003`)
- **`WP15-R001` (Collision-Free UID Filenames, Deterministic `backupId` Naming & Live Connected-Folder Delete Wiring):**
  - `frontend/src/features/backup/destinationAdapter.ts`: Replaced 12-char `uidPrefix(uid)` truncation with 40-char sanitized UID (`uid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40)`), and exported `buildManagedBackupFilenameForSnapshot(uid, backupId)`.
  - `frontend/src/features/backup/BackupRestorePanel.tsx`: Passed `backupId` for `connected_folder` backups (`hg-${safeUid}-${backupId}.hgbackup.json`), and wired `ConnectedFolderAdapter.deleteBackup(buildManagedBackupFilenameForSnapshot(uid, backupId), uid)` into both `handleMarkSnapshotDeleted` and `handleRunCleanup` with honest per-entry warning reporting.
- **`WP15-R002` (Strict Fail-Closed `deletionState`, Admin SDK `503` Guard, `hasMore` & `prunedSnapshots`):**
  - `backend/wp15-routes.js`: Added optional `deps = {}` injection + `503 SERVICE_UNAVAILABLE` guard when Admin SDK / `db` is unavailable, enforced strict `lcSnap.data()?.deletionState !== "none"` (`409 DELETION_IN_PROGRESS`), and queried `.limit(MAX_CLEANUP_QUERY_LIMIT + 1)` in `POST /api/backup/cleanup` to return `hasMore` and `prunedSnapshots`.
- **`WP15-R003` (`ensureWritePermission` Fail-Closed, Stream Abort & Destination-Aware Button Copy):**
  - `frontend/src/features/backup/destinationAdapter.ts`: Throws `PERMISSION_DENIED` when `queryPermission` is not `"granted"` and `requestPermission` is absent, and calls `writable.abort?.().catch(() => {})` on write/close failure.
  - `frontend/src/features/backup/BackupRestorePanel.tsx`: Updated encrypted-backup button copy to `"Save Encrypted Backup to Connected Folder"` when `selectedDestination === "connected_folder"`.

---

## 3. Unverified Areas
- Live browser File System Access API (`showDirectoryPicker`) folder write/delete permissions and future `OAD-002` external cloud OAuth provider integrations are not exercised in Node unit/emulator tests and remain scheduled for Phase 5 E2E / external provider qualification.
