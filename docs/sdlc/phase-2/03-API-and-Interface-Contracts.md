# API and interface contracts

## 1. Express backend REST endpoints (`P2-R009`, `FCC-005`, `FCC-008`)

All user-scoped endpoints verify Firebase ID tokens (`Authorization: Bearer <idToken>`) via Admin SDK (`NFR-002`) and derive `uid` exclusively from `req.user.uid`.

### Deletion-lock & endpoint classification (`FCC-005`)
To prevent the write-lock from blocking its own cleanup operations:
- **Ordinary User Operations** (`/api/ai/*`, `/api/support/*`, `/api/notifications/reminder`, `/api/notifications/events`, client Firestore writes): **Blocked (`409 DELETION_IN_PROGRESS`)** whenever `users/{uid}/lifecycleState/main.deletionState != "none"`.
- **Authorized Deletion-Lifecycle Operations** (`GET /api/account/deletion-status`, `POST /api/account/wipe-health`, `POST /api/account/delete-server-data`, `POST /api/notifications/clear-schedules`): **Explicitly permitted** during active `wiping_health` / `deleting_account` states when authenticated as `req.user.uid` (with recent `auth_time <= 5m` required for `delete-server-data`).

### Typed error contract (`ErrorEnvelope`)
```typescript
interface ApiErrorResponse {
  ok: false;
  code:
    | "AUTH_REQUIRED" | "REAUTH_REQUIRED" | "FORBIDDEN" | "CONSENT_REQUIRED"
    | "DELETION_IN_PROGRESS" | "STALE_GENERATION" | "RATE_LIMITED"
    | "VALIDATION_ERROR" | "CONFLICT" | "SERVICE_UNAVAILABLE" | "INTERNAL_ERROR";
  message: string; // User-safe, zero stack traces, zero PII, zero OTPs
  retryable: boolean;
}
```

| Method & Path | Auth, Rate Limit & Consent | Request Schema (Zod) | Response Schema / Behavior |
|---|---|---|---|
| `GET /health`, `/api/health`, `/api` | Public | None | `{ ok: true, status, service, timestamp }` |
| `GET /api/ai/status`, `/api/ai/health` | Public | None | Provider availability & circuit-breaker state (no keys/secrets) |
| `POST /api/ai/complete` | Bearer + 20/min + Server `consents.assistantChat` (`consentRevision` checked) | `{ messages: [{ role: "user"|"assistant", content }], task, maxTokens <= 3500, json }` | Disallows client `system` role override; strips sensitive custom-tracker terms; routes to vetted allowlist (`Q-009`) |
| `POST /api/ai/extract-checkin` | Bearer + 20/min + Server `consents.aiCheckin` | `{ text, language, documentInput }` (sensitive custom-tracker labels/values excluded unless authorized) | `{ ok: true, candidates, ambiguity, provider }` |
| `POST /api/ai/improve-transcript` | Bearer + 20/min + Server `consents.voice` | `{ text, language }` | `{ ok: true, improvedText }` |
| `POST /api/ai/understand-document` | Bearer + 20/min + Server `consents.remoteOcr` | `{ pages: [{ page, text }], reportMeta }` | `{ ok: true, rows, omissions, grounding }` |
| `POST /api/ai/search` | Bearer + 20/min + Server `consents.webSearch` | `{ query }` (PII/health-value scrubbed) | `{ ok: true, results, isFallback: boolean }` |
| `GET /api/ai/diagnostics` | Bearer + `admin === true` claim | None | `403` for non-admin; provider diagnostic summary |
| `POST /api/auth/otp/{send,verify,reset-password}` | Public + IP & email rate limit (5 attempts / 10m TTL) | `{ email }` / `{ email, otp }` / `{ resetSessionToken, newPassword }` | **Fail closed `503`** if Admin/Resend unconfigured (`GAP-006`); durable `otpSessions`; replay-protected single-use token |
| `POST /api/support/email` | **Bearer (Required — `OAD-003`)** + 5 req/hr | `{ requestId, type, reason, message?, priority, forwardEmailConsent }` | Derives `uid` & `userEmail` from verified token; optional Resend forwarding only with `forwardEmailConsent` + configured recipient (`FR-049`) |
| `POST /api/sync/session-lease` | Bearer | `{}` | Issues server-timestamped `syncLease` (`leaseId`, `serverIssuedAt`, `dataGeneration`) so offline expiry never trusts client clocks (`DEC-034`) |
| `POST /api/notifications/reminder` | Bearer | `{ hhmm, timezone, quietHours?, enabled }` | Persists schedule + quiet hours (`FR-039`) |
| `POST /api/notifications/register-token` | Bearer | `{ token, origin, deviceMode }` | Binds token to `req.user.uid`; removes prior owner (`FR-038`) |
| `POST /api/notifications/unregister-token` | Bearer | `{ token }` | Deletes `deviceTokens/{token}` + `pushTokenOwners` |
| `POST /api/notifications/events` | Bearer or Internal Secret | `{ title, message, eventKey, category, priority }` | Generic lockscreen-safe payload (`FR-041`) |
| `POST /api/notifications/process-due` | Internal Secret only | None | Drains due jobs within free-tier cron budget + bounded cleanup (`FR-039`) |
| `POST /api/notifications/clear-schedules` | Bearer (**Permitted during deletionState**) | None | Cancels user schedules & pending jobs for health wipe (`FR-052`) |
| `GET /api/account/deletion-status` | Bearer (**Permitted during deletionState**) | None | Returns `{ deletionState, activeJob }` for resumable recovery (`FCC-005`) |
| `POST /api/account/wipe-health` | Bearer (**Permitted during deletionState**) | `{ confirmWipe: true, deleteBackups: boolean }` | Server-orchestrated `wiping_health` lock, `dataGeneration++`, resumable `deletionJobs/{jobId}`, verified completion (`FR-052`) |
| `POST /api/account/delete-server-data` | Bearer (recent `auth_time <= 5m`, **Permitted during deletionState**) | `{ confirmUid }` | Server-orchestrated `deleting_account` lock, `dataGeneration++`, operational & owner cleanup before `deleteUser()` (`FR-053`) |

---

## 2. Internal client-repository interfaces (`services/firebase/repositories.ts`)

- `ensureUserRoot(uid, email, displayName)`: Idempotent creation/repair of `users/{uid}`, `profile/main`, `healthProfile/main`, `lifecycleState/main` (`FR-002`).
- `submitCheckin(uid, dateKey, patch, options)`: Single consolidated atomic check-in transaction (`FR-018`) checking `operationReceipts/{operationId}`, `lifecycleState.dataGeneration`, `tombstones`, `baseRevision`, `null` clears, `occurrenceId` multi-readings (`FR-019`), and `recordedTimezone`.
- `listCheckinsPaginated(uid, { startDate, endDate, cursor, pageSize })` & `listVerifiedResultsPaginated(uid, opts)`: Cursor-based reads propagating Firestore errors (`FR-020`, `FR-022`).
- `confirmReportResults(uid, reportId, rows, { allowReverify })`: Atomic transaction writing `results` + `healthRecords` (`FR-026`, `FR-027`).
- `deleteReportAtomic(uid, reportId)`: Writes tombstone + resumable cleanup of `results`, `healthRecords`, metadata, and UID-verified local blob (`FR-028`).
- `wipeHealthData(uid, options)` & `deleteAccountAfterReauth(uid, password)`: Server-locked, resumable deletion (`FR-052`, `FR-053`).
