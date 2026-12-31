import dotenv from "dotenv";
import path from "node:path";
import { budgetFor } from "./ai-capacity.js";
import { getQualifiedProviderAllowlist } from "./consent-guard.js";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
if (process.env.NODE_ENV !== "test") {
  dotenv.config({ path: path.resolve(__dirname, ".env") });
}

/**
 * Phase 8 Multi-Provider Quota-Aware AI Router for HealthGuardian AI.
 *
 * Supported Providers:
 * OpenAI, OpenRouter, Groq, NVIDIA NIM, Requesty, FluxRouter, Z.ai, Mistral, SambaNova,
 * Cohere and Cerebras, with a local fallback when no provider succeeds.
 */

export const PROVIDER_COOLDOWN_MS = Number(process.env.PROVIDER_COOLDOWN_MS) || 60_000;
export const DEFAULT_TIMEOUT_MS = Number(process.env.PROVIDER_TIMEOUT_MS) || 20_000;
export const MAX_RETRIES_PER_PROVIDER = 1; // 1 retry = max 2 attempts per provider

export const PROVIDER_REGISTRY = [
  {
    id: "openai",
    displayName: "OpenAI",
    keyEnv: "OPENAI_API_KEY",
    modelEnv: "OPENAI_MODEL",
    baseUrl: "https://api.openai.com/v1/chat/completions",
    defaultModel: "gpt-4o-mini",
    priority: 1,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "openrouter",
    displayName: "OpenRouter",
    keyEnv: "OPENROUTER_API_KEY",
    modelEnv: "OPENROUTER_MODEL",
    baseUrl: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "openrouter/free",
    priority: 2,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "groq",
    displayName: "Groq",
    keyEnv: "GROQ_API_KEY",
    modelEnv: "GROQ_MODEL",
    baseUrl: "https://api.groq.com/openai/v1/chat/completions",
    defaultModel: "openai/gpt-oss-120b",
    priority: 2,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "nvidia",
    displayName: "NVIDIA NIM",
    keyEnv: "NVIDIA_API_KEY",
    modelEnv: "NVIDIA_MODEL",
    baseUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    defaultModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
    priority: 3,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "requesty",
    displayName: "Requesty",
    keyEnv: "REQUESTY_API_KEY",
    modelEnv: "REQUESTY_MODEL",
    baseUrl: "https://router.requesty.ai/v1/chat/completions",
    defaultModel: "novita/ling-3.1-flash",
    priority: 3,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: false, // Native JSON mode is unavailable; validated prompt JSON below.
  },
  {
    id: "fluxrouter",
    displayName: "FluxRouter",
    keyEnv: "FLUXROUTER_API_KEY",
    modelEnv: "FLUXROUTER_MODEL",
    baseUrl: "https://api.fluxrouter.ai/v1/chat/completions",
    defaultModel: "flux-fast",
    priority: 3,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "zai",
    displayName: "Z.ai",
    keyEnv: "ZAI_API_KEY",
    modelEnv: "ZAI_MODEL",
    baseUrl: "https://api.z.ai/api/paas/v4/chat/completions",
    defaultModel: "glm-4.7-flash",
    priority: 3,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "mistral",
    displayName: "Mistral AI",
    keyEnv: "MISTRAL_API_KEY",
    modelEnv: "MISTRAL_MODEL",
    baseUrl: "https://api.mistral.ai/v1/chat/completions",
    defaultModel: "mistral-small-latest",
    priority: 4,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "sambanova",
    displayName: "SambaNova",
    keyEnv: "SAMBANOVA_API_KEY",
    modelEnv: "SAMBANOVA_MODEL",
    baseUrl: "https://api.sambanova.ai/v1/chat/completions",
    defaultModel: "Meta-Llama-3.3-70B-Instruct",
    priority: 5,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "cohere",
    displayName: "Cohere",
    keyEnv: "COHERE_API_KEY",
    modelEnv: "COHERE_MODEL",
    baseUrl: "https://api.cohere.com/v2/chat",
    defaultModel: "command-r-plus-08-2024",
    priority: 6,
    format: "cohere",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
  {
    id: "cerebras",
    displayName: "Cerebras",
    keyEnv: "CEREBRAS_API_KEY",
    modelEnv: "CEREBRAS_MODEL",
    baseUrl: "https://api.cerebras.ai/v1/chat/completions",
    defaultModel: "gpt-oss-120b",
    priority: 7,
    format: "openai",
    supportsToolCalling: true,
    supportsStructuredOutput: true,
  },
];

// In-memory provider state tracking (cooldown, failures, quota)
const providerStates = new Map();

function getInitialState(providerId) {
  return {
    providerId,
    inFlight: 0,
    failures: 0,
    consecutiveFailures: 0,
    lastFailureAt: null,
    cooldownUntil: 0,
    lastStatusCode: null,
    lastError: null,
    successCount: 0,
    requestCount: 0,
    quotaFailuresToday: 0,
    lastLatencyMs: 0,
  };
}

export function getProviderState(providerId) {
  if (!providerStates.has(providerId)) {
    providerStates.set(providerId, getInitialState(providerId));
  }
  return providerStates.get(providerId);
}

export function resetProviderStates() {
  providerStates.clear();
}

export function getProviderConfig(provider) {
  const apiKey = process.env[provider.keyEnv];
  const configuredModel = process.env[provider.modelEnv];
  return {
    ...provider,
    apiKey: apiKey ? apiKey.trim() : undefined,
    model: configuredModel ? configuredModel.trim() : provider.defaultModel,
    isConfigured: Boolean(apiKey && apiKey.trim().length > 0),
  };
}

export function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

export function isQuotaStatus(status, responseBody = "") {
  if (status === 402) return true;
  if (status === 429) return true;
  const lower = String(responseBody).toLowerCase();
  return (
    lower.includes("quota") ||
    lower.includes("credit") ||
    lower.includes("rate limit") ||
    lower.includes("resource_exhausted")
  );
}

/**
 * Adapter building request body for each provider format.
 */
function usesPromptJson(provider, model) {
  return provider.id === "requesty" && model === "novita/ling-3.1-flash";
}

function buildRequestBody(provider, request, model) {
  if (provider.format === "cohere") {
    return {
      model,
      messages: request.messages.map((m) => ({
        role: m.role === "system" ? "system" : m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
      temperature: request.temperature ?? 0.3,
      max_tokens: request.maxTokens ?? 900,
      ...(request.json ? { response_format: { type: "json_object" } } : {}),
    };
  }

  // Ling's free endpoint rejects response_format. Request JSON via the prompt
  // and validate the result before allowing it back into the application.
  const promptJson = usesPromptJson(provider, model);
  let messages = request.messages;
  if (promptJson && request.json) {
    const instruction = "Return only one valid JSON object. Do not use Markdown fences or commentary.\n";
    messages = messages[0]?.role === "system"
      ? [{ ...messages[0], content: instruction + messages[0].content }, ...messages.slice(1)]
      : [{ role: "system", content: instruction }, ...messages];
  }

  // Standard OpenAI-compatible format.
  return {
    model,
    messages,
    temperature: request.temperature ?? 0.3,
    max_tokens: request.maxTokens ?? 900,
    // Keep Nemotron's reasoning from consuming the app's small response budget.
    ...(provider.id === "nvidia" && model === provider.defaultModel
      ? { chat_template_kwargs: { enable_thinking: false } }
      : {}),
    ...(provider.id === "zai" && model === "glm-4.7-flash"
      ? { thinking: { type: "disabled" } }
      : {}),
    ...(promptJson ? { reasoning_effort: "none" } : {}),
    ...(request.json && !promptJson ? { response_format: { type: "json_object" } } : {}),
  };
}

/**
 * Adapter parsing response body from each provider format into standard internal response.
 */
function parseResponseBody(provider, data) {
  if (provider.format === "cohere") {
    const text =
      data?.message?.content?.[0]?.text ??
      data?.text ??
      data?.choices?.[0]?.message?.content ??
      null;
    return {
      content: typeof text === "string" ? text : null,
      usage: {
        inputTokens: data?.usage?.tokens?.input_tokens ?? data?.usage?.prompt_tokens,
        outputTokens: data?.usage?.tokens?.output_tokens ?? data?.usage?.completion_tokens,
      },
    };
  }

  // Standard OpenAI-compatible response
  const content = data?.choices?.[0]?.message?.content ?? null;
  return {
    content: typeof content === "string" ? content : null,
    usage: {
      inputTokens: data?.usage?.prompt_tokens,
      outputTokens: data?.usage?.completion_tokens,
    },
  };
}

/**
 * Execute a request to a single provider with timeout, retry, and cooldown tracking.
 */
export async function callProvider(provider, request) {
  const effectiveAllowlist =
    request?._mockRouterTest === true && Array.isArray(request?._mockAllowlist)
      ? request._mockAllowlist.map((p) => String(p).toLowerCase())
      : getQualifiedProviderAllowlist();
  if (!effectiveAllowlist.includes(String(provider?.id || "").toLowerCase())) {
    return {
      ok: false,
      error: "Provider not qualified under OAD-004.",
      status: 503,
      retryable: false,
    };
  }
  const config = getProviderConfig(provider);
  const state = getProviderState(provider.id);
  state.requestCount += 1;

  if (!config.apiKey) {
    return {
      ok: false,
      error: `${provider.displayName}: not configured`,
      retryable: false,
      quotaRelated: false,
    };
  }

  // Check if provider is currently in cooldown
  const now = Date.now();
  if (state.cooldownUntil > now) {
    const remainingSec = Math.ceil((state.cooldownUntil - now) / 1000);
    return {
      ok: false,
      error: `${provider.displayName}: in cooldown for ${remainingSec}s`,
      retryable: false,
      quotaRelated: true,
    };
  }

  const maxAttempts = request.task ? 1 : 1 + MAX_RETRIES_PER_PROVIDER; // 1 initial attempt + 1 retry

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const remaining = (request.deadline ?? Infinity) - Date.now();
    if (remaining <= 0) break;
    const taskTimeout = request.task === "report" ? 18_000 : 10_000;
    const timeout = Math.min(config.timeoutMs || DEFAULT_TIMEOUT_MS, remaining, request.task ? taskTimeout : Infinity);
    const timer = setTimeout(() => controller.abort(), timeout);
    const t0 = Date.now();

    try {
      const body = buildRequestBody(provider, request, config.model);
      const headers = {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      };

      // Add custom headers if needed
      if (provider.id === "openrouter") {
        headers["HTTP-Referer"] = "https://healthguardian.ai";
        headers["X-Title"] = "HealthGuardian AI";
      }

      const response = await fetch(config.baseUrl, {
        method: "POST",
        signal: controller.signal,
        headers,
        body: JSON.stringify(body),
      });

      state.lastLatencyMs = Date.now() - t0;
      state.lastStatusCode = response.status;

      if (!response.ok) {
        let errBodyText = "";
        try {
          errBodyText = await response.text();
        } catch {
          // ignore
        }

        const isQuota = isQuotaStatus(response.status, errBodyText);
        const retryable = isRetryableStatus(response.status);

        state.failures += 1;
        state.consecutiveFailures += 1;
        state.lastFailureAt = Date.now();
        state.lastError = `HTTP ${response.status}`;

        if (isQuota) {
          state.quotaFailuresToday += 1;
          const retryAfter = response.headers?.get?.("retry-after");
          const waitMs = retryAfter && !Number.isFinite(Number(retryAfter))
            ? Date.parse(retryAfter) - Date.now() : Number(retryAfter) * 1000;
          state.cooldownUntil = Date.now() + Math.max(PROVIDER_COOLDOWN_MS, waitMs || 0);
          return {
            ok: false,
            error: `${provider.displayName}: HTTP ${response.status} (Quota/Rate Exceeded)`,
            status: response.status,
            retryable: false,
            quotaRelated: true,
          };
        }

        if ([401, 403, 404, 410].includes(response.status)) state.cooldownUntil = Date.now() + 15 * 60_000;
        if (retryable && attempt + 1 < maxAttempts) {
          continue; // Execute 1 single retry
        }

        return {
          ok: false,
          error: `${provider.displayName}: HTTP ${response.status}`,
          status: response.status,
          retryable,
          quotaRelated: false,
        };
      }

      const data = await response.json();
      const parsed = parseResponseBody(provider, data);
      let invalidJson = false;
      if (request.json && (request.task || usesPromptJson(provider, config.model))) {
        try {
          const value = JSON.parse(parsed.content);
          invalidJson = value === null || typeof value !== "object" || Array.isArray(value) || (request.acceptJson && !request.acceptJson(value));
        } catch {
          invalidJson = true;
        }
      }

      if (parsed.content === null || parsed.content.length === 0 || invalidJson) {
        state.failures += 1;
        state.consecutiveFailures += 1;
        state.lastFailureAt = Date.now();
        state.lastError = "malformed response";

        if (attempt + 1 < maxAttempts) continue;

        return {
          ok: false,
          error: `${provider.displayName}: malformed or empty response`,
          retryable: true,
          quotaRelated: false,
        };
      }

      // Success: reset consecutive failures, clear cooldown
      state.consecutiveFailures = 0;
      if (state.cooldownUntil <= t0) state.cooldownUntil = 0;
      state.successCount += 1;
      state.lastError = null;

      return {
        ok: true,
        content: parsed.content,
        model: typeof data.model === "string" ? data.model : config.model,
        usage: parsed.usage,
        provider: provider.id,
        elapsedMs: state.lastLatencyMs,
      };
    } catch (error) {
      state.lastLatencyMs = Date.now() - t0;
      const isTimeout = error?.name === "AbortError";
      const reason = isTimeout ? "timeout" : "network error";

      state.failures += 1;
      state.consecutiveFailures += 1;
      state.lastFailureAt = Date.now();
      state.lastError = reason;

      if (attempt + 1 < maxAttempts) continue; // retry once

      return {
        ok: false,
        error: `${provider.displayName}: ${reason}`,
        retryable: true,
        quotaRelated: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    error: `${provider.displayName}: unavailable after retry`,
    retryable: true,
    quotaRelated: false,
  };
}

/**
 * Sequential quota-aware router with provider cooldown and single-retry policy.
 */
const daily = ["groq", "nvidia"];
const records = ["cohere", "requesty"];
const shared = ["fluxrouter", "openrouter"];
const preferred = { checkin: daily, transcript: daily, assistant: ["nvidia", "groq"], report: records, insights: records };

function taskProviders(task) {
  const pair = preferred[task];
  if (!pair) return [];
  const order = [...new Set([...pair, ...shared.slice(0, 1), ...daily, ...records, ...shared])];
  const configured = process.env["AI_" + task.toUpperCase() + "_PROVIDERS"];
  const defaults = task === "report" ? pair : order;
  const ids = configured === undefined ? defaults : configured.split(",").map((id) => id.trim());
  const approved = process.env.AI_HEALTH_PROVIDERS?.split(",").map((id) => id.trim());
  return [...new Set(ids)]
    .filter((id) => approved === undefined || approved.includes(id))
    .map((id) => PROVIDER_REGISTRY.find((p) => p.id === id))
    .filter(Boolean);
}

export async function routeCompletion(request) {
  const startedAt = Date.now();
  const attempted = [];
  const unavailableDomains = new Set();
  let lastError = "No AI provider available.";

  // Fail closed when authoritative OAD-004 allowlist is empty
  const effectiveAllowlist =
    request?._mockRouterTest === true && Array.isArray(request?._mockAllowlist)
      ? request._mockAllowlist
      : getQualifiedProviderAllowlist();
  if (!Array.isArray(effectiveAllowlist) || effectiveAllowlist.length === 0) {
    return {
      ok: false,
      content: null,
      provider: null,
      model: null,
      attempted,
      fallback: true,
      error: "No qualified external AI provider is enabled.",
    };
  }
  const allowlist = new Set(effectiveAllowlist.map((p) => String(p).toLowerCase()));
  const sortedProviders = (
    request.task ? taskProviders(request.task) : [...PROVIDER_REGISTRY].sort((a, b) => a.priority - b.priority)
  ).filter((p) => allowlist.has(p.id));

  if (sortedProviders.length === 0) {
    return {
      ok: false,
      content: null,
      provider: null,
      model: null,
      attempted,
      fallback: true,
      error: "No qualified external AI provider is enabled.",
    };
  }
  const deadline = request.task ? startedAt + (request.task === "report" ? 45_000 : 25_000) : Infinity;

  for (const provider of sortedProviders) {
    const config = getProviderConfig(provider);
    if (!config.isConfigured) continue;

    const state = getProviderState(provider.id);
    // If in cooldown, skip this provider to save latency and avoid repeated quota errors
    if (state.cooldownUntil > Date.now()) {
      continue;
    }

    if (Date.now() >= deadline || (request.task && attempted.length >= 4)) break;
    const domain = process.env["AI_" + provider.id.toUpperCase() + "_FAILURE_DOMAIN"] || provider.id;
    if (request.task && unavailableDomains.has(domain)) continue;
    const borrowed = request.task && !preferred[request.task].includes(provider.id);
    if (request.task && state.inFlight >= (borrowed || request.task === "report" ? 1 : 2)) continue;
    state.inFlight++;
    let result;
    try {
      if (request.reserveBudget) {
        const buckets = budgetFor(provider.id, request, borrowed);
        const reserved = await request.reserveBudget(buckets, Math.min(5000, deadline - Date.now()));
        if (!reserved) continue;
      }
      if (Date.now() >= deadline) break;
      attempted.push(provider.id);
      result = await callProvider(provider, { ...request, deadline });
    } catch {
      lastError = "Provider budget unavailable.";
      break;
    } finally {
      state.inFlight--;
    }

    if (result.ok) {
      return {
        ok: true,
        content: result.content,
        provider: provider.id,
        model: result.model,
        attempted,
        fallbackOccurred: attempted.length > 1,
        elapsedMs: Date.now() - startedAt,
        usage: result.usage,
      };
    }

    lastError = result.error;
    if (result.quotaRelated || result.status >= 500 || state.lastError === "network error") {
      unavailableDomains.add(domain);
    }
    // If non-retryable and NOT quota related (e.g. fatal request format), we can advance or halt
    // For quota errors (result.quotaRelated = true), we proceed immediately to the next provider
  }

  return {
    ok: false,
    content: "",
    provider: null,
    attempted,
    fallbackOccurred: true,
    elapsedMs: Date.now() - startedAt,
    error: lastError,
  };
}

/**
 * Returns safe public availability and configuration state of all providers.
 * Secrets/keys are NEVER exposed.
 */
export function providerAvailability() {
  return PROVIDER_REGISTRY.map((provider) => {
    const config = getProviderConfig(provider);
    const state = getProviderState(provider.id);
    const inCooldown = state.cooldownUntil > Date.now();
    return {
      name: provider.id,
      displayName: provider.displayName,
      configured: config.isConfigured,
      model: config.model,
      priority: provider.priority,
      inCooldown,
      supportsToolCalling: provider.supportsToolCalling,
      supportsStructuredOutput: provider.supportsStructuredOutput,
    };
  });
}

/**
 * Returns safe operational health metrics for all providers without leaking secrets.
 */
export function getProviderHealth() {
  return PROVIDER_REGISTRY.map((provider) => {
    const config = getProviderConfig(provider);
    const state = getProviderState(provider.id);
    const now = Date.now();
    const inCooldown = state.cooldownUntil > now;
    const cooldownRemainingSec = inCooldown ? Math.ceil((state.cooldownUntil - now) / 1000) : 0;

    return {
      provider: provider.id,
      displayName: provider.displayName,
      configured: config.isConfigured,
      available: config.isConfigured && !inCooldown,
      inCooldown,
      cooldownRemainingSec,
      consecutiveFailures: state.consecutiveFailures,
      totalFailures: state.failures,
      successCount: state.successCount,
      requestCount: state.requestCount,
      lastStatusCode: state.lastStatusCode,
      lastLatencyMs: state.lastLatencyMs,
      lastError: state.lastError,
    };
  });
}

/**
 * Diagnostic test for a specific provider using a minimal harmless ping.
 */
export async function testProvider(providerId) {
  const allowlist = getQualifiedProviderAllowlist();
  if (!allowlist.includes(String(providerId).toLowerCase())) {
    return {
      provider: providerId,
      status: "DISABLED",
      validResponse: false,
      error: "Provider not qualified under OAD-004.",
    };
  }
  const provider = PROVIDER_REGISTRY.find((p) => p.id === providerId);
  if (!provider) throw new Error(`Unknown provider: ${providerId}`);

  const startedAt = Date.now();
  const result = await callProvider(provider, {
    messages: [{ role: "user", content: "Reply with the word OK." }],
    temperature: 0,
    maxTokens: 15,
  });

  let status = "ERROR";
  if (result.ok) status = "CONNECTED";
  else if (result.quotaRelated) status = "QUOTA";
  else if (result.status === 401 || result.error?.includes("401") || result.error?.includes("not configured")) {
    status = "AUTH_FAILED";
  }

  return {
    provider: provider.id,
    displayName: provider.displayName,
    model: getProviderConfig(provider).model,
    status,
    latencyMs: Date.now() - startedAt,
    validResponse: result.ok,
    error: result.ok ? undefined : result.error,
  };
}
