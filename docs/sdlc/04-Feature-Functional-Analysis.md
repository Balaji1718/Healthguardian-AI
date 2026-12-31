# Feature functional analysis and end-to-end workflows

## Method

Baseline `0dc3e7b`. Feature IDs, implementation paths, dependencies and evidence are defined in [03](03-Feature-Inventory.md). Each analysis below covers the intended user problem and value, triggers and inputs, validation and processing, persistence and presentation, downstream consumers, success and exception/absence/offline/external-service paths, changes/deletion and privacy, followed by a concrete verification scenario. `D` means documented intent, `O` observed behavior, `I` inferred expectation (usually high confidence where it directly follows the documented user need). Proposed tests describe verification still needed. The test selection already executed is in [01](01-Existing-System-Analysis.md). Expected behavior is reconstructed for discussion and does not establish Phase 1 requirements. For read-only features, editing or deleting the underlying data should affect subsequent reads. No additional data lifecycle is implied.

## Identity and profiles

### FE-001 — Landing, navigation and application shell

- **Purpose/value (D/I).** A visitor needs a clear entry and signed-in user needs orientation, safe navigation and recovery. Measure successful route entry and task discovery without dead ends.
- **Trigger and inputs.** Visit URL, select landing action/navigation item, auth/config readiness, viewport and network state. Validate recognized routes and authenticated identity. The root provides router/query context and app layout redirects unauthenticated users. Shell uses responsive navigation, offline/loading states.
- **Outputs and data.** Render landing/auth/authorized route and navigation, query context, error/not-found or setup notice. State in memory and browser preferences. Downstream every app feature. No direct health write.
- **Lifecycle and safety.** Missing config or auth should show setup/login. Offline page depends on hydrated shell/cache. Sign-out and account change must remove prior user's visible data. Loading, unknown path, inaccessible routes and responsive controls need predictable feedback. Test guest deep link, invalid route, login return, logout and offline refresh with two synthetic accounts. GAP-004, 020, 028.

### FE-002 — Registration, login, session and logout

- **Purpose/value (D).** A personal record needs authenticated ownership. Measure successful registration/login/logout and zero cross-account access.
- **Trigger/inputs.** Register email, display name, password or log in email/password. Valid email, minimum eight-character password, name bounds. Firebase Authentication creates/validates UID. Browser local persistence attempted. `ensureUserRoot` initializes root and two profiles via separate writes, updates activity on existing root. Logout attempts token deregistration before Firebase sign-out.
- **Outputs/data.** Auth session, root UID/email/display/status/role/timestamps, profile defaults and empty health lists, app redirect. Auth owns credentials. Firestore holds owner docs. FE-004/005 and all domain features consume UID.
- **Lifecycle/safety.** Empty/invalid credentials and failed network should leave recoverable auth state. Interrupted first registration can leave a root without profiles. Offline session may use cached state, fresh sign-in needs network. Sign-out clears React Query in shell, not all persistent or origin-scoped state. Test failure at each initialization write, existing account login, two-account switch, revoke/deny, retry and token unregister failure. GAP-004, 005, 022.

### FE-003 — Email OTP password recovery

- **Purpose/value (D/I).** User who forgot password needs secure recovery with understandable steps and no account disclosure. Measure valid recovery completion and rejection of expired/reused/guessed codes.
- **Trigger/inputs.** Enter email, 6-digit OTP, then new password/reset token. Normalize email, validate format and length, cooldown 60 s, max five attempts, 10-minute OTP and reset session. Hash with salt and random token, same initial response for missing account.
- **Outputs/data.** Process-local maps retain email/UID/hash/expiry/IP, server dispatches email with Resend, successful Admin Auth password update and UI response. No Firestore password. Settings exposes reset request plus auth screen recovery workflow.
- **Lifecycle/safety.** No offline recovery. Maps disappear after process restart/instance hop, delivery failure still produces success response. Missing Admin can simulate a user and missing key can log a code. Password update failure consumes reset token, expired maps only cleaned when revisited. Validate tests in isolated fake auth/mail, restart/multiple instances, no production OTP logging, failed delivery, excessive requests from different emails and token reuse. GAP-006.

### FE-004 — Personal profile/preferences

- **Purpose/value (D).** User sets identity and display context so records and summaries make sense. Measure valid profile persistence and preference consistency.
- **Trigger/inputs.** Settings load/save, names, optional gender/height, language, timezone. Zod string bounds and height range. Profile saved by merge to `profile/main`, timestamps. Language stored separately by selector. Model also includes birth date, absent from the inspected form.
- **Outputs/data.** Saved fields, success/error toast and invalidated profile query. Assistant can use selected fields, users' daily labels reflect device-local time. Profile may be missing after failed setup. Fields default blank, local language persists.
- **Lifecycle/safety.** Edit should preserve omitted fields and validate timezone/language. Current form only subset and date semantics not connected consistently. Offline writes may wait for Firebase. Remote account deletion should remove profile, separate from Auth. Test invalid/blank height, timezone change, omitted fields, profile on new account and privacy deletion. GAP-004, 007, 008.

### FE-005 — Health profile

- **Purpose/value (D).** User records relevant personal context voluntarily, with medical information user-controlled. Measure correct editing and consented use.
- **Trigger/inputs.** Settings form optional comma-separated conditions/allergies/family history/medications, blood group, emergency notes. Normalize lists (trim/drop blanks), schema checks strings/notes. Model includes optional baseline and health preferences. On save `healthPreferences: {}` is sent.
- **Outputs/data.** Owner health profile updated, assistant read tool selected context, profile view. User-provided medication context remains user controlled. No observed clinician editing role.
- **Lifecycle/safety.** Missing values remain empty. Failed write should preserve last server state. Offline Firebase writes can wait. No model dependency to edit. The save can clear stored preferences and whole-profile deletion coverage must be clarified. Test editing empty vs retained lists, optional preference preservation, AI tool context minimization and no AI writes, wipe/account deletion. GAP-007, 019, 027.

## Capture and records

### FE-006 — Direct quick/manual check-in

- **Purpose/value (D).** Record optional measurements quickly without extraction. Measure completion time, number of interactions and accurate zero/unknown handling.
- **Trigger/inputs.** Quick Check-in action opens `CaptureReview` for today's local date, optional sleep, water, exercise/type, food, weight, wellbeing, BP pair, glucose/unit/context, notes, symptoms/tags/observations. Schema defines numeric bounds, strings and optionality. General route has existing-day prefill, but Quick Check-in explicitly resets to fresh partial today, and manual date selection is absent.
- **Outputs/data.** Editable current day review and explicit confirm. FE-012 generates patch, FE-013 writes daily/canonical metrics. No AI API dependency for direct entry. Downstream charts/goal/risk use records.
- **Lifecycle/safety.** Blank fields should not become zero or delete stored values. Missing entries should be editable, errors clear, offline queued if supported. Date correction/historical selection and explicit remove absent from direct review. Test empty day, explicit zero, partial edit, previously measured value, invalid BP pair/unit, date change, provider blocked, offline save. GAP-008–010.

### FE-007 — Conversational capture

- **Purpose/value (D).** Convert natural-language daily descriptions into reviewable structured facts to reduce effort. Measure extraction coverage, edit rate and false-value rate against synthetic input.
- **Trigger/inputs.** Typed text, optional locale. Nonempty text, request schema/validation, interpretation orchestrator with rules and provider routing. Candidate date, measurements, symptoms, observations, notes, confidence and ambiguity labels, emergency signal. Source text is untrusted.
- **Outputs/data.** Review state in memory, nothing trusted until user confirms. The request sends text to backend, which may pass text/context to providers. FE-012/013 persist selected source and provenance. FE-036 gates urgent text.
- **Lifecycle/safety.** Provider error may use deterministic parsing. No backend connectivity leaves text capture unavailable, direct entry still possible. Reject ambiguity/unsupported values, avoid inheriting old date/fields, user can edit or cancel before saving. Verify missing/noisy/multi-language text, contradictory numbers, provider outage, injection, same-day partial update, disclosure. GAP-009, 019, 020.

### FE-008 — Voice capture and transcript improvement

- **Purpose/value (D).** Reduce typing and support users who prefer speech, measure successful editable transcript capture and capture-to-review latency on supported devices.
- **Trigger/inputs.** Microphone action, browser permission/recognizer, audio, spoken language. Pause/resume/stop/cancel, text edits. SpeechRecognition and waveform use browser audio. Transcript correction may call backend. Browser support and recognition language are capability constraints.
- **Outputs/data.** Transcript and extraction input, confidence/ambiguity review, user-approved check-in. No dedicated persistent audio store observed. Browser speech service may process audio externally. Backend receives transcript for improvement/extraction.
- **Lifecycle/safety.** Permission denial, unsupported browser, network loss or partial transcript should allow typing/direct entry. Pause/dispose resources. User correction should preserve original meaning. Verify physical-device mic lifecycle, mixed-language numbers, privacy notice, denied/offline modes, no hidden recording. Actual device outcomes remain unverified. GAP-019, 020, 028.

### FE-009 — Device file/camera daily capture

- **Purpose/value (D/I).** Reuse existing locally available measurements without transcription. Measure correctly reviewed extraction and avoidance of file confusion.
- **Trigger/inputs.** File picker/camera, PDF/PNG/JPEG/WebP, nonzero size ≤15 MiB. Browser OCR reads text and sends text via extraction API with document-input marker. Empty/unreadable text leaves user at composer with manual guidance.
- **Outputs/data.** Candidate check-in with filename/page hints and review, source OCR/file import, canonical day only on confirmation. No automatic medical report verification. Raw selected file is local during this flow. FE-012/013 consume.
- **Lifecycle/safety.** Unsupported, large, unreadable or encrypted file should fail clearly. Scanned PDF text-layer limitations and remote text transfer apply. User can edit/exclude. Cancel discards draft. Test synthetic image/digital PDF/scanned PDF, missing value units, date/route changes, same input retry and remote failure. GAP-009, 011, 019.

### FE-010 — Connected health folder

- **Purpose/value (D/I).** Revisit a user-authorized health folder and select new/changed documents, avoiding repetitive picking. Measure explicit consent and correct discovery without cross-user access.
- **Trigger/inputs.** Connect supported directory via File System Access API, read-only permission, persisted handle, filename/size/modified metadata, supported extensions and search/filter/pagination/selection. Scan and classify document. Import selected files to check-in or direct user toward Reports.
- **Outputs/data.** File list/new indicators, preview and extracted text. Local IndexedDB handle/filename metadata, no automatic cloud upload of entire directory. Selected import uses OCR and extraction server as relevant. FE-009, 011, 012 consume.
- **Lifecycle/safety.** Unsupported browsers need picker fallback. Denied/revoked permission needs explicit reconnect. Global handle key and file metadata are origin-based, shared across app accounts if browser permission remains. Disconnect clears handle/metadata, logout/deletion do not necessarily do so. Test two synthetic users on same browser, permission revoke, changed/duplicate filename, selection/multi-file semantics, disconnect, offline. GAP-002, 019, 020.

### FE-011 — Local file preview

- **Purpose/value (I high).** See document before import, reduce wrong-file selection. Measure correct preview/selection and resource cleanup.
- **Trigger/inputs.** Click thumbnail/list entry. File handle yields blob, type determines image/PDF preview, pagination/zoom and navigation controls. File permission needed, PDF parser/worker may fail.
- **Outputs/data.** On-device visual preview/thumbnail, modal state and object URLs. No separate persistent health write. Imports are explicit, FE-010/009.
- **Lifecycle/safety.** Missing/removed/revoked file and unsupported format show fallback. Close or switch releases URLs/tasks. Preview can work offline if file/worker available. Folder ownership issue inherits FE-010. Test repeated open/close, malformed PDF, restricted folder, keyboard/focus and low-memory device. GAP-002, 028.

### FE-012 — Capture review and correction

- **Purpose/value (D).** User sees and selects exactly what will be recorded. Measure confirmation of correct values, exclusion preservation and reduction of accidental overwrites.
- **Trigger/inputs.** Direct or extracted candidate, date, optional edits, include toggles, source/ambiguity confidence. `CaptureReview` edits values and `reviewPatch` includes only selected non-null scalars, paired BP, glucose context, nonempty lists and notes. Route validates candidate with `checkinSchema` before write. Observations marked confirmed.
- **Outputs/data.** Review cards and structured partial patch. Existing date entry preserved for absent fields, source/verification metadata on submitted day. FE-013 handles storage and notifications/analysis follow.
- **Lifecycle/safety.** Exclusion intentionally preserves existing readings, zero survives. Empty patch blocked. Explicit deletion has no clear path. Lists replace wholesale, date change/prefill and source metadata can conflict. Offline manual review possible. External extraction failure shouldn't block direct review. Test zero, exclude, empty array, glucose context, pair completeness, cross-date stale values, remove/undo user semantics. GAP-008–010, 012.

### FE-013 — Atomic save and pending confirmation

- **Purpose/value (D/I).** User must know whether data is locally accepted or server-confirmed. Measure atomic consistency, duplicate count and recovery.
- **Trigger/inputs.** Confirm partial patch, UID, local date, random write ID. `commitDay` merges day and deterministic metric writes in one batch. `submitCheckin` races accepted matching local listener against commit. `trackCheckin` stores latest receipt per UID/day in sessionStorage, shell `observeCheckin` waits for no pending and server snapshot matching token.
- **Outputs/data.** Daily and linked measurement docs, pending badge, success/error toast. Server-confirmed follow-up fills missing creation time, recalc goals and alerts, invalidates queries. No second raw health log in receipts.
- **Lifecycle/safety.** Local acceptance not guaranteed when persistence unavailable. Rollback/supersede produces unconfirmed notice. Same-tab reload supported with cache/app shell. Closing tab can lose receipt/follow-up, concurrent edits merge per Firestore semantics. Old save path used by sample bypasses receipt. Verify actual two-tab emulator, denied write, partition/reconnect/reload/closure, deterministic IDs, receipt ownership and goal rebuild. GAP-010, 012, 017.

### FE-014 — Canonical health records

- **Purpose/value (D).** Unified longitudinal source for charts, verified results and tools. Measure one stable record per source reading and correct source/unit/date/verification.
- **Trigger/inputs.** Check-in batch or verified report transaction. Scalars missing skip, explicit null/NaN deletes metric. Deterministic day+metric ID. Report uses report ID+row index and preserves numeric or textual value, unit/reference range/flag and page. Source metadata.
- **Outputs/data.** `healthRecords` in Firestore, check-in and report documents coexist. Consumers history, agent, score and anatomy. Verified lab lookup filters canonical report records by verification flag.
- **Lifecycle/safety.** Partial day updates correct selected metrics, but metadata is day-level. Report deletion best effort, query failure can look empty, old data may lack derived records. Offline cache may be incomplete. Verify failure/retry, legacy backfill need, edit/delete propagation, source collision and compound query indexes. GAP-012–014.

### FE-015 — History and longitudinal visualization

- **Purpose/value (D).** Understand past behavior and measurement changes, distinguish source and missing/zero. Measure trend/chart agreement with stored data and completeness of requested time range.
- **Trigger/inputs.** User opens History, selects daily metric or biomarker, page. Queries latest 120 daily and 200 general records. Maps dates, excludes missing, normalizes glucose and filters verified lab records. Mixed labs units suppress graph.
- **Outputs/data.** Daily chart/table with source context, 30 rows per page, biomarker list/series from recent records. No writes. Cached queries and chart state.
- **Lifecycle/safety.** Loading/error retry states. Offline cached rows may omit history. Limit does not retrieve older pages, general records crowd lab results. Edits/deletes should refresh with correct values. Verify 91-row paging and >120 days, mixed units, explicit zeros/unknown, selective correction/rollback and no data leakage. GAP-013, 014.

## Medical reports

### FE-016 — Report intake and metadata

- **Purpose/value (D).** Organize medical documents and initiate safe extraction with metadata. Measure completed intake and recoverable failure.
- **Trigger/inputs.** Add title/type/date (required), optional lab and file. File MIME/size validation and Zod metadata. Save local blob first, create processing metadata with local ID, OCR then update status/omission/source details.
- **Outputs/data.** Metadata in owner reports, raw file in IndexedDB/memory, extraction progress and candidate UI. FE-017–019. No trusted measurement until confirm.
- **Lifecycle/safety.** Initial blob cleanup on create failure attempted. Failure after metadata leaves failed report. Candidate state lost on reload, no clear resume. Offline metadata commit may wait. File available only on own device. Tests corrupt/scanned/unsupported, no IDB quota, network fail at each step, reload pending, privacy of metadata. GAP-011, 012, 015.

### FE-017 — On-device document storage

- **Purpose/value (D).** Retain raw medical files under user control, avoid remote raw blob upload. Measure persistence, deletion and account isolation.
- **Trigger/inputs.** Save/get/list/delete blob by UID and generated local ID. Valid file checked before save. `healthguardian-local` IndexedDB v2 documents store, fallback memory Map on unavailability/write failure. UID checked for get/list.
- **Outputs/data.** Local ID in report metadata, file/blob/name/size/timestamps locally. Reports preview/download, folder store separate. No sync/backup of raw blob.
- **Lifecycle/safety.** Memory fallback can silently lose file after reload. Delete uses ID without owner guard in helper and best-effort catches, bulk removal filters owner. Other devices cannot retrieve blob. System should explain. Test IDB unavailable/quota, reload, account switch, wrong UID/ID, delete failure, origin storage eviction. GAP-002, 015, 027.

### FE-018 — OCR, semantic extraction and grounding

- **Purpose/value (D).** Convert readable lab tables to editable candidate values preserving text, unit, reference, page and uncertainty. Measure precision/recall and false grounded values on synthetic documents.
- **Trigger/inputs.** PDF/image blob, optional report metadata/remote checkbox. PDF.js extracts embedded text, Tesseract images (English), deterministic parser and local source matching. Optional remote sends page text/meta for semantic reconstruction, validates/grounds candidates and uses local fallback.
- **Outputs/data.** Candidate rows/sections/ambiguity/omission warnings and extraction source, OCR status in report metadata. Raw blob remains local, candidate state until confirm. FE-019 consumes.
- **Lifecycle/safety.** Without text layer scanned PDFs yield empty placeholder, layout reconstruction loses line geometry, partial unreadable pages/unsupported languages require manual correction. Offline local heuristics can operate when dependencies cached. Remote unavailable fallback. Remote page text/lab metadata sensitive, default opt-in flag false on Reports. Test missing/qualitative/censored values, multi-page mismatched unit/ref, hallucination, scanned mixed-mode, remote denial/offline. GAP-011, 019.

### FE-019 — Human verification and canonical sync

- **Purpose/value (D).** Trust only user-confirmed extracted medical data for downstream summaries. Measure verified-row consistency, unverified exclusion, correction integrity.
- **Trigger/inputs.** Review candidates with editable values/unit/reference/page/flag, acceptance/rejection, manual addition. On confirm build `MedicalResult` with verification true/time and computed flag if unspecified. Transaction reads report, rejects unverified rows, writes indexed rows and matching canonical records, marks verified.
- **Outputs/data.** Report/results/healthRecords stored atomically, summary/toasts and invalidated caches. Numeric and textual values retained. FE-014, 015, 022, 024, 032 consume.
- **Lifecycle/safety.** Transaction needs network, repeated confirmation of already-verified report returns early. No verified correction workflow. Unverified drafts not recoverable through persistence. Some invalidation keys don't match verified query. Test actual emulator transaction failure/idempotency, mixed qualitative values, unsafe references, re-edit, deselect, immediate dashboard refresh and rejected candidates. GAP-012, 013.

### FE-020 — Report history, local original and deletion

- **Purpose/value (D).** Revisit trusted results and original evidence, remove outdated records if desired. Measure availability status and complete referential removal.
- **Trigger/inputs.** Reports list, click open local or view verified values, select remove. `listReports` limited latest 50. Local lookup checks UID. Open object URL/new window/download fallback. Deletion results then report then canonical records best effort.
- **Outputs/data.** Metadata/verification badge, rows, local file or missing-on-device message. Delete may remove blob and owner report. Related metrics should disappear. FE-015, 022, 024, 032 affected.
- **Lifecycle/safety.** Other devices lack raw document, local eviction cannot recover. Network failure between independent deletes leaves inconsistent source/derived records. Current invalidation only reports. Test >50 reports, reload pending, open another-device metadata, partial deletion, retry, cache refresh and account ownership. GAP-012–015, 027.

## Dashboard and intelligence

### FE-021 — Dashboard overview

- **Purpose/value (D).** Answer today status, meaningful changes and goals, with shortcuts. Measure comprehension, task completion and timely refresh after recording.
- **Trigger/inputs.** Navigate signed-in dashboard. `useAnalysis` check-ins/labs, goals, local date, derived evidence, newest readings. Render overview, anatomy, pattern/goal actions and sample banner. Trigger pattern/adaptive notification evaluation.
- **Outputs/data.** Derived cards, latest entries, general score, body view, completed/active goals, routes to detail. No independent health record apart from explicitly selected actions. Data in Query cache.
- **Lifecycle/safety.** Missing/sparse evidence must be displayed distinctly. Cached results may stale after report changes, optional 3D failure shouldn't block primary tasks. Offline state conditional on cache. Test empty/readings/partial data, confirmed and rollback check-ins, deleted verified result, low-power/mobile and keyboard. GAP-013, 016, 018, 028.

### FE-022 — Deterministic risk patterns, score and saved assessment

- **Purpose/value (D).** Provide explainable preventive indicators using recorded evidence and reproducible rules, with no clinical diagnosis. Measure deterministic agreement, coverage and understanding of uncertainty.
- **Trigger/inputs.** Recent daily rows and user-verified canonical results, rule thresholds, unit normalization. `detectPatterns`, `calculateHealthScore`, `buildAssessments`. Risk view allows explicit save of assessments, creates specialty suggestion where applicable.
- **Outputs/data.** Pattern severity/factors/score, explanatory cards and optional persisted assessment version, source IDs and specialist guidance. Consumers dashboard, anatomy, agent. AI may explain but arithmetic is local.
- **Lifecycle/safety.** Missing readings should remain missing. Verified query errors can masquerade as empty. Saved assessments append, not automatically revised/deleted when source changes. Assessments use check-in IDs even for patterns influenced by lab data. Validate known fixtures, units, missing/limited evidence, source provenance, correction and stale saved history. Clinical interpretation requires domain review. GAP-013, 016, 018.

### FE-023 — Adaptive personal baseline and context

- **Purpose/value (D/I).** Compare user with their own history and show trend/deviation with evidence confidence. Measure stable window calculations and correct sparse-data handling.
- **Trigger/inputs.** Recent historical check-ins, per-metric values/date, configured windows and thresholds, glucose normalization. Calculate baseline, trend, confidence, deviation/context. Distinguish absolute safeguards from relative patterns as implemented in engine.
- **Outputs/data.** In-memory `AdaptiveMetricEvidence` used by risk cards, agent and adaptive alerts. No separate baseline store. Values are derived from bounded queries.
- **Lifecycle/safety.** Insufficient/irregular/out-of-order data should lower confidence or stay unknown. Offline cache may not include full windows, no AI needed. Source edits should recalc and pending values should be labeled. Verify fixed synthetic dates, unit conversion, trend/no-data, stale inputs, conflicting logs and data-coverage indicators. GAP-013, 016, 018.

### FE-024 — Anatomical visualization

- **Purpose/value (D/I).** Convey supported health context interactively, with explicitly unknown regions. Measure correct evidence-to-region mapping, understandability and interaction accessibility.
- **Trigger/inputs.** Dashboard derived check-ins, verified labs and patterns. Region selection, camera/layers and WebGL availability. Mapping produces status/evidence per semantic region. Three.js loads combined GLB/Draco, controls selection and rendering, 2D fallback.
- **Outputs/data.** Colored/neutral body, region info panel and evidence with non-diagnostic messaging. Interactive state in memory, assets shipped statically. No health writes. Consumers user and dashboard.
- **Lifecycle/safety.** No readings means `NO_DATA`, not healthy. Unknown region/asset missing or WebGL failure fallback. Offline model download not guaranteed. Changes should update colors/evidence after data refresh. Region-to-organ implications require validation. Test known/glucose mixed-unit/no-data fixtures (T 21), visual/touch/keyboard, low-memory/offline, text equivalent and clinical language review. GAP-018, 028.

## Goals and reminders

### FE-025 — Goal management

- **Purpose/value (D).** User chooses realistic targets and follows progress. Measure valid goal creation and understanding of units/frequency, reliable completion controls.
- **Trigger/inputs.** Goals or dashboard action, title/type/target/unit/frequency/start/optional target date/description, or confirmed agent proposal. Schema bounds strings/number but many domain combinations remain flexible. Persist status/progress, manual complete/delete, optional local auto-remove preference.
- **Outputs/data.** `goals` documents and goal cards/progress. FE-026 updates, agent reads. No provider needed for direct management.
- **Lifecycle/safety.** Invalid/missing targets need actionable errors. Offline writes may wait. Change/reset/paused/cancelled and repeated periods need consistent UI/business meaning. Deletion alters progress visibility. User shouldn't lose goals accidentally. Test each metric/unit/frequency, target zero, date bounds, reopen/retry, complete/auto-remove and confirmation. GAP-017, 024.

### FE-026 — Deterministic progress

- **Purpose/value (D).** Correctly reflect progress toward the selected period/target from confirmed daily records. Measure arithmetic against fixtures and correction accuracy.
- **Trigger/inputs.** Save/confirmation invokes `syncCheckinToGoals`. Active goals, check-in date and values. Today and six preceding local calendar days for weekly. Daily updates use current day, weekly water/exercise sum, measured sleep average, consistency count, weight comparison.
- **Outputs/data.** `progressValue`, completed status if threshold met, visible dashboard/goals. Source query bounded, goal updates sequential, errors logged. Consumers notifications and assistant.
- **Lifecycle/safety.** Missing values skip relevant update, zero valid. Old dates/future excluded in branch. Monthly/other frequency uses current value (consistency uses recent week), start/end/reset and completed-goal corrections not modeled. Lost receipt can skip follow-up. Offline parent pending inhibits authoritative update except legacy path. Test window boundaries, correction/removal after completion, monthly, prior/future dates, concurrency/retry. GAP-010, 017.

### FE-027 — In-app notification inbox

- **Purpose/value (D).** User can inspect actionable reminders even when device push denied. Measure inbox state/retry and predictable read/dismiss.
- **Trigger/inputs.** Open notifications or shell badge, query owner recent notifications, permission info, mark read/dismiss and settings/test actions. Notification type/category/priority/status and message/timestamps.
- **Outputs/data.** Inbox, unread count and state transitions stored under UID. Query invalidation and toast. Push accepted state distinct from actual user-visible alert through separate `pushStatus` server field.
- **Lifecycle/safety.** Denied permission leaves inbox usable. Offline query cache conditional. Read/dismiss must prevent stale scheduled deliveries when possible, status should convey acceptance/retry vs seen. Sensitive detail should be minimized. Test denied/no device, inbox-only, duplicate event, read/dismiss before send, reload and foreground/background delivery. GAP-021, 022.

### FE-028 — Web notification permission and FCM registration

- **Purpose/value (D).** Deliver consented reminders to supported browser/PWA. Measure registration correctness and actual notification display, separate from server acknowledgment.
- **Trigger/inputs.** User grants notification permission, browser capabilities, service-worker registration, FCM token and origin. Server compares origin/body and owner token, transactional token ownership moves across accounts. Foreground listener and background message handler show generic notification.
- **Outputs/data.** Token held browser and `U/deviceTokens`, global token owner/preferred token control. Device permission state and user-visible browser alert. App open action goes to inbox. Logout attempts deregistration.
- **Lifecycle/safety.** Unsupported/denied/missing VAPID/admin/network, origin mismatch or expired token should degrade to inbox. Logout/deregister failure and token theft/shared browser require test. Worker hardcoded SDK config and CDN import can diverge from app config or offline. Test actual permission, account change, multi-device/preferred policy, revoked token, FCM receipt and background PWA. GAP-002, 021, 022, 029.

### FE-029 — Durable notification scheduler and delivery

- **Purpose/value (D/I).** Persist opted-in reminder timing and reliable event job handling independent of open page when a backend can run. Measure schedule correctness, accepted/delivered distinctions, retry/dedupe and expiration.
- **Trigger/inputs.** Authenticated reminder time/timezone/enabled or event/title/body/key/category/priority/dueAt. Validate formats/windows and owner. Firestore transaction creates inbox/job with deterministic hash, rate/cooldown. Daily due processing creates job and moves schedule, worker lease/stale/cancel/expiry/retry checks, external authorized process-due or interval drain.
- **Outputs/data.** Global schedules/jobs/control, owner inbox and FCM acceptance metadata. Server can be asleep. Persisted jobs need periodic execution to send. User sees inbox/status.
- **Lifecycle/safety.** No device, retryable provider failure, expired jobs, disable, read/dismiss and account deletion should prevent unwanted send. At-least-once risk if process dies after FCM acceptance before commit. Completed jobs retained. Free-tier scheduler policy unresolved. T VM queue covers many cases. Test real isolated scheduler, timezone/DST, multiple instances, failure during send, retention, physical devices. GAP-021, 022, 026.

### FE-030 — Context-adaptive reminders

- **Purpose/value (D).** Show relevant reminders rather than repetitive generic calls. Measure relevance, opt-out and deduplication.
- **Trigger/inputs.** Dashboard/app load or confirmed check-in, pattern severity and adaptive evidence, stored local dedupe/cooldown. Evaluate meaningful changes, construct generic alerts/event key, enqueue through server, follow-up query refresh.
- **Outputs/data.** In-app notification/job and optional FCM delivery, browser dedupe state. Uses FE-022/023/029. No autonomous continuous AI required.
- **Lifecycle/safety.** No evidence means no alert. Offline server failures may skip dispatch, dedupe timing can suppress later retry, duplicate tabs/inbox race require verification. User correction/deletion should invalidate stale alert context, sensitive info absent from lockscreen. Test sparse evidence, provider denial/export/delete, stable across repeated loads and user preferences. GAP-016, 021, 022.

## Assistant, care guidance and support

### FE-031 — Chat experience and persisted sessions

- **Purpose/value (D).** User asks contextual questions and receives understandable explanations with sources and observable activity. Measure successful conversation, helpfulness and history access.
- **Trigger/inputs.** Typed text or starter, opt-in search flag, active UID, local message history, language. Send creates session if needed, stores user/assistant messages except explicit emergency text gate. Calls V2 agent. Renders markdown, source cards, pending action.
- **Outputs/data.** Owner `agentSessions/messages`, reply and tool activity shown, in-memory chat and turn history. Clear chat resets local state and session ID. Old sessions remain in backend and query hooks exist but are not used in route.
- **Lifecycle/safety.** Offline/network failure can prevent initial session/message write, so deterministic fallback may not be reached. Provider failure toast when fallback produced. History deletion, user switch and conversation retention unclear. Test fallback with and without Firestore, prior session recovery/disclosure, chat clear/abort, sensitive data and language behavior. GAP-019, 023, 024.

### FE-032 — Bounded agent orchestration and read tools

- **Purpose/value (D).** Select only relevant tools to produce grounded answer. Measure correct tool selection, bounded latency, verified data usage and rejection of unsafe actions.
- **Trigger/inputs.** User question, UID from app context, intent, up to six history turns and bounded observation snippets. V2 prechecks recent check-in/emergency, chooses tool via model JSON, validates action, max five iterations/call deadline checks, tool registry reads owner-scoped records, special report number guard and deterministic fallback.
- **Outputs/data.** Final safe-labeled answer, observations/trace/tool status and related IDs, potential pending action. Client query/repository, backend AI requests. Source context may include health details. User-visible trace should avoid sensitive unnecessary detail and internal prompts.
- **Lifecycle/safety.** Invalid actions, unknown tool, malformed model output or timeouts stop/fallback. Some direct model text accepted, numeric guard narrow to report intent. Missing data, cross-user token, injection and edits should produce explicit uncertainty. No clinical certainty. Test current tools with synthetic UID isolation, denied network, malicious tool arguments and report text, response provenance/timeout and deleted source. GAP-019, 023, 024.

### FE-033 — Confirmed assistant writes

- **Purpose/value (D).** Consequential actions initiated conversationally execute only after user sees and confirms proposed intent. Measure confirmation correctness and idempotency.
- **Trigger/inputs.** Validated model JSON proposed create goal/reminder/support, schema for tool arguments, UI pending card, current UID, generated operation ID. User confirm triggers selected tool, repository deterministic ID for operation, separate push event for notification.
- **Outputs/data.** Owner goal, notification or support record and user-visible success/failure response. Pending remains on thrown failure. No hidden autonomous medical write. Agent support tool creates owner request, separate from support route email.
- **Lifecycle/safety.** Cancel/clear/new turn should cancel pending action. Account switch, repeated confirm/retry and completion after timeout need safe behavior. Current confirmation response appended locally, persistence/refresh path less complete than direct route. No provider needed to execute already confirmed action but Firebase/backend required. Test denied/altered args, double click, switch user, partial side effect retry and resulting screen state. GAP-024, 025.

### FE-034 — Optional web search

- **Purpose/value (I high from docs).** Explain general concepts using relevant external sources when user opts in. Measure source accuracy, privacy-safe query and transparent result/error.
- **Trigger/inputs.** Search toggle/starter, tool query string. Backend sanitizes and retrieves configured search results, source cards include title/domain/snippet/URL/date where available. Agent has toggle-dependent tool catalogue.
- **Outputs/data.** Search results sent as bounded tool observation and displayed sources. Assistant answer persisted with chat. Third-party service receives query. No direct medical record mutation.
- **Lifecycle/safety.** Missing key/network/empty or invalid query should warn/fallback, no fabricated source. Sanitization does not guarantee absence of personal health context. Search is network-dependent. Verify disabled toggle enforcement, injected query, identity-containing synthetic phrase, malicious source URL/snippet, timeout and citation association. GAP-019, 023.

### FE-035 — Server AI providers, budget and health

- **Purpose/value (D/I).** Preserve service usefulness under provider outage while controlling cost/quotas. Measure fallback success, bounded latency and aggregate usage against limits.
- **Trigger/inputs.** Authorized AI request task, messages/text/pages/search, config/model and estimated budget. Verify Firebase bearer token, per-user rate reserve, select task-prioritized configured provider, call one at a time with deadline/attempt limit/task budgets, cooldown/error handling. Status routes and admin-only diagnostics.
- **Outputs/data.** Structured completion/error/provider/attempt metadata, Firestore `aiUsage` counters, process-local state. Deterministic fallback handled by callers. Active Express route is canonical gateway. Legacy frontend adapter/server implementations present.
- **Lifecycle/safety.** Missing auth/admin returns 401/503. Quota reject 429. Provider timeout/failure may yield fallback. Server secrets/config remain server role. Generic completion accepts client system messages. Global model use privacy and free-tier ceilings need verification. T mock fallback. Test actual budget transaction/no cross-user, multi-instance deadline, unsupported model/error, no live secrets in log. GAP-019, 026, 029.

### FE-036 — Emergency and medical safety

- **Purpose/value (D).** Direct urgent situations toward professional care and prevent unsafe conclusions or autonomous treatment actions. Measure safe handling of representative synthetic urgent, nonurgent, negated and ambiguous statements, with clinician-reviewed fixtures.
- **Trigger/inputs.** Text/voice extraction, assistant question and sometimes latest check-in. Deterministic keyword/symptom checks, rules and model safety prompts. Review gate and risk/score limits. User language influences emergency text.
- **Outputs/data.** Warning/urgent-care direction and stopping AI route where detected, editable nonurgent values, uncertainty/non-diagnostic messages. No diagnostic record created on emergency gate.
- **Lifecycle/safety.** Rules miss unrecognized phrasing, multilingual context, negation, and direct manual symptoms do not share all gates. Assistant first tries latest check-in read. No guarantee of real-world emergency detection. Offline direct app gate should remain available where implemented. Provider must not be critical to urgent guidance. Validate a safe synthetic multilingual/negated corpus and failure paths with appropriate domain reviewers. GAP-018, 019.

### FE-037 — Specialist-category guidance

- **Purpose/value (D).** Help user decide which type of qualified professional may be relevant to a pattern, without claiming diagnosis or booking care. Measure evidence-linked explanation and user understanding.
- **Trigger/inputs.** Pattern assessment save or assistant tool. Deterministic `suggestSpecialty` inputs patterns, output category/urgency/basis. Risk route creates guidance row on save. Tool computes recommendation from current owner data.
- **Outputs/data.** `specialistGuidance` records with category/reason/urgency/basis/acknowledgement field, assistant can present current suggestion. No observed appointment integration or dedicated guidance list/acknowledgement UI. Source assessment linkage incomplete.
- **Lifecycle/safety.** No relevant evidence should yield no suggestion. Unavailable/uncertain result needs professional context, offline derive from cache only. Repeated saves can duplicate rows, changes should not leave stale current guidance. Test synthetic patterns, no-data, multiple recommendations, repeated save, acknowledgement/user view and medical scope. GAP-016, 018.

### FE-038 — Human support/accountability

- **Purpose/value (D).** User reports bug/question/account issue or requests help and can inspect status. Measure successful receipt, accurate delivery signal and status lifecycle without overstated staffing.
- **Trigger/inputs.** Support type, reason, optional message, priority. Validates strings and length locally, creates owner request, posts user-supplied identity and request ID to server. Server writes central ticket and attempts Resend, separate agent confirmed tool stores owner request.
- **Outputs/data.** Owner request and possibly global `supportTickets`/email to configured recipient, form toast and status cards. Backend uses Admin SDK. Server handler lacks bearer validation. User can expose sensitive content in message.
- **Lifecycle/safety.** Local owner request may succeed while email/central storage fails, UI reports success without response verification. No operator workflow verified. Offline depends on Firebase/network. Current owner list displays status without close/cancel UI. Update helper does not demonstrate central queue status sync/deletion. Test authentication/spoofing with fake server, dual failure/retry/idempotency, consent to transmission, status refresh and operator role. GAP-003, 025, 027.

## Privacy, usability and infrastructure

### FE-039 — Export personal data

- **Purpose/value (D/I).** User can retrieve a portable copy, understand export scope and retain control. Measure record counts and schema fidelity against synthetic source.
- **Trigger/inputs.** Settings export, current UID, profile/health profile query, latest 500 check-ins, 50 reports, 50 goals. Build JSON, browser share if supported or download via object URL.
- **Outputs/data.** Timestamped local JSON containing selected fields. No separate results/healthRecords, messages, assessments, notifications, guidance/support, blob or restore capability. Sharing deliberately crosses app boundary by user choice.
- **Lifecycle/safety.** Unavailable network/cache may produce incomplete data and errors. Explicit scope/progress should prevent misleading completeness. Corrected/deleted data must reflect selected export time. Test >limits, missing fields, cancelled share, offline and sensitive destination choice. GAP-027.

### FE-040 — Delete health data and local documents

- **Purpose/value (D).** User exercises control over personal records with predictable lifecycle. Measure correct collection coverage and absence of residual or unintended data removal.
- **Trigger/inputs.** Confirm wipe in Settings, UID, current bearer token. Call clear-schedules API first. Enumerate/delete owner daily/metrics/risk/goals/notifications/guidance/support. Nested reports/results and agent/messages. Then delete local documents for UID and invalidate queries.
- **Outputs/data.** Deleted collections and local blobs, UI toast, cancelled schedule/jobs. Health profile, root, device/global support/usage/ownership/controls, folder handle, cached/exported files and other-device blobs not covered by this method.
- **Lifecycle/safety.** Individual operations can fail partway, re-run needed. Server unavailable blocks wipe before Firestore, local deletion best effort. No offline all-data delete guarantee. Distinguish authorized wipe vs sample clear. Test isolated multi-collection counts, interrupted operations, missing server, repeated wipe, other UID unaffected. GAP-001, 002, 015, 027.

### FE-041 — Delete account

- **Purpose/value (D).** End account and remove user-owned information with explicit authentication. Measure all-or-defined deletion and ability to recover on wrong password.
- **Trigger/inputs.** Password and confirmation from Settings. Current UID. Current call order deletes health and local data first, then `deleteAccount(password)` reauthenticates and attempts unregister/sign-out-like identity deletion. `deleteUserDocuments` has additional doc deletes but is not called here.
- **Outputs/data.** Firebase Auth deletion on success, navigate landing. Profile/health profile/root and operational records can remain. Wrong password after wipe may leave active account without records.
- **Lifecycle/safety.** Requires online identity verification. Partial failure, stale tokens and orphaned subcollections need explicit lifecycle. Retain user data on failed authorization. Test wrong password, stale session, interruption and retry with synthetic accounts in isolated environment. GAP-001, 027.

### FE-042 — Help guide/onboarding

- **Purpose/value (D).** Explain workflows and safety boundaries to new or returning users. Measure first-check-in completion and guide task comprehension.
- **Trigger/inputs.** NewUserGuidePrompt checks local flag, guide route/contextual help and start tour, current locale. Guide data/translation and 12-step modal.
- **Outputs/data.** Help sections, diagrams, navigation prompts, tour completion/dismiss stored browser-wide. No health writes or provider dependency.
- **Lifecycle/safety.** Offline if bundled shell/route cached, missing locale fallback. Shared browser flag means new account may skip intro. Content can drift as features change. Test tour steps/focus, dismiss/restart, languages, account change and current workflow instructions. GAP-020, 029.

### FE-043 — Localization

- **Purpose/value (D).** Enable English/Tamil/Hindi users to understand interface, data values and messages. Measure translation coverage, formatting consistency and user comprehension.
- **Trigger/inputs.** Language selector, stored browser choice, profile preference, locale dictionary and formatting, speech/assistant language. Translate keys with fallback, dates/numeric/units formatted as applicable.
- **Outputs/data.** Localized UI, language in localStorage and profile field, assistant language instructions and speech detection independent. No health mutation from translation.
- **Lifecycle/safety.** Missing key/hardcoded string, provider language failure, offline dictionary availability. Browser/profile language can diverge, health units must not mistranslate. Test T parity and 309 assertions plus runtime error paths, code-switching, keyboard/RTL irrelevant for current locales, user change and clinical terminology domain review. GAP-007, 020.

### FE-044 — Theme, capability adaptation and accessibility

- **Purpose/value (D).** Support responsive use and optional device capabilities with accessible controls. Measure successful key tasks across screen sizes, keyboard and assistive technology.
- **Trigger/inputs.** Theme choose dark/light/system, media query and browser feature detection (voice/camera/share/WebGL/permissions). Shell and Radix common components use accessible defaults, fallback paths.
- **Outputs/data.** UI theme/appropriate capability controls, localStorage preferences and app display state. No health writes.
- **Lifecycle/safety.** Unsupported device features must have manual alternative. Offline optional resources may be unavailable. Editing preference should persist, account-specific policy unresolved. Test contrast/focus/labels/screen reader, reduced motion, zoom, narrow screens, touch and low-power mode. Static source/primitive use is not an accessibility audit. GAP-020, 028.

### FE-045 — PWA shell/cache and offline behavior

- **Purpose/value (D).** Users can install/open common workflows on intermittent network. Measure warm/cold start and confirmed recovery, explicit data coverage.
- **Trigger/inputs.** Browser manifest/install, production service worker registered on load, app routes GET, online/offline events and persistent Firestore multi-tab cache. Worker precaches shell/icons, network-first caches same-origin GET except API/models. Fallback matches route or index. Check-ins and records use `networkMode: always` with cache reads offline.
- **Outputs/data.** CacheStorage resources, Firestore IndexedDB cached/queued data, app offline banner. Other queries use default React Query network mode, no all-feature offline guarantee. FCM worker imports CDN scripts.
- **Lifecycle/safety.** New chunks may not be cached, cold offline/reload can fail, origin caches unbounded by this code. Activate deletes other cache names. Models skipped. User logout doesn't clear Firestore persistence. Tab receipt limitations FE-013. Test warm/cold/different route builds, offline read baseline/goals/reports, failed CDN, version update, logout on shared device and storage pressure. GAP-002, 010, 021, 028.

### FE-046 — Sample health profile

- **Purpose/value (I).** Allow exploration before recording personal data. Measure clear synthetic provenance and complete sample-only cleanup.
- **Trigger/inputs.** Dashboard sample load from empty state. Current UID, synthetic seven days and one goal. Repeated `saveCheckin` then `createGoal`. Global localStorage sample flag. Clear banner action invokes `deleteAllHealthData(uid)`.
- **Outputs/data.** Synthetic records written with same real daily IDs and `manual`/`user_verified` labels, goal/notification side effects, visible demo banner. Analysis consumes demo as ordinary health data.
- **Lifecycle/safety.** No separate dataset/marker per record. New real entries made during demo can be wiped with sample clear, global flag can cross accounts. Partial failures leave demo mix. No direct offline-safe distinction. Test exclusively mocked adapters, sample+real overlap, account switch, cleanup retaining all non-demo data. GAP-001, 002 (high-priority direct source finding).

### FE-047 — Authorization, data privacy and configuration

- **Purpose/value (D).** Protect user-owned health information and ensure service access follows identity/consent. Measure denied cross-user reads/writes and no unauthorized side effects.
- **Trigger/inputs.** Every Firestore/client request owner UID and auth, AI/notification bearer, optional App Check, backend service credentials from environment. Owner paths and rule reference. Admin SDK bypasses client rules and requires explicit server authorization. Support endpoint is exception.
- **Outputs/data.** Authorized owner data or appropriate denial/errors. Server-only secrets, counters/operational docs. Firebase web configuration has hardcoded duplication in worker, configuration reference doc. No actual values reproduced here.
- **Lifecycle/safety.** Missing/expired auth, revoked account, invalid owner, no App Check/admin and offline cache require safe failure. Rule reference v2 recursive wildcard needs emulator check for root field protection and actual deploy parity. Test synthetic two-account rule matrix, public glob/root roles, spoofed admin requests, repeated logout and cache/consent. GAP-002–006, 019, 029.

### FE-048 — Error handling and observability

- **Purpose/value (D).** Make unavailable/missing/invalid states understandable and allow maintainers to diagnose safely. Measure actionable user feedback and privacy-safe operational signals.
- **Trigger/inputs.** Query/network errors, render exceptions, provider/worker job failures, tool actions. Common states, root error boundary, toast, safe activity panel, provider health endpoints and logs. Some failures deliberately swallowed or transformed to empty/success.
- **Outputs/data.** Retry UI, console/status, selected trace and safe metadata. No centrally verified telemetry/alerts. Avoid raw personal text/tokens in logs. Support/OTP log branches present.
- **Lifecycle/safety.** Offline and external failures should identify pending vs failed vs empty, avoid stack traces. Repeated failure should be observable and retriable, deletion removes pertinent logs according to policy. Test simulated service errors and malformed API responses, error disclosure, false success and retries without duplicates. GAP-003, 006, 013, 024, 028, 029.

### FE-049 — Development, tests, build and deployment

- **Purpose/value (D/I).** Maintain predictable reproducible changes within constrained operations. Measure clean installation/build/checks, test reliability and service availability.
- **Trigger/inputs.** Maintainer npm scripts, lockfiles, environment names/hosting config, Node engine. Build Vite SPA, static distribution, backend server/Vercel rewrites, optional Render host. Tests include mock, source, emulator and live scripts.
- **Outputs/data.** Build artifacts, local/host service, structured test results and reports. Configuration/environment private. Root dev script can stop unrelated local process on selected port, no automatic deployment in phase.
- **Lifecycle/safety.** Installation/build failure, version mismatch, exhausted quota/host asleep and deployment variant require reproducible recovery. Validate clean CI with pinned Node, static asset/routing, all synthetic suites, rules/scheduler and privacy configuration. Previous whole lint errors and chunk warnings noted. GAP-026, 028–030.

### FE-050 — Anatomy asset generation and viewer

- **Purpose/value (I high).** Maintain inspectable, provenance-tracked anatomical model independent of health computations. Measure semantic mesh completeness, model load, rendering quality and reproducibility.
- **Trigger/inputs.** Developer reference images, Python mesh generation/optimization, GLB audits, viewer selects asset and camera presets. Docs describe version/license checks and browser validation. Production uses combined batched model.
- **Outputs/data.** Source/intermediate/final assets and visual QA, semantic node names for FE-024 mapping. No actual personal health data in assets.
- **Lifecycle/safety.** Missing assets/decoders, changes to node IDs, memory/performance or license provenance require review before replacement. Viewer is separate dev app, not a user-health feature. Verify active GLB hash/provenance, hierarchy, mapping, WebGL fallback, size and rights evidence. GAP-018, 028, 029.

## End-to-end workflows (Step 0.5)

Each journey uses the same feature IDs. Success is an expected observable outcome. Final column records actual gaps and planned verification. Explicit failure states require a recoverable user path and safe data boundaries.

| ID / journey | Starting condition and processing stages | Output and dependencies | Failure state and observed gap / verification |
|---|---|---|---|
| WF-01 Registration to first check-in | Visitor FE-001 → FE-002 Firebase sign-up → owner root/profiles → FE-006 enter today's values → FE-012 review → FE-013 local and server confirm → FE-021 overview. | Correct UID, initialized profiles and one day/metric batch. Firebase Auth/Firestore. | Invalid email, network failure during root setup, partial profile, offline receipt, denied write. Test setup interruption and two-user isolation. GAP-004, 005, 010. |
| WF-02 Daily entry to history | FE-006 direct or FE-007/008/009/010 input → FE-012 review → FE-013 batch → FE-014 canonical metrics → FE-015 chart/table. FE-021/022/026/030 refresh after confirmation. | Optional values preserved, same local day, source, known zero, pending/confirmed differentiated. Browser and Firestore, provider only assisted modes. | Date/prefill stale, duplicates, absent/excluded vs cleared, limits and lost receipt. T tracking + actual older-day correction and concurrent emulator. GAP-008–010, 012–014. |
| WF-03 Report to verified measurements | FE-016 validate file + metadata → FE-017 local save → create processing report → FE-018 OCR and optional remote → FE-019 edit/confirm → transactional report/results/records. | Local original, trusted structured fields only after confirmation. Downstream lab history/anatomy/agent/risk. | Bad/scanned file, empty OCR, consent, reload during draft, transaction denial, already verified correction, cache invalidation. T mocked report harness + real transaction/partial failure checks. GAP-011–015, 019. |
| WF-04 Measurements to interpretation | FE-013 or FE-019 records → FE-014 lookup → FE-022 patterns/score and FE-023 baseline → FE-021/024 display and FE-037 specialty suggestions. FE-032 read tools may explain. | Explainable preventive summary grounded in available evidence, distinguish no data and missing units. No AI required for arithmetic. | Query failure masked empty, stale cached labs, unvalidated thresholds, source IDs and uncertain region mappings. Test missing/errors and correction. GAP-013, 016, 018. |
| WF-05 Goal creation to completion | FE-025 form or FE-033 confirm → active goal → FE-013 server-confirmed check-in → FE-026 deterministic period progress → FE-021/025 status. | Measured progress and appropriate completion. Owner goal/check-ins, Firebase. | Bad units/period, backdating, missing readings, monthly/reset/re-open, concurrent updates and recovery. T weekly tests, new period acceptance required. GAP-010, 017. |
| WF-06 Agent interaction and confirmed action | FE-031 question/turn → FE-036 emergency gate → FE-032 intent, tool calls/observations and FE-035 model, FE-034 search if enabled → answer or FE-033 confirmation → owner write. | Contextual reply, source/trace, optional user-approved goal/reminder/support, session messages. | Firestore unavailable before fallback, malformed output, prompt injection, token/quota denial, stale user, action repeated, missing evidence. T mock action/router, isolated account and offline test. GAP-019, 023–025. |
| WF-07 Notification schedule/delivery | FE-027 settings → FE-028 permission/token registration → FE-029 schedule stored → worker claims due schedule/job → FCM acceptance → worker foreground/background displays → app inbox read/dismiss. FE-030 event-based alerts same job mechanism. | Persisted inbox and schedule, controlled optional push, user action. Actual device receipt separate. | Service asleep, revoked token, retry/expiry, duplicate after crash, read/dismiss, denied permission, multiple devices/account change. T job and worker, physical-device/host scheduler needed. GAP-021, 022, 026. |
| WF-08 Offline entry and reconnect | Previously opened/authenticated app FE-045 → FE-006/012 manual entry → FE-013 queued Firestore batch, matching cache acceptance, sessionStorage receipt → reload shell → reconnect matching authoritative snapshot → FE-026/030 follow-up. | Pending indicator with recoverable state, no duplicate day/metric, clear error on rolled back edit. | Cold offline route missing, memory persistence, cache denied, whole tab closed, concurrent edit, user changes. T receipt mocks and H emulator. Full PWA offline/independent tabs test still needed. GAP-010, 028. |
| WF-09 Data correction to refreshed analysis | FE-015 user notices incorrect daily reading or FE-020 wrong report → FE-006/012 day edit or desired report correction → FE-014 derived evidence update → FE-015/021–024/032/026 recompute. | Correct current evidence and trace changes. No stale or duplicate records. | Explicit field removal and verified report correction unavailable, report delete non-atomic, invalidation mismatch, completed goals/old assessments retained. GAP-008, 012, 013, 016, 017. |
| WF-10 Export/privacy/wipe/account deletion | FE-039 export selected records or FE-040 confirm wipe → clear server jobs → delete owner records/nested and local blobs. FE-041 password flow deletes Auth after wipe. FE-047 boundary. | User-controlled readable export and authorized complete deletion per defined scope. | Export limits/restore absent, wrong password after wipe, root/health profile/central tickets/other stored state, partial failure, shared folder. Demo clear uses same wipe. Test only isolated synthetic accounts and verify all stores. GAP-001–003, 015, 027. |

```mermaid
flowchart LR
  A[User intent] --> B{Capture path}
  B --> C[Direct check-in]
  B --> D[Text, voice or file extraction]
  B --> E[Medical report OCR]
  C --> F[Review and confirmation]
  D --> F
  E --> G[Report row verification]
  F --> H[Daily document and metric batch]
  G --> I[Report and canonical record transaction]
  H --> J[History and derived health evidence]
  I --> J
  J --> K[Dashboard and risk context]
  J --> L[Assistant read tools]
  H --> M[Goal and notification evaluation after server confirmation]
  L --> N{User confirms proposed action}
  N --> M
  M --> O[In-app inbox and optional push]
```

The primary product loop depends on trustworthy data and confirmation. UI improvements or additional inputs have limited utility when underlying edit/delete, evidence completeness and ownership are unreliable. This dependency supports a correctness-first sequence during later design and implementation planning.
