# WP-20B Implementation Report — Repo-Wide ESLint/Prettier Hygiene & Vite Bundle Splitting

- **Work Package:** `WP-20B` (`INC-5` Step 5 / Final Step)
- **Status:** **Implemented & Verified (Pending Review)**
- **Branch:** `review/tracking-reliability` (baseline `0dc3e7bbc9290fffc5dcf50b9aec470c4cf63c9b`)

## 1. Summary of Changes

1. **Repo-Wide ESLint (`--max-warnings=0`) & Prettier Cleanup:**
   - Resolved all `39` baseline ESLint problems (`29` Prettier errors across 12 files + `10` warnings) at root cause without disabling `@typescript-eslint` or `react-hooks` rules:
     - Extracted `buttonVariants` into `frontend/src/components/ui/button-variants.ts` and `toggleVariants` into `frontend/src/components/ui/toggle-variants.ts`, updating `button.tsx`, `alert-dialog.tsx`, `calendar.tsx`, `pagination.tsx`, `toggle.tsx`, and `toggle-group.tsx`.
     - Removed unused non-component exports (`badgeVariants` in `badge.tsx`, `useFormField` in `form.tsx`, `navigationMenuTriggerStyle` in `navigation-menu.tsx`, `useSidebar` in `sidebar.tsx`) to eliminate all 6 `react-refresh/only-export-components` warnings.
     - Fixed `react-hooks/exhaustive-deps` in `frontend/src/features/checkin/useSpeechRecognition.ts` (replaced `isListeningRef` alias with `shouldKeepListeningRef` directly) and `frontend/src/features/checkin/VoiceRecorderWaveform.tsx` (wrapped `handleStopRecording` in `useCallback([stopListening])` above the timer `useEffect` and added it to dependencies).
     - Formatted all files under `frontend/src/**/*.{ts,tsx,css}` with Prettier (`0` unformatted files).

2. **Vite Production Bundle Splitting & Lazy Isolation:**
   - Configured deterministic `build.rollupOptions.output.manualChunks` in `frontend/vite.config.ts` separating `vendor-firebase`, `vendor-3d`, `vendor-charts`, `vendor-ocr`, `vendor-ui`, and `vendor-react`, without inflating `chunkSizeWarningLimit`.
   - Lazy-loaded `AnatomicalScene` in `frontend/src/routes/app/dashboard.tsx` using `React.lazy` + `<Suspense>` so the 3D scene (`28.19 kB` / `8.37 kB` gzip) and `vendor-3d` (`638.64 kB` / `160.35 kB` gzip) load on demand instead of bloating the initial `dashboard` chunk (which dropped from `703.48 kB` to `37.00 kB`, a `94.7%` reduction).

3. **CI Hygiene Guard:**
   - Added `frontend/tests/wp20b-build-hygiene.test.mjs` (wired into `scripts/run-unit-tests.mjs`) verifying `manualChunks`, absence of `chunkSizeWarningLimit`, `AnatomicalScene` lazy-loading, and ESLint config integrity.

## 2. Unverified Areas

- **Phase 5 Performance Profiling:** Real-network Lighthouse / Core Web Vitals profiling and mobile WebGL/network throttling benchmarks remain scheduled for Phase 5 verification.
- **Deferred `INC-6` (`WP-21` / `WP-22`):** Not started.
