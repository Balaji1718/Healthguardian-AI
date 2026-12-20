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
