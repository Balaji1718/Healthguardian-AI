# WP-14 Verification Results

## 1. Execution Environment
- **Repository:** `D:\healthguardian-ai`
- **Branch:** `review/tracking-reliability`
- **Test Environment:** Isolated `demo-healthguardian-test` Auth + Firestore Emulators (`ci-emulator-launch.mjs`, fail-closed `test-env-guard.mjs`, synthetic fixtures only). Zero production calls or live AI provider calls.

---

## 2. Static Checks & Production Build

| Check | Command | Exit Code | Result |
|---|---|---|---|
| Prettier | `Push-Location frontend; .\node_modules\.bin\prettier.cmd --check src/features/backup/backupArchive.ts src/features/backup/BackupRestorePanel.tsx src/routes/app/settings.tsx src/services/firebase/paths.ts src/services/firebase/repositories.ts` | `0` | All matched files use Prettier code style |
| ESLint | `Push-Location frontend; .\node_modules\.bin\eslint.cmd ...` | `0` | `0` errors, `0` warnings |
| TypeScript | `Push-Location frontend; .\node_modules\.bin\tsc.cmd -p tsconfig.json --noEmit` | `0` | Clean typecheck |
| Node Syntax | `node --check backend/wp14-routes.js backend/server.js frontend/tests/wp14-backup-restore.test.mjs scripts/tests/wp14-emulator.test.mjs scripts/run-unit-tests.mjs scripts/run-emulator-tests.mjs` | `0` | Valid syntax on all checked files |
| Production Build | `npm run build` | `0` | `2701 modules transformed`, built in `8.83s` |

---

## 3. Unit Test Results (`npm run test:ci:unit` — Exit Code `0`)

Verbatim suites executed by `scripts/run-unit-tests.mjs` (**78 / 78** `node --test` assertions passed, `0` failed, `0` skipped, plus `test:ai-router` and `test:i18n`):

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
14. `frontend/tests/wp13-safety-dashboard.test.mjs`: `5 / 5` passed (`0` failed, `0` skipped)
15. `frontend/tests/wp14-backup-restore.test.mjs`: `3 / 3` passed (`0` failed, `0` skipped)
    - `WP-14: AES-256-GCM encrypt/decrypt round-trip uses random salt/IV and verifies payloadSha256`
    - `WP-14: wrong passphrase, tampered ciphertext, tampered checksum, short passphrase, bad version, excessive PBKDF2 iterations, missing payloadSha256 & wrong iv length fail closed`
    - `WP-14: settings.tsx mounts BackupRestorePanel once and passphrase never leaves browser`
16. `npm run test:ai-router`: exited `0`
17. `npm run test:i18n`: exited `0` (`PASSED: 309`)

---

## 4. Emulator Integration Results (`npm run test:ci:emulator` — Exit Code `0`)

Total across `scripts/run-emulator-tests.mjs`: **39 / 39 passed** (`0` failed, `0` skipped), including `scripts/tests/wp14-emulator.test.mjs`:
- `firestore.rules`: owner `backupSnapshots` create with `deletionStatus: "active"` allowed (`200`); forging `deletionStatus: "deleted"` denied (`403`); `PATCH` `deletionStatus` denied (`403`); direct client delete denied (`403`).
- `GET /api/backup/export`: exports seeded v2 collections (`profile`, `trackerDefinitions` + `versions`, `dailyCheckins`, `healthRecords`, `medicalReports` + `results`, `goals` + `scheduleVersions` + `periodLogs`) with valid `payloadSha256`, `truncatedCollections`, and exact `recordCounts`.
- `POST /api/backup/restore/preview`: rejects tampered `payloadSha256` (`400 CHECKSUM_MISMATCH`), rejects unsafe/traversal doc IDs (`../lifecycleState/main`, `foo/bar` -> `400 INVALID_ARCHIVE_SCHEMA`), performs `0` Firestore writes, and returns accurate diff counts (`willCreate: 10`).
- `POST /api/backup/restore/apply`: requires `confirmRestore: true` (`400 CONFIRMATION_REQUIRED`), restores all 10 documents into `demo-user-wp14` with `dataGeneration: 2` (leaving `demo-user-b` untouched), ignores injected `lifecycleState`, skips all 10 idempotently on re-apply, and supports `overwrite_matching` (`willUpdate > 0` + overwrite).
