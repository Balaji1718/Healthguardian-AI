# Design traceability and independent review summary

## 1. Individual requirements traceability (`P2-R002`: all `63` FRs + `19` NFRs = `82` rows)

Design status uses strict evidence criteria:
- **Complete:** Target component, schema, interface, error/security boundary, and verification approach are fully designed with no blocking unresolved dependency.
- **Partial:** Core architecture is designed, but an unresolved Product Owner policy, external provider audit, or calibration parameter remains (`OAD-001`–`OAD-006`).
- **Blocked:** Release/enablement is explicitly gated by a mandatory external sign-off (e.g., `Q-010` medical review).
- **Deferred:** Preserved in codebase behind P3 gate (`Q-015`); P0 security/isolation controls for the capability are still designed.

### 1.1 Functional requirements (`FR-001`–`FR-063`)

| Req ID | Target Subsystem | Design Doc & Section | Proposed Component / Interface | Database Dependency | Verification Approach | Design Status | Unresolved Dependencies |
|---|---|---|---|---|---|---|---|
| **FR-001** | Sub 1 (Auth) | `01` §1, `02` §5, `04` §1 | `auth.ts`, `app.tsx`, `firestore.rules` | `users/{uid}` | 2-UID + unauth emulator matrix | Complete | None |
| **FR-002** | Sub 1 (Auth) | `01` §1, `03` §2 | `ensureUserRoot(uid, email, name)` | `users/{uid}`, `profile/main`, `healthProfile/main` | Failure-injection bootstrap test | Complete | None |
| **FR-003** | Sub 1 (Auth) | `01` §1, `03` §1, `04` §1 | `backend/auth-otp.js` (fail-closed) | `otpSessions/{emailHash}` | Restart, 503-unconfigured & replay tests | Complete | None |
| **FR-004** | Sub 1 (Auth) | `01` §1, `02` §3.1 | `settings.tsx`, `profileSchema` | `profile/main` | Round-trip save & TZ/lang sync test | Complete | None |
| **FR-005** | Sub 1 (Auth) | `01` §1, `02` §3.1 | `settings.tsx`, `healthProfileSchema` | `healthProfile/main` | Omitted `healthPreferences` preservation test | Complete | None |
| **FR-006** | Sub 1, 12 (Sync) | `01` §1, `05` §1.3, `06` §9 | `AppShell.tsx` logout guard, `hg-sync-queue` | IDB `hg-sync-queue`, `folderHandles` | 2-account switch & pending-logout modal test | Complete | None |
| **FR-007** | Sub 1 (Auth) | `02` §5, `04` §1 | `firestore.rules`, `server.js` Bearer | All `users/{uid}/*` + operational | Emulator rule & privilege-escalation matrix | Complete | None |
| **FR-008** | Sub 3 (Trackers) | `01` §3, `02` §3.2, `06` §1 | `TrackerManager`, `trackerDefinitions` | `trackerDefinitions/{id}/versions/{v}` | 6-kind CRUD, archive & version-preserve test | Complete | None |
| **FR-009** | Sub 2 (Check-in) | `01` §2, `06` §1 | `UnifiedCheckinComposer`, `CaptureReview` | `dailyCheckins/{YYYY-MM-DD}` | AI-outage (503) manual check-in E2E | Complete | None |
| **FR-010** | Sub 4 (History/Edit) | `01` §4, `02` §3.3, `02` §4 | `CaptureReview` date picker, `submitCheckin` | `dailyCheckins` (`revision`, `recordedTimezone`) | Backdate edit, future-date reject & conflict test | Complete | None |
| **FR-011** | Sub 4 (History/Edit) | `01` §2, `02` §3.3 | `reviewPatch.ts`, `checkinSchema` | `dailyCheckins`, `healthRecords` | `0` vs `undefined` vs `null` clear fixture | Complete | None |
| **FR-012** | Sub 2 (Check-in) | `01` §2, `03` §2 | Canonical `checkinSchema` + form reset | `dailyCheckins` | Invalid BP/unit/date & mode-switch reset test | Complete | None |
| **FR-013** | Sub 2 (Check-in) | `01` §2, `03` §1 | `conversational-checkin.js`, `CaptureReview` | `healthProfile.consents.aiCheckin` | Consent gate & outage fallback test | Partial | `OAD-004` (Provider allowlist) |
| **FR-014** | Sub 2, 17 | `01` §2, `03` §1 | `useSpeechRecognition`, `improve-transcript` | `healthProfile.consents.voice` | Denied-mic fallback & consent test | Deferred | `Q-015` (P3), `OAD-004` |
| **FR-015** | Sub 2, 7 | `01` §2, `03` §1 | `UnifiedCheckinComposer`, `ocr.ts` | `healthProfile.consents.aiCheckin` | 15 MiB bound & local-blob test | Partial | `Q-008`/`Q-013` mobile calibration |
| **FR-016** | Sub 15 (Lifecycle) | `01` §15, `02` §1 | `ConnectedFolderPanel`, `folderAccess.ts` | IDB `folderHandles` (UID-namespaced) | 2-UID isolation & disconnect test | Deferred | `Q-015` (P3) |
| **FR-017** | Sub 7 (Reports) | `01` §7 | `FilePreviewModal`, `FileThumbnail` | Blob / Object URL | 10x open/close Object URL leak test | Complete | None |
| **FR-018** | Sub 12 (Sync) | `05` §1.1–1.5 | `submitCheckin`, `hg-sync-queue`, `syncLeases` | `hg-sync-queue`, `operationReceipts`, `lifecycleState` (`minAcceptedTime`), `tombstones` | Tab-close, crash, receipt-lookup, exact generation & `minAcceptedTime` tests | Complete | None |
| **FR-019** | Sub 4 (History/Edit) | `01` §4, `02` §3.3, `06` §3 | `healthRecords` mapper (`occId`) | `healthRecords/{date}_{metric}_{occId}` | Multi-reading same-day & provenance test | Complete | None |
| **FR-020** | Sub 8 (Trends) | `01` §8, `02` §5, `03` §2 | `listCheckinsPaginated`, `history.tsx` | `dailyCheckins` / `healthRecords` indexes | 5-year synthetic dataset pagination (`M-04`) | Complete | None |
| **FR-021** | Sub 8 (Trends) | `01` §8, `01` §17 | `glucose.ts`, `history.tsx` accessible table | `healthRecords` | Mixed-unit suppression & table parity test | Complete | None |
| **FR-022** | Sub 8 (Trends) | `01` §8, `03` §2 | `queries.ts`, `listVerifiedResultsPaginated` | `healthRecords` | Simulated index/permission error UI test | Complete | None |
| **FR-023** | Sub 7 (Reports) | `01` §7, `02` §1 | `reports.tsx`, IDB `reportDrafts` | `medicalReports`, IDB `reportDrafts` | Reload mid-review draft recovery test | Complete | None |
| **FR-024** | Sub 7, 14 | `01` §7, `04` §1, `06` §9 | `documents.ts` (UID-guarded delete) | IDB `documents` | Wrong-UID delete reject & IDB-warning test | Complete | None |
| **FR-025** | Sub 7 (Reports) | `01` §7, `03` §1 | `ocr.ts` (canvas fallback), `understand-document` | `healthProfile.consents.remoteOcr` | Scanned PDF OCR & consent gate test | Partial | `Q-008`/`Q-013` perf, `OAD-004` |
| **FR-026** | Sub 7 (Reports) | `01` §7, `03` §2 | `ReportVerificationPanel`, `confirmReportResults` | `medicalReports`, `results`, `healthRecords` | Emulator transaction & unverified exclusion | Complete | None |
| **FR-027** | Sub 7 (Reports) | `01` §7, `03` §2 | `confirmReportResults({ allowReverify })` | `medicalReports`, `results`, `healthRecords` | Re-verify edit & 5-key cache invalidation | Complete | None |
| **FR-028** | Sub 7, 15 | `01` §7, `06` §10.5 | `deleteReportAtomic`, `tombstones` | `medicalReports`, `results`, `healthRecords`, IDB | Atomic delete, tombstone & cache refresh test | Complete | None |
| **FR-029** | Sub 2 (Dashboard) | `01` §2 | `dashboard.tsx`, `useAnalysis` | `dailyCheckins`, `healthRecords`, `goals` | WebGL/AI-disabled render & coverage test | Complete | None |
| **FR-030** | Sub 9 (Safety/Intel) | `01` §9, `04` §4 | `healthRisk/engine.ts` (`CLINICAL_REVIEW_APPROVED=false`) | `riskAssessments` | Sparse-data bias & unreviewed score disabled | Blocked | `OAD-005` (`Q-010` Medical Review) |
| **FR-031** | Sub 9 (Safety/Intel) | `01` §9, `02` §3 | `risk.tsx`, `RiskAssessment` builder | `riskAssessments` (`sourceRecordIds`, `stale`) | Lab-ID linkage & stale-snapshot flag test | Complete | None |
| **FR-032** | Sub 9 (Safety/Intel) | `01` §9 | `core/adaptive/*` | `dailyCheckins` | Sparse/out-of-order low-confidence test | Complete | None |
| **FR-033** | Sub 9 (Safety/Intel) | `01` §9, `04` §4 | `features/anatomy/*` (`NO_DATA`, 2D fallback) | Derived evidence | Unmeasured `NO_DATA`, 2D fallback & disabled gate | Deferred | `Q-015` (P3), `OAD-005` (`Q-010`) |
| **FR-034** | Sub 5 (Routines) | `01` §5, `02` §3.4 | `goals.tsx`, `goalSchema` | `goals/{id}` | Target kind, unit & 90-day plan validation | Complete | None |
| **FR-035** | Sub 5 (Routines) | `01` §5, `02` §3.4, `02` §4 | `goals/{id}/scheduleVersions/{v}` | `scheduleVersions`, `periodLogs/{YYYY-MM}` | DST, month-end, pause, skip & future edit test | Complete | None |
| **FR-036** | Sub 6 (Progress) | `01` §6, `06` §5 | `evaluateGoalPeriod(goal, versions, logs, records, tz)` | `dailyCheckins`, `goals`, `scheduleVersions`, `periodLogs` | Monthly, backdate & goal-reopen fixture (`M-05`) | Complete | None |
| **FR-037** | Sub 11 (Notify) | `01` §11 | `notifications.tsx`, `AppShell` | `notifications/{id}` | Denied-push inbox & snooze/dismiss test | Complete | None |
| **FR-038** | Sub 11, 14 | `01` §11, `03` §1 | `webPush.ts`, single `sw.js`, `register-token` | `deviceTokens`, `pushTokenOwners` | 2-account token isolation & SW consolidation | Complete | None |
| **FR-039** | Sub 11 (Notify) | `01` §11, `02` §3.5, `07` §1 | `notification-jobs.js`, `process-due` | `notificationSchedules`, `notificationJobs` | Quiet-hours, cancel & app-managed cleanup test | Partial | `Q-011` free-tier cron host |
| **FR-040** | Sub 11 (Notify) | `01` §11 | `services/notifications/adaptive.ts` | `notifications`, `notificationJobs` | Opt-out & retracted-evidence suppression | Deferred | `Q-015` (P3) |
| **FR-041** | Sub 11 (Notify) | `01` §11, `04` §2 | `notification-jobs.js` payload builder | `notificationJobs` | Automated generic lockscreen payload audit | Complete | None |
| **FR-042** | Sub 10 (Assistant) | `01` §10, `02` §3.5 | `assistant.tsx`, `useSessions` (90d configurable TTL) | `agentSessions/{sid}/messages` | Search/rename/delete, temp 0-write & fallback | Complete | None (Phase 4–5 impl/test) |
| **FR-043** | Sub 10 (Assistant) | `01` §10, `04` §3 | `agent.ts` (60s/5-iter), `tools.ts` (read-only) | `agentSessions`, `healthProfile.consents` | Hard-deadline, 0-write-tool & grounding tests | Partial | `OAD-004` (Provider allowlist) |
| **FR-044** | Sub 10 (Assistant) | `01` §10, `04` §3 | `assistant.tsx` confirm card, `operationId` | `goals`, `notifications`, `supportRequests` | Double-click idempotency & UID-switch cancel | Complete | None |
| **FR-045** | Sub 10 (Assistant) | `01` §10, `03` §1, `04` §1 | `tools.ts` (`webSearch` executor block), `web-search.js` | `healthProfile.consents.webSearch` | Disabled-toggle executor block & PII scrub | Deferred | `Q-015` (P3), `OAD-004` |
| **FR-046** | Sub 10 (Assistant) | `01` §10, `03` §1, `07` §1 | `ai-provider-router.js`, `ai-capacity.js` | `aiUsage/{bucketId}` | 401/429, budget cap & app-managed cleanup | Partial | `OAD-004` (Provider allowlist) |
| **FR-047** | Sub 9 (Safety/Intel) | `01` §9, `04` §4 | `core/emergency.ts` (all entry paths) | None (runs locally before DB/AI) | Offline multilingual urgent corpus (`M-06`) | Blocked | `OAD-005` (`Q-010` corpus sign-off) |
| **FR-048** | Sub 9 (Safety/Intel) | `01` §9, `04` §4 | `healthRisk/engine.ts`, `specialistGuidance` UI | `specialistGuidance/{id}` | Disabled until review; ack UI after review | Blocked | `OAD-005` (`Q-010` Medical Review) |
| **FR-049** | Sub 16 (Support) | `01` §16, `03` §1 | `support.tsx`, `POST /api/support/email` (Bearer, `OAD-003`) | `supportRequests/{id}`, `supportTickets` (180d TTL) | 401 unauth, forged-UID, cancel/close & recipient config (Phase 6) | Complete | None (Phase 6 recipient config) |
| **FR-050** | Sub 1, 2, 7, 10 | `03` §1, `04` §2 | `healthProfile.consents` + server middleware | `healthProfile/main`, `trackerDefinitions` | 0 transfers without consent; sensitive exclusion | Partial | `OAD-004` (Provider allowlist) |
| **FR-051** | Sub 13 (Backup) | `05` §2.1, `06` §10 | `services/backup/export.ts` (v2 paginated) | All owner collections | 5-year multi-collection export count check | Complete | None |
| **FR-052** | Sub 15 (Lifecycle) | `01` §15, `03` §1, `06` §10.2 | `POST /api/account/wipe-health`, `deletionJobs` | `lifecycleState`, `deletionJobs`, `tombstones`, IDB | Mid-wipe resume, write-lock & 0-residual verify | Complete | None (Phase 5 emulator test) |
| **FR-053** | Sub 15 (Lifecycle) | `01` §15, `03` §1, `06` §10.3 | `deleteAccountAfterReauth`, `delete-server-data` | `lifecycleState`, `deletionJobs`, all owner + operational docs | Wrong-password abort (`GAP-001B`) & full wipe | Complete | None (Phase 5 emulator test) |
| **FR-054** | Sub 15 (Lifecycle) | `01` §15, `06` §10.1 | `sampleProfile.ts` (`demoSandbox:{uid}`) | IDB `demoSandbox` only | Clear-sample preserves 100% real data (`GAP-001A`) | Deferred | `Q-015` (P3); P0 fix ready |
| **FR-055** | Sub 17 (A11y/i18n) | `01` §17 | `locales/{en,ta,hi}.json`, `i18n.ts` | `profile/main.preferredLanguage` | Runtime `en`/`ta`/`hi` sweep + clinical terms | Partial | `Q-001`/`OAD-005` clinical-term audit |
| **FR-056** | Sub 17 (A11y/i18n) | `01` §17 | `features/guide/*`, `guide.tsx` | Local preference | Guide-to-workflow & keyboard tour tests | Complete | None |
| **FR-057** | Sub 17 (A11y/i18n) | `01` §17 | `ThemeToggle`, `capabilities`, Radix UI | Local preference | Windows/Android 360px & WCAG 2.1 AA audit | Partial | `OAD-006` (WCAG 2.1 AA audit) |
| **FR-058** | Sub 12, 17 | `05` §1, `01` §17 | `sw.js` (CDN-free), `hg-sync-queue` | IDB `hg-sync-queue`, CacheStorage | Warm offline reconnect & Shared Mode check | Complete | None |
| **FR-059** | Sub 13 (Backup) | `05` §2.1 | `services/backup/format.ts` + upcaster | `backupSnapshots/{id}` | v1→v2 upcast & SHA-256 checksum tests | Complete | None |
| **FR-060** | Sub 13 (Backup) | `05` §2.4, `06` §8 | `services/backup/restore.ts` (dry-run preview) | All owner collections + `backupSnapshots` | Cancel-0-writes & Skip/Overwrite/Merge tests | Complete | None |
| **FR-061** | Sub 13 (Backup) | `05` §2.1, `05` §2.4 | `services/backup/scheduler.ts` (`N=3`, `OAD-001`/`002`) | `backupSnapshots/{id}` | Quota/pruning (`N=3`) & browser-open schedule test | Complete | None (Phase 4–5 impl/test) |
| **FR-062** | Sub 13 (Backup) | `05` §2.1, `05` §2.4 | `services/backup/docBackup.ts` (`docBackup` gate) | `consents.docBackup`, IDB `documents` | Separate consent, revoke & Drive OAuth test (Phase 5) | Complete | None (Phase 4–5 Drive OAuth verify) |
| **FR-063** | Sub 13, 14 | `05` §2.2–2.3, `06` §10.4 | `BackupDestinationAdapter` (`DestinationCapabilities`) | `backupSnapshots/{id}` (`deletionStatus`) | 2nd-device restore, capability-truthful delete verify | Complete | None (Phase 4–5 impl/test) |

### 1.2 Non-functional requirements (`NFR-001`–`NFR-019`)

| NFR ID | Target Subsystem | Design Doc & Section | Proposed Component / Interface | Database Dependency | Verification Approach | Design Status | Unresolved Dependencies |
|---|---|---|---|---|---|---|---|
| **NFR-001** | Sub 1, 7, 15 | `02` §5, `04` §1 | `firestore.rules`, UID-namespaced IDB | All `users/{uid}/*` + IDB | 2-UID + unauth emulator & storage matrix | Complete | None |
| **NFR-002** | Sub 1, 10, 16 | `03` §1, `04` §1 | Express Bearer + Zod + rate-limit middleware | `users/{uid}`, `aiUsage`, `otpSessions` | API auth fuzzing (401/403/400/429) | Complete | None |
| **NFR-003** | Sub 1, 10, 16 | `03` §1, `04` §2 | Redacting structured logger | None | Synthetic PII/OTP log inspection | Complete | None |
| **NFR-004** | Sub 2, 7, 10 | `03` §1, `04` §2 | Client + server `consents` enforcement | `healthProfile.consents` | Network-spy 0-transfer test when unconsented | Partial | `OAD-004` (Provider allowlist) |
| **NFR-005** | Sub 4, 7, 10, 12 | `02` §5, `05` §1.2 | `clientWriteId`, `operationId`, transactions | `dailyCheckins`, `healthRecords`, `tombstones` | Retry idempotency & transaction rollback test | Complete | None |
| **NFR-006** | Sub 4, 8, 11, 12 | `03` §2, `05` §1.2 | `hg-sync-queue` status, error propagation | `hg-sync-queue`, `notificationJobs` | Simulated disconnect, index error & queue UI | Complete | None |
| **NFR-007** | Sub 2, 5, 6, 8, 9 | `01` §2–9, `06` §1–7 | Local domain core (`emergency`, `goals`, `checkin`) | Firestore + IDB | Full core E2E with `/api/ai/*` returning 503 | Complete | None |
| **NFR-008** | Sub 7, 13, 15 | `01` §7, `05` §2.4, `06` §10 | `reportDrafts`, resumable wipe/delete/restore | `deletionState`, IDB `reportDrafts` | Forced reload/interruption & resume tests | Complete | None |
| **NFR-009** | Sub 8, 13 | `01` §8, `02` §5 | Cursor pagination (`startAfter`), paginated export | `healthRecords`/`dailyCheckins` indexes | 5-year synthetic dataset benchmark (`M-04`) | Complete | None |
| **NFR-010** | Sub 7, 9, 17 | `01` §7, `01` §17, `07` §3 | Vite lazy P3 routes, URL/WebGL disposal | IDB | Bundle chunk audit & Android RAM profiling | Partial | `Q-008`/`Q-013` device calibration |
| **NFR-011** | Sub 7, 10 | `01` §10, `03` §1 | `ai-provider-router.js` & `agent.ts` deadlines | `aiUsage` | Mocked slow-provider timeout fallback tests | Partial | `Q-013` calibration |
| **NFR-012** | Sub 1, 8, 9, 17 | `01` §17, `04` §4 | Radix UI, tabular chart/3D equivalents | None | WCAG 2.1 AA keyboard/SR/contrast audit | Partial | `OAD-006` (WCAG 2.1 AA audit) |
| **NFR-013** | Sub 2, 17 | `01` §17, `07` §3 | Responsive Windows/Android shell | None | 360px Android/Windows task-timing (`M-03`) | Partial | `Q-013` calibration |
| **NFR-014** | Sub 17 | `01` §17 | `locales/{en,ta,hi}.json`, `i18n.ts` | `profile/main.preferredLanguage` | Runtime `en`/`ta`/`hi` sweep + clinical-term audit | Partial | `Q-001`/`OAD-005` clinical-term audit |
| **NFR-015** | Sub 9, 10 | `04` §4 | `CLINICAL_REVIEW_APPROVED=false` gate | `riskAssessments`, `specialistGuidance` | Verify unreviewed clinical outputs disabled | Blocked | `OAD-005` (`Q-010` Medical Review) |
| **NFR-016** | Sub 9 | `04` §4 | `core/emergency.ts` on all entry paths | None | Offline clinician-reviewed urgent corpus (`M-06`) | Blocked | `OAD-005` (`Q-010` corpus sign-off) |
| **NFR-017** | Sub 10, 11, 17 | `07` §1–2 | Bounded app-managed cleanup, `aiUsage` caps | `aiUsage`, `notificationJobs` | Synthetic `1`/`10`/`100`-user quota audit (`M-10`) | Partial | `OAD-001` (TTLs), `Q-011` (cron) |
| **NFR-018** | Sub 17 | `01` §17 | Separated CI unit/emulator vs. live scripts | None | `tsc`, lint, Vite build & isolated emulator CI | Complete | None |
| **NFR-019** | Sub 13, 14 | `05` §2.3–2.4, `07` §1–2 | `AES-256-GCM` + `PBKDF2`/`Argon2id`, `BackupDestinationAdapter` (`$0` default) | `backupSnapshots/{id}` | Encryption/decrypt, pruning (`N=3`) & `$0` cost audit | Complete | None (Phase 5 Drive/cost audit) |

---

## 2. Independent design review readiness summary (`OAD-001`–`OAD-004` Approved)

- **Coverage:** All `82` requirements (`63` unique FRs + `19` unique NFRs) are individually traced (`0` missing, `0` duplicates, `0` undesigned requirements, `0` contradictions).
- **Verified Status Breakdown (`82` total):**
  - **Complete:** `55` (`FR`: `45`, `NFR`: `10`) — Design sufficiently specified with approved `OAD-001`–`OAD-004` policies and `DEC-034` safeguards (implementation & runtime testing assigned to Phases 4–6).
  - **Partial:** `16` (`FR`: `9`, `NFR`: `7`) — Require external 13-point provider qualification (`OAD-004`: `FR-013`, `FR-043`, `FR-046`, `FR-050`, `NFR-004`), Windows/Android perf calibration (`Q-008`/`Q-013`: `FR-015`, `FR-025`, `NFR-010`, `NFR-011`, `NFR-013`), free-tier cron host verification (`Q-011`: `FR-039`, `NFR-017`), clinical-term localization audit (`FR-055`, `NFR-014`), or WCAG 2.1 AA audit (`OAD-006`: `FR-057`, `NFR-012`).
  - **Blocked:** `5` (`FR`: `3` [`FR-030`, `FR-047`, `FR-048`], `NFR`: `2` [`NFR-015`, `NFR-016`]) — Gated by mandatory external clinical review (`OAD-005` / `Q-010`); independent non-clinical features are **not** blocked.
  - **Deferred:** `6` (`FR-014`, `FR-016`, `FR-033`, `FR-040`, `FR-045`, `FR-054`) — Implementation postponed to P3 per `Q-015`, while P0 security/isolation fixes (`GAP-001A`, `GAP-002`, `GAP-019`) remain Complete in design.
- **Phase 3 Gate:** Phase 2 is **ready for final independent acceptance** ([18 — Phase 2 Final Closure Audit](../18-Phase-2-Final-Closure-Audit.md)). Phase 3 has **not** begun.
