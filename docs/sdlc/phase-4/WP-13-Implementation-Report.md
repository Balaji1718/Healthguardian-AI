# WP-13 Implementation Report — All-Path Offline Emergency Gate & Dashboard Evidence Coverage

## 1. Work Package Scope & Authorization
- **Work Package:** `WP-13` (`INC-3` Step 2)
- **Status:** **Implemented & Verified (Pending Review)** *(not self-accepted)*
- **Branch / Baseline:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)
- **Requirements & Gaps Addressed:** `FR-029`–`FR-032`, `FR-047`, `FR-048`, `NFR-015`, `NFR-016`, `Q-010`, `GAP-016`, `GAP-018`
- **Hard Boundaries Preserved:**
  - `CLINICAL_REVIEW_APPROVED = false` (`OAD-005`) and `SUPPORT_EMAIL_FORWARDING_ENABLED = false` (`OAD-003`) remain unchanged.
  - `WP-14` (`INC-4` versioned export / encrypted backup & restore) and later packages were **not** started.
  - `firestore.rules` was **not** weakened.

---

## 2. Implemented Deliverables

### 2.1 Negation-Aware Synchronous Offline Emergency Gate (`frontend/src/core/emergency.ts`, `backend/interpretation-orchestrator.js`)
- Added `evaluateEmergencyGate({ text, symptoms, latestCheckin, language }): EmergencyGateResult` returning `{ triggered, category, matchedSignal, urgentMessage, disclaimer }` with localized EN/TA/HI non-diagnostic urgent-care guidance, while preserving `deterministicEmergencyResponse(...)`.
- Evaluates **pre-negation** positive inability/absence red flags (`cannot breathe`, `can not breathe`, `can't breathe`, `not breathing`, `no pulse`, `மூச்சு விட முடியவில்லை`, `மூச்சு விட முடிய இல்லை`, `சுவாசிக்க முடியவில்லை`, `सांस नहीं ले पा रहा/रही`) **before** any negation filtering (`WP13-R001`).
- Uses scoped pre-match and post-match negation checks with word/punctuation boundaries on Hindi `ना` (`/(?:^|[\s,;.!?])ना(?=$|[\s,;.!?])/`) so negated phrases (`"no chest pain"`, `"without shortness of breath"`, `"denies fainting"`, `"நெஞ்சு வலி இல்லை"`, `"सीने में दर्द नहीं है"`) do not false-trigger, while unrelated negations (`"I have chest pain I did not sleep"`, `"मुझे सांस लेने में तकलीफ होना शुरू हो गई"`) and positive EN/TA/HI red flags (`cardiac_chest`, `breathing`, `consciousness_neuro`, `bleeding_allergic`, `self_harm`, and BP `>= 180/120`) trigger synchronously offline.
- Mirrored the same pre-negation and scoped-negation logic in `checkEmergencySymptoms` (`backend/interpretation-orchestrator.js`).

### 2.2 All-Path Pre-Network Gate Enforcement (`frontend/src/features/agent/agent.ts`, `frontend/src/routes/app/assistant.tsx`, `frontend/src/routes/app/checkin.tsx`)
- **Assistant (`assistant.tsx` & `agent.ts`):** `assistant.tsx` runs `evaluateEmergencyGate({ text, language: safeLang })` synchronously **before** `createSession`, `addMessage`, or `runAgent` (`0` Firestore reads/writes and `0` AI calls, working 100% offline); both `runAgentV1` (now passing `language`) and `runAgent` in `agent.ts` also run `deterministicEmergencyResponse(message, undefined, language)` synchronously before `await listCheckins(uid, 1)`.
- **Assisted Check-in Capture (`checkin.tsx` `executeExtraction`):** Evaluates `evaluateEmergencyGate({ text: cleanText, language: gateLang })` **synchronously before** calling `extractCheckinFromText`, surfacing the `role="alert"` urgent-care banner immediately without network/AI latency.
- **Direct Manual Check-in & Review (`checkin.tsx` `handleConfirmSave`):** Evaluates `evaluateEmergencyGate({ text: normalized.notes, symptoms: normalized.symptoms, latestCheckin: normalized, language })` synchronously before persisting, surfacing the `role="alert"` urgent-care banner and keeping the user on the page (`if (!manualGate.triggered) await navigate(...)`) so urgent instructions remain visible (`WP13-R002`).

### 2.3 Truthful Dashboard Evidence Coverage & `OAD-005` Gating (`frontend/src/features/health/evidenceCoverage.ts`, `frontend/src/features/healthRisk/engine.ts`, `frontend/src/routes/app/dashboard.tsx`)
- Created `computeEvidenceCoverage({ checkins, verifiedResults, goals, nowMs, timeZone, todayCivil })` resolving `todayCivil` via `Intl.DateTimeFormat("en-CA", { timeZone })` (`WP13-R003`) and computing distinct calendar days logged in the last 30 days, verified labs count, active routines count, and `coverageLevel` (`insufficient` / `low` / `moderate` / `high`), explicitly distinguishing **"Insufficient Data"** (`< 3` distinct days) from **"Healthy"**.
- Hardened `calculateHealthScore` (`engine.ts`) so sparse records (`< 3` check-ins) never receive `100/100` even if `CLINICAL_REVIEW_APPROVED` were enabled, while `CLINICAL_REVIEW_APPROVED === false` keeps `detectPatterns`, `calculateHealthScore`, `buildAssessments`, `suggestSpecialty`, and `mapHealthDataToAnatomy` strictly disabled.
- Rendered the **Data & Evidence Coverage** summary card on `dashboard.tsx` and propagated `realGoals.isError` into `<ErrorState />` (`WP13-R003`).

---

## 3. Unverified / Pending External Gate Notes
- **Pending `OAD-005` Qualified Medical Review:** Clinical phrasing, emergency keyword sensitivity across regional dialects and code-switching, and risk thresholds remain unverified by a qualified clinician and stay gated (`CLINICAL_REVIEW_APPROVED = false`) until formal `OAD-005` sign-off.
