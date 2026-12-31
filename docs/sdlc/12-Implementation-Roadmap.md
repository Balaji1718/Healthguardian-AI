# Implementation roadmap (`Phase 3 — Implementation Planning`)

## 1. Document control and authority

- **Baseline:** `review/tracking-reliability` at `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
- **Phase:** Phase 3 — Implementation Planning *(ready for independent review; Phase 4 Implementation is NOT authorized)*
- **Authoritative Inputs:** [08 — SRS](08-Software-Requirements-Specification.md) (`63` FRs + `19` NFRs), [09 — Feature Necessity](09-Feature-Necessity-Evaluation.md) (`50` FEs), [11 — Target Architecture](11-Target-Architecture.md), [16 — Approved Product Decisions](16-Approved-Product-Decisions.md) (`Q-001`–`Q-016`), [18 — Phase 2 Closure Audit](18-Phase-2-Final-Closure-Audit.md), [phase-2/11 — Approved Architecture Decisions](phase-2/11-Approved-Architecture-Decisions.md) (`OAD-001`–`OAD-004`).
- **Supporting Phase 3 Documents:**
  - [01 — Work Package Register](phase-3/01-Work-Package-Register.md) (full 15-field spec for `WP-01`–`WP-22` + `DEC-034` P0 contract)
  - [02 — Dependency Graph and Increments](phase-3/02-Dependency-Graph-and-Increments.md)
  - [03 — Requirement-to-WP Traceability](phase-3/03-Requirement-to-WP-Traceability.md) (82/82 requirements + 50/50 capabilities)
  - [04 — Implementation Risk and Migration Plan](phase-3/04-Implementation-Risk-and-Migration-Plan.md)
  - [05 — Verification Matrix](phase-3/05-Verification-Matrix.md)
  - [06 — Independent Review Correction Matrix](phase-3/06-Independent-Review-Correction-Matrix.md) (`P3-R001`–`P3-R006`)

---

## 2. Mandatory P0 synchronization contract (`DEC-034`)

Before implementing or enabling synchronization cleanup (`WP-07`, `WP-15`), Phase 4 must implement and verify the `DEC-034` P0 technical contract:
1. Server-issued `syncLeases/{leaseId}` (`POST /api/sync/session-lease`) carrying `uid`, `dataGeneration`, and `serverIssuedAt` (no untrusted client clocks).
2. Immutable binding between `PendingSyncOperation.operationId` and its original `syncLeaseId` (never silently renewed or replaced for an expired op).
3. Exact server-enforced generation matching (`op.baseGeneration === lifecycleState.dataGeneration`).
4. Monotonically advancing `lifecycleState.minAcceptedTime = serverNow - 90d` updated atomically *before* pruning `operationReceipts` or `tombstones` older than `minAcceptedTime`.
5. Protection against stale replay after individual deletion (`tombstones/{entityKey}`), health-data wipe (`dataGeneration++`), account deletion, and restoration (`dataGeneration++`).
6. Explicit user recovery UX (`expired_review`: Review Diff / Export Pending JSON / Re-apply as New Edit / Discard).
7. Firestore rules + Express enforcement requiring `schemaVersion >= 2` so older v1 clients cannot bypass lifecycle controls.

---

## 3. Implementation increments (`INC-0`–`INC-6`)

| Increment | Engineering Objective | Work Packages | Entry Gate | Exit Gate |
|---|---|---|---|---|
| **INC-0** *(P0 Foundation)* | Establish CI/emulator baseline (`WP-20A`), eliminate critical data-loss (`GAP-001A`/`001B`), authz (`GAP-002`–`006`), `DEC-034` sync (`WP-07`), standalone pre-migration snapshot (`WP-06`), and early safety guards (`WP-04`/`WP-06`). | `WP-20A`, `WP-01`, `WP-03`, `WP-04`, `WP-06`, `WP-07`, `WP-05`, `WP-02` | Phase 3 accepted (`WP-20A` establishes Firebase Emulator & synthetic fixtures; `WP-01`–`WP-07` require `WP-20A` exit). | `TC-CI-01`, `TC-SEC-01`–`03`, `TC-DEL-01`–`04`, `TC-SYNC-01`–`13`, `TC-AI-01`–`02`, `TC-MIG-01`–`02`, `CLINICAL_REVIEW_APPROVED=false`, and `PROVIDER_ALLOWLIST=[]` verified in emulator (early contract tests separated from `WP-09`/`WP-12`/`WP-15` full integration). |
| **INC-1** *(P1 History & Core Records)* | Implement canonical validation, multi-reading IDs, historical edits, error propagation, and 5-year pagination. | `WP-08`, `WP-09` | `INC-0` exit gate passed. | `TC-TRK-02`–`04` and 5-year synthetic pagination (`TC-HIST-01`, `M-04`) pass; index errors surface explicitly. |
| **INC-2** *(P1 Personal Recovery Core)* | Deliver configurable private trackers (6 value types, immutable versions) and flexible routines (90-day plans, `scheduleVersions/{v}`, `periodLogs/{YYYY-MM}`, deterministic recompute). | `WP-10`, `WP-11` | `INC-1` exit gate passed. | 6-kind custom tracker CRUD & 90-day/DST/month-end/goal-reopen fixtures (`M-05`) pass 100% offline/without AI. |
| **INC-3** *(P1 Reports & Safety)* | Deliver recoverable report OCR/verification/re-verification/atomic delete, AI-independent emergency gate, and disabled unreviewed clinical outputs (`Q-010`). | `WP-12`, `WP-13` | `INC-1` exit gate passed (parallelizable with `INC-2`). | Scanned PDF fallback, reload recovery, emulator re-verify/delete, and offline emergency gate pass; `CLINICAL_REVIEW_APPROVED=false` verified. |
| **INC-4** *(P1/P2 Backup & Cleanup)* | Deliver versioned export, `AES-256-GCM` manual backup, dry-run restore preview, `BackupDestinationAdapter` (`OAD-002`), and app-managed cleanup (`OAD-001`). | `WP-14`, `WP-15` | `INC-1`, `INC-2`, `INC-3` exit gates passed. | Backup/restore preview, `docBackup` consent gate, verified delete, and `<=200 deletes/run` cleanup pass; Drive OAuth feasibility verified before enabling. |
| **INC-5** *(P1/P2 Polish, Notify, AI & CI)* | Deliver `en`/`ta`/`hi` & WCAG 2.1 AA UI, inbox/push/quiet hours, multi-session read-only assistant, dynamic verified AI allowlist (`OAD-004`), and build/lint optimization (`WP-20B`). | `WP-16`–`WP-19`, `WP-20B` | `INC-0`–`INC-4` core complete. | `en`/`ta`/`hi` runtime sweep, WCAG 2.1 AA check, lockscreen payload audit, `webSearch` block, and clean `WP-20B` lint/bundle gates pass; AI providers remain disabled until 13-point qualification. |
| **INC-6** *(P3 Deferred)* | Re-enable deferred P3 enhancements (`FE-008`, `FE-024`, `FE-030`, `FE-034`, `FE-050`) only after P0–P2 exit & external gates. | `WP-21`, `WP-22` | `INC-0`–`INC-5` exit + `OAD-004`/`OAD-005` sign-off. | Qualified provider/clinical sign-off & Android perf/a11y benchmarks pass. |

---

## 4. Personal recovery tracking use-case support (Section 7)

The roadmap explicitly supports configurable personal recovery tracking through generic, user-configured capabilities (`WP-08`, `WP-10`, `WP-11`) **without hardcoding personal medical or behavioral data** into source code, docs, or default records:
- **Configurable Trackers (`WP-10`):** Any adult user can define custom private habits/wellness trackers using the 6 value kinds (`number`, `duration`, `boolean`, `rating`, `categorical`, `text`) and custom units, with `isSensitive: true` privacy exclusion from external AI (`FR-050`).
- **Daily & Multi-Reading + Historical Corrections (`WP-08`):** Supports `{date}_{metric}_{occurrenceId}` multiple readings per day and past-date editing/explicit `null` clearing (`FR-010`, `FR-019`).
- **Finite 90-Day Routines & Recurrence (`WP-11`):** Supports `[startDate, startDate+89d]` plans, daily/weekdays/weekly/monthly/once schedules, `pause`/`skip`/`missed`/`completed` states, deterministic consistency calculation, and idempotent recalculation after historical edits (`FR-034`–`FR-036`).
- **Offline & AI-Free Operation (`WP-07`, `WP-10`, `WP-11`):** Operates 100% deterministically offline on Trusted Devices without external AI (`NFR-007`).

See [01 — Work Package Register](phase-3/01-Work-Package-Register.md) for all Work Packages (`WP-01`–`WP-22`, with `WP-20` split into `WP-20A` and `WP-20B`) with exact file targets, complexity, dependencies, acceptance criteria, and rollback conditions.
