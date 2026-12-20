# Daily tracking review

Baseline commit ca24e81 on main. This first review covers check-in capture, daily records, goals, history and the assistant's date labels. The feature inventory below is based on the implementation. A listed feature still needs integration tests before release.

## How the application fits together

| Area | Implementation and boundary |
| --- | --- |
| Entry and identity | Vite, React and TanStack Router load the application. The app shell uses Firebase Auth and loads the signed-in user's profile. Express also exposes OTP and password reset handlers. |
| Check-in | The check-in route accepts text, speech, document OCR and connected folder input. The text extraction client calls /api/ai/extract-checkin. The review screen allows edits and exclusions. Quick Check-in on this branch opens that screen directly for today's structured values. |
| Persistence | The Firestore repository uses one local YYYY-MM-DD document per user and day. A batch merges the day and writes corresponding metric records with deterministic IDs. Goal and notification work happens after that batch. React Query refreshes the dependent views. |
| Dashboard and history | Dashboard, 3D anatomy, health risk calculations, baselines, trends and patterns use the user's records. History reads up to 120 check-ins plus a separate feed of health records for biomarkers. The new table controls page through the downloaded check-ins. |
| Reports | Document preview, local folder access, OCR, extracted medical results and verification are distinct from the daily log. Settings export omits file references. |
| AI and tools | Express serves provider routing, interpretation, document understanding, transcript improvement and search. The assistant has read tools and confirmation-based actions. Direct check-in needs no AI extraction. Firebase configuration, login and data access still matter. |
| Reminders | Client preferences, token registration, server notification jobs and the service worker handle separate stages of delivery. A server test cannot establish delivery on a sleeping phone. |
| Other pages | Goals, settings, help, support and localization in English, Tamil and Hindi. Deployment entry points include backend/server.js and api/index.js. |

## Changes to verify

1. Clean checkout on Linux. Run npm ci in frontend and backend, then npm run build at the root. The old frontend lock omitted platform packages.
2. Open Check-in → Quick Check-in. Select the pencil on a field, enter the value, save the edit, then confirm. The app should validate the fields before writing. This path bypasses AI extraction. It does not provide anonymous or fully offline storage.
3. Add water to a day with sleep and glucose. Excluding a field must not delete an earlier reading or reset its associated glucose context. A zero reading must remain a real zero. A separate explicit delete flow is still needed. Included lists are replaced as a group.
4. Confirm that weekly progress uses today and six preceding local dates. Unmeasured sleep must be excluded from the average. Backdating must not update today's daily goal. Previously completed goals are not migrated.
5. Open History with 91 entries. Check 30, 30, 30 and 1 rows in turn, then return to the preceding page. Confirm a midnight check-in has the same local date in assistant data.
6. Run TZ=Asia/Kolkata node --test frontend/tests/tracking.test.mjs from the root after installing frontend dependencies. This runs actual TypeScript logic with synthetic storage adapters.

## Stage 2 — offline check-in and confirmation

The review screen submits one Firestore batch for the day and its metrics without a preliminary server read. A generated clientWriteId distinguishes edits to the same day. Pending means the local Firestore snapshot includes this edit or the commit has already resolved and the server read is still in progress. Confirmation requires a matching server snapshot with no pending writes. A mismatch or read denial prompts a History check. Goal refresh and adaptive notification work follow confirmation. Missing creation times are filled from the confirmed update time in a separate best-effort transaction that preserves existing timestamps.

The app keeps the latest pending receipt per user and day in session storage. It contains the account ID, date and random write ID. Firestore owns the readings and retries. Keep the tab open until confirmation. Same-tab reload recovery requires working session storage, persistent Firestore storage and an available app shell. Closing the tab can lose the confirmation indicator and follow-up work. Cached History may be incomplete. Concurrent partial edits still need a field-by-field conflict review.

### Reproduction with synthetic data

1. Use an isolated Firestore emulator, a signed-in test account and a clean day. Disable Firestore networking before submitting 4 glasses of water, then change it to 7. The form should release and show a pending message.
2. Reload the same tab while networking is disabled. Confirm the pending message returns. Enable networking and wait for server confirmation. Verify one dailyCheckins document and one healthRecords document ending in _water, both with 7.
3. In emulator rules only, deny writes to dailyCheckins with waterGlasses equal to 99. Queue 99 using the repository directly while offline, then reconnect. Verify the warning and both previous values of 7 on the server.

These checks passed in Chromium with the repository and sync component mounted in a test harness using Firebase mock authentication and stubbed adaptive notifications. This exercises IndexedDB persistence and the server rollback path. Full PWA startup, real authentication, deployment rules and physical phone behavior still need testing.

## Next review stages

| Priority | Work | Acceptance check |
| --- | --- | --- |
| 1 | Account isolation and privacy | Test logout and account switching with cached queries, Firestore persistence, local documents, push tokens and notifications. Use emulator accounts. Confirm optional private fields stay out of AI requests, notification previews and logs. |
| 1 | Explicit edit and delete semantics | Add a separate removal action with confirmation. Check partial updates, multiple sources, concurrent tabs, stale fields, empty arrays and loss of connectivity. |
| 2 | Goal semantics | Agree on monthly periods, goal start dates, per-period completion and reset rules. Current monthly logic is not a monthly aggregate. Test missing weeks, units and late corrections. |
| 2 | Backup and restore | Settings currently requests at most 500 check-ins, 50 reports and 50 goals. Add pagination, documented coverage, versioned export, a preview and idempotent restore. Include verified results and distinguish local documents from metadata. |
| 2 | Optional routine tracking | Design configurable check-in fields with units, ranges and privacy controls. Support daily ratings, durations and repeated events separately. Show a 90-day view with gaps distinguished from zeros. Avoid sending custom field text to AI by default. |
| 3 | Integration and performance | Test provider outages, safety messaging, multilingual review, OTP, real push delivery, low-memory Android, PWA updates and slow networks. Measure initial load separately from optional 3D, PDF and OCR downloads. |

Do not use this review as a production release certificate. Test with synthetic profiles in an isolated Firebase project before rollout. No production data migration is part of this change.
