# WP-21 Implementation Report — Deferred P3 Hardening (Voice, Connected Folder, Adaptive Notifications & Web Search)

- **Work Package:** `WP-21` (`INC-6` Step 1)
- **Status:** **Implemented & Verified (Pending Review)**
- **Branch:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)

## 1. Summary of Changes

1. **Voice Capture Hardening (`frontend/src/features/checkin/VoiceRecorderWaveform.tsx` & `useSpeechRecognition.ts`):**
   - Wired synchronous `evaluateEmergencyGate({ text, language })` in `VoiceRecorderWaveform.tsx` before both `improveTranscriptWithLanguage` and `onTranscriptReady` submission, surfacing an immediate `role="alert"` banner and blocking unsafe submission when red-flag symptoms are dictated.
   - Verified `improveTranscriptWithLanguage` falls back cleanly to the raw local transcript when `/api/ai/improve-transcript` returns `403` (`CONSENT_REQUIRED`) or `503` (`PROVIDER_NOT_QUALIFIED` under `OAD-004`), and unsupported browsers show a non-blocking switch-to-text notice.

2. **Connected Local Folder Hardening (`frontend/src/features/checkin/ConnectedFolderPanel.tsx` & `folderAccess.ts`):**
   - Verified UID-scoped folder handle (`folder_handle:${uid}`) and metadata (`${uid}:${rawName}`) isolation in `folderAccess.ts`.
   - Added `isFileSystemAccessSupported()` capability gating in `ConnectedFolderPanel.tsx` to render an honest `role="status"` unsupported-browser notice pointing to the manual file picker when File System Access API is unavailable.

3. **Adaptive Notifications Safety (`frontend/src/services/notifications/adaptive.ts`):**
   - Added `CLINICAL_REVIEW_APPROVED` (`OAD-005`) enforcement and `buildSafeAdaptiveReminder(metric, todayStr, clinicalReviewApproved)`, restricting adaptive notifications to generic, non-diagnostic wellness logging reminders (`type: "habit_reminder"`, `priority: "low"`) with deterministic daily `eventKey` (`adaptive:${metric}:${todayStr}`) deduplication (`sentEventKeys` + 24h cooldown + daily cap `<= 3`) and `schemaVersion: 2` + `dataGeneration` via `createNotification`.

4. **Opt-In Web Search Hardening (`backend/web-search.js`):**
   - Added `sanitizePublicHealthQuery(rawQuery)` enforcing non-empty and `<= 300` character bounds and blocking PII/PHI patterns (email addresses, phone numbers, BP ratios, personal vital units, and personal vital phrases) with `PHI_DETECTED` before any external `fetch(...)` call.
   - Enforced `<= 6s` (`<= 8s`) request timeout, `<= 5` bounded results, and `trustedDomain` labeling for reputable public-health sources.
   - Preserved `webSearchEnabled` opt-in default `false` in `frontend/src/features/agent/tools.ts` and `consents.webSearch` gating in `backend/wp04-routes.js`.

5. **Verification Coverage:**
   - Added `frontend/tests/wp21-p3-enhancements.test.mjs` (wired into `scripts/run-unit-tests.mjs`).

## 2. Unverified Areas

- **Physical Microphone & Browser Matrix:** Live Web Speech API dictation across Chrome, Android WebView, and iOS Safari requires physical-device Phase 5 testing.
- **Live `showDirectoryPicker` Permissions:** Real browser File System Access API permission prompts across OSes require Phase 5 E2E validation.
- **Live Web Search Latency:** External DuckDuckGo API latency and response shapes were not exercised in unit/emulator tests (`0` live fetches performed).
