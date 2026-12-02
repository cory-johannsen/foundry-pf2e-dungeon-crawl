import { nodeFetch } from "./node-fetch.mjs";
import { readEnvOrDotenv } from "./env.mjs";
import { usageMeta, headerValue } from "./providers/decision-meta.mjs";

const DEFAULT_TIMEOUT_MS = 30000;

/**
 * #910: the response schema is built per request from the vocabulary
 * actually sent -- `type`/`slug` are constrained to the (deduped) values
 * present in that call's own vocabulary (maneuvers, feat/class actions
 * and/or #915's NPC save abilities, #932's NPC movement abilities and
 * #933's NPC Strike-plus abilities, #934's NPC self-buffs/self-heals),
 * never a fixed list. `targetId` is nullable because self-effect
 * feat picks (stances, Rage, other one-action self-buffs -- #914) target
 * the actor itself. Foundry still
 * re-validates every pick against the exact vocabulary entries it sent.
 */
function buildSchema(vocabulary) {
  const types = [...new Set(vocabulary.map((v) => v.type))];
  const slugs = [...new Set(vocabulary.map((v) => v.slug))];
  return {
    type: "object",
    properties: {
      picks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: types },
            slug: { type: "string", enum: slugs },
            targetId: { type: ["string", "null"] },
            rationale: { type: "string", description: "One short sentence explaining the pick." },
          },
          required: ["type", "slug", "targetId", "rationale"],
        },
      },
    },
    required: ["picks"],
  };
}

function userMessageContent(context, vocabulary) {
  return `You are proposing tactical options (combat maneuvers, feat/class actions and monster special abilities, movement and Strike-based abilities, self-buffs and self-heals) for an AI-controlled combatant's turn in a Pathfinder 2e combat. Pick a tactically sensible subset of the vocabulary below (zero or more) — never propose anything not listed in it.\n\nEntries with type "feat" are the combatant's own feats/class actions. kind "selfEffect" entries (stances, Rage and other self-buffs) apply a lasting effect to the combatant itself (send targetId null): each one's effectSummary says what the effect does (e.g. "+attack, +damage dice", "resist fire", "temp HP"), its durationLabel how long it lasts, and its frequencyLabel (when not null) how often it can be used — choose a buff by what it does for this fight, prefer raising a stance or buff early in the round when a fight is on, and remember only one stance can be active at a time. A selfEffect feat whose effect needs a choice (Hunt Runelord's school, Intensified Element Stance's element) is offered as separate entries per legal choice with slug <feat>:<choice> -- pick the one whose choice fits this fight; an effectSummary naming a downside (Come and Get Me makes the combatant Off-Guard) is a real cost to weigh. Unfazed Assessment (a targetedSelfEffect) rolls a Perception check against the target's Will DC and does nothing on a failure. kind "composite" entries (Sudden Charge, Lunge, Twin Feint) are Strike-based actions against the listed targetId. kind "targetedSelfEffect" entries (Hunt Prey, Devise a Stratagem, Smite, Duelist's Challenge, Size Up, ...) mark the listed targetId as the combatant's chosen foe (send that targetId): Hunt Prey makes it the ranger's prey for the rest of the fight (only one prey at a time), Devise a Stratagem is offered as separate entries per mode (slug devise-a-stratagem:attack, :skill, :defensive) -- attack rolls a d20 that replaces the combatant's next Strike roll against it this round, skill gives +1 to the next Intelligence/Wisdom/Charisma skill or Perception check against it (e.g. Demoralize), defensive gives +1 AC and saves against its effects, and skill and defensive forbid Striking that creature until the combatant's next turn, so choose them only when the combatant will not Strike it; for the others, effectSummary says what the mark does -- "vs <name>" applies to the combatant's own rolls against the marked creature, "vs <name>'s actions" to that creature's rolls against the combatant, "vs others" is a penalty against every other creature (e.g. Duelist's Challenge's damage penalty) -- with its duration in parentheses. Pick one only when the combatant will go on to attack or act against that creature, and weigh any "vs others" penalty. kind "targetedAction" entries (Intimidating Strike, Vicious Evisceration, Resounding Blow, Unbalancing Finisher, Instant Opening, ...) are feats used against the listed targetId (send that targetId): effectSummary says what it does -- "Strike <name>; hit+damage: <condition>" is a Strike (it counts toward the multiple attack penalty) whose condition lands only if it hits and deals damage (a stronger "crit:" one on a critical hit); "<name> off-guard to your attacks" makes that creature off-guard against the combatant's own attacks only, so use it before attacking that creature. An entry marked "finisher" spends the combatant's panache and allows no further attacks this turn -- use it as the turn's last attack. Entries with type "npcAbility" are the combatant's own monster special abilities -- a saving throw that inflicts conditions (frightened, stunned, ...) on every creature in affectedIds: summary gives the save, DC, area and what each outcome does. An area entry has targetId null (send null); a single-target entry names its targetId. Prefer one that affects several enemies or lands a strong condition. Entries with type "npcMove" are the combatant's own monster movement abilities (Gallop, Swift Leap, Swoop, Phase Jump, ...): summary says how far it moves and how (Stride/Fly/Swim/Leap, or a teleport), relative to the listed targetId -- "toward", "away from", "next to", or "to <target>, Strike, then away" -- whether it ends in a Strike, and whether the movement can trigger reactions (a teleport, or "no reactions", never does). One pick per (slug, targetId) offers every listed way of using that ability against that target. Prefer one that reaches an enemy a plain Stride can't, or escapes melee without provoking. Entries with type "npcStrike" are the combatant's own Strike-based monster abilities (Death Roll, Constrict, Gnaw, Lunging Bite, Broad Swipe, Wide Swing, Mangling Rend, Hurl Net, Rend, ...): summary says which Strike(s) against which targets, any bonus or rider, and how it counts toward the multiple attack penalty ("counts as 2 attacks", "not an attack"). An entry with several targetIds hits all of them -- send its targetId (the first). Grab follow-ups only appear while the combatant really holds that creature; Rend only right after two hits on the same target. Prefer one that hits several enemies, lands a strong rider, or deals damage without a further attack penalty. Entries with type "npcSelf" are the combatant's own monster self-buffs and self-heals (Form a Phalanx, Reef Armor, Thesis Shield, Feed on Fear, Self-Repair, ...) and, apart from the ally buffs described below, affect only the combatant itself (send targetId null): a self-buff's summary says what its effect does and how long it lasts -- raise it when it helps this fight and isn't wasted (a +AC buff before enemies attack, not at the end of a turn that won't be attacked); a self-heal's summary gives the healing and the combatant's current HP percentage -- prefer it the more hurt the combatant is. An npcSelf entry with family "allyEffectArea" buffs the allies named in its summary and affectedIds (send targetId null); one with family "allyEffectSingle" buffs the one ally in its targetId (send that targetId) -- use them when those allies are about to fight and the buff isn't wasted. An npcSelf entry whose summary says it devours a corpse (Consume Flesh, Feed) names that corpse's token in its targetId (send that targetId): use it when the heal is worth it or the buff helps this fight; each corpse can be used only once by that ability. An npcSelf entry with family "prose" is a hand-modeled ability (Go Dark, Belly Grease, Conjure Storm, ...; send targetId null): its mode "on" starts it and its mode "off" ends a state it started (relight, end the storm) -- raise it when the summary helps this fight, and prefer ground or storm zones when enemies will have to cross them and never when they would hamper allies; do not end one that is working. Entries with type "npcSummon" summon (or conjure) something for the combatant: summary says what appears and how long it lasts -- a summoned creature acts only when its summoner spends an action to command it, so summoning is worth it early in a fight and when the combatant will have actions left to command it (send targetId null). Entries with type "commandMinion" spend one action to command the named live minion(s), which then take two actions of their own; use them when the minion is in a position to act. Entries with type "dismissSummon" end the combatant's own summon for free -- rarely worth it unless a replacement is coming. Respect each entry's action cost.\n\nContext:\n${JSON.stringify(context, null, 2)}\n\nVocabulary (every legal (type, slug, targetId) option this turn):\n${JSON.stringify(vocabulary, null, 2)}`;
}

/**
 * #909: the reasoning-model stage of the maneuver pipeline — always
 * litellm (never provider-selectable, mirroring customization-generator.mjs:
 * this needs genuine structured generation over a variable-shaped
 * vocabulary, not a fixed single choice, so Laya's typed choice/score/bool
 * questions don't fit here any more than they fit flavor-customization).
 * Foundry is the authoritative validator of the returned picks against the
 * vocabulary it sent (see scripts/agent-candidates.mjs's
 * buildManeuverCandidates) — this function trusts the schema and the
 * model's own restraint, nothing more.
 */
export async function generateCombatCandidates(context, vocabulary, opts) {
  return (await generateCombatCandidatesWithMeta(context, vocabulary, opts)).result;
}

/**
 * #1009: same call, but also returns `meta` (provider/model/tier, rounded
 * server latency, and usage/cost when litellm reports them) for the GM-only
 * candidate-stage details. Any thrown error carries `err.meta` (provider +
 * latency) so the 502 body can include it.
 */
export async function generateCombatCandidatesWithMeta(
  context,
  vocabulary,
  {
    baseUrl = readEnvOrDotenv("LITELLM_BASE_URL") ?? "http://litellm:4000/v1",
    apiKey = readEnvOrDotenv("LITELLM_API_KEY"),
    timeoutMs = Number(readEnvOrDotenv("LITELLM_COMBAT_CANDIDATES_TIMEOUT_MS")) || DEFAULT_TIMEOUT_MS,
    fetchImpl = nodeFetch,
  } = {},
) {
  const startedAt = performance.now();
  try {
    return await run();
  } catch (err) {
    if (err && typeof err === "object") err.meta = { provider: "litellm", serverMs: Math.round(performance.now() - startedAt) };
    throw err;
  }

  async function run() {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "reasoning",
      messages: [{ role: "user", content: userMessageContent(context, vocabulary) }],
      tools: [
        {
          type: "function",
          function: {
            name: "propose_candidates",
            description: "Propose a tactically sensible subset of the offered maneuver/feat/monster-ability/movement/Strike-ability/self-buff vocabulary.",
            parameters: buildSchema(vocabulary),
          },
        },
      ],
      tool_choice: { type: "function", function: { name: "propose_candidates" } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`candidate-generator: request failed (${res.status}): ${errBody}`);
  }

  const payload = await res.json();
  const rawArguments = payload.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!rawArguments) throw new Error("candidate-generator: no propose_candidates tool call in response");
  let result;
  try {
    result = JSON.parse(rawArguments);
  } catch (err) {
    throw new Error(`candidate-generator: tool call arguments were not valid JSON: ${err.message}`);
  }
  return {
    result,
    meta: {
      provider: "litellm",
      model: "reasoning",
      tier: "reasoning",
      serverMs: Math.round(performance.now() - startedAt),
      ...usageMeta(payload.usage, { fallbackCost: headerValue(res.headers, "x-litellm-response-cost") }),
    },
  };
  }
}
