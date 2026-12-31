# Verification matrix and test-case specification (`Phase 3 — Planned, Not Executed`)

> **Verification Status Notice:** All test cases (`TC-*`) below are **Planned (Not Executed)**. No tests have been run or passed in Phase 3; execution occurs in Phases 4, 5, and 6 using **synthetic fixtures only**.

## 1. Execution tier summary

- **Tier 1 (Implementation-Time Unit & Mock):** Runs per WP during `Phase 4` (`npm run test:ci:unit`).
- **Tier 2 (Integration & Firebase Emulator):** Runs at every Increment Exit Gate (`npm run test:ci:emulator`).
- **Tier 3 (Phase 5 Formal Validation):** Full Windows & Android E2E, 5-year scale, OCR RAM, i18n, WCAG 2.1 AA, Drive OAuth, 13-point AI check.
- **Tier 4 (External Clinical Review):** `OAD-005` qualified clinician sign-off.
- **Tier 5 (Phase 6 Deployment Verification):** Live rules/indexes parity, cron wakefulness, Resend recipient, Spark quota alarms.

---

## 2. Planned test-case catalog (`TC-*` — All 7 Required Fields)

### 2.1 `DEC-034` Sync, Replay, Pruning & Security Boundary Tests (`TC-SYNC-01`–`13`)

| Test ID | Requirement & WP | Verification Tier | Synthetic Fixture / Precondition | Execution Scenario | Expected Result | Pass/Fail Criteria |
|---|---|---|---|---|---|---|
| **TC-SYNC-01** | `FR-018`, `FR-058` / `WP-07` | Tier 2 (Emulator) | Synthetic UID `u1`, `syncLease` with `serverIssuedAt = T - 95d`, `minAcceptedTime = T - 90d`. | Queued op attempts replay with expired `syncLease`. | Rejected (`EXPIRED_OFFLINE_OP`); `0` writes; op moves to `expired_review` with Review/Export/Discard UI. | Pass iff `0` Firestore writes & op state = `expired_review`. |
| **TC-SYNC-02** | `FR-018`, `NFR-005` / `WP-07` | Tier 1, 2 | Existing queued `operationId = op-1` bound to `syncLeaseId = L1`. | Client attempts to silently renew/replace `syncLeaseId` on `op-1` with `L2`. | Rejected by immutable `operationId` ↔ `syncLeaseId` binding. | Pass iff `op-1` cannot bypass `minAcceptedTime`. |
| **TC-SYNC-03** | `FR-018` / `WP-07` | Tier 2 (Emulator) | `syncLease.serverIssuedAt < minAcceptedTime`. | Client tampers with local clock (`createdAt` set to future) and replays. | Server/Tx uses `syncLease.serverIssuedAt` only; rejected as `EXPIRED_OFFLINE_OP`. | Pass iff server rejects regardless of client `createdAt`. |
| **TC-SYNC-04** | `FR-018`, `FR-052`, `FR-060` / `WP-07` | Tier 2 (Emulator) | `lifecycleState.dataGeneration = 2` (post-wipe or post-restore); offline op has `baseGeneration = 1`. | Stale offline op replays against server `dataGeneration = 2`. | Rejected (`STALE_GENERATION` exact match failure); `0` records recreated. | Pass iff `0` writes & `0` recreated docs. |
| **TC-SYNC-05** | `FR-018` / `WP-07` | Tier 2 (Emulator) | `lifecycleState.dataGeneration = 2`; offline op has `baseGeneration = 3`. | Offline op with mismatched future `baseGeneration` replays. | Rejected (`STALE_GENERATION` exact match failure). | Pass iff `0` writes & error = `STALE_GENERATION`. |
| **TC-SYNC-06** | `FR-018`, `FR-028` / `WP-07`, `WP-15` | Tier 2 (Emulator) | Record deleted >90d ago; tombstone pruned after `minAcceptedTime` advanced. | >90d offline op (`serverIssuedAt < minAcceptedTime`) attempts replay. | Rejected (`EXPIRED_OFFLINE_OP`); deleted record never recreated. | Pass iff deleted entity remains absent. |
| **TC-SYNC-07** | `FR-018`, `FR-028` / `WP-07` | Tier 2 (Emulator) | Record deleted <90d ago (`tombstones/{entityKey}` active), same `dataGeneration`. | Concurrent offline op for deleted `entityKey` replays. | Rejected (`STALE_AFTER_DELETE` via `tombstones/{entityKey}`); `0` writes. | Pass iff `0` writes & entity stays deleted. |
| **TC-SYNC-08** | `FR-018`, `NFR-005` / `WP-07` | Tier 2 (Emulator) | Tab A & Tab B share `u1`; Tab A commits `op1`, Tab B commits `op2` (`lastOperationId = op2`). | Tab A crashes and replays `op1`. | `operationReceipts/{op1}` lookup *first* returns idempotent `confirmed`; `0` duplicate writes. | Pass iff `op1` receipt prevents re-execution after `op2`. |
| **TC-SYNC-09** | `FR-018`, `NFR-017` / `WP-07`, `WP-15` | Tier 1, 2 | `operationReceipts` / `tombstones` older than `T - 90d`. | Cleanup job attempts to prune receipts/tombstones without advancing `minAcceptedTime`. | Blocked by cleanup contract; `minAcceptedTime` must advance atomically *before* pruning. | Pass iff un-watermarked prune throws/aborts. |
| **TC-SYNC-10** | `NFR-001`, `NFR-005` / `WP-03`, `WP-07` | Tier 2 (Emulator) | Direct Firestore SDK write with `schemaVersion: 1` or missing `dataGeneration`. | Older v1 client attempts direct Firestore write. | Rejected by `firestore.rules` (`schemaVersion >= 2` & `dataGeneration` required). | Pass iff Firestore Emulator returns `PERMISSION_DENIED`. |
| **TC-SYNC-11** | `FR-001`, `FR-018`, `NFR-001` / `WP-03`, `WP-07` | Tier 2 (Emulator) | Two synthetic UIDs `u1`, `u2`; `u2` holds `syncLease` `L2`. | `u1` crafts a write/API call using `u2`'s `syncLeaseId` (`L2`) or cross-account `operationId`. | Rejected (`403` / `PERMISSION_DENIED`); lease `uid` mismatch enforced server-side. | Pass iff `0` writes to either `u1` or `u2`. |
| **TC-SYNC-12** | `FR-018`, `NFR-006` / `WP-07` | Tier 2, 3 | Trusted device with pending op in `hg-sync-queue` + Web Locks. | Browser closes mid-commit, reopens, and reconciles field-level conflict (`baseVersion` vs server). | Pending op survives reload; receipt checked; field-level conflict surfaced to user without silent overwrite. | Pass iff `0` lost ops & conflict UI shown. |
| **TC-SYNC-13** | `FR-018`, `NFR-017` / `WP-07`, `WP-15` | Tier 2 (Emulator) | Receipt/tombstone batch at `90d` boundary (`serverIssuedAt == minAcceptedTime` vs `< minAcceptedTime`). | Run bounded cleanup (`<=200 deletes/run`). | Items `< minAcceptedTime` pruned; items `>= minAcceptedTime` preserved. | Pass iff boundary items remain intact & count `<=200`. |

### 2.2 Security, Auth, Deletion & Migration Negative/Boundary Tests

| Test ID | Requirement & WP | Verification Tier | Synthetic Fixture / Precondition | Execution Scenario | Expected Result | Pass/Fail Criteria |
|---|---|---|---|---|---|---|
| **TC-SEC-01** | `FR-001`, `FR-007`, `NFR-001` / `WP-03` | Tier 2 (Emulator) | Authenticated `u1` & `u2`, plus unauthenticated client. | `u1` attempts direct crafted `v2` write to `u2` paths, forged `deletionState`, or immutable `operationReceipts` tamper. | Rejected by `firestore.rules` (`PERMISSION_DENIED`). | Pass iff all cross-UID, unauth & tamper writes fail. |
| **TC-SEC-02** | `FR-006`, `FR-016`, `FR-024`, `FR-058` / `WP-05`, `WP-07` | Tier 2, 3 | Shared-device mode enabled on browser; `u1` signs out, `u2` signs in. | Check `localStorage`, IndexedDB (`deleteLocalDocument`, folder handles), and SW cache after `u1` sign-out. | Zero `u1` health records, folder handles, or local files accessible to `u2`. | Pass iff `u2` sees `0` `u1` artifacts & `deleteLocalDocument` blocks cross-UID. |
| **TC-SEC-03** | `FR-003`, `FR-049`, `NFR-002`, `NFR-003` / `WP-04` | Tier 2 (API) | Express app in test mode; unconfigured Resend/Admin; forged UID body. | Call `POST /api/support/email` unauth/forged UID; call `/api/auth/*-otp` unconfigured; inspect logs. | Support returns `401`/`403`; OTP fails closed `503` (no in-memory fallback); logs contain `0` PII/OTP. | Pass iff HTTP codes & log-redaction assertions pass. |
| **TC-AUTH-01** | `FR-002`, `FR-007` / `WP-03`, `WP-06` | Tier 2 (Emulator) | Fresh synthetic user `u1`. | Concurrent `ensureUserRoot` calls on registration. | Idempotent root/profile/healthProfile/lifecycleState init without overwriting fields. | Pass iff `0` partial/corrupt roots. |
| **TC-AUTH-02** | `FR-003`, `NFR-002` / `WP-04` | Tier 2 (API) | Configured `otpSessions` emulator store. | Request OTP, verify once, replay same OTP; exceed rate limit. | First verify succeeds; replay rejected (`400`/`409`); excess requests return `429`. | Pass iff single-use & rate limit enforced. |
| **TC-DEL-01** | `FR-052`, `FR-054` / `WP-01`, `WP-02` | Tier 2 (Emulator) | `u1` has real records + activates isolated `hg_demo_sandbox_v2`. | Clear sample demo (`GAP-001A`); then execute explicit Health Data Wipe (`FR-052`). | Sample clear leaves `100%` real records intact; Health Wipe deletes all health subcollections, increments `dataGeneration`, leaves Auth user intact. | Pass iff sample clear = `0` real deletes & wipe = `0` remaining health docs. |
| **TC-DEL-02** | `FR-053`, `NFR-008` / `WP-02` | Tier 2 (Emulator) | `u1` with health docs, local docs, and Auth account. | Submit wrong password to Account Delete (`GAP-001B`); then submit correct password. | Wrong password aborts *before* any delete (`0` loss); correct password runs `deletionJobs`, deletes all docs + Auth user. | Pass iff wrong-password = `0` deletes & right-password = full deletion + stale replay blocked. |
| **TC-DEL-03** | `FR-028`, `FR-052`, `FR-053`, `NFR-008` / `WP-02`, `WP-12` | Tier 2 (Emulator) | `u1` mid-deletion job (`deletionState = "deleting"`). | Interrupt deletion job mid-batch; ordinary write arrives; resume deletion job. | Ordinary writes blocked (`409 DELETION_IN_PROGRESS`); job resumes idempotently and verifies completion before reporting success. | Pass iff ordinary write blocked & resumed job completes cleanly. |
| **TC-DEL-04** | `FR-006`, `FR-038` / `WP-05`, `WP-07` | Tier 2, 3 | `u1` has 1 unsynced pending check-in offline & FCM token registered. | Click Sign Out (`FR-006`). | Logout prompts Recovery/Sync/Discard before clearing local queue; FCM revocation is non-blocking. | Pass iff `0` silent discard & logout completes offline. |
| **TC-MIG-01** | `FR-051`, `NFR-008` / `WP-06`, `WP-09`, `WP-20A` | Tier 2 (Emulator) | Synthetic v1 dataset (`dailyCheckins`, `goals`, `reports`); interrupted backfill at day 30. | Export standalone legacy JSON snapshot (`WP-06`), upcast v1→v2, interrupt backfill, resume from `migrationCheckpoint`. | Snapshot downloads independently of `WP-14`; backfill resumes without duplicating records or overwriting `medical_report`. | Pass iff `0` lost/duplicated records & `medical_report` untouched. |
| **TC-MIG-02** | `FR-054` / `WP-06`, `WP-20A` | Tier 1, 2 | Synthetic v1 account with `healthguardian_is_sample_profile` & ambiguous un-tagged records. | Run v2 migration detector. | Ambiguous records quarantined as `legacy_ambiguous` for explicit user Keep/Discard review. | Pass iff `0` silent deletes & `0` silent clinical merges. |
| **TC-BKP-01** | `FR-051`, `FR-059`, `FR-060`, `NFR-019` / `WP-14`, `WP-15` | Tier 1, 2 | Encrypted v2 backup archive (`AES-256-GCM`). | Test wrong passphrase, tampered ciphertext, corrupted manifest, and cancelled restore preview. | Wrong passphrase/tamper rejected with `0` writes; cancel restore preview = `0` writes; valid restore increments `dataGeneration`. | Pass iff `0` partial/corrupt writes on failure/cancel. |
| **TC-BKP-02** | `FR-061`, `FR-062`, `FR-063`, `NFR-019` / `WP-15` | Tier 2, 3 | `consents.docBackup = false` vs `true`; `local_download`, `fs_access_folder`, mock `gdrive`. | Attempt auto-doc backup with `docBackup=false`; revoke consent; delete backup across adapters. | `docBackup=false` blocks `100%` raw doc transfers; `DestinationCapabilities` honestly reports `canDeleteRemote` per adapter. | Pass iff `0` unconsented transfers & truthful deletion UI. |
| **TC-BKP-03** | `FR-060`, `FR-063`, `NFR-008` / `WP-14`, `WP-15` | Tier 2 (Emulator) | Multi-collection restore in progress. | Interrupt restore mid-write; retry restore. | Idempotent staging/commit completes without corrupting existing records or leaking old `dataGeneration`. | Pass iff consistent post-retry state. |
| **TC-AI-01** | `FR-013`, `FR-015`, `FR-046`, `FR-050`, `NFR-004` / `WP-04`, `WP-18`, `WP-19` | Tier 2 (API) | `PROVIDER_ALLOWLIST = []`; `isSensitive: true` tracker; revoked `consents.ai`. | Call AI/OCR endpoint with revoked consent, sensitive tracker, or unapproved provider; also simulate all-503. | Revoked consent returns `403 CONSENT_REQUIRED`; `isSensitive` stripped; unapproved provider blocked; 503 triggers deterministic fallback. | Pass iff `0` unconsented/sensitive outbound payloads. |
| **TC-AI-02** | `FR-045`, `FR-050`, `NFR-004` / `WP-04`, `WP-18`, `WP-21` | Tier 1, 2 | `webSearchEnabled = false` in preferences. | Invoke assistant tool executor requesting `webSearch`. | Executor hard-blocks `webSearch` in `INC-0`/`INC-5` regardless of LLM tool call. | Pass iff `0` outbound search requests. |

### 2.3 Core Functional, Safety, UI & CI Test Cases

| Test ID | Requirement & WP | Verification Tier | Synthetic Fixture / Precondition | Execution Scenario | Expected Result | Pass/Fail Criteria |
|---|---|---|---|---|---|---|
| **TC-PROF-01** | `FR-004` / `WP-06` | Tier 2 | `u1` profile with `language: "ta"`, `timezone: "Asia/Kolkata"`. | Update `displayName` via partial merge. | Omitted `language`/`timezone` preserved. | Pass iff no fields reset. |
| **TC-PROF-02** | `FR-005` / `WP-06` | Tier 2 | `u1` healthProfile with `healthPreferences`. | Update `allergies`. | `healthPreferences` preserved (not `{}`). | Pass iff `healthPreferences` intact. |
| **TC-TRK-01** | `FR-008`, `NFR-007` / `WP-10` | Tier 1, 2 | AI disabled; 6 custom tracker definitions (`number`, `duration`, `boolean`, `rating`, `categorical`, `text`). | Create, edit unit (new immutable version), archive, record values offline. | Historical records retain old version/unit; new entries use new version. | Pass iff all 6 types work offline & history immutable. |
| **TC-TRK-02** | `FR-009`, `FR-010`, `FR-011` / `WP-08` | Tier 1, 2 | Synthetic check-in payloads. | Submit `0`, `undefined`, explicit `null` clear, and historical date edit; submit future-dated observation. | `0` saved as `0`; `null` clears; past date updates target day; future observation rejected. | Pass iff semantics & future-date block verified. |
| **TC-TRK-03** | `FR-012` / `WP-08` | Tier 1, 2 | BP (`sys < dia`) & out-of-range glucose inputs. | Validate check-in review form. | Invalid BP/glucose blocked with localized field error. | Pass iff invalid readings rejected. |
| **TC-TRK-04** | `FR-019` / `WP-08` | Tier 1, 2 | Same-day multi-reading tracker (`occurrenceId` 1 & 2). | Record two readings on same day and edit reading #1. | Distinct `{date}_{metric}_{occurrenceId}` docs preserved; edit updates #1 only. | Pass iff both readings retained accurately. |
| **TC-HIST-01** | `FR-020`, `FR-021`, `FR-022`, `NFR-006`, `NFR-009` / `WP-09` | Tier 2, 3 | 5-year synthetic dataset (`1,825+` days, `200+` reports); simulated Firestore index error. | Paginate history & charts; trigger index error. | Cursor pagination loads all 5 years cleanly; index error shows retry banner (never `[]`). | Pass iff `0` silent truncation & error UI shown. |
| **TC-HIST-02** | `FR-022`, `NFR-012` / `WP-09`, `WP-16` | Tier 3 | Chart view with screen-reader / keyboard. | Navigate chart & accessible table alternative. | Keyboard-navigable data table matches chart values. | Pass iff WCAG table parity verified. |
| **TC-RTN-01** | `FR-034`, `NFR-007` / `WP-11` | Tier 1, 2 | AI disabled; daily, weekdays, weekly, monthly, once & 90-day routines. | Create, pause, resume, skip, and reschedule routines. | `scheduleVersions/{v}` created cleanly; future dates allowed for planned routines. | Pass iff all schedule modes & states persist. |
| **TC-RTN-02** | `FR-035`, `FR-036` / `WP-11` | Tier 1, 2, 3 | 90-day routine with DST transition, TZ change, month-end (`28/29/30/31`), and historical check-in edit. | Edit past check-in; modify future target (`v2`). | Past `periodLogs/{YYYY-MM}` recomputes idempotently against `v1`; `v2` applies only from effective date. | Pass iff `M-05` fixture assertions pass 100%. |
| **TC-REP-01** | `FR-017`, `FR-023`, `FR-024`, `FR-025`, `NFR-010` / `WP-12` | Tier 1, 2, 3 | Digital PDF, scanned PDF, JPG/PNG/WebP (`<=15 MiB`, `<=20p`), >15 MiB oversize file. | Preview, run local canvas OCR fallback, reload mid-review, submit oversize file. | Mid-review draft recovers after reload; oversize rejected gracefully; 1-page-at-a-time canvas disposal. | Pass iff reload recovery & memory bounds pass. |
| **TC-REP-02** | `FR-026`, `FR-027` / `WP-12` | Tier 2 (Emulator) | Extracted unverified report values. | Attempt dashboard inclusion before verify; verify; re-open & correct verified value. | Unverified excluded; verify + re-verify update `verifiedMedicalResults` query cache. | Pass iff `0` unverified leaks & cache refreshes. |
| **TC-REP-03** | `FR-028` / `WP-12` | Tier 2 (Emulator) | Verified report with linked `healthRecords`. | Delete verified report. | Report, results, and linked `healthRecords` atomically deleted + 5-key cache invalidated + tombstone written. | Pass iff `0` orphaned `healthRecords`. |
| **TC-SAFE-01** | `FR-047`, `NFR-016` / `WP-13` | Tier 1, 4 | Offline device; `en`/`ta`/`hi` red-flag & negated symptom fixtures. | Submit red-flag symptom via manual check-in & chat. | Deterministic emergency gate triggers offline with localized urgent guidance; negated phrase does not false-trigger. | Pass iff Tier 1 corpus & `OAD-005` clinical sign-off pass. |
| **TC-SAFE-02** | `FR-029`–`FR-032`, `FR-048`, `NFR-015` / `WP-06`, `WP-13` | Tier 1, 2, 4 | Sparse dataset (<3 readings) + `CLINICAL_REVIEW_APPROVED=false`. | Compute pattern/score & specialist UI. | Sparse data shows insufficient-data (never 100); clinical scores/specialist suggestions remain disabled until `OAD-005`. | Pass iff unreviewed clinical outputs = disabled. |
| **TC-NOTIF-01** | `FR-037`, `FR-038`, `FR-041` / `WP-17` | Tier 2, 3 | `u1` inbox + FCM token on shared vs trusted browser. | Create, read, snooze, dismiss reminder; check lockscreen payload. | Dismiss cancels pending job; lockscreen shows generic privacy-preserving text; `accepted` != `delivered`. | Pass iff `0` health PII in push payload. |
| **TC-NOTIF-02** | `FR-039`, `NFR-017` / `WP-17` | Tier 2, 5 | Quiet hours `22:00`–`07:00`; 30d terminal job fixture. | Trigger reminder in quiet hours; run bounded cleanup. | Deferred outside quiet hours; terminal jobs >30d pruned `<=200/run`. | Pass iff quiet hours & Spark quota respected. |
| **TC-AI-03** | `FR-042`–`FR-044` / `WP-18` | Tier 2, 3 | Multi-session history + temporary session + write tool attempt. | Search/rename/delete session; use temp mode; confirm goal creation; attempt record delete via tool. | Temp mode = `0` Firestore writes; goal confirm bound to UID/session; record delete/modify tool rejected. | Pass iff assistant remains read-only on health records. |
| **TC-UI-01** | `FR-055`–`FR-057`, `NFR-012`, `NFR-013` / `WP-16` | Tier 3 | Windows desktop + Android `360px` viewport. | Keyboard navigation, contrast, screen-reader landmarks, responsive layout sweep. | Zero horizontal overflow at `360px`; WCAG 2.1 AA checks pass (`OAD-006`). | Pass iff `0` critical/serious axe-core violations. |
| **TC-UI-02** | `FR-055`, `NFR-013`, `NFR-014` / `WP-16` | Tier 3, 4 | Locales `en`, `ta`, `hi` across check-in, support, notifications. | Render all core routes in `en`, `ta`, `hi`. | `0` raw i18n keys or hardcoded English strings; medical terms queued for `OAD-005`. | Pass iff `0` untranslated UI keys. |
| **TC-CI-01** | `NFR-018` / `WP-20A` | Tier 1, 2 (CI) | Repo baseline (`90` lint errors / `11` warnings recorded); synthetic fixtures only. | Run `tsc`, `npm run test:ci:unit`, `npm run test:ci:emulator`, `build` in CI. | Emulator + unit + build gates execute with `0` production credentials/data. | Pass iff CI gates pass on synthetic fixtures. |
| **TC-CI-02** | `NFR-010`, `NFR-018` / `WP-20B` | Tier 1, 3 | Production Vite bundle + ESLint formatting cleanup. | Run `eslint`, bundle size analyzer, and lazy-chunk verification. | `0` lint errors/warnings; heavy OCR/3D chunks lazy-loaded on demand. | Pass iff clean lint & chunk budgets met. |
| **TC-P3-01** | `FR-014`, `NFR-011` / `WP-21` | Tier 3 | Deferred `FE-008` Voice capture (`en`/`ta`/`hi`). | Browser speech capture + transcript edit + `consents.voice` gate. | Consent enforced; manual typing fallback works when unsupported. | Pass iff Android/Windows voice checks pass. |
| **TC-P3-02** | `FR-016` / `WP-21` | Tier 3 | Deferred `FE-010` Connected health folder. | Connect local folder, switch account, reconnect. | UID-namespaced handle; auto-disconnects on logout. | Pass iff `0` cross-UID handle leaks. |
| **TC-P3-03** | `FR-033`, `NFR-010`, `NFR-015` / `WP-22` | Tier 3, 4 | Deferred `FE-024`/`FE-050` 3D anatomy + `OAD-005`. | Load 3D view on Android/Windows; test WebGL fallback. | Lazy-loaded; 2D accessible fallback works; clinical interpretations gated on `OAD-005`. | Pass iff perf & `OAD-005` sign-off pass. |
| **TC-P3-04** | `FR-040` / `WP-21` | Tier 3 | Deferred `FE-030` Adaptive notifications. | Pattern trigger with opt-in & quiet hours. | Respects quiet hours & explicit opt-in. | Pass iff `0` unconsented/quiet-hour alerts. |

---

## 3. Individual requirement-to-test traceability (`82` Requirements: `FR-001`–`FR-063` + `NFR-001`–`NFR-019`)

| Req ID | Planned Test ID(s) | External Gate(s) | Req ID | Planned Test ID(s) | External Gate(s) |
|---|---|---|---|---|---|
| **FR-001** | `TC-SEC-01`, `TC-SYNC-11` | — | **FR-043** | `TC-AI-01`, `TC-AI-03` | `OAD-004` |
| **FR-002** | `TC-AUTH-01` | — | **FR-044** | `TC-AI-03` | — |
| **FR-003** | `TC-AUTH-02`, `TC-SEC-03` | `OAD-003` (Resend) | **FR-045** | `TC-AI-02` | `OAD-004` |
| **FR-004** | `TC-PROF-01` | — | **FR-046** | `TC-AI-01`, `TC-AI-03` | `OAD-004` |
| **FR-005** | `TC-PROF-02` | — | **FR-047** | `TC-SAFE-01` | `OAD-005` |
| **FR-006** | `TC-DEL-04`, `TC-SEC-02` | — | **FR-048** | `TC-SAFE-02` | `OAD-005` |
| **FR-007** | `TC-SEC-01`, `TC-AUTH-01` | — | **FR-049** | `TC-SEC-03` | `OAD-003` |
| **FR-008** | `TC-TRK-01` | — | **FR-050** | `TC-AI-01`, `TC-AI-02` | `OAD-004` |
| **FR-009** | `TC-TRK-02` | — | **FR-051** | `TC-MIG-01`, `TC-BKP-01` | — |
| **FR-010** | `TC-TRK-02` | — | **FR-052** | `TC-DEL-01`, `TC-DEL-03`, `TC-SYNC-04` | — |
| **FR-011** | `TC-TRK-02` | — | **FR-053** | `TC-DEL-02`, `TC-DEL-03` | — |
| **FR-012** | `TC-TRK-03` | — | **FR-054** | `TC-DEL-01`, `TC-MIG-02` | — |
| **FR-013** | `TC-AI-01` | `OAD-004` | **FR-055** | `TC-UI-01`, `TC-UI-02` | `OAD-005` (terms) |
| **FR-014** | `TC-P3-01` | `Q-009`, `Q-013` | **FR-056** | `TC-UI-01` | — |
| **FR-015** | `TC-AI-01`, `TC-REP-01` | `OAD-004`, `Q-008` | **FR-057** | `TC-UI-01` | `OAD-006` |
| **FR-016** | `TC-SEC-02`, `TC-P3-02` | `Q-015` | **FR-058** | `TC-SYNC-01`, `TC-SYNC-12`, `TC-SEC-02` | — |
| **FR-017** | `TC-REP-01` | — | **FR-059** | `TC-BKP-01` | — |
| **FR-018** | `TC-SYNC-01`–`TC-SYNC-13` | — | **FR-060** | `TC-BKP-01`, `TC-BKP-03`, `TC-SYNC-04` | — |
| **FR-019** | `TC-TRK-04` | — | **FR-061** | `TC-BKP-02` | `OAD-001`, `OAD-002` |
| **FR-020** | `TC-HIST-01` | — | **FR-062** | `TC-BKP-02` | `OAD-002` |
| **FR-021** | `TC-HIST-01` | — | **FR-063** | `TC-BKP-01`, `TC-BKP-02`, `TC-BKP-03` | `OAD-001`, `OAD-002` |
| **FR-022** | `TC-HIST-01`, `TC-HIST-02` | — | **NFR-001** | `TC-SEC-01`, `TC-SEC-02`, `TC-SYNC-10`, `TC-SYNC-11` | — |
| **FR-023** | `TC-REP-01` | — | **NFR-002** | `TC-SEC-03`, `TC-AUTH-02` | — |
| **FR-024** | `TC-REP-01`, `TC-SEC-02` | — | **NFR-003** | `TC-SEC-03` | — |
| **FR-025** | `TC-REP-01` | `Q-008` | **NFR-004** | `TC-AI-01`, `TC-AI-02` | `OAD-004` |
| **FR-026** | `TC-REP-02` | — | **NFR-005** | `TC-SYNC-02`, `TC-SYNC-08`, `TC-SYNC-10` | — |
| **FR-027** | `TC-REP-02` | — | **NFR-006** | `TC-SYNC-12`, `TC-HIST-01` | — |
| **FR-028** | `TC-REP-03`, `TC-DEL-03`, `TC-SYNC-06`, `TC-SYNC-07` | — | **NFR-007** | `TC-TRK-01`, `TC-RTN-01` | — |
| **FR-029** | `TC-SAFE-02` | — | **NFR-008** | `TC-DEL-02`, `TC-DEL-03`, `TC-MIG-01`, `TC-BKP-03` | — |
| **FR-030** | `TC-SAFE-02` | `OAD-005` | **NFR-009** | `TC-HIST-01` | — |
| **FR-031** | `TC-SAFE-02` | — | **NFR-010** | `TC-REP-01`, `TC-CI-02`, `TC-P3-03` | `Q-008`, `Q-013` |
| **FR-032** | `TC-SAFE-02` | — | **NFR-011** | `TC-P3-01` | `Q-013` |
| **FR-033** | `TC-SAFE-02`, `TC-P3-03` | `OAD-005`, `OAD-006` | **NFR-012** | `TC-UI-01`, `TC-HIST-02` | `OAD-006` |
| **FR-034** | `TC-RTN-01` | — | **NFR-013** | `TC-UI-01`, `TC-UI-02` | `Q-013` |
| **FR-035** | `TC-RTN-01`, `TC-RTN-02` | — | **NFR-014** | `TC-UI-02` | `OAD-005` |
| **FR-036** | `TC-RTN-02` | — | **NFR-015** | `TC-SAFE-02`, `TC-P3-03` | `OAD-005` |
| **FR-037** | `TC-NOTIF-01` | — | **NFR-016** | `TC-SAFE-01` | `OAD-005` |
| **FR-038** | `TC-NOTIF-01`, `TC-DEL-04` | — | **NFR-017** | `TC-NOTIF-02`, `TC-SYNC-09`, `TC-SYNC-13` | `OAD-001`, `Q-011` |
| **FR-039** | `TC-NOTIF-02` | `Q-011` | **NFR-018** | `TC-CI-01`, `TC-CI-02` | — |
| **FR-040** | `TC-P3-04` | `OAD-005` | **NFR-019** | `TC-BKP-01`, `TC-BKP-02` | `OAD-002` |
| **FR-041** | `TC-NOTIF-01` | — | | | |
| **FR-042** | `TC-AI-03` | `OAD-001` | | | |

**Verification Coverage:** `63 / 63` FR + `19 / 19` NFR = **`82 / 82` requirements** individually mapped to planned `TC-*` suites and/or external gates.
