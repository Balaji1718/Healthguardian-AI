# Dependency graph and implementation increments (`P3-R001` Acyclic)

## 1. Acyclic work package dependency graph

```mermaid
flowchart TD
  WP20A["WP-20A Early Verification & Emulator (INC-0, P0)"]
  WP20A --> WP01["WP-01 Sample Sandbox (INC-0, P0)"]
  WP20A --> WP03["WP-03 Rules, Indexes & v2 Gate (INC-0, P0)"]

  WP03 --> WP04["WP-04 OTP, Support Auth, Logger & Early Provider Gate (INC-0, P0)"]
  WP03 --> WP06["WP-06 Bootstrap, Legacy Export, Consents & Early Clinical Gate (INC-0, P0)"]
  WP03 --> WP09["WP-09 Error Propagation & 5yr Pagination (INC-1, P1)"]

  WP04 --> WP07["WP-07 DEC-034 Offline Sync & Leases (INC-0, P0)"]
  WP06 --> WP07
  WP07 --> WP05["WP-05 Shared-Device & Logout Guard (INC-0, P0)"]
  WP04 --> WP02["WP-02 Reauth-First Delete & Health Wipe (INC-0, P0)"]
  WP05 --> WP02
  WP07 --> WP02

  WP07 --> WP08["WP-08 Validation, Backdate, Null Clear, Multi-ID (INC-1, P1)"]
  WP08 --> WP10["WP-10 Custom Trackers 6 Types (INC-2, P1)"]
  WP10 --> WP11["WP-11 Routines, 90d Plans & Progress (INC-2, P1)"]

  WP05 --> WP12["WP-12 Reports, OCR Drafts & Atomic Delete (INC-3, P1)"]
  WP09 --> WP12
  WP06 --> WP13["WP-13 Emergency Gate All-Path & Dashboard Coverage (INC-3, P0/P1)"]
  WP12 --> WP13

  WP06 --> WP14["WP-14 Export, AES-256-GCM Backup & Restore (INC-4, P1)"]
  WP10 --> WP14
  WP11 --> WP14
  WP12 --> WP14
  WP14 --> WP15["WP-15 Dest Adapters & Bounded Cleanup (INC-4, P2)"]

  WP14 --> WP16["WP-16 i18n, Guide & WCAG 2.1 AA (INC-5, P1)"]
  WP16 --> WP20B["WP-20B Lint Cleanup & Bundle Optimization (INC-5, P1)"]
  WP05 --> WP17["WP-17 Inbox, Single SW & Quiet Hours (INC-5, P2)"]
  WP15 --> WP17
  WP10 --> WP19["WP-19 Verified AI Allowlist & Assisted Capture (INC-5, P2)"]
  WP19 --> WP18["WP-18 Multi-Session Read-Only Assistant (INC-5, P2)"]

  WP18 --> WP21["WP-21 P3 Voice, Adaptive Push, Search (INC-6, Deferred)"]
  WP13 --> WP22["WP-22 P3 3D Anatomy (INC-6, Deferred)"]
```

---

## 2. Execution-ready sequence for `INC-0` (P0 Foundation)

1. **Entry Criteria & Binding Safeguards:** Phase 3 accepted; clean checkout on `review/tracking-reliability` (`0dc3e7b`); no production Firebase credentials in test env. Note: Firebase Emulator setup is a **`WP-20A` deliverable** (not a pre-existing prerequisite). Early `INC-0` contract tests are separated from full integration tests requiring `WP-09`/`WP-12`/`WP-15`; `DEC-034` safety requirements are non-negotiable; privacy-protected legacy snapshots (`WP-06`) & coordinated client/rules cutover are required before migration; deferred features, unapproved AI providers, and unreviewed clinical outputs remain disabled.
2. **Exact Topological Work-Package Order:**
   - **Step 1 (`WP-20A`):** Capture baseline `tsc`/`build`/`lint` (`90` formatting errors, `11` warnings), configure Firebase Auth+Firestore Emulator, synthetic fixtures, and `test:ci:unit`/`test:ci:emulator`.
   - **Step 2 (`WP-01` & `WP-03` in parallel):** Isolate `demoSandbox:{uid}` (`GAP-001A`); author least-privilege `firestore.rules` (v2 schema gate, immutable `versions`/`scheduleVersions`, `deletionState` lock) + `firestore.indexes.json` (`GAP-005`).
   - **Step 3 (`WP-04` & `WP-06` in parallel):** Implement fail-closed OTP (`GAP-006`), Bearer-authenticated `/api/support/email` (`GAP-003`), redacting logger, early `PROVIDER_ALLOWLIST=[]` + server `consents` gate (`P3-R004`), idempotent `ensureUserRoot` (`GAP-004`), standalone legacy JSON snapshot export (`P3-R003`), `CLINICAL_REVIEW_APPROVED=false`, and `webSearch` executor block (`GAP-019`).
   - **Step 4 (`WP-07`):** Implement `DEC-034` sync (`POST /api/sync/session-lease`, `hg-sync-queue`, `operationReceipts`, `dataGeneration`, `minAcceptedTime`, `tombstones`, `expired_review` UX, CDN-free `sw.js`).
   - **Step 5 (`WP-05`):** Implement Trusted vs. Shared Device Mode, UID-namespaced IDB, and logout unsynced-record guard (`GAP-002`).
   - **Step 6 (`WP-02`):** Implement reauth-first account deletion (`GAP-001B`) and server-locked resumable health-data wipe (`FR-052`, `FR-053`).
3. **Verification Gates & Exit Criteria:** `TC-CI-01`, 2-UID + unauth + old-client emulator rules pass; `TC-SYNC-01`–`13` pass; wrong-password delete aborts with `0` loss; sample clear preserves real data; unauth `/api/support/email` returns `401`; unconsented AI returns `403`; `CLINICAL_REVIEW_APPROVED=false` verified; zero later-increment prerequisites.
