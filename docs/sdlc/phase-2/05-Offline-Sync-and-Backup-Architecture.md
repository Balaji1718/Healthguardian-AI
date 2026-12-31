# Offline synchronization and backup/recovery architecture

## 1. Authoritative offline synchronization (`P2-R003`, `FCC-003`, `FCC-004`)

### 1.1 Relationship between `hg-sync-queue` and Firestore SDK persistence
- **Authoritative Pending-Operation Journal (`hg-sync-queue`):** A UID-namespaced IndexedDB object store (`healthguardian-local` v3) is the **single authoritative source** for pending user mutations, UI status badges (`queued`, `syncing`, `confirmed`, `conflict`, `auth_expired`, `failed`), and crash/browser-close recovery on **Trusted Devices**.
- **Firestore SDK `persistentLocalCache`:** Retained on Trusted Devices as the **read cache** and low-level transport (`persistentMultipleTabManager()`). On **Shared Devices**, `persistentLocalCache` and `hg-sync-queue` are disabled (memory-only, cleared on sign-out) to prevent cross-account residue (`GAP-002`).

### 1.2 Pending operation & durable receipt schemas (`FCC-003`, `FCC-004`)
```typescript
interface PendingSyncOperation {
  operationId: string;       // Stable UUIDv7 per user intent
  uid: string;               // Owner UID
  entityType: "checkin" | "report_verify" | "goal" | "profile";
  entityKey: string;         // e.g. "2026-12-21" or reportId
  syncLeaseId: string;       // Server-issued lease ID (POST /api/sync/session-lease)
  serverIssuedAt: string;    // Server timestamp from syncLease (never untrusted client clock)
  baseGeneration: number;    // Server lifecycleState.dataGeneration observed before edit
  baseRevision: number;      // Server entity revision observed before edit (0 if new)
  baseFieldValues: Record<string, unknown>; // Snapshot of touched fields for field-level diff
  patch: Record<string, unknown>;           // Explicit null = clear, absent = untouched
  status: "queued" | "syncing" | "confirmed" | "conflict" | "expired_review" | "auth_expired" | "failed";
  retryCount: number;
  lastErrorCode?: string;
  createdAt: string;         // ISO-8601
  updatedAt: string;
}

interface OperationReceipt {   // Stored at users/{uid}/operationReceipts/{operationId}
  operationId: string;
  entityType: string;
  entityKey: string;
  committedRevision: number;
  dataGeneration: number;
  committedAt: Timestamp;
  expiresAt: Timestamp;      // Bounded cleanup (OAD-001: 90d, gated by minAcceptedTime)
}
```

### 1.3 Atomic transaction, durable deduplication & safe-pruning safeguards (`FCC-003`, `FCC-004`, `DEC-034`)
Every sync executes inside a Firestore `runTransaction` (enforced by `firestore.rules` + server checks requiring `schemaVersion >= 2` so older v1 clients cannot bypass lifecycle controls):
1. **Write-Lock & Exact Generation Match:** Read `users/{uid}/lifecycleState/main`:
   - If `deletionState != "none"`, abort (`409 DELETION_IN_PROGRESS`).
   - **Exact Generation Match:** Require `op.baseGeneration === server.dataGeneration` (rejects both older generations after wipe/delete/restore *and* any mismatched future generation) → transition to `expired_review` (`STALE_GENERATION`).
2. **Server-Enforced Expiry & Safe-Pruning Watermark:**
   - Verify `op.syncLeaseId` against `users/{uid}/syncLeases/{leaseId}` and check `lease.serverIssuedAt >= server.minAcceptedTime` (where `minAcceptedTime` is set to `T_prune = serverNow - 90d` atomically before any receipt/tombstone pruning).
   - **Guarantee:** Because `operationReceipts` and `tombstones` are pruned **only** for entries older than `minAcceptedTime` (`90d`), any operation whose receipt or tombstone could have been pruned is **guaranteed** to have `serverIssuedAt < minAcceptedTime` and is rejected as `expired_review` (`EXPIRED_OFFLINE_OP`) — **never** auto-applied to current data!
3. **Durable Receipt Lookup:** Read `users/{uid}/operationReceipts/{op.operationId}` *first*. Even if subsequent intervening writes modified `entityKey`, the receipt proves `op.operationId` already committed — returning **idempotent `confirmed`** with zero duplicate writes.
4. **Individual Deletion Tombstone Guard:** Read `users/{uid}/tombstones/{op.entityKey}` (and `tombstones/report_{reportId}` for reports). If present with `deletedInGeneration === op.baseGeneration` and `deletedAt > lease.serverIssuedAt`, **reject** as `expired_review` (`STALE_AFTER_DELETE`) so individually deleted records/reports are never recreated.
5. **Revision & Field-Level Conflict Check:** Compare `entityDoc.revision` against `op.baseRevision`; non-overlapping fields auto-merge cleanly, overlapping fields enter `conflict` (`Keep Local` / `Keep Remote` / `Manual Merge`).
6. **Expired Draft Recovery UX:** Operations in `expired_review` are never auto-applied and never silently deleted; the user sees **Review Diff**, **Export Pending JSON**, **Re-apply as New Current Edit** (when not wiped), or **Discard**.
7. **Safe Pruning Condition (`OAD-001`):** Bounded cleanup (`<=200 deletes/run`) advances `lifecycleState.minAcceptedTime = serverNow - 90d` atomically *before* deleting `operationReceipts` and `tombstones` older than `minAcceptedTime`.

### 1.4 Multi-tab, crash, auth expiry, queue limits & pruning
- **Multi-Tab Coordination:** `navigator.locks.request("hg-sync-" + uid)` elects one tab leader; `BroadcastChannel("hg-sync-" + uid)` syncs status across tabs.
- **Crash Recovery:** On boot, any `syncing` op queries `operationReceipts/{operationId}` first; if found, marks `confirmed`; otherwise resets to `queued`.
- **Auth Expiry:** Token/auth failure pauses ops in `auth_expired` (never discarded) until re-login.
- **Queue Limits & Eviction:** Soft cap `100` ops / `10 MiB` per UID; requests `navigator.storage.persisted()`; warns and offers JSON export if evicted/full.

### 1.5 Offline synchronization & safeguard sequence diagrams (`P2-R003`, `DEC-034`)

#### 1. Previously committed operation replay after receipt expiry (`minAcceptedTime` guard)
```mermaid
sequenceDiagram
  participant Client as Device (>90d Offline)
  participant FS as Firestore (Tx + Rules)
  Client->>FS: Replay op (syncLease.serverIssuedAt < minAcceptedTime)
  FS-->>Client: Reject EXPIRED_OFFLINE_OP (receipt pruned safely)
  Client->>Client: Move to expired_review (Review / Export / Discard; 0 duplicate writes)
```

#### 2. Individual record/report deletion followed by stale replay after tombstone expiry
```mermaid
sequenceDiagram
  participant TabA as Device A (Online)
  participant FS as Firestore
  participant TabB as Device B (>90d Offline)
  TabA->>FS: Delete record/report -> write tombstone (90d)
  Note over FS: Cleanup advances minAcceptedTime=T_prune, then prunes tombstone >90d
  TabB->>FS: Reconnect & replay stale op (serverIssuedAt < minAcceptedTime)
  FS-->>TabB: Reject EXPIRED_OFFLINE_OP (never recreates deleted record)
```

#### 3. Complete health-data wipe & 4. Restore invalidating outdated offline ops
```mermaid
sequenceDiagram
  participant TabA as Device A (Online)
  participant FS as Firestore (lifecycleState)
  participant TabB as Device B (Offline)
  TabA->>FS: Health Wipe (FR-052) or Restore (FR-060) -> dataGeneration: 1 -> 2
  TabB->>FS: Reconnect & replay op (baseGeneration=1 != 2)
  FS-->>TabB: Reject STALE_GENERATION (exact match failed)
  TabB->>TabB: Move to expired_review (Export Pending / Discard)
```

#### 5. Interrupted synchronization and reconnect
```mermaid
sequenceDiagram
  participant TabA as Tab A (Crashed mid-sync)
  participant FS as Firestore
  TabA->>FS: Tx commits entity rev+1 + operationReceipts/{operationId}
  Note over TabA: Tab crashes before updating local IDB
  TabA->>FS: Reboot -> lookup operationReceipts/{operationId} first
  FS-->>TabA: Receipt exists -> Mark confirmed (0 duplicate writes)
```

#### 6. Concurrent edits & 7. Browser closure / account switching
```mermaid
sequenceDiagram
  actor User
  participant Q as hg-sync-queue (UID-scoped)
  participant FS as Firestore
  participant Shell as AppShell
  User->>Q: Save offline on Trusted Device (browser closes)
  User->>Shell: Reopen app & sign in
  Shell->>Q: Hydrate queued ops -> replay (rev mismatch -> field-level conflict diff)
  User->>Shell: Click Logout while ops queued
  Shell->>Q: Detect unsynced ops -> Block silent discard (Sync / Export / Discard)
```

---

## 2. Complete backup & destination capability architecture (`P2-R006`, `FCC-006`)

### 2.1 Explicit separation of 6 backup capabilities
1. **Manual Backup (`FR-060`):** User-triggered encrypted archive download or write to an authorized destination.
2. **Automatic Scheduled Backup (`FR-061`):** Browser-session-triggered periodic snapshot when the app is open and enabled (cannot run in background when browser is closed without a server/paid worker — **explicitly disclosed**).
3. **Backup Reminders (`FR-037`, `FR-061`):** In-app/best-effort notification reminding the user to run a manual backup. **A reminder is NEVER treated as a completed automatic backup.**
4. **Automatic Medical Document Backup (`FR-062`):** Copies raw local blobs (`healthguardian-local`) **only** when separate, explicit, revocable `consents.docBackup === true`.
5. **Multi-Device Recovery (`FR-063`):** Discovering and restoring snapshots from a second signed-in device (supported only by cross-device adapters).
6. **Data Import & Restoration (`FR-060`):** Dry-run validation, schema upcasting, and conflict-handled restoration.

### 2.2 Destination capability matrix & adapter interface (`FCC-006`)

```typescript
interface DestinationCapabilities {
  manualWrite: boolean;
  automaticWrite: boolean;
  listArchives: boolean;
  readArchive: boolean;
  verifiedDelete: boolean;
  crossDeviceRecovery: boolean;
  backgroundSchedule: boolean;       // True only if server/cloud-backed without open browser
  requiresUserInteraction: boolean;  // e.g., file picker / OAuth prompt
  quotaReporting: boolean;
  authRenewal: boolean;
  requiresPaidPlan: boolean;
}

interface BackupDestinationAdapter {
  readonly id: "local_download" | "fs_access_folder" | "user_cloud_drive" | "owner_approved_cloud";
  readonly capabilities: DestinationCapabilities;
  writeArchive(uid: string, manifest: BackupManifest, encryptedBytes: Uint8Array): Promise<BackupReceipt>;
  listArchives?(uid: string): Promise<BackupManifest[]>;
  readArchive?(uid: string, backupId: string): Promise<Uint8Array>;
  deleteArchive?(uid: string, backupId: string): Promise<{ deleted: boolean; verifiedAt?: string; reason?: string }>;
}
```

| Capability | `local_download` (Independent File) | `fs_access_folder` (Authorized Folder) | `user_cloud_drive` (User Personal Cloud) | `owner_approved_cloud` (Blaze Storage) |
|---|---|---|---|---|
| `manualWrite` | **Yes** | **Yes** | **Yes** | **Yes** |
| `automaticWrite` | No (browser prompts download) | **Yes** (while tab open + perm) | **Yes** (while tab open + token) | **Yes** (while tab open) |
| `listArchives` / `readArchive` | No (user picks file manually) | **Yes** (with permission) | **Yes** | **Yes** |
| `verifiedDelete` | **No** (cannot delete independent OS files) | **Yes** (with write perm) | **Yes** | **Yes** |
| `crossDeviceRecovery` | Manual file transfer only | No (device-local folder) | **Yes** | **Yes** |
| `backgroundSchedule` | No | No (requires open browser) | No (requires open browser) | Partial (only with paid server cron) |
| `requiresUserInteraction` | Yes (every save/import) | Initial folder grant / re-grant | OAuth consent / token refresh | None after setup |
| `quotaReporting` / `authRenewal` | No / No | `navigator.storage` / Perm check | **Yes** / **Yes** (OAuth) | **Yes** / Firebase Auth |
| `requiresPaidPlan` | **No ($0)** | **No ($0)** | **No ($0)** | **Yes (Blaze plan)** |

- **Truthful Behavior (`FCC-006`):** Independent downloads never claim automatic deletion or cross-device discovery. Backup reminders never report automatic backup completion. Destination selection, retention count, and cost policy remain pending Product Owner approval (`OAD-002`).

### 2.3 Archive format, encryption envelope, consent & verified deletion
- **Format:** Self-describing v2 JSON (`schemaVersion: "2.0.0"`, `ownerUidHash`, `payloadSha256`, collections) + optional raw document bundle (`localFileId`, `sha256`, bytes).
- **Authenticated Encryption (`NFR-019`):** `AES-256-GCM` with `PBKDF2-HMAC-SHA256` (≥`600,000` iterations) or `Argon2id`, fresh random `16-byte salt` and `12-byte IV/nonce`, and user passphrase or exportable 256-bit Recovery Key (zero-knowledge; server never holds key).
- **Separate Document Consent (`FR-062`):** `consents.docBackup` is independent of AI/OCR/search consents; revocation immediately stops future document transfers without deleting local files.
- **Restore Preview & Interruption Recovery (`FR-060`):** Verify AES-GCM tag + SHA-256 → upcast schema → show dry-run diff (`New`, `Identical`, `Conflicting`) → apply `Skip`/`Overwrite`/`Merge` via idempotent batches (`restoreSessionId` checkpoint) + `dataGeneration++` + Goal recompute.
- **Verified Payload Deletion (`FR-063`):** Only destinations with `verifiedDelete: true` may mark `backupSnapshots/{id}.deletionStatus = "deleted"` after confirming payload absence; otherwise UI states `"Removed from app index only — local file must be deleted manually"`.
