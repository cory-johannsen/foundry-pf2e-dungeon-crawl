/**
 * #2369: the five "Drain Blood" abilities that are not the drink shape of #1684 or the Blood Drain family of #2367 / #2368 (Sabosan, Drainberry
 * Bush, Strangleroot, Fulthrethu, Anophilex). They are entries of #2023's grab-save table (data/npc-grab-save-abilities.json), each pinned
 * per item by `descriptionHash`; this is their PURE part: the validator (`variantProblems`), the matcher (`variantMatches`: the item's own
 * `@Check` DC and `@Damage` must equal the entry's), the offer rule (`variantTargets`) and the one-line summary the reasoning model sees.
 * No Foundry imports. The executor is npc-drain-variants-apply.mjs; the Anophilex's passive rider is drain-blood-rider.mjs.
 *
 * RAW (pf2e 8.7.2 texts, see the entries' `reviewer`): none of the five says "until healed", so the Drained is the ordinary condition.
 *
 * #2370 adds a sixth, the Middenworm's Blood Drain (`middenwormDrain`): any Grabbed, Paralyzed, Restrained or Unconscious opponent within
 * reach (held or not), a Fortitude save, Drained that rises by 1 to a maximum of 4, and a restricted Quickened for the worm.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { isWilling } from "./willing-signal.mjs"; // #3244

export const VARIANT_ABILITIES = Object.freeze(["sabosanDrain", "drainberryDrain", "strangleDrain", "fulthrethuDrain", "anophilexDrain", "middenwormDrain"]);

/** Per ability: the requirement it has, whether it rolls a save, whether it deals damage, whether it needs a living target. */
const SPEC = Object.freeze({
  sabosanDrain: { requires: "heldGrabbedOrRestrained", save: true, damage: false, living: false },
  drainberryDrain: { requires: "heldGrabbed", save: true, damage: true, living: true },
  strangleDrain: { requires: "heldRestrained", save: false, damage: true, living: false },
  fulthrethuDrain: { requires: "adjacentRestrainedOrUnconscious", save: false, damage: false, living: false },
  anophilexDrain: { requires: "strikeRider", save: true, damage: false, living: false },
  middenwormDrain: { requires: "grabbedParalyzedRestrainedOrUnconscious", save: true, damage: false, living: false },
});

/** #2370: the conditions that make a creature a legal Middenworm victim ("A Grabbed, Paralyzed, Restrained, Unconscious, or willing creature"); "willing" is the GM-set flag (`isWilling`, #3244), tested beside these. */
const WIDE_CONDITIONS = Object.freeze(["grabbed", "paralyzed", "restrained", "unconscious"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;
const DICE_RE = /^\d+d\d+$/;
const DRAINED_VALUES = [1, 2];
const ENFEEBLED_VALUES = [1, 2];
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

/** `{ conditionSlug, value }` (plus `extra` keys): the slug and value must be one of the allowed. */
function condProblems(c, where, slug, values, p, extra = []) {
  if (!isObj(c)) return p.push(`${where} must be an object`);
  noExtra(c, ["conditionSlug", "value", ...extra], where, p);
  if (c.conditionSlug !== slug) p.push(`${where}.conditionSlug must be ${slug}`);
  if (!values.includes(c.value)) p.push(`${where}.value must be one of ${values.join("/")}`);
}

/** `variant.quickened`: a restricted extra action (Strike and/or Stride only) on the user's NEXT round. */
function quickenedProblems(q, p) {
  if (!isObj(q)) return p.push("variant.quickened must be an object");
  noExtra(q, ["restrictTo", "round"], "variant.quickened", p);
  if (!(Array.isArray(q.restrictTo) && q.restrictTo.length > 0 && q.restrictTo.every((x) => x === "strike" || x === "stride"))) p.push("variant.quickened.restrictTo must be strike and/or stride only");
  if (q.round !== "next") p.push("variant.quickened.round must be next");
}

function variantFieldProblems(e, v, p) {
  switch (e.ability) {
    case "sabosanDrain":
      noExtra(v, ["onFail", "tempHpFromHpLost"], "variant", p);
      condProblems(v.onFail, "variant.onFail", "drained", DRAINED_VALUES, p);
      if (v.tempHpFromHpLost !== true) p.push("variant.tempHpFromHpLost must be true");
      break;
    case "drainberryDrain":
      noExtra(v, ["scope", "onFail", "onCritFail"], "variant", p);
      if (v.scope !== "allHeld") p.push("variant.scope must be allHeld");
      condProblems(v.onFail, "variant.onFail", "drained", DRAINED_VALUES, p);
      condProblems(v.onCritFail, "variant.onCritFail", "drained", DRAINED_VALUES, p, ["damageMultiplier"]);
      if (isObj(v.onCritFail) && v.onCritFail.damageMultiplier !== 2) p.push("variant.onCritFail.damageMultiplier must be 2");
      break;
    case "strangleDrain": {
      noExtra(v, ["cost", "firstDrain"], "variant", p);
      if (![1, 2, 3].includes(v.cost)) p.push("variant.cost must be 1, 2 or 3 actions");
      const f = v.firstDrain;
      if (!isObj(f)) p.push("variant.firstDrain must be an object");
      else {
        noExtra(f, ["conditionSlug", "start", "killAt", "healDealt"], "variant.firstDrain", p);
        if (f.conditionSlug !== "drained") p.push("variant.firstDrain.conditionSlug must be drained");
        if (!posInt(f.start)) p.push("variant.firstDrain.start must be a positive integer");
        if (!posInt(f.killAt)) p.push("variant.firstDrain.killAt must be a positive integer");
        if (f.healDealt !== true) p.push("variant.firstDrain.healDealt must be true");
      }
      break;
    }
    case "fulthrethuDrain":
      noExtra(v, ["floor", "tempHpRoll"], "variant", p);
      condProblems(v.floor, "variant.floor", "drained", DRAINED_VALUES, p);
      if (!(isStr(v.tempHpRoll) && DICE_RE.test(v.tempHpRoll))) p.push("variant.tempHpRoll must be dice like 4d4");
      break;
    case "middenwormDrain":
      noExtra(v, ["onFail", "maxDrained", "quickened"], "variant", p);
      condProblems(v.onFail, "variant.onFail", "drained", [1], p);
      if (v.maxDrained !== 4) p.push("variant.maxDrained must be 4");
      quickenedProblems(v.quickened, p);
      break;
    default: {
      noExtra(v, ["attackEffect", "limb", "targetHasPersistent", "onFail", "onCritFail", "quickened"], "variant", p);
      if (!(isStr(v.attackEffect) && /^[a-z-]+$/.test(v.attackEffect))) p.push("variant.attackEffect must be an attack-effect slug");
      if (!(isStr(v.limb) && /^[a-z-]+$/.test(v.limb))) p.push("variant.limb must be the Strike's slug");
      if (v.targetHasPersistent !== "bleed") p.push("variant.targetHasPersistent must be bleed");
      condProblems(v.onFail, "variant.onFail", "enfeebled", ENFEEBLED_VALUES, p);
      condProblems(v.onCritFail, "variant.onCritFail", "enfeebled", ENFEEBLED_VALUES, p);
      quickenedProblems(v.quickened, p);
    }
  }
}

/** The problems of one variant entry (empty when it is valid). Called by `validateGrabSaveTable`'s entry validator for a variant ability. */
export function variantProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "ability", "name", "descriptionHash", "requires", "save", "dc", "damage", "livingTarget", "variant", "limitations", "reviewer", "fixture"], "entry", p);
  const spec = SPEC[e.ability];
  if (!spec) return [...p, `ability must be one of ${VARIANT_ABILITIES.join("/")}`];
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== spec.requires) p.push(`${e.ability} requires ${spec.requires}`);
  if (spec.save) {
    if (e.save !== "fortitude") p.push("save must be fortitude");
    if (!posInt(e.dc)) p.push("dc must be a positive integer");
  } else if (e.save !== undefined || e.dc !== undefined) p.push(`${e.ability} has no save`);
  if (spec.damage) {
    const d = e.damage;
    if (!isObj(d) || !DAMAGE_RE.test(String(d.formula)) || !isStr(d.type)) p.push("damage must be { formula, type }");
    else noExtra(d, ["formula", "type"], "damage", p);
  } else if (e.damage !== undefined) p.push(`${e.ability} has no damage`);
  if ((e.livingTarget === true) !== spec.living || (e.livingTarget !== undefined && e.livingTarget !== true)) p.push(spec.living ? "livingTarget must be true" : "livingTarget is only for the Drainberry Bush");
  if (!isObj(e.variant)) p.push("variant must be an object");
  else variantFieldProblems(e, e.variant, p);
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

const CHECK_RE = /@Check\[([^\]]*)\]/;
const DAMAGE_ENRICHER_RE = /@Damage\[\(?(\d+d\d+(?:\+\d+)?)\)?\[([a-z]+)\]\]/;

/**
 * True when `item` is the item `entry` pins: the name and description hash equal the entry's, the item's own Fortitude `@Check` (not a
 * basic one) carries the entry's DC, and its first `@Damage` carries the entry's formula and type. An entry without a save must carry no
 * `@Check`; one without damage must carry no `@Damage` (a changed text drops the entry).
 */
export function variantMatches(item, entry) {
  if (!item || !entry || item.name !== entry.name) return false;
  const html = String(item.system?.description?.value ?? "");
  if (descriptionHash(html) !== entry.descriptionHash) return false;
  const check = html.match(CHECK_RE);
  if (entry.dc === undefined) {
    if (check) return false;
  } else {
    if (!check) return false;
    const parts = check[1].split("|");
    const dc = parts.find((x) => x.startsWith("dc:"));
    if (parts[0] !== "fortitude" || parts.includes("basic") || Number(dc?.slice(3)) !== entry.dc) return false;
  }
  if (entry.damage === undefined) return !/@Damage\[/.test(html);
  const dmg = html.match(DAMAGE_ENRICHER_RE);
  return !!dmg && dmg[1] === entry.damage.formula && dmg[2] === entry.damage.type;
}

const HELD_CONDITIONS = Object.freeze({ heldGrabbedOrRestrained: ["grabbed", "restrained"], heldGrabbed: ["grabbed"], heldRestrained: ["restrained"] });

/**
 * The creatures `combatant` can use the variant `entry` on right now. `pool` is the user's opponents (a willing or allied creature is never
 * drained, as in #1684 and #2023). `deps`: `heldIds(combatant) -> id[]` (the creatures the user really holds), `hasCondition(actor, slug)`,
 * `inReach(combatant, target)`, `isLiving(actor)`, `adjacent(combatant, target)` (5 ft, footprint-aware). Every missing or throwing reader
 * fails closed. The Anophilex entry (a passive rider) is never a candidate. "Held" is per target (a grabber may hold several, #1917).
 *
 * The Fulthrethu text reads "an adjacent, Restrained, or Unconscious creature": the literal three-way list would make "adjacent" alone
 * enough (or allow drinking from afar), so the dispatcher decided the reading is adjacent AND (Restrained or Unconscious), held or not.
 */
export function variantTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !SPEC[entry.ability] || entry.requires === "strikeRider") return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) === true : false;
    } catch {
      return false;
    }
  };
  const heldRule = HELD_CONDITIONS[entry.requires];
  let held = new Set();
  if (heldRule) {
    try {
      held = new Set((typeof deps.heldIds === "function" ? deps.heldIds(combatant) : null) ?? []);
    } catch {
      held = new Set();
    }
  }
  const found = pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (heldRule) {
      if (!held.has(target.id) || !heldRule.some((slug) => safe(deps.hasCondition, target.actor, slug))) return false;
      if (entry.livingTarget && !safe(deps.isLiving, target.actor)) return false;
      return safe(deps.inReach, combatant, target);
    }
    if (entry.requires === "grabbedParalyzedRestrainedOrUnconscious") {
      // #2370 (Middenworm): any of the four conditions, held by anyone or no one, within reach (the tails'; the caller's `inReach`).
      if (!WIDE_CONDITIONS.some((slug) => safe(deps.hasCondition, target.actor, slug)) && !isWilling(target.actor)) return false; // #3244: or willing
      return safe(deps.inReach, combatant, target);
    }
    // adjacentRestrainedOrUnconscious
    if (!["restrained", "unconscious"].some((slug) => safe(deps.hasCondition, target.actor, slug))) return false;
    return safe(deps.adjacent, combatant, target);
  });
  // "all creatures it has grabbed": one candidate stands for them all; the executor re-reads every held creature.
  return entry.variant?.scope === "allHeld" ? found.slice(0, 1) : found;
}

/** The one-line summary the reasoning model sees for an offered variant. */
export function describeVariantOffer(entry, targetName) {
  const v = entry.variant;
  const t = targetName;
  switch (entry.ability) {
    case "sabosanDrain":
      return `${t} rolls Fortitude DC ${entry.dc} (not basic); on a failure or critical failure it becomes Drained ${v.onFail.value} and the user gains temporary Hit Points equal to the HP ${t} lost to the Drained`;
    case "drainberryDrain":
      return `every creature the user holds Grabbed (starting with ${t}) rolls Fortitude DC ${entry.dc} (not basic); on a failure it takes ${entry.damage.formula} ${entry.damage.type} damage and becomes Drained ${v.onFail.value}; on a critical failure double damage and Drained ${v.onCritFail.value}`;
    case "strangleDrain":
      return `${t} takes ${entry.damage.formula} ${entry.damage.type} damage (no save) and becomes Drained ${v.firstDrain.start} and the user regains the damage dealt; if ${t} is already drained its Drained rises by 1 instead with no healing, and it dies at Drained ${v.firstDrain.killAt}`;
    case "fulthrethuDrain":
      return `${t} (adjacent, Restrained or Unconscious) becomes Drained ${v.floor.value} (never lowering a higher value) and the user gains ${v.tempHpRoll} temporary Hit Points`;
    case "middenwormDrain":
      return `${t} rolls Fortitude DC ${entry.dc} (not basic); on a failure or critical failure it becomes Drained ${v.onFail.value}, or its Drained rises by 1 to a maximum of Drained ${v.maxDrained}; whatever the save, the user becomes Quickened until the end of its next turn (Strike or Stride only)`;
    default:
      return `on a hit of its ${v.limb} Strike against a creature taking persistent ${v.targetHasPersistent} damage, the creature rolls Fortitude DC ${entry.dc} (not basic): Enfeebled ${v.onFail.value} on a failure, Enfeebled ${v.onCritFail.value} on a critical failure, and the user is Quickened on the following round (Strike or Stride only)`;
  }
}
