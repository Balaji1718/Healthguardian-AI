import assert from "node:assert/strict";
import {
  PROVIDER_REGISTRY,
  providerAvailability,
  resetProviderStates,
  routeCompletion,
} from "./ai-provider-router.js";

// Keep mocked tests independent of all locally configured credentials/models.
for (const provider of PROVIDER_REGISTRY) {
  delete process.env[provider.keyEnv];
  delete process.env[provider.modelEnv];
}
const originalFetch = globalThis.fetch;
const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});
const action = '{"action":"tool","tool":"getGoals","args":{}}';
const request = {
  messages: [{ role: "user", content: "Return a JSON action to read my goals." }],
  maxTokens: 256,
  json: true,
};

try {
  for (const id of ["requesty", "fluxrouter"]) {
    resetProviderStates();
    const provider = PROVIDER_REGISTRY.find((entry) => entry.id === id);
    process.env[provider.keyEnv] = `mock-${id}-key`;
    globalThis.fetch = async (url, options) => {
      assert.equal(url, provider.baseUrl);
      assert.equal(options.headers.authorization, `Bearer mock-${id}-key`);
      const body = JSON.parse(options.body);
      assert.equal(body.model, provider.defaultModel);
      assert.equal(body.max_tokens, 256);
      if (id === "requesty") {
        assert.equal(body.response_format, undefined);
        assert.equal(body.reasoning_effort, "none");
        assert.equal(body.messages[0].role, "system");
        assert.match(body.messages[0].content, /valid JSON object/);
      } else {
        assert.deepEqual(body.response_format, { type: "json_object" });
      }
      return response({ choices: [{ message: { content: action } }] });
    };
    const result = await routeCompletion(request);
    assert.equal(result.ok, true);
    assert.equal(result.provider, id);
    assert.equal(JSON.parse(result.content).tool, "getGoals");
    const config = providerAvailability().find((entry) => entry.name === id);
    assert.equal(config.configured, true);
    assert.equal(JSON.stringify(config).includes(`mock-${id}-key`), false);
    delete process.env[provider.keyEnv];
    console.log(`PASS: ${id} authentication, model, JSON routing and safe status`);
  }

  for (const status of [402, 429]) {
    resetProviderStates();
    process.env.REQUESTY_API_KEY = "mock-requesty-key";
    process.env.FLUXROUTER_API_KEY = "mock-fluxrouter-key";
    const calls = [];
    globalThis.fetch = async (url) => {
      const id = url.includes("requesty.ai") ? "requesty" : "fluxrouter";
      calls.push(id);
      return id === "requesty"
        ? response({ error: { message: "Quota exhausted" } }, status)
        : response({ choices: [{ message: { content: action } }] });
    };
    const result = await routeCompletion(request);
    assert.equal(result.provider, "fluxrouter");
    assert.equal(result.fallbackOccurred, true);
    assert.deepEqual(calls, ["requesty", "fluxrouter"]);
    await routeCompletion(request);
    assert.deepEqual(calls, ["requesty", "fluxrouter", "fluxrouter"]);
    console.log(`PASS: HTTP ${status} cools down Requesty and routes to FluxRouter`);
  }

  resetProviderStates();
  const malformedCalls = [];
  globalThis.fetch = async (url) => {
    const id = url.includes("requesty.ai") ? "requesty" : "fluxrouter";
    malformedCalls.push(id);
    return response({ choices: [{ message: { content: id === "requesty" ? "Not JSON" : action } }] });
  };
  const validFallback = await routeCompletion(request);
  assert.equal(validFallback.provider, "fluxrouter");
  assert.deepEqual(malformedCalls, ["requesty", "requesty", "fluxrouter"]);
  console.log("PASS: Invalid prompt JSON is retried once and falls back safely");
} finally {
  globalThis.fetch = originalFetch;
}
