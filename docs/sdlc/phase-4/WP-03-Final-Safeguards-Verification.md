# `WP-03` Final Safeguards Verification (`WP03-FINAL-001`–`WP03-FINAL-003`)

- **Status:** `WP-03` is **Implementation-Complete** (independent verification pending combined `HealthGuardian-WP-04-Review.zip` review).
- **Commands Executed:**
  - `npm run test:ci:unit`: Exit `0` (`ci-unit-smoke.test.mjs` `10/10`, `sample-sandbox.test.mjs` `6/6`, `tracking.test.mjs` `9/9`, `test:ai-router` `7/7`, `test:i18n` `309/309`)
  - `npm run test:ci:emulator`: Exit `0` (`emulator-smoke.test.mjs` `1/1` + `firestore-rules.test.mjs` `16/16` = `17/17` passed under `demo-healthguardian-test`)

| Safeguard ID | Target & Fix | Measured Verification Outcome | Remaining Future WP Dependencies |
|---|---|---|---|
| **WP03-FINAL-001** | `firestore.rules` (`goals/{goalId}` `allow update`): forbids client removal, introduction, or modification of `progressValue` and `lastEvaluatedAt`. | `firestore-rules.test.mjs` Test `08`: direct `progressValue` modify (`403`), removal (`403`), reintroduction after absent (`403`), legitimate `title`/`status` update (`200`). | Deterministic goal progress updates assigned to `WP-11`. |
| **WP03-FINAL-002** | `firestore.rules` (`healthRecords/{recordId}` `allow update`): restricts client updates to `resource.data.sourceType in ['daily_checkin', 'verified_manual_entry']`. | `firestore-rules.test.mjs` Test `08`: client update to server-seeded `rep-1_row-1` (`medical_report`) rejected (`403`); legitimate manual `2026-01-15_bloodPressure` update allowed (`200`). | Full report correction & re-verification workflow assigned to `WP-12`. |
| **WP03-FINAL-003** | `scripts/ci-emulator-launch.mjs` + `scripts/run-emulator-tests.mjs`: pre-checks Auth (`9099`) & Firestore (`8080`) ports are free before launch, passes `HG_EMULATOR_RUN_NONCE` UUID, and validates `FIREBASE_EMULATOR_HUB` `/emulators`. | `ci-unit-smoke.test.mjs` Test `10`: matching-port hub without `HG_EMULATOR_RUN_NONCE` rejected (`FAIL_CLOSED`); occupied port `8080` rejected (`FAIL_CLOSED`); valid nonce+hub accepted. | Complex `DEC-034` sync (`WP-07`) & production migration (`WP-06`/Phase 6). |
