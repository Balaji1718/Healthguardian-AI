# Open architecture decisions requiring Product Owner approval

# Architecture decisions status (`OAD-001`–`OAD-006`)

This register preserves the history of the 6 Phase 2 architecture decisions:
- **`OAD-001`–`OAD-004`:** **Approved by Product Owner** (consolidated with full conditions in [11 — Approved Architecture Decisions](11-Approved-Architecture-Decisions.md)).
- **`OAD-005`–`OAD-006`:** **Open Mandatory External Verification Gates** (not Product Owner policy choices; remain open for Phases 5–6).

## Part A — Approved Product Owner Policy Decisions (`OAD-001`–`OAD-004`)

### OAD-001 — Retention periods, operational TTLs and backup count (`Q-005`, `DEC-033`, `FCC-004`, `FCC-010`) — **APPROVED (Modified Option A)**
- **Approved Status:** **Approved** — Personal health history retained while active; `aiUsage` (`35d`), terminal `notificationJobs` (`30d`), closed `supportTickets` (`180d`), `agentSessions` (configurable, default `90d`), `tombstones` & `operationReceipts` (`90d` conditional on safe replay/deletion protection via `dataGeneration` + `minAcceptedTime`), automatic managed backups (`latest 3`), app-managed cleanup only (no paid native TTL). See [11](11-Approved-Architecture-Decisions.md) §2.
  - **Option B:** Shorter operational TTLs (`7d` jobs, `30d` sessions) and `N=1` backup.
  - **Option C:** Unlimited retention (requires Blaze plan monitoring; risks quota exhaustion).
- **Justification, Cost & Privacy:** Option A keeps 100-user storage at `<15%` of Spark `1 GiB` (`$0`) while preserving auditability and privacy minimization.
- **Affected:** `FR-042`, `FR-046`, `FR-049`, `FR-052`, `FR-053`, `FR-061`, `FR-063`, `NFR-017`; Subsystems 10, 11, 13, 15, 16.
- **Blocking Status:** **Blocks Phase 4 (Implementation)** of cleanup jobs & backup pruning; **does not block Phase 3** planning if parameterized.

### OAD-002 — Automatic backup destination and cost policy (`Q-006`, `DEC-029`) — **APPROVED (Option A)**
- **Approved Status:** **Approved** — Local encrypted backups + optional user-authorized personal cloud storage (e.g., Google Drive candidate subject to technical/OAuth verification), separate revocable `docBackup` consent, no paid storage enabled automatically (paid storage preserved as future adapter). See [11](11-Approved-Architecture-Decisions.md) §2.
- **Problem & Context:** `Q-006` Option C requires automatic structured & consent-gated medical document backups plus multi-device recovery, but Cloud Storage for Firebase requires attaching a billing account (**Blaze plan**).
- **Existing Behavior:** Manual JSON export only; raw PDFs/images stored device-locally in IndexedDB (`FE-017`).
- **Options:**
  - **Option A (Recommended $0 Default):** Local download / File System Access folder + optional **user-authorized personal cloud drive** (e.g., user's own Google Drive `appDataFolder`) for cross-device encrypted backups. Zero app-hosting storage cost.
  - **Option B:** Firebase Cloud Storage on Blaze plan (bounded per-user quota, e.g. `50 MB/user`), requiring Owner billing account & budget alerts.
  - **Option C:** Structured backups in Firestore (`<=1 MB/snapshot`) + local-only raw documents (no cross-device raw document backup).
- **Justification, Cost & Privacy:** Option A honors `$0` free-tier constraints, gives true multi-device document recovery when user connects their Drive, and avoids silent paid cloud dependencies.
- **Affected:** `FR-060`–`FR-063`, `NFR-019`; Subsystems 7, 13, 14.
- **Blocking Status:** **Blocks Phase 3/4** backup adapter implementation.

### OAD-003 — Support operator and recipient policy (`Q-014`, `DEC-015`) — **APPROVED (Option A)**
- **Approved Status:** **Approved** — Authenticated owner-bound support requests, optional consented Resend email forwarding after authorized recipient configuration & provider verification, honest availability disclosure, no invented staffing/SLA. See [11](11-Approved-Architecture-Decisions.md) §2.
- **Problem & Context:** Authenticated `/api/support/email` (`FR-049`) writes `supportTickets` and optionally forwards via Resend, but no human operator staffing or recipient SLA is confirmed.
- **Existing Behavior:** `support.tsx` posts to unauthenticated `/api/support/email` without staffing disclosure.
- **Options:**
  - **Option A (Recommended):** Keep authenticated owner `supportRequests` + optional Resend forwarding to Owner's designated inbox, with explicit UI banner: *"Best-effort product feedback only — not monitored for medical or emergency help."*
  - **Option B:** Owner-only in-app feedback log without Resend email forwarding.
- **Justification, Cost & Privacy:** Option A fixes `GAP-003` security while staying within Resend free tier (`~100 emails/day` typical, unverified).
- **Affected:** `FR-049`; Subsystem 16.
- **Blocking Status:** **Blocks Phase 4** support forwarding config; **does not block Phase 3**.

### OAD-004 — AI / OCR / search provider allowlist (`Q-009`, `DEC-011`) — **APPROVED (Modified Option A)**
- **Approved Status:** **Approved** — Dynamic verified external provider allowlist (no arbitrary max provider count), mandatory 13-point provider qualification before enabling any provider, existing 11 unverified adapters disabled (not removed), equivalent primary/fallback privacy, no external integrations implemented/enabled in Phase 2. See [11](11-Approved-Architecture-Decisions.md) §2.
- **Problem & Context:** Baseline `ai-provider-router.js` configures 11 providers without verified data-retention agreements, and `Q-009` requires equivalent privacy enforcement across primary and fallback providers.
- **Existing Behavior:** 11 OpenAI-compatible/Cohere adapters + DuckDuckGo Instant Answer search.
- **Options:**
  - **Option A (Recommended):** Restrict production routing to a **vetted allowlist of ≤3 providers** whose API terms explicitly guarantee zero training/minimal retention on API inputs, disabling unvetted providers.
  - **Option B:** Keep all 11 providers enabled regardless of retention terms (violates `Q-009`).
- **Justification, Cost & Privacy:** Option A enforces `Q-009` and `NFR-004` privacy equivalence; core manual tracking remains 100% functional if all AI providers are disabled (`NFR-007`).
- **Affected:** `FR-013`–`FR-015`, `FR-025`, `FR-043`, `FR-045`, `FR-046`, `FR-050`, `NFR-004`; Subsystems 2, 7, 10.
- **Blocking Status:** **Blocks public release / AI enablement**; core non-AI Phase 3–4 work can proceed.

---

## Part B — External Clinical, Legal & Accessibility Release Gates (`OAD-005`, `OAD-006`)

*Note: These are mandatory external verification gates rather than unilateral Product Owner policy preferences; they cannot be bypassed by configuration.*

### OAD-005 — Qualified medical review & clinical approval gate (`Q-010`, `DEC-031`)
- **Problem & Context:** Risk scores, pattern thresholds, specialist mappings, anatomy interpretations, and multilingual emergency keywords (`en`/`ta`/`hi`) lack qualified medical review.
- **Options:** **Option A (Required by `Q-010`):** Keep `CLINICAL_REVIEW_APPROVED = false` (unreviewed clinical interpretations disabled) until qualified clinician signs off on exact `CLINICAL_MODEL_VERSION`.
- **Blocking Status:** **Blocks enabling clinical scores/specialist/anatomy interpretations & public release.**

### OAD-006 — Privacy, legal & WCAG 2.1 AA pre-release review (`Q-016`, `DEC-014`)
- **Problem & Context:** Target release jurisdictions, privacy policy/terms, and WCAG 2.1 AA compliance require formal pre-release verification.
- **Blocking Status:** **Blocks public release (Phase 6)**; WCAG 2.1 AA targets guide Phase 4 UI implementation and Phase 5 verification.
