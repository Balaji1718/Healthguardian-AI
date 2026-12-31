# WP-12 Verification Results

## 1. Execution Environment
- **Repository:** `D:\healthguardian-ai`
- **Branch:** `review/tracking-reliability`
- **Test Environment:** Isolated `demo-healthguardian-test` Auth + Firestore Emulators (`ci-emulator-launch.mjs`, fail-closed `test-env-guard.mjs`, synthetic fixtures only). Zero production calls or live AI provider calls.

---

## 2. Static Checks & Production Build

| Check | Command | Exit Code | Result |
|---|---|---|---|
| Prettier | `Push-Location frontend; .\node_modules\.bin\prettier.cmd --check src/services/ocr/ocr.ts src/features/reports/reportDrafts.ts src/features/reports/ReportVerificationPanel.tsx src/routes/app/reports.tsx src/services/firebase/repositories.ts src/services/firebase/auth.ts src/features/health/queries.ts src/features/health/queryKeys.ts` | `0` | All matched files use Prettier code style |
| ESLint | `Push-Location frontend; .\node_modules\.bin\eslint.cmd ...` | `0` | `0` errors, `0` warnings |
| TypeScript | `Push-Location frontend; .\node_modules\.bin\tsc.cmd -p tsconfig.json --noEmit` | `0` | Clean typecheck |
| Node Syntax | `node --check backend/wp12-routes.js backend/server.js frontend/tests/wp12-reports.test.mjs scripts/tests/wp12-emulator.test.mjs scripts/run-unit-tests.mjs scripts/run-emulator-tests.mjs` | `0` | Valid syntax on all checked files |
| Production Build | `npm run build` | `0` | `2698 modules transformed`, built in `22.53s` |

---

## 3. Unit Test Results (`npm run test:ci:unit` — Exit Code `0`)

Verbatim suites executed by `scripts/run-unit-tests.mjs` (**70 / 70** `node --test` assertions passed, `0` failed, `0` skipped, plus `test:ai-router` and `test:i18n`):

1. `scripts/tests/ci-unit-smoke.test.mjs`: `10 / 10` passed (`0` failed, `0` skipped)
2. `backend/test-wp04-security.js`: `9 / 9` passed (`0` failed, `0` skipped)
3. `frontend/tests/wp06-bootstrap-safety.test.mjs`: `5 / 5` passed (`0` failed, `0` skipped)
4. `frontend/tests/sample-sandbox.test.mjs`: `6 / 6` passed (`0` failed, `0` skipped)
5. `frontend/tests/tracking.test.mjs`: `9 / 9` passed (`0` failed, `0` skipped)
6. `frontend/tests/wp02-account-lifecycle.test.mjs`: `3 / 3` passed (`0` failed, `0` skipped)
7. `frontend/tests/wp05-device-isolation.test.mjs`: `4 / 4` passed (`0` failed, `0` skipped)
8. `frontend/tests/wp07-sync-queue.test.mjs`: `5 / 5` passed (`0` failed, `0` skipped)
9. `frontend/tests/wp08-checkin-integrity.test.mjs`: `3 / 3` passed (`0` failed, `0` skipped)
10. `frontend/tests/wp09-history-pagination.test.mjs`: `3 / 3` passed (`0` failed, `0` skipped)
11. `frontend/tests/wp10-custom-trackers.test.mjs`: `4 / 4` passed (`0` failed, `0` skipped)
12. `frontend/tests/wp11-routines.test.mjs`: `4 / 4` passed (`0` failed, `0` skipped)
13. `frontend/tests/wp12-reports.test.mjs`: `5 / 5` passed (`0` failed, `0` skipped)
    - `WP-12: UID-scoped report drafts survive reload, isolate users, and clear on verify/shared logout`
    - `WP-12: scanned/low-text PDF detection triggers fallback & manual warning, and useRemote=false makes 0 network calls`
    - `WP-12: reportMetaSchema & extractResults preserve qualitative/censored values and reject invalid metadata`
    - `WP12-R002: mixed digital + scanned PDF runs fallback only on low-text pages and merges in order`
    - `WP12-R003 & WP12-R001: clearSharedDeviceLocalState purges user drafts only, and invalidateReportRelatedQueries invalidates results`
14. `npm run test:ai-router`: exited `0`
15. `npm run test:i18n`: exited `0` (`PASSED: 309`)

---

## 4. Emulator Integration Results (`npm run test:ci:emulator` — Exit Code `0`)

Total across `scripts/run-emulator-tests.mjs`: **37 / 37 passed** (`0` failed, `0` skipped), including `scripts/tests/wp12-emulator.test.mjs`:
- `firestore.rules`: owner v2 `medicalReports` create allowed (`200`), direct client delete of `medicalReports` denied (`403`), direct client create of `sourceType: "medical_report"` `healthRecords` denied (`403`).
- `POST /api/reports/:id/confirm`: rejects unauthenticated (`401`), uninitialized lifecycle (`409 LIFECYCLE_UNINITIALIZED`), and unverified rows (`400 UNVERIFIED_ROW`); atomically writes `results/row-*` and canonical `healthRecords/{id}_row-*` (numeric and qualitative/censored `"<0.5"`), and supports post-verification re-verification (updating edited rows and deleting removed rows/canonical `healthRecords` with zero orphans).
- `POST /api/reports/:id/delete`: atomically deletes `medicalReports/{id}`, `results/*`, and linked `medical_report` `healthRecords`, writes `tombstones/report_{id}`, and preserves `daily_checkin` records.
