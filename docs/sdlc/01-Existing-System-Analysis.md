1# Existing system analysis

## 1. Scope and evidence

**Baseline** `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b` on `review/tracking-reliability`, inspected 20 December 2026 in the existing Windows checkout. Baseline contains three tracking commits after `ca24e81` on `main`. Git status was clean at discovery. This is Phase 0 of the SDLC, a reverse-engineered baseline for subsequent requirements engineering.

| Evidence class | Meaning |
|---|---|
| D | Documented intent from the original README specification or project report. |
| O | Observed behavior in the active source at this commit. Source evidence establishes implementation paths and static defects. |
| T | Test evidence executed locally with synthetic inputs, adapters or source assertions. |
| H | Historical documentation or reported test result. Useful context requiring revalidation against this revision. |
| I | Inferred user need or expected behavior, with confidence and questions identified. |

The README contains the original Lovable requirements, extensive data shapes, constraints and acceptance cases. The academic project report (`docs/HealthGuardian-AI-Project-Report.docx`, chapters 1, 3–5) gives a later consolidated scope and eleven broad functional requirements. The tracking review describes the three latest commits and explicitly identifies pending work. Release reports are historical evidence. Actual route entry points, repository methods and tests determine the baseline implementation. References in these documents are repository-relative, and line numbers refer to this commit. Feature IDs `FE-001`–`FE-050` are stable for this SDLC. Older documents use their own IDs. New gap IDs use `GAP-001` onward.

No real health records, account credentials, private environment contents, device storage or live API calls were used for functional validation. Checks that require a live or isolated Firebase project, browser/device or deployed service are recorded as unverified. The user's instructions restrict Phase 0 to analysis and documentation.

## 2. Repository inventory

477 tracked paths at baseline. Every tracked path is listed in the appendix. Ignored dependency trees, generated builds, local environment files, service-account material and local logs are outside the source inventory. Their presence is known from Git status. Contents are excluded.

| Component | Tracked paths | Responsibility and evidence |
|---|---:|---|
| `frontend/` | 211 | React SPA, routing, Firebase web data access, agent, capture, health analytics, locales, storage and notification services, static PWA assets, test and build configuration. |
| `backend/` | 57 | Express boundary, AI router and capacity reservations, interpretation, document understanding, search, OTP, Firebase Admin and notification jobs, 39 `test-*` scripts, dependency locks and historical logs. |
| `api/` | 1 | Vercel adapter importing Express. |
| `docs/` | 108 | Original project report, implementation/QA reports, tracking review, Firestore rule reference, configuration references, 3D validation artifacts and screenshots. |
| `3d-output/` | 64 | Python mesh construction, optimization and audits, reference and multiview images, intermediate/final GLBs. Development asset pipeline. |
| `3d-validation-viewer/` | 21 | Independent Vite/Three.js asset inspection project, Draco decoders and multiple GLB variants. Separate from production app. |
| `scripts/` | 3 | Package cleanup audit, backend test aggregation, endpoint test runner. |
| Root files | 12 | README, Git ignore, AGENTS (empty), .nvmrc, env example, root package/lock, Bun lock/config, Vercel config, debug/test output. |

### Active implementation boundaries

| Area | Source directories and role |
|---|---|
| Browser entry and layout | `frontend/index.html`, `src/main.tsx`, `router.tsx`, `routeTree.gen.ts`, `routes/__root.tsx`, `routes/app.tsx`, `components/layout/AppShell.tsx`. Generated route tree, route splitting, auth-aware application shell. |
| Screens | `routes/index.tsx`, `routes/auth.tsx`, `routes/app/{index,dashboard,checkin,history,reports,risk,goals,assistant,notifications,settings,support,guide}.tsx`. Specialist guidance is integrated into existing screens/tools. No separate specialist route. |
| Shared UI | `components/ui/` Radix wrappers, `components/common/`, `hooks/`, `styles.css`, `features/theme/`, `features/i18n/`, `locales/`, `features/guide/`. Primitive availability does not establish accessibility. |
| Domain | `models/index.ts`, `core/validation/schemas.ts`, `core/constants/health.ts`, `core/glucose.ts`, `core/emergency.ts`, `core/adaptive/`, `features/healthRisk/engine.ts`. |
| Capture and documents | `features/checkin/`, `features/reports/`, `services/ocr/ocr.ts`, `services/localStorage/{documents,folderAccess}.ts`, `services/ai/{interpretation,conversational-checkin,document-understanding}.ts`. |
| Data and state | `services/firebase/{config,auth,paths,repositories}.ts`, `features/auth/useAuth.ts`, `features/health/queries.ts`, `store/app.ts`, `features/checkin/pending.ts`. |
| AI and notifications | `features/agent/`, `lib/ai.functions.ts`, `services/ai/`, `services/notifications/`, `public/sw.js`, `public/firebase-messaging-sw.js`, `manifest.webmanifest`. |
| Anatomy | `features/anatomy/{components,config,mapping,services,types}/`, production combined model under `public/models`, Draco decoders. Independent 3D viewer and build pipeline are engineering tools. |
| Backend | `server.js` routes, `firebase-admin.js`, `auth-otp.js`, `ai-provider-router.js`, `ai-capacity.js`, `interpretation-orchestrator.js`, `conversational-checkin.js`, `checkin-schema.js`, `document-understanding.js`, `web-search.js`, `notification-jobs.js`. |
| Operations | root and package scripts, Vite/ESLint/TypeScript configs, `vercel.json`, `api/index.js`, Render guides, environment examples. |

## 3. Documentation inventory and authority

| Material | Role and baseline disposition |
|---|---|
| `README.md` | Original problem, MVP, schema, free-tier and safety constraints, acceptance criteria. Retain for requirements provenance. The early assertion that the backend is only a boundary is obsolete, as are some setup instructions. |
| `HealthGuardian-AI-Project-Report.docx` §§1.3–1.6, 3.2–3.6 | Later academic scope, actors, broad FR-01–11 and nonfunctional intent. Explicitly acknowledges privacy transfers, limited offline behavior and lack of formal clinical/production certification. |
| `TRACKING-REVIEW.md` | Current partial updates, review, local date, goal windows, pending receipt tests and reproducible emulator scenario. Treat as recent implementation evidence, not release approval. |
| `HealthGuardian-AI-{AI-Integration,Multi-Provider-Quota-Router,Agentic-v2-Implementation,Agentic-v2-Manual-Browser-Validation,Assistant-UX-WebSearch-Implementation}-Report.md` | Historic AI evolution, selection, fallbacks, safe UX. Active router has task and quota logic newer than original README. |
| `HealthGuardian-AI-Adaptive-v2-{Architecture,Implementation-Report,E2E-Validation-Report}.md` | Baseline/threshold evolution. Architecture file contains only a single line. Implementation and validation reports have substantive detail. |
| `HealthGuardian-AI-{Conversational-Checkin-Implementation,Daily-Capture-QuickCheckin-Implementation,Unified-Checkin-Composer-Folder-Access,Intelligent-Document-Checkin-Implementation,Local-File-Preview-Implementation,Voice-Checkin-Implementation,Voice-Checkin-Quality-and-Natural-Language,Voice-Real-Device-Acceptance}-Report.md` | Capture input modes and device behavior history. Unified composer report's removal of permanent quick mode precedes branch restoration of direct quick entry. Physical-device coverage is historical. |
| `HealthGuardian-AI-{Auth-Theme-Specialist-Guidance-UX,Help-Guide-Implementation,Tamil-Hindi-Full-Localization-Implementation}-Report.md` | UI evolution and language/tour intent, cross-check against route and dictionary code. |
| `HealthGuardian-AI-{Test,Validation-Phase-2,Phase-3-Full-System-Test,Phase-6-Repair,F001-Fix,Manual-UX-Behavior-Validation}-Report.md`, `FINAL_APPLICATION_QA_RELEASE_CERTIFICATION.md` | Prior quality assessments. The release-ready claim predates current gaps and is insufficient for this commit. |
| `HealthGuardian-AI-Merged-Test-Dataset.md`, root test results, tracked server logs and screenshots | Historical fixture/output artifacts. Use newly generated synthetic input or trusted small fixtures, avoid quoting account or health data. |
| `3D_ANATOMICAL_DASHBOARD.md`, `ANATOMICAL_3D_ASSET.md`, `3D_ANATOMY_RELEASE_READINESS.md`, `3D_DASHBOARD_REQUIREMENT_TRACEABILITY.md`, `3D_MODEL*`, `3D_SOURCE*`, `TASK2*`, `TASK3*`, `TASK4*` | Asset provenance, geometry, browser validation, method decisions, licensing claims and requirement history. Preserve as engineering evidence, verify current model mapping and runtime separately. |
| `API_KEY_AND_EXTERNAL_SERVICES_AUDIT.md`, Render audit/readiness/manual deployment guides, `render-env-checklist.md`, `render-environment-template.md` | Deployment inventory and configuration names. No environment values reproduced. Actual host state and limits require deployment evidence. |
| `Firebase-rules.js`, `Firebasekeys.js` | Rule example and public web SDK configuration reference. Source-controlled deployable rules/index manifest is absent. No claim about deployed access rules is established. |

## 4. Build, dependencies and current runtime

Root `.nvmrc` specifies Node 22.21.0. Packages require Node ≥20. Installed baseline Node 22.21.0/npm 10.9.4. Root scripts delegate to frontend/backend. `dev` is PowerShell-specific and stops a process using port 3000 before launching. `dev:frontend` starts Vite and `dev:backend` starts Express, with Vite middleware in development. Production build is Vite then `prepare-dist.js`. Express serves `frontend/dist` in production. Vercel config rewrites API requests to `api/index.js` and other paths to SPA. Render is documented, live configuration unverified.

| Dependency family | Selected declared versions and use |
|---|---|
| React/Vite/TanStack | React 19.2, Router 1.170, Query 5.101, Vite 8, Tailwind 4, Zustand 5. App component and cache architecture. |
| Firebase | Web SDK 12.17, Admin 14.3, IndexedDB via `idb` 8. Auth, structured persistence, FCM and server administrative operations. |
| Validation | Zod frontend 3.24, backend 4.4. Multiple implementations require contract verification. |
| Presentation | Radix UI, Lucide, Recharts 2.15, Three 0.186, React Hook Form, date-fns, Sonner. |
| Document handling | PDF.js 6.2, Tesseract 7, Draco decoder assets. Device capability and memory constraints. |
| API server | Express 4.21, dotenv 17, cross-env 10, Vite, Firebase Admin. Backend also lists `healthguardian-ai: file:..`, review if required. |

Lockfiles exist for npm in root/frontend/backend/viewer and a root Bun lock. npm is the verified installation/build path. Dependency overlap (Express/dotenv in frontend, obsolete client provider adapters, duplicate root package reference) is a review candidate, since import reachability needs checking before removal. Current dependency vulnerabilities, license validity and provider plan limits require further evidence and are outside verified facts.

## 5. Test and validation baseline

All tests below were executed with synthetic inputs or mocks on this checkout on 20 December 2026. Each returned exit 0. No actual AI provider, support email, Firebase data, microphone or push device was exercised. The report verification harness simulates the persistence contract. It is not a real Firestore end-to-end transaction test.

| Test script | Result | Evidence scope |
|---|---|---|
| `TZ=Asia/Kolkata node --test frontend/tests/tracking.test.mjs` (PowerShell `$env:TZ` used) | 9/9 | Actual TS logic loaded with mock adapters, weekly boundaries, zero/unknown, partial review, local acceptance/rollback/recovery receipt. |
| `node backend/test-glucose-module.js` | Pass | Glucose unit handling. |
| `node backend/test-adaptive-v2.js` | Pass | Adaptive logic harness. |
| `node backend/test-anatomy-unit-mapping.js` | 21/21 | Anatomy mapping and semantic-key invariants. |
| `node backend/test-action-validation.js` | Pass | Structured action schema/registry harness. |
| `node backend/test-notification-jobs.js` | Pass | VM simulated Firestore/delivery, dedupe, queue, timing, retries and expiration. |
| `node backend/test-notification-worker.js` | Pass | Worker code evaluated against fake Firebase and browser APIs. |
| `node backend/test-i18n-completeness.js` | Pass | Dictionary parity. |
| `node backend/test-i18n-runtime-audit.js` | 309/309 | Key/namespace and source assertions. |
| `node backend/test-document-understanding.js` | 15/15 | Deterministic table extraction, mocked semantic model. |
| `node backend/test-medical-report-e2e-verification.js` | 79/79 | Synthetic document reconstruction, modeled verification/deletion/provenance. |
| `node backend/test-ai-router-mocks.js` | Pass | Mocked provider fallback/retry cases. |
| `node backend/test-local-folder-access.js` | 26/26 | File filtering, metadata, classification and privacy assertions harness. |

An additional read-only analysis probe loaded the actual sample-profile TypeScript with a synthetic in-memory repository. It verified seven sample writes, then demonstrated that the clear-sample method invokes general deletion and removes a synthetic personal record. A static call-order assertion also verified account health deletion precedes password reauthentication. These reproduce the GAP-001 source logic without Firebase, network calls or real record deletion. The probe was executed transiently and added no test file.

Other existing test scripts (39 backend total) cover auth/OTP, agentic behavior/provider smoke, AI access emulator, gateway/provider routing/load, document capture, voice/audio and languages, regression/preview/composer, Render environment/build/readiness, live smoke and synthetic replay. Review invocation and isolation before running live or destructive scripts. This Phase 0 selection specifically avoided the tests that may contact deployed services, real auth or provider APIs. Exact test filenames appear below.

Immediately preceding Phase 0, the same commit was installed and validated. TypeScript passed, production build passed, all 11 incoming JS/TS files passed lint, and full lint reported 90 formatting errors plus 11 warnings in unrelated existing files. Build warned about chunks over 500 kB and an ineffective dynamic import. These are prior same-commit results, not a new build executed in Phase 0. Tests and historical certifications cannot prove security, clinical validity or physical-device delivery.

## 6. Early reverse-engineering conclusions

- A working, modular browser-first product core already exists. Direct check-in and structured records, verified document results, deterministic analytics, bounded AI and reminders share the same Firebase owner-scoped data model. The high-value path is capture → review → persist → history/interpretation → action.
- The recent branch reduces daily tracking overwrite risks and distinguishes pending local writes from server confirmation. It does not settle removal, concurrency, all downstream refresh states or recurring goals.
- Local raw-file storage and private owner-scoped document paths are valuable design foundations. Authentication rules, account isolation, support/admin side effects and comprehensive deletion require separate verification. See [gap register](06-Current-System-Gap-Analysis.md).
- Old and new implementations coexist. The route uses `UnifiedCheckinComposer`. `components/CheckinComposer.tsx` has no observed active import. `services/ai/providers.server.ts` and adapter classes predate the active Express gateway, `agent.ts` retains V1 behind V2, and the old worker/test helpers remain. These are consolidation candidates, not evidence of safe removal. Local/remote document parsing duplication is real but may serve offline requirements.
- The UI and system support personal wellness awareness. Medical threshold validity, emergency sensitivity, provider behavior and real-world outcomes remain validation questions.

## Appendix — complete tracked baseline paths

The generated list below enumerates all tracked baseline paths, including documentation and engineering assets. It contains filenames only.

```text
.env.example
.gitignore
.nvmrc
3d-output/audit_task2b.py
3d-output/build_task2_organs.py
3d-output/build_task2a_detailed_organs.py
3d-output/build_task2b_clean_organs.py
3d-output/build_task3_skeleton_only.py
3d-output/build_task4_combined_anatomy.py
3d-output/combined/healthguardian-organs-skeleton-clean-batched.glb
3d-output/combined/healthguardian-organs-skeleton.glb
3d-output/inspect_organs.py
3d-output/optimize_task3_skeleton_draw_calls.py
3d-output/organs/healthguardian-organs.glb
3d-output/preprocessed/asset1_organs/00_master_portrait_anterior.png
3d-output/preprocessed/asset1_organs/01_front_view_pos_z.png
3d-output/preprocessed/asset1_organs/02_back_view_neg_z.png
3d-output/preprocessed/asset1_organs/03_left_view_neg_x.png
3d-output/preprocessed/asset1_organs/04_right_view_pos_x.png
3d-output/preprocessed/asset1_organs/05_top_view_pos_y.png
3d-output/preprocessed/asset1_organs/06_bottom_view_neg_y.png
3d-output/preprocessed/asset1_organs/07_front_left_3_4.png
3d-output/preprocessed/asset1_organs/08_front_right_3_4.png
3d-output/preprocessed/asset1_organs/09_back_left_3_4.png
3d-output/preprocessed/asset1_organs/10_back_right_3_4.png
3d-output/preprocessed/asset1_organs/11_top_front_3_4.png
3d-output/preprocessed/asset1_organs/12_bottom_front_3_4.png
3d-output/preprocessed/asset1_organs/13_axis_reference.png
3d-output/preprocessed/asset2_skeleton/00_master_portrait_anterior.png
3d-output/preprocessed/asset2_skeleton/01_front_view_pos_z.png
3d-output/preprocessed/asset2_skeleton/02_back_view_neg_z.png
3d-output/preprocessed/asset2_skeleton/03_left_view_neg_x.png
3d-output/preprocessed/asset2_skeleton/04_right_view_pos_x.png
3d-output/preprocessed/asset2_skeleton/05_top_view_pos_y.png
3d-output/preprocessed/asset2_skeleton/06_bottom_view_neg_y.png
3d-output/preprocessed/asset2_skeleton/07_front_left_3_4.png
3d-output/preprocessed/asset2_skeleton/08_front_right_3_4.png
3d-output/preprocessed/asset2_skeleton/09_back_left_3_4.png
3d-output/preprocessed/asset2_skeleton/10_back_right_3_4.png
3d-output/preprocessed/asset2_skeleton/11_top_front_3_4.png
3d-output/preprocessed/asset2_skeleton/12_bottom_front_3_4.png
3d-output/preprocessed/asset2_skeleton/13_axis_reference.png
3d-output/preprocessed/asset3_combined/00_master_portrait_anterior.png
3d-output/preprocessed/asset3_combined/01_front_view_pos_z.png
3d-output/preprocessed/asset3_combined/02_back_view_neg_z.png
3d-output/preprocessed/asset3_combined/03_left_view_neg_x.png
3d-output/preprocessed/asset3_combined/04_right_view_pos_x.png
3d-output/preprocessed/asset3_combined/05_top_view_pos_y.png
3d-output/preprocessed/asset3_combined/06_bottom_view_neg_y.png
3d-output/preprocessed/asset3_combined/07_front_left_3_4.png
3d-output/preprocessed/asset3_combined/08_front_right_3_4.png
3d-output/preprocessed/asset3_combined/09_back_left_3_4.png
3d-output/preprocessed/asset3_combined/10_back_right_3_4.png
3d-output/preprocessed/asset3_combined/11_top_front_3_4.png
3d-output/preprocessed/asset3_combined/12_bottom_front_3_4.png
3d-output/preprocessed/asset3_combined/13_axis_reference.png
3d-output/skeleton/healthguardian-skeleton-clean-batched.glb
3d-output/skeleton/healthguardian-skeleton-clean.glb
3d-output/skeleton/healthguardian-skeleton.glb
3d-output/source/ASSET 1 XYZ.png
3d-output/source/ASSET 3 XYZ.png
3d-output/source/ASSET1.png
3d-output/source/ASSET2 XYZ.png
3d-output/source/ASSET2.png
3d-output/source/ASSET3.png
3d-output/task2-organs/healthguardian-organs-task2.glb
3d-output/verify_final_glb.py
3d-validation-viewer/README.md
3d-validation-viewer/index.html
3d-validation-viewer/package-lock.json
3d-validation-viewer/package.json
3d-validation-viewer/public/draco/README.md
3d-validation-viewer/public/draco/draco_decoder.js
3d-validation-viewer/public/draco/draco_decoder.wasm
3d-validation-viewer/public/draco/draco_wasm_wrapper.js
3d-validation-viewer/public/draco/gltf/draco_decoder.js
3d-validation-viewer/public/draco/gltf/draco_decoder.wasm
3d-validation-viewer/public/draco/gltf/draco_wasm_wrapper.js
3d-validation-viewer/public/models/healthguardian-organs-skeleton-clean-batched.glb
3d-validation-viewer/public/models/healthguardian-organs-skeleton.glb
3d-validation-viewer/public/models/healthguardian-organs-task2.glb
3d-validation-viewer/public/models/healthguardian-organs.glb
3d-validation-viewer/public/models/healthguardian-skeleton-clean-batched.glb
3d-validation-viewer/public/models/healthguardian-skeleton-clean.glb
3d-validation-viewer/public/models/healthguardian-skeleton.glb
3d-validation-viewer/src/App.jsx
3d-validation-viewer/src/main.jsx
3d-validation-viewer/vite.config.js
AGENTS.md
README.md
api/index.js
backend/.env.example
backend/ai-capacity.js
backend/ai-provider-router.js
backend/auth-otp.js
backend/checkin-schema.js
backend/conversational-checkin.js
backend/debug-engine.js
backend/document-understanding.js
backend/firebase-admin.js
backend/grade-provider-tasks.js
backend/interpretation-orchestrator.js
backend/notification-jobs.js
backend/package-lock.json
backend/package.json
backend/server-test.err
backend/server-test.out
backend/server.js
backend/test-action-validation.js
backend/test-adaptive-v2.js
backend/test-agentic-provider-smoke.js
backend/test-agentic-v2.js
backend/test-ai-access-emulator.js
backend/test-ai-document-understanding-integration.js
backend/test-ai-providers.js
backend/test-ai-router-mocks.js
backend/test-anatomy-unit-mapping.js
backend/test-assistant-ux-websearch.js
backend/test-auth-otp.js
backend/test-conversational-checkin.js
backend/test-daily-capture.js
backend/test-document-understanding.js
backend/test-f001-regression.js
backend/test-file-preview.js
backend/test-gateway-providers.js
backend/test-glucose-module.js
backend/test-i18n-completeness.js
backend/test-i18n-runtime-audit.js
backend/test-intelligent-document-checkin.js
backend/test-live-smoke.js
backend/test-local-folder-access.js
backend/test-medical-report-e2e-verification.js
backend/test-multi-provider-router.js
backend/test-notification-jobs.js
backend/test-notification-worker.js
backend/test-render-build-dependencies.js
backend/test-render-env.js
backend/test-render-production-readiness.js
backend/test-routing-load.js
backend/test-synthetic-replay.js
backend/test-task-routing.js
backend/test-unified-checkin-composer.js
backend/test-voice-audio-quality.js
backend/test-voice-checkin.js
backend/test-voice-language-detection.js
backend/test-voice-natural-language.js
backend/test-zai-router.js
backend/web-search.js
bun.lock
bunfig.toml
debug-engine.js
docs/3D model images/ASSET 2 XYZ.png
docs/3D model images/ASSET 2.png
docs/3D model images/ASSET 3 XYZ.png
docs/3D model images/ASSET1 XYZ.png
docs/3D model images/ASSET1.png
docs/3D model images/ASSET3.png
docs/3D model images/task3-skeleton-back-left.png
docs/3D model images/task3-skeleton-back-right.png
docs/3D model images/task3-skeleton-back.png
docs/3D model images/task3-skeleton-batched-back-left.png
docs/3D model images/task3-skeleton-batched-back-right.png
docs/3D model images/task3-skeleton-batched-back.png
docs/3D model images/task3-skeleton-batched-bottom.png
docs/3D model images/task3-skeleton-batched-front-left.png
docs/3D model images/task3-skeleton-batched-front-right.png
docs/3D model images/task3-skeleton-batched-front.png
docs/3D model images/task3-skeleton-batched-left.png
docs/3D model images/task3-skeleton-batched-right.png
docs/3D model images/task3-skeleton-batched-top.png
docs/3D model images/task3-skeleton-bottom.png
docs/3D model images/task3-skeleton-close-skull-thorax.png
docs/3D model images/task3-skeleton-front-left.png
docs/3D model images/task3-skeleton-front-right.png
docs/3D model images/task3-skeleton-front.png
docs/3D model images/task3-skeleton-left.png
docs/3D model images/task3-skeleton-right.png
docs/3D model images/task3-skeleton-top.png
docs/3D model images/task4-combined-back-left.png
docs/3D model images/task4-combined-back-right.png
docs/3D model images/task4-combined-back.png
docs/3D model images/task4-combined-bottom.png
docs/3D model images/task4-combined-close-bladder.png
docs/3D model images/task4-combined-close-brain.png
docs/3D model images/task4-combined-close-heart.png
docs/3D model images/task4-combined-close-left-kidney.png
docs/3D model images/task4-combined-close-liver.png
docs/3D model images/task4-combined-close-lungs.png
docs/3D model images/task4-combined-close-pancreas.png
docs/3D model images/task4-combined-close-right-kidney.png
docs/3D model images/task4-combined-close-spleen.png
docs/3D model images/task4-combined-close-stomach.png
docs/3D model images/task4-combined-front-left.png
docs/3D model images/task4-combined-front-right.png
docs/3D model images/task4-combined-front.png
docs/3D model images/task4-combined-left.png
docs/3D model images/task4-combined-right.png
docs/3D model images/task4-combined-top.png
docs/3D_ANATOMICAL_DASHBOARD.md
docs/3D_ANATOMY_RELEASE_READINESS.md
docs/3D_DASHBOARD_REQUIREMENT_TRACEABILITY.md
docs/3D_MODELING_METHOD_DECISION.md
docs/3D_MODEL_BROWSER_VALIDATION_REPORT.md
docs/3D_MODEL_GENERATION_REPORT.md
docs/3D_MODEL_OBJECT_HIERARCHY.md
docs/3D_SOURCE_LICENSE_AUDIT.md
docs/3D_SOURCE_VERSION_LOCK.md
docs/ANATOMICAL_3D_ASSET.md
docs/API_KEY_AND_EXTERNAL_SERVICES_AUDIT.md
docs/FINAL_APPLICATION_QA_RELEASE_CERTIFICATION.md
docs/Firebase-rules.js
docs/Firebasekeys.js
docs/HealthGuardian-AI-AI-Integration-Report.md
docs/HealthGuardian-AI-Adaptive-v2-Architecture.md
docs/HealthGuardian-AI-Adaptive-v2-E2E-Validation-Report.md
docs/HealthGuardian-AI-Adaptive-v2-Implementation-Report.md
docs/HealthGuardian-AI-Agentic-v2-Implementation-Report.md
docs/HealthGuardian-AI-Agentic-v2-Manual-Browser-Validation-Report.md
docs/HealthGuardian-AI-Assistant-UX-WebSearch-Implementation-Report.md
docs/HealthGuardian-AI-Auth-Theme-Specialist-Guidance-UX-Report.md
docs/HealthGuardian-AI-Conversational-Checkin-Implementation-Report.md
docs/HealthGuardian-AI-Daily-Capture-QuickCheckin-Implementation-Report.md
docs/HealthGuardian-AI-F001-Fix-Report.md
docs/HealthGuardian-AI-Help-Guide-Implementation-Report.md
docs/HealthGuardian-AI-Intelligent-Document-Checkin-Implementation-Report.md
docs/HealthGuardian-AI-Local-File-Preview-Implementation-Report.md
docs/HealthGuardian-AI-Manual-UX-Behavior-Validation-Report.md
docs/HealthGuardian-AI-Merged-Test-Dataset.md
docs/HealthGuardian-AI-Multi-Provider-Quota-Router-Report.md
docs/HealthGuardian-AI-Phase-3-Full-System-Test-Report.md
docs/HealthGuardian-AI-Phase-6-Repair-Report.md
docs/HealthGuardian-AI-Project-Report.docx
docs/HealthGuardian-AI-Render-Environment-Audit.md
docs/HealthGuardian-AI-Render-Manual-Deployment-Guide.md
docs/HealthGuardian-AI-Render-Readiness-Report.md
docs/HealthGuardian-AI-Tamil-Hindi-Full-Localization-Implementation-Report.md
docs/HealthGuardian-AI-Test-Report.md
docs/HealthGuardian-AI-Unified-Checkin-Composer-Folder-Access-Report.md
docs/HealthGuardian-AI-Validation-Phase-2-Report.md
docs/HealthGuardian-AI-Voice-Checkin-Implementation-Report.md
docs/HealthGuardian-AI-Voice-Checkin-Quality-and-Natural-Language-Report.md
docs/HealthGuardian-AI-Voice-Real-Device-Acceptance-Report.md
docs/Screenshot 2026-08-25 215439.png
docs/Screenshot 2026-08-25 215527.png
docs/Screenshot 2026-08-25 215550.png
docs/Screenshot 2026-08-25 215626.png
docs/Screenshot 2026-08-25 215715.png
docs/Screenshot 2026-08-25 215746.png
docs/Screenshot 2026-08-25 215806.png
docs/Screenshot 2026-08-25 215830.png
docs/Screenshot 2026-08-25 215854.png
docs/Screenshot 2026-08-25 215936.png
docs/TASK2_ORGANS_ONLY_VALIDATION.md
docs/TASK3_SKELETON_ONLY_VALIDATION.md
docs/TASK4_COMBINED_ANATOMY_STRUCTURAL_VALIDATION.md
docs/TASK4_COMBINED_ANATOMY_VALIDATION.md
docs/TRACKING-REVIEW.md
docs/render-env-checklist.md
docs/render-environment-template.md
frontend/.env.example
frontend/.prettierignore
frontend/.prettierrc
frontend/components.json
frontend/eslint.config.js
frontend/index.html
frontend/package-lock.json
frontend/package.json
frontend/public/apple-touch-icon.png
frontend/public/draco/README.md
frontend/public/draco/draco_decoder.js
frontend/public/draco/draco_decoder.wasm
frontend/public/draco/draco_wasm_wrapper.js
frontend/public/draco/gltf/draco_decoder.js
frontend/public/draco/gltf/draco_decoder.wasm
frontend/public/draco/gltf/draco_wasm_wrapper.js
frontend/public/favicon-16.png
frontend/public/favicon-32.png
frontend/public/firebase-messaging-sw.js
frontend/public/logo-mark-1024.png
frontend/public/manifest.webmanifest
frontend/public/models/body-anatomy-raw.glb
frontend/public/models/healthguardian-organs-skeleton-clean-batched.glb
frontend/public/models/human-body-shell.glb
frontend/public/models/organs/bladder.glb
frontend/public/models/organs/brain.glb
frontend/public/models/organs/heart.glb
frontend/public/models/organs/kidney_l.glb
frontend/public/models/organs/kidney_r.glb
frontend/public/models/organs/liver.glb
frontend/public/models/organs/lungs.glb
frontend/public/models/organs/pancreas.glb
frontend/public/models/organs/spleen.glb
frontend/public/models/organs/stomach.glb
frontend/public/pwa-192.png
frontend/public/pwa-512.png
frontend/public/robots.txt
frontend/public/sw.js
frontend/scripts/prepare-dist.js
frontend/src/components/CheckinComposer.tsx
frontend/src/components/common/AppLoadingScreen.tsx
frontend/src/components/common/FirebaseSetupNotice.tsx
frontend/src/components/common/States.tsx
frontend/src/components/layout/AppShell.tsx
frontend/src/components/ui/accordion.tsx
frontend/src/components/ui/alert-dialog.tsx
frontend/src/components/ui/alert.tsx
frontend/src/components/ui/aspect-ratio.tsx
frontend/src/components/ui/avatar.tsx
frontend/src/components/ui/badge.tsx
frontend/src/components/ui/breadcrumb.tsx
frontend/src/components/ui/button.tsx
frontend/src/components/ui/calendar.tsx
frontend/src/components/ui/card.tsx
frontend/src/components/ui/carousel.tsx
frontend/src/components/ui/chart.tsx
frontend/src/components/ui/checkbox.tsx
frontend/src/components/ui/collapsible.tsx
frontend/src/components/ui/command.tsx
frontend/src/components/ui/context-menu.tsx
frontend/src/components/ui/dialog.tsx
frontend/src/components/ui/drawer.tsx
frontend/src/components/ui/dropdown-menu.tsx
frontend/src/components/ui/form.tsx
frontend/src/components/ui/hover-card.tsx
frontend/src/components/ui/input-otp.tsx
frontend/src/components/ui/input.tsx
frontend/src/components/ui/label.tsx
frontend/src/components/ui/menubar.tsx
frontend/src/components/ui/navigation-menu.tsx
frontend/src/components/ui/pagination.tsx
frontend/src/components/ui/popover.tsx
frontend/src/components/ui/progress.tsx
frontend/src/components/ui/radio-group.tsx
frontend/src/components/ui/resizable.tsx
frontend/src/components/ui/scroll-area.tsx
frontend/src/components/ui/select.tsx
frontend/src/components/ui/separator.tsx
frontend/src/components/ui/sheet.tsx
frontend/src/components/ui/sidebar.tsx
frontend/src/components/ui/skeleton.tsx
frontend/src/components/ui/slider.tsx
frontend/src/components/ui/sonner.tsx
frontend/src/components/ui/switch.tsx
frontend/src/components/ui/table.tsx
frontend/src/components/ui/tabs.tsx
frontend/src/components/ui/textarea.tsx
frontend/src/components/ui/toggle-group.tsx
frontend/src/components/ui/toggle.tsx
frontend/src/components/ui/tooltip.tsx
frontend/src/core/adaptive/baseline.ts
frontend/src/core/adaptive/confidence.ts
frontend/src/core/adaptive/config.ts
frontend/src/core/adaptive/context.ts
frontend/src/core/adaptive/deviation.ts
frontend/src/core/adaptive/trend.ts
frontend/src/core/adaptive/types.ts
frontend/src/core/capabilities/detector.ts
frontend/src/core/capabilities/index.ts
frontend/src/core/capabilities/types.ts
frontend/src/core/capabilities/useCapabilities.ts
frontend/src/core/constants/health.ts
frontend/src/core/emergency.ts
frontend/src/core/glucose.ts
frontend/src/core/validation/schemas.ts
frontend/src/features/agent/ChatComposer.tsx
frontend/src/features/agent/MarkdownContent.tsx
frontend/src/features/agent/SafeActivityPanel.tsx
frontend/src/features/agent/SourceCardList.tsx
frontend/src/features/agent/action-validation.ts
frontend/src/features/agent/agent.ts
frontend/src/features/agent/tools.ts
frontend/src/features/anatomy/components/AnatomicalFallback2D.tsx
frontend/src/features/anatomy/components/AnatomicalScene.tsx
frontend/src/features/anatomy/components/AnatomyControls.tsx
frontend/src/features/anatomy/components/BodyInformationPanel.tsx
frontend/src/features/anatomy/components/LoadingOverlay.tsx
frontend/src/features/anatomy/config/anatomy-config.ts
frontend/src/features/anatomy/index.ts
frontend/src/features/anatomy/mapping/anatomy-mapping.ts
frontend/src/features/anatomy/services/anatomy-status.ts
frontend/src/features/anatomy/types/index.ts
frontend/src/features/auth/useAuth.ts
frontend/src/features/checkin/CaptureReview.tsx
frontend/src/features/checkin/CheckinSync.tsx
frontend/src/features/checkin/ConnectedFolderPanel.tsx
frontend/src/features/checkin/FilePreviewModal.tsx
frontend/src/features/checkin/FileThumbnail.tsx
frontend/src/features/checkin/UnifiedCheckinComposer.tsx
frontend/src/features/checkin/VoiceRecorderWaveform.tsx
frontend/src/features/checkin/pending.ts
frontend/src/features/checkin/reviewPatch.ts
frontend/src/features/checkin/useSpeechRecognition.ts
frontend/src/features/guide/ContextualHelp.tsx
frontend/src/features/guide/GuideFlowDiagram.tsx
frontend/src/features/guide/GuideSectionCard.tsx
frontend/src/features/guide/GuidedTourModal.tsx
frontend/src/features/guide/NewUserGuidePrompt.tsx
frontend/src/features/guide/guide-data.ts
frontend/src/features/guide/guide-translations.ts
frontend/src/features/guide/types.ts
frontend/src/features/health/queries.ts
frontend/src/features/healthRisk/engine.ts
frontend/src/features/i18n/LanguageSelector.tsx
frontend/src/features/reports/ReportVerificationPanel.tsx
frontend/src/features/theme/ThemeToggle.tsx
frontend/src/features/theme/theme.ts
frontend/src/hooks/use-mobile.tsx
frontend/src/lib/ai.functions.ts
frontend/src/lib/error-capture.ts
frontend/src/lib/error-page.ts
frontend/src/lib/runtime-reporting.ts
frontend/src/lib/utils.ts
frontend/src/locales/en.json
frontend/src/locales/formatters.ts
frontend/src/locales/hi.json
frontend/src/locales/i18n.ts
frontend/src/locales/ta.json
frontend/src/main.tsx
frontend/src/models/index.ts
frontend/src/routeTree.gen.ts
frontend/src/router.tsx
frontend/src/routes/README.md
frontend/src/routes/__root.tsx
frontend/src/routes/app.tsx
frontend/src/routes/app/assistant.tsx
frontend/src/routes/app/checkin.tsx
frontend/src/routes/app/dashboard.tsx
frontend/src/routes/app/goals.tsx
frontend/src/routes/app/guide.tsx
frontend/src/routes/app/history.tsx
frontend/src/routes/app/index.tsx
frontend/src/routes/app/notifications.tsx
frontend/src/routes/app/reports.tsx
frontend/src/routes/app/risk.tsx
frontend/src/routes/app/settings.tsx
frontend/src/routes/app/support.tsx
frontend/src/routes/auth.tsx
frontend/src/routes/index.tsx
frontend/src/server.ts
frontend/src/services/ai/AIProvider.ts
frontend/src/services/ai/AIProviderRouter.ts
frontend/src/services/ai/CerebrasProvider.ts
frontend/src/services/ai/GroqProvider.ts
frontend/src/services/ai/OpenRouterProvider.ts
frontend/src/services/ai/conversational-checkin.ts
frontend/src/services/ai/document-understanding.ts
frontend/src/services/ai/fallback.ts
frontend/src/services/ai/index.ts
frontend/src/services/ai/interpretation.ts
frontend/src/services/ai/providers.server.ts
frontend/src/services/ai/request.ts
frontend/src/services/ai/types.ts
frontend/src/services/ai/web-search.ts
frontend/src/services/firebase/auth.ts
frontend/src/services/firebase/config.ts
frontend/src/services/firebase/paths.ts
frontend/src/services/firebase/repositories.ts
frontend/src/services/localStorage/documents.ts
frontend/src/services/localStorage/folderAccess.ts
frontend/src/services/notifications/adaptive.ts
frontend/src/services/notifications/notifications.ts
frontend/src/services/notifications/webPush.ts
frontend/src/services/ocr/ocr.ts
frontend/src/services/sampleData/sampleProfile.ts
frontend/src/start.ts
frontend/src/store/app.ts
frontend/src/styles.css
frontend/tests/tracking.test.mjs
frontend/tsconfig.json
frontend/vite.config.ts
package-lock.json
package.json
scripts/package-clean.js
scripts/run_all_backend_tests.js
scripts/test-all-api-endpoints.js
test-backend-results.json
vercel.json
```
