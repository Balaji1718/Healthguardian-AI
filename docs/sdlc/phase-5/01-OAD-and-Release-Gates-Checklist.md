# Phase 5 — External Release Gates (`OAD-001`–`OAD-006`) & Operator Sign-Off Runbook

Run `npm run check:release-gates` (`node scripts/check-release-gates.mjs --report-only`) to inspect current gate status, or `node scripts/check-release-gates.mjs --strict-prod` as a pre-deploy blocker (exits `1` while any external gate remains unsigned).

## 1. `OAD-001` — Scheduled Backup Retention Cron (Render)
1. Provision `BACKUP_RETENTION_SECRET` (or reuse `FCM_INTERNAL_SECRET`) as a high-entropy secret in the Render backend service.
2. Configure a daily Render Cron Job calling `POST https://<backend-host>/api/backup/process-retention` with header `x-internal-cron-secret: <BACKUP_RETENTION_SECRET>`.
3. Verify `{ ok: true, scannedCount, prunedCount, hasMore }` in server logs (`backup_retention_processed`) without exposing PHI.

## 2. `OAD-002` — Cloud Backup Destination Adapter
1. Implement an OAuth-backed `BackupDestinationAdapter` replacing `ExternalCloudStubAdapter` in `frontend/src/features/backup/destinationAdapter.ts`.
2. Complete user consent, token revocation, and encrypted `AES-256-GCM` round-trip verification against the target cloud storage provider.

## 3. `OAD-003` — Support Email Forwarding
1. Set `SUPPORT_EMAIL_FORWARDING_ENABLED="true"` and configure either `SUPPORT_EMAIL_WEBHOOK_URL` or `RESEND_API_KEY` + `SUPPORT_EMAIL_TO` in backend environment variables.
2. Update `SUPPORT_EMAIL_FORWARDING_ENABLED` in `backend/wp04-routes.js` only after verifying non-PHI metadata delivery (`ticketId`, `category`, `priority`, `createdAt`) and bounce handling.

## 4. `OAD-004` — 13-Point AI Provider Qualification
1. Collect signed vendor attestations for all 13 criteria (`Q01`–`Q13` in `backend/provider-qualification.js`), including executed DPA, zero-training commitment, `attestedBy`, and `attestedAt`.
2. Validate the candidate adapter through `runSyntheticQualificationSuite(adapter)` and register the signed record before enabling any provider in `DEFAULT_QUALIFIED_PROVIDER_RECORDS`.

## 5. `OAD-005` — Clinical Safety Review & Sign-Off
1. Complete qualified clinician review across all 6 criteria (`C01`–`C06` in `frontend/src/core/clinicalReviewGate.ts`) with `clinicianName`, `clinicianCredential`, `reviewedAt`, and `nonDiagnosticVerified: true`.
2. Only after signed clinical approval may `CLINICAL_REVIEW_APPROVED` in `frontend/src/core/constants/health.ts` be promoted to `true`.

## 6. `OAD-006` — WCAG 2.1 AA & Legal/Privacy Sign-Off
1. Execute manual screen-reader (NVDA/VoiceOver/TalkBack) and keyboard-only E2E audits across all routes, including the 2D accessible anatomy overview.
2. Obtain formal Legal & Privacy sign-off on privacy notices, consent flows, and retention disclosures.

## 7. `WP-03` Rules & `WP-04` `OTP_HMAC_SECRET`
1. Deploy `firestore.rules` and `firestore.indexes.json` via `firebase deploy --only firestore` to the target Firebase project and verify Rules unit/emulator parity.
2. Set a persistent >= 32-byte `OTP_HMAC_SECRET` in backend environment variables before enabling password-reset OTP in production.
