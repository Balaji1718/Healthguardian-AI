# WP-12 Implementation Report — Medical Report Intake, Recoverable Drafts, Scanned-PDF Handling, Re-Verification & Atomic Delete

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-12` (`INC-3` Step 1)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-017`, `FR-023`–`FR-028`, `NFR-008`, `Q-008`, `GAP-011`, `GAP-012`, `GAP-013`, `GAP-014`, `GAP-015`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened (`medicalReports` `allow delete: if false`, `results` `allow delete: if false`, `healthRecords` `sourceType in ['daily_checkin', 'verified_manual_entry']`, `allow delete: if false`).
  - `WP-13` (`INC-3` Step 2) and later packages were **not** started.
  - Raw PDF/image bytes never leave the device (`DEC-005`); `useRemote` defaults to `false` (`OAD-004` qualified allowlist `[]`).
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 Authenticated Server Report Lifecycle Routes (`backend/wp12-routes.js`, `backend/server.js`)
- Mounted `registerWp12Routes(app)` in `backend/server.js`. *(Provenance note: `WP-12` only added the `registerWp12Routes` import and mount in `backend/server.js`; the CORS `allowedOrigins`, `trust proxy`, `VERCEL` guards, and dynamic `vite` import in `backend/server.js` were pre-existing local working-tree changes from prior work packages.)*
- Protected with Firebase Bearer ID token verification (`verifyIdToken`) and fail-closed `lifecycleState/main` guard (`409 LIFECYCLE_UNINITIALIZED` if missing, `409 DELETION_IN_PROGRESS` if `deletionState !== "none"`).
- **`POST /api/reports/:reportId/confirm`** (Initial Human Verification & Post-Verification Re-Verification):
  - Validates `results` (`1..200` rows, `userVerified === true`, `testName` `1..120`, `resultValue` `1..80`, finite or `null` `numericValue`/`referenceLow`/`referenceHigh`, `flag` in `normal | high | low | abnormal | unknown`, `sourcePage >= 1`). Rejects unverified rows with `400 UNVERIFIED_ROW`.
  - Runs a single atomic Firestore transaction (all reads before writes) upserting `results/row-{i}` and canonical `healthRecords/{reportId}_row-{i}` (`schemaVersion: 2`, `dataGeneration`, `sourceType: "medical_report"`, `sourceId: reportId`, `recordedAt`, `recordedCivilDate`, `recordedTimezone`), deleting stale removed rows/canonical `healthRecords` during re-verification, and updating `medicalReports/{reportId}` (`verificationStatus: "verified"`, `verifiedAt`).
- **`POST /api/reports/:reportId/delete`** (Atomic Referential Deletion):
  - Atomically deletes `medicalReports/{reportId}/results/*`, all linked `healthRecords` where `sourceType == "medical_report" && sourceId == reportId`, and `medicalReports/{reportId}`, while writing `tombstones/report_{reportId}` (`deletedInGeneration`, `deletedAtMs`). Preserves `daily_checkin` records and other users' data.

### 2.2 Scanned-PDF OCR Fallback (`frontend/src/services/ocr/ocr.ts`)
- Flags sparse/empty PDF pages (`< 20` trimmed chars) with `isScannedOrLowText: true`, including mixed digital + scanned PDFs (`WP12-R002`).
- Falls back to 1-page-at-a-time `<canvas>` rendering + local Tesseract OCR (`MAX_SCANNED_OCR_PAGES = 20`) targeting only the low-text page numbers (`targetPages`), merging recovered pages back into the digital pages in page order, and disposing `canvas.width = 0; canvas.height = 0; page.cleanup()` immediately after each page.
- Surfaces an explicit `scannedWarning` whenever any low-text page still yields `< 20` chars after fallback so the user can enter values manually without silent failure.

### 2.3 Recoverable UID-Scoped Review Drafts (`frontend/src/features/reports/reportDrafts.ts`, `frontend/src/services/firebase/auth.ts`)
- Persists in-progress `(uid, reportId)` candidate drafts in UID-scoped `localStorage` (`hg:report-draft:{uid}:{reportId}` + `hg:report-drafts:{uid}`) with in-memory fallback.
- Clears drafts automatically upon verification or deletion, and purges all `uid` drafts on Shared-mode logout via `clearSharedDeviceLocalState(uid)`.

### 2.4 Repositories, Pagination, Re-Verification & Cache Invalidation
- `frontend/src/services/firebase/repositories.ts`: Aligned `createReport` / `updateReport` with `firestore.rules` `hasOnly`/`hasAll` (`schemaVersion: 2`, `dataGeneration`); added `listReportsPage` cursor pagination; routed `confirmReportResults` and `deleteReport` through `POST /api/reports/:reportId/confirm` and `POST /api/reports/:reportId/delete`.
- `frontend/src/features/health/queryKeys.ts` & `frontend/src/features/health/queries.ts`: Added `useReportsInfinite` and updated `invalidateReportRelatedQueries(qc, uid)` to also invalidate `["results", uid]` (`WP12-R001`).
- `frontend/src/features/reports/ReportVerificationPanel.tsx` & `frontend/src/routes/app/reports.tsx`: Added "Resume Unverified Draft" recovery banner + Re-run OCR, "Edit Verified Results" re-verification flow, "Load older reports" pagination, cross-device `getLocalDocument` unavailability notice, moved `onCandidatesChange` outside the `setCandidates` updater (`WP12-R001`), and moved `deleteReportDraft` before `deleteLocalDocument` in `removeReport` (`WP12-R003`).

---

## 3. Unverified / Deferred Notes
- Real-browser Tesseract WASM memory profiling on multi-page (`<= 20p`) scanned PDFs is not exercised in Node unit/emulator tests; canvas fallback was verified via mocked `pdfToText` / `pdfCanvasFallback` in `wp12-reports.test.mjs`, and real-browser E2E profiling remains scheduled for Phase 5.
