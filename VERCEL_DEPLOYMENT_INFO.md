# Vercel Deployment Info — HealthGuardian AI

> Prepared on branch `review/tracking-reliability` to migrate from Render (Node.js) to Vercel. Contains **no secret values**.

- **Project Name:** `healthguardian-ai` (previously deployed on Render as `healthguardian-ai-1.onrender.com`)
- **GitHub Repo & Branch to Deploy:**
  - Repo: `https://github.com/Balaji1718/healthguardian-ai.git`
  - Branch: `review/tracking-reliability` *(note: repository currently has uncommitted work-package changes alongside the Vercel prep edits; review and commit/merge before deploying from Git)*
- **Architecture:** Single-project full-stack multi-package app (`frontend/` Vite + React 19 + TanStack Router SPA, `backend/` Express 4 API wrapped by Vercel Serverless entrypoint `api/index.js`, Firebase Auth & Firestore as database/identity). Client-side OCR/PDF processing (`tesseract.js`, `pdfjs-dist`) and 3D anatomy viewer (`three`, static `.glb` models in `frontend/public/models/`). All frontend API requests use relative `/api/*` paths.

---

## Vercel Project Setup

Deploy as a **single Vercel project** (same-origin SPA + Serverless API):

- **Root Directory:** `.` (repository root)
- **Framework Preset:** `Other` (configured explicitly via `vercel.json`)
- **Install Command:** `npm run install:all` *(runs `npm --prefix backend install && npm --prefix frontend install --include=dev`; package manager: `npm`, lockfiles present at root, `backend/`, and `frontend/`; note a `bun.lock` also exists at root but scripts use `npm`)*
- **Build Command:** `npm run build` *(runs `npm --prefix frontend run build`, executing `vite build && node scripts/prepare-dist.js`)*
- **Output Directory:** `frontend/dist`
- **Node.js Version:** `22.x` *(matches `.nvmrc` = `22.21.0`; `package.json` `engines.node` = `>=20.0.0`)*

---

## Required Environment Variables

Add these in **Vercel Project Settings → Environment Variables** (no secret values are listed here):

| KEY | Required/Optional | Where used | Description / Format |
| --- | --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | Required | Frontend (build-time) | Firebase web app API key (public client identifier) |
| `VITE_FIREBASE_AUTH_DOMAIN` | Required | Frontend (build-time) | Firebase auth domain (`<project>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | Required | Frontend (build-time) | Firebase project ID |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Required | Frontend (build-time) | Firebase Cloud Messaging sender ID (numeric string) |
| `VITE_FIREBASE_APP_ID` | Required | Frontend (build-time) | Firebase web app ID |
| `VITE_FIREBASE_MEASUREMENT_ID` | Optional | Frontend (build-time) | Firebase Analytics measurement ID (`G-...`) |
| `VITE_FIREBASE_VAPID_KEY` | Optional (required for Web Push) | Frontend (build-time) | Firebase Web Push VAPID public key |
| `VITE_FIREBASE_APPCHECK_SITE_KEY` | Optional | Frontend (build-time) | reCAPTCHA v3 site key for Firebase App Check |
| `FIREBASE_PROJECT_ID` | Required | Backend (runtime) | Firebase project ID for Admin SDK |
| `FIREBASE_CLIENT_EMAIL` | Required | Backend (runtime) | Firebase service account email (`...@...iam.gserviceaccount.com`) |
| `FIREBASE_PRIVATE_KEY` | Required | Backend (runtime) | Firebase service account private key PEM (`\n` escapes handled automatically) |
| `APP_URL` | Required (recommended for Push) | Backend (runtime) | Exact production origin, no trailing slash (e.g., `https://<your-app>.vercel.app`); used for FCM links, push icon URL, CORS, and push token origin matching |
| `FRONTEND_URL` | Optional | Backend (runtime) | Additional allowed frontend origin if served on a custom domain (no trailing slash); also used as fallback origin for FCM if `APP_URL` is unset |
| `ALLOWED_ORIGINS` | Optional | Backend (runtime) | Comma-separated list of extra allowed CORS origins (only needed for cross-origin deployments/custom domains) |
| `CORS_ORIGIN` | Optional | Backend (runtime) | Legacy single-origin CORS env var (still respected by backend CORS allowlist) |
| `FCM_INTERNAL_SECRET` | Optional (required for cron push drain) | Backend (runtime) | Shared secret matched against `X-FCM-Internal-Secret` header for `POST /api/notifications/process-due` and internal notification calls |
| `OTP_HMAC_SECRET` | Optional (required for OTP password reset) | Backend (runtime) | Persistent random secret string, **minimum 32 characters** (`crypto.randomBytes(32).toString('hex')`); missing/short values return `503` on OTP endpoints |
| `RESEND_API_KEY` | Optional (required for OTP / support emails) | Backend (runtime) | Resend API key (`re_...`) for password-reset OTP email delivery (and future support forwarding) |
| `SUPPORT_EMAIL_FROM` | Optional (required for OTP emails) | Backend (runtime) | Verified Resend sender address (e.g., `HealthGuardian Support <onboarding@resend.dev>`) |
| `SUPPORT_EMAIL_TO` | Optional | Backend (runtime) | Recipient email address for support ticket forwarding (currently gated off in code) |
| `OPENAI_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `OPENROUTER_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `GROQ_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `NVIDIA_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `ZAI_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `REQUESTY_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `FLUXROUTER_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `MISTRAL_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `SAMBANOVA_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `COHERE_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `CEREBRAS_API_KEY` | Optional | Backend (runtime) | AI provider API key (server-only) |
| `OPENAI_MODEL`, `OPENROUTER_MODEL`, `GROQ_MODEL`, `NVIDIA_MODEL`, `ZAI_MODEL`, `REQUESTY_MODEL`, `FLUXROUTER_MODEL`, `MISTRAL_MODEL`, `SAMBANOVA_MODEL`, `COHERE_MODEL`, `CEREBRAS_MODEL` | Optional | Backend (runtime) | Optional model ID overrides per AI provider |
| `PROVIDER_COOLDOWN_MS`, `PROVIDER_TIMEOUT_MS` | Optional | Backend (runtime) | AI router cooldown (`60000`) and timeout (`20000`) in ms |
| `AI_HEALTH_PROVIDERS`, `AI_REPORT_PROVIDERS`, `AI_ASSISTANT_PROVIDERS`, `AI_INSIGHTS_PROVIDERS`, `AI_CHECKIN_PROVIDERS`, `AI_TRANSCRIPT_PROVIDERS` | Optional | Backend (runtime) | Comma-separated per-task AI provider allowlists |
| `AI_<PROVIDER>_DAILY_CALLS`, `AI_<PROVIDER>_MONTHLY_TOKENS`, `AI_<PROVIDER>_FAILURE_DOMAIN` | Optional | Backend (runtime) | Per-provider Firestore budget ceilings and failure-domain grouping |

> **Note:** `render-env-values.local.txt` contains keys from the old Render service (including `OPENAI_API_KEY`, `OPENAI_MODEL`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FCM_INTERNAL_SECRET`, `RESEND_API_KEY`, `SUPPORT_EMAIL_TO`, `ZAI_API_KEY`, `ZAI_MODEL`, `FLUXROUTER_API_KEY`, `FLUXROUTER_MODEL`, `REQUESTY_API_KEY`, `REQUESTY_MODEL`, `NVIDIA_MODEL`, `VITE_FIREBASE_VAPID_KEY`, `APP_URL`). Make sure to also add the `VITE_FIREBASE_*` client vars from `frontend/.env` and `OTP_HMAC_SECRET` / `SUPPORT_EMAIL_FROM` if using OTP password reset. Do **not** set `PORT`, `HOST`, or `NODE_ENV=development` on Vercel.

---

## External Services & Hardcoded URLs to Update

1. **Firebase Console → Authentication → Settings → Authorized domains:**
   - Add your Vercel production domain (e.g., `<your-app>.vercel.app`) and any custom domain so Firebase Auth sign-in/reauth works.
2. **Firebase Web Push / Service Worker (`frontend/public/sw.js`):**
   - `frontend/public/sw.js` embeds the public Firebase web app config directly (required inside compat service workers). Verify it matches the `VITE_FIREBASE_*` project you deploy with.
   - Re-register browser push permissions on the new Vercel origin so stored `deviceTokens` match `APP_URL` (tokens registered on `.onrender.com` will have the old `origin` and will be filtered out when `APP_URL` is set to the Vercel domain).
3. **External Notification Scheduler / Webhook:**
   - Point your external cron/scheduler (previously hitting Render) to `POST https://<your-app>.vercel.app/api/notifications/process-due` with header `X-FCM-Internal-Secret: <FCM_INTERNAL_SECRET>`.
4. **Resend Sender Verification (if using OTP / support emails):**
   - Ensure `SUPPORT_EMAIL_FROM` uses a verified sender/domain in Resend and set `RESEND_API_KEY`.
5. **Old `.onrender.com` references:**
   - **Code:** Removed the hardcoded `https://healthguardian-ai-1.onrender.com` fallback from `backend/firebase-admin.js`. Zero `.onrender.com` references remain in `api/`, `backend/`, `frontend/`, `vercel.json`, `package.json`, or `.env.example`.
   - **Docs only (informational):** `docs/HealthGuardian-AI-Render-Manual-Deployment-Guide.md` and `docs/API_KEY_AND_EXTERNAL_SERVICES_AUDIT.md` still mention `.onrender.com` as historical Render docs.

---

## Serverless Blockers / Limitations Found

1. **Background Notification Polling (`setInterval`) — Mitigated:**
   - `backend/server.js` previously called `setInterval(drainNotifications, 15000)` unconditionally at import time. This is now guarded behind `!process.env.VERCEL && process.env.NODE_ENV !== 'test'`.
   - **Action required:** Scheduled reminders and retryable push jobs will **not** drain automatically on Vercel without an external scheduler (e.g., cron-job.org, GitHub Actions, or Cloud Scheduler) calling `POST /api/notifications/process-due` with `X-FCM-Internal-Secret`. *(Note: Vercel Hobby plan crons only run once per day.)*
2. **In-Memory AI Provider Cooldown/Metrics State:**
   - `backend/ai-provider-router.js` tracks `providerStates` in memory. Across serverless cold starts/instances this state resets (no crash, just per-instance cooldown tracking). Firestore-backed `aiUsage` budgets remain persistent.
3. **Function Timeout & Request Body Limits:**
   - Document understanding client timeout is `60s` (`ai-provider-router.js` report deadline is `45s`). Ensure Vercel Fluid Compute / `maxDuration` for `api/index.js` allows at least `60s` (default on Fluid Compute; check project settings if timeouts occur).
   - Vercel Serverless Functions enforce a `4.5 MB` request body limit. Large medical PDFs/images are processed client-side in the browser via `pdfjs-dist` and `tesseract.js`, which avoids server binary/upload blockers.
4. **Heavy / Circular Dependencies in `backend/package.json` (Recommended Follow-up):**
   - `backend/package.json` currently has `"healthguardian-ai": "file:.."` (a circular self-symlink to repo root, unused by backend code) and lists `vite` in `dependencies` instead of `devDependencies`.
   - `backend/server.js` now dynamically imports `vite` only when `!isProduction` so serverless runtime does not load Vite, which avoids runtime bloat. However, cleaning up `"healthguardian-ai": "file:.."` and moving `vite` to `devDependencies` (plus regenerating `backend/package-lock.json`) is recommended if Vercel's bundler/installer warns or nears the 250 MB serverless bundle limit.
5. **Local Filesystem Fallback & Non-Runtime Heavy Folders:**
   - `backend/firebase-admin.js` falls back to reading `backend/service-account.json` only if env vars are missing. Excluded from Git and Vercel via `.gitignore`/`.vercelignore`; production must provide `FIREBASE_*` env vars.
   - `3d-output/` (`91.45 MB`, Python/Blender scripts) and `3d-validation-viewer/` (`223.23 MB`, standalone viewer app) are **not** used at build/runtime and are excluded via `.vercelignore`.
   - `frontend/public/models/` (`~49 MB` of `.glb` assets, largest single file `~11.9 MB`) and `frontend/public/draco/` are static assets served directly by Vercel CDN from `frontend/dist` (`55.87 MB` total).
6. **Intentional Work-Package Security Gates (Unchanged):**
   - `backend/consent-guard.js` currently sets `DEFAULT_PROVIDER_ALLOWLIST = Object.freeze([])` (OAD-004): remote AI routes fail closed with `503 PROVIDER_NOT_QUALIFIED` until approved providers are enabled.
   - `backend/wp04-routes.js` currently sets `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (OAD-003): support tickets are stored in Firestore without outbound Resend email forwarding until enabled.
7. **Windows-only Root `dev` Script:**
   - Root `package.json` `"dev"` uses PowerShell syntax; Vercel does not call `"dev"` (it uses `vercel.json` `installCommand` and `buildCommand`).

---

## Files Modified / Added

Modified / added for Vercel migration:
- **`backend/server.js`** *(modified)* — Moved `vite` to dynamic `await import('vite')` inside `!isProduction`; deferred `http.createServer(app)` until needed locally; added `app.set('trust proxy', 1)` and env-driven CORS middleware (`ALLOWED_ORIGINS`, `FRONTEND_URL`, `CORS_ORIGIN`, `APP_URL`, `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL`, and localhost dev origins); guarded `setInterval(drainNotifications)` behind `!process.env.VERCEL && process.env.NODE_ENV !== 'test'`; skipped `express.static` / SPA fallback when `process.env.VERCEL` is set so Vercel CDN handles static assets.
- **`backend/firebase-admin.js`** *(modified)* — Removed hardcoded `https://healthguardian-ai-1.onrender.com` fallback; resolved origin from `APP_URL` / `FRONTEND_URL` (or `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` / `http://localhost:3000` for link/icon fallback) while keeping push token origin matching tied to explicit `APP_URL` / `FRONTEND_URL`.
- **`vercel.json`** *(modified)* — Added `/api` (no trailing slash) rewrite to `/api/index.js` alongside `/api/(.*)`, `/health`, and SPA fallback `/(.*)`.
- **`.gitignore`** *(modified)* — Added explicit `*.local.txt` and `*.local.log` rules (in addition to existing `render-env-values.local.txt`, `*.local`, `*.log`, `**/.env`, `**/*service-account*.json`).
- **`.vercelignore`** *(added)* — Excludes `node_modules`, local env/secret files (`render-env-values.local.txt`, `.env*`, `*service-account*.json`, `*credentials*.json`, `*.local*`), `3d-output/`, `3d-validation-viewer/`, `docs/`, build caches/outputs, logs, and test files while retaining `frontend/scripts/prepare-dist.js` and all backend runtime files.
- **`VERCEL_DEPLOYMENT_INFO.md`** *(added)* — This deployment manifest.

*(Note: Pre-existing uncommitted work-package files on `review/tracking-reliability` were left untouched.)*

---

## Build & Test Verification Result

- **Frontend Production Build (`npm run build`):** **PASS** — built cleanly in `8.73s` (`frontend/dist`: 117 files, `55.87 MB`).
- **Serverless Entrypoint Smoke Test (`api/index.js` with `VERCEL=1 NODE_ENV=production`):** **PASS** — exports Express app function, exits immediately with no hanging timers, `GET /health` → `200 { ok: true }`, `GET /api` → `200`, CORS allows `http://localhost:3000`, `http://localhost:5173`, `FRONTEND_URL`, and `VERCEL_PROJECT_PRODUCTION_URL`; blocks disallowed `OPTIONS` preflight (`403`) and rejects `https://old.onrender.com` (`Access-Control-Allow-Origin: null`).
- **Unit & Security Tests (`npm run test:ci:unit`):** **PASS** (exit code `0`, including `309/309` i18n audit assertions).
- **AI Router Mock Fallback Tests (`npm run test:ai-router`):** **PASS** (Tests A–G all passed).
- **Gitignore Verification:** **PASS** — verified `render-env-values.local.txt`, `*.local.log`, `backend/.env`, `backend/service-account.json`, and `frontend/.env` are ignored by `.gitignore`.
- **`.onrender.com` Code Sweep:** **PASS** — zero remaining references in `api/`, `backend/`, `frontend/`, `vercel.json`, `package.json`, or `.env.example`.
