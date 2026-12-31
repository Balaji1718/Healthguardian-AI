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

function createFakeIdb() {
  const stores = new Map([
    ["documents", new Map()],
    ["cache", new Map()],
    ["folder_handles", new Map()],
    ["folder_file_meta", new Map()],
  ]);
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    async get(storeName, key) {
      return stores.get(storeName)?.get(key);
    },
    async put(storeName, val, key) {
      const s = stores.get(storeName);
      const k = key ?? val?.id ?? val?.name;
      s.set(k, val);
    },
    async delete(storeName, key) {
      stores.get(storeName)?.delete(key);
    },
    async getAll(storeName) {
      return Array.from(stores.get(storeName)?.values() ?? []);
    },
    async getAllKeys(storeName) {
      return Array.from(stores.get(storeName)?.keys() ?? []);
    },
    transaction(storeName) {
      const s = stores.get(storeName);
      return {
        store: {
          async put(val) {
            s.set(val.name, val);
          },
          async delete(key) {
            s.delete(key);
          },
        },
        done: Promise.resolve(),
      };
    },
  };
  return { stores, openDB: async () => db };
}

function withMockStorage(fn) {
  const originalLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalWin = Object.getOwnPropertyDescriptor(globalThis, "window");
  const lsMap = new Map();
  const ls = {
    getItem: (k) => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: ls });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage: ls, dispatchEvent: () => true },
  });
  return Promise.resolve()
    .then(() => fn(lsMap))
    .finally(() => {
      if (originalLs) Object.defineProperty(globalThis, "localStorage", originalLs);
      else delete globalThis.localStorage;
      if (originalWin) Object.defineProperty(globalThis, "window", originalWin);
      else delete globalThis.window;
    });
}

test("WP-05 (GAP-002): cross-account folderAccess and documents isolation rejects cross-UID delete", async () => {
  await withMockStorage(async () => {
    const fakeIdb = createFakeIdb();
    // Seed legacy unscoped handle to verify it is purged and never leaks
    fakeIdb.stores.get("folder_handles").set("health_folder_handle", { name: "LegacyLeak" });

    const folderAccess = loadTs("services/localStorage/folderAccess.ts", {
      idb: { openDB: fakeIdb.openDB },
      "./documents": { ALLOWED_MIME: ["application/pdf"], MAX_FILE_BYTES: 15 * 1024 * 1024 },
    });

    const docsMod = loadTs("services/localStorage/documents.ts", {
      idb: { openDB: fakeIdb.openDB },
    });

    const handleA = {
      name: "UserAFolder",
      async *values() {},
    };
    await folderAccess.saveFolderHandle("user-a", handleA);
    assert.equal(fakeIdb.stores.get("folder_handles").has("health_folder_handle"), false);
    assert.equal((await folderAccess.getStoredFolderHandle("user-a"))?.name, "UserAFolder");
    assert.equal(await folderAccess.getStoredFolderHandle("user-b"), null);

    // Local document owned by user-a cannot be read or deleted by user-b
    const docId = await docsMod.saveLocalDocument("user-a", {
      name: "lab-a.pdf",
      type: "application/pdf",
      size: 128,
    });
    assert.equal((await docsMod.listLocalDocuments("user-b")).length, 0);
    assert.equal(await docsMod.getLocalDocument("user-b", docId), null);

    await assert.rejects(
      () => docsMod.deleteLocalDocument("user-b", docId),
      /FORBIDDEN_LOCAL_DOC_ACCESS/,
    );
    assert.ok(await docsMod.getLocalDocument("user-a", docId));
  });
});

test("WP-05 (Q-007): device mode defaults to shared, shared logout wipes local state, trusted preserves queue", async () => {
  await withMockStorage(async (lsMap) => {
    const fakeIdb = createFakeIdb();
    const zustand = await import("zustand");
    const syncQueueMod = loadTs("features/checkin/syncQueue.ts");
    const queryKeysMod = loadTs("features/health/queryKeys.ts");
    const pendingMod = loadTs("features/checkin/pending.ts", {
      zustand,
      "./syncQueue": syncQueueMod,
      "@/features/health/queryKeys": queryKeysMod,
    });
    const deviceModeMod = loadTs("services/localStorage/deviceMode.ts");
    const folderAccessMod = loadTs("services/localStorage/folderAccess.ts", {
      idb: { openDB: fakeIdb.openDB },
      "./documents": { ALLOWED_MIME: ["application/pdf"], MAX_FILE_BYTES: 15 * 1024 * 1024 },
    });
    const docsMod = loadTs("services/localStorage/documents.ts", {
      idb: { openDB: fakeIdb.openDB },
    });

    // Safe default is shared
    assert.equal(deviceModeMod.getDeviceMode("user-shared"), "shared");

    let signOutCalls = 0;
    const authMod = loadTs("services/firebase/auth.ts", {
      "firebase/auth": {
        browserLocalPersistence: "local",
        browserSessionPersistence: "session",
        createUserWithEmailAndPassword: async () => {},
        deleteUser: async () => {},
        onAuthStateChanged: () => () => {},
        reauthenticateWithCredential: async () => {},
        EmailAuthProvider: { credential: () => ({}) },
        sendPasswordResetEmail: async () => {},
        setPersistence: async () => {},
        signInWithEmailAndPassword: async () => {},
        signOut: async () => {
          signOutCalls += 1;
        },
        updateProfile: async () => {},
      },
      "firebase/firestore": {
        clearIndexedDbPersistence: async () => {},
        terminate: async () => {},
      },
      "./config": {
        getDb: () => ({}),
        getFirebaseAuth: () => ({ currentUser: { uid: "user-shared" } }),
      },
      "./repositories": { ensureUserRoot: async () => {} },
      "@/services/localStorage/deviceMode": deviceModeMod,
      "@/services/localStorage/documents": docsMod,
      "@/services/localStorage/folderAccess": folderAccessMod,
      "@/features/checkin/pending": pendingMod,
      "@/services/notifications/webPush": {
        // Simulate hung push unregister that must not block logout
        unsubscribeWebPush: () => new Promise(() => {}),
      },
    });

    // Seed unsynced op + local doc + lease + guide key for user-shared
    await pendingMod.trackQueuedOperation({
      uid: "user-shared",
      operationId: "op_shared_1",
      syncLeaseId: "lease_shared_1",
      baseGeneration: 1,
      entityType: "checkin",
      entityKey: "checkin_2026-12-23",
      day: "2026-12-23",
      recordedTimezone: "Asia/Kolkata",
      payload: { sleepHours: 7 },
      status: "queued",
      createdAtIso: "2026-12-23T08:00:00.000Z",
      updatedAtIso: "2026-12-23T08:00:00.000Z",
    });
    await docsMod.saveLocalDocument("user-shared", {
      name: "shared.pdf",
      type: "application/pdf",
      size: 64,
    });
    lsMap.set("hg.sync.lease.user-shared", '{"leaseId":"l1"}');
    lsMap.set("hasCompletedGuide:user-shared", "dismissed");

    // Logout guard detects unsynced operation
    const unsynced = await authMod.getUnsyncedOperationsForLogout("user-shared");
    assert.equal(unsynced.length, 1);

    // Shared logout clears everything and completes despite hung webPush
    await authMod.logout({ uid: "user-shared", discardUnsynced: true, mode: "shared" });
    assert.equal(signOutCalls, 1);
    assert.equal((await pendingMod.getSyncQueue().listForUser("user-shared")).length, 0);
    assert.equal((await docsMod.listLocalDocuments("user-shared")).length, 0);
    assert.equal(lsMap.has("hg.sync.lease.user-shared"), false);
    assert.equal(lsMap.has("hasCompletedGuide:user-shared"), false);

    // Trusted mode preserves UID-scoped queue when discardUnsynced is false
    deviceModeMod.setDeviceMode("trusted", "user-trusted");
    await pendingMod.trackQueuedOperation({
      uid: "user-trusted",
      operationId: "op_trusted_1",
      syncLeaseId: "lease_trusted_1",
      baseGeneration: 1,
      entityType: "checkin",
      entityKey: "checkin_2026-12-23",
      day: "2026-12-23",
      recordedTimezone: "Asia/Kolkata",
      payload: { sleepHours: 8 },
      status: "queued",
      createdAtIso: "2026-12-23T08:00:00.000Z",
      updatedAtIso: "2026-12-23T08:00:00.000Z",
    });
    await authMod.logout({ uid: "user-trusted", discardUnsynced: false, mode: "trusted" });
    const retained = await pendingMod.getSyncQueue().listForUser("user-trusted");
    assert.equal(retained.length, 1);
    assert.equal(retained[0].operationId, "op_trusted_1");
  });
});

test("WP-05 (WP07-OBS-001, WP07-OBS-002, WP06-OBS-002): mid-drain enqueue flushes, offline no-lease & bootstrap 500 fail explicitly", async () => {
  await withMockStorage(async () => {
    const zustand = await import("zustand");
    const syncQueueMod = loadTs("features/checkin/syncQueue.ts");
    const queryKeysMod = loadTs("features/health/queryKeys.ts");
    const pendingMod = loadTs("features/checkin/pending.ts", {
      zustand,
      "./syncQueue": syncQueueMod,
      "@/features/health/queryKeys": queryKeysMod,
    });

    // 1. WP07-OBS-001: Enqueue op2 while op1 is actively draining -> both confirm
    const uid = "u-obs-1";
    const mkOp = (opId, day) => ({
      uid,
      operationId: opId,
      syncLeaseId: "lease-obs-1",
      baseGeneration: 1,
      entityType: "checkin",
      entityKey: `checkin_${day}`,
      day,
      recordedTimezone: "Asia/Kolkata",
      payload: { sleepHours: 7 },
      status: "queued",
      createdAtIso: "2026-12-23T08:00:00.000Z",
      updatedAtIso: "2026-12-23T08:00:00.000Z",
    });
    await pendingMod.trackQueuedOperation(mkOp("op_drain_1", "2026-12-22"));

    const committed = [];
    await pendingMod.drainSyncQueueForUser(uid, {
      getIdToken: async () => "tok",
      commitFn: async (_tok, input) => {
        committed.push(input.operationId);
        if (input.operationId === "op_drain_1") {
          await pendingMod.trackQueuedOperation(mkOp("op_drain_2", "2026-12-23"));
        }
        return { statusCode: 200, ok: true, status: "confirmed" };
      },
    });
    assert.deepEqual(committed, ["op_drain_1", "op_drain_2"]);

    // 2. WP07-OBS-002 & WP06-OBS-002
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/api/account/bootstrap")) {
        return { ok: false, status: 500, json: async () => ({ ok: false }) };
      }
      if (String(url).includes("/api/sync/session-lease")) {
        throw new TypeError("Failed to fetch");
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    try {
      const repo = loadTs("services/firebase/repositories.ts", {
        "firebase/auth": {
          getAuth: () => ({
            currentUser: { uid: "u-obs-err", getIdToken: async () => "tok" },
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
        "@/features/checkin/pending": pendingMod,
      });

      await assert.rejects(
        () => repo.ensureUserRoot("u-obs-err", "err@example.test", "Err User"),
        /ACCOUNT_BOOTSTRAP_FAILED/,
      );
      await assert.rejects(
        () => repo.getOrAcquireSyncLease("u-obs-err", "tok"),
        /OFFLINE_NO_LEASE/,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("WP-05 (WP05-R001, WP05-R003, WP05-R004): legacy folder_file_meta purge, no PENDING_KEY bleed, shared reset order, and deleteAccount push timeout", async () => {
  await withMockStorage(async (lsMap) => {
    const fakeIdb = createFakeIdb();
    // 1. WP05-R003: Legacy unscoped folder_file_meta key (no ":") must be purged
    fakeIdb.stores.get("folder_file_meta").set("unscoped-report.pdf", {
      name: "unscoped-report.pdf",
      size: 100,
      lastModified: 1,
    });
    fakeIdb.stores.get("folder_file_meta").set("user-a:scoped.pdf", {
      name: "user-a:scoped.pdf",
      rawName: "scoped.pdf",
      uid: "user-a",
      size: 200,
      lastModified: 2,
    });

    const folderAccessMod = loadTs("services/localStorage/folderAccess.ts", {
      idb: { openDB: fakeIdb.openDB },
      "./documents": { ALLOWED_MIME: ["application/pdf"], MAX_FILE_BYTES: 15 * 1024 * 1024 },
    });
    await folderAccessMod.getStoredFolderHandle("user-b");
    assert.equal(fakeIdb.stores.get("folder_file_meta").has("unscoped-report.pdf"), false);
    assert.equal(fakeIdb.stores.get("folder_file_meta").has("user-a:scoped.pdf"), true);

    // 2. WP05-R004: Abandoned PENDING_KEY="trusted" must NOT bleed into getDeviceMode("user-b")
    const deviceModeMod = loadTs("services/localStorage/deviceMode.ts");
    lsMap.set("hg.device_mode.pending", "trusted");
    assert.equal(deviceModeMod.getDeviceMode("user-b"), "shared");
    deviceModeMod.clearPendingDeviceMode();
    assert.equal(lsMap.has("hg.device_mode.pending"), false);

    // 3. WP05-R001 & WP05-R004: Shared logout call order + deleteAccount hung push timeout
    const events = [];
    const zustand = await import("zustand");
    const syncQueueMod = loadTs("features/checkin/syncQueue.ts");
    const queryKeysMod = loadTs("features/health/queryKeys.ts");
    const pendingMod = loadTs("features/checkin/pending.ts", {
      zustand,
      "./syncQueue": syncQueueMod,
      "@/features/health/queryKeys": queryKeysMod,
    });
    const docsMod = loadTs("services/localStorage/documents.ts", {
      idb: { openDB: fakeIdb.openDB },
    });

    const authMod = loadTs("services/firebase/auth.ts", {
      "firebase/auth": {
        browserLocalPersistence: "local",
        browserSessionPersistence: "session",
        createUserWithEmailAndPassword: async () => {},
        deleteUser: async () => {
          events.push("deleteUser");
        },
        onAuthStateChanged: () => () => {},
        reauthenticateWithCredential: async () => {
          events.push("reauth");
        },
        EmailAuthProvider: { credential: () => ({}) },
        sendPasswordResetEmail: async () => {},
        setPersistence: async () => {},
        signInWithEmailAndPassword: async () => {},
        signOut: async () => {
          events.push("signOut");
        },
        updateProfile: async () => {},
      },
      "firebase/firestore": {
        terminate: async () => {
          events.push("terminate");
        },
        clearIndexedDbPersistence: async () => {
          events.push("clearIndexedDbPersistence");
        },
      },
      "./config": {
        getDb: () => ({}),
        getFirebaseAuth: () => ({
          currentUser: {
            uid: "user-shared-reset",
            email: "sr@example.test",
            getIdToken: async () => "fresh-id-token",
          },
        }),
      },
      "./repositories": { ensureUserRoot: async () => {} },
      "@/services/localStorage/deviceMode": deviceModeMod,
      "@/services/localStorage/documents": docsMod,
      "@/services/localStorage/folderAccess": folderAccessMod,
      "@/features/checkin/pending": pendingMod,
      "@/services/notifications/webPush": {
        unsubscribeWebPush: (uid) => {
          events.push(`unsubscribe:${uid}`);
          return new Promise(() => {}); // hung promise must time out <=3s
        },
      },
    });

    await authMod.logout({
      uid: "user-shared-reset",
      discardUnsynced: true,
      mode: "shared",
      onSharedReset: () => events.push("onSharedReset"),
    });
    assert.deepEqual(events, [
      "unsubscribe:user-shared-reset",
      "signOut",
      "terminate",
      "clearIndexedDbPersistence",
      "onSharedReset",
    ]);

    events.length = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/api/account/delete")) {
        events.push("server_delete");
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    try {
      await authMod.deleteAccount("SecretPass!1", {
        onReset: () => events.push("onReset"),
      });
    } finally {
      globalThis.fetch = origFetch;
    }
    assert.deepEqual(events, [
      "reauth",
      "unsubscribe:user-shared-reset",
      "server_delete",
      "signOut",
      "terminate",
      "clearIndexedDbPersistence",
      "onReset",
    ]);
  });
});
