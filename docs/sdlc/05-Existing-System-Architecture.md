# Existing system architecture

## 1. System context

Reverse-engineered at `0dc3e7b` (`review/tracking-reliability`). This is the current architecture observed in source. Deployment state, external provider credentials and real Firebase rules are unverified. Feature IDs are in [03](03-Feature-Inventory.md). The original architecture intent is documented in the root README and project report chapter 4.

```mermaid
flowchart LR
  U[Individual user] --> SPA[HealthGuardian browser or PWA]
  SPA -->|Auth and owner-scoped SDK queries| FA[Firebase Authentication]
  SPA -->|Structured health and app data| FS[(Cloud Firestore)]
  SPA --> IDB[(Browser IndexedDB, CacheStorage, localStorage)]
  SPA -->|Bearer token and selected input| API[Express API]
  SPA -->|Optional user permission| Device[Browser mic, file picker, directory, notifications]
  API -->|Admin Auth and Firestore| FA
  API --> FS
  API -->|Selected messages or page text| AI[Configured AI providers]
  API -->|Sanitized query| SEARCH[DuckDuckGo and curated source fallback]
  API -->|Email OTP or ticket| MAIL[Resend email]
  API -->|Jobs and tokens| FCM[Firebase Cloud Messaging]
  FCM --> SW[Service worker and foreground listener]
  SW --> U
  SCHED[Optional external scheduler] -->|Internal secret| API
```

The server is a privileged integration boundary. Most health-domain CRUD is directly from the SPA to Firestore using Firebase Authentication, rather than routed through Express. The Express Admin SDK can bypass client rules, so each Admin-powered endpoint has its own relevant authorization boundary. No clinical provider or appointment booking integration appears in the active code.

## 2. Frontend modules and data flow

Entry `frontend/index.html` → `src/main.tsx` creates React root and TanStack Router, `router.tsx` constructs QueryClient, `routes/__root.tsx` supplies provider/toasts/theme/error handling. `routeTree.gen.ts` is generated. Vite `autoCodeSplitting` splits route modules. The auth listener is mounted by landing, auth or protected route as applicable. `routes/app.tsx` waits for Firebase state before rendering `AppShell`, `CheckinSync` and `<Outlet>`. Shell offers mobile/desktop navigation, user/profile info, network and notification state, guide and logout.

```mermaid
flowchart TD
  Main[main.tsx and Router] --> Root[Root route and QueryClient]
  Root --> Public[Public landing and auth]
  Root --> Guard[Protected app layout]
  Guard --> Shell[AppShell and CheckinSync]
  Shell --> Pages[Feature routes]
  Pages --> Components[Feature components and UI primitives]
  Pages --> Query[Health query hooks]
  Components --> Domain[Models, schemas and domain logic]
  Query --> Repo[Firebase repositories and paths]
  Pages --> Repo
  Repo --> SDK[Firebase web SDK]
  Components --> Local[Local docs, folder access and OCR]
  Components --> Agent[Assistant orchestration and tool registry]
  Agent --> Repo
  Agent --> AIClient[AI HTTP client]
  Components --> AIClient
  AIClient --> Backend[Express API]
  Query --> Domain
  Domain --> Anatomy[Anatomy mapping and visualizer]
  Domain --> Alerts[Goal and notification evaluation]
  Alerts --> Repo
  Alerts --> Backend
```

| Layer | Current responsibilities | Examples |
|---|---|---|
| Routes/UI | Compose forms, own interaction state, present data, navigate, trigger mutations | `routes/app/{dashboard,checkin,history,reports,risk,goals,assistant,notifications,settings,support,guide}.tsx`, auth and landing. |
| State | Zustand app auth, online, language and some array state. Query state for owner reads. Per-page forms/assistant state. Pending receipt store | `store/app.ts`, `features/health/queries.ts`, `features/checkin/pending.ts`. |
| Domain | Types, UI input validation, thresholds/glucose conversion, emergency rules, adaptive baseline, pattern/score, anatomical mapping | `models/index.ts`, `core/*`, `features/healthRisk/engine.ts`, `features/anatomy/mapping/`. |
| Service/data | Auth config, paths and Firestore CRUD, local IDB blobs/folder metadata, OCR PDF/image, HTTP AI requests, web push and notifications | `services/*`, `lib/ai.functions.ts`. |
| Cross-cutting UI | Shared Radix components, theme, locales, guide, capability detection, loading/error states | `components/ui`, `features/{theme,i18n,guide}`, `core/capabilities`, `locales`, `components/common`. |

Queries typically use key prefixes and UID, `staleTime: 30_000`, retry once. `useAnalysis` derives patterns and score from check-ins and canonical verified labs via memoization. `useCheckins` and `useHealthRecords` use network mode always and repository cache reads when browser reports offline. Other queries mostly retain default network policy. Query invalidation is performed by mutations, with gaps identified in GAP-013. AppShell clears QueryClient before logout. Firestore persistent cache and origin-wide local stores have their own lifecycle.

## 3. Authentication and authorization

```mermaid
sequenceDiagram
  actor User
  participant Browser as Auth page and auth service
  participant Auth as Firebase Auth
  participant Repo as Firestore repositories
  participant Store as Zustand and protected layout
  User->>Browser: Register or sign in (email and password)
  Browser->>Auth: create or sign in
  Auth-->>Browser: User and UID
  Browser->>Repo: ensureUserRoot(uid)
  Repo->>Repo: Read/create root, create default profiles if new
  Auth-->>Store: onAuthStateChanged
  Store-->>User: Authenticated app shell
  Note over Repo: Root and profile writes are separate
  Browser->>Auth: getIdToken for privileged API request
  Auth-->>Browser: ID token
  Browser->>Browser: Add Bearer header to AI/notification requests
```

- Credentials handled by Firebase Auth. Client invokes `createUserWithEmailAndPassword`, `signInWithEmailAndPassword`, browser-local persistence, `onAuthStateChanged`, `reauthenticateWithCredential` and `deleteUser`. Root identity and profiles are bootstrapped in `ensureUserRoot`.
- `paths.ts` builds user-scoped references. Repository security depends on caller UID/auth and actual server security rules. The only tracked rule reference is `docs/Firebase-rules.js`. Its root checks aim to restrict UID/role/accountStatus, while recursive owner allow is broad (GAP-005). No tracked Firebase CLI rule/index deployment config. Deployed rules/indices need isolated verification.
- Optional App Check uses Vite site key/reCAPTCHA v3. App invokes initialization if configured. Enforcement is unverified. Backend token verification uses Firebase Admin. AI requests (except public status routes) require verified user plus budget. Diagnostics additionally check admin claim. Notification requests allow validated UID or internal-secret branch. OTP public routes have separate code/session logic. Support email endpoint currently has no auth guard.
- Account deletion order and global record cleanup are incomplete. Shared browser stores and token ownership require additional lifecycle protections. See GAP-001–006, GAP-022 and GAP-027.

## 4. Structured data architecture

Firestore stores owner-specific documents and backend operational collections. Types in `frontend/src/models/index.ts`, paths in `services/firebase/paths.ts`, repositories in `services/firebase/repositories.ts`. No SQL database or Firebase Storage blob persistence observed. Backend-only collections are additions to original README schema. Operational docs use Firebase Admin.

```mermaid
erDiagram
  USER ||--|| PROFILE : owns
  USER ||--|| HEALTH_PROFILE : owns
  USER ||--o{ DAILY_CHECKIN : owns
  USER ||--o{ MEDICAL_REPORT : owns
  MEDICAL_REPORT ||--o{ MEDICAL_RESULT : contains
  USER ||--o{ HEALTH_RECORD : owns
  DAILY_CHECKIN ||--o{ HEALTH_RECORD : derives
  MEDICAL_RESULT ||--o| HEALTH_RECORD : derives
  USER ||--o{ RISK_ASSESSMENT : owns
  USER ||--o{ GOAL : chooses
  DAILY_CHECKIN }o--o{ GOAL : contributes
  USER ||--o{ NOTIFICATION : receives
  USER ||--o{ AGENT_SESSION : owns
  AGENT_SESSION ||--o{ AGENT_MESSAGE : contains
  USER ||--o{ SPECIALIST_GUIDANCE : owns
  USER ||--o{ SUPPORT_REQUEST : creates
  USER ||--o{ DEVICE_TOKEN : registers
  USER ||--o| NOTIFICATION_SCHEDULE : configures
  NOTIFICATION ||--o| NOTIFICATION_JOB : dispatches
  USER ||--o| NOTIFICATION_CONTROL : throttles
  DEVICE_TOKEN ||--o| PUSH_TOKEN_OWNER : indexed_by
  SUPPORT_REQUEST ||--o| SUPPORT_TICKET : forwards
```

Diagram relationships are logical. Firestore has no foreign-key constraint. Transactional and cleanup logic must enforce relationships. `aiUsage` is a separate aggregate counter collection. A support ticket relation is intended but no enforced referential key or authenticated creation guarantees it.

### Firestore owner paths

All paths below are relative to `users/{uid}` unless stated. Identifiers, optionality and fields summarized from active models and writes, including extended data. Times are Firebase server timestamps or client Dates/Timestamps depending on operation.

| Collection/document | Fields and identifiers | Producers → consumers and lifecycle |
|---|---|---|
| Root | uid, email, displayName, role, accountStatus, created/updated/lastActiveAt | Registration/login → auth/profile. Intended fixed role/status. Current account deletion leaves root. |
| `profile/main` | names, DOB optional, gender, height, preferredLanguage, timezone, timestamps | Init/settings → profile/agent/export. Subset UI. |
| `healthProfile/main` | conditions, allergies, family history, medications, blood group, baseline weight/height, healthPreferences, emergencyNotes, updatedAt | Init/settings → selected assistant context/export. Ordinary health wipe leaves this doc. |
| `dailyCheckins/{YYYY-MM-DD}` | local day date, optional sleep/water/exercise/type/food/weight/wellbeing/BP/glucose/unit/context, symptoms/observations/tags/notes, source/verification/interpretation provider-model, clientWriteId, timestamps | Capture/review/sample → history, goal/analysis, agent/alerts. Merge only selected fields and deterministic IDs. Current write receipt metadata is runtime extension beyond interface. |
| `medicalReports/{reportId}` | title/type/document type, reportDate, lab, localFileId, OCR and verification status, pageCount, omissions/extraction source, notes/timestamps | Report intake → local preview/verification/history. Random document ID. |
| `medicalReports/{reportId}/results/{row-N}` | testName, resultValue string, optional numericValue/unit/ref low/high/text/flag, confidence/ambiguity/grounding status/section, sourcePage, verification/edit timestamps | Confirm transaction → user result view, specific-report agent read. Stable per row index. |
| `healthRecords/{sourceKey_metricOrRow}` | metric, value text/numeric, unit, references/flag, sourceType/id/name/page, userVerified (lab), recordedAt/createdAt, extra glucoseContext/verificationStatus for day writes | Batch daily metrics (`date_metric`) or report confirm (`reportId_row-N`) → history/lab queries/agent/analysis. Updates/deletion must follow source. |
| `riskAssessments/{id}` | assessmentType/category, riskLevel/score, factors, sourceRecordIds, algorithmVersion, generatedBy, createdAt | Explicit save analysis → risk history. Independent snapshots. |
| `goals/{id}` | type/title/description, targetValue/unit/frequency/startDate/targetDate, status, progressValue, timestamps | Direct/confirmed agent create, check-in goal sync/manual completion/delete → dashboard, goals, agent. Action operation ID yields deterministic record creation. |
| `notifications/{id}` | type/category/title/message/priority/status, schedule/delivery/related ID, createdAt, server `pushStatus` | Client/server reminder/alerts → inbox and worker. Owner read/dismiss. Server hashed event key may be document ID. |
| `agentSessions/{sid}` | title, intent, status/context summary, startedAt/lastActivity/createdAt | Assistant turns → stored history. List query unused in active chat. |
| `agentSessions/{sid}/messages/{mid}` | role/content/timestamp/toolName/toolStatus/related IDs | User/assistant messages → historical records. View mostly in-memory currently. |
| `specialistGuidance/{id}` | reason/suggestedSpecialty/urgency/basis, optional assessment ID, acknowledgement, createdAt | Risk save → stored suggestion, agent calculates current recommendation from patterns. No active acknowledgement UI. |
| `supportRequests/{id}` | type/reason/message/status/priority/timestamps | Direct or confirmed assistant → owner support list. Update helper unused in active UI. |
| `deviceTokens/{token}` | token, origin/platform, updatedAt | API registration → Admin FCM. Unregister removes owner token. |

### Backend operational collections (global)

| Path | Identifier and fields | Lifecycle and dependencies |
|---|---|---|
| `aiUsage/{bucketId}` | Hashed user-minute key or provider-day/month, used/window | Atomic quota reserve. Daily call and monthly token estimates reserved before dispatch. No observed TTL cleanup. |
| `notificationSchedules/{uid}` | time/timezone/enabled/dueAt | Reminder setting and subsequent due calculation. Remove through clear-schedules. |
| `notificationJobs/{hashedEventId}` | UID, inbox id, title/body/category, dueAt/expire, state, attempts, lease, result | Created with inbox, claimed/expiring/retried then accepted/failed/cancelled. Terminal dueAt sentinel and retained docs. |
| `notificationControls/{uid}` | minute count, lastPush, preferredToken | Rate/cooldown and device selection, merge updates. |
| `pushTokenOwners/{hash}` | UID | Token association transaction can remove previous owner's token. Unregister only deletes U token. Mapping retention. |
| `supportTickets/{autoId}` | requestId, type/priority/summary/details, identity and recipient, status/time | Admin ticket backup/email side effect, no demonstrated owner CRUD/deletion link. |

### Browser and process-local persistence

| Store | Data | Ownership/lifetime and risk |
|---|---|---|
| Firebase Auth browser local persistence | Auth session | SDK-managed. Real account state. |
| Firestore persistent multi-tab IndexedDB | Cached user docs, queued writes | SDK-managed. Permission/availability and shared browser lifecycle need verification. Config falls back on initialization error. |
| `healthguardian-local` IndexedDB v2 `documents` | ID, UID, name, MIME, size, blob, time | Current device only. Memory fallback. Get/list owner checks, delete helper ID-only. |
| `cache` store/memory cache | arbitrary key/value/time | Cache helper APIs with prefix clear, no observed active consumers. |
| `folder_handles`, `folder_file_meta` | Directory handle under one global key, filename/mtime/size metadata | Origin-wide (GAP-002), manual disconnect. |
| sessionStorage `hg.checkin.pending.v1` | latest UID/day/token receipts | Same-tab reload. No readings, not reliable after tab close. |
| localStorage | language/theme/tour/sample flag, goal preference, push token and notification dedupe keys | Several origin-global flags, adaptive dedupe includes UID. Device/browser-level preferences distinct from health record but account interactions require attention. |
| CacheStorage `healthguardian-v1` | shell/icons and network-successful GETs | Network-first, activated worker deletes other cache names. Excludes `/api/` and `/models/`. |
| React Query/Zustand/page state | owner-scoped read results, user/online, chat/form/draft | In memory. Query cleared during logout UI. Drafts may be lost on refresh. |
| Backend process Maps | OTP/session code hashes/expiry, provider state and cooldown, drain guard | Per process/instance reset. Quotas/schedules persisted separately. |

## 5. Daily check-in and medical report write flows

```mermaid
sequenceDiagram
  actor User
  participant UI as CaptureReview and checkin route
  participant Repo as submitCheckin and commitDay
  participant FS as Firestore SDK
  participant Pending as Receipt store and CheckinSync
  participant Down as Goal and notification refresh
  User->>UI: Confirm partial daily patch
  UI->>Repo: uid, date, patch
  Repo->>FS: Cache listener and atomic batch with token
  alt Local snapshot matches pending token
    FS-->>Repo: hasPendingWrites with clientWriteId
  else Batch commits immediately
    FS-->>Repo: Commit resolved
  end
  Repo->>Pending: Record uid, day, token
  Pending-->>User: Pending status and local readings refresh
  Pending->>FS: Observe authoritative snapshot
  alt Server snapshot matches token and no pending
    FS-->>Pending: Confirmed daily data
    Pending->>Down: Refresh goals and adaptive alerts
    Pending-->>User: Confirmed status
  else Rollback, mismatch or listener error
    Pending-->>User: Unconfirmed, check History
  end
```

The batch includes selected scalar fields and linked metric records, with absent values skipped and explicit null deleting linked metric record. The UI review patch currently omits excluded/null fields. CreatedAt is preserved and filled on confirmed missing date in follow-up transaction. `saveCheckin` remains a separate legacy entry path that reads before commit and directly invokes follow-up. Pending receipts don't carry readings and only track latest token per user/day. Firestore owns queue.

```mermaid
sequenceDiagram
  actor User
  participant UI as Reports route
  participant Local as IndexedDB and OCR
  participant Repo as Firestore repo
  participant API as Optional document understanding
  User->>UI: Select file and report metadata
  UI->>Local: Validate, save blob, local file ID
  UI->>Repo: Create pending report metadata
  UI->>Local: PDF text layer or image OCR
  alt Optional remote enabled
    UI->>API: OCR page text and report metadata
    API-->>UI: Candidate rows and grounding
  else Local deterministic parsing
    Local-->>UI: Candidate rows and omissions
  end
  UI->>Repo: Update extraction status
  UI-->>User: Review editable candidates
  User->>UI: Confirm selected rows
  UI->>Repo: Transaction verify report and upsert rows and canonical measurements
  Repo-->>UI: Confirmed
  UI-->>User: Verified state
```

Report raw blob remains device-local. The optional semantic route sends text and metadata, so local raw-file storage does not imply zero external data transfer. Separate daily file extraction path also sends OCR text to check-in extraction endpoint. The report transaction returns early when already verified. Current failure/deletion/correction paths are in GAP-011–015.

## 6. API contracts as implemented

Observed routes in `backend/server.js`, not target contracts. Express JSON/body parsing, Vite middleware in dev/static SPA in prod. Most responses JSON. Backend input validation is uneven. Describe actual active gate and fields. Authentication `Bearer` uses Firebase ID token. `Internal` refers to the configured server notification secret, never expose its value. No live requests performed.

| Method/path | Auth | Request → response / effects | Feature |
|---|---|---|---|
| GET `/health`, `/api/health` | Public | Status, service, timestamp. Liveness only. | FE-049 |
| GET `/api` | Public | Boundary readiness and selected endpoint list. | FE-049 |
| GET `/api/ai/status`, `/api/ai/health` | Public | Provider availability/health metadata. | FE-035, 048 |
| POST `/api/ai/complete` | Bearer + per-user budget | messages role/content, assistant/insights task, temp/maxTokens/json. Requires nonempty messages, allows system role, cap 3500 tokens. Route completion output with attempted provider/error/usage. | FE-031, 032, 035 |
| POST `/api/ai/search` | Bearer + budget | Nonempty `query` → sanitized search/fallback source list, ok/error. | FE-034 |
| POST `/api/ai/interpret` | Bearer + budget | text, language, userContext → interpretation/rules/provider result. | FE-007 |
| POST `/api/ai/extract-checkin` | Bearer + budget | text, language, userContext, documentInput → extracted candidate analysis/interpretation or error. | FE-007–009 |
| POST `/api/ai/improve-transcript` | Bearer + budget | text and language → improved transcript result. | FE-008 |
| POST `/api/ai/understand-document` | Bearer + budget | pages with text, reportMeta → structured candidate doc outcome. Validates nonempty pages/string text. | FE-018 |
| GET `/api/ai/diagnostics` | Bearer + admin claim + budget | Configured provider test results. Provider budget consumed. | FE-035, 048 |
| POST `/api/support/email` | Public (gap) | type/reason/message/priority/userEmail/userName/requestId → attempts global ticket/Resend. Ok/delivered/stored/error fields. | FE-038 |
| POST `/api/auth/otp/send` | Public | email → code send/cooldown result. | FE-003 |
| POST `/api/auth/otp/verify` | Public | email + OTP → resetSessionToken or error/attempts. | FE-003 |
| POST `/api/auth/otp/reset-password` | Reset token | resetSessionToken/newPassword → Firebase Auth update or result. | FE-003 |
| POST `/api/notifications/send`, `/api/notifications/dispatch-push` | Bearer owner or Internal | UID/title/body bounded strings → enqueue deterministic minute key and accepted ID, async drain. | FE-028, 029 |
| POST `/api/notifications/register-token` | Bearer owner or Internal | UID/token/origin matches request origin → owner token transaction/preference. | FE-028 |
| POST `/api/notifications/unregister-token` | Bearer (req.user) | token → delete this UID device token. | FE-028, 041 |
| POST `/api/notifications/clear-schedules` | Bearer (req.user) | no body required → delete user schedule and segmented jobs. | FE-040 |
| GET `/api/notifications/reminder` | Bearer (uses req.user) | current schedule or null. | FE-029 |
| POST `/api/notifications/reminder` | Bearer (req.user) | HH:mm/timezone/enabled → validate and persist next due time, disabled sentinel. | FE-029 |
| POST `/api/notifications/events` | Bearer owner or Internal | UID/title/message/eventKey/type/category/priority/optional dueAt 0–30 days → queue id, drain. | FE-029, 030, 033 |
| POST `/api/notifications/process-due` | Internal secret | Drain persisted schedules/jobs, ok or 503. | FE-029 |
| POST `/api/notifications/schedule-test-push` | Bearer owner or Internal | UID/delay clamped 1–60 seconds → test job. UI background test button removed on main before baseline. | FE-028, 029 |
| Unknown API | Public error | 404 JSON endpoint not found, error middleware generic 500 logging. | FE-048 |

Client AI wrapper `services/ai/request.ts` obtains current token and applies 35-second default/60-second document timeout. Notification calls have own timeouts. Invalid/unauthorized AI input results 400/401/403/429/503 depending on boundary. Provider result can be HTTP 200 with `ok:false`. Direct Firestore flows bypass this REST boundary.

## 7. AI orchestration and integrations

```mermaid
flowchart TD
  User[User chat or context request] --> Gate[Intent and deterministic emergency gate]
  Gate -->|Emergency| Safe[Urgent-care direction, stop]
  Gate -->|Other| Agent[V2 agent iteration loop]
  Agent --> Gateway[Express token and quota gate]
  Gateway --> Router[Task-specific provider router]
  Router -->|Sequential call| Provider[Configured provider]
  Provider --> Router
  Router --> Agent
  Agent --> Parse[Validate action and arguments]
  Parse -->|Read| Tools[Owner-scoped tool registry]
  Tools --> Agent
  Parse -->|Propose write| Confirm[Explicit user confirmation]
  Confirm --> Write[Repository or notification event]
  Parse -->|Answer or limit| Output[Sanitized reply or deterministic fallback]
```

V2 (`ENABLE_AGENTIC_V2 = true`) has max 5 iterations and a 60-second elapsed-time check between loop iterations. Client request timeout bounds an individual completion, not necessarily the complete journey. Tool arguments and action envelopes validated by Zod. Read tools use authenticated app UID in context and no model-selected UID. Writes solicit confirmation, then use operation ID for deterministic creation. `webSearchEnabled` controls catalogue visibility, enforcement requires separate check (GAP-019). History slices last 6 turns and observation JSON is truncated to 2,500 chars. Report-intent numeric evidence check uses read results. Assistant in-memory UI persists normal messages/session metadata to Firestore.

| Tool group | Actual registry names from `features/agent/tools.ts` | Access |
|---|---|---|
| Identity/context | `getUserProfile`, `getHealthProfile`, `getHealthContext` | Read owner records/derived context. |
| Daily/longitudinal | `getDailyCheckins`, `getHealthHistory`, `calculatePersonalBaseline`, `detectPatterns`, `calculateRisk` | Read/deterministic computation. |
| Reports | `getMedicalReport`, `getVerifiedMedicalResults`, `getLatestLabResults` | Owner report and verified records. |
| Goals/guidance/notifications | `getGoals`, `getSpecialistGuidance`, `getNotificationState` | Read/deterministic suggestions. |
| Consequential writes | `createGoal`, `createNotification`, `createSupportRequest` | Confirmation required, validated arguments. |
| Search | `webSearch` | Gateway, query sanitization and source metadata. |

Provider registry includes OpenAI, OpenRouter, Groq, NVIDIA, Requesty, Fluxrouter, Z.ai, Mistral, SambaNova, Cohere and Cerebras. Runtime configured keys/models are not documented here. Current task defaults group daily check-in/transcript with Groq/NVIDIA, report/insights with Cohere/Requesty, assistant with NVIDIA/Groq. Task-specific environment allow/order configuration and failure-domain exclusion may override selection. Task route allows at most four attempted providers, one attempt each, 25 s overall or 45 s for report. Legacy non-task path has priority sort/retry. Process cooldown/in-flight plus transactional aggregate budget. Per-user reserves 20 requests/minute in AI middleware. Provider budgets reserve estimated bytes/tokens and request buckets before call. Defaults are application ceilings, not proof of vendor free-plan sustainability. Deterministic local parsing/interpretation and agent reply fallback are separate caller logic. Backend search calls DuckDuckGo Instant Answer with sanitized query, falls back to curated/general reference links, so a returned source is not necessarily a live result.

Data boundaries. Browser check-in/voice/file sends text. Optional report remote mode sends OCR pages and report metadata. Agent sends selected observations/history. Web search sends sanitized query. Raw file is not in these HTTP request bodies. Firebase web SDK transmits structured health data, Firebase Admin handles privileged operations. Resend receives OTP or support content/identity. FCM payload contains titles/messages and app link. Actual AI-provider retention, terms, consent and deployment location need verification.

## 8. Notification architecture

```mermaid
sequenceDiagram
  actor User
  participant App as Notifications and AppShell
  participant Server as Express and queue
  participant DB as Firestore
  participant Worker as Drain jobs
  participant FCM as Firebase Cloud Messaging
  participant Browser as SW or foreground
  User->>App: Enable permission and set reminder time
  App->>FCM: Get web FCM token with SW registration
  App->>Server: Register token and reminder (Bearer)
  Server->>DB: Owner token, token owner, schedule
  Worker->>DB: Query due schedules and jobs
  Worker->>DB: Transaction create inbox/job, claim lease
  Worker->>FCM: Send selected user token
  FCM-->>Worker: Acceptance/failure
  Worker->>DB: Record result or retry/expire
  FCM-->>Browser: Push if available
  Browser-->>User: Notification display
  User->>App: Read or dismiss inbox item
```

`B/notification-jobs.js` drains with process-local `running`, transactional leases move dueAt temporarily, deterministic event ID and 10/min queue limit, 15-minute immediate push cooldown, 1-hour expiry, backoff retry. Due daily schedules queried with limit 50, jobs queried 50. Worker may require external process-due trigger when host not running. Server delivery result is FCM acceptance rather than proof of display, recorded as pushStatus. Body must be safe for lockscreen. Token registration stores preferred token, ownership map and origin. `public/sw.js` is active production worker. Retained `firebase-messaging-sw.js` is an alternate file. Only active registration is `main.tsx` → `/sw.js`, `webPush.ts` supplies ready registration. Old test push endpoint remains after button removal.

## 9. Offline behavior and failure boundaries

App manifest includes standalone configuration/icons. `main.tsx` registers production worker with updateViaCache none on load. Worker imports Firebase compat scripts, skipWaiting, claim clients and precaches index/icon shell. Runtime network-first caches successful same-origin GET except API/models. Offline route chunks must have been fetched previously. Firestore uses persistent local cache with multi-tab manager. SDK handles queue and local reads. Check-in callback plus sessionStorage receipt tracks confirmation. Other mutations often await server (transactions/queries/mutations). Browser offline indicator is not a guarantee of Firestore connectivity. Cached history may be incomplete. Local blobs are not shared across devices. Raw documents and approved folder contents can be accessible when device APIs/resources remain available. AI, OTP, delivery and web search require backend/network. See WF-08, GAP-010 and GAP-028.

## 10. Deployment, dependencies and maintenance

```mermaid
flowchart TD
  Repo[Existing Git checkout] --> Install[npm frontend and backend lockfiles]
  Install --> Vite[Vite production build]
  Vite --> Dist[frontend dist]
  Dist --> Express[Express static SPA and API]
  Dist --> Vercel[Vercel static output]
  API[api/index.js] --> Vercel
  Server[backend/server.js] --> Express
  Server --> API
  Env[Host or local environment configuration] --> Express
  Env --> Vercel
  Scheduler[External scheduler if configured] --> Express
  Scheduler --> Vercel
```

- Local `npm run dev` launches backend with Vite middleware and serves SPA/API same origin. Frontend-only Vite does not expose Express routes. Port script is Windows-specific. Node pinned 22.21.0. Production root build is frontend Vite build and prepare-dist. Express serves static assets with hashed asset caching, HTML/worker no-cache and short binary cache.
- `api/index.js` exports backend app for Vercel. `server.js` skips listening when VERCEL detected. Server still initializes drain interval in module. Serverless time/lifetime and sleeping service mean deployment scheduler must be explicitly designed/verified.
- Render guides describe deployment/environment, no live service or Render Blueprint in repo. Config names include Firebase web, VAPID/App Check, Firebase Admin service account, provider keys/models/budgets, mail, origin and internal FCM secret. Values are intentionally omitted. Separate `frontend/.env` and `backend/.env` local files preserve existing environment.
- 3D production model and Draco decoder shipped static. Independent viewer (`3d-validation-viewer`) and Python `3d-output` artifacts remain engineering references. Neither needs to run for routine user flows.
- Historical alternate code recorded in [01](01-Existing-System-Analysis.md) includes old capture component, V1 agent, duplicate AI adapter/config, old service worker, cache helpers and unused route hooks. Duplicated local and server document understanding is a deliberate fallback opportunity as well as maintenance risk. Active vs legacy reachability must lead future consolidation decisions.

This architecture explains the main coupling and risks. A single user record can feed multiple features, so integrity and ownership failures propagate to history, analysis, goals, anatomy, notifications and AI. Later target design should be justified by concrete gaps and lifecycle requirements, not by architectural novelty.
