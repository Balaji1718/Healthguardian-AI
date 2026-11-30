// Run with the Auth and Firestore emulators listening on loopback.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { once } from "node:events";

for (const name of ["FIREBASE_AUTH_EMULATOR_HOST", "FIRESTORE_EMULATOR_HOST"]) {
  assert.match(process.env[name] || "", /^127\.0\.0\.1:\d+$/, name + " must point to a local emulator");
}
const projectId = "demo-healthguardian";
Object.assign(process.env, {
  FIREBASE_PROJECT_ID: projectId,
  FIREBASE_CLIENT_EMAIL: "integration@" + projectId + ".iam.gserviceaccount.com",
  FIREBASE_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }),
  AI_CHECKIN_PROVIDERS: "", AI_ASSISTANT_PROVIDERS: "", VERCEL: "1",
});
const { default: app } = await import("./server.js");
const listener = app.listen(0, "127.0.0.1");
await once(listener, "listening");
const base = "http://127.0.0.1:" + listener.address().port;
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const fsdb = require("firebase/firestore");
const fb = require("firebase/app").initializeApp({ projectId, apiKey: "emulator-only" });
const db = fsdb.getFirestore(fb);
fsdb.connectFirestoreEmulator(db, "127.0.0.1", Number(process.env.FIRESTORE_EMULATOR_HOST.split(":")[1]));

// Load the actual browser repository against an isolated, in-memory client configuration.
const modules = { "./config": { getDb: () => db }, "firebase/firestore": fsdb, "../notifications/adaptive": {} };
async function loadRepositoryModule(file) {
  const ts = require("typescript");
  const src = await readFile(new URL("../frontend/src/services/firebase/" + file + ".ts", import.meta.url), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const out = {};
  new Function("exports", "require", js)(out, (id) => {
    assert.ok(modules[id], "Unexpected repository dependency: " + id);
    return modules[id];
  });
  return out;
}
try {
  const post = (token) => fetch(base + "/api/ai/interpret", { method: "POST", headers: {
    "content-type": "application/json", ...(token && { authorization: "Bearer " + token }),
  }, body: JSON.stringify({ text: "I slept badly" }) });
  assert.equal((await post()).status, 401);
  const firestoreHost = "http://" + process.env.FIRESTORE_EMULATOR_HOST;
  const rules = await readFile(new URL("../docs/Firebase-rules.js", import.meta.url), "utf8");
  const rulesResult = await fetch(firestoreHost + "/emulator/v1/projects/" + projectId + ":securityRules", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer owner" },
    body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content: rules }] } }),
  });
  assert.equal(rulesResult.status, 200);
  const authSdk = require("firebase/auth");
  const auth = authSdk.getAuth(fb);
  authSdk.connectAuthEmulator(auth, "http://" + process.env.FIREBASE_AUTH_EMULATOR_HOST, { disableWarnings: true });
  const { user } = await authSdk.signInAnonymously(auth);
  const idToken = await user.getIdToken();
  const localId = user.uid;
  assert.ok(idToken);
  const result = await post(idToken);
  assert.equal(result.status, 200);
  const interpreted = await result.json();
  assert.equal(interpreted.provider, "rule_fallback");
  assert.equal(interpreted.data.sleepHours, null);
  const diag = await fetch(base + "/api/ai/diagnostics", { headers: { authorization: "Bearer " + idToken } });
  assert.equal(diag.status, 403);

  const originalFetch = globalThis.fetch;
  try {
    process.env.AI_ASSISTANT_PROVIDERS = "nvidia";
    process.env.AI_HEALTH_PROVIDERS = "nvidia";
    process.env.NVIDIA_API_KEY = "emulator-fixture";
    let calls = 0;
    globalThis.fetch = (url, options) => {
      if (url === "https://integrate.api.nvidia.com/v1/chat/completions") {
        calls++;
        return Promise.resolve(Response.json({ choices: [{ message: { content: "Synthetic reply" } }] }));
      }
      assert.match(String(url), /^http:\/\/127\.0\.0\.1:/);
      return originalFetch(url, options);
    };
    const routed = await fetch(base + "/api/ai/complete", {
      method: "POST", headers: { authorization: "Bearer " + idToken, "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Synthetic request" }] }),
    });
    assert.equal((await routed.json()).provider, "nvidia");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const { reserveBudget } = await import("./ai-capacity.js");
  const userBucket = "user-" + createHash("sha256").update(localId).digest("hex");
  await reserveBudget([{ id: userBucket, window: Math.floor(Date.now() / 60000), cost: 20, limit: 100 }]);
  assert.equal((await post(idToken)).status, 429);
  const entry = { id: "test-" + randomUUID(), cost: 1, limit: 1 };
  const reservations = await Promise.all([reserveBudget([entry], 12000), reserveBudget([entry], 12000)]);
  assert.deepEqual(reservations.sort(), [false, true]);
  await assert.rejects(fsdb.setDoc(fsdb.doc(db, "aiUsage", entry.id), { used: 0 }), (e) => e.code === "permission-denied");

  modules["./paths"] = await loadRepositoryModule("paths");
  const repo = await loadRepositoryModule("repositories");
  const reportId = await repo.createReport(localId, { verificationStatus: "pending", reportTitle: "Synthetic", reportDate: new Date() });
  const rows = [1, 2].map((n) => ({ userVerified: true, testName: "Synthetic test", resultValue: String(n), sourcePage: n }));
  await Promise.all([repo.confirmReportResults(localId, reportId, rows), repo.confirmReportResults(localId, reportId, rows)]);
  assert.equal((await repo.listResults(localId, reportId)).length, 2);
  assert.equal((await fsdb.getDocs(modules["./paths"].recordsCol(localId))).size, 2);
  const operation = randomUUID();
  await repo.createGoal(localId, { title: "First" }, operation);
  await repo.createGoal(localId, { title: "Stale retry" }, operation);
  const goals = await fsdb.getDocs(modules["./paths"].goalsCol(localId));
  assert.equal(goals.size, 1);
  assert.equal(goals.docs[0].data().title, "First");
  console.log("PASS authenticated HTTP, local fallback, admin access, concurrent budget reservation, atomic report confirmation and idempotent goal creation");
} finally {
  listener.closeAllConnections();
  listener.close();
  await require("firebase/app").deleteApp(fb);
  const { getApps, deleteApp } = await import("firebase-admin/app");
  await Promise.all(getApps().map(deleteApp));
}
