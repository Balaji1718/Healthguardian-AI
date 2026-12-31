# HealthGuardian AI product requirements document

## 1. Document control and authority

| Item | Value |
|---|---|
| Phase | 1 — Requirements Engineering |
| Implementation baseline | `review/tracking-reliability` at `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b` |
| Baseline acceptance | Phase 0 independently reviewed and accepted by the project owner |
| Requirements status | **Phase 1 Formal Closure Baseline** — Product decisions `Q-001`–`Q-016` approved by Product Owner ([16](16-Approved-Product-Decisions.md)); detailed technical parameters & provisional targets remain open for Phase 2–6 resolution |
| Sources | All eight Phase 0 documents, original README requirements, project report requirements as captured in Phase 0, existing source/test evidence, Phase 1 instructions, and Product Owner decisions `Q-001`–`Q-016` |
| Scope boundary | Requirements, necessity evaluation, traceability, and approved product decisions. Phase 2 (System Design), Phase 3 (Implementation Planning), Phase 4 (Implementation), Phase 5 (Verification and Validation), and Phase 6 (Deployment and Maintenance) are outside this phase. |

This document defines product intent and expected outcomes. The detailed, testable requirement catalogue is [08 — Software requirements specification](08-Software-Requirements-Specification.md). The disposition of every existing capability is in [09](09-Feature-Necessity-Evaluation.md). [10](10-Requirements-Traceability-Matrix.md) provides the authoritative mapping to the implementation baseline, tests and gaps. [14](14-Technical-Decision-Register.md) captures technical decisions and [16](16-Approved-Product-Decisions.md) records the 16 owner-approved product decisions and remaining open policy details. The Phase 0 documents preserve the accepted description of the existing application.

### Requirement evidence and approval

| Tag | Meaning |
|---|---|
| U | Explicit direction from the project owner in the master SDLC prompt or Phase 1 instructions. |
| D | Reconstructed from the original README, project report and documented product workflows (Phase 0 01/02). |
| I | Inferred from the observed implementation, a documented user need or a gap. The rationale and confidence are recorded. Proposed details require product confirmation. |
| O / T / H | Observed source, executed synthetic/mock test, historical report or existing test from Phase 0. Establish current behavior/evidence scope only. |

U establishes the owner's stated direction, especially personal tracking, flexible routines, long-term progress, ownership and safety. D requirements preserve the documented product intent subject to review. I requirements propose a solution-independent behavioral contract with a defined validation path. Numerical targets and unresolved options are explicitly marked proposed. Acceptance of Phase 0 is evidence for the baseline. It does not confer independent approval of the new detailed requirements.

## 2. Product definition

**HealthGuardian AI is a personal preventive-health and wellness workspace.** It enables individuals to reliably record and correct health and lifestyle observations they choose, maintain personally meaningful routines, understand longitudinal changes, manage verified measurements from medical reports, and obtain bounded, evidence-linked explanations and reminders. The person remains the owner and decision-maker. A daily tracker, personal history, routine/goal progress and user-controlled records must remain useful when AI is unavailable.

### Problem to solve

Individuals managing their health may have scattered medical reports, isolated measurements, inconsistent routine tracking and difficulty interpreting gradual change. A fixed check-in form imposes unnecessary data entry for some users while excluding personally relevant observations for others. A successful product lets someone choose what matters, record it without false precision, see progress over months or years, correct mistakes and retrieve or remove their data. Optional assistance should reduce effort and improve understanding without compromising ownership or presenting unsupported conclusions.

### Product objectives and priority

Preserve OBJ-01–OBJ-06 from the accepted baseline. Objective ranking is a proposed dependency-informed prioritization inspired by the owner's explicit safety and tracking directions. Safety and privacy apply to every enabled capability regardless of its value tier.

| ID | Objective and reason | User value and outcome | Priority/dependency |
|---|---|---|---|
| OBJ-01 | Personal ownership and trust | Owner can discover, control, correct, export and delete their information. Shared device or failed authorization cannot expose or destroy it. | P0 foundation, prerequisite for all personalized features. |
| OBJ-02 | Frictionless accurate recording | User can configure their own measurements, record today or past observations, and know whether each change is accepted or confirmed. | P0 for correctness, P1 for complete capture/customization. Depends on OBJ-01. |
| OBJ-03 | Meaningful longitudinal awareness | User sees reliable changes over selected time ranges, evidence, gaps and verified reports. | P1 core, P0 for evidence integrity/safety. Depends on OBJ-02 and report verification. |
| OBJ-04 | Sustainable routine and action | User defines routines suited to their lifestyle, records adherence and reviews explainable period progress. Optional reminders support user choices. | P1 core, reminder extensions dependent on reliable data and consent. |
| OBJ-05 | Safe explanations and care guidance | User understands source, uncertainty and appropriate next steps. Model proposals, if offered, require confirmation. | P0 safety boundary for all features, P2 contextual AI assistance after core record is trustworthy. |
| OBJ-06 | Accessible, dependable low-cost experience | Core journeys work in supported browsers/languages, degrade truthfully and can be maintained within approved budgets. | P0 reliability/security gates, P1 usability/compatibility, P2 optional refinements. |

### Primary users and user needs

The primary actor is an individual managing their own preventive-health and wellness record. Different needs below are contexts of use, rather than asserted demographic segments. Product usage frequencies and persona preferences are unmeasured. Maintainer/support roles are separate operational actors, with restricted access and no presumed clinical role.

| ID | Need | Objective(s) | Priority | Source and confidence |
|---|---|---|---|---|
| UN-001 | Sign in, recover my account and know its records are separate from other people's records. | OBJ-01 | P0 | D identity and ownership, O auth and repository. High. |
| UN-002 | Know what data is stored, shared, exported or erased. Control account, device and deletion scope. | OBJ-01 | P0 | U, D privacy, O lifecycle gaps. High. |
| UN-003 | Record only the measurements I know, quickly and without depending on a model. | OBJ-02 | P1 | D daily capture, U personal tracking. High. |
| UN-004 | Choose my personal measurements and configure their units, labels, visibility and recording cadence. | OBJ-02 | P1 | U explicit configurable tracking, I detailed interaction. High need, details proposed. |
| UN-005 | Define flexible lifestyle routines and goals, record completion or a meaningful quantity and understand per-period progress. | OBJ-04 | P1 | U explicit flexible routines, D goals, O aggregate gaps. High. |
| UN-006 | Correct, intentionally clear or annotate my observations and see trustworthy confirmation and provenance. | OBJ-02, OBJ-03 | P0 | D edit/verification, O partial writes/derived records. High. |
| UN-007 | Track progress over long periods, filter by time or measure, and distinguish incomplete data, skipped events and zero. | OBJ-03 | P1 | U explicit long-term progress, D history/trend, O bounds. High. |
| UN-008 | Keep documents and verify their result values and source, even when extraction is imperfect. | OBJ-03, OBJ-01 | P1 (P0 trust) | D reports, O verification/data paths. High. |
| UN-009 | Understand trends and coverage with evidence, without treating missing data or a score as clinical evidence. | OBJ-03, OBJ-05 | P1 (P0 safety) | D deterministic insights, O evidence risks. High. |
| UN-010 | Choose helpful reminders, understand what was delivered and disable them without losing the tracker. | OBJ-04 | P2 | D notifications, I availability and device policy. High need, timing details unresolved. |
| UN-011 | Ask questions or use assisted capture while controlling what is shared and what action is taken. | OBJ-05, OBJ-02 | P2 (P0 trust) | D bounded AI and capture modes, O tools/providers. High scope, use frequency unknown. |
| UN-012 | Receive clear safety boundaries and appropriate care direction, particularly when the system is uncertain or unavailable. | OBJ-05 | P0 | U medical safety priority, D medical boundary, O safety gaps. High. |
| UN-013 | Navigate and capture/read records in an accessible supported device/language experience. | OBJ-06 | P1 | D PWA/English Tamil Hindi, O capability constraints. High need. |
| UN-014 | Know whether data is cached, saved, pending, failed or incomplete and recover from interruption. | OBJ-06, OBJ-02 | P0/P1 | D offline/errors, O tracking branch and PWA gaps. High. |
| UN-015 | Maintain a reliable, testable, cost-bounded product with private configuration and clear service limitations. | OBJ-06 | P0/P1 | D free-tier, U reliability, O build and service boundaries. High. |
| UN-016 | Report a product problem or request accountability help and understand the actual support status. | OBJ-06 | P2 | D support, O issue receipt paths. Medium until operator confirmed. |
| UN-017 | Learn the application safely and optionally explore an illustrative example without risking personal information. | OBJ-06, OBJ-01 | P2/P3 (P0 isolation) | D guide, O UI/demo, I adoption benefit not measured. |

## 3. Prioritized product scope

| Tier | Meaning and inclusion |
|---|---|
| P0 — mandatory foundation and release gate | Prevent destructive data loss, cross-account access, unauthorized actions, unsafe medical claims, unreviewed trusted results, credential leaks and dishonest state. A failing P0 path may be made unavailable with a clear safe fallback until it meets its requirements. This is an acceptance condition, not permission to change the running app. |
| P1 — essential product | Direct configurable tracking (`Q-002`, `Q-003`), historical correction, source-consistent records, long-term date/metric trends, flexible routine/goal logging and period progress (`Q-004`), report intake/manual verification (`Q-008`), personal data export, backup and restoration (`Q-005`/`Q-006` Option C), essential accessible multilingual core (`en`/`ta`/`hi`, `Q-001`), offline recovery on trusted devices (`Q-007`). |
| P2 — supporting | Assisted text/file capture and helpful preview, local and consented remote OCR (`Q-008`, `Q-009`), personalized context, in-app and best-effort consented reminders (`Q-011`), persistent contextual assistant and verified actions (`Q-012`), provider fallback, specialist-category guidance (disabled until qualified clinical review `Q-010`), integrated support (`Q-014`). Prioritize only once P0/P1 dependencies are met. |
| P3 — optional or deferred | Voice polish, persistent connected folder, 3D anatomy, external web search, adaptive push, and sample exploration (`Q-015`). Preserve existing useful capabilities without removing them simply because deferred; fix or safely gate any unsafe paths before exposure. |

The user-facing release decision is based on complete user journeys, not the count of feature surfaces. Detailed feature decisions in [09](09-Feature-Necessity-Evaluation.md) are individual recommendations and do not authorize source removal.

### Core experience — configurable personal tracking (UN-003, UN-004, UN-006, UN-007)

1. Choose what to track from the existing documented wellness categories (sleep, hydration, activity, nutrition quality, weight, wellbeing, symptoms, selected vitals, notes) and personal definitions. Personal tracking may differ across users without requiring every field each day.
2. Personal tracking definitions specify a stable identity, label, description (optional), value kind, unit where applicable, active/archived state and permitted values. Initial proposed value kinds are number/quantity, duration, yes/no, rating with explicit scale, categorical selection and text/notes. The value kinds and number limits require usability validation. Clinical measures need a reviewed unit/validation contract, and custom metrics do not automatically become clinically interpreted biomarkers.
3. The user can capture, edit a selected historical date, exclude unchanged fields, explicitly clear a wrong reading and keep known zeros. The date, occurrence where meaningful, unit/source and verification context remain visible. Support multiple readings when the selected measure requires them. Legacy one-day summaries remain attributable and must not be silently converted into made-up occurrences.
4. A person can hide/archive a tracker without losing past history. Definition changes that would render older measurements incomparable (for example incompatible unit or scale) must preserve the historical meaning. Explicit destructive deletion is a separate, confirmed action.
5. A confirmable save yields a coherent record and a precise durable/pending/confirmed/error status. Unknown or failed reads have separate meanings. Consistent confirmed data feeds history, routines, interpretation, reports and authorized assistant tools.

### Core experience — flexible routines and long-term progress (UN-005, UN-007, UN-010)

1. The person defines a routine with a name, intended outcome, applicable period or recurrence, start and optional end date, target kind (completion, count, duration, quantity or an explicitly supported reading target), unit and comparator when applicable. Record routine completion or actual value and optional note. Routine completion and underlying health observations may be related, but each retains its purpose and provenance.
2. Proposed initial frequency set comprises daily, selected days of week, weekly, monthly and one-time. A recurring routine uses explicit calendar dates and chosen timezone. Rolling intervals or custom recurrence can be considered after user validation. The UI must show the exact period, scheduled occurrences, progress denominator, measured values and unknown/skipped status.
3. Users can pause, resume, archive, revise future recurrence, and correct prior occurrence outcomes. Missed or skipped occurrences are not fabricated achievements. Historical completed periods preserve their defined schedule/target, with a corrected status when evidence changes. Avoid retrospective reinterpretation from later configuration changes. No autonomous medication or treatment reminders that create a clinical instruction.
4. Progress views can explore day, week, month, year and user-selected ranges and retrieve older data via pagination or equivalent. The proposed validation dataset covers at least five years of daily records, varied routine frequencies and sparse measures. No silent latest-N limit, averaging incompatible units, or interpreting no reading as zero. Provide a readable table/list equivalent for chart information, period coverage and definition changes.
5. User can select a goal, routine or tracker and see meaningful outputs such as recorded count/expected count, known-value sum or mean when appropriate, trend direction and coverage, completion status and source references. Inferred analytics must expose the rule and window, and use a qualified domain-reviewed rule set only where it could imply health interpretation.

### Supporting experience — report handling, backup and safe explanations

Users can attach a supported digital, scanned, or mixed-content PDF or image (`Q-008`) or manually capture structured results with source context. Extraction produces candidates only. Explicit confirmation makes user-verified records available for history and analysis, with correction/re-verification and removal propagated consistently. Raw files remain device-local unless the user explicitly consents to automatic medical document backup (`Q-006`, `Q-009`). Versioned export, import/restoration, and manual/automatic backup (`Q-005`/`Q-006` Option C) must preserve schema compatibility without silently selecting paid cloud storage or assuming unlimited retention. Optional report text transfer, voice, web search, and conversational capture require purpose-specific revocable consent (`Q-009`). A bounded assistant uses relevant, authorized and minimized context, supports multiple sessions with search/rename/delete and temporary sessions (`Q-012`), separates known evidence from estimates and unsupported information, and never modifies/deletes health records or silently creates goals/reminders/support. Medical safety and emergency direction are independent of external AI availability, and **unreviewed clinical interpretations (medically significant scores, thresholds, specialist suggestions, and anatomical interpretations) remain disabled until qualified medical review (`Q-010`)**. No clinical advice, diagnosis, treatment modification or medical-device certification is claimed.

## 4. Core workflows and outcome contracts

| Workflow | User action | Required observable result |
|---|---|---|
| WF-01 | Register/sign in and start recording | Exactly one owner identity context, correctly initialized profile, first selected data persisted or clearly pending. Failed bootstrap can retry without duplicate account data. |
| WF-02 | Configure a tracker, record manual or reviewed assisted input and open history | Selected values, date/source/unit survive, absent values preserved, explicit zero retained. Historical results remain accessible. |
| WF-03 | Add report, inspect candidate and verify | Local source availability known, no unverified result in trusted analysis, verified transaction consistent, failed/draft processing recoverable. |
| WF-04 | Review recorded/verified information | Current measurements/trend/coverage, explainable deterministic calculation plus uncertainty, no unsupported clinical conclusion. |
| WF-05 | Set a routine or period goal and record progress | Recurrence/target/unit/window/denominator explicit, correction and skip semantics correct, completed status recomputable. |
| WF-06 | Request contextual assistance and approve an action | Relevant permitted data only, evidence and fallback understandable, zero actions executed before exact confirmation, duplicate submission idempotent. |
| WF-07 | Choose reminder and delivery preference | Schedule and consent known, inbox and device status distinct, no new sends after effective cancellation, clear provider failure/expiry. |
| WF-08 | Open supported warmed offline app, record and reconnect | Accepted local write recoverable under documented storage conditions, pending vs server-confirmed explicit, duplicate-free reconciliation and follow-up. |
| WF-09 | Correct prior measurements, goal/routine outcomes or verified report | Consistent source-linked views and progress after correction, stale result not treated as current, explicit conflict state if needed. |
| WF-10 | Export, selectively remove data, clear sample, or delete account | Readable scope and counts, authorized deletion only, demo isolation and no personal writes before reauthentication, honest residual/local-device boundary. |

## 5. Success measures

These proposed quantitative targets are acceptance-planning baselines, not claims about existing usage or medical validity. Measurements use consented synthetic or isolated user research tasks, with no identifying health content in telemetry. Criteria essential for safe release are absolute invariants. Other targets may be adjusted in Q-013 after measurement. Technical NFRs in [08](08-Software-Requirements-Specification.md) specify profiles and methods.

| Measure | Proposed acceptance target | Measurement and rationale | Objective |
|---|---|---|---|
| M-01 Account/data isolation | Zero cross-owner access or writes in the defined two-account + unauthenticated matrix. Zero out-of-scope records changed in destructive scenarios. | Compare seeded record counts, hashes and access decisions for each owner/role, wrong-password, demo clear and interruption cases. Loss/unauthorized access is unacceptable. | OBJ-01 |
| M-02 Check-in accuracy | 100% expected values/source/unit/date in deterministic fixtures, including zero, omitted, explicit clear and edit, no duplicate on retries. | Execute synthetic workflow fixtures, compare source/derived data, verify confirmation and rollback. | OBJ-02 |
| M-03 Capture effort | At least 9/10 representative task participants complete a two-metric manual record unaided within 60 s from a warmed signed-in dashboard. 100% completion in scripted functional paths. | Small usability study target (proposed, not statistically representative). Distinguish manual app time from network delay, record error rate. | OBJ-02, OBJ-06 |
| M-04 Long-term data completeness | 100% expected rows returned across all pages and date ranges in five years of synthetic logs including old verified records. | Reconcile query/export counts, range boundaries and display with seeded dataset. Five years demonstrates removal of current fixed cap and practical scale, not a retention maximum. | OBJ-03 |
| M-05 Routine progress integrity | 100% match to published period/target fixture outcomes including missing/skip, month/weekly boundaries, pause and corrections. | Fixed calendar/timezone fixtures and stored target version. User sees formula, raw counts and completion. | OBJ-04 |
| M-06 Verified evidence and safe outputs | Zero unverified/deleted sample rows included as current trusted evidence, zero unsupported diagnosis or medication changes in the approved safety corpus. | Grounded synthetic report/assistant/adverse-context fixtures and qualified safety review. Passing corpus cannot certify medical accuracy in general. | OBJ-03, OBJ-05 |
| M-07 Stated confirmations | Zero false server confirmation in simulated disconnect, permission denial, rejection or conflicting revision cases. 100% accepted operations recover or reach explicit actionable outcome within tested recovery conditions. | Isolated emulator and browser close/reload/reconnect/duplicate tests with forced failures. | OBJ-02, OBJ-06 |
| M-08 Reminder control | Zero new dispatches from disabled/cancelled schedules after acknowledged cancellation, zero sensitive lockscreen details. Measure acceptance and actual displayed delivery independently. | Mock durable queue + supported real device permission/revocation matrix. No exact push latency guarantee until host is chosen. | OBJ-04, OBJ-01 |
| M-09 Accessibility and localization | All essential journeys pass agreed keyboard/assistive, mobile and language test matrix in English, Tamil and Hindi. Zero raw translation keys on tested screens. | Manual assistive technology and locale fixture review, including safety messaging. | OBJ-06 |
| M-10 Operational sustainability | No request beyond configured resource/spending ceiling under synthetic concurrent load. Core manual capture usable when AI and optional integrations are down. | Budget reserve audit and request counters; provider terms, dollar budget and deployment capacity need confirmation. | OBJ-06, OBJ-02 |

## 6. Constraints, scope exclusions and dependencies

- Browser-first responsive installable PWA and existing Firebase project are historically documented constraints (DEC-004). Keep useful domain/data functionality and compatibility. Phase 2 evaluates technology choices after requirements. Raw report files remain device-local (DEC-005). Existing structured data must be preservable across future changes and a user should be able to see old records or a clear incompatibility state.
- Existing project intends free-tier/low-cost operation with no paid Firebase infrastructure, always-on autonomous health monitoring or paid medical API. Hosting, scheduler and provider limits are not verified. Define work within approved resource ceilings and permit honest degraded behavior.
- No clinical diagnosis, medication prescribing/adjustment, therapeutic recommendations, clinician console, appointment marketplace, insurance/employer access, hidden surveillance, wearable or continuous GPS monitoring. No automatic medical-score interpretation of user-defined metrics. Clinical content and regional obligation require qualified review before enabled.
- Owner data and consent remain primary. Browser privacy/device permissions, network availability, OCR suitability, remote provider policy, account verification and storage space are real execution constraints. No feature is allowed to imply confirmed persistence or delivery without evidence.
- Use synthetic validation with explicit source evidence. Phase 1 documents target behavior, not runtime proof. Prior test claims and the source baseline remain distinct from future integration acceptance.

## 7. Approved product decisions and remaining open details

The Product Owner has approved selections for all 16 product questions (`Q-001`–`Q-016`), documented in full in [16 — Approved Product Decisions](16-Approved-Product-Decisions.md) alongside the expanded `Q-005` data lifecycle matrix and `Q-006` backup/restoration matrix. Selecting a high-level option does **not** pre-approve specific technical parameters (retention durations, backup encryption/quotas, cloud cost feasibility, calibrated performance numbers, or clinical sign-off); those remain open for resolution in their designated SDLC phases (`Phase 2`–`Phase 6`).

| Question | Approved Selection | Summary of Approved Direction | Remaining Open Details (Resolution Stage) |
|---|---|---|---|
| Q-001 | Option A | Adults 18+, individual ownership, `en`/`ta`/`hi`, no family/caregiver/minor profiles. | Clinical-term localization audit (Phase 5). |
| Q-002 | Option A | 6 value kinds, custom labels/units/archiving, multi-reading where appropriate, no auto clinical interpretation. | Default catalogue & multi-reading schema (Phase 2). |
| Q-003 | Option A | Preserve date/timezone, historical edits, no future health observations, future routines allowed, explicit conflicts. | Backdating bound & conflict UI (Phase 2). |
| Q-004 | Option A | Daily/weekdays/weekly/monthly/one-time, finite plans (e.g. 90-day), pause/skip/reschedule, idempotent recompute. | Period-boundary edge-case schema (Phase 2). |
| Q-005 | Option C | Ownership, export, reauth-first delete, demo isolation + advanced backup/recovery coordination. | Exact retention/TTLs, deletion scope & cost limits (Phase 2 / Phase 6). |
| Q-006 | Option C | Versioned export, import/restore, manual/auto backup & auto medical document backup; no silent paid storage. | Encryption, quotas, conflict preview & free-tier feasibility (Phase 2). |
| Q-007 | Option A | Trusted offline persistence vs. shared-device restriction; explicit recovery/discard before unsynced removal. | Trusted-device opt-in & queue quota UX (Phase 2). |
| Q-008 | Option A | Digital/scanned/mixed PDFs + JPG/PNG/WebP; local OCR + consented external; mandatory verification; draft recovery. | Provisional 15 MiB / 20-page mobile perf validation (Phase 2 / Phase 5). |
| Q-009 | Option A | Separate revocable consent (AI/voice/OCR/search), data minimization, vetted provider allowlist, exclude sensitive custom data by default. | Provider allowlist & retention audit (Phase 2 / Phase 6). |
| Q-010 | Option A | Deterministic evidence/uncertainty; unreviewed clinical scores/thresholds/specialist/anatomy disabled until medical review. | Qualified clinical review sign-off (Phase 2 / Phase 5). |
| Q-011 | Option A | Schedules, quiet hours, persistent inbox, best-effort push, snooze/dismiss/cancel, lockscreen-safe, no real-time SLA. | Free-tier scheduler feasibility & quiet-hours TZ (Phase 2 / Phase 6). |
| Q-012 | Option A | Multi-session, search/rename/delete, configurable retention, temporary sessions, confirmed actions, no record mutation. | Default retention & search bounds (Phase 2). |
| Q-013 | Option A | Prioritize Windows & Android; responsive; on-demand heavy assets; `en`/`ta`/`hi`; calibrated provisional budgets. | Device/network benchmark calibration (Phase 2 / Phase 5). |
| Q-014 | Option A | Authenticated owner-bound support, bug/feature/feedback, consented email, status history, honest availability disclosure. | Operator staffing & ticket TTL (Phase 2 / Phase 6). |
| Q-015 | Option A | Preserve existing useful capabilities (don't delete deferred P3s); P0→P3 priority; fix/gate unsafe paths first. | P3 promotion & value gates (Phase 3 / Phase 5). |
| Q-016 | Option A | Privacy policy/terms, jurisdiction review, WCAG 2.1 AA target, accessible chart/3D alternatives, pre-release clinical/legal review. | Legal/privacy sign-off & WCAG 2.1 AA audit (Phase 5 / Phase 6). |

## 8. Readiness criteria for Phase 2 (System Design)

Phase 1 is formally closed for requirements engineering, and **Phase 2 — System Design** may now proceed using this PRD, [08 — Software Requirements Specification](08-Software-Requirements-Specification.md), [09 — Feature Necessity Evaluation](09-Feature-Necessity-Evaluation.md), [10 — Requirements Traceability Matrix](10-Requirements-Traceability-Matrix.md), [14 — Technical Decision Register](14-Technical-Decision-Register.md), and [16 — Approved Product Decisions](16-Approved-Product-Decisions.md) as its authoritative baseline. Phase 2 design must respect all P0 safety/ownership gates, evaluate backup/retention feasibility without silently introducing paid cloud dependencies, and leave unreviewed clinical interpretations disabled until qualified medical review. Subsequent SDLC phases follow the agreed structure: Phase 2 (System Design), Phase 3 (Implementation Planning), Phase 4 (Implementation), Phase 5 (Verification and Validation), and Phase 6 (Deployment and Maintenance).
