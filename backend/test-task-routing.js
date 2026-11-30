import assert from "node:assert/strict";
import { PROVIDER_REGISTRY, resetProviderStates, routeCompletion } from "./ai-provider-router.js";
import { interpretUserInput } from "./interpretation-orchestrator.js";
import { convertAndImproveTranscript } from "./conversational-checkin.js";
import { budgetFor } from "./ai-capacity.js";

for (const provider of PROVIDER_REGISTRY) process.env[provider.keyEnv] = "local-test";
for (const task of ["REPORT", "CHECKIN", "TRANSCRIPT", "INSIGHTS", "ASSISTANT"]) delete process.env["AI_" + task + "_PROVIDERS"];
const originalFetch = globalThis.fetch;
const calls = [];
const completion = async (task, options = {}) => routeCompletion({
  task, messages: [{ role: "user", content: "Synthetic case" }], ...options,
});
delete process.env.AI_HEALTH_PROVIDERS;
let answer;
globalThis.fetch = async (url) => {
  const id = PROVIDER_REGISTRY.find((p) => p.baseUrl === url)?.id;
  calls.push(id);
  const result = answer(id);
  if (typeof result === "number") return new Response("", { status: result });
  const content = typeof result === "string" ? result : JSON.stringify(result);
  return Response.json(id === "cohere" ? { message: { content: [{ text: content }] } }
    : { choices: [{ message: { content } }] });
};
try {
  answer = (id) => id === "groq" ? 429 : "ok";
  assert.equal((await completion("checkin")).provider, "nvidia");
  assert.deepEqual(calls.splice(0), ["groq", "nvidia"]);
  answer = () => 503;
  assert.equal((await completion("report")).ok, false);
  assert.deepEqual(calls.splice(0), ["cohere", "requesty"]);

  resetProviderStates();
  answer = () => "ok";
  const admitted = await completion("insights", {
    reserveBudget: async ([bucket]) => bucket.id.startsWith("nvidia-"),
  });
  assert.equal(admitted.provider, "nvidia");
  assert.deepEqual(calls.splice(0), ["nvidia"]);
  assert.ok(budgetFor("groq", { messages: [] }, true)[0].limit < budgetFor("groq", { messages: [] }, false)[0].limit);

  process.env.AI_HEALTH_PROVIDERS = "cohere";
  assert.equal((await completion("checkin")).provider, "cohere");
  assert.deepEqual(calls.splice(0), ["cohere"]);
  delete process.env.AI_HEALTH_PROVIDERS;

  process.env.AI_GROQ_FAILURE_DOMAIN = process.env.AI_NVIDIA_FAILURE_DOMAIN = "test-shared";
  answer = (id) => id === "groq" ? 503 : "ok";
  await completion("checkin");
  assert.deepEqual(calls.splice(0), ["groq", "fluxrouter"]);
  delete process.env.AI_NVIDIA_FAILURE_DOMAIN;
  delete process.env.AI_GROQ_FAILURE_DOMAIN;

  answer = () => 503;
  resetProviderStates();
  assert.equal((await completion("assistant")).attempted.length, 4);
  assert.equal(new Set(calls).size, 4);
  calls.length = 0;
  answer = () => ({ extractedCheckin: { sleepHours: 7 }, explicitFacts: [{ field: "sleepHours", value: 7, sourceText: "I slept badly" }] });
  const result = await interpretUserInput("I slept badly");
  assert.equal(result.data.sleepHours, null);
  assert.equal(result.interpretation.explicitFacts.length, 0);
  assert.equal(result.interpretationSource.provider, "groq");

  answer = () => "I drank 30 glasses of water";
  const cleaned = await convertAndImproveTranscript("I drank 3 glasses of water", "en");
  assert.equal(cleaned.improvedText, "I drank 3 glasses of water");
  calls.length = 0;
  const urgent = "I have chest pain";
  assert.equal((await convertAndImproveTranscript(urgent)).improvedText, urgent);
  assert.equal((await interpretUserInput(urgent)).emergency, true);
  assert.deepEqual(calls, []);
  console.log("PASS task routing, document allowlist, cross-section borrowing, reserved budget, shared failures, attempt bound, interpretation evidence and transcript safety");
} finally {
  globalThis.fetch = originalFetch;
}
