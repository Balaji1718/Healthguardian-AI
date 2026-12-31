# Feature necessity evaluation

## 1. Purpose, classification and disposition model

Baseline `0dc3e7b` (`review/tracking-reliability`), **Phase 1 — Requirements Engineering (Formal Closure)**. This document evaluates every capability (`FE-001`–`FE-050`) identified in [03 — Feature Inventory](03-Feature-Inventory.md) and analyzed in [04 — Feature Functional Analysis](04-Feature-Functional-Analysis.md), aligned with [16 — Approved Product Decisions](16-Approved-Product-Decisions.md).

Evaluations are **Phase 1 baselines** grounded in [07 — Product Requirements Document](07-Product-Requirements-Document.md), Phase 0 evidence, and [06 — Current System Gap Analysis](06-Current-System-Gap-Analysis.md). Per `Q-015` (Option A), existing useful capabilities are **preserved** (not removed simply because deferred to P3), while unsafe existing paths must be fixed or safely gated before exposure irrespective of priority. These evaluations do not authorize source code modification, dependency removal, or deployment in Phase 1.

### Classification taxonomy

| Class | Meaning |
|---|---|
| **Core Product Feature** | Directly delivers HealthGuardian AI's primary value proposition: personal ownership, configurable health tracking, flexible routines/goals, long-term progress monitoring, verified medical reports, or deterministic safety/awareness. |
| **Supporting Feature** | Enhances usability, comprehension, or convenience (e.g., assisted input modes, bounded assistant explanations, in-app reminders, onboarding, support) without being strictly required for the core record loop to function. |
| **Technical Infrastructure** | Cross-cutting foundation enabling security, persistence, routing, offline shell, provider routing, observability, or build/test/asset pipelines. |
| **Optional Enhancement** | Non-essential or high-complexity capability whose user value relative to privacy, device, clinical, or maintenance cost is unproven or deferred pending validation. |

### Disposition taxonomy

| Disposition | Meaning |
|---|---|
| **Retain** | Keep existing design and scope with only minor verification or documentation alignment. |
| **Improve** | Keep core design and fix identified functional, integrity, privacy, or reliability gaps. |
| **Simplify** | Narrow scope, remove redundant/over-engineered paths, or reduce operational burden while keeping core intent. |
| **Consolidate** | Merge duplicate or overlapping implementations/paths into a single canonical contract. |
| **Redesign** | Fundamentally rework lifecycle, data model, or safety boundary before release exposure (e.g., `GAP-001A`, `GAP-001B`, `GAP-003`). |
| **Defer** | Hold outside essential P1 release scope; preserve existing code safely gated until P0/P1 foundations and Phase 3/5 promotion gates (`Q-015`) are satisfied. |
| **Remove** | Candidate for deprecation/removal from active product scope (only after Phase 2 reachability/impact verification; per `Q-015`, do not remove deferred capabilities simply because deferred). |

### Priority tiers

- **P0**: Mandatory foundation and release gate (ownership, isolation, destructive lifecycle safety, medical safety boundary).
- **P1**: Essential product scope (direct configurable tracking, historical correction, long-term progress, flexible routines, verified reports, data export/deletion, accessible multilingual core).
- **P2**: Supporting product scope (assisted capture, bounded assistant, reminders, specialist guidance, support).
- **P3**: Optional or deferred scope (voice polish, connected folder, 3D anatomy, external web search, adaptive push, sample demo).

---

## 2. Evaluation summary

### Counts by classification

| Classification | Count | Feature IDs |
|---|---:|---|
| Core Product Feature | 15 | `FE-002`, `FE-004`, `FE-005`, `FE-006`, `FE-012`, `FE-014`, `FE-015`, `FE-016`, `FE-019`, `FE-020`, `FE-021`, `FE-022`, `FE-025`, `FE-026`, `FE-036` |
| Supporting Feature | 17 | `FE-003`, `FE-007`, `FE-009`, `FE-011`, `FE-017`, `FE-018`, `FE-023`, `FE-027`, `FE-031`, `FE-032`, `FE-033`, `FE-037`, `FE-038`, `FE-039`, `FE-040`, `FE-041`, `FE-042` |
| Technical Infrastructure | 11 | `FE-001`, `FE-013`, `FE-028`, `FE-029`, `FE-035`, `FE-043`, `FE-044`, `FE-045`, `FE-047`, `FE-048`, `FE-049` |
| Optional Enhancement | 7 | `FE-008`, `FE-010`, `FE-024`, `FE-030`, `FE-034`, `FE-046`, `FE-050` |
| **Total** | **50** | **`FE-001`–`FE-050`** |

### Counts by disposition

| Disposition | Count | Feature IDs |
|---|---:|---|
| Retain | 1 | `FE-044` |
| Improve | 31 | `FE-001`, `FE-002`, `FE-003`, `FE-004`, `FE-005`, `FE-006`, `FE-007`, `FE-009`, `FE-011`, `FE-012`, `FE-015`, `FE-016`, `FE-017`, `FE-018`, `FE-019`, `FE-020`, `FE-021`, `FE-022`, `FE-023`, `FE-025`, `FE-026`, `FE-027`, `FE-031`, `FE-032`, `FE-033`, `FE-036`, `FE-037`, `FE-039`, `FE-042`, `FE-043`, `FE-045` |
| Simplify | 3 | `FE-029`, `FE-035`, `FE-049` |
| Consolidate | 4 | `FE-013`, `FE-014`, `FE-047`, `FE-048` |
| Redesign | 5 | `FE-038`, `FE-040`, `FE-041`, `FE-046` (plus `FE-028` token/isolation lifecycle) |
| Defer | 6 | `FE-008`, `FE-010`, `FE-024`, `FE-030`, `FE-034`, `FE-050` |
| Remove | 0 | None recommended for immediate removal without Phase 2 reachability proof; legacy *internal* duplicates (`CheckinComposer`, V1 agent, `providers.server.ts`, `firebase-messaging-sw.js`) are consolidation targets within `FE-013`, `FE-032`, `FE-035`, `FE-028`. |
| **Total** | **50** | **`FE-001`–`FE-050`** |

*(Note: `FE-028` is counted under Redesign for its shared-device token ownership and logout decoupling.)*

---

## 3. Individual capability evaluation (`FE-001`–`FE-050`)

### Identity, access and profiles (`FE-001`–`FE-005`)

| ID | Feature | Class | Tier | Disposition | Value & Necessity Rationale | Gaps & Risk | Phase 1–3 Direction |
|---|---|---|---|---|---|---|---|
| **FE-001** | Public landing, navigation and application shell | Technical Infrastructure | P0/P1 | **Improve** | Required entry point, route guard, and responsive navigation shell (`OBJ-06`, `UN-013`). | `GAP-004`, `GAP-020`, `GAP-028` | Enforce clean auth-state gating, accessible navigation landmarks, and honest offline/setup banners. |
| **FE-002** | Account registration, email/password, session/logout | Core Product Feature | P0 | **Improve** | Essential for personal ownership and strict account isolation (`OBJ-01`, `UN-001`). | `GAP-002`, `GAP-004`, `GAP-005`, `GAP-022` | Make `ensureUserRoot` idempotent/atomic; decouple logout from blocking push-token network calls; clear origin/user state on sign-out. |
| **FE-003** | OTP password recovery | Supporting Feature | P0/P1 | **Improve** | Necessary self-service recovery (`UN-001`), but current in-memory implementation fails across restarts/instances. | `GAP-006` | Fail closed when Admin Auth or email service is unconfigured; move OTP/reset state out of process-local Maps; remove OTP logging. |
| **FE-004** | Personal profile/preferences | Core Product Feature | P1 | **Improve** | Establishes identity, language, and timezone context for daily keys and summaries (`OBJ-02`, `UN-004`). | `GAP-007`, `GAP-008` | Align UI fields with model; unify language/timezone source of truth; preserve omitted fields on merge. |
| **FE-005** | Health profile | Core Product Feature | P1 | **Improve** | Stores user-controlled conditions, allergies, medications, and emergency notes (`OBJ-01`, `UN-002`). | `GAP-007`, `GAP-019`, `GAP-027` | Stop overwriting `healthPreferences` with `{}`; include in explicit wipe/export scope; minimize context sent to AI. |

### Capture and longitudinal record (`FE-006`–`FE-015`)

| ID | Feature | Class | Tier | Disposition | Value & Necessity Rationale | Gaps & Risk | Phase 1–3 Direction |
|---|---|---|---|---|---|---|---|
| **FE-006** | Direct quick/manual check-in | Core Product Feature | P1 | **Improve** | Primary AI-independent recording path (`OBJ-02`, `UN-003`, `UN-004`). Must support configurable personal trackers. | `GAP-008`, `GAP-009`, `GAP-010`, `GAP-018` | Add configurable tracker definitions (`FR-008`), historical date selection/editing (`FR-010`), explicit field clearing (`FR-011`), and manual emergency symptom check. |
| **FE-007** | Text/conversational capture | Supporting Feature | P2 | **Improve** | Reduces friction for free-text entry (`UN-011`), but cannot be required for core tracking. | `GAP-009`, `GAP-019`, `GAP-020` | Enforce canonical schema validation, full form-state reset between utterances, and purpose-specific external AI transfer consent (`FR-050`). |
| **FE-008** | Voice capture/transcript editing | Optional Enhancement | P3 | **Defer** | Helpful accessibility/convenience (`UN-011`), but browser-dependent, unverified on real devices, and sends audio to third-party speech services. | `GAP-019`, `GAP-020`, `GAP-028` | Defer release commitment until P0/P1 core is stable, consent (`Q-009`) is defined, and real-device multilingual tests pass. Keep manual typing fallback. |
| **FE-009** | File/camera daily capture | Supporting Feature | P2 | **Improve** | Useful bridge from ad-hoc photos/PDFs to daily check-in (`UN-003`). | `GAP-009`, `GAP-011`, `GAP-019` | Disclose OCR text transfer to extraction API; enforce file bounds and canonical review validation. |
| **FE-010** | Connected local health folder | Optional Enhancement | P3 | **Defer** | High complexity and Chromium-only File System Access API; currently leaks folder handles across accounts on the same browser (`GAP-002`). | `GAP-002`, `GAP-019`, `GAP-020` | Defer from P1/P2 scope (`Q-015`). Require strict UID-namespaced handles and explicit disconnect-on-logout before any re-enablement. |
| **FE-011** | Local file preview and thumbnails | Supporting Feature | P2 | **Improve** | Prevents wrong-file selection before OCR/import (`UN-008`). | `GAP-002`, `GAP-020`, `GAP-028` | Ensure reliable object-URL/PDF-worker disposal, keyboard accessibility, and graceful fallback for unsupported formats. |
| **FE-012** | Check-in review and correction | Core Product Feature | P0/P1 | **Improve** | Critical human-in-the-loop gate preventing accidental overwrites and false precision (`OBJ-02`, `UN-006`). | `GAP-008`, `GAP-009`, `GAP-010`, `GAP-012` | Separate explicit field clear (`null`) from absent/excluded fields; enforce cross-field BP/glucose validation and date editing. |
| **FE-013** | Check-in persistence and offline confirmation | Technical Infrastructure | P0/P1 | **Consolidate** | Ensures atomic daily writes and honest pending vs. server-confirmed state (`OBJ-02`, `UN-014`). | `GAP-010`, `GAP-012`, `GAP-017` | Consolidate legacy `saveCheckin` and `submitCheckin` into one atomic mutation contract; make pending receipts durable across tab close. |
| **FE-014** | Canonical longitudinal measurements | Core Product Feature | P0/P1 | **Consolidate** | Unified source of truth feeding history, analytics, anatomy, and assistant (`OBJ-03`, `UN-006`, `UN-007`). | `GAP-008`, `GAP-012`, `GAP-013`, `GAP-014` | Consolidate per-field provenance (source, unit, verification) instead of day-level overwrite; surface query errors instead of returning `[]`. |
| **FE-015** | Health history, charts and filtering | Core Product Feature | P1 | **Improve** | Delivers long-term progress monitoring (`OBJ-03`, `UN-007`). Currently capped at 120 check-ins / 200 records. | `GAP-013`, `GAP-014`, `GAP-020` | Remove silent caps via cursor pagination and date-range filtering (validated against 5-year synthetic dataset); add accessible table equivalents. |

### Medical reports and analytics (`FE-016`–`FE-024`)

| ID | Feature | Class | Tier | Disposition | Value & Necessity Rationale | Gaps & Risk | Phase 1–3 Direction |
|---|---|---|---|---|---|---|---|
| **FE-016** | Report intake and metadata | Core Product Feature | P1 | **Improve** | Entry point for structured medical document management (`OBJ-03`, `UN-008`). | `GAP-011`, `GAP-012`, `GAP-015` | Persist recoverable draft/pending state so browser reload does not orphan local files or lose extraction progress. |
| **FE-017** | Raw document storage | Supporting Feature | P1 | **Improve** | Preserves privacy by keeping raw PDFs/images device-local (`OBJ-01`, `DEC-005`), with optional consent-gated document backup (`Q-006`/`FR-062`). | `GAP-002`, `GAP-015`, `GAP-027` | Enforce UID ownership on `deleteLocalDocument`; distinguish durable IndexedDB vs. volatile memory fallback; clearly disclose local-only availability and consent-gated backup. |
| **FE-018** | OCR, table reconstruction and document grounding | Supporting Feature | P2 | **Improve** | Automates candidate extraction while keeping human verification mandatory (`UN-008`). | `GAP-011`, `GAP-019` | Add explicit handling/fallback for scanned/mixed PDFs (`Q-008`); gate optional remote semantic extraction behind explicit consent (`Q-009`). |
| **FE-019** | Human report verification | Core Product Feature | P0/P1 | **Improve** | Mandatory trust gate: no unverified extracted lab value may enter trusted records (`OBJ-03`, `UN-008`). | `GAP-012`, `GAP-013` | Add verified-report correction/re-verification workflow (`FR-027`); fix missing `verifiedMedicalResults` query key invalidation (`GAP-013`). |
| **FE-020** | Report history, local original and deletion | Core Product Feature | P1 | **Improve** | Allows revisiting verified evidence and cleanly removing outdated reports (`UN-008`, `UN-002`). | `GAP-012`, `GAP-013`, `GAP-015`, `GAP-027` | Make report + results + canonical `healthRecords` deletion atomic/resumable; invalidate all dependent caches; paginate >50 reports. |
| **FE-021** | Dashboard daily overview | Core Product Feature | P1 | **Improve** | Primary synthesis screen for today's status, trends, and goals (`OBJ-03`, `UN-007`). | `GAP-013`, `GAP-016`, `GAP-018`, `GAP-028` | Ensure immediate refresh on report/check-in changes; display explicit data coverage; decouple from 3D failures. |
| **FE-022** | Deterministic patterns, score and saved risk | Core Product Feature | P0/P1 | **Improve** | Explainable, AI-independent preventive awareness (`OBJ-03`, `OBJ-05`, `UN-009`). | `GAP-013`, `GAP-016`, `GAP-018` | Fix 100-score-on-sparse-data bias; link lab IDs in saved assessments; mark saved snapshots stale when underlying data changes; **keep unreviewed clinical scores/thresholds disabled until medical review (`Q-010`)**. |
| **FE-023** | Personalized baseline, trend and context | Supporting Feature | P2 | **Improve** | Contextualizes user's own history with confidence indicators (`OBJ-03`, `UN-009`). | `GAP-016` | Expose explicit window coverage and low-confidence states for sparse/irregular data. |
| **FE-024** | Interactive anatomical visualization | Optional Enhancement | P3 | **Defer** | Visual engagement layer, preserved without removal (`Q-015`), but heavy WebGL/GLB bundle (~700 kB+ chunks) and unvalidated clinical organ-status semantics. | `GAP-018`, `GAP-020`, `GAP-028` | Defer from P1/P2 release gate; keep accessible 2D non-diagnostic fallback; **keep unreviewed clinical anatomical interpretations disabled until medical review (`Q-010`)** and verify perf/a11y before P3 promotion. |

### Goals and notifications (`FE-025`–`FE-030`)

| ID | Feature | Class | Tier | Disposition | Value & Necessity Rationale | Gaps & Risk | Phase 1–3 Direction |
|---|---|---|---|---|---|---|---|
| **FE-025** | Goal management | Core Product Feature | P1 | **Improve** | Essential for flexible routine tracking and personal targets (`OBJ-04`, `UN-005`). | `GAP-017`, `GAP-024` | Support explicit routine definitions (daily, selected days, weekly, monthly, one-time), pause/resume, skip, and unit validation (`Q-004`). |
| **FE-026** | Goal progress calculation | Core Product Feature | P1 | **Improve** | Deterministic period progress from confirmed records (`OBJ-04`, `UN-005`, `UN-007`). | `GAP-010`, `GAP-017` | Implement monthly/calendar-period aggregation, start/end date filtering, and idempotent recomputation on check-in edit/delete/reopen. |
| **FE-027** | Notification inbox and status | Supporting Feature | P2 | **Improve** | Reliable in-app reminder fallback when browser push is denied or unavailable (`OBJ-04`, `UN-010`). | `GAP-021`, `GAP-022` | Clearly separate `accepted` push status from actual delivery/read; ensure read/dismiss cancels pending jobs where possible. |
| **FE-028** | Browser notification and FCM device registration | Technical Infrastructure | P2 | **Redesign** | Enables web push, but current token ownership and logout coupling risk cross-account leaks and blocked sign-out (`GAP-002`, `GAP-022`). | `GAP-002`, `GAP-021`, `GAP-022`, `GAP-029` | Redesign token registration/revocation for shared-device safety; consolidate duplicate service worker (`firebase-messaging-sw.js` vs `sw.js`). |
| **FE-029** | Durable reminders and delivery worker | Technical Infrastructure | P2 | **Simplify** | Persists reminder schedules, but 15s in-process drain and external `process-due` conflict with free-tier/serverless assumptions (`GAP-026`). | `GAP-021`, `GAP-022`, `GAP-026` | Simplify scheduling guarantees to match verified free-tier host capability (`Q-011`); add TTL cleanup for terminal jobs; enforce lockscreen-safe payloads. |
| **FE-030** | Pattern/adaptive notifications | Optional Enhancement | P3 | **Defer** | Automated event alerts risk noise, stale-context triggers, and unverified clinical framing (`GAP-021`, `GAP-022`). | `GAP-016`, `GAP-021`, `GAP-022` | Defer until P1 core, `FE-029` delivery semantics, and explicit user opt-in/quiet-hours controls are established. |

### Assistant, safety and support (`FE-031`–`FE-038`)

| ID | Feature | Class | Tier | Disposition | Value & Necessity Rationale | Gaps & Risk | Phase 1–3 Direction |
|---|---|---|---|---|---|---|---|
| **FE-031** | Assistant chat, sessions and safe activity | Supporting Feature | P2 | **Improve** | Delivers contextual plain-language explanations (`OBJ-05`, `UN-011`). | `GAP-019`, `GAP-023`, `GAP-024` | Decouple deterministic fallback from Firestore session writes; wire session history retrieval and per-session deletion (`Q-012`). |
| **FE-032** | Bounded tool selection, observations and fallback | Supporting Feature | P2 | **Improve** | Grounds assistant answers in owner-scoped records with bounded iterations (`OBJ-05`, `UN-011`). | `GAP-019`, `GAP-023`, `GAP-024` | Enforce hard overall execution deadline; expand numeric grounding beyond report-intent; retire V1 agent path; enforce context minimization. |
| **FE-033** | Confirmed assistant actions | Supporting Feature | P2 | **Improve** | Enforces human-in-the-loop confirmation for conversational writes (`OBJ-05`, `UN-011`). | `GAP-024`, `GAP-025` | Bind pending confirmation to original UID/session; persist action receipts and invalidate affected Query caches on confirmation. |
| **FE-034** | Optional external web search | Optional Enhancement | P3 | **Defer** | Currently bypasses disabled toggle in tool executor (`GAP-019`) and sends queries to external search with weak PII scrubbing. | `GAP-019`, `GAP-023` | Defer (`Q-015`). Fix toggle enforcement in executor immediately as a P0 security gate if retained in code; require explicit consent and real PII scrubbing before enabling. |
| **FE-035** | AI provider routing, rate limits and diagnostics | Technical Infrastructure | P2 | **Simplify** | Multi-provider fallback is useful, but 11-provider complexity + legacy client/server adapters create maintenance and quota risks (`GAP-026`, `GAP-029`). | `GAP-019`, `GAP-026`, `GAP-029` | Simplify to approved providers with verified retention/terms (`Q-009`); remove legacy `providers.server.ts` / client adapters; add `aiUsage` TTL cleanup. |
| **FE-036** | Emergency and medical safety | Core Product Feature | P0 | **Improve** | Mandatory safety boundary protecting users from urgent-care delay or unsafe medical claims (`OBJ-05`, `UN-012`). | `GAP-018`, `GAP-019` | Apply deterministic emergency gate consistently across *all* entry paths (including direct manual check-in); validate multilingual/negated corpus with qualified reviewers (`Q-010`). |
| **FE-037** | Specialist guidance | Supporting Feature | P2 | **Improve** | Helps users identify appropriate professional-care categories (`OBJ-05`, `UN-012`). | `GAP-016`, `GAP-018` | Surface persisted `specialistGuidance` list and acknowledgement UI; **keep unreviewed specialist suggestions disabled until qualified clinical review (`Q-010`)**. |
| **FE-038** | Support and accountability | Supporting Feature | P2 | **Redesign** | Users need a way to report issues, but `/api/support/email` is unauthenticated (`GAP-003`) and support staffing is unconfirmed (`Q-014`). | `GAP-003`, `GAP-025` | Redesign with mandatory Bearer auth, rate limiting, owner-bound identity, unified status lifecycle, and honest unstaffed-receipt disclosure. |

### Privacy, interaction, platform and engineering (`FE-039`–`FE-050`)

| ID | Feature | Class | Tier | Disposition | Value & Necessity Rationale | Gaps & Risk | Phase 1–3 Direction |
|---|---|---|---|---|---|---|---|
| **FE-039** | Personal data export | Supporting Feature | P1 | **Improve** | Essential for personal data ownership, portability, and Option C backup/restoration (`OBJ-01`, `UN-002`, `Q-005`, `Q-006`). | `GAP-027` | Remove arbitrary 500/50 caps; include all structured collections + versioned schema (`FR-051`, `FR-059`); support import/restore preview (`FR-060`) and quota-bounded backups (`FR-061`–`FR-063`, `NFR-019`). |
| **FE-040** | Delete health data/local files | Supporting Feature | P0/P1 | **Redesign** | Core ownership right (`OBJ-01`, `UN-002`), currently tangled with `GAP-001A` and incomplete collection coverage (`GAP-027`). | `GAP-001A`, `GAP-015`, `GAP-027` | Redesign as an explicit, resumable, scope-accurate owner wipe covering all health subcollections, local UID docs, and server schedules/jobs without touching sample isolation. |
| **FE-041** | Account deletion | Supporting Feature | P0/P1 | **Redesign** | Critical ownership right (`OBJ-01`, `UN-001`, `UN-002`), currently wipes data *before* password reauthentication (`GAP-001B`). | `GAP-001B`, `GAP-027` | Redesign to reauthenticate *first*, then execute resumable/idempotent owner cleanup (including root, profiles, and `deleteUserDocuments`), then delete Firebase Auth user. |
| **FE-042** | Help guide and guided tour | Supporting Feature | P2 | **Improve** | Aids onboarding and safety understanding (`OBJ-06`, `UN-017`). | `GAP-020`, `GAP-029` | Update guide content to match current tracking/voice/report workflows; scope tour-completion flag cleanly. |
| **FE-043** | Localization and formatting | Technical Infrastructure | P1 | **Improve** | Required for English, Tamil, and Hindi users (`OBJ-06`, `UN-013`). | `GAP-007`, `GAP-020` | Eliminate hardcoded English strings in check-in/support/notifications; unify language preference; review medical terms in all 3 locales. |
| **FE-044** | Theme, capabilities and accessibility support | Technical Infrastructure | P1 | **Retain** | Solid foundation for light/dark theme, responsive layout, and capability detection (`OBJ-06`, `UN-013`). | `GAP-020`, `GAP-028` | Retain architecture; verify WCAG 2.1 AA keyboard, contrast, and screen-reader compliance in Phase 5 (`NFR-012`, `Q-016`). |
| **FE-045** | Installable PWA, caching and offline shell | Technical Infrastructure | P1 | **Improve** | Enables warm offline capture and resilience (`OBJ-06`, `UN-014`). | `GAP-010`, `GAP-021`, `GAP-028` | Define explicit supported warm-offline paths (`Q-007`); align Query `networkMode` across core hooks; bound cache lifecycle and remove CDN dependency risk in SW. |
| **FE-046** | Sample health profile/demo | Optional Enhancement | P3 | **Redesign** | Useful for exploration (`UN-017`), but current implementation writes into real user paths and wipes real data on clear (`GAP-001A`). | `GAP-001A`, `GAP-002` | Redesign as an isolated, non-polluting demo sandbox (or clearly tagged/isolated dataset) before any re-enablement; never invoke `deleteAllHealthData`. |
| **FE-047** | Authz, privacy and service configuration | Technical Infrastructure | P0 | **Consolidate** | Foundational security boundary (`OBJ-01`, `UN-001`). | `GAP-002`–`GAP-006`, `GAP-019`, `GAP-029` | Consolidate deployable least-privilege `firestore.rules` + indexes in version control; fix recursive v2 wildcard overlap (`GAP-005`); unify config source. |
| **FE-048** | Error states, resource lifecycle and observability | Technical Infrastructure | P0/P1 | **Consolidate** | Ensures honest failure states and safe diagnostics (`OBJ-06`, `UN-014`, `UN-015`). | `GAP-003`, `GAP-006`, `GAP-013`, `GAP-024`, `GAP-028`, `GAP-029` | Consolidate error surfaces so failed queries never masquerade as empty data (`GAP-013`); enforce PII-free logging (`NFR-003`). |
| **FE-049** | Development/build/test and deployment infrastructure | Technical Infrastructure | P0/P1 | **Simplify** | Enables reliable maintenance and CI quality gates (`OBJ-06`, `UN-015`). | `GAP-026`, `GAP-028`–`GAP-030` | Simplify dual lockfiles/overlapping deps; separate local synthetic CI suites from live/destructive scripts; establish repeatable build/lint/typecheck gates. |
| **FE-050** | 3D asset generation, optimization and validation viewer | Optional Enhancement | P3 | **Defer** | Engineering pipeline supporting `FE-024`; not needed for core wellness tracking (`Q-015`). | `GAP-018`, `GAP-028`, `GAP-029` | Defer further 3D asset expansion; retain existing audited artifacts as reference only until `FE-024` value is validated. |
