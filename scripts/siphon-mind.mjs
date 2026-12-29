/**
 * #3377: Ilakni's Siphon Mind (pf2e 8.7.2, 2 actions, mental and occult): "Requirements The target creature is Grabbed by Ilakni, is helpless, or is
 * willing, and is adjacent to Ilakni. Effect ... The target must attempt a Will DC 30 save [options damaging-effect, inflicts:stupefied]. Critical
 * Success: unaffected and temporarily immune to Siphon Mind for 24 hours. Success: 3d6 mental. Failure: 6d6 mental and Stupefied 1 (or +1, maximum 4);
 * if the creature dies of this damage its body remains alive while its mind and soul move on. Critical Failure: as failure, but 12d6 and Stupefied 2
 * (or +2, maximum 4)."
 *
 * One reviewed entry of #2023's grab-save table (data/npc-grab-save-abilities.json, ability `siphonMind`), pinned by `descriptionHash`. The PURE part
 * npc-grab-save.mjs delegates to (validator, matcher, offer rule, summary) and the executor `applySiphonMind` npc-grab-save-apply.mjs delegates to.
 * Shaped like bore-into-brain.mjs. No Foundry and no dungeon-combat imports; every Foundry step is injected (`deps`).
 *
 * "Willing" is the GM-set flag `isWilling` (#3244), never asked of a player mid-turn. "Helpless" is the module's own reading (#2944): Paralyzed,
 * Restrained or Unconscious (Grabbed counts only when the user itself holds the target, as the text says "Grabbed by Ilakni").
 * The save carries the check's own roll options (`damaging-effect`, `inflicts:stupefied`, from the entry's `siphon.rollOptions`, pinned by the matcher).
 * NOT modelled (named limit): the Osoyo animation (a GM note on the card; never a module-side animation).
 */
import { isWilling } from "./willing-signal.mjs"; // #3244
import { HELPLESS_CONDITIONS } from "./npc-helpless-target.mjs"; // #2944
import { immuneToEffectTraits, effectTraitsToCheck, EFFECT_IMMUNITY_TRAITS } from "./effect-trait-immunity.mjs"; // #3122: the ability's mental trait
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

export const SIPHON_MIND_ABILITY = "siphonMind";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const DICE = /^\d+d\d+$/;
const FIELDS = ["key", "ability", "name", "descriptionHash", "save", "dc", "siphon", "variant", "limitations", "reviewer", "fixture"];
const SIPHON_FIELDS = ["damageType", "success", "failure", "criticalFailure", "stupefied", "immunitySeconds", "rollOptions"];
/** The helpless conditions Siphon Mind reads: the module's list without Grabbed (which counts only when the user holds the target). */
const HELPLESS_NOT_GRABBED = Object.freeze(HELPLESS_CONDITIONS.filter((slug) => slug !== "grabbed"));
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const safe = (fn, ...args) => {
  try {
    return typeof fn === "function" ? fn(...args) : undefined;
  } catch {
    return undefined;
  }
};

/** The problems of one siphonMind entry (empty when valid). */
export function siphonMindProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== SIPHON_MIND_ABILITY) p.push(`ability must be ${SIPHON_MIND_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.save !== "will") p.push("save must be will");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  const s = e.siphon;
  const stup = s?.stupefied;
  if (
    !isObj(s) || !isStr(s.damageType) || !DICE.test(String(s.success)) || !DICE.test(String(s.failure)) || !DICE.test(String(s.criticalFailure)) ||
    !isObj(stup) || !posInt(stup.failure) || !posInt(stup.criticalFailure) || !posInt(stup.max) || stup.criticalFailure < stup.failure || !posInt(s.immunitySeconds) ||
    !(Array.isArray(s.rollOptions) && s.rollOptions.every((o) => /^[a-z][a-z:-]*$/.test(String(o))))
  ) {
    p.push("siphon must be { damageType, success, failure, criticalFailure (dice), stupefied: { failure, criticalFailure, max }, immunitySeconds, rollOptions: [slug] }");
  } else {
    for (const k of Object.keys(s)) if (!SIPHON_FIELDS.includes(k)) p.push(`siphon: unknown field ${JSON.stringify(k)}`);
    for (const k of Object.keys(stup)) if (!["failure", "criticalFailure", "max"].includes(k)) p.push(`siphon.stupefied: unknown field ${JSON.stringify(k)}`);
  }
  const v = e.variant; // the seam's cost source (grabSaveVocabularyEntry reads entry.variant.cost)
  if (!isObj(v) || !Number.isInteger(v.cost) || v.cost < 1 || v.cost > 3 || Object.keys(v).some((k) => k !== "cost")) p.push("variant must be { cost: 1-3 }");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const fx = e.fixture;
  if (!isObj(fx) || fx.name !== e.name || fx.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** True when `item` is the item `entry` pins (name and hash checked by the caller): its one `@Check` is the entry's Will DC and its three `@Damage` enrichers are the entry's dice. */
export function siphonMindMatches(item, entry) {
  if (!isObj(entry?.siphon)) return false;
  const html = String(item?.system?.description?.value ?? "");
  const checks = [...html.matchAll(/@Check\[([^\]]+)\]/g)].map((m) => m[1].split("|"));
  if (checks.length !== 1) return false;
  if (item?.system?.actions?.value !== entry.variant?.cost) return false; // the action cost is part of what was reviewed
  const [type, ...opts] = checks[0];
  if (type !== entry.save || !opts.includes(`dc:${entry.dc}`)) return false;
  if (!opts.includes(`options:${entry.siphon.rollOptions.join(",")}`)) return false; // the save's own roll options (damaging-effect, inflicts:stupefied) are part of what was reviewed
  const damage = [...html.matchAll(/@Damage\[(\d+d\d+)\[([a-z]+)\]\]/g)].map((m) => `${m[1]}|${m[2]}`);
  const s = entry.siphon;
  const wanted = [s.success, s.failure, s.criticalFailure].map((d) => `${d}|${s.damageType}`);
  return damage.length === wanted.length && wanted.every((w, i) => w === damage[i]);
}

/**
 * The creatures `combatant` can Siphon Mind right now: adjacent, not in the ability's own 24-hour immunity window, not immune to its mental trait
 * (#3122), and either Grabbed by this user, helpless (Paralyzed, Restrained or Unconscious) or willing (`isWilling`). `pool` is the user's
 * opponents. `deps`: `heldIds(combatant)`, `hasCondition(actor, slug)`, `adjacent(combatant, target)`, `isImmune(combatant, target)` (the 24-hour
 * window), `effectTraits`. A missing or throwing reader fails closed.
 */
export function siphonMindTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !isObj(entry.siphon)) return [];
  const held = new Set(safe(deps.heldIds, combatant) ?? []);
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    const grabbedByUser = held.has(target.id) && safe(deps.hasCondition, target.actor, "grabbed") === true;
    const helpless = HELPLESS_NOT_GRABBED.some((slug) => safe(deps.hasCondition, target.actor, slug) === true);
    if (!grabbedByUser && !helpless && !isWilling(target.actor)) return false;
    if (safe(deps.isImmune, combatant, target) !== false) return false; // the 24-hour window: unreadable fails closed
    if (immuneToEffectTraits(target.actor, Array.isArray(deps.effectTraits) ? deps.effectTraits : EFFECT_IMMUNITY_TRAITS)) return false; // #3122
    return safe(deps.adjacent, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered Siphon Mind. */
export function describeSiphonMindOffer(entry, targetName) {
  const s = entry.siphon;
  const m = s.stupefied;
  return `${targetName} (Grabbed by the user, helpless or willing): Will DC ${entry.dc}; success ${s.success} ${s.damageType} damage, failure ${s.failure} and Stupefied +${m.failure}, critical failure ${s.criticalFailure} and Stupefied +${m.criticalFailure} (Stupefied tops out at ${m.max}); a critical success makes it immune for ${s.immunitySeconds / 3600} hours`;
}

const hpValue = (actor) => Number(actor?.system?.attributes?.hp?.value);

/**
 * Runs Siphon Mind against `ctx.target`. `ctx`: { combatant, item, entry, target }. `deps`: rollSave(dc, { save, traits, rollOptions }) -> { outcome } | null (nothing
 * rolled, nothing spent), rollDamage(formula, type), applyDamage(roll, target, { multiplier }), conditionValue(actor, slug) -> number,
 * applyCondition(target, slug, value) -> true | false | "negated", setImmunityUntil(target, seconds), heldTargets() -> combatants held by the user.
 * Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws: a failing step is a GM note. The target must still qualify (re-read now).
 */
export async function applySiphonMind(ctx, deps) {
  const { item, entry, target } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target?.id, name: victim } };
  if (!target?.actor || target.isDefeated) return { performed: false };
  const s = entry.siphon;
  const heldHere = (safe(deps.heldTargets) ?? []).some((t) => t?.id === target.id) && troopHasCondition(target.actor, "grabbed");
  const stateOk = heldHere || HELPLESS_NOT_GRABBED.some((slug) => troopHasCondition(target.actor, slug)) || isWilling(target.actor);
  if (!stateOk) return { performed: false };
  if (immuneToEffectTraits(target.actor, effectTraitsToCheck(item))) return { performed: false, gmNote: `${victim} is immune to ${item.name}'s mental trait: nothing was rolled.` };
  const saved = await deps.rollSave(entry.dc, { save: entry.save, traits: [...(item?.system?.traits?.value ?? [])], rollOptions: [...s.rollOptions] });
  if (!saved) return { performed: false };
  const outcome = saved.outcome;
  const notes = [];
  if (outcome === "criticalSuccess") {
    const parts = [`${victim} is unaffected by ${item.name} (critical success)`];
    try {
      await deps.setImmunityUntil(target, s.immunitySeconds);
      parts.push(`${victim} is immune to ${item.name} for ${s.immunitySeconds / 3600} hours`);
    } catch (err) {
      notes.push(`${victim}: the ${s.immunitySeconds / 3600}-hour immunity to ${item.name} could not be recorded (${err?.message ?? err}); do not use it on ${victim} again for that long.`);
    }
    return { performed: true, tone: "failure", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
  }
  const failed = outcome === "failure" || outcome === "criticalFailure";
  const formula = outcome === "criticalFailure" ? s.criticalFailure : outcome === "failure" ? s.failure : s.success;
  const parts = [`${victim} ${outcome === "criticalFailure" ? "critically fails" : failed ? "fails" : "succeeds at"} the Will DC ${entry.dc} save`];
  let landed = false;
  try {
    const roll = await deps.rollDamage(formula, s.damageType);
    await deps.applyDamage(roll, target, { multiplier: 1 }); // dmg-reaction: dep a feat rider; supplied by its caller
    landed = true;
    parts.push(`${victim} takes ${formula} ${s.damageType} damage`);
  } catch (err) {
    notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${formula} ${s.damageType} damage by hand.`);
  }
  if (failed) {
    const amount = outcome === "criticalFailure" ? s.stupefied.criticalFailure : s.stupefied.failure;
    let current = null;
    try {
      current = Number(deps.conditionValue(target.actor, "stupefied")) || 0;
    } catch (err) {
      notes.push(`${victim}: its Stupefied value could not be read (${err?.message ?? err}); raise it by ${amount} (maximum ${s.stupefied.max}) by hand.`);
    }
    if (current !== null) {
      const value = Math.min(s.stupefied.max, current + amount); // "increases its stupefied value by N, to a maximum of 4": never lowers a higher value
      if (value <= current) parts.push(`${victim} is already Stupefied ${current}, at or past the maximum of ${s.stupefied.max}`);
      else {
        let took = null;
        try {
          took = await deps.applyCondition(target, "stupefied", value);
        } catch (err) {
          notes.push(`${victim}: could not apply Stupefied ${value} (${err?.message ?? err}); add it by hand.`);
        }
        if (took === true) { landed = true; parts.push(`Stupefied ${current ? `rises to ${value}` : value}`); }
        else if (took === "negated") parts.push(`${victim} resists the Stupefied`);
        else if (took === false) parts.push(`${victim} is already Stupefied ${value} or more`);
        else if (took !== null) notes.push(`${victim}: Stupefied ${value} did not take effect.`);
      }
    }
    // "If the creature dies as a result of this mental damage, its body remains alive while its mind and soul move on" (the Osoyo animation is the GM's).
    if (landed && (target.isDefeated === true || hpValue(target.actor) <= 0)) notes.push(`${victim} was reduced to 0 Hit Points by ${item.name}. If it dies of this damage its body lives on while its mind and soul move on: Osoyo may animate it (the GM decides; the module never does).`);
  }
  return { performed: true, tone: landed ? "success" : "failure", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
