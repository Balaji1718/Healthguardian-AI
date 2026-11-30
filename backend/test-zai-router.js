import assert from "node:assert/strict";
import {
  PROVIDER_REGISTRY,
  callProvider,
  providerAvailability,
  resetProviderStates,
  routeCompletion,
} from "./ai-provider-router.js";

// All requests are mocked; never use keys loaded from the local environment.
for (const provider of PROVIDER_REGISTRY) delete process.env[provider.keyEnv];
delete process.env.ZAI_MODEL;
process.env.ZAI_API_KEY = "mock-zai-key";
process.env.COHERE_API_KEY = "mock-cohere-key";
const originalFetch = globalThis.fetch;
const zai = PROVIDER_REGISTRY.find((provider) => provider.id === "zai");
const request = {
  messages: [{ role: "user", content: "Read my goals; return a JSON action." }],
  maxTokens: 256,
  json: true,
};
const reply = (content, status = 200) => new Response(JSON.stringify(content), {
  status,
  headers: { "content-type": "application/json" },
});

try {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.z.ai/api/paas/v4/chat/completions");
    assert.equal(options.headers.authorization, "Bearer mock-zai-key");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "glm-4.7-flash");
    assert.equal(body.max_tokens, 256);
    assert.deepEqual(body.thinking, { type: "disabled" });
    assert.deepEqual(body.response_format, { type: "json_object" });
    return reply({ choices: [{ message: { content: '{"action":"tool","tool":"getGoals","args":{}}' } }] });
  };
  const result = await routeCompletion(request);
  assert.equal(result.ok, true);
  assert.equal(result.provider, "zai");
  assert.equal(JSON.parse(result.content).tool, "getGoals");
  console.log("PASS: Z.ai authentication, free model, JSON settings and router selection");

  resetProviderStates();
  const calls = [];
  globalThis.fetch = async (url) => {
    const provider = url.includes("api.z.ai") ? "zai" : "cohere";
    calls.push(provider);
    return provider === "zai"
      ? reply({ error: { message: "Rate limit exceeded" } }, 429)
      : reply({ message: { content: [{ text: "Fallback OK" }] } });
  };
  const fallback = await routeCompletion(request);
  assert.equal(fallback.provider, "cohere");
  assert.equal(fallback.fallbackOccurred, true);
  assert.deepEqual(calls, ["zai", "cohere"]);
  const cooledDown = await callProvider(zai, request);
  assert.equal(cooledDown.ok, false);
  assert.equal(cooledDown.quotaRelated, true);
  assert.equal(calls.length, 2);
  console.log("PASS: Z.ai 429 triggers cooldown and fallback without repeated requests");

  const publicConfig = providerAvailability().find((provider) => provider.name === "zai");
  assert.equal(publicConfig.configured, true);
  assert.equal("apiKey" in publicConfig, false);
  assert.equal(JSON.stringify(publicConfig).includes("mock-zai-key"), false);
  console.log("PASS: Z.ai status exposes no API key");
} finally {
  globalThis.fetch = originalFetch;
}
