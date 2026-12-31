# `WP-03` Implementation Report — Least-Privilege Firestore Rules, Composite Indexes & Operational Isolation

## 1. Work Package Scope & Traceability
- **Work Package:** `WP-03` (`INC-0`, P0 Foundation)
- **Requirements / Capabilities / Gaps:** `FR-001`, `FR-007`, `NFR-001` | `FE-001`, `FE-002`, `FE-047` | `GAP-005`

## 2. Files Created & Modified
- **Created:**
  - `firestore.rules` — Replaces `docs/Firebase-rules.js`'s recursive `match /{document=**}` wildcard (`GAP-005`) with explicit per-collection, per-operation authorization, strict `keys().hasOnly`/`hasAll` field-level validation, deny-by-default for undeclared collections, `schemaVersion >= 2` (no downgrade), `dataGeneration` exact matching against `lifecycleState/main`, `deletionState == 'none'` write-blocking, `allow delete: if false` on lifecycle-sensitive entities (`WP03-R001`), immutable `trackerDefinitions/*/versions/*` and `goals/*/scheduleVersions/*` (`string(version) == docId`), client provenance/role/backup-status locks (`WP03-R003`), and server-only protection for operational/derived collections.
  - `firestore.indexes.json` — Contains the 3 justified composite indexes on `healthRecords` (`(metric, recordedAt)`, `(sourceType, recordedAt)`, `(userVerified, recordedAt)`), removing redundant single-field entries (`WP03-R005`).
  - `scripts/tests/firestore-rules.test.mjs` — 16 explicitly named emulator authorization tests executed with real Auth Emulator ID tokens (`demo-user-a`, `demo-user-b`, `demo-user-deleting`, `demo-user-no-lifecycle`) and unauthenticated requests.
- **Modified:**
  - `firebase.json` — Bound `firestore.rules` and `firestore.indexes.json` for isolated emulator execution.
  - `scripts/run-emulator-tests.mjs` — `verifyOwnedEmulatorInstance()` validates loopback `FIREBASE_EMULATOR_HUB`, queries `GET /emulators`, verifies Auth/Firestore ports match `firebase.json` (`9099`/`8080`), and checks endpoint health before fixture cleanup (`WP03-R004`).
  - `scripts/synthetic-fixtures.mjs` — Added `demo-user-deleting` (`deletionState: "wiping_health"`) and `demo-user-no-lifecycle` (`lifecycleState/main` omitted) for owner-scoped fixture setup only.
  - `scripts/tests/ci-unit-smoke.test.mjs` — Added `WP03-R004` `verifyOwnedEmulatorInstance` negative/positive tests (`10 / 10` total).

## 3. Migration, Synchronization & Deployment Boundaries (Step 5)
- **Rejected v1 Client Operations:** Existing v1 clients that lack `schemaVersion >= 2`, `dataGeneration`, or an initialized `users/{uid}/lifecycleState/main` document will be **rejected** (`403 PERMISSION_DENIED`) by `firestore.rules`. Rules were intentionally **not** weakened to accommodate unmigrated v1 writes.
- **Unfinished Dependencies:** `WP-06` (existing-account bootstrap + legacy snapshot), `WP-07` (`DEC-034` sync), and `WP-02` (deletion jobs) are **not yet implemented** and remain unverified at integration level.
- **Deployment Blocked:** Neither `firestore.rules` nor `firestore.indexes.json` has been deployed to production. Production activation remains blocked until `WP-06`/`WP-07`/`WP-02` completion and a coordinated cutover procedure.
