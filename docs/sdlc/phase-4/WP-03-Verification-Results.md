# `WP-03` Verification Results

## 1. Executed Test Suites (Post-Final Edit)

| Suite / Check | Command | Exit Code | Measured Result |
|---|---|---:|---|
| **WP-20A Env Guard & WP-01 & Existing Unit CI** | `npm run test:ci:unit` | `0` | `ci-unit-smoke.test.mjs` (`10/10`), `sample-sandbox.test.mjs` (`6/6`), `tracking.test.mjs` (`9/9`), `test:ai-router` (`7/7`, `0` `.env` loads), `test:i18n` (`309/309`) |
| **WP-03 Emulator & Firestore Rules Suite** | `npm run test:ci:emulator` | `0` | `emulator-smoke.test.mjs` (`1/1`) + `firestore-rules.test.mjs` (`16/16` = `17/17` total passed) under `demo-healthguardian-test` |
| **TypeScript Validation** | `.\frontend\node_modules\.bin\tsc.cmd -p .\frontend\tsconfig.json --noEmit` | `0` | `0` errors |
| **Production Build** | `npm run build` | `0` | `✓ built in 7.01s` |

## 2. `firestore-rules.test.mjs` Individual Scenario Breakdown (`16 / 16` Passed)

| Test Case | Request Context | Expected Outcome | Observed Outcome |
|---|---|---|---|
| **01. Unauthenticated access** | No Bearer token | `403 PERMISSION_DENIED` on read & write | `403` on both (**Pass**) |
| **02. Legitimate owner read/create/update** | Synthetic `demo-user-a` token | `200 OK` on read, `revision=1` create, `revision=2` update | `200` on all 3 (**Pass**) |
| **03. Cross-account isolation & query** | `demo-user-a` token targeting `demo-user-b` | `403` on read, write, delete, `runQuery` | `403` on all 4 (**Pass**) |
| **04. Missing `schemaVersion`** | `demo-user-a` token | `403 PERMISSION_DENIED` | `403` (**Pass**) |
| **05. Invalid `schemaVersion` (v1) & downgrade** | `demo-user-a` token (`v1` check-in & `v2->v1` user root) | `403 PERMISSION_DENIED` | `403` on both (**Pass**) |
| **06. Missing, stale, & future `dataGeneration`** | `demo-user-a` token (`missing`, `0`, `2`) | `403 PERMISSION_DENIED` | `403` on all 3 (**Pass**) |
| **07. Root protected-field tampering** | `demo-user-a` token (`role: 'admin'`, `uid: 'demo-user-b'`, `accountStatus: 'suspended'`) | `403 PERMISSION_DENIED` | `403` on both (**Pass**) |
| **08. Nested protected-field tampering** | `demo-user-a` token (`consents` without `consentRevision++`, `goal.progressValue=99`) | `200` valid consent init; `403` un-bumped consent & forged progress | `200` init; `403` on both tamperings (**Pass**) |
| **09. Unknown & malformed fields** | `demo-user-a` token (`unknownEvilField`, mismatched `checkinId` vs `dateCivil`) | `403 PERMISSION_DENIED` | `403` on both (**Pass**) |
| **10. Privileged message-role forgery** | `demo-user-a` token (`user` vs `assistant`/`system`) | `200` `user`; `403` `assistant`/`system` | `200` `user`; `403` `assistant`/`system` (**Pass**) |
| **11. Medical-report provenance forgery** | `demo-user-a` token (`healthRecords` with `sourceType: 'medical_report'`) | `403 PERMISSION_DENIED` | `403` (**Pass**) |
| **12. Backup `deletionStatus` forgery** | `demo-user-a` token (`active` create vs `deleted` update) | `200` create; `403` `deleted` update | `200` create; `403` `deleted` (**Pass**) |
| **13. Direct deletion bypass blocked (`WP03-R001`)** | `demo-user-a` token `DELETE` on `healthRecords`, `dailyCheckins`, `backupSnapshots`, `users/{uid}` | `403 PERMISSION_DENIED` | `403` on all 4 (**Pass**) |
| **14. Invalid version doc ID & immutability** | `demo-user-a` token (mismatched `version:2` at `/1`, valid `/1` create, update, delete) | `403` mismatch; `200` create; `403` update/delete | Observed exact match (**Pass**) |
| **15. Missing `lifecycleState` & active `deletionState`** | `demo-user-no-lifecycle` & `demo-user-deleting` tokens | `403 PERMISSION_DENIED` | `403` on both (**Pass**) |
| **16. Operational & undeclared collections** | `demo-user-a` token on 11 server-only/derived/undeclared paths | `403 PERMISSION_DENIED` | `403` on all 11 (**Pass**) |

- **Unexpected Failures:** `0`.
- **Outstanding Integration Dependencies:** Deployed Firestore composite-index readiness (emulator-verified only), `WP-06` bootstrap, `WP-07` `DEC-034` sync transactions, and `WP-02` deletion jobs remain unverified.
