/**
 * #2764: the Yellow Musk Creeper's Bore into Brain (pf2e 8.7.2, 3 actions, manipulate and mental): "The creeper bores dozens of tendrils into the
 * brain of a Small, Medium, or Large humanoid creature that's Unconscious, willing, or Fascinated by Spray Pollen, and within reach of the creeper's
 * tendrils. The creature must succeed at a Fortitude save (DC 18, humanoid) or become Stupefied 1 (Stupefied 2 on a critical failure). Subsequent
 * failed saves against Bore into Brain increase the stupefied value. If the creature reaches stupefied 5, it is turned into a yellow musk thrall.
 * Boring into a creature's brain doesn't end fascination caused by Spray Pollen."
 *
 * One reviewed entry of #2023's grab-save table (data/npc-grab-save-abilities.json, ability `boreIntoBrain`), pinned by `descriptionHash`. The
 * PURE part delegated to from npc-grab-save.mjs (validator, matcher, offer rule, summary) and the executor `applyBoreIntoBrain` that
 * npc-grab-save-apply.mjs delegates to. No Foundry and no dungeon-combat imports; every Foundry step is injected (`deps`).
 *
 * Modelled: the size and humanoid rule, the Unconscious and Fascinated-by-Spray-Pollen states, reach, the Fortitude save, Stupefied 1 / 2, the
 * stupefied value rising on later failures (by the degree's amount; a module marker on the creature tells a first failure from a later one), the
 * thrall note at Stupefied 5 (a card note and a GM note: the module cannot replace a creature), and that the fascination record is left alone.
 * The ability's own mental trait is applied (#3122): a creature immune to it is not a target, and one that is unreadable fails closed.
 * NOT modelled (named limits): "willing" (the offer only ever reads the user's opponents, so a willing creature is never a target), and the save's
 * `humanoid` trait (the module's save path passes none).
 */
import { ongoingOf } from "./npc-ongoing-effects.mjs";
import { immuneToEffectTraits, effectTraitsToCheck, EFFECT_IMMUNITY_TRAITS } from "./effect-trait-immunity.mjs"; // #3122: the ability's mental trait

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopConditionValue, troopHasCondition } from "./troop-segments.mjs"; // #3480

export const BORE_ABILITY = "boreIntoBrain";
/** The key of the Spray Pollen row (data/npc-ongoing-effects.json): its record on a creature is "Fascinated by Spray Pollen". */
export const SPRAY_POLLEN_KEY = "ongoing|spray-pollen|yellow-musk-creeper-13f7";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const STATES = ["unconscious", "fascinatedBySprayPollen"];
const FIELDS = ["key", "ability", "name", "descriptionHash", "save", "dc", "boreTarget", "boreFail", "variant", "limitations", "reviewer", "fixture"];
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/** The problems of one boreIntoBrain entry (empty when valid). */
export function boreProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== BORE_ABILITY) p.push(`ability must be ${BORE_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.save !== "fortitude") p.push("save must be fortitude");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  const t = e.boreTarget;
  if (!isObj(t) || !(Array.isArray(t.sizes) && t.sizes.length > 0 && t.sizes.every((s) => SIZES.includes(s))) || !(Array.isArray(t.traits) && t.traits.length > 0 && t.traits.every((x) => /^[a-z][a-z-]*$/.test(String(x)))) || !(Array.isArray(t.states) && t.states.length > 0 && t.states.every((s) => STATES.includes(s)))) {
    p.push(`boreTarget must be { sizes: [${SIZES.join("|")}], traits: [slug], states: [${STATES.join("|")}] }`);
  } else for (const k of Object.keys(t)) if (!["sizes", "traits", "states"].includes(k)) p.push(`boreTarget: unknown field ${JSON.stringify(k)}`);
  const f = e.boreFail;
  if (!isObj(f) || f.conditionSlug !== "stupefied" || !posInt(f.failure) || !posInt(f.criticalFailure) || !posInt(f.thrallAt) || f.criticalFailure < f.failure) p.push("boreFail must be { conditionSlug: stupefied, failure, criticalFailure, thrallAt } with positive integers");
  else for (const k of Object.keys(f)) if (!["conditionSlug", "failure", "criticalFailure", "thrallAt"].includes(k)) p.push(`boreFail: unknown field ${JSON.stringify(k)}`);
  const v = e.variant; // the seam's cost source (grabSaveVocabularyEntry reads entry.variant.cost): Bore into Brain is a 3-action ability
  if (!isObj(v) || !Number.isInteger(v.cost) || v.cost < 1 || v.cost > 3 || Object.keys(v).some((k) => k !== "cost")) p.push("variant must be { cost: 1-3 }");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const fx = e.fixture;
  if (!isObj(fx) || fx.name !== e.name || fx.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** True when `item` is the item `entry` pins (name and hash checked by the caller): its one `@Check` is the entry's Fortitude DC with the humanoid trait, and it has no damage. */
export function boreMatches(item, entry) {
  if (!entry || !isObj(entry.boreTarget)) return false;
  const html = String(item?.system?.description?.value ?? "");
  const checks = [...html.matchAll(/@Check\[([^\]]+)\]/g)].map((m) => m[1].split("|"));
  if (checks.length !== 1 || /@Damage\[/.test(html)) return false;
  if (item?.system?.actions?.value !== entry.variant?.cost) return false; // the action cost is part of what was reviewed
  const [type, ...opts] = checks[0];
  return type === entry.save && opts.includes(`dc:${entry.dc}`) && entry.boreTarget.traits.every((t) => opts.includes(`traits:${t}`));
}

/** The size a creature has, live (`actor.size`, a string) or compendium (`system.traits.size.value`); null when unreadable (fails closed). */
const sizeOf = (actor) => {
  const v = actor?.size ?? actor?.system?.traits?.size?.value;
  return typeof v === "string" ? v : null;
};

/** The creatures carrying a Spray Pollen record (any creeper's): "Fascinated by Spray Pollen". */
export function fascinatedBySprayPollen(actor) {
  return list(actor?.itemTypes?.effect).some((effect) => ongoingOf(effect)?.key === SPRAY_POLLEN_KEY);
}

/** The creature's current Stupefied value (0 when it has none or the read fails). */
const stupefiedOf = (actor) => {
  try {
    return troopConditionValue(actor, "stupefied");
  } catch {
    return 0;
  }
};

/**
 * The creatures `combatant` can Bore into right now: a Small, Medium or Large creature with every trait the entry names (humanoid) that is
 * Unconscious or Fascinated by Spray Pollen, within reach, and not already at the thrall value. `pool` is the user's opponents (a willing
 * creature is never in it). `deps`: `hasCondition(actor, slug)`, `inReach(combatant, target)`, `targetHasTrait(actor, slug)`. A missing or
 * throwing reader fails closed.
 */
export function boreTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !isObj(entry.boreTarget)) return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) : undefined;
    } catch {
      return undefined;
    }
  };
  const { sizes, traits, states } = entry.boreTarget;
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!sizes.includes(sizeOf(target.actor))) return false;
    if (!traits.every((t) => safe(deps.targetHasTrait, target.actor, t) === true)) return false;
    const stateOk = states.some((s) => (s === "unconscious" ? safe(deps.hasCondition, target.actor, "unconscious") === true : fascinatedBySprayPollen(target.actor)));
    if (!stateOk) return false;
    if (stupefiedOf(target.actor) >= entry.boreFail.thrallAt) return false; // already a thrall (the GM replaced it, or will). AI tuning, dispatcher to accept: not offered at the thrall value (fail-closed)
    if (immuneToEffectTraits(target.actor, Array.isArray(deps.effectTraits) ? deps.effectTraits : EFFECT_IMMUNITY_TRAITS)) return false; // #3122
    return safe(deps.inReach, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered Bore into Brain. */
export function describeBoreOffer(entry, targetName) {
  const f = entry.boreFail;
  return `${targetName} (Unconscious or Fascinated by Spray Pollen): Fortitude DC ${entry.dc}, failure Stupefied ${f.failure} (critical failure ${f.criticalFailure}), a later failure raises the value, at Stupefied ${f.thrallAt} it becomes a yellow musk thrall (a GM note); the fascination is not ended`;
}

/** The note posted when a creature reaches the thrall value (the module cannot replace a creature). */
export function thrallNote(victimName, creeperName, thrallAt) {
  return `${victimName} reaches Stupefied ${thrallAt}: it is turned into a yellow musk thrall by ${creeperName}.`;
}

const markerOf = (actor, sourceId) => list(actor?.itemTypes?.effect).find((e) => e?.flags?.[MODULE_ID]?.boreIntoBrain?.sourceCombatantId === sourceId) ?? null;

async function writeMarker(target, combatant, value, deps) {
  const record = { sourceCombatantId: combatant.id, value };
  const existing = markerOf(target.actor, combatant.id);
  if (existing) {
    if (typeof existing.setFlag === "function") await existing.setFlag(MODULE_ID, "boreIntoBrain", record);
    else if (typeof existing.update === "function") await existing.update({ [`flags.${MODULE_ID}.boreIntoBrain`]: record });
    return;
  }
  await deps.createEffect(target.actor, {
    name: "Bore into Brain",
    type: "effect",
    img: "icons/svg/skull.svg",
    system: {
      description: { value: `<p>Bored into by ${nameOf(combatant)}: its Stupefied value rises on each further failed save and at Stupefied 5 it becomes a yellow musk thrall.</p>` },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      level: { value: 0 },
      rules: [],
      tokenIcon: { show: false },
      traits: { value: ["mental"] },
    },
    flags: { [MODULE_ID]: { boreIntoBrain: record } },
  });
}

/**
 * Runs Bore into Brain against `ctx.target`. `ctx`: { combatant, item, entry, target }. `deps`: rollSave(dc) -> { outcome } | null (nothing was
 * rolled and nothing is spent), conditionValue(actor, slug) -> number, applyCondition(target, slug, value) -> true | false | "negated",
 * createEffect(actor, source). Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws: a failing step is a GM note.
 * The target must still qualify (re-read now); a use that no longer holds returns `{ performed: false }` with nothing spent. The Spray Pollen record
 * and the Fascinated condition are never touched.
 */
export async function applyBoreIntoBrain(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target.id, name: victim } };
  if (!target?.actor || target.isDefeated) return { performed: false };
  const sizes = entry.boreTarget.sizes;
  const stateOk = troopHasCondition(target.actor, "unconscious") || fascinatedBySprayPollen(target.actor);
  if (!sizes.includes(sizeOf(target.actor)) || !stateOk) return { performed: false };
  // AI tuning, dispatcher to accept: a mental-immune target is refused (fail-closed), the ability's own mental trait applied per #3122
  if (immuneToEffectTraits(target.actor, effectTraitsToCheck(item))) return { performed: false, gmNote: `${victim} is immune to ${item.name}'s mental trait: nothing was rolled.` };
  const saved = await deps.rollSave(entry.dc);
  if (!saved) return { performed: false };
  const outcome = saved.outcome;
  if (outcome !== "failure" && outcome !== "criticalFailure") {
    return { performed: true, tone: "failure", ...base, text: `${victim} resists ${item.name} (${outcome === "criticalSuccess" ? "critical success" : "success"})` };
  }
  const f = entry.boreFail;
  const amount = outcome === "criticalFailure" ? f.criticalFailure : f.failure;
  const current = Number(deps.conditionValue(target.actor, "stupefied")) || 0;
  const subsequent = markerOf(target.actor, combatant.id) !== null && current > 0;
  const value = subsequent ? current + amount : Math.max(current, amount);
  const notes = [];
  let applied = false;
  try {
    applied = (await deps.applyCondition(target, "stupefied", value)) === true;
  } catch (err) {
    notes.push(`${victim}: could not apply Stupefied ${value} (${err?.message ?? err}); add it by hand.`);
    applied = null;
  }
  const parts = [`${victim} ${outcome === "criticalFailure" ? "critically fails" : "fails"} the Fortitude DC ${entry.dc} save`];
  if (applied) {
    parts.push(subsequent ? `Stupefied rises to ${value}` : `Stupefied ${value}`);
    try {
      await writeMarker(target, combatant, value, deps);
    } catch (err) {
      notes.push(`${victim}: the Bore into Brain marker could not be saved (${err?.message ?? err}); a later failure will read as the first.`);
    }
    if (value >= f.thrallAt) {
      parts.push(`${victim} is turned into a yellow musk thrall`);
      notes.push(thrallNote(victim, nameOf(combatant), f.thrallAt) + " Replace it with a yellow musk thrall by hand.");
    }
  } else if (applied !== null) notes.push(`${victim}: Stupefied ${value} did not take effect.`);
  return { performed: true, tone: applied ? "success" : "failure", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
