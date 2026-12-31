# Product vision and scope — discovered baseline

## Purpose

HealthGuardian AI helps individuals organize voluntarily recorded wellness information, understand changes over time, verify measurements from medical documents, and act on manageable preventive-health routines. Its value is an integrated personal record and understandable context, with users retaining control over what is recorded, shared and acted on.

**Documented (D).** The README problem statement identifies fragmented records, inconsistent lifestyle habits, difficulty understanding reports, missed gradual changes, generic reminders, poor adherence and uncertainty about professional-care categories. The project report §§1.3–1.6 frames this as a browser-first personal wellness-awareness system with understandable evidence, uncertainty, safe AI and user control. The report explicitly excludes diagnosis, prescription and treatment changes. This is the existing product definition, subject to Phase 1 confirmation.

## Users and needs

| Actor | Need | Evidence / confidence |
|---|---|---|
| Individual managing routine wellness | Capture only known values quickly. Revisit history and goals. Retain control of sensitive information. | D README daily check-in/core MVP. Project report §§1.6, 3.4. High. |
| Individual with repeated measurements or medical reports | Record and verify values, units, dates, source and uncertainties. Understand longitudinal changes and bring evidence to a clinician. | D report and history sections. O report verification/canonical records. High. |
| Individual seeking help understanding health context | Plain-language explanations grounded in selected records. Safe direction toward appropriate professional care. | D bounded agent/specialist/medical safety. O tools and risk page. High. |
| User with limited time, intermittent internet, or supported voice/file input needs | Direct manual capture, optional natural-language/voice/file workflows, clear pending states, accessible UI, and recovery when connectivity returns. | D PWA/optional fields. O capture, receipts, service worker. High for needs, device support varies. |
| English-, Tamil- or Hindi-speaking user | Understand capture, results, explanations, errors and help in chosen language. | D project report scope. O locale dictionaries, speech and assistant language handling. High. |
| Maintainer/project evaluator | Configure, inspect, validate and maintain a predictable low-cost product, evaluate evidence quality and keep private data safe. | D project report §§1.6, 3.4. O build/test, docs. High. |
| Support operator | Receive consented user support requests and manage lifecycle. | D original support/accountability scope. O mail and central tickets. No operator UI or staffing evidence. Medium. Role requires confirmation. |

No evidence defines clinicians, caregivers, employers, insurers or administrators as consumers of personal health records. App Check/admin diagnostics and support infrastructure are operational responsibilities. Shared clinical records, minors, formal care pathways and institution roles require product decisions before introducing them.

## Product objectives reconstructed from existing evidence

These objective IDs are Phase 0 anchors for Phase 1 traceability. Outcomes and measures are inferred evaluation ideas, not approved quantitative goals.

| Objective | Expected outcome | Primary needs/feature anchors | Possible evaluation |
|---|---|---|---|
| OBJ-01 Personal ownership and trust | User securely accesses only their own records, edits or deletes data, understands where it goes. | FE-002–005, FE-017, FE-039–041, FE-047 | Account-isolation and lifecycle cases, deletion completeness, consent comprehension. |
| OBJ-02 Frictionless accurate recording | Users can capture optional daily values even when AI unavailable and see trustworthy confirmation. | FE-006–014 | Time/taps to record typical entry, correction/retry success, zero vs missing, sync consistency. |
| OBJ-03 Meaningful longitudinal awareness | Review recorded and verified measurements, changes and coverage with understandable sources. | FE-015–024 | History completeness, data provenance, correct deterministic fixtures, interpretation comprehension. |
| OBJ-04 Sustainable routine and action | Set realistic goals, see correct period progress, choose helpful reminders. | FE-025–030 | Completion accuracy, reminder user control, in-app delivery and opt-out. Adherence with consent. |
| OBJ-05 Safe explanations and care guidance | Explanations distinguish observation, calculation, uncertainty and provider text. Consequential actions require confirmation. | FE-031–037 | Grounding tests, emergency gate, action confirmations, fallback quality, user understanding. |
| OBJ-06 Accessible, dependable low-cost experience | Users can operate with supported devices/languages and during service failures, and maintainers can verify behavior. | FE-001, FE-038, FE-042–050 | Accessibility/device coverage, locale behavior, load/memory, quota use and recovery. |

## Product boundaries and constraints

| Scope | Discovered intent | Alignment with current implementation |
|---|---|---|
| Core wellness record | Optional daily sleep, hydration, activity, food, weight, wellbeing, symptoms, selected vitals, notes. History and editing. | Strong foundation, direct check-in restored. Day-level update/deletion and provenance need precise behavior. |
| Verified medical documents | PDF/image file local to device. Readable extraction. Explicit human confirmation before trusted records. | Local defaults, review and canonical transaction implemented. Scanned PDFs and correction/recovery have limitations. |
| Deterministic preventive awareness | Reproducible patterns, health-awareness score, baseline, specialist category guidance. | Present. Explainable evidence and clinical validation/safety boundaries require further checks. |
| Bounded assistant | Selected-context tools with maximum iterations, provider fallback, human confirmation for writes, safe medical boundary. | Present V2. Security, prompt injection, context minimization and action record verification incomplete. |
| Goals, notifications and support | User-created routines, opt-in reminders, event-based alerts, support/accountability. | Present, with recurring-goal policy, delivery semantics, support workflow and privacy gaps. |
| Personal data storage | Existing Firebase project, user paths, browser storage for documents. No raw PDF/image cloud storage. | Present and expanded with backend-only collections. Account isolation and lifecycle incomplete. |
| Platform and operation | Responsive PWA. No native build requirement. Free-tier, no paid Firebase infrastructure or continuous autonomous monitoring. | SPA/PWA and Express in place. Running backend and scheduled draining need deployment/free-tier policy reconciliation. |
| Explicit exclusions | Clinical diagnosis, treatment/medication changes, marketplace, hidden monitoring, continuous GPS, grocery/travel/wearable integrations, paid medical API and full telemedicine. | No observed active marketplace/wearable integration. Future source enum `device_import` is a model capability, not a working device feature. |

### Product alignment assessment

The important value proposition is intact. Authenticated health records, low-friction capture, report verification, deterministic analysis and goals are connected by reusable persistence. 3D anatomy, multi-provider AI, connected folders, multilingual voice, web search and guidance add interaction paths. Their actual user benefit relative to complexity needs Phase 1 evidence. There is no justification from the baseline for replacing the existing architecture wholesale.

Potential conflicts are documented in GAP-002, GAP-003, GAP-010, GAP-017, GAP-019, GAP-021, GAP-023, GAP-026 and GAP-029. Most are cases where a stated product promise exceeds the implemented or tested lifecycle. For example, the product promises user control while the demo and deletion paths can affect real records. The original provider preference has also evolved into an eleven-provider task-aware router, and the stated schema expanded to include operational collections.

## Unresolved product questions for Phase 1

1. Who is the primary audience within the individual-wellness group and which workflows are most frequent? There is no user research or product telemetry evidence supporting a narrower persona.
2. What does a complete personal record mean across devices, and what retention/export/recovery promises apply to local files, AI sessions, notifications, support tickets and backup data?
3. What is the canonical semantics of a day, timezone change, partial edit, explicit deletion, multiple readings and conflicting changes? How should per-field source and verification be represented?
4. Are recurring goals per calendar period, rolling period or one-time targets? What are acceptable completion/reset rules and how are corrections handled?
5. What consent governs cloud OCR text, free-text check-ins, third-party speech recognition, assistant history, provider logs and external search?
6. Who reviews support tickets and what response promise is appropriate? Which health issues should route directly to professional care guidance rather than support?
7. Which browser/device/language combinations are contractual? What constitutes usable offline behavior for new install, refresh, queued write and tab closure?
8. Should historical retention, visibility and download include all records. How should local document availability be communicated? What level of assistive technology compatibility is required?
9. Which optional features provide measurable preventive value, especially 3D anatomy and AI/search rather than simple evidence views? Obtain actual user feedback before changes.
10. Which hosting/scheduler and provider quota limits can realistically be maintained under the owner’s budget? Which privacy/legal/clinical review requirements apply to the intended release markets?

Phase 1 must derive specific acceptance criteria, prioritization and approved metrics from these objectives and the [feature analyses](04-Feature-Functional-Analysis.md).
