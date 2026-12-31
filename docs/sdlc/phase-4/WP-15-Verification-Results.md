# WP-15 Verification Results

## 1. Execution Environment
- **Repository:** `D:\healthguardian-ai`
- **Branch:** `review/tracking-reliability`
- **Test Environment:** Isolated `demo-healthguardian-test` Auth + Firestore Emulators (`ci-emulator-launch.mjs`, fail-closed `test-env-guard.mjs`, synthetic fixtures only). Zero production calls or live AI provider calls.

---

## 2. Static Checks & Production Build

| Check | Command | Exit Code | Result |
|---|---|---|---|
| Prettier | `Push-Location frontend; .\node_modules\.bin\prettier.cmd --check src/features/backup/destinationAdapter.ts src/features/backup/BackupRestorePanel.tsx src/services/firebase/repositories.ts` | `0` | All matched files use Prettier code style |
| ESLint | `Push-Location frontend; .\node_modules\.bin\eslint.cmd ...` | `0` | `0` errors, `0` warnings |
| TypeScript | `Push-Location frontend; .\node_modules\.bin\tsc.cmd -p tsconfig.json --noEmit` | `0` | Clean typecheck |
| Node Syntax | `node --check backend/wp15-routes.js backend/server.js frontend/tests/wp15-backup-lifecycle.test.mjs scripts/tests/wp15-emulator.test.mjs scripts/run-unit-tests.mjs scripts/run-emulator-tests.mjs` | `0` | Valid syntax on all checked files |
| Production Build | `npm run build` | `0` | `2702 modules transformed`, built in `7.29s` |

---

## 3. Unit Test Results (`npm run test:ci:unit` — Exit Code `0`)

Verbatim suites executed by `scripts/run-unit-tests.mjs` (**83 / 83** `node --test` assertions passed across 16 suites, `0` failed, `0` skipped, plus `test:ai-router` and `test:i18n`):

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
16. `frontend/tests/wp15-backup-lifecycle.test.mjs`: `5 / 5` passed (`0` failed, `0` skipped)
    - `WP-15: ManualDownloadAdapter reports supportsAppManagedDelete=false and honest disclosure`
    - `WP-15: ExternalCloudStubAdapter fails closed with DESTINATION_NOT_CONFIGURED and 0 network calls`
    - `WP-15: ConnectedFolderAdapter writes encrypted backups and deletes only app-managed UID files`
    - `WP-15: BackupRestorePanel surfaces OAD-002 destination status and cleanup scope disclosure`
    - `WP-15: WP15-R001/R003 collision-free UID filenames, permission deny & stream abort`
17. `npm run test:ai-router`: exited `0` (`49 / 49 (100%)`)
18. `npm run test:i18n`: exited `0` (`PASSED: 309`)

---

## 4. Emulator Integration Results (`npm run test:ci:emulator` — Exit Code `0`)

Total across `scripts/run-emulator-tests.mjs`: **40 / 40 passed** (`0` failed, `0` skipped), including `scripts/tests/wp15-emulator.test.mjs`:
- Unauthenticated `POST /api/backup/cleanup` and `POST /api/backup/snapshots/:id/delete` return `401 UNAUTHENTICATED`.
- Uninitialized `lifecycleState/main` fails closed with `409 LIFECYCLE_UNINITIALIZED`; `deletionState: "deleting_account"` and missing `deletionState` fail closed with `409 DELETION_IN_PROGRESS`.
- Invalid `keepLatest` (`0`, `999`, `1.5`) returns `400 INVALID_CLEANUP_POLICY`; unsafe `backupId` (`bad$id`) returns `400 INVALID_SNAPSHOT_ID`.
- `POST /api/backup/cleanup` (`{ keepLatest: 3, pruneExpired: true }`) returns `hasMore: false` and `prunedSnapshots`, marks expired + oldest excess snapshots `deletionStatus: "deleted"`, retains the 3 newest active snapshots, and leaves `demo-user-b`'s snapshot untouched.
- `POST /api/backup/snapshots/:id/delete` marks an active snapshot `deletionStatus: "deleted"` with `scopeDisclosure` and returns `404 SNAPSHOT_NOT_FOUND` for missing IDs.
