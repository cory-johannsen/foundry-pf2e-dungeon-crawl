/**
 * #1031: pure classification of a character's reaction feats, widening #962's
 * curated five with #961's Trigger/Effect grammar. No Foundry API surface.
 *
 *  - characterReactionGroup: which of the four world-setting groups (class,
 *    ancestry, archetype allowlist, general/skill) a feat belongs to.
 *  - classifyCharacterReaction: group gate -> cost text -> trigger/effect
 *    (reviewed override table first, then #961's grammar) -> closed-world
 *    Requirements -> executability. All-or-nothing: anything unparsed,
 *    unmodeled or unevaluable yields a `reason` and is never offered.
 *  - buildCharacterDerivedReactionDefs: registry-shaped defs for the offered
 *    reaction feats of a `character` actor, built fresh on each call.
 *
 * Executable today: `counterStrike` on #961's wired triggers, and the one new
 * shape `saveBonus` (a retroactive circumstance bonus to the actor's own
 * save) on `saveVsSpell`. The grammar recognizes more; the audit
 * (tools/audit-character-reactions.mjs) counts it, nothing else is offered.
 */
import { classifyReactionItem, WIRED_TRIGGERS, EXECUTABLE_SHAPES } from "./npc-reaction-triggers.mjs";
import { parseFeatRequirements } from "./marked-target-requirements.mjs";
import { STATEFUL_PREDICATE_TYPES } from "./feat-requirement-predicates.mjs";
import { FEAT_ACTION_CLASS_SET } from "./feat-action-shapes.mjs";
import { stripHtml } from "./npc-reaction-text.mjs";
import { ARCHETYPE_REACTION_ALLOWLIST, findCharacterReactionOverride } from "./character-reaction-overrides.mjs";

export const CHARACTER_REACTION_GROUPS = Object.freeze(["class", "ancestry", "archetype", "general-skill"]);

/** Setting key per group (world settings, Boolean, default true). */
export const CHARACTER_REACTION_SETTING_KEYS = Object.freeze({
  class: "characterReactionsClass",
  ancestry: "characterReactionsAncestry",
  archetype: "characterReactionsArchetype",
  "general-skill": "characterReactionsGeneralSkill",
});

/** Wired trigger kinds for characters: #961's, plus the save seam's. */
const CHARACTER_WIRED_TRIGGERS = new Set([...WIRED_TRIGGERS, "saveVsSpell"]);
const CHARACTER_EXECUTABLE_SHAPES = new Set([...EXECUTABLE_SHAPES.filter((s) => s !== "saveCondition" && s !== "useAbility"), "saveBonus"]);

function isExecutable(trigger, effect) {
  return CHARACTER_WIRED_TRIGGERS.has(trigger?.kind) && CHARACTER_EXECUTABLE_SHAPES.has(effect?.shape);
}

const slugOf = (item) =>
  item?.system?.slug ??
  String(item?.name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The reviewed group of a reaction feat, or `null` when it matches none.
 * `archetypeAllowlist` is injectable for tests. */
export function characterReactionGroup(item, { archetypeAllowlist = ARCHETYPE_REACTION_ALLOWLIST } = {}) {
  const traits = item?.system?.traits?.value ?? [];
  const category = item?.system?.category;
  if (traits.some((t) => FEAT_ACTION_CLASS_SET.has(t))) return "class";
  if (category === "ancestry") return "ancestry";
  if (category === "general" || category === "skill") return "general-skill";
  if (traits.includes("archetype") && archetypeAllowlist.has(slugOf(item))) return "archetype";
  return null;
}

const COST_RE = /\bFocus Point\b|\bHero Point\b/i;

/** The Requirements/Cost lines as plain text (for the cost gate). */
function costAndRequirementsText(html) {
  const out = [];
  const re = /<strong>\s*(Cost|Requirements?)\s*<\/strong>([\s\S]*?)(?:<\/p>|<hr|<br|$)/gi;
  let m;
  while ((m = re.exec(String(html ?? "")))) out.push(stripHtml(m[2]));
  return out.join(" ");
}

/**
 * `{ group, trigger, effect, requirements, executable, reason }`; `reason` is
 * `null` when the feat is offered, else one of "group", "disabled-group",
 * "focus-cost", "trigger", "effect", "requirements", "not-executable".
 */
export function classifyCharacterReaction(item, { enabledGroups = new Set(CHARACTER_REACTION_GROUPS), archetypeAllowlist } = {}) {
  const out = { group: null, trigger: null, effect: null, requirements: [], requiresRaging: false, executable: false, reason: null };
  const group = characterReactionGroup(item, archetypeAllowlist ? { archetypeAllowlist } : undefined);
  if (!group) return { ...out, reason: "group" };
  out.group = group;
  if (!enabledGroups.has(group)) return { ...out, reason: "disabled-group" };
  const html = item?.system?.description?.value;
  if (COST_RE.test(costAndRequirementsText(html))) return { ...out, reason: "focus-cost" };
  const override = findCharacterReactionOverride(item);
  let trigger;
  let effect;
  let overrideNotExecutable = false;
  if (override) {
    trigger = override.trigger;
    effect = override.effect;
    overrideNotExecutable = override.executable === false;
  } else {
    const c = classifyReactionItem(item);
    trigger = c.trigger;
    effect = c.effect;
  }
  if (!trigger) return { ...out, reason: "trigger" };
  out.trigger = trigger;
  if (!effect) return { ...out, reason: "effect" };
  out.effect = effect;
  const frequency = item?.system?.frequency;
  const requirements = parseFeatRequirements(html);
  if (requirements === null || frequency?.max != null || requirements.some((p) => STATEFUL_PREDICATE_TYPES.has(p.type))) {
    return { ...out, reason: "requirements" };
  }
  // A finisher needs panache the module does not track here; the rage trait
  // ("only while raging") is checked per call by the def builder.
  const traits = item?.system?.traits?.value ?? [];
  if (traits.includes("finisher")) return { ...out, reason: "requirements" };
  out.requirements = requirements;
  out.requiresRaging = traits.includes("rage");
  if (overrideNotExecutable || !isExecutable(trigger, effect)) return { ...out, reason: "not-executable" };
  return { ...out, executable: true };
}

/** PF2e's degree index for `total` vs `dc` (+/-10, nat 20 / nat 1 step).
 * Local copy of npc-reactions.mjs's degreeOfSuccess: importing it would make
 * npc-reactions.mjs <-> this file a cycle. */
function degreeIndex(total, dc, natural) {
  let index;
  if (total - dc >= 10) index = 3;
  else if (dc - total >= 10) index = 0;
  else if (total >= dc) index = 2;
  else index = 1;
  if (natural === 20) index = Math.min(3, index + 1);
  else if (natural === 1) index = Math.max(0, index - 1);
  return index;
}

/** The `saveBonus` policy: spend the reaction only when the circumstance
 * bonus changes the degree of success in the character's favor.
 * `ctx`: `{ total, dc, natural, outcome }` of the save as rolled. */
export function saveBonusPolicy(ctx, params = { bonus: 1 }) {
  const bonus = Number(params?.bonus);
  const total = Number(ctx?.total);
  const dc = Number(ctx?.dc);
  if (!Number.isFinite(total) || !Number.isFinite(dc) || !(bonus > 0)) return false;
  const natural = Number.isInteger(ctx.natural) ? ctx.natural : null;
  return degreeIndex(total + bonus, dc, natural) > degreeIndex(total, dc, natural);
}

const MAGICAL_TRAITS = new Set(["spell", "magical", "arcane", "divine", "occult", "primal"]);

/** Whether a rolled save (`event`: `{ spell, traits }`) is "against a spell
 * or magical effect" (Leshy Superstition's trigger): the module cast a spell,
 * or the save carries a magical or tradition trait. */
export function isMagicalSave(event) {
  if (event?.spell) return true;
  return (event?.traits ?? []).some((t) => MAGICAL_TRAITS.has(String(t).toLowerCase()));
}

/** The result of adding the circumstance bonus to an already-rolled save:
 * `{ outcome, total, natural, note }` when it improves the degree, else
 * `null` (the reaction is not spent). `event`: `{ outcome, total, dc, natural }`. */
export function saveBonusOutcome(event, params = { bonus: 1 }) {
  if (!saveBonusPolicy(event, params)) return null;
  const order = ["criticalFailure", "failure", "success", "criticalSuccess"];
  const total = Number(event.total) + Number(params.bonus);
  const natural = Number.isInteger(event.natural) ? event.natural : null;
  const outcome = order[degreeIndex(total, Number(event.dc), natural)];
  if (order.indexOf(outcome) <= order.indexOf(event.outcome)) return null;
  return { outcome, total, natural, note: `+${params.bonus} ${params.type ?? "circumstance"} bonus: ${event.total} -> ${total} vs DC ${event.dc}.` };
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Which enabled groups, reading the four world settings per call. */
export function enabledCharacterReactionGroups(settingsGet = (k) => globalThis.game?.settings?.get?.("pf2e-dungeon-crawl", k)) {
  const enabled = new Set();
  for (const group of CHARACTER_REACTION_GROUPS) {
    let value = true;
    try {
      const v = settingsGet(CHARACTER_REACTION_SETTING_KEYS[group]);
      if (v === false) value = false;
    } catch {
      value = true;
    }
    if (value) enabled.add(group);
  }
  return enabled;
}

const warned = new Set();

/** The same signal dungeon-combat.mjs's actorIsRaging reads (the Rage effect). */
function actorIsRaging(actor) {
  return (actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-rage");
}

/** One registry-shaped def per offered reaction feat of a `character` actor. */
export function buildCharacterDerivedReactionDefs(actor, { enabledGroups = new Set(CHARACTER_REACTION_GROUPS), claimed = null } = {}) {
  const defs = [];
  if (actor?.type !== "character") return defs;
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type !== "feat" || item?.system?.actionType?.value !== "reaction") continue;
    if (claimed?.has(item)) continue; // a curated #962 row already owns it
    let c;
    try {
      c = classifyCharacterReaction(item, { enabledGroups });
    } catch {
      continue;
    }
    if (!c.executable) {
      const key = `${actor.id}:${item.id}`;
      if (c.reason && !["group", "disabled-group"].includes(c.reason) && !warned.has(key)) {
        warned.add(key);
        console.warn(`pf2e-dungeon-crawl | #1031: not offering ${item.name} (${c.reason})`);
      }
      continue;
    }
    if (c.requiresRaging && !actorIsRaging(actor)) continue;
    const { trigger, effect } = c;
    const isSave = effect.shape === "saveBonus";
    defs.push({
      id: `character-derived-${item.id}`,
      label: item.name,
      match: new RegExp(`^${escapeRegExp(item.name ?? "")}$`, "i"),
      itemId: item.id,
      triggers: [isSave ? "saveRolled" : trigger.kind],
      kind: isSave ? "saveBonus" : "strike",
      priority: 5,
      policy: isSave ? (ctx) => saveBonusPolicy(ctx?.event ?? ctx, effect.params) : () => true,
      derived: true,
      characterDerived: true,
      group: c.group,
      requirements: c.requirements,
      limb: effect.params.limb ?? trigger.params?.limb ?? null,
      penalty: effect.params.penalty ?? null,
      retroactivePenalty: effect.params.onHitRetroactivePenalty ?? null,
      triggerParams: trigger.params,
      bonus: effect.params.bonus ?? null,
      bonusType: effect.params.type ?? null,
    });
  }
  return defs;
}
