// Executes two fictional examples through the application's normal prompts and validators.
import { callProvider, getProviderConfig, PROVIDER_REGISTRY } from "./ai-provider-router.js";
import { interpretUserInput } from "./interpretation-orchestrator.js";
import { understandMedicalDocument } from "./document-understanding.js";

const ids = ["groq", "nvidia", "requesty", "cohere", "fluxrouter", "openrouter"];
const pages = [{ page: 1, confidence: 1, text: [
  "Test name       Result    Unit    Reference interval",
  "Serum Sodium    140       mmol/L  135 - 145",
  "Potassium       4.2       mmol/L  3.5 - 5.1",
].join("\n") }];

async function grade(id) {
  const provider = PROVIDER_REGISTRY.find((p) => p.id === id);
  if (!getProviderConfig(provider).isConfigured) return [{ provider: id, result: "unconfigured" }];
  let response;
  const completionRouter = async (request) => {
    response = await callProvider(provider, request);
    return response;
  };
  const rows = [];
  const record = (task, started, usedProvider, correct) => rows.push({
    provider: id, task, elapsedMs: Date.now() - started,
    result: !response?.ok ? response?.error : usedProvider !== id ? "local fallback" : correct ? "pass" : "quality miss",
    inputTokens: response?.usage?.inputTokens, outputTokens: response?.usage?.outputTokens,
  });
  let started = Date.now();
  const checkin = await interpretUserInput("I slept badly and drank 3 glasses of water.", "en", {}, { completionRouter });
  record("checkin", started, checkin.provider, checkin.data?.sleepHours == null && checkin.data?.waterGlasses === 3);

  started = Date.now();
  const report = await understandMedicalDocument(pages, {}, { completionRouter });
  const expected = [["sodium", 140], ["potassium", 4.2]];
  const correct = report.results.length === 2 && expected.every(([name, value]) => report.results.some((row) =>
    row.testName.toLowerCase().includes(name) && row.numericValue === value && row.unit.toLowerCase() === "mmol/l" &&
    row.groundingStatus?.resultValue === "source_supported"));
  record("report", started, report.provider, correct);
  return rows;
}

console.table((await Promise.all(ids.map(grade))).flat());
