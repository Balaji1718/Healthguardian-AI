# WP-17 Implementation Report — Notification Inbox, Single `sw.js`, Quiet Hours & Generic Lockscreen Payloads

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-17` (`INC-5` Step 2)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-042`–`FR-046`, `NFR-006`, `NFR-012`, `GAP-021`, `GAP-022`, `GAP-023`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened (`users/{uid}/notifications/{notificationId}` `allow delete: if false`, `deviceTokens/{tokenId}` `allow delete: if false`, and top-level `notificationSchedules`, `notificationJobs`, `notificationControls`, `pushTokenOwners` remain `allow read, write: if false` for clients).
  - `WP-18` (multi-session read-only assistant & bounded confirmed actions) and later packages were **not** started.
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 Quiet-Hours & Generic Lockscreen Policy (`backend/notification-policy.js`)
- Implemented timezone-aware quiet-hours evaluation (`isWithinQuietHours(nowMs, controls)` supporting wrap-around overnight windows e.g. `22:00`–`07:00`, same-day windows e.g. `13:00`–`15:00`, and disabled windows) and `nextAllowedSendMs(nowMs, controls)`.
- Implemented `buildGenericPushPayload(category, language)` across `en`, `ta`, and `hi` returning strictly non-PHI generic lockscreen text, plus `assertNoPhiInPushPayload(payload)` rejecting numeric clinical measurements/units, BP ratios, and symptom/diagnosis terms.

### 2.2 Server-Managed Notification Controls, Push Token Ownership & Scheduling (`backend/wp17-routes.js`, `backend/notification-jobs.js`, `backend/wp02-routes.js`, `backend/server.js`)
- Mounted `registerWp17Routes(app)` in `backend/server.js` behind `verifyIdToken` + fail-closed `lifecycleState/main` checks (`409 LIFECYCLE_UNINITIALIZED`, `409 DELETION_IN_PROGRESS`, `503 SERVICE_UNAVAILABLE`):
  - **`GET/PUT /api/notifications/controls`:** Persists `enabled`, `pushEnabled`, `quietHoursEnabled`, `quietStart`, `quietEnd`, `timezone`, `dailyReminderTime`, and `maxPerDay` (`1..10`) across `notificationControls/{uid}` and `notificationSchedules/{uid}`.
  - **`POST /api/notifications/tokens/register` & `/revoke`:** Hashes push tokens with `SHA-256` (`tokenHash`), atomically binds `pushTokenOwners/{tokenHash}` (reassigning cleanly on shared-device account handoff), and blocks cross-user revocation (`403 FORBIDDEN_TOKEN_OWNER`).
  - **`POST /api/notifications/schedule`:** Enforces `controls.enabled`, bounded daily cap (`maxPerDay`), quiet-hours deferral (`nextAllowedSendMs`), and generic non-PHI payloads.
- Updated `drainNotifications()` in `backend/notification-jobs.js` to honor `notificationControls` (`enabled`, quiet-hours deferral), verify `pushTokenOwners` ownership/revocation, and enforce `assertNoPhiInPushPayload` before `sendUserPush`.
- Updated `backend/wp02-routes.js` (`POST /api/account/delete`) to delete `pushTokenOwners` by `where("uid", "==", uid)` alongside `tokenHash`-keyed `deviceTokens`, leaving zero orphans.

### 2.3 Single Unified `sw.js`, Web Push & Inbox UI (`frontend/public/sw.js`, `webPush.ts`, `repositories.ts`, `notifications.tsx`, `locales/{en,ta,hi}.json`)
- Consolidated to a **single `frontend/public/sw.js`** (removed duplicate `frontend/public/firebase-messaging-sw.js`) rendering strictly generic fallback copy (`"HealthGuardian Reminder"` / `"Open HealthGuardian to view your update."`) and navigating to `/app/notifications` on `notificationclick`.
- Updated `webPush.ts` to register `/sw.js` and route token registration/revocation through `/api/notifications/tokens/register` and `/api/notifications/tokens/revoke`.
- Updated `createNotification` / `updateNotification` in `repositories.ts` to include `schemaVersion: 2` and `dataGeneration`, and added `fetchNotificationControls` / `saveNotificationControls`.
- Updated `frontend/src/routes/app/notifications.tsx` with `Dismissed` inbox filter, error-handled Read/Dismiss transitions, and `NotificationControlsSettings` wired to `en`/`ta`/`hi` (`notificationsUi.*`).

### 2.4 Independent Review Corrections (`WP17-R001`–`WP17-R003`)
- **`WP17-R001` (`backend/notification-jobs.js` `firestore.rules` Compatibility, `pushEnabled: false`, Quiet-Hours `expiresAt` & `dataGeneration`):**
  - Removed `pushStatus` writes from `users/{uid}/notifications/{notificationId}` so client `Mark read` / `Dismiss` updates never fail `firestore.rules` `hasOnly(...)`.
  - Honored `controls.pushEnabled === false` in `drainNotifications` (marks job `accepted` and inbox `status: "delivered"`, `deliveredAt` with `0` `sendUserPush` calls).
  - Extended `expiresAt` (`deferredMs + 3_600_000`) and `scheduledAt` (`deferredMs`) when deferring jobs during quiet hours.
  - Enforced `lifecycleState/main` existence/`deletionState === "none"` and real `dataGeneration` inside `enqueueNotification`, plus `assertNoPhiInPushPayload` / `buildGenericPushPayload` sanitization and injectable `deps` (`nowMsFn`, `sendUserPushFn`) on `drainNotifications`.
- **`WP17-R002` (Legacy Notification Endpoint Hardening & Raw Token Path Guard):**
  - `backend/server.js`: Sanitized `/api/notifications/send`, `/api/notifications/dispatch-push`, and `/api/notifications/events` via `buildGenericPushPayload`; updated legacy `/api/notifications/register-token` and `/api/notifications/unregister-token` to hash tokens (`tokenHash`), enforce `schemaVersion: 2` + `dataGeneration`, and set `pushTokenOwners/{tokenHash}.revoked = true` with ownership check; synced `notificationControls` on legacy `POST /api/notifications/reminder`.
  - `backend/wp17-routes.js`: Guarded legacy raw-token `deviceTokens/${token}` deletes with `/^[A-Za-z0-9._:-]{1,1500}$/`.
- **`WP17-R003` (Canonical Query Key, Cleanup & Expanded Emulator Tests):**
  - `frontend/src/routes/app/notifications.tsx`: Replaced `["notifications"]` invalidations with `healthQueryKeys.notifications(uid)`.
  - `scripts/tests/wp17-emulator.test.mjs`: Added `deviceTokens` `DELETE` `403` check, `drainNotifications` quiet-hours deferral (`expiresAt` extension) & `pushEnabled: false` + real `firestore.rules` `PATCH` `read` verification, and `tok/with/slash/synthetic-001` registration test.

---

## 3. Unverified Areas
- Live browser FCM push delivery on physical Chrome/Safari/Android devices is not exercised in Node unit/emulator tests and remains scheduled for Phase 5 E2E / device verification.
