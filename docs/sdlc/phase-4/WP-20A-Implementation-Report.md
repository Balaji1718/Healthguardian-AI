# `WP-20A` Implementation Report — Early Verification Infrastructure & Baseline Capture

## 1. Work Package Scope
- **Work Package:** `WP-20A` (`INC-0`, P0 Foundation, part of `FE-049` / `NFR-018`)
- **Objective:** Establish isolated Firebase Auth + Firestore Emulator configuration, synthetic test fixtures, fail-closed production environment guards, separated `test:ci:unit` and `test:ci:emulator` scripts, and capture the pre-implementation baseline without modifying application source code or fixing unrelated lint/app defects.

## 2. Files Created and Modified
- **Created:**
  - `firebase.json` — Emulator-only configuration (`auth` on `127.0.0.1:9099`, `firestore` on `127.0.0.1:8080`, `ui.enabled: false`).
  - `scripts/test-env-guard.mjs` — Fail-closed validator (`SYNTHETIC_PROJECT_ID = "demo-healthguardian-test"`). Rejects `NODE_ENV=production`, non-`demo-*` project IDs, `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_SERVICE_ACCOUNT_JSON`, live AI/Resend keys, and non-loopback emulator hosts.
  - `scripts/synthetic-fixtures.mjs` — Deterministic `seedSyntheticFixtures()` and `clearSyntheticFixtures()` for synthetic users (`demo-user-a`, `demo-user-b` `@example.test`) and synthetic records (`2026-01-15_bloodPressure`, `2026-01-15_heartRate`).
  - `scripts/run-unit-tests.mjs` — Isolated unit CI runner (`ci-unit-smoke.test.mjs`, `frontend/tests/tracking.test.mjs`, mocked `test:ai-router`, `test:i18n`).
  - `scripts/run-emulator-tests.mjs` — Isolated emulator runner (clears, seeds, runs `emulator-smoke.test.mjs`, clears in `finally`).
  - `scripts/tests/ci-unit-smoke.test.mjs` — 5 unit tests verifying fail-closed rejection of production project IDs, service account credentials, live AI keys, and non-local emulator endpoints.
  - `scripts/tests/emulator-smoke.test.mjs` — Emulator integration test verifying seeded synthetic users and Firestore records.
- **Modified:**
  - `package.json` — Added `test:ci:unit` and `test:ci:emulator` while keeping `test:ai-providers` separated from CI.

## 3. Technical Decisions & Dependency Changes
- **New Dependencies Installed:** `0` (reused Node 22 `node:test`, native `fetch`, and globally installed `firebase-tools` `15.9.1` + Java `25+37-LTS-3491`).
- **Environment Isolation:** `run-unit-tests.mjs` and `run-emulator-tests.mjs` explicitly strip `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and live AI/Resend keys, and enforce `demo-healthguardian-test` + loopback emulator hosts. Existing `.env` files and `frontend/tests/tracking.test.mjs` were left untouched.

## 4. Security & Environment-Isolation Checks (`WP20A-R001`–`WP20A-R003`)
- **Live Provider Exclusion (`WP20A-R001`):** `test:ai-providers` is preserved in `package.json` but excluded from `test:ci:unit`, `test:ci:emulator`, and all routine regression runs until `OAD-004` qualification. Note: in the earlier pre-implementation baseline run, `test:ai-providers` exited `0` even though OpenRouter/Groq returned malformed/empty responses and Cerebras returned `HTTP 402` — exit `0` does not mean provider verification passed.
- **Root vs. Backend Dependency Boundary (`WP20A-R002`):** Root `package.json` declares `cross-env`, `dotenv`, `express`, `firebase-admin`, and `zod`, but `install:all` runs `npm --prefix backend install && npm --prefix frontend install --include=dev`. All 5 packages are installed in `backend/node_modules` (`npm --prefix backend ls --depth=0` exits `0`), whereas root `node_modules` lacks them (`npm ls --depth=0` exits `1`). Classified as an existing non-blocking package-boundary inconsistency; no duplicate packages installed.
- **Source-Level Guard & Isolation (`WP20A-R003`):**
  - `run-unit-tests.mjs` and `run-emulator-tests.mjs` validate `assertIsolatedTestEnv(..., process.env)` **before** constructing the sanitized child environment, and `synthetic-fixtures.mjs` validates `assertIsolatedTestEnv("emulator")` (requiring `demo-healthguardian-test` and loopback `127.0.0.1`/`localhost` hosts) before any Auth/Firestore Emulator REST call or cleanup.
  - `ci-unit-smoke.test.mjs` (`9 / 9` pass) verifies fail-closed `FAIL_CLOSED` rejection of `demo-unrelated`, conflicting project IDs, production project IDs, `GOOGLE_APPLICATION_CREDENTIALS`, live AI keys, missing emulator hosts, non-local emulator endpoints, and `finally` cleanup on test/seed failure.
  - `backend/ai-provider-router.js` skips `dotenv.config(...)` when `NODE_ENV === "test"`, so `npm run test:ci:unit` and `npm run test:ci:emulator` load zero `.env` files.

## 5. Acceptance Criteria Results
- Isolated Firebase Auth & Firestore Emulator startup/shutdown: **Pass**
- Synthetic fixture seeding & deterministic cleanup: **Pass**
- `test:ci:unit` & `test:ci:emulator` scoped commands (without live AI/prod calls): **Pass**
- Existing `frontend/tests/tracking.test.mjs` preserved (`9 / 9` pass): **Pass**
- TypeScript (`tsc --noEmit`) & Production Build (`npm run build`) compatibility: **Pass**
- Note: `WP-03` security rules, `WP-07` `DEC-034` sync, and later WPs remain **Not Started / Not Executed**.

## 6. Rollback Instructions
1. Remove `"test:ci:unit"` and `"test:ci:emulator"` from `package.json`.
2. Delete `firebase.json`, `scripts/test-env-guard.mjs`, `scripts/synthetic-fixtures.mjs`, `scripts/run-unit-tests.mjs`, `scripts/run-emulator-tests.mjs`, and `scripts/tests/`.
Zero application source code or database state is affected.

## 7. Remaining Limitations & Recommended Next Work Package
- **Limitations:** `firebase.json` intentionally does not bind `firestore.rules` yet (`WP-03` deliverable); `npm run lint` retains `90` baseline formatting errors / `11` warnings (`WP-20B` scope); root `npm ls --depth=0` reports missing root packages that live in `backend/node_modules`.
- **Recommended Next Work Package:** `INC-0 — WP-01` (Sample/Demo Sandbox Isolation) and `WP-03` (Least-Privilege `firestore.rules` & Indexes), pending independent `WP-20A` review.
