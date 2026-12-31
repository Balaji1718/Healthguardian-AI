# Approved architecture decisions (`OAD-001`–`OAD-004`)

## 1. Purpose and boundary distinctions

This document consolidates the **four Product Owner architecture policy decisions (`OAD-001`–`OAD-004`)** approved during Phase 2 closure. It explicitly distinguishes:
1. **Approved Architecture Policy:** Owner-authorized direction recorded here (`OAD-001`–`OAD-004`) and in [16 — Approved Product Decisions](../16-Approved-Product-Decisions.md) (`Q-001`–`Q-016`).
2. **Completed Technical Design:** Architecture, schemas, API contracts, sync safeguards, and workflows specified in `11-Target-Architecture.md` and `phase-2/01`–`07`.
3. **Deferred Implementation:** Code changes, database migrations, and dependency changes reserved for **Phase 3–4**.
4. **Unverified Runtime Behavior:** Live Firebase emulator, Windows/Android OCR/perf, push delivery, and provider qualification checks reserved for **Phase 5–6**.
5. **Mandatory External Release Gates:** `OAD-005` (Qualified Clinical Review) and `OAD-006` (Legal, Privacy & WCAG 2.1 AA Review) — **not** Product Owner policy choices and **not** completed.

---

## 2. Consolidated approved architecture decisions

### OAD-001 — Modified Option A: Balanced retention
- **Approved Option:** Modified Option A (`Q-005`, `DEC-033`).
- **Approved Scope & Conditions:**
  - Personal health history retained while account is active unless explicitly deleted.
  - `aiUsage` counters: `35 days`; terminal `notificationJobs`: `30 days`; closed `supportTickets`: `180 days`; `agentSessions`: user-configurable, default `90 days`.
  - `tombstones` and `operationReceipts`: `90 days`, **strictly conditional upon mandatory safe replay and deletion protection** (`lifecycleState.dataGeneration` exact matching + `minAcceptedTime` server-enforced expiry; pruning must never allow stale or previously committed operations to execute again).
  - Automatic managed backups capped at the latest `3` snapshots.
  - Application-managed bounded cleanup within free-tier quotas; **no paid native Firestore TTL**.
- **Affected Requirements & DECs:** `FR-042`, `FR-046`, `FR-049`, `FR-052`, `FR-053`, `FR-061`, `FR-063`, `NFR-017`; `Q-005`, `DEC-009`, `DEC-028`, `DEC-033`, `DEC-034`.
- **Implementation & Verification Obligations:** Implement bounded cleanup (`<=200 deletes/run`) in `Phase 4`; verify receipt/tombstone pruning + `minAcceptedTime` + `dataGeneration` rejection in emulator (`Phase 5`).

### OAD-002 — Option A: Local and user-owned cloud backup
- **Approved Option:** Option A (`Q-006`, `DEC-029`).
- **Approved Scope & Conditions:**
  - Local encrypted backups (`AES-256-GCM` + `PBKDF2`/`Argon2id`) and optional user-authorized personal cloud storage (e.g., Google Drive `appDataFolder`, subject to technical & OAuth verification).
  - Automatic scheduled backups only where destination capabilities support it (no guaranteed background execution when browser is closed); backup reminders are **never** reported as completed automatic backups.
  - Cross-device recovery through authorized cross-device destinations; verified backup deletion only where supported (independent downloads are **not** remotely deletable).
  - Separate, explicit, revocable medical document backup consent (`FR-062`); versioned archive formats (`FR-059`); **no paid storage services enabled automatically** (paid cloud storage preserved as a future adapter requiring separate explicit Owner approval).
- **Affected Requirements & DECs:** `FR-051`, `FR-059`–`FR-063`, `NFR-019`; `Q-006`, `Q-009`, `DEC-005`, `DEC-009`, `DEC-023`, `DEC-029`.
- **Implementation & Verification Obligations:** Implement `BackupDestinationAdapter` with `DestinationCapabilities` in `Phase 4`; verify Google Drive OAuth/quota & encryption/restore preview in `Phase 5`.

### OAD-003 — Option A: Authenticated in-app support with optional email forwarding
- **Approved Option:** Option A (`Q-014`, `DEC-015`).
- **Approved Scope & Conditions:**
  - Authenticated, owner-bound support requests (`FR-049`, `GAP-003` fix); bug reports, feature suggestions, general feedback; persistent request history & lifecycle status (`cancel`/`close`).
  - Optional email forwarding via Resend **only** after explicit user consent and authorized recipient configuration + provider verification.
  - Sensitive health-information minimization, deduplication, authorization, and rate limiting.
  - Honest disclosure of support availability; **no invented recipient, staffing commitment, or response-time SLA**; never presented as monitored medical or emergency assistance.
- **Affected Requirements & DECs:** `FR-049`, `NFR-002`, `NFR-003`; `Q-014`, `DEC-015`, `DEC-021`.
- **Implementation & Verification Obligations:** Enforce Bearer auth + rate limits in `Phase 4`; configure authorized recipient & verify Resend delivery in `Phase 6` (`OAD-004` / external check).

### OAD-004 — Modified Option A: Dynamic verified provider allowlist
- **Approved Option:** Modified Option A (`Q-009`, `DEC-011`).
- **Approved Scope & Conditions:**
  - Dynamic verified external provider allowlist (**no arbitrary permanent maximum provider count**).
  - **Do NOT automatically authorize the existing 11 configured providers.** Unverified adapters remain disabled in code (not removed merely because currently ineligible).
  - Equivalent privacy enforcement across primary and fallback providers; purpose-specific authorization; no unauthorized paid provider usage; deterministic core operation when external providers are unavailable (`NFR-007`).
  - **Mandatory 13-Point Provider Qualification** required before any provider receives authorized data: (1) official API terms, (2) acceptable data retention, (3) model-training & data-use restrictions, (4) purpose-specific privacy suitability, (5) API compatibility, (6) verified free-tier limitations, (7) rate limits & usage budgets, (8) response reliability, (9) structured-output validation, (10) timeout & failure handling, (11) data minimization, (12) consent enforcement, (13) provider suspension & requalification procedures.
  - **No external provider integrations implemented or enabled during Phase 2.**
- **Affected Requirements & DECs:** `FR-013`–`FR-015`, `FR-025`, `FR-043`, `FR-045`, `FR-046`, `FR-050`, `NFR-004`, `NFR-011`; `Q-009`, `DEC-011`, `DEC-021`.
- **Outstanding External Feasibility Checks:** Vendor-by-vendor 13-point qualification audit before enabling any external AI/OCR/search provider (`Phase 5`/`Phase 6`).
