# Database and data migration design

## 1. Existing vs. target collection inventory

- **Existing Owner (`users/{uid}/...`):** Root doc, `profile/main`, `healthProfile/main`, `dailyCheckins/{YYYY-MM-DD}`, `medicalReports/{reportId}`, `medicalReports/{reportId}/results/{row-N}`, `healthRecords/{sourceKey}`, `riskAssessments/{id}`, `goals/{id}`, `notifications/{id}`, `agentSessions/{sid}`, `agentSessions/{sid}/messages/{mid}`, `specialistGuidance/{id}`, `supportRequests/{id}`, `deviceTokens/{token}`.
- **Target Owner Additions:**
  - `trackerDefinitions/{trackerId}` + immutable `versions/{version}` (`FCC-008`)
  - `goals/{goalId}/scheduleVersions/{version}` (immutable) + `goals/{goalId}/periodLogs/{YYYY-MM}` (bounded monthly buckets, `FCC-002`)
  - `operationReceipts/{operationId}` (durable idempotency receipts, `FCC-003`)
  - `lifecycleState/main` (server-controlled `dataGeneration` + `deletionState`, `FCC-004`, `FCC-005`)
  - `deletionJobs/{jobId}` (resumable deletion checkpoints, `FCC-005`)
  - `tombstones/{entityKey}` (`FCC-004`)
  - `backupSnapshots/{backupId}` (`Q-005`/`Q-006`)
- **Global Operational (Admin-only):** `aiUsage/{bucketId}`, `notificationSchedules/{uid}`, `notificationJobs/{hashedEventId}`, `notificationControls/{uid}`, `pushTokenOwners/{hash}`, `supportTickets/{autoId}`, `otpSessions/{emailHash}`.
- **Browser IndexedDB (`healthguardian-local` v3):** UID-namespaced `documents`, `reportDrafts`, `hg-sync-queue`, `folderHandles`, `demoSandbox`.

---

## 2. Target entity relationships

```mermaid
erDiagram
  USER ||--|| PROFILE : owns
  USER ||--|| HEALTH_PROFILE : owns
  USER ||--|| LIFECYCLE_STATE : tracks
  USER ||--o{ OPERATION_RECEIPT : deduplicates
  USER ||--o{ DELETION_JOB : checkpoints
  USER ||--o{ TRACKER_DEF : defines
  TRACKER_DEF ||--o{ TRACKER_VERSION : snapshots
  USER ||--o{ DAILY_CHECKIN : records
  USER ||--o{ HEALTH_RECORD : derives
  TRACKER_VERSION ||--o{ HEALTH_RECORD : types
  DAILY_CHECKIN ||--o{ HEALTH_RECORD : derives
  MEDICAL_REPORT ||--o{ MEDICAL_RESULT : contains
  MEDICAL_RESULT ||--o| HEALTH_RECORD : derives
  USER ||--o{ GOAL : sets
  GOAL ||--o{ SCHEDULE_VERSION : versions
  GOAL ||--o{ GOAL_PERIOD_LOG : buckets
  USER ||--o{ RISK_ASSESSMENT : saves
  USER ||--o{ AGENT_SESSION : owns
  AGENT_SESSION ||--o{ AGENT_MESSAGE : contains
  USER ||--o{ BACKUP_SNAPSHOT : tracks
  USER ||--o{ TOMBSTONE : guards
```

---

## 3. Complete field-level entity specifications (`P2-R004`, `FCC-002`–`FCC-008`)

### 3.1 Identity, lifecycle state, consent & deletion jobs
- **`users/{uid}`:** `uid` (string, req, immutable), `email` (string, req), `displayName` (string, req, 2..60), `role` (`"user"`, req, immutable by client), `accountStatus` (`"active"`, req, immutable by client), `schemaVersion` (number, default `2`), `adultConfirmed` (boolean, req `true`), `createdAt` (TS, req), `updatedAt` (TS, req), `lastActiveAt` (TS).
- **`users/{uid}/lifecycleState/main` (`FCC-004`, `FCC-005`, `DEC-034`):**
  - `dataGeneration` (number, req, default `1`, **server-incremented only** on health wipe `FR-052`, account delete `FR-053`, or bulk restore `FR-060`).
  - `minAcceptedTime` (TS, req, default `accountCreatedAt`, **server-advanced only** to `T_prune = serverNow - 90d` atomically before pruning `operationReceipts` or `tombstones` older than `T_prune`).
  - `deletionState` (`"none" | "wiping_health" | "deleting_account"`, req, default `"none"`, **server-controlled transitions only**).
  - `activeDeletionJobId` (string|null, default `null`).
  - `lastWipedAt` (TS|null, default `null`).
  - `updatedAt` (TS, req).
- **`users/{uid}/syncLeases/{leaseId}` (`DEC-034`):** Server-issued offline sync lease `{ leaseId, serverIssuedAt (TS), dataGeneration (number), expiresAt (TS) }` issued via `POST /api/sync/session-lease` so operation expiry never relies on untrusted client clocks.
- **`users/{uid}/deletionJobs/{jobId}` (`FCC-005`):** `jobId` (req), `jobType` (`"health_wipe" | "account_delete"`), `state` (`"running" | "completed" | "failed"`), `completedSteps[]` (`"schedules"|"subcollections"|"backups"|"local_docs"|"root_auth"`), `lastError` (string|null), `startedAt` (TS), `completedAt` (TS|null).
- **`profile/main`:** `firstName` (req, max 60), `lastName` (req, max 60), `dateOfBirth` (TS, opt), `gender` (opt), `heightCm` (number|null, 50..260), `preferredLanguage` (`"en"|"ta"|"hi"`, default `"en"`), `timezone` (valid IANA TZ, default `"Asia/Kolkata"`), `trustedDeviceDefault` (boolean, default `false`), `updatedAt` (TS).
- **`healthProfile/main`:** `knownConditions[]`, `allergies[]`, `familyHistory[]`, `currentMedications[]`, `bloodGroup` (opt), `baselineWeightKg` (20..400, opt), `baselineHeightCm` (50..260, opt), `healthPreferences` (map, preserved on partial save), `consents` (`{ aiCheckin, remoteOcr, assistantChat, voice, webSearch, docBackup }`, all boolean default `false`), `consentRevision` (number, default `0`), `consentUpdatedAt` (TS), `emergencyNotes` (max 500, opt), `updatedAt` (TS).

### 3.2 Custom trackers & immutable historical versions (`FCC-008`)
- **`trackerDefinitions/{trackerId}`:** `trackerId` (req), `label` (1..60, req), `description` (opt, max 200), `currentVersion` (number ≥1, req), `isStandard` (boolean, default `false`), `isSensitive` (boolean, default `false`), `visible` (boolean, default `true`), `archived` (boolean, default `false`), `createdAt`, `updatedAt`.
- **`trackerDefinitions/{trackerId}/versions/{version}` (Immutable — `allow update, delete: if false`):**
  - `version` (number ≥1, req), `valueKind` (`"number"|"duration"|"boolean"|"rating"|"categorical"|"text"`, req), `unit` (opt, max 20), `scaleMin`/`scaleMax` (opt numbers for `rating`), `categories[]` (opt strings for `categorical`), `allowMultiplePerDay` (boolean, default `false`), `createdAt` (TS, req).
  - **Value-Type Representation (`FCC-008`):** `number` (`numericValue: number`, `unit`), `duration` (`numericValue: number` in minutes, `unit: "min"|"hr"`), `boolean` (`booleanValue: boolean`), `rating` (`numericValue: number` within `[scaleMin, scaleMax]`), `categorical` (`valueText: string` ∈ `categories[]`), `text` (`valueText: string`, max 1000).

### 3.3 Daily check-ins, multi-reading records, receipts & tombstones (`FCC-003`, `FCC-004`, `FCC-008`)
- **`dailyCheckins/{YYYY-MM-DD}`:** `dateCivil` (`"YYYY-MM-DD"`, req, `<= today` in `recordedTimezone`), `date` (UTC `TS` of civil midnight in `recordedTimezone`, req), `recordedTimezone` (IANA TZ, req), `revision` (number ≥1, req), `dataGeneration` (number ≥1, req), `lastOperationId` (string, req), standard scalar fields (opt/nullable), `customValues` (map `{ [trackerId]: { valueKind, numericValue?, booleanValue?, valueText?, unit?, definitionVersion, updatedAt } }`), `fieldProvenance` (map `{ [field]: { source, verificationStatus, updatedAt } }`), `createdAt`, `updatedAt`.
- **`healthRecords/{id}`:**
  - *Identities:* `{YYYY-MM-DD}_{metric}` (summary), `{YYYY-MM-DD}_{metric}_{occurrenceId}` (multi-reading `FR-019`), `{reportId}_row-{N}` (verified report).
  - *Fields:* `metric` (req), `occurrenceId` (opt), `definitionVersion` (opt), `valueKind` (opt), `numericValue` (number|null), `booleanValue` (boolean|null), `valueText` (string|null), `unit` (opt), `sourceType` (`"daily_checkin"|"medical_report"|"verified_manual_entry"`), `sourceId` (req), `userVerified` (boolean, default `false`), `recordedAt` (TS, req), `recordedCivilDate` (`"YYYY-MM-DD"`, req), `recordedTimezone` (IANA TZ, req), `dataGeneration` (number ≥1, req), `createdAt`.
- **`operationReceipts/{operationId}` (`FCC-003`):** `operationId` (req), `entityType` (`"checkin"|"report_verify"|"goal"|"profile"`), `entityKey` (req), `committedRevision` (number, req), `dataGeneration` (number, req), `committedAt` (TS, req), `expiresAt` (TS, bounded cleanup).
- **`tombstones/{entityKey}` (`FCC-004`):** `entityKey` (req), `entityType` (`"checkin"|"report"|"goal"|"backup"`), `deletedAt` (TS, req), `deletedInGeneration` (number, req), `deletedByOpId` (req), `expiresAt` (TS, bounded cleanup).

### 3.4 Flexible routines, immutable schedule versions & bounded period logs (`FCC-002`)
- **`goals/{goalId}`:** `title` (3..80, req), `goalType` (req), `targetKind` (`"completion"|"count"|"duration"|"quantity"|"reading"`), `currentVersion` (number ≥1, req), `startDate` (`"YYYY-MM-DD"`, req), `endDate` (`"YYYY-MM-DD"`, opt — e.g. +89d for finite 90-day plan), `status` (`"active"|"paused"|"completed"|"archived"`), `progressValue` (number, default `0`), `lastEvaluatedAt` (TS), `createdAt`, `updatedAt`.
- **`goals/{goalId}/scheduleVersions/{version}` (Immutable — `allow update, delete: if false`):** `version` (number ≥1, req), `effectiveFrom` (`"YYYY-MM-DD"`, req), `frequency` (`"daily"|"weekdays"|"weekly"|"monthly"|"once"`), `weekdays[]` (0..6, opt), `targetValue` (number), `unit` (opt), `comparator` (`">="|"<="|"=="`), `createdAt`.
- **`goals/{goalId}/periodLogs/{YYYY-MM}` (Bounded monthly bucket):** `monthKey` (`"YYYY-MM"`, req), `entries` (map `{ [YYYY-MM-DD]: { state: "completed"|"skipped"|"paused"|"missed", scheduleVersion: number, recordedValue?: number } }`, max 31 keys/doc).

### 3.5 Notifications, assistant sessions & backup metadata
- **`notificationJobs/{hashedEventId}`:** `uid`, `inboxId`, `category`, `dueAt`, `expireAt`, `state` (`"queued"|"leased"|"accepted"|"retry_wait"|"expired"|"cancelled"|"failed"`), `attempts` (0..5), `leaseUntil`, `pushStatus`, `createdAt`.
- **`agentSessions/{sid}`:** `title` (max 80), `isTemporary` (boolean; if `true`, never persisted), `messageCount` (number), `lastActivityAt` (TS), `expiresAt` (TS, `OAD-001`), `createdAt`. Subcollection `messages/{mid}` (`role`, `content`, `toolName?`, `operationId?`, `createdAt`).
- **`backupSnapshots/{backupId}`:** `backupId`, `schemaVersion` (`"2.0.0"`), `destinationId`, `includesDocuments` (boolean), `recordCounts` (map), `payloadSha256` (hex), `sizeBytes` (number), `deletionStatus` (`"active"|"deleting"|"deleted"|"delete_failed"`), `createdAt`, `expiresAt` (opt).

---

## 4. Precise calendar rules (`P2-R004`, `FCC-002`)
1. **Daylight-Saving Transitions (DST):** Civil dates (`YYYY-MM-DD`) paired with IANA `recordedTimezone` avoid `86,400,000 ms` UTC drift.
2. **Timezone Changes:** Changing `profile.timezone` affects *future* day-key defaults and reminders only; existing `dailyCheckins`/`healthRecords` preserve original `recordedCivilDate` and `recordedTimezone`.
3. **Weekly Boundaries:** Fixed local calendar week (`Monday` 00:00–`Sunday` 23:59 in user's active timezone) or rolling 7-day consistency where explicitly configured.
4. **Month-End Recurrence:** Monthly targets for day `29`/`30`/`31` clamp to the last valid day of shorter months.
5. **Partial Periods & Finite 90-Day Plans:** `[startDate, endDate]` clips first/last period denominators to active scheduled days.
6. **Historical Corrections & Future Schedule Revisions:** Revising a future schedule appends `scheduleVersions/{v+1}` (`effectiveFrom`); historical recalculation matches each period's dates against the `scheduleVersion` effective on those dates (`FR-035`, `FR-036`).

---

## 5. Least-privilege rules & composite indexes (`FCC-005`, `FCC-008`)
- **`firestore.rules`:** Explicit `users/{uid}` subcollection rules (no `match /{document=**}` wildcard `GAP-005`).
  - Immutable subcollections (`trackerDefinitions/*/versions/*`, `goals/*/scheduleVersions/*`): `allow update, delete: if false;`.
  - Server-only protection on `lifecycleState/main` and `deletionJobs/*`: `allow write: if false;` for clients (Admin SDK only).
  - Ordinary client writes require `get(/databases/$(database)/documents/users/$(uid)/lifecycleState/main).data.deletionState == "none"`, `request.resource.data.dataGeneration == get(.../lifecycleState/main).data.dataGeneration`, and `request.resource.data.schemaVersion >= 2` (blocking older v1 clients from bypassing lifecycle controls).
  - Operational collections (`aiUsage`, `notificationSchedules`, `notificationJobs`, `notificationControls`, `pushTokenOwners`, `supportTickets`, `otpSessions`): `allow read, write: if false;` for clients.
- **Composite Indexes (`firestore.indexes.json`):** `healthRecords(userVerified ASC, recordedAt DESC)`, `healthRecords(metric ASC, recordedAt DESC)`, `dailyCheckins(date DESC)`, `agentSessions(lastActivityAt DESC)`, `backupSnapshots(createdAt DESC)`.

---

## 6. Migration, compatibility & safe rollback boundaries (`P2-R008`, `FCC-007`)

### 6.1 v1 / v2 compatibility matrix & mixed-version behavior
| Client / Data State | Behavior & Safeguards |
|---|---|
| **v2 Client reading v1 Data** | Read-time upcaster synthesizes `revision: 1`, `dataGeneration: 1`, `recordedTimezone`, `scheduleVersions[1]`, and `consents: { all: false }`. **Does not claim universal compatibility** for unmigrated custom fields. |
| **v1 Client vs. v2 Security Rules** | **Older v1 clients cannot bypass new security/lifecycle controls:** `firestore.rules` v2 rejects writes when `deletionState != "none"`, blocks `role`/`accountStatus` tampering, and Express blocks unauthenticated `/api/support/email` and unconsented AI calls (`X-Min-Client-Schema: 2` enforced for write APIs). |

### 6.2 Non-destructive migration, backfill & safe rollback boundaries
1. **Pre-Migration Backup:** Prompt user to create an encrypted v2 manual backup (`FR-060`) before bulk backfill.
2. **Idempotent Backfill & Checkpoints:** Missing `healthRecords` from legacy `dailyCheckins` synthesize lazily via `{YYYY-MM-DD}_{metric}`, tracking `users/{uid}.migrationCheckpoint` (`lastMigratedDate`, `status`). Never overwrites `medical_report` records.
3. **Failure Recovery:** Interrupted backfill resumes from `migrationCheckpoint.lastMigratedDate`.
4. **Minimum Safe Rollback Release & Boundaries (`FCC-007`):**
   - **Prohibited Rollback:** **Never roll back application code to baseline `0dc3e7b` or any release containing `GAP-001A`, `GAP-001B`, `GAP-003`, or `GAP-005`.**
   - **Minimum Safe Rollback Release:** The first P0-patched release (`v2.0.0-p0-patched` or later) that includes isolated `demoSandbox`, reauth-first account delete, authenticated `/api/support/email`, and least-privilege `firestore.rules`.
   - **Rollback Compatibility:** Additive v2 subcollections (`trackerDefinitions`, `scheduleVersions`, `periodLogs`, `operationReceipts`, `lifecycleState`, `backupSnapshots`) do not break v2.0-patched readers, though rolling back across a major schema change requires maintaining read-only tolerance for additive fields.
