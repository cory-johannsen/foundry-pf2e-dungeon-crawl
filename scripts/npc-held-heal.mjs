/**
 * #3041: the Demom's There, There (pf2e 8.7.2, 1 action): "Requirements The demom has a creature Grabbed. Effect The demom embraces the creature
 * ... restoring 10 Hit Points to the creature." One reviewed entry of #2023's grab-save table (data/npc-grab-save-abilities.json), pinned by
 * `descriptionHash`, no saving throw, no condition: the creature the user holds regains the entry's amount, nothing else.
 *
 * The PURE part, delegated to from npc-grab-save.mjs (validator, matcher, offer rule, summary), as npc-gnaw.mjs is. The executor is
 * npc-held-heal-apply.mjs. Kept generic on purpose: the target rule is one small predicate list in `heldHealTargets`, so a variant that also
 * heals the user or filters held creatures by trait extends the entry fields (FIELDS) and that one function. No Foundry and no dungeon-combat imports.
 *
 * #3042: Eseneth's Mend Soul (pf2e 8.7.2, 1 action, once per round): "restores 25 HP to itself or an incorporeal creature it has Grabbed". Two optional
 * entry fields: `includeSelf: true` (the user is also a legal target) and `targetTraits: [slug, ...]` (a held creature must carry EVERY listed trait;
 * the user is exempt, the text names no trait for itself). Without them an entry is exactly There, There.
 *
 * #3122: the ability's emotion and mental traits are applied. A held creature immune to them (effect-trait-immunity.mjs) is unaffected, and a heal
 * needs Hit Points missing, so an immune or full-HP creature is not a target (temporary HP does not count toward full).
 */
import { immuneToEffectTraits, EFFECT_IMMUNITY_TRAITS } from "./effect-trait-immunity.mjs"; // #3122
import { hpMissing } from "./combat-primitives.mjs"; // #3122: the repo's HP-missing read

export const HELD_HEAL_ABILITY = "heldHeal";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const FIELDS = ["key", "ability", "name", "descriptionHash", "requires", "heal", "includeSelf", "targetTraits", "limitations", "reviewer", "fixture"];

/** The problems of one heldHeal entry (empty when valid). */
export function heldHealProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== HELD_HEAL_ABILITY) p.push(`ability must be ${HELD_HEAL_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== "heldGrabbed") p.push("heldHeal requires heldGrabbed");
  if (!isObj(e.heal) || !Number.isInteger(e.heal.amount) || e.heal.amount <= 0) p.push("heal must be { amount } with a positive integer");
  else for (const k of Object.keys(e.heal)) if (k !== "amount") p.push(`heal: unknown field ${JSON.stringify(k)}`);
  if (e.includeSelf !== undefined && e.includeSelf !== true) p.push("includeSelf must be true when present (omit it otherwise)");
  if (e.targetTraits !== undefined && !(Array.isArray(e.targetTraits) && e.targetTraits.length > 0 && new Set(e.targetTraits).size === e.targetTraits.length && e.targetTraits.every((t) => /^[a-z][a-z-]*$/.test(String(t))))) {
    p.push("targetTraits must be a non-empty list of distinct trait slugs");
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

const HEAL_RE = /@Damage\[(\d+)\[healing\]\]/g;

/**
 * True when `item` is the item `entry` pins (name and hash, checked by the caller's lookup): the text's one `@Damage` enricher is a healing of
 * exactly the entry's amount, and it has no saving throw and no other damage.
 */
export function heldHealMatches(item, entry) {
  if (!entry || !isObj(entry.heal)) return false;
  const html = String(item?.system?.description?.value ?? "");
  if (/@Check\[/.test(html)) return false;
  if ([...html.matchAll(/@Damage\[/g)].length !== 1) return false;
  const heals = [...html.matchAll(HEAL_RE)];
  return heals.length === 1 && Number(heals[0][1]) === entry.heal.amount;
}

/**
 * The creatures `combatant` can use There, There on right now: held by THIS user (`deps.heldIds`, the live grab record), still Grabbed (the text
 * says Grabbed, not Restrained) and within reach (it embraces the creature). Never a defeated creature, an unheld one or one held by
 * someone else, and the user only when the entry says `includeSelf` (#3042). `deps`: `heldIds(combatant) -> id[]`, `hasCondition(actor, slug)`,
 * `inReach(combatant, target)`, `targetHasTrait(actor, slug)` (only for an entry with `targetTraits`: a held creature must carry every one), and
 * (#3122) `effectTraits`: the item's own emotion / mental traits (abilityEffectTraits); absent, both are assumed. A missing or throwing reader
 * fails closed. #3122: a target immune to those traits, or with no Hit Points missing, is dropped; an unreadable immunity list or HP is dropped too.
 * #3042: the user, when allowed, comes first and meets the same two gates (it is not dropped for being the user, but it needs Hit Points missing).
 */
export function heldHealTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps) return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) : undefined;
    } catch {
      return undefined;
    }
  };
  const held = safe(deps.heldIds, combatant);
  if (!Array.isArray(held)) return [];
  const heldSet = new Set(held);
  const traits = Array.isArray(deps.effectTraits) ? deps.effectTraits : EFFECT_IMMUNITY_TRAITS;
  const eligible = pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!heldSet.has(target.id)) return false;
    if (safe(deps.hasCondition, target.actor, "grabbed") !== true) return false;
    if (safe(deps.inReach, combatant, target) !== true) return false;
    // #3042: "an incorporeal creature it has Grabbed": every listed trait, read the way the blood-drain family reads one; unreadable fails closed.
    if (entry.targetTraits && !entry.targetTraits.every((t) => safe(deps.targetHasTrait, target.actor, t) === true)) return false;
    return heldHealBlock(target, traits) === null;
  });
  // #3042: "itself or ...": the user is a target too, with no hold, reach or trait test of its own; only the HP and immunity gates.
  if (entry.includeSelf === true && combatant.actor && !combatant.isDefeated && heldHealBlock(combatant, traits) === null) return [combatant, ...eligible];
  return eligible;
}

/**
 * #3122: why `target` cannot be healed by There, There right now: "immune" (to the ability's emotion / mental traits, or unreadable), "full"
 * (no Hit Points missing, or unreadable), else null. Shared by the offer (heldHealTargets) and the execution re-check (npc-held-heal-apply.mjs).
 */
export function heldHealBlock(target, traits) {
  let immune = true;
  try {
    immune = immuneToEffectTraits(target?.actor, traits);
  } catch {
    immune = true;
  }
  if (immune) return "immune";
  let missing = 0;
  try {
    missing = hpMissing(target);
  } catch {
    missing = 0;
  }
  return missing > 0 ? null : "full";
}

/** The one-line summary the reasoning model sees for an offered There, There (or, #3042, Mend Soul: itself or a held creature with the entry's traits). */
export function describeHeldHealOffer(entry, targetName) {
  const kind = entry.targetTraits ? `${entry.targetTraits.join(" ")} creature` : "creature";
  const held = `the ${kind} the user holds Grabbed`;
  const who = entry.includeSelf === true ? `itself or ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} the user holds Grabbed` : held;
  return `${targetName} regains ${entry.heal.amount} HP (${who}; nothing else changes)`;
}
