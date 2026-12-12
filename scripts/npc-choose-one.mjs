/**
 * #1701: "choose one" NPC abilities -- Wicked Bite (Drain Blood / Drain Vitality, both after a critical jaws hit)
 * and the Debilitating Strike family (Debilitating Strike, Precise Debilitations). The reviewed table
 * data/npc-choose-one-abilities.json pins each item text by `descriptionHash` and lists the ability's options with
 * the numbers read from the text (DC, conditions, heal, effect UUIDs); a changed text disables only its entry.
 * This module holds the pure helpers (option expansion, a save degree to conditions and heal, "never lower a
 * condition"), the table validator and cache (shaped like npc-swallow.mjs), and `applyChooseOne`, which applies
 * one chosen option with every Foundry-touching step injected (`deps`), so the file imports nothing of the engine.
 *
 * Effect shape (Task 1 step 1 of the plan): the plan asks for the in-memory GrantItem + badge-value alteration to be
 * verified on a live world. That check was not run (no live Foundry world was touched for this ticket), so the
 * fallback the plan names is built instead, from machinery already proven in this module: a condition is raised
 * with `increaseCondition` and removed by the `npcAbilityExpiry` store (the way #1688's Feed on Blood and #984's
 * prose conditions end), and the -10 ft Speed penalty is the compendium's own effect item (`Effect: Debilitating
 * Strike`, `Effect: Hamstring`) created on the target with the user as origin. No GrantItem or rule-element
 * alteration is relied on.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { predicateProblems } from "./creature-events.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Abilities reviewed and deliberately never offered, with why. `ticket` names the follow-up that owns it. */
export const LEFT_OUT = Object.freeze([
  { name: "Read the Cards", ticket: 2051, reason: "a random suit effect at initiative (17 texts), not a choice; the initiative-timing free actions are the follow-up #2051" },
  { name: "Warning Hoot", ticket: 2051, reason: "an initiative-timing free action (allies +1 to initiative) that never reaches resolveReactions; the follow-up #2051" },
  { name: "Unleash Psyche", reason: "a passive that only grants an action or a list of choices; the granted action is not an item of its own on the creature" },
]);

/** Sizkmi's passive rows, which only grant or extend Debilitating Strike (the free-action row is built). */
export const PASSIVE_ROWS_LEFT_OUT = Object.freeze([
  { creature: "Sizkmi", name: "Debilitating Strike", reason: "a passive that only grants the free action, which is its own item" },
  { creature: "Sizkmi", name: "Precise Debilitations", reason: "a passive that only adds Off-Guard and +2d6 precision damage to the list; the free-action row offers only the options its own text lists" },
]);

/** The options a debilitation text lists that the module cannot apply, with why (reported in each entry's `excluded`). */
export const EXCLUDED_OPTION_REASONS = Object.freeze({
  deepCut: "its +2d6 precision damage needs a TokenMark the player picks by targeting; the module has no equivalent",
  noFlank: "the module does not enforce 'can't flank / provide flanking'",
  noCover: "the module does not enforce losing the circumstance bonus to AC from Raising a Shield or cover",
});

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const KINDS = ["wickedBite", "debilitation"];
const OPTION_KEYS = ["drainBlood", "drainVitality", "speed", "enfeebled", "offGuard"];
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary-effects|feat-effects)\.Item\.[A-Za-z0-9]{16}$/;
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function conditionProblems(c, where, { timed }) {
  const p = [];
  if (!isObj(c)) return [`${where}: condition must be an object`];
  noExtra(c, ["slug", "value", "durationSeconds"], where, p);
  if (!isStr(c.slug)) p.push(`${where}: condition.slug required`);
  if (!posInt(c.value)) p.push(`${where}: condition.value must be a positive integer`);
  if (c.durationSeconds !== undefined && !(timed && posInt(c.durationSeconds))) p.push(`${where}: condition.durationSeconds must be a positive integer`);
  return p;
}

function effectProblems(e, where) {
  const p = [];
  if (!isObj(e)) return [`${where}: must be an object`];
  noExtra(e, ["conditions", "heal"], where, p);
  if (!Array.isArray(e.conditions) || !e.conditions.length) p.push(`${where}: conditions must be a non-empty list`);
  else e.conditions.forEach((c, i) => p.push(...conditionProblems(c, `${where}.conditions[${i}]`, { timed: true })));
  if (e.heal !== undefined && !posInt(e.heal)) p.push(`${where}: heal must be a positive integer`);
  return p;
}

function optionProblems(o, kind, i) {
  const where = `options[${i}]`;
  const p = [];
  if (!isObj(o)) return [`${where}: must be an object`];
  noExtra(o, ["key", "label", "traits", "outcomes", "condition", "effectUuid"], where, p);
  if (!OPTION_KEYS.includes(o.key)) p.push(`${where}: key must be one of ${OPTION_KEYS.join("/")}`);
  if (!isStr(o.label)) p.push(`${where}: label required`);
  if (o.traits !== undefined && !(Array.isArray(o.traits) && o.traits.length && o.traits.every(isStr))) p.push(`${where}: traits must be a non-empty list of strings`);
  if (kind === "wickedBite") {
    if (!["drainBlood", "drainVitality"].includes(o.key)) p.push(`${where}: a wickedBite option is drainBlood or drainVitality`);
    if (o.condition !== undefined || o.effectUuid !== undefined) p.push(`${where}: a wickedBite option has outcomes, not a condition or effect`);
    if (!isObj(o.outcomes)) return [...p, `${where}: outcomes required`];
    noExtra(o.outcomes, ["failure", "criticalFailure"], `${where}.outcomes`, p);
    for (const d of ["failure", "criticalFailure"]) p.push(...effectProblems(o.outcomes[d], `${where}.outcomes.${d}`));
  } else {
    if (!["speed", "enfeebled", "offGuard"].includes(o.key)) p.push(`${where}: a debilitation option is speed, enfeebled or offGuard`);
    if (o.outcomes !== undefined || o.traits !== undefined) p.push(`${where}: a debilitation option has no save outcomes or traits`);
    if (o.key === "speed") {
      if (typeof o.effectUuid !== "string" || !EFFECT_UUID_RE.test(o.effectUuid)) p.push(`${where}: speed needs the effectUuid of a bestiary-effects or feat-effects item`);
      if (o.condition !== undefined) p.push(`${where}: speed has no condition`);
    } else {
      if (o.effectUuid !== undefined) p.push(`${where}: only speed carries an effectUuid`);
      if (!isObj(o.condition)) p.push(`${where}: condition required`);
      else {
        noExtra(o.condition, ["slug", "value"], `${where}.condition`, p);
        if (o.condition.slug !== (o.key === "enfeebled" ? "enfeebled" : "off-guard")) p.push(`${where}: condition.slug does not match the option`);
        if (o.key === "enfeebled" && !posInt(o.condition.value)) p.push(`${where}: condition.value must be a positive integer`);
        if (o.key === "offGuard" && o.condition.value !== undefined) p.push(`${where}: off-guard has no value`);
      }
    }
  }
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "kind", "cost", "trigger", "requirements", "save", "frequency", "options", "excluded", "reviewer", "fixture"], "entry", p);
  if (!/^choose-one\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be choose-one|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!KINDS.includes(e.kind)) p.push(`kind must be one of ${KINDS.join("/")}`);
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  const hasTrigger = e.trigger !== undefined;
  if (hasTrigger && e.trigger !== "ownStrikeHit") p.push('trigger must be "ownStrikeHit"');
  if (hasTrigger === (e.requirements !== undefined)) p.push("an entry has either a trigger or requirements, not both and not neither");
  if (hasTrigger && e.cost !== 0) p.push("a trigger entry is a free action (cost 0)");
  if (e.requirements !== undefined) {
    if (!Array.isArray(e.requirements) || !e.requirements.length) p.push("requirements must be a non-empty list of predicates");
    else e.requirements.forEach((r, i) => p.push(...predicateProblems(r).map((m) => `requirements[${i}]: ${m}`)));
  }
  if (e.kind === "wickedBite") {
    if (!isObj(e.save)) p.push("a wickedBite entry needs a save");
    else {
      noExtra(e.save, ["stat", "dc"], "save", p);
      if (e.save.stat !== "fortitude") p.push('save.stat must be "fortitude"');
      if (!posInt(e.save.dc)) p.push("save.dc must be a positive integer");
    }
  } else if (e.save !== undefined) p.push("a debilitation entry has no save");
  if (e.frequency !== undefined && e.frequency !== "item") p.push('frequency must be "item"');
  if (!Array.isArray(e.options) || !e.options.length) p.push("options must be a non-empty list");
  else {
    e.options.forEach((o, i) => p.push(...optionProblems(o, e.kind, i)));
    const keys = e.options.map((o) => o?.key);
    if (new Set(keys).size !== keys.length) p.push("option keys must be unique");
    if (e.kind === "wickedBite" && !(keys.length === 2 && keys.includes("drainBlood") && keys.includes("drainVitality"))) p.push("a wickedBite entry has exactly drainBlood and drainVitality");
  }
  if (e.excluded !== undefined) {
    if (!Array.isArray(e.excluded) || !e.excluded.every((x) => isObj(x) && isStr(x.label) && isStr(x.reason) && Object.keys(x).length === 2)) p.push("excluded must be a list of { label, reason }");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors the JSON schema. */
export function validateChooseOneTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no choose-one ability is
 * offered); failures are not cached. */
export async function loadChooseOneTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-choose-one-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateChooseOneTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1701: skipping choose-one table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1701: choose-one table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadChooseOneTable` has resolved. */
export function getChooseOneTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setChooseOneTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchChooseOneEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

// --- pure helpers ---------------------------------------------------------------------------------------------

/**
 * The options an entry offers right now: one per option, except that a critical jaws hit on a Wicked Bite (more than
 * one option) offers only `both` (every option, one save): the printed text of every Wicked Bite says a critical hit
 * applies both effects, so the single options are not offered then. A debilitation never has `both`.
 * Each: `{ key, label, optionIds }`.
 */
export function expandOptions(entry, { critical = false } = {}) {
  const options = (entry?.options ?? []).map((o) => ({ key: o.key, label: o.label, optionIds: [o.key] }));
  if (critical && entry?.kind === "wickedBite" && options.length > 1) {
    return [{ key: "both", label: options.map((o) => o.label).join(" and "), optionIds: options.map((o) => o.key) }];
  }
  return options;
}

const NOTHING = Object.freeze({ conditions: [], heal: 0 });

/**
 * What `option` does at a save `degree`: `{ conditions: [{ slug, value?, durationSeconds? }], heal }`. A Wicked
 * Bite option does nothing on a success or critical success. A debilitation has no save (the degree is ignored):
 * its condition (`durationUntil: "endOfNextTurn"`) or, for the Speed penalty, its `effectUuid`.
 */
export function outcomeFor(option, degree) {
  if (!option) return { ...NOTHING, conditions: [] };
  if (!option.outcomes) {
    return {
      conditions: option.condition ? [{ ...option.condition, durationUntil: "endOfNextTurn" }] : [],
      heal: 0,
      ...(option.effectUuid ? { effectUuid: option.effectUuid } : {}),
    };
  }
  const spec = degree === "failure" || degree === "criticalFailure" ? option.outcomes[degree] : null;
  if (!spec) return { ...NOTHING, conditions: [] };
  return { conditions: spec.conditions.map((c) => ({ ...c })), heal: spec.heal ?? 0 };
}

/** The value to apply when `current` is what the creature already has and `wanted` the new one: never lower. */
export function higherConditionValue(current, wanted) {
  return Math.max(Number(current) || 0, Number(wanted) || 0);
}

/**
 * How a debilitation is applied: `{ effectUuid, flags }` (the compendium effect item, created on the target) for
 * the Speed penalty, or `{ condition, value? }` for Enfeebled and Off-Guard. `sourceActorUuid` and `itemName`
 * name the source on the effect's flags.
 */
export function debilitationEffectSource(option, { sourceActorUuid = null, itemName = null } = {}) {
  if (option?.effectUuid) return { effectUuid: option.effectUuid, flags: { debilitation: { key: option.key, source: sourceActorUuid, item: itemName } } };
  return { condition: option.condition.slug, ...(option.condition.value ? { value: option.condition.value } : {}) };
}

/** The distinct trait list of the chosen options' saves (`both` rolls once with every trait). */
export function saveTraitsOf(entry, optionIds) {
  return [...new Set((entry.options ?? []).filter((o) => optionIds.includes(o.key)).flatMap((o) => o.traits ?? []))];
}

const label = (slug) => slug.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
const conditionText = (c) => `${label(c.slug)}${c.value ? ` ${c.value}` : ""}`;
const effectText = (e) => `${e.conditions.map(conditionText).join(" and ")}${e.heal ? ` and the user regains ${e.heal} HP` : ""}`;

/** One line for the model and the GM: what choosing `option` (an expanded option) does. */
export function describeChooseOne(entry, option, { targetName = "the target" } = {}) {
  if (entry.kind === "debilitation") {
    const o = entry.options.find((x) => x.key === option.key);
    return `${entry.name} (${option.label}): ${targetName} suffers ${o.label} until the end of the user's next turn`;
  }
  const chosen = option.optionIds.map((id) => entry.options.find((o) => o.key === id));
  const parts = chosen.map((o) => `${o.label}: on a failure ${effectText(o.outcomes.failure)}; on a critical failure ${effectText(o.outcomes.criticalFailure)}`);
  const one = option.optionIds.length > 1 ? " (one save for both)" : "";
  return `${entry.name} (${option.label}): ${targetName} makes a DC ${entry.save.dc} Fortitude save${one}; ${parts.join("; ")}`;
}

/** The value of `slug` on `actor` (0 when absent; a present valueless condition counts as 1). */
export function conditionValueOf(actor, slug) {
  const c = actor?.getCondition?.(slug) ?? null;
  return c ? (Number(c.value) || 1) : 0;
}

/**
 * Whether `target` already carries debilitation `key` from the attacker (`attackerId`, `attackerUuid`): its effect
 * item (the Speed penalty) or a recorded condition expiry (`expiry`, the combat's `npcAbilityExpiry` list). One
 * creature never applies the same debilitation twice.
 */
export function debilitationHeld({ target, attackerId, attackerUuid, key, expiry = [] }) {
  const fromEffect = (target?.actor?.itemTypes?.effect ?? []).some((e) => {
    const d = e.flags?.[MODULE_ID]?.debilitation;
    return d?.key === key && d?.source === attackerUuid;
  });
  if (fromEffect) return true;
  return Array.isArray(expiry) && expiry.some((e) => e?.targetId === target?.id && e?.debilitation?.by === attackerId && e?.debilitation?.key === key);
}

/** Whether choosing entry option `option` would change `target`: not already carried, and no condition as bad already. */
export function debilitationUseful(ctx) {
  if (debilitationHeld({ ...ctx, key: ctx.option.key })) return false;
  const c = ctx.option.condition;
  return c ? conditionValueOf(ctx.target?.actor, c.slug) < (c.value ?? 1) : true;
}

// --- applying one chosen option ----------------------------------------------------------------------------

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const DEGREE_TEXT = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" };

/**
 * Applies the chosen option. `ctx`: `{ combat, combatant, item, entry, option (an expanded option), target }`.
 * `deps`:
 *  rollSave(target, { save, dc, traits, rollOptions }) -> degree | null;  heal(amount) -> { performed, healed };
 *  conditionValue(actor, slug) -> number (0 when absent, 1 for a present valueless condition);
 *  raiseCondition(actor, slug, value | undefined, expiry) -> void  (raises by the difference; `expiry` is
 *    { seconds } or { untilEndOfNextTurn: true, debilitation: key });
 *  createEffect(target, uuid, flags) -> boolean;  hasDebilitation(target, key) -> boolean.
 * Returns `{ performed, text, tone, healed?, target? }`; `performed: false` means nothing was spent or applied.
 */
export async function applyChooseOne(ctx, deps) {
  const { entry, option, target } = ctx;
  if (!target?.actor) return { performed: false };
  const chosen = option.optionIds.map((id) => entry.options.find((o) => o.key === id)).filter(Boolean);
  if (!chosen.length) return { performed: false };
  return entry.kind === "debilitation" ? applyDebilitation(ctx, chosen[0], deps) : applyWickedBite(ctx, chosen, deps);
}

async function applyWickedBite({ item, entry, option, target }, chosen, deps) {
  // The save comes first so a save that cannot be rolled spends nothing.
  const degree = await deps.rollSave(target, { save: entry.save.stat, dc: entry.save.dc, traits: saveTraitsOf(entry, option.optionIds), rollOptions: [] });
  if (!degree) return { performed: false };
  const lead = `${nameOf(target)} ${DEGREE_TEXT[degree] ?? degree} the DC ${entry.save.dc} Fortitude save`;
  const outcomes = chosen.map((o) => outcomeFor(o, degree));
  const conditions = outcomes.flatMap((o) => o.conditions);
  const heal = outcomes.reduce((sum, o) => sum + o.heal, 0);
  if (!conditions.length && !heal) return { performed: true, text: `${lead}, no effect`, tone: "neutral", target: { id: target.id, name: nameOf(target) } };
  const parts = [lead];
  for (const c of conditions) {
    const current = deps.conditionValue(target.actor, c.slug);
    const value = higherConditionValue(current, c.value);
    if (value > current) {
      await deps.raiseCondition(target.actor, c.slug, value, c.durationSeconds ? { seconds: c.durationSeconds } : null);
      parts.push(conditionText({ slug: c.slug, value }));
    } else parts.push(`already ${conditionText({ slug: c.slug, value: current })}`);
  }
  let healed = null;
  if (heal) {
    const result = await deps.heal(heal);
    if (result?.performed) {
      healed = result.healed ?? 0;
      parts.push(`${item.name} regains ${healed} HP`);
    }
  }
  return { performed: true, ...(healed !== null ? { healed } : {}), text: parts.join("; "), tone: "success", target: { id: target.id, name: nameOf(target) } };
}

async function applyDebilitation({ item, combatant, entry, target }, chosen, deps) {
  if (await deps.hasDebilitation(target, chosen.key)) return { performed: false };
  const how = debilitationEffectSource(chosen, { sourceActorUuid: combatant?.actor?.uuid ?? null, itemName: item?.name ?? null });
  const who = { id: target.id, name: nameOf(target) };
  if (how.effectUuid) {
    const ok = await deps.createEffect(target, how.effectUuid, how.flags);
    return ok ? { performed: true, text: `${nameOf(target)} suffers ${chosen.label} until the end of the user's next turn`, tone: "success", target: who } : { performed: false };
  }
  const wanted = chosen.condition.value ?? 1;
  const current = deps.conditionValue(target.actor, how.condition);
  if (higherConditionValue(current, wanted) <= current) return { performed: false }; // already as bad or worse from elsewhere
  await deps.raiseCondition(target.actor, how.condition, how.value, { untilEndOfNextTurn: true, debilitation: chosen.key });
  return { performed: true, text: `${nameOf(target)} suffers ${chosen.label} until the end of the user's next turn`, tone: "success", target: who };
}
