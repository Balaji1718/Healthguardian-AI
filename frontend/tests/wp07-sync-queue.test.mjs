import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

function loadTs(relPath, mocks = {}) {
  const fullPath = path.resolve("frontend/src", relPath);
  const src = readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "module", "require", outputText);
  fn(mod.exports, mod, (spec) => {
    if (spec in mocks) return mocks[spec];
    throw new Error(`Unexpected require(${spec}) in ${relPath}`);
  });
  return mod.exports;
}

function createPersistentMemoryDriver() {
  const backing = new Map();
  return {
    backing,
    driver: {
      async getAll() {
        return Array.from(backing.values()).map((v) => ({ ...v }));
      },
      async put(op) {
        backing.set(`${op.uid}:${op.operationId}`, { ...op });
      },
      async remove(uid, operationId) {
        backing.delete(`${uid}:${operationId}`);
      },
    },
  };
}

test("WP-07: durable sync queue survives simulated tab closure and isolates users by UID", async () => {
  const { DurableSyncQueue } = loadTs("features/checkin/syncQueue.ts");
  const persistent = createPersistentMemoryDriver();

  const tab1Queue = new DurableSyncQueue(persistent.driver);
  await tab1Queue.enqueue({
    uid: "user-1",
    operationId: "op-user1-day1",
    syncLeaseId: "lease-user1-a",
    baseGeneration: 1,
    entityType: "checkin",
    entityKey: "checkin_2026-12-20",
    day: "2026-12-20",
    recordedTimezone: "Asia/Kolkata",
    payload: { sleepHours: 7.5 },
    status: "queued",
    createdAtIso: "2026-12-20T08:00:00.000Z",
    updatedAtIso: "2026-12-20T08:00:00.000Z",
  });
  await tab1Queue.enqueue({
    uid: "user-2",
    operationId: "op-user2-day1",
    syncLeaseId: "lease-user2-a",
    baseGeneration: 1,
    entityType: "checkin",
    entityKey: "checkin_2026-12-20",
    day: "2026-12-20",
    recordedTimezone: "Asia/Kolkata",
    payload: { sleepHours: 6 },
    status: "queued",
    createdAtIso: "2026-12-20T08:00:00.000Z",
    updatedAtIso: "2026-12-20T08:00:00.000Z",
  });

  // Simulated browser closure & reopen with a new queue instance sharing persistent storage
  const reopenedQueue = new DurableSyncQueue(persistent.driver);
  const user1Ops = await reopenedQueue.listForUser("user-1");
  const user2Ops = await reopenedQueue.listForUser("user-2");

  assert.equal(user1Ops.length, 1);
  assert.equal(user1Ops[0].operationId, "op-user1-day1");
  assert.equal(user2Ops.length, 1);
  assert.equal(user2Ops[0].operationId, "op-user2-day1");
});

test("WP-07 (TC-SYNC-02): enforces immutable operationId <-> syncLeaseId binding and state transitions", async () => {
  const { DurableSyncQueue, exportPendingDraftJson } = loadTs("features/checkin/syncQueue.ts");
  const persistent = createPersistentMemoryDriver();
  const queue = new DurableSyncQueue(persistent.driver);

  await queue.enqueue({
    uid: "user-1",
    operationId: "op-immutable-1",
    syncLeaseId: "lease-L1",
    baseGeneration: 1,
    entityType: "checkin",
    entityKey: "checkin_2026-12-20",
    day: "2026-12-20",
    recordedTimezone: "Asia/Kolkata",
    payload: { waterGlasses: 5 },
    status: "queued",
    createdAtIso: "2026-12-20T08:00:00.000Z",
    updatedAtIso: "2026-12-20T08:00:00.000Z",
  });

  // Attempt to silently replace syncLeaseId on existing operationId must fail
  await assert.rejects(
    () =>
      queue.enqueue({
        uid: "user-1",
        operationId: "op-immutable-1",
        syncLeaseId: "lease-L2",
        baseGeneration: 1,
        entityType: "checkin",
        entityKey: "checkin_2026-12-20",
        day: "2026-12-20",
        recordedTimezone: "Asia/Kolkata",
        payload: { waterGlasses: 5 },
        status: "queued",
        createdAtIso: "2026-12-20T08:00:00.000Z",
        updatedAtIso: "2026-12-20T08:00:00.000Z",
      }),
    /IMMUTABLE_SYNC_LEASE/,
  );

  // Transition queued -> syncing -> expired_review -> discarded
  const syncing = await queue.transition("user-1", "op-immutable-1", "syncing");
  assert.equal(syncing.status, "syncing");

  const expired = await queue.transition("user-1", "op-immutable-1", "expired_review", {
    errorCode: "EXPIRED_OFFLINE_OP",
    errorMessage: "Lease predates minAcceptedTime.",
  });
  assert.equal(expired.status, "expired_review");
  assert.equal(expired.errorCode, "EXPIRED_OFFLINE_OP");

  const exported = JSON.parse(exportPendingDraftJson(expired));
  assert.equal(exported.format, "hg-pending-draft-v1");
  assert.equal(exported.payload.waterGlasses, 5);

  const discarded = await queue.discard("user-1", "op-immutable-1");
  assert.equal(discarded.status, "discarded");
});

test("WP-07: legacy saveCheckin mutation path is retired from repositories.ts", () => {
  const repoSrc = readFileSync(path.resolve("frontend/src/services/firebase/repositories.ts"), "utf8");
  assert.equal(/export\s+async\s+function\s+saveCheckin\b/.test(repoSrc), false);
  assert.equal(/export\s+async\s+function\s+submitCheckin\b/.test(repoSrc), true);
  assert.equal(/export\s+async\s+function\s+commitQueuedCheckin\b/.test(repoSrc), true);
});

test("WP-07 (WP07-R001): drainSyncQueueForUser flushes queued -> confirmed, 409 -> expired_review, and network error -> failed + retry", async () => {
  const zustand = await import("zustand");
  const syncQueueMod = loadTs("features/checkin/syncQueue.ts");
  const pendingMod = loadTs("features/checkin/pending.ts", {
    zustand,
    "./syncQueue": syncQueueMod,
    "@/features/health/queryKeys": loadTs("features/health/queryKeys.ts"),
  });

  const originalLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const lsMap = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => lsMap.get(k) ?? null,
      setItem: (k, v) => lsMap.set(k, v),
      removeItem: (k) => lsMap.delete(k),
    },
  });

  try {
    const uid = "u-drain-1";
    const mkOp = (opId, day) => ({
      uid,
      operationId: opId,
      syncLeaseId: "lease-drain-1",
      baseGeneration: 1,
      entityType: "checkin",
      entityKey: `checkin_${day}`,
      day,
      recordedTimezone: "Asia/Kolkata",
      payload: { sleepHours: 7 },
      status: "queued",
      createdAtIso: "2026-12-20T08:00:00.000Z",
      updatedAtIso: "2026-12-20T08:00:00.000Z",
    });

    await pendingMod.trackQueuedOperation(mkOp("op_confirm_1", "2026-12-20"));
    await pendingMod.trackQueuedOperation(mkOp("op_conflict_1", "2026-12-19"));
    await pendingMod.trackQueuedOperation(mkOp("op_network_1", "2026-12-18"));

    const confirmedOps = [];
    let attemptNetwork = 0;

    await pendingMod.drainSyncQueueForUser(uid, {
      getIdToken: async () => "fake-token",
      commitFn: async (_tok, input) => {
        if (input.operationId === "op_confirm_1") {
          return { statusCode: 200, ok: true, status: "confirmed" };
        }
        if (input.operationId === "op_conflict_1") {
          return {
            statusCode: 409,
            ok: false,
            status: "expired_review",
            code: "CONFLICT_DETECTED",
            conflictingFields: ["sleepHours"],
          };
        }
        attemptNetwork += 1;
        if (attemptNetwork === 1) {
          throw new Error("Offline");
        }
        return { statusCode: 200, ok: true, status: "confirmed" };
      },
      onConfirmed: (op) => {
        confirmedOps.push(op.operationId);
      },
    });

    const opsAfter = await pendingMod.getSyncQueue().listForUser(uid);
    const byId = Object.fromEntries(opsAfter.map((o) => [o.operationId, o]));
    assert.equal(byId.op_confirm_1.status, "confirmed");
    assert.equal(byId.op_conflict_1.status, "expired_review");
    assert.equal(byId.op_conflict_1.errorCode, "CONFLICT_DETECTED");
    assert.equal(byId.op_network_1.status, "failed");
    assert.deepEqual(confirmedOps, ["op_confirm_1"]);

    // Retry failed op -> confirmed
    await pendingMod.retryFailedOperation(uid, "op_network_1", {
      getIdToken: async () => "fake-token",
      commitFn: async () => ({ statusCode: 200, ok: true, status: "confirmed" }),
      onConfirmed: (op) => confirmedOps.push(op.operationId),
    });

    const opsRetried = await pendingMod.getSyncQueue().listForUser(uid);
    const retriedById = Object.fromEntries(opsRetried.map((o) => [o.operationId, o]));
    assert.equal(retriedById.op_network_1.status, "confirmed");
    assert.deepEqual(confirmedOps, ["op_confirm_1", "op_network_1"]);
  } finally {
    if (originalLs) Object.defineProperty(globalThis, "localStorage", originalLs);
    else delete globalThis.localStorage;
  }
});

test("WP-07 (WP07-FINAL-001 & WP07-FINAL-002): DEC-034 submitCheckin enqueues without legacy queued() or duplicate drain", async () => {
  const trackedOps = [];
  let legacyQueuedCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/api/sync/session-lease")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          lease: {
            leaseId: "lease_final_001",
            dataGeneration: 1,
            expiresAtMs: Date.now() + 60000,
          },
        }),
      };
    }
    throw new Error(`Unexpected fetch inside submitCheckin: ${url}`);
  };

  try {
    const repo = loadTs("services/firebase/repositories.ts", {
      "firebase/auth": {
        getAuth: () => ({
          currentUser: {
            uid: "u-final-1",
            getIdToken: async () => "token-final-1",
          },
        }),
      },
      "firebase/firestore": {
        Timestamp: class {},
        orderBy: () => null,
        limit: (n) => n,
        query: (k) => k,
        doc: () => ({}),
        serverTimestamp: () => 1,
      },
      "./config": { getDb: () => ({}) },
      "./paths": {},
      "@/core/validation/schemas": {},
      "./bootstrap": {},
      "./legacySnapshot": {},
      "../notifications/adaptive": {},
      "@/features/checkin/pending": {
        trackQueuedOperation: async (op) => {
          trackedOps.push(op);
        },
      },
    });

    await repo.submitCheckin(
      "u-final-1",
      new Date("2026-12-23T00:00:00"),
      { sleepHours: 8 },
      () => {
        legacyQueuedCalls += 1;
      },
    );

    assert.equal(trackedOps.length, 1);
    assert.equal(trackedOps[0].syncLeaseId, "lease_final_001");
    assert.equal(trackedOps[0].status, "queued");
    assert.equal(legacyQueuedCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
