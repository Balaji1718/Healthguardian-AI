import assert from "node:assert/strict";
import { test } from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { executeEmulatorSuite, verifyOwnedEmulatorInstance } from "../run-emulator-tests.mjs";
import { assertEmulatorPortsFree } from "../ci-emulator-launch.mjs";

test("accepts exact synthetic project ID demo-healthguardian-test", () => {
  const res = assertIsolatedTestEnv("unit", {
    NODE_ENV: "test",
    FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
  });
  assert.equal(res.projectId, "demo-healthguardian-test");
});

test("fails closed on unrelated demo project ID (demo-unrelated)", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("unit", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: "demo-unrelated",
      }),
    /FAIL_CLOSED/,
  );
});

test("fails closed on conflicting project identifiers", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("unit", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
        GCLOUD_PROJECT: "demo-other",
      }),
    /FAIL_CLOSED/,
  );
});

test("fails closed on production project ID", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("unit", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: "healthguardian-prod",
      }),
    /FAIL_CLOSED/,
  );
});

test("fails closed on service account credentials", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("unit", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
        GOOGLE_APPLICATION_CREDENTIALS: "/tmp/prod-sa.json",
      }),
    /FAIL_CLOSED/,
  );
});

test("fails closed on live AI API key", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("unit", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
        OPENAI_API_KEY: "sk-live-secret",
      }),
    /FAIL_CLOSED/,
  );
});

test("fails closed on missing emulator configuration in emulator mode", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("emulator", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
      }),
    /FAIL_CLOSED/,
  );
});

test("fails closed on non-local emulator endpoint", () => {
  assert.throws(
    () =>
      assertIsolatedTestEnv("emulator", {
        NODE_ENV: "test",
        FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
        FIRESTORE_EMULATOR_HOST: "firestore.googleapis.com:443",
        FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
      }),
    /FAIL_CLOSED/,
  );
});

test("executeEmulatorSuite runs cleanup after test failure and seeding failure", async () => {
  const validEnv = {
    NODE_ENV: "test",
    FIREBASE_PROJECT_ID: SYNTHETIC_PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  };

  let clearCountOnTestFail = 0;
  const code = await executeEmulatorSuite({
    baseEnv: validEnv,
    verifyOwnedFn: async () => {},
    clearFn: async () => {
      clearCountOnTestFail += 1;
    },
    seedFn: async () => {},
    runTestsFn: () => ({ status: 1 }),
  });
  assert.equal(code, 1);
  assert.equal(clearCountOnTestFail, 2);

  let clearCountOnSeedFail = 0;
  await assert.rejects(
    () =>
      executeEmulatorSuite({
        baseEnv: validEnv,
        verifyOwnedFn: async () => {},
        clearFn: async () => {
          clearCountOnSeedFail += 1;
        },
        seedFn: async () => {
          throw new Error("seed boom");
        },
        runTestsFn: () => ({ status: 0 }),
      }),
    /seed boom/,
  );
  assert.equal(clearCountOnSeedFail, 2);
});

test("WP03-R004: verifyOwnedEmulatorInstance rejects fake/missing/mismatched hubs and accepts owned hub", async () => {
  const base = {
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  };
  const cfg = { emulators: { auth: { port: 9099 }, firestore: { port: 8080 } } };

  // Missing hub (occupied/unrelated emulator process)
  await assert.rejects(
    () => verifyOwnedEmulatorInstance(base, async () => ({ ok: true }), cfg),
    /FAIL_CLOSED/,
  );

  // Non-loopback / fake hub
  await assert.rejects(
    () =>
      verifyOwnedEmulatorInstance(
        { ...base, FIREBASE_EMULATOR_HUB: "evil.example.com:4400" },
        async () => ({ ok: true }),
        cfg,
      ),
    /FAIL_CLOSED/,
  );

  // Hub port mismatch
  await assert.rejects(
    () =>
      verifyOwnedEmulatorInstance(
        { ...base, FIREBASE_EMULATOR_HUB: "127.0.0.1:4400" },
        async (url) =>
          url.endsWith("/emulators")
            ? { ok: true, json: async () => ({ auth: { port: 9199 }, firestore: { port: 8080 } }) }
            : { ok: true },
        cfg,
      ),
    /FAIL_CLOSED/,
  );

  // Valid isolated hub ownership without launch nonce must still be rejected (WP03-FINAL-003)
  await assert.rejects(
    () =>
      verifyOwnedEmulatorInstance(
        { ...base, FIREBASE_EMULATOR_HUB: "127.0.0.1:4400" },
        async (url) =>
          url.endsWith("/emulators")
            ? { ok: true, json: async () => ({ auth: { port: 9099 }, firestore: { port: 8080 } }) }
            : { ok: true },
        cfg,
      ),
    /FAIL_CLOSED/,
  );

  // Occupied port before launch must be rejected (WP03-FINAL-003)
  await assert.rejects(
    () => assertEmulatorPortsFree(cfg, async (_h, port) => port === 8080),
    /FAIL_CLOSED/,
  );
  await assertEmulatorPortsFree(cfg, async () => false);

  // Valid isolated hub ownership with launch nonce accepted
  await verifyOwnedEmulatorInstance(
    {
      ...base,
      FIREBASE_EMULATOR_HUB: "127.0.0.1:4400",
      HG_EMULATOR_RUN_NONCE: "11111111-2222-4333-8444-555555555555",
    },
    async (url) =>
      url.endsWith("/emulators")
        ? { ok: true, json: async () => ({ auth: { port: 9099 }, firestore: { port: 8080 } }) }
        : { ok: true },
    cfg,
  );
});
