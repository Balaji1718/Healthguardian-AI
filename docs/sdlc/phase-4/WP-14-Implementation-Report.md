# WP-14 Implementation Report — Versioned Export, AES-256-GCM Manual Backup & Dry-Run Restore Preview

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-14` (`INC-4` Step 1)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-051`, `FR-059`, `FR-060`, `FR-063`, `NFR-019`, `GAP-027`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened (`backupSnapshots/{backupId}` `deletionStatus == 'active'` on create, immutable `deletionStatus` on update, `allow delete: if false`).
  - `WP-15` (`BackupDestinationAdapter` `OAD-002` cloud destination sync & bounded app-managed cleanup `OAD-001`) and later packages were **not** started.
  - Zero new production dependencies installed (uses built-in Web Crypto API `crypto.subtle` + Node `node:crypto`).
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 Archive Format, Checksum & `AES-256-GCM` Crypto (`frontend/src/features/backup/backupArchive.ts`)
- Defined canonical v2 archive schema (`archiveFormatVersion: "2.0"`, `schemaVersion: 2`, `exportedAt`, `sourceUidHint`, `includesDocuments`, `recordCounts`, `payloadSha256`, `collections`) with deterministic `canonicalJson` key-sorting and `SHA-256` checksum verification (`computePayloadSha256`, `validateBackupArchive`).
- Implemented client-side Web Crypto API (`crypto.subtle`) `PBKDF2` (`SHA-256`, `210,000` iterations, random 16-byte salt) + `AES-256-GCM` (random 12-byte IV) in `encryptBackupArchive` / `decryptBackupArchive`.
- Enforces `MIN_BACKUP_PASSPHRASE_LENGTH = 10`, and fails closed with typed `BackupArchiveError` codes (`WEAK_PASSPHRASE`, `WRONG_PASSPHRASE_OR_CORRUPT`, `CHECKSUM_MISMATCH`, `UNSUPPORTED_ARCHIVE_VERSION`, `INVALID_ARCHIVE_SCHEMA`).

### 2.2 Authenticated Server Export, Dry-Run Preview & Confirmed Restore (`backend/wp14-routes.js`, `backend/server.js`)
- Mounted `registerWp14Routes(app)` in `backend/server.js`, guarded by Firebase Bearer ID token (`verifyIdToken`) and fail-closed `lifecycleState/main` checks (`409 LIFECYCLE_UNINITIALIZED`, `409 DELETION_IN_PROGRESS`).
- **`GET /api/backup/export`:** Exports owner collections (`profile`, `healthProfile`, `trackerDefinitions` + `versions`, bounded `dailyCheckins` up to 2,000, `healthRecords` up to 5,000, `medicalReports` + `results` up to 500, `goals` + `scheduleVersions` + `periodLogs` up to 500, `notifications` up to 500, `supportRequests` up to 200) with canonical `payloadSha256` and exact `recordCounts`.
- **`POST /api/backup/restore/preview`:** Strictly read-only dry-run diff (`0` Firestore writes) verifying `archiveFormatVersion`, schema, and `payloadSha256`, and returning `{ mode, payloadSha256, willCreate, willUpdate, willSkip, conflicts, totalIncoming, warnings }`.
- **`POST /api/backup/restore/apply`:** Requires explicit `confirmRestore: true`, ignores `sourceUidHint` and server-only collections (`lifecycleState`, `deletionJobs`, `syncLeases`, `otpSessions`), and restores into `req.user.uid` under `schemaVersion: 2` and current `dataGeneration` in bounded batches.

### 2.3 `backupSnapshots/{backupId}` Metadata & Settings UI
- `frontend/src/services/firebase/paths.ts` & `frontend/src/services/firebase/repositories.ts`: Added `backupSnapshotsCol`, `recordBackupSnapshot` (`deletionStatus: "active"`, `schemaVersion: 2`, `dataGeneration`), `listBackupSnapshots`, `fetchBackupExport` (returning `{ archive, truncatedCollections }`), `previewBackupRestore`, and `applyBackupRestore`.
- `frontend/src/features/backup/BackupRestorePanel.tsx` & `frontend/src/routes/app/settings.tsx`: Replaced the capped `exportData` flow with `<BackupRestorePanel uid={uid} />` supporting plaintext v2 JSON export, `AES-256-GCM` encrypted backup with passphrase non-recovery disclosure, dry-run restore preview, confirmed restore with full React Query cache invalidation, and recent backup metadata display.

### 2.4 Independent Review Corrections (`WP14-R001`–`WP14-R003`)
- **`WP14-R001` (Strict Restore Doc-ID Validation, Ops Cap & Route-Scoped Body Limit):**
  - `backend/wp14-routes.js`: Added `isSafeDocId(id)` (`^[A-Za-z0-9._-]{1,128}$`, `!== "." && !== ".."`) validating all document IDs and nested subcollection IDs in `buildRestoreOperations` (returning `400 INVALID_ARCHIVE_SCHEMA` on missing/unsafe IDs), enforced `MAX_RESTORE_OPS = 12_000` (`400 ARCHIVE_TOO_LARGE`), rejected array values for `cols.profile` / `cols.healthProfile`, stripped prototype-pollution keys (`__proto__`, `constructor`, `prototype`) in `deserializeFirestoreValue`, and mounted route-scoped `express.json({ limit: "10mb" })` on `/api/backup/restore`.
  - `backend/server.js`: Mounted `app.use('/api/backup/restore', express.json({ limit: '10mb' }))` before `app.use(express.json())`.
- **`WP14-R002` (Bounded PBKDF2 Iterations, Salt/IV/Envelope Checks & Honest Warnings):**
  - `frontend/src/features/backup/backupArchive.ts`: Enforced integer `kdf.iterations` in `[100_000, 1_000_000]`, required 64-hex `env.payloadSha256`, and verified decoded `salt.length >= 16` and `iv.length === 12` before `deriveAesKey` / `subtle.decrypt`.
  - `frontend/src/features/backup/BackupRestorePanel.tsx`: Surfaced `toast.warning("Backup downloaded, but snapshot metadata could not be saved.")` when `recordBackupSnapshot` fails, wrapped `JSON.parse(text)` in `try/catch` (`"Selected file is not valid JSON."`), checked `<= 10 MB` file size, and warned on non-empty `truncatedCollections`.
- **`WP14-R003` (Export Truncation Detection & Extended Tests):**
  - `backend/wp14-routes.js`: Queried `limit + 1` on bounded collections in `GET /api/backup/export`, sliced to `limit`, and returned `truncatedCollections: string[]` alongside `archive`.
  - `frontend/tests/wp14-backup-restore.test.mjs` & `scripts/tests/wp14-emulator.test.mjs`: Added regression tests for `kdf.iterations > 1_000_000`, missing `env.payloadSha256`, wrong `iv` length, `PATCH` `deletionStatus` denial (`403`), unsafe/traversal doc IDs (`400 INVALID_ARCHIVE_SCHEMA`), `overwrite_matching`, and ignoring injected `lifecycleState`.

---

## 3. Unverified Areas
- Large-attachment multi-MB browser download/memory profiling is not exercised in Node unit/emulator tests and remains scheduled for Phase 5 E2E verification.
