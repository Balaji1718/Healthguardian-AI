# WP-17 Verification Results

## 1. Execution Environment
- **Repository:** `D:\healthguardian-ai`
- **Branch:** `review/tracking-reliability`
- **Test Environment:** Isolated `demo-healthguardian-test` Auth + Firestore Emulators (`ci-emulator-launch.mjs`, fail-closed `test-env-guard.mjs`, synthetic fixtures only). Zero production calls or live AI provider calls.

---

## 2. Static Checks & Production Build

| Check | Command | Exit Code | Result |
|---|---|---|---|
| Prettier | `Push-Location frontend; .\node_modules\.bin\prettier.cmd --check src/services/notifications/webPush.ts src/services/firebase/repositories.ts src/routes/app/notifications.tsx` | `0` | All matched files use Prettier code style |
| ESLint | `Push-Location frontend; .\node_modules\.bin\eslint.cmd ...` | `0` | `0` errors, `0` warnings |
| TypeScript | `Push-Location frontend; .\node_modules\.bin\tsc.cmd -p tsconfig.json --noEmit` | `0` | Clean typecheck |
| Node Syntax | `node --check backend/notification-policy.js backend/wp17-routes.js backend/notification-jobs.js backend/wp02-routes.js backend/server.js frontend/public/sw.js frontend/tests/wp17-notifications.test.mjs scripts/tests/wp17-emulator.test.mjs scripts/run-unit-tests.mjs scripts/run-emulator-tests.mjs` | `0` | Valid syntax on all checked files |
| Production Build | `npm run build` | `0` | `2702 modules transformed`, built in `8.18s` |

---

## 3. Unit Test Results (`npm run test:ci:unit` — Exit Code `0`)

Verbatim suites executed by `scripts/run-unit-tests.mjs` (**93 / 93** `node --test` assertions passed across 18 suites, `0` failed, `0` skipped, plus `test:ai-router` and `test:i18n`):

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
17. `frontend/tests/wp16-i18n-a11y.test.mjs`: `7 / 7` passed (`0` failed, `0` skipped)
18. `frontend/tests/wp17-notifications.test.mjs`: `3 / 3` passed (`0` failed, `0` skipped)
    - `WP-17: wrap-around and same-day quiet hours evaluate timezone accurately`
    - `WP-17: buildGenericPushPayload produces EN/TA/HI non-PHI text & assertNoPhiInPushPayload rejects PHI`
    - `WP-17: single unified sw.js, no competing firebase-messaging-sw.js, & notifications UI wired`
19. `npm run test:ai-router`: exited `0` (`49 / 49 (100%)`)
20. `npm run test:i18n`: exited `0` (`PASSED: 298`, `FAILED: 0`)

---

## 4. Emulator Integration Results (`npm run test:ci:emulator` — Exit Code `0`)

Total across `scripts/run-emulator-tests.mjs`: **41 / 41 passed** (`0` failed, `0` skipped, clean teardown), including `scripts/tests/wp17-emulator.test.mjs`:
- `firestore.rules`: owner `notifications` create/update (`delivered` -> `dismissed`) allowed (`200`); direct client `DELETE` on `notifications` and `deviceTokens` denied (`403`); direct client access to `notificationControls`, `notificationSchedules`, `notificationJobs`, and `pushTokenOwners` denied (`403`).
- `drainNotifications({ nowMsFn, sendUserPushFn })`: during quiet hours (`23:30` IST), defers `dueAt` to `07:00` IST AND extends `expiresAt` to `08:00` IST (`0` pushes); after quiet hours (`07:05` IST) with `pushEnabled: false`, marks inbox `status: "delivered"` with `0` pushes and no `pushStatus` field, allowing immediate client `PATCH` `status: "read"` (`200`) under real `firestore.rules`.
- `POST /api/notifications/tokens/register` & `/revoke`: handles tokens containing `/` (`tok/with/slash/synthetic-001`) cleanly, binds `pushTokenOwners/{tokenHash}` to `demo-user-wp17`, transfers ownership cleanly on shared-device handoff to `demo-user-wp17-b`, denies cross-user revoke (`403`), and revokes cleanly for the active owner.
- `POST /api/account/delete`: deletes `notificationControls`, `notificationSchedules`, `notificationJobs`, and `pushTokenOwners` for `demo-user-wp17` while leaving `demo-user-wp17-b` untouched.
