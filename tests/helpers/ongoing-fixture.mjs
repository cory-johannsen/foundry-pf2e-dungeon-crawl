// #2381: shared fixtures for the ongoing-effect abilities. Every item comes from the REAL pf2e 8.7.2 creature files, read through
// tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly). Targets, combats and effects are hand-built stand-ins.
//
// Live shapes (checked against pf2e 8.7.2 and the module's own readers):
//   - an action item's `slug` is null in the pack and set on a prepared item; `item.traits` is a Set live, `system.traits.value` an Array.
//   - `actor.itemTypes.effect` / `.condition` are Arrays; an effect's module flags are an object at `flags["pf2e-dungeon-crawl"]`,
//     its `system.duration` is `{ value, unit, expiry }` and its `system.rules` an Array; a condition's badge is `system.value.value`
//     (a number, or null for a valueless condition) and `actor.getCondition(slug)?.value` reads it.
//   - `game.time.worldTime` is a number of seconds.
//   - `combat.combatants` is a Foundry Collection live, an Array in older fixtures.
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);

/** [creature file under the packs dir, ability name, descriptionHash] for every shipped row, keyed by the row's key suffix. */
export const SOURCES = {
  braincloud: ["pathfinder-bestiary-2/shoggti.json", "Braincloud", "09dc9624cd5159"],
  dancers: ["pathfinder-monster-core/caligni-dancer.json", "Dancer's Curse", "1755d218b9515c"],
  "prediction-hag": ["pathfinder-monster-core-2/moon-hag.json", "Dreadful Prediction", "1b09a92eaee765"],
  "prediction-sister": ["revenge-of-the-runelords-bestiary/book-2-crypt-of-runes/bittersweet-sister.json", "Dreadful Prediction", "1808787cab890d"],
  vanth: ["pathfinder-monster-core/vanth.json", "Vanth's Curse", "0d1ee9dbcd9a5d"],
  "vanth-warrior": ["blood-lords-bestiary/book-6-ghost-kings-rage/vanth-warrior.json", "Vanth's Curse", "0cc8cf8fffd126"],
  isolating: ["pathfinder-monster-core/seraptis.json", "Isolating Words", "00e76be8106dfc"],
  critique: ["pathfinder-monster-core-2/aphorite-sharpshooter.json", "Hurtful Critique", "069a3ebddd5439"],
  wrath: ["pathfinder-monster-core-2/theletos.json", "Wrath of Fate", "028070aaca8ee8"],
  lamia: ["pathfinder-monster-core/lamia.json", "Lamia's Caress", "1900008b1c9558"],
  ishti: ["age-of-ashes-bestiary/book-5-against-the-scarlet-triad/ishti.json", "Matriarch's Caress", "1356ea22499936"],
  matriarch: ["pathfinder-monster-core/lamia-matriarch.json", "Matriarch's Caress", "19cad9362fd0c9"],
  "beckoning-27": ["curtain-call-bestiary/book-2-singer-stalker-skinsaw-man/rusalka.json", "Beckoning Call", "00393470154c30"],
  "beckoning-29": ["pathfinder-monster-core-2/rusalka.json", "Beckoning Call", "028273f1c965e6"],
  trill: ["pathfinder-bestiary-2/frost-worm.json", "Worm Trill", "0ad042f0011163"],
  fiddle: ["pathfinder-bestiary/grig.json", "Fiddle", "1762ca119d2fe7"],
  "fiddle-elite": ["pfs-season-5-bestiary/quests/elite-grig-pfs-q18.json", "Fiddle", "1c5e908334db63"],
};

const files = new Map();
const fileOf = (rel) => {
  if (!files.has(rel)) files.set(rel, JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8")));
  return files.get(rel);
};

/** The real creature file (pack source shape) for a SOURCES key. */
export const creatureOf = (id) => structuredClone(fileOf(SOURCES[id][0]));

/** The real item (pack source shape). */
export const packItem = (id) => structuredClone(fileOf(SOURCES[id][0]).items.find((i) => i.name === SOURCES[id][1] && i.type === "action"));

/** The item as the module reads it: the pack shape with an id, or the live shape (slug set, traits a Set). */
export function ongoingItem(id, { live = false, itemId = `og-${id}` } = {}) {
  const item = { ...packItem(id), id: itemId, uuid: `Actor.src.Item.${itemId}`, slug: null };
  if (live) {
    item.slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    item.traits = new Set(item.system.traits.value);
  }
  return item;
}

/** A Foundry Collection stand-in: a Map of id -> document that iterates its values. */
export class Collection extends Map {
  constructor(docs = []) {
    super(docs.map((d) => [d.id, d]));
  }
  [Symbol.iterator]() {
    return this.values();
  }
  get contents() {
    return [...this.values()];
  }
  filter(fn) {
    return this.contents.filter(fn);
  }
  find(fn) {
    return this.contents.find(fn);
  }
  some(fn) {
    return this.contents.some(fn);
  }
  map(fn) {
    return this.contents.map(fn);
  }
}

/** A live-shaped condition item: the badge is `system.value.value`. */
export const conditionItem = (slug, value = null, id = `cond-${slug}`) => ({ id, slug, type: "condition", value, system: { slug, value: { value, isValued: value != null } } });

/** A live-shaped module effect item carrying an ongoing record. */
export const recordEffect = (record, { id = "eff1", unit = "unlimited", value = -1 } = {}) => ({
  id, type: "effect", name: `${record.sourceAbility} (effect)`,
  flags: { [MODULE_ID]: { ongoing: structuredClone(record) } },
  system: { duration: { value, unit, expiry: "turn-start", sustained: false }, rules: [] },
});

/** A plain record with the plan's fields. */
export const baseRecord = (over = {}) => ({
  key: "ongoing|lamia-s-caress|lamia-1900", sourceAbility: "Lamia's Caress", sourceCombatantId: "src", sourceActorId: "actor-src",
  save: { stat: "will", dc: 23 }, grants: [{ slug: "stupefied", value: 1 }], expiresAt: null, nextSaveAt: null,
  decay: { everySeconds: 86400, nextAt: 1000 + 86400 }, maxValue: 4, extendRounds: 0, immuneUntil: null, ...over,
});
