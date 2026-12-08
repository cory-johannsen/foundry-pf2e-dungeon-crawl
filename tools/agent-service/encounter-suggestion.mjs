import { nodeFetch } from "./node-fetch.mjs";
import { readEnvOrDotenv } from "./env.mjs";

const DEFAULT_TIMEOUT_MS = 300000;

// #1719: tier is always "fast" (short classification of a short text).
const MODEL_TIER = "fast";

const reasoned = (valueSchema) => ({
  type: "object",
  properties: { value: valueSchema, reason: { type: "string" } },
  required: ["value", "reason"],
});

// Deliberately has no field for naming creatures or setting loot: the service
// only hints at generator parameters, the builder's budget decides the roster.
const SCHEMA = {
  type: "object",
  properties: {
    traits: { type: "array", items: reasoned({ type: "string" }) },
    excludeTraits: { type: "array", items: reasoned({ type: "string" }) },
    environments: { type: "array", items: reasoned({ type: "string" }) },
    boss: { anyOf: [reasoned({ type: "boolean" }), { type: "null" }] },
    difficulty: {
      anyOf: [reasoned({ type: "string", enum: ["trivial", "low", "moderate", "severe", "extreme"] }), { type: "null" }],
    },
  },
  required: ["traits", "excludeTraits", "environments", "boss", "difficulty"],
};

const TOOL_DESCRIPTION =
  "Suggest Pathfinder 2e encounter generator parameters for a journal entry: only creature traits to include, creature traits to exclude, environments, whether it is a boss encounter, and a difficulty (trivial, low, moderate, severe or extreme) that fit the description. Give each a one-line reason. Omit anything the text does not support (use empty lists or null). Never name specific creatures and never mention loot.";

async function request(text, { baseUrl, apiKey, timeoutMs, fetchImpl }) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: MODEL_TIER,
      messages: [
        {
          role: "user",
          content: `Suggest encounter parameters for this journal entry.\n\n${text}`,
        },
      ],
      tools: [
        { type: "function", function: { name: "suggest_encounter", description: TOOL_DESCRIPTION, parameters: SCHEMA } },
      ],
      tool_choice: { type: "function", function: { name: "suggest_encounter" } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`encounter-suggestion: request failed (${res.status}): ${errBody}`);
  }

  const payload = await res.json();
  const rawArguments = payload.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!rawArguments) throw new Error("encounter-suggestion: no suggest_encounter tool call in response");
  try {
    return JSON.parse(rawArguments);
  } catch (err) {
    throw new Error(`encounter-suggestion: tool call arguments were not valid JSON: ${err.message}`);
  }
}

/** Always talks to the litellm sidecar (never resolveProvider()), like
 * generateCustomization: Laya cannot do free text. */
export async function suggestEncounter(
  text,
  {
    baseUrl = readEnvOrDotenv("LITELLM_BASE_URL") ?? "http://litellm:4000/v1",
    apiKey = readEnvOrDotenv("LITELLM_API_KEY"),
    timeoutMs = Number(readEnvOrDotenv("LITELLM_TIMEOUT_MS")) || DEFAULT_TIMEOUT_MS,
    fetchImpl = nodeFetch,
  } = {},
) {
  return request(text, { baseUrl, apiKey, timeoutMs, fetchImpl });
}
