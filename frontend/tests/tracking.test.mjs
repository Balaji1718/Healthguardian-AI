import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Run the real repository and agent code against a tiny in-memory Firestore adapter.
function load(file, dependencies) {
  const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const result = {};
  new Function("exports", "require", outputText)(result, (id) => dependencies[id] ?? {});
  return result;
}

function fixture(rows, goalType, frequency = "weekly") {
  const changes = [];
  const store = {
    Timestamp: class {},
    orderBy: () => null,
    limit: (n) => n,
    query: (key) => key,
    doc: (_, id) => id,
    serverTimestamp: () => 1,
    getDocs: async (key) => ({
      docs: (key === "goals" ? [{ goalType, frequency, status: "active" }] : rows).map(
        (item, i) => ({ id: String(i), data: () => item }),
      ),
    }),
    updateDoc: async (_, value) => changes.push(value),
  };
  const repo = load("services/firebase/repositories.ts", {
    "firebase/firestore": store,
    "./paths": { goalsCol: () => "goals", checkinsCol: () => "days" },
  });
  return { repo, changes };
}
function day(offset = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}
async function progress(rows, type, frequency) {
  const { repo, changes } = fixture(rows, type, frequency);
  await repo.syncCheckinToGoals("test", rows[0].date, rows[0]);
  return changes[0]?.progressValue;
}

test("weekly sleep excludes missing readings but includes explicit zero", async () => {
  assert.equal(
    await progress(
      [
        { date: day(), sleepHours: 8 },
        { date: day(-1) },
        { date: day(-2), sleepHours: null },
        { date: day(-3), sleepHours: 0 },
      ],
      "sleep",
    ),
    4,
  );
});
test("a sparse week includes day six but not day seven or future dates", async () => {
  const rows = [0, -6, -7, -20, 1].map((n) => ({ date: day(n), waterGlasses: 3 }));
  assert.equal(await progress(rows, "water"), 6);
  assert.equal(await progress(rows, "checkin_consistency"), 2);
});
test("backfilling yesterday does not complete today's daily exercise goal", async () => {
  assert.equal(
    await progress([{ date: day(-1), exerciseMinutes: 45 }], "exercise", "daily"),
    undefined,
  );
});
test("agent keeps the local check-in day at midnight", async () => {
  const { repo } = fixture([{ date: day(), sleepHours: 7 }]);
  const { TOOLS } = load("features/agent/tools.ts", { "@/services/firebase/repositories": repo });
  const result = await TOOLS.find((t) => t.name === "getDailyCheckins").run(
    { uid: "test" },
    { days: 1 },
  );
  assert.equal(result.data[0]?.date, repo.checkinIdForDate(day()));
});

test("partial review preserves earlier readings, context and symptoms", () => {
  const { reviewPatch } = load("features/checkin/reviewPatch.ts", {});
  const saved = {
    sleepHours: 7,
    bloodGlucose: 100,
    glucoseContext: "fasting",
    symptoms: ["cough"],
  };
  const patch = reviewPatch(
    {
      sleepHours: null,
      waterGlasses: 0,
      bloodGlucose: 130,
      glucoseContext: "unknown",
      symptoms: [],
    },
    { sleepHours: true, waterGlasses: true, bloodGlucose: false, symptoms: true },
  );
  assert.deepEqual({ ...saved, ...patch }, { ...saved, waterGlasses: 0 });
  assert.deepEqual(reviewPatch({}, {}), {});
});

function offlineDay() {
  const writes = [];
  let listener,
    fail,
    stopped = false;
  const store = {
    Timestamp: { fromDate: (date) => date },
    doc: (col, id = "new-token") => ({ col, id }),
    serverTimestamp: () => 123,
    writeBatch: () => ({
      set: (ref, data, options) => writes.push({ ref, data, options }),
      commit: () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    }),
    onSnapshot: (_, options, next, error) => {
      listener = { next, error, options };
      return () => {
        stopped = true;
      };
    },
  };
  const repo = load("services/firebase/repositories.ts", {
    "firebase/firestore": store,
    "./config": { getDb: () => ({}) },
    "./paths": { checkinsCol: () => "days", recordsCol: () => "records" },
  });
  return {
    repo,
    writes,
    emit(token, hasPendingWrites, fromCache) {
      listener.next({
        get: () => token,
        metadata: { hasPendingWrites, fromCache },
        data: () => ({ waterGlasses: 0 }),
      });
    },
    fail: () => fail(new Error("denied")),
    stopped: () => stopped,
  };
}

test("local acceptance requires this edit, preserves zero and merges without changing creation time", async () => {
  const f = offlineDay();
  let receipt;
  const result = f.repo.submitCheckin("u", day(), { waterGlasses: 0 }, (...args) => {
    receipt = args;
  });
  const id = f.repo.checkinIdForDate(day());
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[0].ref.id, id);
  assert.deepEqual(f.writes[0].options, { merge: true });
  assert.equal("createdAt" in f.writes[0].data, false);
  assert.equal(f.writes[1].ref.id, id + "_water");
  assert.equal(f.writes[1].data.numericValue, 0);
  f.emit("old-token", true, true);
  f.emit("new-token", false, true);
  await new Promise(setImmediate);
  assert.equal(receipt, undefined);
  f.emit(f.writes[0].data.clientWriteId, true, true);
  await result;
  assert.deepEqual(receipt, [id, "new-token"]);
  assert.ok(f.stopped());
});

test("failed submission before local acceptance keeps the review open", async () => {
  const f = offlineDay();
  const result = f.repo.submitCheckin("u", day(), {}, assert.fail);
  f.fail();
  await assert.rejects(result, /denied/);
  assert.ok(f.stopped());
});

test("recovery waits for server data and detects rolled back or superseded edits", () => {
  for (const token of ["new-token", "other", undefined]) {
    const f = offlineDay();
    const events = [];
    const stop = f.repo.observeCheckin("u", "2026-12-20", "new-token", (data) => events.push(data));
    f.emit("new-token", false, true);
    f.emit("new-token", true, false);
    assert.deepEqual(events, []);
    f.emit(token, false, false);
    assert.deepEqual(events, [token === "new-token" ? { waterGlasses: 0 } : null]);
    stop();
    assert.ok(f.stopped());
  }
});

test("tab reload retains only the latest receipt per account and day, without readings", async () => {
  const zustand = await import("zustand");
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const storage = new Map();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  });
  try {
    const reload = () => load("features/checkin/pending.ts", { zustand });
    const { trackCheckin } = reload();
    const date = "2026-12-20";
    trackCheckin("a", date, "a".repeat(20));
    trackCheckin("b", date, "b".repeat(20));
    trackCheckin("a", date, "c".repeat(20));
    const restored = reload();
    assert.deepEqual(restored.usePending.getState().rows, [
      { uid: "b", day: date, token: "b".repeat(20) },
      { uid: "a", day: date, token: "c".repeat(20) },
    ]);
    restored.update([]);
    assert.equal(storage.size, 0);
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  }
});
