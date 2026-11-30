import assert from "node:assert/strict";
import { PROVIDER_REGISTRY, getProviderState, resetProviderStates, routeCompletion } from "./ai-provider-router.js";

for (const provider of PROVIDER_REGISTRY) process.env[provider.keyEnv] = "synthetic-test";
delete process.env.AI_HEALTH_PROVIDERS;
for (const task of ["REPORT", "CHECKIN", "ASSISTANT"]) delete process.env["AI_" + task + "_PROVIDERS"];
const originalFetch = globalThis.fetch;
let active = 0;
let maximum = 0;
globalThis.fetch = async () => {
  active++;
  maximum = Math.max(maximum, active);
  await new Promise((resolve) => setTimeout(resolve, 15));
  active--;
  return Response.json({ choices: [{ message: { content: "ok" } }] });
};
try {
  resetProviderStates();
  const started = performance.now();
  const results = await Promise.all(Array.from({ length: 100 }, (_, index) => routeCompletion({
    task: index % 3 === 0 ? "report" : "checkin",
    messages: [{ role: "user", content: "Synthetic burst" }],
    reserveBudget: async () => true,
  })));
  assert.ok(maximum <= 12, "Provider admission must bound simultaneous dispatches");
  assert.ok(results.some((result) => result.ok));
  assert.ok(results.some((result) => !result.ok), "Excess demand must return a controlled fallback");
  assert.ok(results.every((result) => result.attempted.length <= 4));
  assert.ok(PROVIDER_REGISTRY.every((provider) => getProviderState(provider.id).inFlight === 0));
  console.log(JSON.stringify({ requests: results.length, succeeded: results.filter((r) => r.ok).length,
    fallback: results.filter((r) => !r.ok).length, maximumConcurrent: maximum, elapsedMs: Math.round(performance.now() - started) }));
} finally {
  globalThis.fetch = originalFetch;
}
