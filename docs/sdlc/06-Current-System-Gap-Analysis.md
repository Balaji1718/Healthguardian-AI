# Current system gap analysis

## 1. Interpretation and prioritization

Baseline `0dc3e7b`, 20 December 2026. Findings concern the current implementation and its documented intent. The following classification separates source-confirmed behavior from conditional effects and unverified hypotheses. No production health records were inspected, modified or tested.

| Severity | Meaning |
|---|---|
| Critical | Possible irreversible loss of personal health data or materially unauthorized sensitive-data access/privileged operation. Address before exposing affected workflow to real users. |
| High | Essential workflow, important privacy/security, medical-safety or integrity risk. Prioritize before broader feature delivery. |
| Medium | Material reliability, completeness, usability or maintenance issue with a bounded workaround. |
| Low | Documentation or localized engineering issue, limited immediate user impact. |

**Confirmed source** means direct code evidence at the baseline. **Conditional** means the effect depends on configuration, browser/network behavior, data or hosting. **Unverified** means a risk requiring measurement or runtime validation with no claim of observed live defect. Confidence is high where a source path and logic directly establish the finding, medium where effects depend on environment/product decisions. Severity describes plausible impact of the identified path, not the frequency of actual incidents. Evidence paths are repository-relative to the inspected commit. Recommended directions are analysis outputs for later requirements/design work.

## 2. Prioritized findings

### GAP-001 — Destructive lifecycle of demo and account deletion

**Category** Data integrity, privacy, incorrect behavior. **Severity** Critical. **Confidence** High, confirmed source and isolated synthetic probe. No real deletion executed.

- `frontend/src/services/sampleData/sampleProfile.ts:80–152` writes seven sample days with normal UID/day IDs and ordinary `manual`/`user_verified` provenance. `clearSampleHealthProfile` calls `deleteAllHealthData(uid)` with no sample filter. Dashboard `handleClearSample` (`routes/app/dashboard.tsx:140–156`, `:201–229`) calls it from the sample banner. New personal entries and unrelated reports/goals/messages/support may be removed. No scoped sample deletion. Loading sample can overwrite same-day metrics when existing data is outside the loaded query or data arrives concurrently.
- `frontend/src/routes/app/settings.tsx:234–261` wipes health data and local documents before `deleteAccount(password)` reauthenticates (`services/firebase/auth.ts`, `deleteAccount`). Incorrect password or auth deletion failure can leave a valid account without health records. `deleteUserDocuments` in `repositories.ts:814–819` is not called from this route.
- An additional transient test using the actual sample TypeScript and a mocked in-memory repository confirmed that clear sample invokes the general wipe and removed a synthetic non-sample record. A static assertion confirmed account-delete call order. This test did not access Firebase or personal data.
- **Affected** FE-002, 013–015, 021, 025, 040, 041, 046. WF-01, WF-02, WF-10. **Impact** unrecoverable loss, mixing fictional measurements with authentic evidence. Historical test success does not cover these dangerous sequences.
- **Direction** Isolate sample data and its identity from personal stores. Delete only authorized sample records. Verify account reauthentication before destructive work, define owner lifecycle inventory, make deletion resumable/idempotent and observable. Regression with synthetic sample + personal records and wrong password in isolated fake adapters. Validate correct authorization and preservation before any real rollout.

### GAP-002 — Origin-wide storage and shared-device privacy

**Category** Security/privacy, data integrity. **Severity** High (critical if prior user files accessible on shared device). **Confidence** High for key shape. Conditional impact.

- `services/localStorage/folderAccess.ts:1–112` stores one `HANDLE_KEY` and unscoped `folder_file_meta`. `ConnectedFolderPanel.tsx:55–130` loads prior handle without passing UID. A second application account may see prior folder metadata/files if origin permission remains. `sampleProfile.ts:3–20` global sample flag can similarly affect an unrelated account. `webPush.ts` stores one token key, other preferences/tour flags are origin-wide by design.
- `services/firebase/config.ts:getDb` enables persistent multi-tab cache by default. `AppShell.tsx:140–142` clears QueryClient on logout, no explicit Firestore/cache/folder lifecycle reset. The SDK's persistent cache survives sessions, so trusted-device policy is needed. [Firestore offline persistence documentation](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
- `services/localStorage/documents.ts` checks UID for reads/list, but `deleteLocalDocument(uid,id)` deletes by ID without checking stored owner. This is a helper ownership inconsistency. No ordinary cross-account UI call demonstrated. GAP-015 covers durability.
- **Affected** FE-002, 010–011, 017, 028, 040–046, 047. WF-01, WF-08, WF-10. **Direction** UID namespace folder handles/metadata and health/device state, consent on trusted device, owner check delete, define safe logout/account switching. Test two synthetic accounts in one origin with permission retained, pending writes, open modals, SDK cache and old push token.

### GAP-003 — Unauthenticated support ticket/email side effect

**Category** Security/privacy, incorrect behavior, reliability. **Severity** High. **Confidence** High, confirmed missing guard. Deployment reachability conditional.

- `backend/server.js:172–243` accepts support reason and arbitrary userEmail/userName/requestId, uses Admin Firestore global `supportTickets` and sends Resend email. Unlike AI and notification endpoints, no bearer owner verification, quota guard or identity binding. Caller can forge identity/create ticket or consume mail/storage. No actual external endpoint tested.
- Global ticket record and email carry submitted identity and free text. Missing Resend key logs reason, and failed Firestore write is caught while later response can claim `stored:true`. `routes/app/support.tsx:60–105` creates user record and ignores HTTP result, shows success. No clear distinction local record/forwarding. Real support team availability not established.
- **Affected** FE-038, 040, 047, 048. WF-10. **Direction** Authenticate and bind request to owner, validate/rate-limit, minimize consented support details, durable idempotent dispatch/status and deletion policy. Test with mocked mail/Admin and synthetic forged identity, duplicate request, dual failure and no raw sensitive logging.

### GAP-004 — Partial account bootstrap remains unrepaired

**Category** Reliability/data integrity. **Severity** High. **Confidence** High, confirmed source.

- `repositories.ts:86–120` writes root then profile and health profile as separate operations only while root absent. Existing root path updates timestamps only. Failure after root commit leaves missing profile permanently until alternate save. `auth.ts` first creates Firebase identity, then root/multiple docs. Auth listener may observe UID before initialization finishes.
- **Affected** FE-001, 002, 004, 005. WF-01. **Impact** user appears authenticated with missing data/profile. Retry can mislead.
- **Direction** Idempotent owner bootstrap ensuring each required doc, recovery/error state, verify distinct existing/incomplete accounts and concurrent login/register. Use isolated emulator tests with injected failures.

### GAP-005 — Firestore rule reference grants excessive owner permissions and deploy parity unknown

**Category** Security/privacy, configuration, testing. **Severity** High. **Confidence** High for repository rule semantics, deployed exposure unverified.

- `docs/Firebase-rules.js:1,19–45` opts into rules v2. Root `allow update` restricts `uid`, `role`, `accountStatus`, but nested `match /{document=**}` permits owner read/write. In v2 a recursive match can include the parent itself, and overlapping permission conditions are combined permissively. The reference therefore undermines the root protection and allows broad schema-less owner writes. [Official Firestore rule structure and overlap behavior](https://firebase.google.com/docs/firestore/security/rules-structure)
- No tracked `firebase.json`, deployable `firestore.rules` or indexes manifest. Admin endpoints bypass client rules by design, requiring explicit own authorization. The `users/{uid}` pattern alone does not prove cross-user protection. No evidence actual project deploys this exact file, and no admin privilege via root role assumed (diagnostics uses token claim).
- **Affected** FE-002–005, 014, 019, 035, 038, 047. WF-01, WF-03, WF-06, WF-10. **Direction** Version-controlled least-privilege root/subcollection rules plus field constraints, operational collection access denial, emulator matrix for two UIDs + unauthenticated + root privilege mutation, deploy/index parity separately verified without weakening rules.

### GAP-006 — OTP recovery production fallback, enumeration resistance and multi-instance reliability

**Category** Security/reliability. **Severity** High. **Confidence** High source, deployment impact conditional.

- `backend/auth-otp.js:8–28,42–76,82–160,216–274` uses process-local maps for OTP/reset sessions. Without configured Admin, code simulates a user UID in non-test too. Reset path can report successful mock reset even without real update. Missing mail key or test mode logs email + OTP and says delivered. `sendPasswordResetOtp` ignores delivery outcome. Cooldown is per email/in-memory. Client IP stored but no cross-email IP limiter observed, many expired entries only cleaned on revisits. Initial response hides existence but timing/delivery varies. Full resistance unverified.
- **Affected** FE-003, 047, 048. WF-01 (account recovery). **Direction** Fail closed on production auth/mail missing, explicit honest recoverability, durable/rate-limited single-use session with retention, avoid logging credentials, verify restart/multi-instance/abuse/retry against mocked mail/Admin. Keep account existence response appropriately generic.

### GAP-007 — Profile and preference model/UI mismatch

**Category** Incomplete behavior, data integrity, usability. **Severity** Medium. **Confidence** High source.

- `models/index.ts` defines DOB, baseline weight/height, healthPreferences/diet/exercise/reminder, timezone and language. `settings.tsx:54–155` edits subset and sends `healthPreferences: {}` on health-profile save. DOB and preference controls missing. Language selector/app store has separate local persistence, timezone for day keys uses browser local date. The model and README intended fields exceed UI behavior. Exact user need unresolved.
- **Affected** FE-004, 005, 039, 043. WF-01, WF-10. **Direction** Decide supported fields, preserve omitted preferences and define language/timezone source of truth, validate and test settings round trip, old docs with added preferences, unrelated profile edits.

### GAP-008 — Historical day selection, explicit removal and partial update semantics

**Category** Missing/incomplete functionality, data integrity, usability. **Severity** High. **Confidence** High source.

- `routes/app/checkin.tsx:72,105–139,268–270,439–465` only sets date from today or extraction. Direct quick capture resets fresh today's partial values. `CaptureReview.tsx:255–260` displays date rather than offering an independent date correction. History is read-only. README expects previous records/history and edit, ability to correct an older date directly is incomplete.
- `features/checkin/reviewPatch.ts` intentionally skips absent/excluded/null values and empty lists, preserving prior measurements. No distinct explicit delete/clear flow exists from current review. Lists written as a group, day-level source/verification/interpretation metadata overwrites earlier provenance on partial edit. A user cannot deliberately clear a wrong value through ordinary exclusion.
- **Affected** FE-006, 012–015, 026. WF-02, WF-05, WF-09. **Direction** Define create/patch/clear separate semantics, calendar date/timezone and per-reading provenance, edit existing record from history and show changes. Synthetic test date correction, zero, clear, omitted lists and revisions.

### GAP-009 — Capture validation and stale state across assisted inputs

**Category** Incorrect/incomplete behavior, data integrity. **Severity** High. **Confidence** High source, exact occurrence conditional.

- `routes/app/checkin.tsx:105–139,208–297` prefill returns without resetting state on missing entry. Extracted tags/symptoms reset only when returned arrays exist, date only when present. `captureVersion` guards stale response and quick reset, but no universal form reset for new assisted utterance/date context. Previously shown fields can carry into later capture. Date validation not part of `checkinSchema`. Source metadata day-level.
- `core/validation/schemas.ts:18–43` checks numeric range, optional string glucoseUnit/food/wellbeing, no cross-field validation for BP pair/order, enumerated glucose units or calendar day. `reviewPatch` pairs BP, route validates but writes `dataToSave`, not normalized `validation.data`. Correctness depends on review conversions and caller data.
- **Affected** FE-006–009, 012, 013. WF-02, WF-09. **Direction** Canonical reviewed input schema across capture sources, reset/cancel rules, date/unit validation and field-level provenance, verify multiple extraction attempts/change date/no date in same session and rapid edits without invalid values reaching storage.

### GAP-010 — Offline receipt lifecycle, concurrency and asymmetric save paths

**Category** Reliability/data integrity, offline. **Severity** High. **Confidence** High source and T receipt tests. Broader scenarios unverified.

- `repositories.ts:168–262` has `saveCheckin` legacy read-before-commit with direct post-save refresh (sample uses it) and `submitCheckin` batch+local/cache race, followed by receipt tracking. `features/checkin/pending.ts` stores only latest UID/day/token in sessionStorage. `CheckinSync.tsx` removes receipt after server result and then runs refresh. Receipt and follow-up can be lost when closing tab, storage unavailable, or process interrupted after receipt removal. Concurrent edits follow Firestore field merge/last-write behavior, not an explicit conflict contract. [Firestore offline synchronization semantics](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
- Cached view can show pending readings, `useCheckins` and `useHealthRecords` read cache offline. Derived goal/notification operations need confirmed data and repeatable recovery. T 9 tests pass (simulated adapter), TRACKING-REVIEW documents historical isolated emulator harness, no whole-PWA validation.
- **Affected** FE-006, 012–015, 026, 030, 045. WF-01, WF-02, WF-08. **Direction** Define durable confirmation/recovery policy, one mutation contract, consistent conflict outcome and metadata, idempotent downstream recompute. Test two tabs/devices plus failure/reconnect/reload/closure/cache unavailable with synthetic data.

### GAP-011 — Scanned PDFs and interrupted report extraction

**Category** Incomplete functionality, reliability, usability. **Severity** High. **Confidence** High source.

- `services/ocr/ocr.ts:27–91` reads PDF text layer only, if every page has less than 20 trimmed chars replaces with empty placeholder and no image OCR. Mixed scanned pages also lack OCR fallback. Image path uses English Tesseract. Original README explicitly includes scanned documents while hand-written/unreadable inputs excluded. PDF page text flattening loses layout. Confidence heuristic is approximate.
- `routes/app/reports.tsx:80–200` stores candidates in page state and metadata before extraction. Report OCR can be failed/completed/pending verification without persisted draft/reopen workflow. After refresh, work can be lost despite local original. Test harness validates table logic using synthetic page text, not PDF rendering or interrupted browser.
- **Affected** FE-009, 016–019, 020. WF-03. **Direction** Clarify supported documents/languages, safe scanned/mixed fallback and manual resume entry, persistent review identity and cleanup. Test synthetic digital/scanned/mixed PDF, image, unreadable/encrypted, large/page limits and reload mid-review. Measure device memory.

### GAP-012 — Verified report correction, source/canonical deletion and provenance

**Category** Data integrity, incomplete behavior. **Severity** High. **Confidence** High source.

- `repositories.ts:357–373` delete results, report, then best-effort canonical query/delete. If derived deletion fails report disappears while stale trusted `healthRecords` remains. `:403–450` transaction writes deterministic row IDs and report status, but returns early for already verified. No explicit verified-row correction or re-verification route. Day and metric verification/source metadata also diverge on partial overwrite (GAP-008).
- `routes/app/reports.tsx:238–244` deletion calls these then local file delete, invalidates only reports. No resumable deletion state or cleanup for orphaned results. Transaction and query constraints for very large reports need validation. No evidence of actual failure frequency.
- **Affected** FE-014, 016, 019, 020, 022, 024. WF-03, WF-04, WF-09. **Direction** Specify correction/delete provenance, transaction or resumable lifecycle with trusted views updated together, legacy reconciliation and report size bounds. Test actual isolated Firestore commit/denial/retry, delete interruption and correction across charts/assistant/goal unaffected.

### GAP-013 — Stale verified lab evidence and masked query failure

**Category** Reliability/data integrity, incorrect behavior. **Severity** High. **Confidence** High source.

- `features/health/queries.ts:57–64,136–153` verified query key is `["verifiedMedicalResults", uid]`. `routes/app/reports.tsx:219–225` invalidates `reports`, `healthRecords`, `analysis`, `assessments`, not verified key. Delete only `reports`. Consequently QueryClient may retain old verified evidence until normal refetch, causing inconsistent dashboard/risk/anatomy/assistant. `useAnalysis` returns check-in `refetch` while `isError` includes lab query.
- `repositories.ts:453–486` catches canonical lab query exception and returns empty list (including missing compound index/permission). Failure becomes apparent no-data to analytics rather than explicit error. General History reads latest 200 records then filters verified labs, further constraining evidence.
- **Affected** FE-014, 015, 019–024, 032. WF-03, WF-04, WF-09. **Direction** Shared query-key contract, invalidate all actual source consumers, distinguish stale/missing/error, source-specific paginated/query indices. Test subscribed cache immediately after verify/delete, index-denied and offline no-data vs failure.

### GAP-014 — Bounded history and inconsistent completeness

**Category** Missing functionality, usability, scalability. **Severity** Medium. **Confidence** High source.

- `routes/app/history.tsx:42–126,293–344` queries latest 120 check-ins and 200 general metric records, then UI pages loaded check-ins in 30-row groups. No cursor for older history or full date-range selection. Lab history filtered after general cap, recent daily metrics can crowd labs. Report/goals/assessments/support/sessions lists have independent limits in Repo and export limited separately.
- **Affected** FE-014, 015, 020, 039. WF-02, WF-03, WF-10. **Direction** Decide meaningful range and source-specific query/pagination with coverage indication, date filtering, unit-normalized trends and load limits. Test >120 days, many daily metrics plus old labs, boundary rows and network pagination.

### GAP-015 — Local document durability and ownership/deletion certainty

**Category** Reliability/data integrity/privacy. **Severity** High. **Confidence** High source, browser behavior conditional.

- `services/localStorage/documents.ts:18–158` IDB open/write failure falls back to memory and returns an ID as success. Report metadata may point to lost blob on reload. Single delete ignores UID beyond caller signature, and bulk delete catches failure quietly. Reports describe file local-only, but users can still lose file after eviction or device switch.
- **Affected** FE-016–017, 020, 040–041. WF-03, WF-10. **Direction** Distinguish durable/local-temporary/unavailable source, explicit failure/retention and owner guard, recover pending reports and avoid false success after failed deletion. Test storage disabled/quota, reload/missing local blob, same browser different UID, interrupted delete. Define cross-device and backup behavior in Phase 1.

### GAP-016 — Analysis evidence coverage and saved assessment consistency

**Category** Data integrity, medically relevant usability, incomplete functionality. **Severity** High. **Confidence** High source, clinical interpretation unverified.

- `features/healthRisk/engine.ts:445–483` returns score zero/needs-attention for no check-ins and begins at 100 for any check-in. A sparse record lacking measured metrics can produce a high score without patterns. Consistency bonus uses elapsed time rather than calendar days, score is illustrative. Rule thresholds/baseline confidence require review, no clinical validation. `risk.tsx:72–89` passes only check-in IDs to assessment builder even when patterns derive from verified labs, creates new assessment and guidance rows on repeated saves. Stale saved snapshot versus new evidence unclear.
- `getSpecialistGuidance` tool calculates recommendation from current patterns (`tools.ts:414–428`), `useGuidance` and `acknowledgeGuidance` helpers lack active UI consumers. Original features cover source and acknowledgement.
- **Affected** FE-021–024, 030, 032, 037. WF-04, WF-09. **Direction** Define evidence coverage and meaning of score/unknown, complete provenance of calculations and versioned snapshots, avoid misleading missing data, specialist basis/visibility. Test sparse/lab-only/partial cases and corrections, qualified review of threshold and language semantics.

### GAP-017 — Goal period, completion, units and correction semantics

**Category** Incorrect/incomplete behavior, business rules. **Severity** High. **Confidence** High source and T weekly tests.

- `repositories.ts:541–649` checks active goals, daily vs weekly logic, otherwise uses current value. Consistency uses seven-day sample except daily. Goals form supports monthly (`routes/app/goals.tsx:194–205`) but no month aggregate. No start/target date filtering, weight completion always ≤ target, no units validation per metric, completed goals never recomputed. Weekly fetch latest 7 then calendar-filter may miss eligible days in presence of future/out-of-window records. Branch corrects some weekly and backdating cases, not all periods.
- **Affected** FE-025–026, 030, 033. WF-05, WF-09. **Direction** Product agreement on one-time vs repeating, calendar/timezone/start/end, target/unit/direction and corrections/reopen/reset. Derive progress from source window, recompute idempotently. Test monthly, sparse/zero, expired target, retracted measurement, completed correction and concurrent writes.

### GAP-018 — Medical safety, anatomical interpretation and specialty evidence

**Category** Medical safety, usability, verification deficiency. **Severity** High. **Confidence** High source for rule boundaries. Clinical correctness unverified.

- `core/emergency.ts`, `backend/interpretation-orchestrator.js`, `features/agent/agent.ts:508–544` implement deterministic text gates/prompt rules, assisted capture returns emergency warning, direct manual quick workflow does not explicitly use same emergency check. V2 fetches latest check-in before emergency decision. Outages can delay. Keyword coverage/negation/code-switching and fixed language/region assistance require synthetic domain-reviewed scenarios. This finding does not evaluate actual patient symptoms.
- `features/anatomy/mapping/anatomy-mapping.ts` maps lifestyle/selected lab/vital evidence to organ/bone status, `NO_DATA` neutral supported. Visual implication and medical relevance of each association, threshold/urgency, score and outputs are unvalidated clinically. Specialist guidance saves without robust assessment link and no acknowledgement UI. Project report explicitly limits clinical evidence.
- **Affected** FE-006–008, 012, 019, 021–024, 031–032, 036–037, 050. WF-03, WF-04, WF-06. **Direction** Document prevention/non-diagnostic boundary, explicit evidence/uncertainty and qualified medical review, consistent emergency gating before latency-bearing assistance, accessibility text equivalents. T mapping 21 tests verifies software thresholds, not clinical appropriateness.

### GAP-019 — AI data transfer, consent and enforcement of tool boundaries

**Category** Security/privacy, medical safety, reliability. **Severity** High. **Confidence** High source. Provider handling unverified.

- `routes/app/reports.tsx:104,151–156`, `services/ai/document-understanding.ts:1071–1130` default report screen local mode via `useRemote=false`, optional remote sends full OCR page text/meta. `routes/app/checkin.tsx:190–267,310–321` sends free text/file OCR text to extraction, and voice uses browser speech service. `agent.ts:590–696` includes tool observations, recent conversation and user text in model prompts. No complete cross-provider sensitive-data consent/field-redaction/retention contract established. Project report documents transfer. Original README requires minimum necessary context.
- `agent.ts:221–228` hides webSearch from catalogue when false, but tool executor uses registry and dispatches validated action at `:752–790` without checking toggle. `action-validation.ts` accepts registry tool. `tools.ts:510–545` executes search without checking enabled. Thus a model-produced search action can trigger external search despite toggle off (source path, no provider called). `backend/web-search.js:115–166` regex scrubs some pronouns/units, not reliable PII redaction and generic/curated fallback may look like live search.
- `server.js:87–105` accepts caller system messages and `userContext` on interpretation. Auth and quota gate is real, but endpoint validation does not enforce the same safety context as UI. Consequences depend on model output and caller. No clinical guarantee from prompts.
- **Affected** FE-007–010, 018, 031–036, 047. WF-02, WF-03, WF-06. **Direction** Document data flow by mode, user-controlled consent/enforced allowed tools, provider allowlist/retention and minimal structured payload, validate server contracts and malicious/injected synthetic inputs. Verify disabled-search dispatch, no secrets, provenance of fallback, adverse provider responses.

### GAP-020 — Localization, voice compatibility, accessibility and help accuracy

**Category** Usability/accessibility/compatibility, testing. **Severity** Medium. **Confidence** High for literal strings, medium for user/device impact.

- `routes/app/checkin.tsx`, `routes/app/support.tsx`, `routes/app/notifications.tsx` and some components contain hardcoded English messages/labels (e.g. glucose timing, direct support desk, daily reminder). T dictionary completeness and 309 source assertions pass but do not verify all visible runtime text. Profile language vs local preference/tour flag mismatch. Guide/report help describes historical quick-check-in/voice flows and needs baseline review.
- Speech recognition/File System Access/camera/share/WebGL conditional on browser support. Real device microphone/noise/code-switch, touch/focus/contrast, accessible chart/3D alternative and reduced motion need independent verification. Existing historical reports not current evidence. No accessibility conformance assumed.
- **Affected** FE-001, 008–011, 024, 031, 036, 042–045. WF-02, WF-03, WF-06. **Direction** Define locale/device matrix, cover dynamic errors and help, consistent keyboard/assistive interactions and fallback. Multilingual synthetic speech and task usability checks, qualified review of medical terminology.

### GAP-021 — Notification availability, status and user control

**Category** Reliability, incorrect/incomplete behavior. **Severity** High. **Confidence** High source, actual device delivery unverified.

- `backend/server.js:391–408` exposes secret scheduler route, starts 15-second in-process drain. Sleeps/serverless lifetime can delay due jobs until expiry. `notification-jobs.js:43–115` records FCM result `accepted` and inbox `pushStatus`, never establishes physical display. UI permission/test and status should reflect this. Some patterns scheduled only on app/check-in events, no continuous monitoring.
- Active background worker CDN import and app config cannot establish delivery from build alone. In-app notification query default policy offline, bounded list. User read/dismiss checked before claim, not necessarily during send. T queue/worker mock tests pass but cannot establish physical delivery.
- **Affected** FE-027–030, 045, 049. WF-07, WF-08. **Direction** Explicit scheduler availability policy, consent/user controls, accepted vs delivered/read semantics, fallback inbox and expiry, device-test plan with synthetic reminders and server asleep.

### GAP-022 — Push token, retry and retention lifecycle

**Category** Reliability/privacy/scalability. **Severity** High. **Confidence** High source, conditional runtime impact.

- `webPush.ts:14–25`, `auth.ts:logout` await unregister before sign-out, failed network/HTTP can prevent logout. Register maps token to UID and preferred token using origin. Unregister (`server.js:329–337`) only deletes owner doc while global owner/preference remains. Shared-device permission, stale token and subsequent switching need testing. `notificationControls`, `pushTokenOwners`, terminal jobs retained unless explicit lifecycle cleanup. Repeated drains/cooldown and client dedupe states have separate semantics.
- Worker lease expires in 2 minutes. Process crash after FCM accepted before recording state can resend. Client tag and server deterministic IDs reduce duplicates but do not prove exactly-once display. In-flight deletion/schedule changes can race send. `notification-jobs.js` due results include terminal sentinel, no TTL cleanup observed.
- **Affected** FE-002, 027–030, 040–041. WF-07, WF-10. **Direction** Define logout/revoke/preferred-device behavior, consistent state reconciliation, generic content and retention/cleanup. Test multi-device/account change, unauthorized/mismatched token, lease-expiry after acceptance, denied permission and delete during send.

### GAP-023 — Chat fallback, history and context lifecycle

**Category** Incomplete functionality, privacy, reliability. **Severity** High. **Confidence** High source.

- `routes/app/assistant.tsx:100–189` stores chat page state, creates/updates sessions/messages. Session creation/user message persistence occurs before `runAgent` for nonemergency. If Firestore unavailable, route may show error before deterministic fallback. `handleClearChat` clears local state, not stored prior sessions. `useSessions/useMessages` have no active route consumers. User has no demonstrated history retrieval or session-specific delete path (whole wipe clears sessions).
- Agent prefetches latest check-in for emergency, reads health-profile/context and model prompts. User privacy/retention and distinction live vs stored chat unclear. Stored turn/trace metadata partial, related IDs report-specific. Refetch on edits not enough if old chat context persists.
- **Affected** FE-005, 031–032, 034–036, 039–040. WF-06, WF-10. **Direction** Define chat persistence/history and retention, fallback independent from nonessential persistence, sensitive context minimization and explicit missing/cached data, verify offline without Firestore and corrected/deleted source context.

### GAP-024 — Bounded agent limitations and action audit/confirmation

**Category** Reliability/medical safety/security, incomplete action observability. **Severity** High. **Confidence** High source for behavior. Model misuse unverified.

- `agent.ts:10–11,654–708` max five iterations and elapsed check between calls. Individual request deadlines and tool reads may exceed total desired time. `:708–747` numeric grounding only report intent, plain text model output accepted when no structured action. Sanitizer (`:902–921`) filters XML/raw actions/markers, not a clinical verifier. T structured action tests validate schemas rather than full adverse model behavior.
- `assistant.tsx:195–219` confirmation passes current UID and operationId to tool, appends result in memory and clears pending. No persisted action receipt or query invalidation here. Pending doesn't explicitly bind original UID/session, no visible revalidation at confirm time beyond tool checks. `agent.ts:794–815` proposal comes from model message, validateAction checks structured args but display and execution could diverge. Existing idempotent createFromAction is useful.
- **Affected** FE-025, 031–033, 035–036, 048. WF-06. **Direction** Hard execution deadline, authoritative confirmed action args/UID binding, record outcomes and invalidate relevant data, robust answer/source safety and safe trace. Test crafted model actions/search (GAP-019), contradictory descriptions, stale account/turn, confirm elapsed scheduling, repeated/failed confirmation and missing/incorrect evidence.

### GAP-025 — Support workflow inconsistency and status linkage

**Category** Incomplete functionality, usability, reliability. **Severity** Medium. **Confidence** High source.

- `routes/app/support.tsx:60–105` direct request creates owner record and calls forwarding API, invalidates `["support"]` while query uses `["supportRequests",uid]`. List shows status badges (`:185–209`) without close/cancel control, `updateSupportRequest` unused. `agent/tools.ts:482–507` confirmed tool creates owner request only, no email/ticket dispatch. No staff operator workflow or central/owner status sync verified. README requires basic lifecycle without pretending actual support exists.
- **Affected** FE-033, 037–038, 040. WF-06, WF-10. **Direction** Agree purpose/roles for support vs accountability, unify submission/status, consent and honest receipt, separate support from urgent medical direction, test owner-only state transition and failure/retry. Security boundary GAP-003 separately high.

### GAP-026 — Free-tier and hosting assumptions

**Category** Architecture, scalability, availability, cost. **Severity** High. **Confidence** High design observation. Actual cost/uptime unverified.

- Original README forbids paid backend/continuous execution/Cloud Functions, current `server.js` interval and external process-due depend on active host. Vercel adapter `api/index.js` skips listening but module interval remains. Render guides exist, actual hosted schedule unverified. Product cannot promise steady background alerts without execution capacity.
- `ai-capacity.js` reserves fixed user/provider buckets, router defaults daily/monthly plus borrowed headroom. Byte-length estimate and defaults are ceilings, not actual provider cost/availability. Firestore job/control/usage/ticket persistence, repeated query/pattern evaluation and global record retention may consume read/write/storage. No measured workload/cost capacity or retention schedule.
- **Affected** FE-029, 035, 045, 049. WF-06, WF-07. **Direction** Confirm real hosting model, scheduler policy, quotas/provider terms and expected usage, measure synthetic workload and explicit degraded behavior. Keep no continuous AI monitoring commitment. No change to live deployment in analysis.

### GAP-027 — Export, deletion coverage and backup/recovery promises

**Category** Privacy, missing functionality, data integrity. **Severity** High. **Confidence** High source.

- `settings.tsx:158–212` exports JSON profile, healthProfile, latest 500 check-ins, default 50 reports/goals. Missing nested results, canonical records, chats/assessments/guidance/support/inbox, completeness/version or import/restore. `reports.map(...fileRef:undefined)` model uses `localFileId`, so local identifier remains (no raw blob included). Current export not a complete backup.
- `repositories.ts:756–819` health wipe skips profiles/root/deviceTokens, global support tickets, notification controls/token owners, AI usage, browser folder/cache/other-device blobs. Cancels jobs/schedule first, multiple non-atomic deletes. `deleteUserDocuments` unused and catches failures. Settings promises account deletion and every record, lifecycle scope not defined. Sensitive exported/downloaded copies outside app control.
- **Affected** FE-004–005, 017, 020, 025, 027–031, 038–041. WF-10. **Direction** Agree data retention, access/export, scope distinction between health wipe/account delete and local copies, paginated versioned export and restore decision, safe authenticated deletion with verified complete results/retry. T previous report model-based delete evidence insufficient for all stores. GAP-001 handles destructive ordering.

### GAP-028 — Offline shell, cache and resource/performance limits

**Category** Reliability/performance/accessibility/compatibility. **Severity** Medium (high if promised essential offline path unavailable). **Confidence** High source and prior build warnings. Actual device performance unverified.

- `public/sw.js` importScripts Firebase CDN at evaluation, precaches shell/icons only, runtime network-first GET cache except API/models and indiscriminate other cache deletion on activate. Route-split chunks, 3D models, workers may not be available after cold offline. Default `useGoals`, `useReports`, `useNotifications` Query network policy differs from check-in/records. No cache capacity/expiry or explicit cached coverage indication. Actual offline shell refresh and PWA install/update not established by receipt tests.
- Same-commit prior `npm run build` succeeded with chunks >500 kB (dashboard/button approximately 707/698 kB uncompressed bundle output) and ineffective dynamic import. Three.js, PDF.js/WASM and OCR memory are optional heavy operations, cleanup code exists but physical-device profiling unverified. Full lint flagged formatting and Fast Refresh warnings. No accessibility audit or measured performance SLA.
- **Affected** FE-001, 008, 011, 017–018, 021, 024, 035, 044–045, 048–050. WF-02, WF-03, WF-08. **Direction** First define supported offline paths, cache version/allowlist/bounds and session privacy, then measure bundle/route load, memory, latency/accessibility on agreed devices. Test cold/warm offline, upgrade, missing CDN and route assets, renderer/PDF disposal.

### GAP-029 — Divergent documentation, legacy implementations and dependency/config overlap

**Category** Architecture/maintainability/documentation inconsistency. **Severity** Medium. **Confidence** High source inventory. Unused dependency/removal decisions need reachability proof.

- Original README claims only thin backend while current Express has many privileged APIs and operational collections. AI priorities/hosting and schema differ from original. Old track and voice QA reports, release-ready report and docs quick-mode removal predate branch. `HealthGuardian-AI-Adaptive-v2-Architecture.md` is effectively one line. `docs/Firebasekeys.js` and worker web SDK config duplicate configuration source (no private key marker observed in config doc. No values reproduced). Rules and index deployment config not authoritative (GAP-005). Historical logs/results and screenshots risk staleness, preserve evidence with clarity.
- Standalone old `components/CheckinComposer.tsx`, `services/ai/providers.server.ts` plus frontend provider abstractions, `agent.ts` V1 and unused query/CRUD/cache helpers coexist, old messaging worker and test-push API retained. Local/server document reconstruction duplication may be necessary for offline fallback but algorithms can drift. Root npm/Bun locks, backend `file:..`, overlapping dependencies, many 3D asset copies merit reachability/provenance and license review. No confirmed obsolete dependency removed or vulnerability claimed.
- **Affected** FE-035, 042–050. Future maintenance and release workflows. **Direction** Consolidate baseline documentation with links/versions, trace active imports/tests/build/deploy configuration, distinguish fallback from unreachable code, verify license/dependency use before simplifying. Track config names without values. Do not rely on old certifications.

### GAP-030 — Evidence gaps and quality gate

**Category** Testing deficiencies, maintainability, documentation. **Severity** High. **Confidence** High observed test/build scope.

- Baseline has 39 backend test scripts plus tracking suite. 13 local suites passed in Phase 0 (see 01). Several e2e-labeled tests are synthetic/mock/source checks, and older reports' release certification predates branch. No new live tests were run. Production config, deployed rules/indexes, real auth/permission transitions, end-to-end transaction/recovery, multi-account/provider failure, real devices, accessibility, clinical content and cost need verification. Existing scripts contain mixed live/mocked tests and root all-tests scripts may perform side effects, requiring isolation review.
- Same-commit prior full lint had 90 Prettier errors, 11 warnings, 11 changed JS/TS files clean, TypeScript/build passed. No verified CI quality gate or repeatable isolated full-stack fixture harness across all features. User success metrics or actual usage evidence not established.
- **Affected** All features, especially FE-047–050. All workflows. **Direction** Requirements-to-tests coverage matrix in Phase 1, isolated fixtures and emulator/auth/rules/queue integration, separate local vs live checks, repeatable type/lint/build and device/accessibility/clinical review. Establish release evidence at particular commit.

## 3. Coverage matrix by analysis category

| Required category | Representative IDs |
|---|---|
| Missing functionality | GAP-008, 014, 017, 025, 027 |
| Incomplete functionality | GAP-007–012, 016, 017, 021, 023–025 |
| Incorrect behavior | GAP-001, 003–006, 009, 012–013, 017 |
| Data integrity | GAP-001, 004, 007–010, 012–017, 027 |
| Security and privacy risks | GAP-002–003, 005–006, 015, 019, 022–023, 027 |
| Usability | GAP-007–008, 011, 014, 016–021, 025, 027–028 |
| Accessibility | GAP-020, 028 |
| Reliability | GAP-004, 006, 009–013, 015, 021–024, 026, 028 |
| Performance | GAP-014, 026, 028 |
| Architectural | GAP-005, 010, 012–013, 026, 029 |
| Maintainability | GAP-024, 028–030 |
| Documentation inconsistencies | GAP-005, 020, 027, 029–030 |
| Testing deficiencies | GAP-005, 018, 020–022, 028, 030 |

## 4. Order of investigation in future phases

Protect data ownership and deletion first (GAP-001–006, 015, 027). Clarify day and verified-data integrity next (GAP-008–014), since analysis and downstream actions depend on these. Requirements for safety, consent and recurring routines must resolve GAP-016–019, 021–025. Platform availability, costs and quality gates constrain all subsequent priorities (GAP-020, 026, 028–030). This order is an analysis dependency rationale, not an authorized implementation plan. Actual requirement priorities, medical review, migration and tests belong to later phases.
