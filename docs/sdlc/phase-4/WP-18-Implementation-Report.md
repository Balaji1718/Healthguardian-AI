# WP-18 Implementation Report — Multi-Session Read-Only Assistant & Bounded Confirmed Actions

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-18` (`INC-5` Step 3)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-042`–`FR-045`, `FE-031`–`FE-034`, `GAP-019`, `GAP-023`, `GAP-024`, `Q-012`
- **Hard Boundaries Preserved:**
  - `firestore.rules` was **not** weakened (`agentSessions/{sessionId}` preserves `isTemporary == false` and `allow delete: if false`; `messages/{messageId}` preserves `role == 'user'` on client create and `allow update, delete: if false`).
  - `WP-19` (13-point provider qualification & assisted capture `OAD-004`) and later packages were **not** started.
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.

---

## 2. Implemented Deliverables

### 2.1 Authenticated Server Assistant Session & Message Lifecycle (`backend/wp18-routes.js`, `backend/server.js`)
- Mounted `registerWp18Routes(app)` in `backend/server.js`, protected by `verifyIdToken` + fail-closed `lifecycleState/main` checks (`409 LIFECYCLE_UNINITIALIZED`, `409 DELETION_IN_PROGRESS`, `503 SERVICE_UNAVAILABLE`).
- **`POST /api/assistant/sessions/:sessionId/messages`:** Persists server-authored `role: "assistant"` messages (`msg_${operationId}`) atomically via Admin SDK, enforces `isTemporary === false`, validates `1..8000` char content and `isSafeDocId`, and increments `messageCount` idempotently (repeating the same `operationId` returns `duplicate: true` without incrementing `messageCount`).
- **`POST /api/assistant/sessions/:sessionId/delete`:** Deletes nested `messages/*` in bounded batches (`250`) and removes `agentSessions/{sessionId}` strictly for `req.user.uid` (`404 SESSION_NOT_FOUND` on cross-user/missing IDs).
- **`POST /api/assistant/actions/confirm`:** Validates `actionName` against `ALLOWED_CONFIRMED_ACTIONS` (`createGoal`, `createNotification`, `createSupportRequest`, `scheduleReminder`, `logCheckinDraft`) and atomically records `users/{uid}/operationReceipts/action_${operationId}` so double-confirm returns `duplicate: true`.

### 2.2 Client Repositories, Query Keys & Read-Only Tool Execution (`repositories.ts`, `queryKeys.ts`, `queries.ts`, `tools.ts`, `agent.ts`, `models/index.ts`)
- Aligned `createSession`, `updateSession`, `addMessage` (`role: "user"`), and `listMessages` (`orderBy("createdAt", "asc")`) in `repositories.ts` strictly with `firestore.rules` L817–L868 (`schemaVersion: 2`, `dataGeneration`, `isTemporary: false`, 90-day `expiresAt`, no disallowed `startedAt`/`userIntent`/`status` fields).
- Added `persistAssistantReplyOnServer`, `deleteAssistantSessionOnServer`, and `recordConfirmedActionOnServer` in `repositories.ts`, and centralized `healthQueryKeys.sessions(uid)` and `healthQueryKeys.messages(uid, sessionId)` in `queryKeys.ts` / `queries.ts`.
- Enforced `webSearchEnabled` inside `webSearch.run` in `tools.ts` (`WEB_SEARCH_DISABLED` when false) and guarded both `tool?.readOrWrite === "write" || tool?.requiresConfirmation` in `agent.ts` so write tools never execute autonomously.

### 2.3 Multi-Session & Temporary Chat UI (`assistant.tsx`, `locales/{en,ta,hi}.json`)
- Updated `frontend/src/routes/app/assistant.tsx` with a session switcher (`useSessions`, `useMessages`), **New chat**, **Temporary (0 writes)** mode (`isTemporary: true`, strictly in-memory with zero Firestore writes), server-owned session deletion, server-authored assistant message persistence, and idempotent confirmed action receipts, while preserving the `WP-13` pre-Firestore synchronous emergency gate.
- Added `assistantUi.*` translations across `en.json`, `ta.json`, and `hi.json` with 100% parity.

### 2.4 Independent Review Corrections (`WP18-R001`–`WP18-R003`)
- **`WP18-R001` (`isSensitive` Custom Tracker Filtering & `supportRequests` `firestore.rules` Alignment):**
  - `frontend/src/features/agent/tools.ts` (`getHealthHistory`): Fetches `listTrackerDefinitions(uid)` and excludes any `healthRecord` whose `metric` matches `custom:${trackerId}` where `definition.isSensitive === true`.
  - `frontend/src/services/firebase/repositories.ts` (`createSupportRequest`) & `tools.ts`: Emits strictly `['category', 'subject', 'message', 'status', 'schemaVersion', 'dataGeneration', 'createdAt']` with `status: "open"`, `schemaVersion: 2`, and `dataGeneration` matching `firestore.rules` L870–L885.
- **`WP18-R002` (`assistant.tsx` `outcome` Hydration Guard, `confirmPending` Cache/Persistence/Retry & 6 Missing `assistant.*` Keys):**
  - `frontend/src/routes/app/assistant.tsx`: Added `hydratedSessionRef` so `persistedMessages` only hydrates once per selected saved session and never clobbers live `m.outcome` (`SourceCardList` & `SafeActivityPanel`) right after `send()`; updated `confirmPending()` to invalidate affected caches, persist confirmation replies on the server, and refresh `operationId` on `tool.run` error.
  - Added `assistant.analyzingRecords`, `assistant.fallbackWarning`, `assistant.generalError`, `assistant.groundedContextHelp`, `assistant.newChat`, and `assistant.searchingWeb` across `en.json`, `ta.json`, and `hi.json`.
- **`WP18-R003` (Runtime Unit Tests, `supportRequests` Emulator Rules Check & Temp Script Cleanup):**
  - Removed temporary `update-wp18-locales.mjs` / `update-wp17-locales.mjs` / `update-locales.mjs` scripts; extended `wp18-assistant.test.mjs` with runtime `webSearch.run`, `getHealthHistory.run` (`isSensitive`), `runAgent` (non-autonomous `createGoal`), and `assistant.tsx` `t(...)` parity checks; extended `wp18-emulator.test.mjs` with `supportRequests` v2 creation under real `firestore.rules`.

---

## 3. Unverified Areas
- Live external LLM latency and streaming UX under real provider keys remain unverified pending `WP-19` (`OAD-004` qualification).
