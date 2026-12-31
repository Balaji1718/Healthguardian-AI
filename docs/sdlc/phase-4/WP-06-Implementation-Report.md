# WP-06 — Implementation Report: Account Bootstrap, Non-Destructive Migration Foundations & Early Clinical Safety Gate (Final Integration Update)

## 1. Scope & Baseline

- **Work Package:** `WP-06` (`INC-0` Step 3) + `WP-04` Firebase Emulator Integration (`WP04-INT-001`, `WP04-INT-002`)
- **Requirements Covered:** `FR-004`, `FR-005`, `FR-007`, `FR-025`, `FR-041`, `FR-042`, `FR-043`, `FR-054`, `NFR-015`, `OAD-005` early safety gate, `P3-R003` standalone pre-migration snapshot, `P3-R004` early clinical safety gate
- **Status:** **Implemented & Verified (Pending Independent Review)**
- **Boundary:** No `WP-07`, `WP-05`, `WP-02`, or `INC-1` work started; no production data accessed; no production migration or deployment executed; external clinical review (`OAD-005`) remains open and disabled.

---

## 2. Corrections Applied (`WP06-R001`–`WP06-R004` & `WP04-INT-001`–`WP04-INT-002`)

### 2.1 `WP06-R001` & `WP06-R002` — Transactional Backend Bootstrap & `firestore.rules` Alignment
- Added `match /migrationCheckpoint/{docId} { allow read: if isOwner(uid); allow write: if false; }` to `firestore.rules` so owners can read their migration state while writes remain server-controlled.
- Created `backend/wp06-routes.js` (`POST /api/account/bootstrap`, mounted in `backend/server.js`) guarded by verified Firebase Bearer ID token (`verifyIdToken`), running an atomic Firestore transaction to initialize/preserve `users/{uid}`, `lifecycleState/main`, `migrationCheckpoint/main`, `profile/main`, and `healthProfile/main` (all 6 consents defaulting to `false`).
- Updated `ensureUserRoot` in `frontend/src/services/firebase/repositories.ts` to call `POST /api/account/bootstrap` when an authenticated Firebase user ID token is present (falling back to `bootstrapUserAccount` only in standalone/offline tests).
- Normalized `displayName` in `frontend/src/services/firebase/bootstrap.ts` (`>= 2` and `<= 60` chars, fallback `"HealthGuardian User"`) to satisfy `firestore.rules` length constraints even for 1-character or empty names.

### 2.2 `WP06-R003` — Standalone Pre-Migration Legacy Snapshot (`legacySnapshot.ts` & `repositories.ts`)
- Removed `permission-denied` error swallowing on `lifecycleState/main` and `migrationCheckpoint/main` in `exportOwnerLegacySnapshot` (`frontend/src/services/firebase/repositories.ts`) so unreadable collections are reported in `failedCollections` (`status: "partial_failure"`, `ok: false`).
- Verified `exportLegacySnapshot` directly against seeded Firestore Emulator records (`demo-user-a`), confirming all 14 collections are read without mutating or deleting untagged `ambiguousSampleRecords`.

### 2.3 `WP06-R004` — Clinical Safety Gate Propagation (`tools.ts`, `risk.tsx`, `dashboard.tsx`)
- Updated `detectPatterns` and `calculateRisk` agent tools in `frontend/src/features/agent/tools.ts` to return `disabledBySafetyGate: true` and explicit `OAD-005` safety messages instead of `"General Health Score 0/100"`.
- Updated `frontend/src/routes/app/risk.tsx` and `frontend/src/routes/app/dashboard.tsx` to hide `saveAnalysis` and render explicit `OAD-005` clinical safety banners when `!CLINICAL_REVIEW_APPROVED`, while keeping personal check-ins, routines, and adaptive baselines active.

### 2.4 `WP04-INT-001` & `WP04-INT-002` — Firebase Admin Emulator Mode & Real Integration Suite
- Updated `getAdminApp()` in `backend/firebase-admin.js` to initialize against `demo-healthguardian-test` when `FIRESTORE_EMULATOR_HOST` or `FIREBASE_AUTH_EMULATOR_HOST` is set (without requiring service-account credentials), while continuing to fail closed in non-emulator environments.
- Guarded `dotenv.config` in `backend/conversational-checkin.js` with `if (process.env.NODE_ENV !== "test")` so importing `wp04-routes.js` in isolated tests never injects `backend/.env` credentials.
- Fixed Firestore transaction read-before-write ordering in `verifyPasswordResetOtp` (`backend/auth-otp.js`), reading `otpGen_{uid}` before `tx.delete(docRef)` — caught by the real Firestore Emulator.
- Added `scripts/tests/wp04-wp06-emulator.test.mjs` to `scripts/run-emulator-tests.mjs` and added `Connection: "close"` retry handling to `clearSyntheticFixtures` in `scripts/synthetic-fixtures.mjs`.
