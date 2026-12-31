import { spawnSync } from "node:child_process";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "./test-env-guard.mjs";

function run(cmd, args, extraEnv = {}) {
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...extraEnv },
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const cleanEnv = {
  NODE_ENV: "test",
  DOTENV_CONFIG_PATH: process.platform === "win32" ? "NUL" : "/dev/null",
  FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
  GOOGLE_APPLICATION_CREDENTIALS: "",
  FIREBASE_SERVICE_ACCOUNT_JSON: "",
  OPENAI_API_KEY: "",
  GEMINI_API_KEY: "",
  OPENROUTER_API_KEY: "",
  GROQ_API_KEY: "",
  CEREBRAS_API_KEY: "",
  NVIDIA_API_KEY: "",
  MISTRAL_API_KEY: "",
  SAMBANOVA_API_KEY: "",
  COHERE_API_KEY: "",
  RESEND_API_KEY: "",
};

assertIsolatedTestEnv("unit", process.env);
assertIsolatedTestEnv("unit", cleanEnv);
run("node", ["--test", "scripts/tests/ci-unit-smoke.test.mjs"], cleanEnv);
run("node", ["--test", "backend/test-wp04-security.js"], cleanEnv);
run("node", ["--test", "frontend/tests/wp06-bootstrap-safety.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/sample-sandbox.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/tracking.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp02-account-lifecycle.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp05-device-isolation.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp07-sync-queue.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp08-checkin-integrity.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp09-history-pagination.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp10-custom-trackers.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp11-routines.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp12-reports.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp13-safety-dashboard.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp14-backup-restore.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp15-backup-lifecycle.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp16-i18n-a11y.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp17-notifications.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp18-assistant.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp19-provider-qualification.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp20b-build-hygiene.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp21-p3-enhancements.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/wp22-clinical-anatomy.test.mjs"], cleanEnv);
run("node", ["--test", "frontend/tests/phase4-hardening-ab.test.mjs"], cleanEnv);
run("npm", ["run", "test:ai-router"], cleanEnv);
run("npm", ["run", "test:i18n"], cleanEnv);
