/**
 * #1686: the NPC own-state abilities (Dueling Dance, Aldori Parry, Twin Parry, Chug, No Retreat, Overtake Soul).
 * Pure predicates over the creature's own held items, HP and turn state (the evaluator in dungeon-combat.mjs
 * delegates to them), plus the reviewed table (data/npc-own-state-abilities.json, pinned per item by
 * `descriptionHash`).
 *
 * Held-item model, the module's own: a held item is `system.equipped.carryType === "held"` with the hands it
 * occupies in `handsHeld` (firearm-state.mjs handsHeldOf). The predicates take the list of held items, so they
 * are testable with stubs. A weapon is melee when it has no `system.range` (or its own `isRanged` says so).
 */
import { handsHeldOf } from "./firearm-state.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Items deliberately never offered, with why. `neverOffered` marks the ones that need state the module has no model of. */
export const LEFT_OUT = Object.freeze([
  { name: "One for All", reason: "an adjacent-ally aura whose bonus stacks across creatures' One for All (+2 when benefiting from more than one); pointer on #1590" },
  { name: "Restore My Masterpiece", reason: "heals a willing aberration or a creature the fleshwarper modified with fleshwarping, which the module does not record, and sets a one-day immunity; pointer on #1759" },
  { name: "Commanding Draw", reason: "draws a weapon from the Commandant's Scabbard and Strikes with fortune, once per hour; the scabbard and the draw-and-Strike are not modeled" },
  { name: "Black Cat Curse", reason: "a persisting curse (roll twice, take the lower, on attacks and saves) that ends on a later success or an hourly new Will save, with a 24-hour immunity" },
  { name: "Devour Soul", neverOffered: true, reason: "needs a trapped soul or a consumed victim (9 texts, with level-dependent bonuses and a one-minute immunity), state the module has no model of; Overtake Soul is the grabbed-creature variant" },
  { name: "Chant of Dominance", neverOffered: true, reason: "#3047: 'any creature damaged by the skullcrushers this turn' takes 1d6 persistent spirit, but the Orc Skullcrushers (a troop) have no Strike and deal their damage through the area actions Crush Skulls and Sacred Salvo, which the module does not execute and whose damage no damage-roll rule element reaches; the linked effect's own rule (selector inline-damage) is inert and a Strike-damage rule would never fire" },
  { name: "Consume Stone", neverOffered: true, reason: "needs the creature to be using Cling on unworked stone and leaves difficult terrain behind; neither state is modeled" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary|feat)-effects\.Item\.[A-Za-z0-9]{16}$/;
const SAVES = ["fortitude", "reflex", "will"];
const PERS = ["round", "minute", "hour", "day"];
const BONUS_TYPES = ["circumstance", "status", "item"];
// #3047: `always` is the predicate of an ability with nothing to check (Close Ranks); entries need a non-empty requirement list.
const PLAIN_PREDICATES = ["wieldingTwoMelee", "oneHandedWeaponHandFree", "handFree", "noAttackActionThisTurn", "always"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function predicateProblems(r) {
  const p = [];
  if (!isObj(r)) return ["predicate must be an object"];
  if (PLAIN_PREDICATES.includes(r.type)) noExtra(r, ["type"], `predicate ${r.type}`, p);
  else if (r.type === "onlyWielding" || r.type === "wielding") {
    noExtra(r, ["type", "name"], `predicate ${r.type}`, p);
    if (!isStr(r.name)) p.push(`predicate ${r.type}: name required`);
  } else if (r.type === "hpBelow") {
    noExtra(r, ["type", "value", "enemyAdjacent"], "predicate hpBelow", p);
    if (!posInt(r.value)) p.push("predicate hpBelow: value must be a positive integer");
    if (r.enemyAdjacent !== undefined && typeof r.enemyAdjacent !== "boolean") p.push("predicate hpBelow: enemyAdjacent must be a boolean");
  } else if (r.type === "inMarker") {
    // #1935: the creature stands in (or, with adjacent, beside) a GM-drawn Scene marker Region with this slug.
    noExtra(r, ["type", "slug", "adjacent"], "predicate inMarker", p);
    if (!isStr(r.slug) || !/^[a-z0-9][a-z0-9-]*$/.test(r.slug)) p.push("predicate inMarker: slug must be kebab-case");
    if (r.adjacent !== undefined && typeof r.adjacent !== "boolean") p.push("predicate inMarker: adjacent must be a boolean");
  } else p.push(`predicate type ${JSON.stringify(r?.type)} is not in the own-state set`);
  return p;
}

function effectProblems(e) {
  const p = [];
  if (!isObj(e)) return ["effect must be an object"];
  const uuid = (v, where) => {
    if (!EFFECT_UUID_RE.test(String(v))) p.push(`${where} must be a Compendium.pf2e.bestiary-effects or feat-effects item link`);
  };
  switch (e.kind) {
    case "acEffect":
      noExtra(e, ["kind", "bonus", "type", "until"], "effect acEffect", p);
      if (!posInt(e.bonus)) p.push("effect acEffect: bonus must be a positive integer");
      if (!BONUS_TYPES.includes(e.type)) p.push(`effect acEffect: type must be one of ${BONUS_TYPES.join("/")}`);
      if (e.until !== "nextTurn") p.push('effect acEffect: until must be "nextTurn"');
      return p;
    case "linkedEffect":
      noExtra(e, ["kind", "uuid", "condition"], "effect linkedEffect", p);
      uuid(e.uuid, "effect linkedEffect: uuid");
      if (e.condition !== undefined) {
        const c = e.condition;
        if (!isObj(c)) p.push("effect linkedEffect: condition must be an object");
        else {
          noExtra(c, ["slug", "value", "minutes"], "effect linkedEffect condition", p);
          if (!isStr(c.slug) || !posInt(c.value) || !posInt(c.minutes)) p.push("effect linkedEffect: condition needs slug, value and minutes");
        }
      }
      return p;
    case "twinParry":
      noExtra(e, ["kind", "plainUuid", "parryUuid"], "effect twinParry", p);
      uuid(e.plainUuid, "effect twinParry: plainUuid");
      uuid(e.parryUuid, "effect twinParry: parryUuid");
      return p;
    case "heal":
      noExtra(e, ["kind", "formula", "lockoutSeconds", "spendsCounter"], "effect heal", p);
      if (!HEAL_RE.test(String(e.formula))) p.push("effect heal: formula must be a number or dice formula");
      // #1935: a world-time lockout after the heal, and a creature counter the heal spends one of.
      if (e.lockoutSeconds !== undefined && !posInt(e.lockoutSeconds)) p.push("effect heal: lockoutSeconds must be a positive integer");
      if (e.spendsCounter !== undefined) {
        const c = e.spendsCounter;
        if (!isObj(c)) p.push("effect heal: spendsCounter must be an object");
        else {
          noExtra(c, ["key", "rollFormula", "sourceItem", "lifetimeSeconds"], "effect heal spendsCounter", p);
          if (c.lifetimeSeconds !== undefined && !(Number.isInteger(c.lifetimeSeconds) && c.lifetimeSeconds > 0)) p.push("effect heal spendsCounter: lifetimeSeconds must be a positive integer");
          if (!isStr(c.key) || !/^[a-z0-9][a-z0-9-]*$/.test(c.key)) p.push("effect heal spendsCounter: key must be kebab-case");
          if (!/^\d+d\d+(?:\+\d+)?$/.test(String(c.rollFormula))) p.push("effect heal spendsCounter: rollFormula must be a dice formula");
          const src = c.sourceItem;
          if (!isObj(src)) p.push("effect heal spendsCounter: sourceItem required");
          else {
            noExtra(src, ["name", "descriptionHash"], "effect heal spendsCounter sourceItem", p);
            if (!isStr(src.name)) p.push("effect heal spendsCounter: sourceItem.name required");
            if (!/^[0-9a-f]{14}$/.test(String(src.descriptionHash))) p.push("effect heal spendsCounter: sourceItem.descriptionHash must be 14 hex digits");
          }
        }
      }
      return p;
    case "killSave":
      noExtra(e, ["kind", "save", "dc", "traits", "tempHp", "effectUuid", "target"], "effect killSave", p);
      if (!SAVES.includes(e.save)) p.push(`effect killSave: save must be one of ${SAVES.join("/")}`);
      if (!posInt(e.dc)) p.push("effect killSave: dc must be a positive integer");
      if (e.traits !== undefined && !(Array.isArray(e.traits) && e.traits.every(isStr))) p.push("effect killSave: traits must be a list of strings");
      if (!posInt(e.tempHp)) p.push("effect killSave: tempHp must be a positive integer");
      uuid(e.effectUuid, "effect killSave: effectUuid");
      if (e.target !== "grabbedLiving") p.push('effect killSave: target must be "grabbedLiving"');
      return p;
    default:
      return [`effect kind ${JSON.stringify(e.kind)} is not one of acEffect/linkedEffect/twinParry/heal/killSave`];
  }
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "requirements", "effect", "parryTracked", "frequency", "reviewer", "fixture"], "entry", p);
  if (!/^own-state\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be own-state|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  // #1935: only a heal gated by its own counter (Consume Berries) may list no predicate; every other entry needs one.
  const counterGated = isObj(e.effect) && e.effect.kind === "heal" && isObj(e.effect.spendsCounter);
  if (!Array.isArray(e.requirements) || (!e.requirements.length && !counterGated)) p.push("requirements must be a non-empty list of predicates");
  else e.requirements.forEach((r, i) => p.push(...predicateProblems(r).map((m) => `requirements[${i}]: ${m}`)));
  p.push(...effectProblems(e.effect));
  if (typeof e.parryTracked !== "boolean") p.push("parryTracked must be a boolean");
  if (e.frequency !== undefined && !(isObj(e.frequency) && posInt(e.frequency.max) && PERS.includes(e.frequency.per) && Object.keys(e.frequency).length === 2)) p.push(`frequency must be { max, per: ${PERS.join("/")} }`);
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors data/schema/npc-own-state-abilities.schema.json. */
export function validateOwnStateTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no own-state ability is
 * offered); failures are not cached. */
export async function loadOwnStateTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-own-state-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateOwnStateTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1686: skipping own-state table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1686: own-state table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadOwnStateTable` has resolved. */
export function getOwnStateTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setOwnStateTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function ownStateEntryFor(item, table = getOwnStateTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The `parseSelfAbility` descriptor for a table entry: family `ownState`, the entry's explicit requirements,
 * the item's own frequency, and the effect and parry flag under `params`. No `params.effectUuid`: the
 * generic self-effect path does not apply (the own-state executor does). */
export function descriptorFromOwnStateEntry(entry, item = null) {
  return {
    family: "ownState",
    cost: entry.cost,
    frequency: item?.system?.frequency ?? null,
    requirements: entry.requirements,
    rechargeFormula: null,
    crossRecharge: null,
    glowRider: false,
    corpse: null,
    conditions: [],
    params: { effect: entry.effect, parryTracked: entry.parryTracked },
    ownStateEntryKey: entry.key,
  };
}

const isWeapon = (i) => i?.type === "weapon";
const isMelee = (w) => !(w?.isRanged ?? !!w?.system?.range);

/** The held items that occupy at least one hand. */
const occupying = (heldItems) => (heldItems ?? []).filter((i) => handsHeldOf(i) > 0);

/** Two held melee weapons, one in each hand: nothing else in the hands, each weapon in one hand, neither ranged. */
export function wieldingTwoMelee(heldItems) {
  const items = occupying(heldItems);
  return items.length === 2 && items.every((i) => isWeapon(i) && isMelee(i) && handsHeldOf(i) === 1);
}

/** Exactly one held melee weapon, in one hand, the other hand free (no shield, no second item, no two-handed grip). */
export function oneHandedWeaponHandFree(heldItems) {
  const items = occupying(heldItems);
  return items.length === 1 && isWeapon(items[0]) && isMelee(items[0]) && handsHeldOf(items[0]) === 1;
}

/** The only thing held is one weapon, in one hand, whose name includes `name` (lower case): Aldori Parry's
 * "wields only an Aldori dueling sword" (the free other hand follows from the single item in one hand). */
export function onlyWielding(heldItems, name) {
  const items = occupying(heldItems);
  return items.length === 1 && isWeapon(items[0]) && handsHeldOf(items[0]) === 1 && String(items[0].name ?? "").toLowerCase().includes(String(name ?? "").toLowerCase());
}

/** Current HP is below `value` ("fewer than 12 Hit Points"). */
export function hpBelow(actor, value) {
  const hp = actor?.system?.attributes?.hp?.value;
  return typeof hp === "number" && hp < value;
}

/** Any held weapon carries `trait` (Twin Parry's "either weapon has the parry trait"). */
export function anyWeaponHasTrait(heldItems, trait) {
  return occupying(heldItems).some((i) => isWeapon(i) && (i.system?.traits?.value ?? []).includes(trait));
}

/**
 * #1686 (removable): real bestiary sheets (Jamandi Aldori, Vorens) carry their weapon as `carryType: "worn"`,
 * `handsHeld: 0`, next to a `melee` Strike, so the held-items model alone never sees them wielding anything.
 * When the actor holds NOTHING at all (no item with a hand held), its single worn non-ranged melee weapon is
 * read as a one-handed held weapon with the other hand free (the sheet shows both hands empty). Not applied
 * when anything is held, with several worn melee weapons, or for `wieldingTwoMelee`. Remove when the sheets
 * carry real held state.
 * @param {object[]} heldItems the items with carryType held; @param {object[]} allItems every item on the actor
 */
export function withWornMeleeFallback(heldItems, allItems) {
  const held = heldItems ?? [];
  if (occupying(held).length) return held;
  const worn = Array.from(allItems ?? []).filter((i) => isWeapon(i) && i.system?.equipped?.carryType === "worn" && isMelee(i));
  if (worn.length !== 1) return held;
  const w = worn[0];
  return [{ type: "weapon", name: w.name, isRanged: false, system: w.system, handsHeld: 1 }];
}
