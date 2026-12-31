import { pathToFileURL } from "node:url";

export const SYNTHETIC_PROJECT_ID = "demo-healthguardian-test";

const FORBIDDEN_SECRET_KEYS = [
  "GOOGLE_APPLICATION_CREDENTIALS",
  "FIREBASE_SERVICE_ACCOUNT_JSON",
  "FIREBASE_PRIVATE_KEY",
];

const AI_AND_EMAIL_SECRET_KEYS = [
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "CEREBRAS_API_KEY",
  "NVIDIA_API_KEY",
  "MISTRAL_API_KEY",
  "SAMBANOVA_API_KEY",
  "COHERE_API_KEY",
  "RESEND_API_KEY",
];

function isLoopbackHost(value) {
  return /^(127\.0\.0\.1|localhost):\d{2,5}$/.test(String(value || "").trim());
}

/**
 * Fails closed if the environment contains production project IDs,
 * service-account credentials, live API keys, or non-emulator endpoints.
 */
export function assertIsolatedTestEnv(mode = "unit", env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("FAIL_CLOSED: NODE_ENV=production is forbidden in test runs.");
  }

  const projectKeys = [
    "FIREBASE_PROJECT_ID",
    "GCLOUD_PROJECT",
    "GOOGLE_CLOUD_PROJECT",
    "VITE_FIREBASE_PROJECT_ID",
  ];
  const seenProjects = new Set();
  for (const key of projectKeys) {
    const val = env[key];
    if (val !== undefined && String(val).trim() !== "") {
      const normalized = String(val).trim();
      if (normalized !== SYNTHETIC_PROJECT_ID) {
        throw new Error(
          `FAIL_CLOSED: ${key}="${normalized}" must exactly match "${SYNTHETIC_PROJECT_ID}".`,
        );
      }
      seenProjects.add(normalized);
    }
  }
  if (seenProjects.size > 1) {
    throw new Error("FAIL_CLOSED: Conflicting Firebase project identifiers detected.");
  }

  for (const key of FORBIDDEN_SECRET_KEYS) {
    if (env[key] && String(env[key]).trim() !== "") {
      throw new Error(`FAIL_CLOSED: ${key} must not be set in isolated test runs.`);
    }
  }

  for (const key of AI_AND_EMAIL_SECRET_KEYS) {
    const val = env[key];
    if (val && !String(val).startsWith("mock-")) {
      throw new Error(
        `FAIL_CLOSED: Live credential ${key} detected; CI tests must not use live AI/email keys.`,
      );
    }
  }

  if (mode === "emulator") {
    if (!isLoopbackHost(env.FIRESTORE_EMULATOR_HOST)) {
      throw new Error(
        `FAIL_CLOSED: FIRESTORE_EMULATOR_HOST="${env.FIRESTORE_EMULATOR_HOST || ""}" must point to localhost/127.0.0.1.`,
      );
    }
    if (!isLoopbackHost(env.FIREBASE_AUTH_EMULATOR_HOST)) {
      throw new Error(
        `FAIL_CLOSED: FIREBASE_AUTH_EMULATOR_HOST="${env.FIREBASE_AUTH_EMULATOR_HOST || ""}" must point to localhost/127.0.0.1.`,
      );
    }
  }

  return {
    mode,
    projectId: env.FIREBASE_PROJECT_ID || env.GCLOUD_PROJECT || SYNTHETIC_PROJECT_ID,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const modeArg = process.argv.find((a) => a.startsWith("--mode="));
  const mode = modeArg ? modeArg.split("=")[1] : "unit";
  const info = assertIsolatedTestEnv(mode);
  console.log(`Isolated test env verified (${info.mode}, project=${info.projectId}).`);
}
