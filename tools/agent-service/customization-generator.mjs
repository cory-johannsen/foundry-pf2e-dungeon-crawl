import { nodeFetch } from "./node-fetch.mjs";
import { readEnvOrDotenv } from "./env.mjs";
import { selectCustomizationTier } from "./tier-selection.mjs";

const DEFAULT_TIMEOUT_MS = 300000;

// #615: the effect keys a narrative room may name. A PINNED COPY of `NARRATIVE_EFFECT_KEYS` in scripts/narrative-room-effects.mjs (the image holds only this
// directory, so it cannot import it); tests/agent-service-narrative-effect.test.mjs fails if the two differ. The module validates whatever comes back.
const NARRATIVE_EFFECT_ENUM = ["treasure", "friendly_aid", "ready_foraging", "exhaustion"];

const SCHEMAS = {
  trap: {
    type: "object",
    properties: {
      name: { type: "string" },
      description: { type: "string" },
    },
    required: ["name", "description"],
  },
  skill_challenge: {
    type: "object",
    properties: {
      name: { type: "string" },
      summary: { type: "string" },
      playerDescription: { type: "string" },
      skillFlavor: { type: "object", additionalProperties: { type: "string" } },
    },
    required: ["name", "summary", "skillFlavor"],
  },
  puzzle: {
    type: "object",
    properties: {
      name: { type: "string" },
      summary: { type: "string" },
      playerDescription: { type: "string" },
      stageFlavor: { type: "object", additionalProperties: { type: "string" } },
    },
    required: ["name", "summary", "playerDescription", "stageFlavor"],
  },
  narrative: {
    type: "object",
    properties: {
      name: { type: "string" },
      summary: { type: "string" },
      playerDescription: { type: "string" },
      revealText: { type: "string" },
      npcName: { type: "string" },
      npcHook: { type: "string" },
      options: {
        type: "array",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            consequence: { type: "string" },
            effect: { type: "string", enum: NARRATIVE_EFFECT_ENUM },
          },
          required: ["label", "consequence"],
        },
        minItems: 2,
        maxItems: 2,
      },
      suggestedObjective: { type: "string" },
      effect: { type: "string", enum: NARRATIVE_EFFECT_ENUM },
    },
    required: ["name", "summary"],
  },
  treasure: {
    type: "object",
    properties: {
      name: { type: "string" },
      summary: { type: "string" },
    },
    required: ["name", "summary"],
  },
};

// Per-kind tool descriptions. Defaults to a generic sentence; "narrative"
// overrides it with the archetype→field guidance that
// tools/agent-loop/mcp-server.mjs's retired submit_narrative_customization
// tool spelled out explicitly (see its description there). The narrative
// schema lists revealText/npcName/npcHook/options/suggestedObjective as
// siblings with no schema-level conditional gating — without this text the
// model has no way to know which archetype implies which optional field.
const PLAYER_DESCRIPTION_GUIDE =
  "playerDescription: 2-4 sentences describing what the party sees on arriving; player-visible only; never mention DCs, skills, successes, or solutions.";

const TOOL_DESCRIPTIONS = {
  skill_challenge: `Write flavor text for a Pathfinder 2e dungeon skill challenge. Never invent mechanics — only name/summary/skillFlavor/playerDescription. ${PLAYER_DESCRIPTION_GUIDE}`,
  narrative:
    'Write flavor text for a Pathfinder 2e dungeon narrative room. Invent no mechanics of your own: the only mechanics you may name are the listed effect keys (treasure, friendly_aid, ready_foraging, exhaustion), as follows. ' + PLAYER_DESCRIPTION_GUIDE + ' Only supply the fields matching this entry\'s own archetype: "lore" wants revealText; "ally" wants npcName and npcHook, and sets effect to friendly_aid; "choice" wants exactly 2 options (each with a label and a consequence), and gives exactly one option an effect that is a reward (treasure, friendly_aid or ready_foraging) and the other option the effect exhaustion, so the consequence text matches its effect; "goal" wants suggestedObjective. "lore" and "goal" set no effect. name/summary always apply.',
};

function toolDescription(kind) {
  return (
    TOOL_DESCRIPTIONS[kind] ??
    `Write flavor text for a Pathfinder 2e dungeon ${kind.replace("_", " ")}. Never invent mechanics — only name/description/summary/flavor text.`
  );
}

// #903: the only values of `context.timeOfDay` that may influence the prompt.
// Anything else (an old module omits the key; a hostile client may send any
// string) is dropped before the context is dumped, so no client text reaches
// the instruction wording.
const TIME_OF_DAY_PHASES = new Set(["dawn", "day", "dusk", "night"]);

function userMessageContent(kind, context) {
  const { timeOfDay, ...rest } = context ?? {};
  const phase = typeof timeOfDay === "string" && TIME_OF_DAY_PHASES.has(timeOfDay) ? timeOfDay : null;
  const dumped = phase ? { ...rest, timeOfDay: phase } : rest;
  const timeSentence = phase
    ? `\n\nIt is currently ${phase} in the world; make narrative, room flavor, objectives and setpieces fit that hour.`
    : "";
  return `Write fitting flavor text for this ${kind.replace("_", " ")}, matching its mechanical context. Only fill fields that make sense for this entry.${timeSentence}\n\n${JSON.stringify(dumped, null, 2)}`;
}

async function generateWithLiteLLM(kind, context, schema, { baseUrl, apiKey, timeoutMs, fetchImpl }) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: selectCustomizationTier(kind),
      messages: [{ role: "user", content: userMessageContent(kind, context) }],
      tools: [
        {
          type: "function",
          function: { name: "customize", description: toolDescription(kind), parameters: schema },
        },
      ],
      tool_choice: { type: "function", function: { name: "customize" } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`customization-generator: request failed (${res.status}): ${errBody}`);
  }

  const payload = await res.json();
  const rawArguments = payload.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!rawArguments) throw new Error("customization-generator: no customize tool call in response");
  try {
    return JSON.parse(rawArguments);
  } catch (err) {
    throw new Error(`customization-generator: tool call arguments were not valid JSON: ${err.message}`);
  }
}

/** Never changes gameplay values — only name/description/summary/flavor
 * text, mirroring the field-scoping rules tools/agent-loop/mcp-server.mjs's
 * submit_*_customization tools already enforced. `kind` selects which of
 * the five schemas is offered; the model can only fill fields real for
 * that kind.
 *
 * Always talks to the litellm sidecar over its OpenAI-compatible
 * chat-completions route, with per-kind tier selection (see
 * tier-selection.mjs) picking which model litellm routes to — this module
 * still never goes through resolveProvider()/providers/index.mjs itself,
 * because Laya cannot generate free text and must remain unreachable from
 * this route under any configuration. */
export async function generateCustomization(
  kind,
  context,
  {
    baseUrl = readEnvOrDotenv("LITELLM_BASE_URL") ?? "http://litellm:4000/v1",
    apiKey = readEnvOrDotenv("LITELLM_API_KEY"),
    timeoutMs = Number(readEnvOrDotenv("LITELLM_TIMEOUT_MS")) || DEFAULT_TIMEOUT_MS,
    fetchImpl = nodeFetch,
  } = {},
) {
  const schema = SCHEMAS[kind];
  if (!schema) throw new Error(`customization-generator: unknown kind "${kind}"`);
  return generateWithLiteLLM(kind, context, schema, { baseUrl, apiKey, timeoutMs, fetchImpl });
}
