# User workflow specifications

All ordinary health tracking, routine monitoring, and report verification workflows operate **100% without external AI services** (`NFR-007`).

## 1. Creating and recording custom trackers (`FR-008`, `FR-009`, `Q-002`)
- **Flow:** Settings/Trackers → New Tracker (`label`, `valueKind` from 6 types, `unit`, `scale`, `allowMultiplePerDay`, `isSensitive`) → Saved to `trackerDefinitions/{id}` + immutable `versions/1` → Appears in `CaptureReview` → Direct manual entry → `submitCheckin` writes `customValues` + `healthRecords` (`date_metric` or `date_metric_occId`).
- **Rule:** Archiving hides tracker from daily entry while preserving 100% of historical records; custom trackers never trigger automatic clinical interpretations.

## 2. Managing a 90-day wellness program (`FR-034`, `FR-035`, `Q-004`, `FCC-002`)
- **Flow:** Goals → Create Routine (`startDate`, `endDate = startDate + 89d`, `frequency: daily | weekdays | weekly | monthly`, `targetKind`, `targetValue`, `unit`) → Writes `goals/{goalId}` + immutable `scheduleVersions/1` → Daily/period outcomes written to bounded `periodLogs/{YYYY-MM}` (`completed | skipped | paused | missed`) → Future target revision appends `scheduleVersions/2` without mutating `scheduleVersions/1`.

## 3. Recording multiple readings on the same day (`FR-019`, `Q-002`)
- **Flow:** Check-in → Select multi-reading metric (e.g., Blood Glucose) → Enter Reading #1 (08:00 fasting) → Confirm → `healthRecords/{date}_glucose_{occ1}` → Later enter Reading #2 (20:00 non-fasting) → `healthRecords/{date}_glucose_{occ2}` → Both coexist deterministically without overwriting each other.

## 4. Backdating and correcting measurements (`FR-010`, `FR-011`, `Q-003`)
- **Flow:** Check-in / History → Select past `YYYY-MM-DD` (future dates blocked for observations) → Edit weight or explicitly click **Clear** (`null`) → `submitCheckin` checks `operationReceipts`, `dataGeneration`, `tombstones`, and `baseRevision` → On `conflict`, show field-level diff (`Keep Local` / `Keep Remote` / `Merge`) → On commit, untouched fields and `report`-verified records keep their provenance; Goal Engine recalculates affected periods (`FR-036`).

## 5. Monitoring routine progress (`FR-020`, `FR-021`, `FR-036`, `FCC-002`)
```mermaid
flowchart LR
  Checkin["Confirmed Check-in / Correction"] --> Engine["evaluateGoalPeriod()"]
  Engine --> Period["Match Period Window & Active scheduleVersions/{v}"]
  Period --> Calc["Compute Numerator / Denominator via periodLogs/{YYYY-MM}"]
  Calc --> Status["Update Progress & Reopen/Complete Status"]
  Status --> UI["Dashboard & History Accessible Table + Chart"]
```

## 6. Recovering unsynchronized records (`FR-006`, `FR-018`, `Q-007`)
- **Flow:** Trusted device goes offline → User saves check-in → Written to UID-scoped IDB `hg-sync-queue` (`status: queued`, `operationId`, `baseGeneration`) → Browser closes/reopens → `CheckinSync` restores pending banner → If user clicks **Logout** while pending items exist, modal blocks silent discard and offers **Sync Now**, **Export Pending JSON**, or **Explicitly Discard** → On reconnect, `submitCheckin` reconciles via `operationReceipts/{operationId}` + `dataGeneration` check with zero duplicates.

## 7. Uploading and verifying medical reports (`FR-023`–`FR-028`, `Q-008`)
- **Flow:** Reports → Select PDF/JPG/PNG/WebP (≤15 MiB, ≤20p provisional) → Save blob to UID-scoped IDB + draft to `reportDrafts` → Run local PDF.js / canvas-to-Tesseract OCR (or consented remote understanding if `consents.remoteOcr === true`) → Reload mid-review recovers draft from `reportDrafts` → User edits/accepts/rejects rows → Atomic `confirmReportResults` writes `results` + `healthRecords` (`userVerified: true`) and invalidates all 5 query keys.

## 8. Creating and restoring backups (`FR-059`–`FR-063`, `Q-005`/`Q-006` Option C)
```mermaid
flowchart TD
  Start["Settings -> Backup & Restore"] --> Choice{"Action"}
  Choice -->|"Manual Backup"| Pass["Passphrase / Recovery Key"] --> Pack["v2 JSON + SHA-256 + AES-256-GCM"] --> Save["BackupDestinationAdapter"]
  Choice -->|"Restore / Import"| Upload["Select Archive + Passphrase"] --> Preview["Dry-Run Diff Preview (New / Conflict Counts)"]
  Preview -->|"Cancel"| NoOp["0 Writes"]
  Preview -->|"Confirm (Skip / Overwrite / Merge)"| Apply["Idempotent Batch Write + dataGeneration++ + Goal Recompute"]
```

## 9. Switching devices and accounts (`FR-006`, `FR-024`, `FR-063`, `Q-007`)
- **Account Switch (Same Browser):** User signs out → Unsynced check (`FR-006`) → Clears React Query, `folderHandles`, `demoSandbox`, and (if Shared Mode) Firestore IDB cache → User B signs in with zero visibility into User A's records, folders, or push tokens.
- **New Device:** User A signs in → Structured records sync from Firestore; local-only reports show `"On original device"` unless `docBackup` consent (`FR-062`) was enabled on a cross-device adapter and restored (`FR-063`).

## 10. Safe deletion lifecycles (`P2-R007`, `FCC-004`, `FCC-005`)

**Global Invariant:** No successful-deletion UI message may be displayed until all target deletion operations are verified complete. Ordinary user writes are blocked when `lifecycleState.deletionState != "none"`, while authorized deletion endpoints (`GET /api/account/deletion-status`, `POST /api/account/wipe-health`, `POST /api/account/delete-server-data`, `POST /api/notifications/clear-schedules`) remain permitted.

### 10.1 Sample / demo data deletion (`FE-046`, `FR-054`, `GAP-001A`)
- **Flow:** User clicks "Clear Sample Data" → Deletes **only** `demoSandbox:{uid}` in IDB/memory → Never invokes `deleteAllHealthData(uid)` → Resets demo banner flag → Verifies `demoSandbox` empty before showing success.

### 10.2 Personal health-data wipe (`FE-040`, `FR-052`)
- **Flow:** Explicit confirmation → Calls `POST /api/account/wipe-health` → Server sets `lifecycleState.deletionState = "wiping_health"`, increments `lifecycleState.dataGeneration` (permanently invalidating older offline ops `FCC-004`), creates `deletionJobs/{jobId}` → Cancels server notification schedules/jobs → Resumable batch delete of health subcollections + `tombstones` + optional backups → Client clears UID-verified local documents (`healthguardian-local`) → Server clears `deletionState = "none"` and marks job `completed` → UI verifies `deletion-status == completed` before showing "Health Data Wiped".

### 10.3 Complete account deletion (`FE-041`, `FR-053`, `GAP-001B`)
- **Flow:** Enter password → **`reauthenticateWithCredential` (`auth_time <= 5m`) MUST succeed first** → Calls `POST /api/account/delete-server-data` → Server sets `deletionState = "deleting_account"` (non-cancellable), increments `dataGeneration`, creates `deletionJobs/{jobId}`, deletes operational & owner subcollections (`profile`, `healthProfile`, `deviceTokens`, `pushTokenOwners`, `notificationControls`, `notificationSchedules`, `notificationJobs`, `backupSnapshots` + authorized payloads, root `users/{uid}`) → Client clears UID-verified local IDB stores → Calls Firebase Auth `deleteUser()` → Navigates to `/`.

### 10.4 Individual backup deletion (`FR-063`, `FCC-006`)
- **Flow:** Settings → Backups → Delete snapshot → If `adapter.capabilities.verifiedDelete === true`, deletes payload and verifies absence before deleting `backupSnapshots/{backupId}`; if `false` (e.g., `local_download`), removes index only with explicit disclosure that independent local files must be deleted manually.

### 10.5 Medical document deletion (`FE-020`, `FR-028`)
- **Flow:** Reports → Delete report → Writes tombstone `tombstones/report_{reportId}` (`deletedInGeneration`) → Atomic/resumable batch deletes `results` + derived `healthRecords` (`sourceId == reportId`) + `medicalReports/{reportId}` → Calls `deleteLocalDocument(uid, localFileId)` (strict UID check) → Invalidates all 5 Query keys (`reports`, `healthRecords`, `verifiedMedicalResults`, `analysis`, `assessments`).

### 10.6 Explicit deletion boundary limitations
- **Inaccessible Other Devices:** Deleting data or an account on Device A cannot erase raw PDFs/images or browser caches stored locally on an offline or inaccessible Device B; the UI explicitly discloses this per-device limitation.
- **Independent Exports:** Previously downloaded plaintext JSON exports or independent backup files outside the app's storage boundary remain under the user's own OS/filesystem control.
