import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "./test-env-guard.mjs";
import { clearSyntheticFixtures, seedSyntheticFixtures } from "./synthetic-fixtures.mjs";

export function buildIsolatedEmulatorEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    NODE_ENV: "test",
    DOTENV_CONFIG_PATH: process.platform === "win32" ? "NUL" : "/dev/null",
    FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
    GCLOUD_PROJECT: SYNTHETIC_PROJECT_ID,
    GOOGLE_CLOUD_PROJECT: SYNTHETIC_PROJECT_ID,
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
}

function isLoopbackHub(value) {
  return /^(127\.0\.0\.1|localhost):\d{2,5}$/.test(String(value || "").trim());
}

export async function verifyOwnedEmulatorInstance(
  env = process.env,
  fetchFn = globalThis.fetch,
  firebaseConfig = null,
) {
  const nonce = String(env.HG_EMULATOR_RUN_NONCE || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nonce)) {
    throw new Error(
      "FAIL_CLOSED: Missing or invalid HG_EMULATOR_RUN_NONCE; emulator run must be launched by ci-emulator-launch.mjs.",
    );
  }

  if (!isLoopbackHub(env.FIREBASE_EMULATOR_HUB)) {
    throw new Error(
      `FAIL_CLOSED: FIREBASE_EMULATOR_HUB="${env.FIREBASE_EMULATOR_HUB || ""}" must be a loopback host:port owned by firebase emulators:exec.`,
    );
  }

  const cfg =
    firebaseConfig ||
    JSON.parse(readFileSync(new URL("../firebase.json", import.meta.url), "utf8"));
  const expectedAuthPort = Number(cfg?.emulators?.auth?.port);
  const expectedFirestorePort = Number(cfg?.emulators?.firestore?.port);
  if (!expectedAuthPort || !expectedFirestorePort) {
    throw new Error("FAIL_CLOSED: firebase.json emulator ports are missing.");
  }

  const hubRes = await fetchFn(`http://${env.FIREBASE_EMULATOR_HUB}/emulators`);
  if (!hubRes.ok) {
    throw new Error(`FAIL_CLOSED: Emulator Hub /emulators rejected (${hubRes.status}).`);
  }
  const hubInfo = await hubRes.json();
  if (
    Number(hubInfo?.auth?.port) !== expectedAuthPort ||
    Number(hubInfo?.firestore?.port) !== expectedFirestorePort
  ) {
    throw new Error(
      `FAIL_CLOSED: Emulator Hub ports (auth=${hubInfo?.auth?.port}, firestore=${hubInfo?.firestore?.port}) do not match isolated firebase.json (${expectedAuthPort}, ${expectedFirestorePort}).`,
    );
  }

  const authHost = env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreHost = env.FIRESTORE_EMULATOR_HOST;
  if (
    !authHost?.endsWith(`:${expectedAuthPort}`) ||
    !firestoreHost?.endsWith(`:${expectedFirestorePort}`)
  ) {
    throw new Error("FAIL_CLOSED: Emulator host env ports do not match Emulator Hub.");
  }

  const [authRes, fsRes] = await Promise.all([
    fetchFn(`http://${authHost}/`),
    fetchFn(`http://${firestoreHost}/`),
  ]);
  if (!authRes.ok && authRes.status !== 404) {
    throw new Error(`FAIL_CLOSED: Auth emulator endpoint unhealthy (${authRes.status}).`);
  }
  if (!fsRes.ok && fsRes.status !== 404) {
    throw new Error(`FAIL_CLOSED: Firestore emulator endpoint unhealthy (${fsRes.status}).`);
  }
}

export async function executeEmulatorSuite({
  baseEnv = process.env,
  verifyOwnedFn = verifyOwnedEmulatorInstance,
  clearFn = clearSyntheticFixtures,
  seedFn = seedSyntheticFixtures,
  runTestsFn = (env) =>
    spawnSync(
      "node",
      [
        "--test",
        "scripts/tests/emulator-smoke.test.mjs",
        "scripts/tests/firestore-rules.test.mjs",
        "scripts/tests/wp02-emulator.test.mjs",
        "scripts/tests/wp04-emulator.test.mjs",
        "scripts/tests/wp04-wp06-emulator.test.mjs",
        "scripts/tests/wp07-emulator.test.mjs",
        "scripts/tests/wp08-emulator.test.mjs",
        "scripts/tests/wp09-emulator.test.mjs",
        "scripts/tests/wp10-emulator.test.mjs",
        "scripts/tests/wp11-emulator.test.mjs",
        "scripts/tests/wp12-emulator.test.mjs",
        "scripts/tests/wp14-emulator.test.mjs",
        "scripts/tests/wp15-emulator.test.mjs",
        "scripts/tests/wp17-emulator.test.mjs",
        "scripts/tests/wp18-emulator.test.mjs",
        "scripts/tests/wp19-emulator.test.mjs",
      ],
      { stdio: "inherit", env },
    ),
} = {}) {
  assertIsolatedTestEnv("emulator", baseEnv);
  const emulatorEnv = buildIsolatedEmulatorEnv(baseEnv);
  assertIsolatedTestEnv("emulator", emulatorEnv);
  await verifyOwnedFn(emulatorEnv);

  let exitCode = 0;
  try {
    await clearFn(emulatorEnv);
    await seedFn(emulatorEnv);
    const res = runTestsFn(emulatorEnv);
    if (res.status !== 0) {
      exitCode = res.status ?? 1;
    }
  } catch (err) {
    exitCode = 1;
    throw err;
  } finally {
    await clearFn(emulatorEnv);
  }
  return exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await executeEmulatorSuite();
  if (code !== 0) {
    process.exit(code);
  }
}
