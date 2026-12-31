# `WP-20A` Baseline and Verification Results

## 1. Repository & Prerequisite Baseline (Step 3)
- **Branch:** `review/tracking-reliability`
- **Commit SHA:** `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`
- **Initial Working Tree:** `?? docs/sdlc/` (clean source tree)
- **Tooling:** Node.js `v22.21.0`, npm `10.9.4`, Java `25+37-LTS-3491`, Firebase CLI `15.9.1`

## 2. Pre-Implementation Baseline Measurements (Step 4)

| Check | Command | Exit Code | Measured Result |
|---|---|---:|---|
| **TypeScript** | `.\frontend\node_modules\.bin\tsc.cmd -p .\frontend\tsconfig.json --noEmit` | `0` | `0` TypeScript errors |
| **Tracking Tests** | `node --test frontend/tests/tracking.test.mjs` | `0` | `9 / 9` subtests passed |
| **AI Router (Mock)** | `npm run test:ai-router` | `0` | `7 / 7` scenarios (`TEST A`–`G`) passed |
| **i18n Audit** | `npm run test:i18n` | `0` | `309 / 309` assertions passed |
| **Live AI Smoke** *(non-CI, excluded per `WP20A-R001`)* | `npm run test:ai-providers` | `0` | **Provider failures observed:** OpenRouter/Groq malformed/empty; Cerebras `HTTP 402` (exit `0` is script-level only, NOT provider pass; excluded from CI until `OAD-004`) |
| **Full Lint** | `npm run lint` | `1` | `✖ 101 problems (90 errors, 11 warnings)` (Prettier + `react-refresh`; not fixed in `WP-20A`) |
| **Production Build** | `npm run build` | `0` | `✓ built in 14.57s` (with Vite >500 kB chunk warnings) |
| **Dependency Check** | `npm ls --depth=0` (root / `frontend` / `backend`) | `1` / `0` / `0` | `frontend` & `backend` clean (`0`); root reports missing `cross-env`, `dotenv`, `express`, `firebase-admin`, `zod` (installed in `backend/node_modules`) |

## 3. Post-`WP-20A` Verification Results (`TC-CI-01`)

| Check | Command | Exit Code | Measured Result |
|---|---|---:|---|
| **Unit CI Suite** | `npm run test:ci:unit` | `0` | `ci-unit-smoke.test.mjs` (`5/5` pass), `tracking.test.mjs` (`9/9` pass), `test:ai-router` (`7/7` pass), `test:i18n` (`309/309` pass) |
| **Emulator CI Suite** | `npm run test:ci:emulator` | `0` | Auth (`9099`) & Firestore (`8080`) emulators started under `demo-healthguardian-test`, seeded & verified `emulator-smoke.test.mjs` (`1/1` pass), cleaned up, shut down cleanly |
| **Existing Failures vs. New** | — | — | `0` new failures introduced; existing `npm run lint` (`90` errors, `11` warnings) and root `npm ls` status preserved unchanged |

> **Scope Boundary:** `WP-03` security rules, `WP-07` `DEC-034` sync tests, and all `WP-01`–`WP-22` feature tests remain **Not Executed**.
