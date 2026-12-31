# Target system architecture (`Phase 2 — System Design`)

## 1. Document control and scope

- **Baseline:** `review/tracking-reliability` at `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
- **Phase:** Phase 2 — System Design *(pending independent review; not formally accepted)*
- **Authoritative Inputs:** [07 — PRD](07-Product-Requirements-Document.md), [08 — SRS](08-Software-Requirements-Specification.md) (`FR-001`–`FR-063`, `NFR-001`–`NFR-019`), [09 — Feature Necessity Evaluation](09-Feature-Necessity-Evaluation.md) (`FE-001`–`FE-050`), [10 — RTM](10-Requirements-Traceability-Matrix.md), [16 — Approved Product Decisions](16-Approved-Product-Decisions.md) (`Q-001`–`Q-016`).
- **Design Principle:** **Incremental evolution, not a rewrite.** Retain the working React 19 + Vite + TanStack Router/Query + Firebase Auth/Firestore + Express + IndexedDB architecture (`DEC-004`), while closing all P0/P1 ownership, data-integrity, lifecycle, safety, offline, and backup gaps.

### Supporting Phase 2 Design Documents

| Document | Scope |
|---|---|
| [01 — Subsystem Design](phase-2/01-Subsystem-Design.md) | Detailed design of all 17 functional subsystems covering `FE-001`–`FE-050`. |
| [02 — Database and Migration Design](phase-2/02-Database-and-Migration-Design.md) | Existing/target Firestore & IndexedDB schemas, rules, indexes, idempotency, and non-destructive migrations. |
| [03 — API and Interface Contracts](phase-2/03-API-and-Interface-Contracts.md) | Express REST endpoints, middleware, repository contracts, and external provider interfaces. |
| [04 — Security, Privacy and Clinical Safety](phase-2/04-Security-Privacy-and-Clinical-Safety.md) | Threat mitigations, P0 lifecycle fixes (`GAP-001A`/`GAP-001B`), consent enforcement, and clinical release gates. |
| [05 — Offline Sync and Backup Architecture](phase-2/05-Offline-Sync-and-Backup-Architecture.md) | Trusted vs. shared device modes, durable pending queue, and `Q-005`/`Q-006` Option C backup & restoration. |
| [06 — User Workflow Specifications](phase-2/06-User-Workflow-Specifications.md) | 10 end-to-end target workflows with flowcharts, state machines, and AI-independent paths. |
| [07 — Architecture Decision Evaluation](phase-2/07-Architecture-Decision-Evaluation.md) | Free-tier feasibility (`1`/`10`/`100` users), official Firebase Spark/TTL/Storage limits, and technical parameter evaluation. |
| [08 — Design Traceability and Review](phase-2/08-Design-Traceability-and-Review.md) | Individual 82-row traceability (`FR-001`–`FR-063`, `NFR-001`–`NFR-019`), risk register, and Phase 2 review summary. |
| [09 — Independent Review Correction Matrix](phase-2/09-Independent-Review-Correction-Matrix.md) | Closure tracking for all 9 independent Phase 2 review findings (`P2-R001`–`P2-R009`). |
| [10 — Open Architecture Decisions](phase-2/10-Open-Architecture-Decisions.md) | Separate Product Owner decision briefs for retention/backup count, backup destination/cost, support staffing, and provider allowlist. |

---

## 2. Current vs. target architecture

### 2.1 Current baseline summary (`0dc3e7b`)

As documented in [05 — Existing System Architecture](05-Existing-System-Architecture.md), the current system is a browser-first React SPA/PWA communicating directly with Firebase Auth and Cloud Firestore (`users/{uid}/...`), backed by an Express server (`backend/server.js`) acting as a privileged integration boundary for AI routing, OTP recovery, FCM notification jobs, and support email. Key architectural gaps (`GAP-001A`, `GAP-001B`, `GAP-002`–`GAP-030`) stem from:
1. Unisolated demo writes (`FE-046`) and pre-reauthentication account deletion (`FE-041`).
2. Origin-global browser storage (`folder_handles`, `sampleProfile` flag, unscoped `deleteLocalDocument`, persistent Firestore cache on shared devices).
3. Unauthenticated `/api/support/email` (`GAP-003`), in-memory OTP state (`GAP-006`), and disabled-search executor bypass (`GAP-019`).
4. Dual check-in mutation paths (`saveCheckin` vs `submitCheckin`), volatile `sessionStorage` pending receipts, missing historical/multi-reading/custom-tracker support, and capped `120`/`200` history queries.
5. Unreviewed clinical scores/thresholds (`GAP-016`, `GAP-018`) and missing backup/import/restore (`Q-005`/`Q-006` Option C).

### 2.2 Target system context

```mermaid
flowchart LR
  U["Adult User (18+, en/ta/hi)"] --> SPA["HealthGuardian PWA (React 19 + TanStack)"]

  subgraph Client["Browser / Device Boundary"]
    SPA --> Core["Deterministic Core (Trackers, Routines, Emergency Gate, Patterns)"]
    SPA --> Sync["Offline Sync & Pending Receipt Engine"]
    SPA --> LocalVault["UID-Namespaced IndexedDB (Raw Docs, Drafts, Pending Queue)"]
    SPA --> BackupEng["Client Backup, Encryption & Restore Preview Engine"]
    SPA --> Opt["Lazy P3 Modules (3D Anatomy, Voice, Connected Folder)"]
  end

  SPA -->|"Auth & Owner SDK (Least-Privilege Rules)"| FA["Firebase Authentication"]
  Sync -->|"Owner-Scoped CRUD & Batch Writes"| FS[("Cloud Firestore")]
  SPA -->|"Bearer Token + Purpose Consent"| API["Express Privileged API"]

  API -->|"Admin SDK (Validated UID)"| FA
  API --> FS
  API -->|"Consented & Minimized"| AI["Vetted AI Provider Allowlist"]
  API -->|"Consented & Scrubbed"| SEARCH["Web Search + Curated Fallback"]
  API -->|"Auth OTP / Consented Support"| MAIL["Resend Email"]
  API -->|"Lockscreen-Safe Generic Push"| FCM["Firebase Cloud Messaging"]
  FCM --> SW["Single Consolidated Service Worker (sw.js)"]
  SW --> U

  BackupEng -.->|"Optional Consented Cloud/User-Drive Target"| BSTORE["User-Authorized Backup Destination"]
```

---

## 3. Component boundaries and responsibilities

| Layer / Component | Target Responsibilities | Key Changes from Baseline |
|---|---|---|
| **Presentation & Shell** (`routes/`, `AppShell.tsx`) | Auth guard, `en`/`ta`/`hi` localization, WCAG 2.1 AA landmarks, Windows/Android responsive views, on-demand P3 lazy loading, honest offline/pending/conflict banners. | Decouple logout from blocking push deregistration (`FR-006`); prompt before discarding unsynced records on logout; lazy-load 3D/heavy assets (`NFR-010`). |
| **Deterministic Domain Core** (`core/`, `healthRisk/`, `checkin/`, `goals/`) | Custom tracker definitions (`FR-008`), canonical Zod validation (`FR-012`), calendar/TZ routine engine (`FR-034`–`FR-036`), unit-safe trends, deterministic emergency gate (`FR-047`), evidence-linked pattern analysis with unreviewed clinical scores/thresholds **disabled** (`Q-010`). | Extend `checkinSchema` + `reviewPatch` for explicit `null` clear, date/TZ, and multi-reading IDs; apply `emergency.ts` across all entry paths including manual. |
| **Repository & Offline Sync** (`services/firebase/`, `checkin/pending.ts`) | Single consolidated atomic check-in mutation (`commitDay` + `submitCheckin`), UID-scoped IndexedDB pending queue surviving tab close on trusted devices (`FR-018`), conflict detection, cursor pagination (`FR-020`), explicit error propagation (`FR-022`). | Retire legacy `saveCheckin` (`FE-013`); replace `sessionStorage` receipt with durable UID-scoped IDB queue; stop swallowing Firestore query errors as `[]` (`GAP-013`). |
| **Local Storage & Document Vault** (`services/localStorage/`, `services/ocr/`) | UID-namespaced IndexedDB for raw PDFs/images, recoverable report drafts (`FR-023`), scanned-PDF page-to-image OCR fallback (`FR-025`), strict `uid` check on `deleteLocalDocument`, explicit volatile-memory warning (`FR-024`). | Namespace `folder_handles` by `uid`; enforce `uid` on all deletes; add recoverable report draft store; cap provisional 15 MiB / 20 pages. |
| **Backup & Restoration Engine** *(New)* | Versioned JSON export (`FR-059`), dry-run restore preview & conflict resolution (`FR-060`), client-side encryption, scheduled structured/document backup hooks (`FR-061`–`FR-063`), quota pruning. | New modular service under `services/backup/` coordinating with `repositories.ts` and `documents.ts` without silently picking paid storage. |
| **Express Privileged API** (`backend/server.js`, `ai-*`, `auth-otp.js`, `notification-jobs.js`) | Bearer token verification on all user endpoints (including `/api/support/email`), purpose-specific consent header/claim checks, durable OTP storage, vetted AI router, lockscreen-safe FCM jobs with TTLs. | Add Bearer + rate limit to `/api/support/email` (`GAP-003`); move OTP Maps to Firestore/durable store (`GAP-006`); enforce `webSearch` toggle server/client-side (`GAP-019`); remove legacy `providers.server.ts`. |
| **Data & Security Boundary** (`firestore.rules`, `firestore.indexes.json`) | Version-controlled least-privilege Firestore rules (fixing v2 recursive wildcard overlap `GAP-005`), composite indexes for paginated history/labs/backups, TTL policies on operational collections. | Create deployable `firestore.rules` and `firestore.indexes.json` in repo; deny client access to operational collections (`aiUsage`, `notificationJobs`, `supportTickets`, `pushTokenOwners`). |

---

## 4. Architecture governance: Retain, Improve, Consolidate, Redesign, Defer

Aligned with [09 — Feature Necessity Evaluation](09-Feature-Necessity-Evaluation.md) and `Q-015` (preserve deferred capabilities without removing them):

| Disposition | Target Components & Features | Architectural Action |
|---|---|---|
| **Retain (1)** | `FE-044` (Theme, capabilities, Radix UI base) | Keep core UI/theme/capability detection; verify WCAG 2.1 AA in Phase 5. |
| **Improve (31)** | `FE-001`–`007`, `009`, `011`–`012`, `015`–`023`, `025`–`027`, `031`–`033`, `036`–`037`, `039`, `042`–`043`, `045` | Add custom trackers, historical/multi-reading edits, cursor pagination, recoverable OCR drafts, verified report correction, consent gates, multi-session chat, and backup/restore. |
| **Consolidate (4)** | `FE-013` (`saveCheckin`→`submitCheckin`), `FE-014` (`healthRecords` provenance), `FE-047` (rules/config), `FE-048` (error surfaces) | Single mutation pipeline, per-field provenance, versioned `firestore.rules`, unified error propagation. |
| **Simplify (3)** | `FE-029` (best-effort free-tier scheduler), `FE-035` (vetted AI router), `FE-049` (CI/build scripts) | Align scheduler SLA with free-tier reality; prune unvetted AI adapters; separate local CI tests from live scripts. |
| **Redesign (5)** | `FE-028` (token isolation), `FE-038` (authenticated support), `FE-040` (resumable wipe), `FE-041` (reauth-first delete), `FE-046` (isolated sample sandbox) | Eliminate `GAP-001A`, `GAP-001B`, `GAP-002`, `GAP-003` at the architectural level. |
| **Defer to P3 (6)** | `FE-008` (Voice), `FE-010` (Connected folder), `FE-024` (3D anatomy), `FE-030` (Adaptive push), `FE-034` (Web search), `FE-050` (3D pipeline) | **Keep in codebase** behind lazy routes/feature gates; fix P0 security holes (`GAP-002`, `GAP-019`) and disable unreviewed clinical interpretations (`Q-010`) before any exposure. |

---

## 5. High-level data ownership and failure recovery flow

```mermaid
flowchart TD
  Input["User Input (Manual / Text / File / Report)"] --> Gate{"Emergency Gate<br/>(FR-047, Local)"}
  Gate -->|"Urgent Symptom"| Stop["Urgent-Care Direction & Halt AI"]
  Gate -->|"Non-Urgent"| Consent{"External Processing?<br/>(FR-050 Consent Check)"}
  Consent -->|"No / Offline"| Local["Direct Manual / Local OCR Path"]
  Consent -->|"Consented"| Ext["Minimized Payload -> Vetted AI/OCR"]
  Ext --> Review["Mandatory Human Review & Validation (FR-012, FR-026)"]
  Local --> Review
  Review -->|"Confirmed"| Sync{"Device Mode & Network<br/>(FR-018, Q-007)"}
  Sync -->|"Online"| Commit["Atomic Firestore Batch + Confirm Receipt"]
  Sync -->|"Offline (Trusted Device)"| Queue["UID-Scoped IDB Pending Queue"]
  Queue -->|"Reconnect"| Commit
  Commit -->|"Success"| Recompute["Idempotent Goals, History & Backup Hooks"]
```

- **AI-Independent Core:** Manual tracking, custom trackers, routine progress, history, report verification, and emergency gating execute 100% locally/directly against Firestore without AI providers (`NFR-007`, `NFR-016`).
- **Truthful State:** Pending, server-confirmed, failed, and conflict states are explicitly tracked; no silent drops on logout (`FR-006`) and no false `[]` on query errors (`FR-022`).
