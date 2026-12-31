# WP-16 Implementation Report — `en`/`ta`/`hi` i18n Completion, Guide Sync & WCAG 2.1 AA (`OAD-006`)

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-16` (`INC-5` Step 1)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-055`, `FR-056`, `FR-057`, `NFR-010`, `NFR-012`, `NFR-013`, `NFR-014`, `GAP-020`, `GAP-028`, `OAD-006`, plus carry-over items `WP05-OBS-005` / `WP05-R005` and `WP09-OBS-002`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened.
  - `WP-17` (`INC-5` Step 2 — Notification inbox, single `sw.js`, quiet hours) and later packages were **not** started.
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 `en` / `ta` / `hi` i18n Completion & `<html lang>` Sync (`WP05-OBS-005` / `WP05-R005`)
- **`frontend/src/locales/{en,ta,hi}.json`:** Added 100%-parity, non-diagnostic translations across `en`, `ta`, and `hi` for:
  - `a11y.*` (Skip-to-main-content link, mobile "More" menu, close menu)
  - `deviceMode.*` (Device Mode labels, descriptions, and toast messages on `/auth` and `/app/settings`)
  - `unsyncedLogout.*` (Unsynced Check-ins Logout confirmation dialog in `AppShell.tsx`)
  - `reportsUi.localStorageBanner` (`reports.tsx` local IndexedDB storage warning banner)
  - `guidePrompt.*` (`NewUserGuidePrompt.tsx` banner copy)
  - `backupUi.*`, `trackersUi.*`, and `dashboardUi.*` (`OAD-005` gate notice & Data/Evidence Coverage card)
- **`frontend/src/store/app.ts`:** Synchronized `document.documentElement.lang` on store initialization and inside `setLanguage` (`en`, `ta`, `hi`).

### 2.2 In-App Help & Guided Tour Synchronization (`guide-data.ts`, `GuidedTourModal.tsx`, `NewUserGuidePrompt.tsx`)
- Synchronized `frontend/src/features/guide/guide-data.ts` (`GUIDE_SECTIONS` and `GUIDED_TOUR_STEPS`) to accurately describe Phase 4 reality:
  - **Trusted vs. Shared Device Mode** and **Offline Sync Queue & Unsynced Logout Guard**
  - **Versioned v2 Export & Client-Side `AES-256-GCM` Encrypted Backup / Dry-Run Restore** (with passphrase non-recovery disclosure)
  - **Custom Personal Trackers** (6 value types, immutable versions) and **Flexible Routines** (5 cadences, 90-day plans, pause/skip, immutable schedule versions)
  - **Local-Only Medical Documents** (stored in browser IndexedDB on this device, never uploaded to server)
  - **All-Path Offline Emergency Gate** & **`OAD-005` Non-Diagnostic Notice** (clinical risk scoring & anatomical interpretation remain disabled pending qualified medical review)
- Updated `GuidedTourModal.tsx` to persist completion under the UID-scoped key (`hasCompletedGuide:${uid}`).

### 2.3 WCAG 2.1 AA Accessibility Hardening (`OAD-006`) & `WP09-OBS-002`
- **`frontend/src/components/layout/AppShell.tsx`:** Added keyboard-accessible Skip-to-main-content link (`href="#main-content"`), `<main id="main-content" tabIndex={-1}>`, `aria-label` landmarks on primary/mobile nav and sidebar, `aria-current="page"` on active desktop and mobile links, `aria-expanded` / `aria-controls="app-sidebar-drawer"` on the mobile menu button, `Escape` key dismissal on the mobile drawer, and `focus-visible:ring-2` styles.
- **`frontend/src/routes/auth.tsx`, `settings.tsx`, `reports.tsx`, `dashboard.tsx`, `NewUserGuidePrompt.tsx`:** Added `aria-pressed` on Device Mode toggles, `role="alert"` / `role="status"` with `aria-live="polite"` on dynamic warnings/notices, `aria-hidden="true"` on decorative icons, and `min-h-11` / `focus-visible:ring-2` interactive styling.
- **`frontend/src/features/health/historyHelpers.ts` (`WP09-OBS-002`):** Updated `resolveHistoryDateWindow` (`custom` preset) to construct UTC civil-day boundaries (`${customStart}T00:00:00.000Z` .. `${customEnd}T23:59:59.999Z`).

### 2.4 Independent Review Corrections (`WP16-R001`–`WP16-R003`)
- **`WP16-R001` (Synchronized 11-Step `tour.steps` in `en/ta/hi.json`, `guide-data.ts` & `guide-translations.ts`):**
  - Replaced the stale 12-step `tour.steps` map across `en.json`, `ta.json`, and `hi.json` (removing step 12 and updating `backend/test-i18n-runtime-audit.js` to 11 steps) so every step matches `GUIDED_TOUR_STEPS` (`1..11`) and Phase 4 reality (`Step 1` Dashboard & Evidence Coverage without General Health Score; `Step 2` Device Mode & AES-256-GCM Encrypted Backup; `Step 3` Custom Trackers; `Step 6` `OAD-005`; `Step 8` Flexible Routines; `Step 10` Support; `Step 11` Help & Guide).
  - Updated `guide-data.ts` (replacing `"with a single click"` deletion and `"General Health Score"`) and `guide-translations.ts` (Tamil/Hindi `profile-privacy`, `risk-patterns`, `privacy-security`).
- **`WP16-R002` (Wired `backupUi.*`, `trackersUi.*` & 7 Missing Locale Keys):**
  - Wired `backupUi.destinationTitle`, `backupUi.exportTitle`, and `backupUi.restoreTitle` into `BackupRestorePanel.tsx`, and `trackersUi.title` and `trackersUi.oadNotice` into `TrackerManager.tsx`.
  - Added the 7 missing locale keys (`auth.restoringProfile`, `common.unknown`, `settings.confirmDeleteAccount`, `settings.confirmDeleteRecords`, `settings.deleteAccountError`, `settings.enterPasswordToDelete`, `reports.contextHelp`) across `en.json`, `ta.json`, and `hi.json`.
- **`WP16-R003` (WCAG 2.1 AA Form-Error Linkage & Modal/Drawer Polish):**
  - Added `aria-invalid`, `aria-describedby`, and `role="alert"` error IDs on `displayName`, `email`, and `password` in `auth.tsx`, `aria-hidden="true"` on the mobile drawer backdrop in `AppShell.tsx`, and `aria-hidden="true"` on decorative icons plus `aria-label` on `<Progress />` in `GuidedTourModal.tsx`.

---

## 3. Unverified Areas
- Native screen-reader (NVDA / VoiceOver) manual walkthrough, live contrast-ratio inspection in browser DevTools, and native Tamil/Hindi linguistic/clinical review remain scheduled for Phase 5 verification.
