# Implementation risk, feasibility gates and migration plan

## 1. Implementation risk register

| Risk ID | Description | Likelihood / Impact | Affected WPs | Mitigation & Contingency |
|---|---|---|---|---|
| **RISK-01** | `DEC-034` offline sync complexity (`syncLeases`, `minAcceptedTime`, multi-tab Web Locks) introduces subtle edge-case regressions. | Medium / High | `WP-07` | Build isolated emulator + Playwright multi-tab negative/boundary suite (`05-Verification-Matrix` §2) in `INC-0` before `INC-0` exit; fallback to online-only mode if needed. |
| **RISK-02** | Canvas-to-Tesseract OCR on 20-page scanned PDFs exceeds memory on low-RAM Android devices (`Q-008`, `Q-013`). | High / Medium | `WP-12` | Process 1 page at a time with explicit canvas disposal; calibrate 15 MiB / 20p bounds in Phase 5; manual entry remains available. |
| **RISK-03** | Google Drive `appDataFolder` OAuth verification or quota limits delay `OAD-002` cross-device backup. | Medium / Medium | `WP-15` | Perform Drive OAuth feasibility check before committing `WP-15` Drive adapter; `local_download` & `fs_access_folder` ship `$0` independently. |
| **RISK-04** | None of the 11 existing AI providers pass `OAD-004` 13-point qualification under free-tier terms. | Medium / Medium | `WP-04`, `WP-19`, `WP-21` | Keep allowlist `[]` (`INC-0` `WP-04` guard); core tracking, routines, reports, and emergency gate operate 100% without AI (`NFR-007`). |
| **RISK-05** | Free-tier host sleep delays `process-due` push notifications (`Q-011`). | High / Low | `WP-17` | In-app inbox (`FE-027`) is primary; push is explicitly best-effort; verify external cron in Phase 6. |
| **RISK-06** | Unauthenticated or v1 clients attempt to bypass `deletionState` or `dataGeneration` rules. | Low / Critical | `WP-03`, `WP-07` | `firestore.rules` enforces `schemaVersion >= 2`, `dataGeneration` match, and `deletionState == "none"` at DB boundary. |

---

## 2. Preserved unresolved feasibility & release gates (Section 9)

| Gate | Owner / Stage | Blocking Scope |
|---|---|---|
| **`OAD-005` Qualified Clinical Review** (`Q-010`) | External Clinician / Phase 5 | Blocks enabling `CLINICAL_REVIEW_APPROVED=true` (`WP-13`, `WP-22`); **does not block** `INC-0`–`INC-5` non-clinical core. |
| **`OAD-006` Legal, Privacy & WCAG 2.1 AA Review** | Legal + QA / Phases 5–6 | Blocks public release (`Phase 6`); WCAG 2.1 AA targets guide `WP-16`. |
| **13-Point AI Provider Qualification** (`OAD-004`) | Security + Tech Lead / Phase 5 | Blocks enabling any AI/OCR/search provider (`WP-19`, `WP-21`). |
| **Google Drive OAuth & Quota Feasibility** (`OAD-002`) | Tech Lead / Phase 4–5 | Blocks enabling Drive adapter in `WP-15`; local/folder adapters unaffected. |
| **Support Recipient & Resend Verification** (`OAD-003`) | Owner + Ops / Phase 6 | Blocks enabling email forwarding in `WP-04`; in-app support log unaffected. |
| **Free-Tier Notification Scheduler Feasibility** (`Q-011`) | Ops / Phase 6 | Blocks push delivery SLA claims; inbox unaffected. |
| **OCR Memory & Windows/Android Perf Calibration** (`Q-008`, `Q-013`) | QA / Phase 5 | Calibrates provisional 15 MiB / 20p & timing budgets (`WP-12`, `WP-16`). |
| **Firestore Cleanup & `DEC-034` Expiry Verification** (`OAD-001`) | QA + Emulator / Phase 4–5 | Blocks enabling bounded cleanup pruning (`WP-15`). |

---

## 3. Non-destructive migration & safe rollback plan *(Design Only — Not Executed)*

### 3.1 Independent Pre-Migration Legacy Snapshot (`WP-06`, `INC-0` — Resolves `P3-R003`)
- **Zero Later-Increment Dependency:** Before any v1→v2 write or backfill runs, `WP-06` (`INC-0`) provides a standalone, client-side **Pre-Migration Legacy JSON Snapshot** utility (`exportLegacySnapshot(uid)`) that reads `userDoc`, `profileDoc`, `healthProfileDoc`, `dailyCheckins`, `healthRecords`, `goals`, `reports`, `riskAssessments`, and local IndexedDB metadata via paginated reads and downloads a checksummed `.json` archive locally. This does **not** depend on `WP-14` (`INC-4` versioned backup/restore) or `WP-15` (cloud/encrypted backup adapters).

### 3.2 Rehearsal vs. Production Separation
- **Development & Emulator Rehearsals (`WP-20A`, `INC-0`):** All migration mappers, checkpoint resume, and ambiguous-record quarantine logic must first be rehearsed against synthetic v1 fixtures in the local Firebase Emulator (`TC-MIG-01`, `TC-MIG-02`).
- **Production Boundary:** No production migration or deployment may run during Phase 3 or Phase 4 local development; production migration is gated on Phase 5 validation and explicit Phase 6 authorization.

### 3.3 Coordinated Client, Rules & Existing-Account Bootstrap
1. **Coordinated Cutover (No Assumed Atomic Deploy):** Client and `firestore.rules` deployments are **not assumed to be atomic**. Production cutover requires a coordinated, verified deployment sequence (deploy `firestore.rules` + indexes `WP-03` with v2/graceful rules verification, verify rule parity, then cut over v2 client `INC-0` `WP-01`–`WP-07`) with privacy-protected legacy snapshots (`WP-06`) and verified recovery in place beforehand.
2. **Existing-Account Bootstrap:** On first v2 sign-in, `ensureUserRoot` (`WP-06`) idempotently initializes missing `lifecycleState` (`schemaVersion: 2`, `dataGeneration: 1`, `deletionState: "none"`, `minAcceptedTime`) and `migrationCheckpoint` (`status: "pending"`) without overwriting existing profile/health fields.
3. **Mixed-Version Client Restrictions:** Older v1 clients lacking `schemaVersion >= 2` and `dataGeneration` are **blocked at the Firestore rules and Express API boundary** (`TC-SYNC-10`) so they cannot bypass `deletionState` locks or recreate deleted records.

### 3.4 Lazy Upcasting, Idempotent Backfill & Interrupted Recovery
- **Lazy Read-Time Upcasting:** v2 repository mappers upcast v1 `dailyCheckins`, `goals` (`scheduleVersions/1`), `healthProfile` (`consents: false`), and `lifecycleState` in memory on read.
- **Idempotent Backfill & Interrupted Recovery:** Background/manual backfill (`WP-06`/`WP-09`) synthesizes missing `healthRecords` using deterministic `{YYYY-MM-DD}_{metric}` IDs (`merge: false` only if absent; **never** overwrites `medical_report` records) and advances `users/{uid}.migrationCheckpoint.lastMigratedDate` per batch. If interrupted (reload, offline, token expiry), the next run resumes idempotently from `lastMigratedDate` without duplicating records (`TC-MIG-01`).

### 3.5 Ambiguous Legacy Sample Records (`P3-R003`)
- Existing v1 accounts that previously toggled sample data (`healthguardian_is_sample_profile` in `localStorage` or un-tagged legacy check-ins created alongside `GAP-001A`) may contain mixed sample and real records with ambiguous provenance.
- **Quarantine & User-Review Rule:** Migration must **never silently delete** or **silently merge** ambiguous records as confirmed clinical history. Instead, `migrationCheckpoint` flags detected ambiguous legacy records as `provenance: "legacy_ambiguous"` in a dedicated review prompt where the authenticated owner explicitly chooses **Keep as Personal History** or **Discard** (`TC-MIG-02`).

### 3.6 Safe Rollback Boundaries
- **Prohibited Rollback:** Never roll back to `0dc3e7b` or any commit containing `GAP-001A`, `GAP-001B`, `GAP-003`, `GAP-005`, or unguarded AI/web-search paths.
- **Minimum Safe Rollback Release:** `v2.0.0-p0-patched` (`INC-0` exit gate passed). If a later increment (`INC-1`–`INC-5`) regresses, roll back application code only to `v2.0.0-p0-patched` while retaining `v2` Firestore documents (v2-compatible `INC-0` rules/mappers ignore unknown optional subcollections).
