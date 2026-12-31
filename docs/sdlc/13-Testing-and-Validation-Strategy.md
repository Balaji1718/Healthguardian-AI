# Testing and validation strategy (`Phase 3 — Implementation Planning`)

## 1. Purpose and strict fixture rule

This strategy defines verification across all **82 requirements** (`63` FR + `19` NFR) and **50 capabilities** (`FE-001`–`FE-050`).
- **Synthetic Data Only:** Real personal health records, production credentials, and live user accounts must **never** be used as test fixtures.
- **Early Baseline & Honest Accounting (`WP-20A` vs. `WP-20B`):** Verification infrastructure, Firebase Emulator setup, and synthetic CI gates run first in `INC-0` (`WP-20A`), honestly recording the existing `90` lint formatting errors and `11` warnings without misrepresenting the baseline. Full lint/formatting cleanup and bundle-splitting optimization follow in `INC-5` (`WP-20B`).
- **No Unverified Claims:** Passing unit/mock suites during implementation does not substitute for Firebase emulator, real-device Windows/Android, or external clinical/legal validation. All `TC-*` entries in `05-Verification-Matrix.md` remain **Planned (Not Executed)**.

---

## 2. Five-tier verification separation

| Tier | When Executed | Scope & Environment |
|---|---|---|
| **Tier 1 — Implementation-Time Unit & Mock** | During `Phase 4` per Work Package | Pure domain logic (`checkinSchema`, `reviewPatch`, `evaluateGoalPeriod`, `emergency.ts`, `AES-256-GCM` crypto, upcasters, `DestinationCapabilities`) with mocked repositories/APIs. |
| **Tier 2 — Integration & Firebase Emulator** | `Phase 4` Increment Exit Gates | Local Firebase Auth + Firestore Emulator (`firestore.rules` 2-UID + unauth matrix, `runTransaction` `DEC-034` sync/pruning/tombstone tests, atomic report verify/delete, Express API Bearer/401/403/409/429 tests). |
| **Tier 3 — Phase 5 Formal Validation** | `Phase 5` (Pre-Release) | Full E2E Playwright/browser suites on Windows & Android: 5-year synthetic pagination (`M-04`), 90-day routine fixtures (`M-05`), warm offline/browser-close recovery (`M-07`), OCR 15 MiB/20p memory calibration (`Q-008`/`Q-013`), `en`/`ta`/`hi` runtime sweep, WCAG 2.1 AA audit (`OAD-006`), Google Drive OAuth/quota (`OAD-002`), and 13-point AI provider qualification (`OAD-004`). |
| **Tier 4 — External Clinical Review** | `Phase 5` Gate (`OAD-005`) | Qualified clinician review of emergency corpus (`en`/`ta`/`hi`), pattern thresholds, health scores, specialist mappings, and anatomy interpretations (`FR-030`, `FR-033`, `FR-047`, `FR-048`, `NFR-015`, `NFR-016`). |
| **Tier 5 — Phase 6 Deployment Verification** | `Phase 6` (Production/Staging) | Deployed `firestore.rules`/`indexes` parity, free-tier cron scheduler (`Q-011`), authorized support recipient & Resend delivery (`OAD-003`), Spark quota alarms (`NFR-017`), and legal/privacy policy sign-off (`OAD-006`). |

---

## 3. Domain-specific verification coverage

- **Auth, Account Isolation & Security Rules (`FR-001`–`FR-007`, `NFR-001`–`NFR-003`):** 2-UID + unauthenticated + privilege-escalation emulator matrix; OTP 503-fail-closed, restart, and replay-block tests; `/api/support/email` 401/forged-UID tests; PII/OTP log-redaction assertions.
- **`DEC-034` Sync, Conflicts, Replay & Deletion Protection (`FR-018`, `FR-052`, `FR-053`, `NFR-005`, `NFR-006`):** Negative & boundary tests in [05 — Verification Matrix](phase-3/05-Verification-Matrix.md) §2 (`TC-SYNC-01`–`13`, `TC-DEL-01`–`04`, `TC-SEC-01`–`03`) covering expired `syncLease`, cross-account lease misuse, `minAcceptedTime` pruning boundary, `dataGeneration` mismatch after wipe/restore/account-delete, `tombstones` after individual delete, `operationReceipts` deduplication after intervening writes, `expired_review` recovery UX, and v1/crafted-v2 bypass blocking.
- **Custom Trackers, Calendar & Routines (`FR-008`–`FR-012`, `FR-019`–`FR-021`, `FR-034`–`FR-036`):** 6 value-type CRUD + immutable version preservation; `0` vs `undefined` vs `null`; future-date rejection for observations; DST, TZ change, month-end clamping (`28/29/30/31`), 90-day partial periods, `scheduleVersions/{v}` preservation, and goal-reopening on historical correction.
- **Medical Reports, OCR & Clinical Safety (`FR-023`–`FR-033`, `FR-047`, `FR-048`, `NFR-015`, `NFR-016`):** Digital/scanned/mixed PDFs, reload draft recovery, emulator re-verify & atomic delete + 5-key cache invalidation, offline emergency corpus, and assertion that unreviewed clinical outputs remain disabled (`CLINICAL_REVIEW_APPROVED=false`).
- **Backup, Encryption & Migration (`FR-051`, `FR-059`–`FR-063`, `NFR-019`):** `AES-256-GCM` wrong-passphrase/tamper rejection, dry-run restore diff + cancel-0-writes, separate `docBackup` consent (`FR-062`), truthful `DestinationCapabilities` deletion (`FR-063`), v1→v2 lazy upcast, interrupted backfill checkpoint resume, and safe rollback boundary check.
- **AI Failures, Consent Revocation, Windows/Android, i18n, A11y & Budgets (`FR-013`–`FR-015`, `FR-042`–`FR-046`, `FR-050`, `FR-055`–`FR-058`, `NFR-004`, `NFR-007`, `NFR-009`–`NFR-014`, `NFR-017`, `NFR-018`):** All-AI-503 core E2E, `403 CONSENT_REQUIRED` on revoked consent, sensitive custom-tracker stripping, `webSearch` executor block, Windows/Android 360px & memory profiling, `en`/`ta`/`hi` 0-raw-key sweep, WCAG 2.1 AA audit, and `1`/`10`/`100`-user Spark quota simulation.

See [05 — Verification Matrix](phase-3/05-Verification-Matrix.md) for the complete requirement-level and negative/boundary test-case specification.
