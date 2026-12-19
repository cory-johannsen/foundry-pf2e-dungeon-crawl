/**
 * #2730: the Bergworm's and Bergworm Tyrant's Gnaw (pf2e 8.7.2, 1 action): "Requirements The bergworm has a creature Grabbed from its jaws
 * Strike. Effect ... This deals 1d10 piercing damage and 1d6 cold damage [Tyrant: 1d8 cold]. A creature that takes cold damage in this way is
 * Clumsy 1 until it receives any kind or amount of healing." Two reviewed entries of #2023's grab-save table (data/npc-grab-save-abilities.json),
 * pinned by `descriptionHash`, no saving throw.
 *
 * The PURE part, delegated to from npc-grab-save.mjs (validator, matcher, offer rule, summary), as smothering-grasp.mjs is. The executor is
 * npc-gnaw-apply.mjs. No Foundry and no combat imports.
 */

export const GNAW_ABILITY = "gnaw";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;
const FIELDS = ["key", "ability", "name", "descriptionHash", "requires", "limb", "damage", "untilHealed", "limitations", "reviewer", "fixture"];
/** The one damage list the text gives: piercing, then cold (the cold part is what Clumsy hangs on). */
const SHAPE = [["piercing"], ["cold"]];

/** The problems of one Gnaw entry (empty when valid). */
export function gnawProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== GNAW_ABILITY) p.push(`ability must be ${GNAW_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== "heldGrabbedByLimb") p.push("gnaw requires heldGrabbedByLimb");
  if (typeof e.limb !== "string" || !/^[a-z-]+$/.test(e.limb)) p.push("limb must be a strike slug");
  const d = e.damage;
  if (!Array.isArray(d) || d.length !== SHAPE.length) p.push("damage must be [{ formula, type }] for piercing then cold");
  else {
    d.forEach((part, i) => {
      if (!isObj(part) || !DAMAGE_RE.test(String(part.formula)) || part.type !== SHAPE[i][0]) p.push(`damage[${i}] must be { formula, type: ${SHAPE[i][0]} }`);
      else for (const k of Object.keys(part)) if (!["formula", "type"].includes(k)) p.push(`damage[${i}]: unknown field ${JSON.stringify(k)}`);
    });
  }
  const u = e.untilHealed;
  if (!isObj(u) || u.conditionSlug !== "clumsy" || u.value !== 1 || u.whenDamageType !== "cold" || Object.keys(u).length !== 3) p.push("untilHealed must be { conditionSlug: clumsy, value: 1, whenDamageType: cold }");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

const PAIR_RE = /@Damage\[(\d+d\d+(?:\+\d+)?)\[([a-z]+)\],(\d+d\d+(?:\+\d+)?)\[([a-z]+)\]\]/;

/**
 * True when `item` is the item `entry` pins (name and hash, checked by the caller's lookup): the item's own `@Damage` enricher carries exactly the
 * entry's two parts in order, and the text has no saving throw. A changed text drops the entry.
 */
export function gnawMatches(item, entry) {
  if (!entry || !Array.isArray(entry.damage) || entry.damage.length !== 2) return false;
  const html = String(item?.system?.description?.value ?? "");
  const m = html.match(PAIR_RE);
  if (!m || /@Check\[/.test(html)) return false;
  const [a, b] = entry.damage;
  return m[1] === a.formula && m[2] === a.type && m[3] === b.formula && m[4] === b.type;
}

/**
 * The creatures `combatant` can use Gnaw on right now: held by THIS user with the entry's limb (the live grab record's `limb`: a claws grab, an
 * Athletics grab with no limb, another grabber's creature and a stale record never count), still Grabbed (the text says Grabbed, not Restrained),
 * and within reach. `deps`: `heldLimbs(combatant) -> [{ id, limb }]`, `hasCondition(actor, slug)`, `inReach(combatant, target)`. A missing or
 * throwing reader fails closed. A creature already Clumsy from this source is still offered: the damage still lands.
 */
export function gnawTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps) return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) : undefined;
    } catch {
      return undefined;
    }
  };
  const held = safe(deps.heldLimbs, combatant);
  if (!Array.isArray(held)) return [];
  const byJaws = new Set(held.filter((h) => h && h.limb === entry.limb).map((h) => h.id));
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!byJaws.has(target.id)) return false;
    if (safe(deps.hasCondition, target.actor, "grabbed") !== true) return false;
    return safe(deps.inReach, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered Gnaw. */
export function describeGnawOffer(entry, targetName) {
  const [a, b] = entry.damage;
  return `${targetName} takes ${a.formula} ${a.type} and ${b.formula} ${b.type} damage; if it takes ${entry.untilHealed.whenDamageType} damage it is ${entry.untilHealed.conditionSlug.charAt(0).toUpperCase()}${entry.untilHealed.conditionSlug.slice(1)} ${entry.untilHealed.value} until it receives healing`;
}

