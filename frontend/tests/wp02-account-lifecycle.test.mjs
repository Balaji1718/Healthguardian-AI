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

function withMockStorage(fn) {
  const originalLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const lsMap = new Map();
  const ls = {
    getItem: (k) => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: ls });
  return Promise.resolve()
    .then(() => fn(lsMap))
    .finally(() => {
      if (originalLs) Object.defineProperty(globalThis, "localStorage", originalLs);
      else delete globalThis.localStorage;
    });
}

test("WP-02 (GAP-001B): wrong password aborts deleteAccount before any server or local deletion", async () => {
  await withMockStorage(async () => {
    const events = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      events.push(`fetch:${url}`);
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    try {
      const authMod = loadTs("services/firebase/auth.ts", {
        "firebase/auth": {
          browserLocalPersistence: "local",
          browserSessionPersistence: "session",
          createUserWithEmailAndPassword: async () => {},
          onAuthStateChanged: () => () => {},
          reauthenticateWithCredential: async () => {
            events.push("reauth_attempt");
            throw new Error("auth/wrong-password");
          },
          EmailAuthProvider: { credential: () => ({}) },
          setPersistence: async () => {},
          signInWithEmailAndPassword: async () => {},
          signOut: async () => {
            events.push("signOut");
          },
          updateProfile: async () => {},
        },
        "firebase/firestore": {
          terminate: async () => {},
          clearIndexedDbPersistence: async () => {},
        },
        "./config": {
          getDb: () => ({}),
          getFirebaseAuth: () => ({
            currentUser: {
              uid: "u-del-1",
              email: "del@example.test",
              getIdToken: async () => "tok",
            },
          }),
        },
        "./repositories": { ensureUserRoot: async () => {} },
        "@/services/localStorage/deviceMode": loadTs("services/localStorage/deviceMode.ts"),
        "@/services/localStorage/documents": {
          cacheClear: async () => events.push("cacheClear"),
          deleteAllLocalDocuments: async () => events.push("deleteAllLocalDocuments"),
        },
        "@/services/localStorage/folderAccess": {
          removeFolderHandle: async () => events.push("removeFolderHandle"),
        },
        "@/features/checkin/pending": {
          getSyncQueue: () => ({ listForUser: async () => [], remove: async () => {} }),
        },
        "@/services/notifications/webPush": {
          unsubscribeWebPush: async () => events.push("unsubscribe"),
        },
      });

      await assert.rejects(() => authMod.deleteAccount("WrongPassword!"), /wrong-password/);
      assert.deepEqual(events, ["reauth_attempt"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("WP-02 & WP05-OBS-007: valid reauth executes strict order and register() failure clears PENDING_KEY", async () => {
  await withMockStorage(async (lsMap) => {
    const events = [];
    const deviceModeMod = loadTs("services/localStorage/deviceMode.ts");
    lsMap.set("hg.device_mode.pending", "trusted");

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      events.push(`fetch:${url}:${init?.headers?.Authorization}`);
      return { ok: true, status: 200, json: async () => ({ ok: true, deleted: true }) };
    };
    try {
      const authMod = loadTs("services/firebase/auth.ts", {
        "firebase/auth": {
          browserLocalPersistence: "local",
          browserSessionPersistence: "session",
          createUserWithEmailAndPassword: async () => {
            throw new Error("auth/email-already-in-use");
          },
          onAuthStateChanged: () => () => {},
          reauthenticateWithCredential: async () => {
            events.push("reauth");
          },
          EmailAuthProvider: { credential: () => ({}) },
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
              uid: "u-del-2",
              email: "del2@example.test",
              getIdToken: async (force) => {
                events.push(`getIdToken:${Boolean(force)}`);
                return "fresh-reauth-token";
              },
            },
          }),
        },
        "./repositories": { ensureUserRoot: async () => {} },
        "@/services/localStorage/deviceMode": deviceModeMod,
        "@/services/localStorage/documents": {
          cacheClear: async () => events.push("cacheClear"),
          deleteAllLocalDocuments: async () => events.push("deleteAllLocalDocuments"),
        },
        "@/services/localStorage/folderAccess": {
          removeFolderHandle: async () => events.push("removeFolderHandle"),
        },
        "@/features/checkin/pending": {
          getSyncQueue: () => ({ listForUser: async () => [], remove: async () => {} }),
        },
        "@/services/notifications/webPush": {
          unsubscribeWebPush: async (uid) => events.push(`unsubscribe:${uid}`),
        },
      });

      // WP05-OBS-007: register() failure clears PENDING_KEY
      await assert.rejects(
        () => authMod.register("dup@example.test", "Pass1234!", "Dup User", "trusted"),
        /email-already-in-use/,
      );
      assert.equal(lsMap.has("hg.device_mode.pending"), false);

      // Strict reauth-first deletion order
      await authMod.deleteAccount("CorrectPass!1", {
        onReset: () => events.push("onReset"),
      });
      assert.deepEqual(events, [
        "reauth",
        "getIdToken:true",
        "unsubscribe:u-del-2",
        "fetch:/api/account/delete:Bearer fresh-reauth-token",
        "signOut",
        "deleteAllLocalDocuments",
        "cacheClear",
        "removeFolderHandle",
        "terminate",
        "clearIndexedDbPersistence",
        "onReset",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("WP-02: partial wipe failure throws WIPE_INCOMPLETE without clearing cached sync lease", async () => {
  await withMockStorage(async (lsMap) => {
    lsMap.set("hg.sync.lease.u-wipe-1", '{"leaseId":"lease-keep"}');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/api/account/wipe-health")) {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            ok: false,
            code: "WIPE_INCOMPLETE",
            error: "Health data wipe was interrupted. Retry to resume.",
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    try {
      const repo = loadTs("services/firebase/repositories.ts", {
        "firebase/auth": { getAuth: () => ({}) },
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
        "./bootstrap": {},
        "./legacySnapshot": {},
        "./auth": { getCurrentUserIdToken: async () => "tok-wipe" },
        "../notifications/adaptive": {},
        "@/features/checkin/pending": {},
        "@/core/validation/schemas": {},
      });

      await assert.rejects(() => repo.wipeHealthDataOnServer("u-wipe-1"), /interrupted/);
      assert.equal(lsMap.has("hg.sync.lease.u-wipe-1"), true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
