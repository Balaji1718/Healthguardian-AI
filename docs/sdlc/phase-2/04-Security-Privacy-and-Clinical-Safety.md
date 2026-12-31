# Security, privacy and clinical safety architecture

## 1. Critical & high-severity threat mitigations (`P2-R009`, `FCC-005`, `FCC-008`)

| Finding | Risk | Architectural Control |
|---|---|---|
| **`GAP-001A` Sample-data loss** | Sample profile writes to real paths and clear wipes all health data. | Isolate `FE-046` in `demoSandbox:{uid}` (IDB/memory); clear touches `demoSandbox` only (`FR-054`). |
| **`GAP-001B` Pre-reauth account delete** | Wipe runs before password check; `deleteUserDocuments` skipped. | Enforce strict sequence: `reauthenticateWithCredential` (`auth_time <= 5m`) → server `deletionState = "deleting_account"` + `dataGeneration++` → resumable `deletionJobs/{jobId}` cleanup → `deleteUser` (`FR-053`). |
| **`GAP-002` Shared-device leaks** | Origin-global `folder_handles`, unscoped `deleteLocalDocument`, persistent cache. | UID-namespace all IDB keys; enforce `uid` check on `deleteLocalDocument`; restrict persistence in Shared Device Mode; prompt before discarding unsynced writes on logout (`FR-006`, `FR-024`). |
| **`GAP-003` Unauthenticated support** | Public `/api/support/email` allows forged tickets & email spam. | Require Firebase Bearer token + rate limit; bind `uid` & email from verified token (`FR-049`, `NFR-002`). |
| **`GAP-005` Over-permissive Firestore rules** | Recursive `match /{document=**}` undermines root field protection. | Version-controlled `firestore.rules` with field-level validation, immutable `versions`/`scheduleVersions` (`allow update, delete: if false`), `deletionState == "none"` ordinary-write guard, and `allow: if false` on `lifecycleState`, `deletionJobs`, and operational collections (`FR-007`). |
| **`GAP-006` OTP fallback & logging** | In-memory Maps, mock UID fallback, OTP logged to console. | Fail closed (`503`) if Admin/Resend missing; durable `otpSessions` with TTL & replay-blocking single-use reset token; zero OTP logging (`FR-003`). |
| **`GAP-019` Consent & search bypass** | `webSearch` runs in executor when disabled; unconsented AI transfers. | Enforce `webSearchEnabled` in *both* catalogue and executor (`FR-045`); enforce server-side + client-side purpose-specific consent (`FR-050`, `NFR-004`). |

---

## 2. Server-side consent, sensitive trackers & safe logging (`FCC-008`)

- **Six Separate Revocable Consents** (`healthProfile/main.consents` with `consentRevision` + `consentUpdatedAt`):
  1. `aiCheckin` | 2. `remoteOcr` | 3. `assistantChat` | 4. `voice` | 5. `webSearch` | 6. `docBackup` (`FR-062`, strictly separate from AI consents).
- **Server-Side Consent Enforcement & Cache Invalidation:** Express AI/OCR/search endpoints read `healthProfile/main` (or verify `X-Consent-Revision` against a short-TTL server cache invalidated immediately on any consent-update request) and return `403 CONSENT_REQUIRED` if `consents.{purpose} !== true`.
- **Sensitive Custom Trackers & Free-Text Outbound Payloads (`FCC-008`):**
  - Trackers flagged `isSensitive: true` are **never** included in structured AI/assistant/search payloads unless explicitly authorized (`FR-050`).
  - **Free-Text Embedded Sensitive Info:** Before sending user-typed `notes`, `assistant` prompts, or `conversational` check-in text externally, a client pre-flight scanner warns the user if terms matching their `isSensitive` tracker labels appear in free text, and server middleware strips known sensitive-tracker context blocks. (Users retain agency over what they type in free text, with clear disclosure.)
- **Provider Fallback Privacy Equivalence (`OAD-004`):** Primary and fallback AI providers in `ai-provider-router.js` must come from the dynamic verified allowlist passing all 13 qualification criteria (`11-Approved-Architecture-Decisions.md`). Existing 11 unverified adapters remain disabled until individually qualified.
- **Safe Logging (`NFR-003`):** Structured logger redacts `authorization`, `otp`, `password`, `notes`, `symptoms`, `customValues`, and `email` before emitting any console/file log.

---

## 3. Deletion-lifecycle write-lock & authorization (`FCC-005`)

- **Server-Controlled `deletionState` Transitions:** Only Admin SDK endpoints (`/api/account/wipe-health`, `/api/account/delete-server-data`) may transition `lifecycleState/main.deletionState` (`none` → `wiping_health` → `none`; `none` → `deleting_account`).
- **Ordinary vs. Privileged Operations:** While `deletionState != "none"`, Firestore rules and Express block all ordinary user writes (`409 DELETION_IN_PROGRESS`), while **permitting** `GET /api/account/deletion-status`, `POST /api/account/wipe-health`, `POST /api/account/delete-server-data`, and `POST /api/notifications/clear-schedules` so deletion never blocks itself.
- **Cancellation Boundary:** `wiping_health` and `deleting_account` are **non-cancellable** once committed server-side; interrupted jobs resume idempotently via `deletionJobs/{jobId}`.

---

## 4. Assistant tool authorization & clinical approval gates (`Q-010`, `Q-012`)

- **Read-Only Health Records:** Assistant tool registry (`tools.ts`) has **zero** tools for modifying or deleting `dailyCheckins`, `healthRecords`, `medicalReports`, `trackerDefinitions`, or `healthProfile`.
- **Confirmed Writes Only:** Only `createGoal`, `createNotification`, and `createSupportRequest` may be proposed, requiring explicit UI confirmation bound to `{ uid, sessionId, operationId }` (`FR-044`).
- **Version-Specific Clinical Gate (`Q-010`):** Every rule set, score formula, specialist mapping, and anatomy mapping carries `CLINICAL_MODEL_VERSION` (`"0.1.0-unreviewed"`). `CLINICAL_REVIEW_APPROVED` is hard-gated `false` until qualified medical review sign-off; while `false`, all unreviewed clinical interpretations remain **disabled** (`FR-030`, `FR-033`, `FR-048`). Custom trackers **never** receive automatic clinical interpretations (`Q-002`).
- **Mandatory Pre-Release Gates:** Vetted Provider Allowlist (`OAD-004`), Qualified Medical Review (`OAD-005`), and Privacy/Legal/WCAG 2.1 AA Review (`OAD-006`).
