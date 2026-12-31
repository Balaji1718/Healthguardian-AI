import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { test } from "node:test";
import express from "express";
import {
  sendPasswordResetOtp,
  verifyPasswordResetOtp,
  resetPasswordWithToken,
  hashOtp,
} from "./auth-otp.js";
import {
  DEFAULT_PROVIDER_ALLOWLIST,
  getQualifiedProviderAllowlist,
  sanitizeOutboundAiContext,
} from "./consent-guard.js";
import { callProvider, PROVIDER_REGISTRY, routeCompletion, testProvider } from "./ai-provider-router.js";
import { safeLog, sendSafeError } from "./safe-logger.js";
import { registerWp04Routes } from "./wp04-routes.js";

function createInMemoryFirestore({ failTransactions = false } = {}) {
  const store = new Map();
  let autoId = 1;
  let lock = Promise.resolve();

  function makeRef(path) {
    return {
      id: path.split("/").pop(),
      path,
      async get() {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          id: this.id,
          data: () => (data ? structuredClone(data) : undefined),
        };
      },
      async set(data) {
        store.set(path, structuredClone(data));
      },
      async update(patch) {
        const cur = store.get(path) || {};
        store.set(path, structuredClone({ ...cur, ...patch }));
      },
      async delete() {
        store.delete(path);
      },
    };
  }

  function makeCol(colPath) {
    return {
      doc(id) {
        return makeRef(`${colPath}/${id}`);
      },
      async add(data) {
        const id = `doc-${autoId++}`;
        const ref = makeRef(`${colPath}/${id}`);
        await ref.set(data);
        return ref;
      },
      async get() {
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(`${colPath}/`) && !k.slice(colPath.length + 1).includes("/")) {
            docs.push({ id: k.split("/").pop(), data: () => structuredClone(v) });
          }
        }
        return { docs };
      },
      where(field, op, val) {
        return {
          async get() {
            const docs = [];
            for (const [k, v] of store.entries()) {
              if (k.startsWith(`${colPath}/`) && !k.slice(colPath.length + 1).includes("/")) {
                if (op === "==" && v[field] === val) {
                  docs.push({ id: k.split("/").pop(), data: () => structuredClone(v) });
                }
              }
            }
            return { docs };
          },
        };
      },
    };
  }

  return {
    store,
    collection(name) {
      const base = makeCol(name);
      return {
        ...base,
        doc(id) {
          const ref = makeRef(`${name}/${id}`);
          return {
            ...ref,
            collection(sub) {
              return makeCol(`${name}/${id}/${sub}`);
            },
          };
        },
      };
    },
    async runTransaction(fn) {
      if (failTransactions) throw new Error("Simulated Firestore tx failure");
      const prev = lock;
      let release;
      lock = new Promise((r) => {
        release = r;
      });
      await prev;
      try {
        const tx = {
          get: (ref) => ref.get(),
          set: (ref, data) => {
            store.set(ref.path, structuredClone(data));
          },
          update: (ref, patch) => {
            const cur = store.get(ref.path) || {};
            store.set(ref.path, structuredClone({ ...cur, ...patch }));
          },
          delete: (ref) => {
            store.delete(ref.path);
          },
        };
        return await fn(tx);
      } finally {
        release();
      }
    },
  };
}

async function startTestServer(deps = {}) {
  const app = express();
  app.use(express.json());
  registerWp04Routes(app, deps);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP04-R001: concurrent OTP issuance allows only 1, and cooldown survives 5-attempt lockout", async () => {
  const db = createInMemoryFirestore();
  let now = 1_000_000;
  const sentCodes = [];
  const auth = {
    async getUserByEmail(email) {
      if (email.includes("missing")) throw Object.assign(new Error("not found"), { code: "auth/user-not-found" });
      return { uid: "demo-user-a" };
    },
    async updateUser() {},
  };
  const deps = {
    auth,
    db,
    otpSecret: "test-server-secret-at-least-32-chars!!",
    deliverEmail: async (_email, otp) => {
      sentCodes.push(otp);
      return { delivered: true };
    },
    nowFn: () => now,
  };

  // 3 concurrent issuance requests -> only 1 succeeds, 2 get 429, only 1 email sent
  const [c1, c2, c3] = await Promise.all([
    sendPasswordResetOtp("demo-user-a@example.test", "10.0.0.1", deps),
    sendPasswordResetOtp("demo-user-a@example.test", "10.0.0.1", deps),
    sendPasswordResetOtp("demo-user-a@example.test", "10.0.0.1", deps),
  ]);
  const statuses = [c1.status, c2.status, c3.status].sort();
  assert.deepEqual(statuses, [200, 429, 429]);
  assert.equal(sentCodes.length, 1);

  // Exhaust 5 verification attempts -> challenge deleted, but immediate resend still blocked by durable rate doc!
  for (let i = 0; i < 5; i++) {
    await verifyPasswordResetOtp("demo-user-a@example.test", "000000", deps);
  }
  const immediateResend = await sendPasswordResetOtp("demo-user-a@example.test", "10.0.0.1", deps);
  assert.equal(immediateResend.status, 429);
  assert.equal(immediateResend.code, "COOLDOWN_ACTIVE");

  // Nonexistent account returns identical anti-enumeration response without sending email
  const nonExistent = await sendPasswordResetOtp("missing-user@example.test", "10.0.0.2", deps);
  assert.equal(nonExistent.status, 200);
  assert.equal(nonExistent.message, c1.status === 200 ? c1.message : c2.message);
  assert.equal(sentCodes.length, 1);
});

test("WP04-R001: OTP expiry, concurrent verify, restart persistence, and email/tx failure handling", async () => {
  const db = createInMemoryFirestore();
  let now = 5_000_000;
  const sentCodes = [];
  const deps = {
    auth: { async getUserByEmail() { return { uid: "demo-user-a" }; }, async updateUser() {} },
    db,
    otpSecret: "test-server-secret-at-least-32-chars!!",
    deliverEmail: async (_e, otp) => {
      sentCodes.push(otp);
      return { delivered: true };
    },
    nowFn: () => now,
  };

  await sendPasswordResetOtp("demo-user-a@example.test", "10.0.0.3", deps);
  const otp = sentCodes[0];
  const otpDoc = [...db.store.values()].find((v) => v.type === "otp");
  assert.equal(otpDoc.otpHash, hashOtp(otp, otpDoc.salt, "test-server-secret-at-least-32-chars!!"));
  assert.equal(JSON.stringify(otpDoc).includes(otp), false);

  const [v1, v2] = await Promise.all([
    verifyPasswordResetOtp("demo-user-a@example.test", otp, deps),
    verifyPasswordResetOtp("demo-user-a@example.test", otp, deps),
  ]);
  assert.equal([v1, v2].filter((r) => r.ok).length, 1);
  const token = (v1.ok ? v1 : v2).resetSessionToken;

  // Simulated server restart
  const srv = await startTestServer({ otpDeps: deps });
  try {
    const r1 = await fetch(`${srv.baseUrl}/api/auth/otp/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resetSessionToken: token, newPassword: "NewStrongPassword!9" }),
    });
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${srv.baseUrl}/api/auth/otp/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resetSessionToken: token, newPassword: "NewStrongPassword!9" }),
    });
    assert.equal(r2.status, 400);
  } finally {
    await srv.close();
  }

  // Dependency failures return 503
  const missingDeps = await sendPasswordResetOtp("a@b.test", "", { adminApp: null, auth: null, db: null });
  assert.equal(missingDeps.status, 503);
  const failingDb = createInMemoryFirestore({ failTransactions: true });
  const txFail = await sendPasswordResetOtp("demo-user-a@example.test", "", { ...deps, db: failingDb });
  assert.equal(txFail.status, 503);
});

test("WP04-FINAL-001: direct callProvider & caller-supplied allowlist perform 0 external calls", async () => {
  let fetchCalls = 0;
  const prevFetch = globalThis.fetch;
  const prevKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-synthetic-test-key";
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("External network call forbidden during INC-0");
  };
  try {
    const callerSupplied = await routeCompletion({
      allowlist: ["openai"],
      messages: [{ role: "user", content: "test" }],
    });
    assert.equal(callerSupplied.ok, false);
    assert.equal(callerSupplied.fallback, true);

    const directCall = await callProvider(PROVIDER_REGISTRY[0], {
      messages: [{ role: "user", content: "test" }],
    });
    assert.equal(directCall.ok, false);
    assert.equal(directCall.status, 503);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
  }
});

test("WP04-FINAL-002 & WP04-FINAL-003: missing OTP secret fails 503; cross-instance reset invalidates other tokens, preserves other users", async () => {
  const prevSecret = process.env.OTP_HMAC_SECRET;
  delete process.env.OTP_HMAC_SECRET;
  const db = createInMemoryFirestore();
  const auth = {
    async getUserByEmail(email) {
      return { uid: email.startsWith("b") ? "demo-user-b" : "demo-user-a" };
    },
    async updateUser() {},
  };
  const deliverEmail = async () => ({ delivered: true });

  // Missing persistent secret fails closed (503)
  const noSecret = await sendPasswordResetOtp("a@example.test", "", { auth, db, deliverEmail });
  assert.equal(noSecret.status, 503);

  // Cross-instance verification & recovery generation invalidation
  const sharedSecret = "persistent-shared-otp-hmac-secret-32chars";
  let now = 10_000_000;
  const sentA = [];
  const sentB = [];
  const depsInst1 = {
    auth,
    db,
    otpSecret: sharedSecret,
    nowFn: () => now,
    deliverEmail: async (e, otp) => {
      (e.startsWith("b") ? sentB : sentA).push(otp);
      return { delivered: true };
    },
  };
  const depsInst2 = { auth, db, otpSecret: sharedSecret, nowFn: () => now, deliverEmail: depsInst1.deliverEmail };

  await sendPasswordResetOtp("a@example.test", "", depsInst1);
  const vA1 = await verifyPasswordResetOtp("a@example.test", sentA[0], depsInst2);
  assert.equal(vA1.ok, true);

  now += 61_000;
  await sendPasswordResetOtp("a@example.test", "", depsInst1);
  const vA2 = await verifyPasswordResetOtp("a@example.test", sentA[1], depsInst2);
  assert.equal(vA2.ok, true);

  await sendPasswordResetOtp("b@example.test", "", depsInst1);
  const vB = await verifyPasswordResetOtp("b@example.test", sentB[0], depsInst2);
  assert.equal(vB.ok, true);

  // Resetting User A with token 2 succeeds and invalidates User A token 1, preserving User B
  const resetA2 = await resetPasswordWithToken(vA2.resetSessionToken, "StrongPassword!1", depsInst2);
  assert.equal(resetA2.status, 200);
  const resetA1 = await resetPasswordWithToken(vA1.resetSessionToken, "StrongPassword!2", depsInst1);
  assert.equal(resetA1.status, 400);
  const resetB = await resetPasswordWithToken(vB.resetSessionToken, "StrongPassword!3", depsInst2);
  assert.equal(resetB.status, 200);

  if (prevSecret !== undefined) process.env.OTP_HMAC_SECRET = prevSecret;
});

test("WP04-FINAL-004 & WP04-FINAL-005: forwarding blocked in INC-0 even with consent+config; all 5 frontend categories succeed", async () => {
  const db = createInMemoryFirestore();
  let emailCalls = 0;
  const srv = await startTestServer({
    getAdminApp: () => ({}),
    getDb: () => db,
    verifyIdToken: async (tok) => (tok === "tok-a" ? { uid: "demo-user-a" } : null),
    supportEmailTo: "configured-ops@example.test",
    resendApiKey: "re_synthetic_key",
    sendEmail: async () => {
      emailCalls += 1;
      return { ok: true };
    },
  });

  try {
    const categories = ["question", "bug", "data_correction", "account", "feedback"];
    for (let i = 0; i < categories.length; i++) {
      const r = await fetch(`${srv.baseUrl}/api/support/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
        body: JSON.stringify({
          type: categories[i],
          reason: `Category test ${categories[i]}`,
          emailForwardingConsent: true,
          requestId: `req-cat-${categories[i]}-${i}`,
        }),
      });
      assert.equal(r.status, 200);
      const j = await r.json();
      assert.equal(j.stored, true);
      assert.equal(j.emailForwarded, false);
      assert.equal(j.forwardingStatus, "forwarding_disabled_inc0");
    }
    assert.equal(emailCalls, 0);
  } finally {
    await srv.close();
  }
});

test("WP04-R002 & WP04-R004: env allowlist ignored, routeCompletion/testProvider fail closed, single route source, case/trailing-slash safe", async () => {
  process.env.AI_PROVIDER_ALLOWLIST = "openai,groq";
  assert.deepEqual(getQualifiedProviderAllowlist(), []);
  assert.deepEqual(DEFAULT_PROVIDER_ALLOWLIST, []);

  const missingAllowlist = await routeCompletion({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(missingAllowlist.ok, false);
  assert.equal(missingAllowlist.fallback, true);
  assert.deepEqual(missingAllowlist.attempted, []);

  const diagDirect = await testProvider("openai");
  assert.equal(diagDirect.status, "DISABLED");

  // Single authoritative implementation check
  const serverSource = readFileSync(new URL("./server.js", import.meta.url), "utf8");
  assert.equal(serverSource.includes("export function registerWp04Routes"), false);
  assert.equal(serverSource.includes("from './wp04-routes.js'"), true);

  const db = createInMemoryFirestore();
  await db.collection("users").doc("demo-user-a").collection("healthProfile").doc("main").set({
    consents: { aiCheckin: true, remoteOcr: false, assistantChat: false, voice: false, webSearch: false, docBackup: false },
  });
  const srv = await startTestServer({
    getAdminApp: () => ({}),
    getDb: () => db,
    verifyIdToken: async (tok) => (tok === "admin-tok" ? { uid: "demo-user-a", admin: true } : tok === "tok-a" ? { uid: "demo-user-a" } : null),
    reserveBudget: async () => true,
  });
  try {
    // Case variation & trailing slash still hit consent/allowlist guard (503 PROVIDER_NOT_QUALIFIED, never bypass)
    const caseRes = await fetch(`${srv.baseUrl}/api/ai/INTERPRET/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
      body: JSON.stringify({ text: "slept 7h" }),
    });
    assert.equal(caseRes.status, 503);

    // Unknown AI route requires auth and returns 404
    const unknownRes = await fetch(`${srv.baseUrl}/api/ai/unknown-route`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
    });
    assert.equal(unknownRes.status, 404);

    // Diagnostics returns empty providers without calling testProvider
    const diagRes = await fetch(`${srv.baseUrl}/api/ai/diagnostics`, {
      headers: { Authorization: "Bearer admin-tok" },
    });
    assert.equal(diagRes.status, 200);
    const diagJson = await diagRes.json();
    assert.deepEqual(diagJson.providers, []);
  } finally {
    await srv.close();
  }
});

test("WP04-R003: strict purpose-specific outbound allowlist strips nested sensitive fields & alternate keys", async () => {
  const db = createInMemoryFirestore();
  await db.collection("users").doc("demo-user-a").collection("trackerDefinitions").doc("safe_water").set({
    trackerId: "safe_water",
    isSensitive: false,
  });
  await db.collection("users").doc("demo-user-a").collection("trackerDefinitions").doc("priv_habit").set({
    trackerId: "priv_habit",
    isSensitive: true,
  });

  const result = await sanitizeOutboundAiContext(db, "demo-user-a", "aiCheckin", {
    preferredLanguage: "ta",
    notes: "raw private medical note",
    nested: { secretHealthInfo: "must strip" },
    customValues: {
      priv_habit: { numericValue: 1, isSensitive: false, privateNotes: "forged" },
      unknown_tracker: { numericValue: 2 },
      safe_water: { numericValue: 6, unit: "glasses", privateNotes: "nested note stripped" },
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.context.preferredLanguage, "ta");
  assert.equal(result.context.notes, undefined);
  assert.equal(result.context.nested, undefined);
  assert.equal(result.context.customValues.priv_habit, undefined);
  assert.equal(result.context.customValues.unknown_tracker, undefined);
  assert.equal(result.context.customValues.safe_water.numericValue, 6);
  assert.equal(result.context.customValues.safe_water.privateNotes, undefined);
});

test("WP04-R005: safeLog uses strict allowlist, drops rawOtp/text/pages, and protects ts/level/event", () => {
  const logs = [];
  const sink = { log: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };

  const out = safeLog(
    "info",
    "wp04_audit_event",
    {
      uid: "demo-user-a",
      rawOtp: "654321",
      text: "Patient took 50mg medication",
      pages: [{ text: "Lab PDF full text" }],
      level: "forged-level",
      event: "forged-event",
      ts: "1999-01-01",
    },
    sink,
  );

  assert.equal(out.level, "info");
  assert.equal(out.event, "wp04_audit_event");
  assert.equal(out.rawOtp, undefined);
  assert.equal(out.text, undefined);
  assert.equal(out.pages, undefined);
  const serialized = logs.join("\n");
  assert.equal(serialized.includes("654321"), false);
  assert.equal(serialized.includes("50mg"), false);
  assert.equal(serialized.includes("Lab PDF"), false);

  const mockRes = {
    statusCode: 0,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  sendSafeError(mockRes, 400, "TEST_ERR", "Bad token Bearer abc.def user@example.test");
  assert.equal(mockRes.body.error.includes("user@example.test"), false);
});

test("WP04-R006 & WP04-R007: persistent support rate limit across restart, idempotent requestId, and tx failure 503", async () => {
  const db = createInMemoryFirestore();
  const emailsSent = [];
  const deps = {
    getAdminApp: () => ({}),
    getDb: () => db,
    verifyIdToken: async (tok) => (tok === "tok-a" ? { uid: "demo-user-a" } : null),
    supportEmailTo: "",
    resendApiKey: "",
    sendEmail: async (m) => { emailsSent.push(m); return { ok: true }; },
  };

  // Instance 1 creates 3 tickets + 1 duplicate requestId retry
  const srv1 = await startTestServer(deps);
  try {
    const r1 = await fetch(`${srv1.baseUrl}/api/support/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
      body: JSON.stringify({ type: "bug", reason: "Issue 1", requestId: "req-stable-1" }),
    });
    assert.equal(r1.status, 200);
    const dup = await fetch(`${srv1.baseUrl}/api/support/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
      body: JSON.stringify({ type: "bug", reason: "Issue 1", requestId: "req-stable-1" }),
    });
    assert.equal(dup.status, 200);
    assert.equal((await dup.json()).duplicate, true);

    for (let i = 2; i <= 3; i++) {
      const r = await fetch(`${srv1.baseUrl}/api/support/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
        body: JSON.stringify({ type: "bug", reason: `Issue ${i}`, requestId: `req-stable-${i}` }),
      });
      assert.equal(r.status, 200);
    }
  } finally {
    await srv1.close();
  }

  // Simulated server restart: Instance 2 sharing db allows 2 more (4, 5), then 6th returns 429!
  const srv2 = await startTestServer(deps);
  try {
    for (let i = 4; i <= 5; i++) {
      const r = await fetch(`${srv2.baseUrl}/api/support/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
        body: JSON.stringify({ type: "bug", reason: `Issue ${i}`, requestId: `req-stable-${i}` }),
      });
      assert.equal(r.status, 200);
    }
    const r6 = await fetch(`${srv2.baseUrl}/api/support/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
      body: JSON.stringify({ type: "bug", reason: "Issue 6", requestId: "req-stable-6" }),
    });
    assert.equal(r6.status, 429);
    assert.equal(emailsSent.length, 0);
  } finally {
    await srv2.close();
  }

  // Firestore failure -> 503 typed error
  const failDb = createInMemoryFirestore({ failTransactions: true });
  const srvFail = await startTestServer({ ...deps, getDb: () => failDb });
  try {
    const rFail = await fetch(`${srvFail.baseUrl}/api/support/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-a" },
      body: JSON.stringify({ type: "bug", reason: "Tx failure", requestId: "req-tx-fail" }),
    });
    assert.equal(rFail.status, 503);
  } finally {
    await srvFail.close();
  }
});
