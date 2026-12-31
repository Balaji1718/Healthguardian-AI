# WP-05 — Verification Results (Device Mode, UID Isolation & Logout Guard)

## 1. Automated Verification Summary

All checks ran after the final `WP05-R001`–`R004` edits (`task-1417`, synthetic fixtures only, zero live AI provider calls, zero outbound emails):

| Check / Command | Exit Code | Scope & Result |
|---|---|---|
| Frontend Prettier (`prettier.cmd --write`) | `0` | Formatting clean across all modified/new `WP-05` files |
| Frontend ESLint (`eslint.cmd` on all 16 changed/new frontend files) | `0` | `0` errors, `0` warnings |
| Frontend TypeScript (`tsc.cmd -p tsconfig.json --noEmit`) | `0` | `0` type errors |
| Script Syntax (`node --check`) | `0` | `run-unit-tests.mjs`, `wp05-device-isolation.test.mjs`, `wp07-sync-queue.test.mjs` valid |
| `npm run test:ci:unit` | `0` | All unit suites passed (`ci-unit-smoke` `10/10`, `test-wp04-security` `9/9`, `wp06-bootstrap-safety` `5/5`, `sample-sandbox` `6/6`, `tracking` `9/9`, `wp05-device-isolation` `4/4`, `wp07-sync-queue` `5/5`, `test:ai-router` `7/7`, `test:i18n` `49/49` + `309/309` runtime audit) |
| `npm run test:ci:emulator` | `0` | **24 / 24** Firebase Auth + Firestore Emulator tests passed (`demo-healthguardian-test`, `0` failed, `0` skipped, clean teardown) |
| `npm run build` | `0` | Vite production bundle built cleanly (`dist/`) |

---

## 2. `WP-05` Regression Coverage (`frontend/tests/wp05-device-isolation.test.mjs` — `4 / 4` Passed)

1. **`WP-05 (GAP-002)`:** Cross-account `folderAccess` and `documents` isolation — legacy `health_folder_handle` purged, User B cannot read User A's folder handle or local documents, and `deleteLocalDocument("user-b", docId)` throws `FORBIDDEN_LOCAL_DOC_ACCESS` while preserving User A's document.
2. **`WP-05 (Q-007)`:** `getDeviceMode` defaults safely to `"shared"`; `getUnsyncedOperationsForLogout` detects unsynced queued ops; `logout` in `"shared"` mode wipes local documents, queue entries, `hg.sync.lease.*`, and `hasCompletedGuide:*` despite a hung `unsubscribeWebPush` promise; `logout` in `"trusted"` mode with `discardUnsynced: false` preserves UID-scoped queue.
3. **`WP-05` Carry-Overs (`WP07-OBS-001`, `WP07-OBS-002`, `WP06-OBS-002`):** Enqueueing `op_drain_2` mid-drain confirms both `op_drain_1` and `op_drain_2` in one pass; offline lease fetch throws `OFFLINE_NO_LEASE`; HTTP `500` on `/api/account/bootstrap` throws `ACCOUNT_BOOTSTRAP_FAILED`.
4. **`WP-05` Review Corrections (`WP05-R001`, `WP05-R003`, `WP05-R004`):** Legacy unscoped `folder_file_meta` key (no `:`) purged on `getStoredFolderHandle` while preserving UID-scoped metadata; `getDeviceMode("user-b")` returns `"shared"` despite abandoned `hg.device_mode.pending === "trusted"`; shared-mode logout executes `unsubscribe -> signOut -> terminate -> clearIndexedDbPersistence -> onSharedReset`; `deleteAccount` invokes `unsubscribeWebPush(uid)` with timeout protection.
