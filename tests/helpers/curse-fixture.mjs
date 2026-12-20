// #2763: shared stand-ins for the Death Grip / Devour Life / Opkherab / wasting-curse tests. Real pf2e 8.7.2 items from the committed slice
// (tests/fixtures/curse-abilities-slice.json); every actor carries the live shape of the fields the code reads: `attributes.immunities: []`
// (live pf2e: an Array of Immunity objects), `system.attributes.hp { value, max, temp }`, traits as a Set when `live`, effects in `items` AND
// `itemTypes.effect`, a Collection for `items` when `live`.
import { readFileSync } from "node:fs";
import { vi } from "vitest";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const SLICE = JSON.parse(readFileSync(new URL("../fixtures/curse-abilities-slice.json", import.meta.url), "utf8"));
export const DEATH_GRIP_HASH = { Unrisen: "1662627e78da5c", "The Mistake": "1fd2ab59393cae", "Unrisen Slithermaw": "02e270c40eaf87", Opkherab: "0e77c524ccf4f0" };
export const DEVOUR_LIFE_HASH = "00e9d439e2dded";
export const WASTING_CURSE_HASH = "1e29151aa537cc";

export const realItem = (actor, name) => {
  const f = SLICE.entries.find((e) => e.actor === actor && e.name === name);
  if (!f) throw new Error(`the slice has no ${actor}: ${name}`);
  return { id: `i-${actor}-${name}`.replace(/\W+/g, "-"), name: f.name, type: f.item.type, system: structuredClone(f.item.system) };
};
export const spellTraits = (name) => structuredClone(SLICE.spells.find((s) => s.name === name).system.traits.value);

/** Foundry's Collection: a Map whose iterator yields the values. */
export class Collection extends Map {
  *[Symbol.iterator]() { yield* this.values(); }
  get contents() { return Array.from(this.values()); }
}

/**
 * An actor with live-shaped fields and an embedded-item store. `live`: Set traits, a Collection for `items`. `conditions`: { slug: value }.
 * createEmbeddedDocuments / deleteEmbeddedDocuments keep `items` and `itemTypes.effect` in step.
 */
export function makeActor({ id, name = id, type = "npc", traits = [], live = false, conditions = {}, hp = { value: 20, max: 20, temp: 0 }, immunities = [], hasPlayerOwner = false, items = [] } = {}) {
  const store = [...items];
  const actor = {
    id, name, type, uuid: `Actor.${id}`, hasPlayerOwner,
    system: { traits: { value: traits }, attributes: { hp: { ...hp } } },
    attributes: { immunities: [...immunities] },
    traits: live ? new Set(traits) : traits,
    conditionMap: { ...conditions },
    itemTypes: { effect: [], action: [] },
    update: vi.fn(async (changes) => { if ("system.attributes.hp.temp" in changes) actor.system.attributes.hp.temp = changes["system.attributes.hp.temp"]; if ("system.attributes.hp.value" in changes) actor.system.attributes.hp.value = changes["system.attributes.hp.value"]; }),
    applyDamage: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
  };
  const sync = () => {
    actor.itemTypes.effect = store.filter((i) => i.type === "effect");
    actor.itemTypes.action = store.filter((i) => i.type === "action");
    actor.items = live ? new Collection(store.map((i) => [i.id, i])) : [...store];
  };
  Object.defineProperty(actor, "conditions", { get: () => Object.entries(actor.conditionMap).map(([slug, value]) => ({ slug, value })) });
  actor.getCondition = (slug) => (slug in actor.conditionMap ? { slug, value: actor.conditionMap[slug] } : null);
  actor.hasCondition = (slug) => slug in actor.conditionMap;
  actor.increaseCondition = vi.fn(async (slug) => { actor.conditionMap[slug] = (actor.conditionMap[slug] ?? 0) + 1; });
  actor.decreaseCondition = vi.fn(async (slug) => { if ((actor.conditionMap[slug] ?? 0) <= 1) delete actor.conditionMap[slug]; else actor.conditionMap[slug] -= 1; });
  let n = 0;
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => { const d = { id: `fx${++n}`, ...structuredClone(s), slug: s.system?.slug, delete: async () => actor.deleteEmbeddedDocuments("Item", [d.id]) }; store.push(d); sync(); return d; }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const i of ids) { const k = store.findIndex((e) => e.id === i); if (k >= 0) store.splice(k, 1); } sync(); return []; });
  actor.store = store;
  sync();
  return actor;
}

/**
 * The pf2e `Immunity` live shape: a row with a `type`, `exceptions` and a `test(rollOptionSet)`. pf2e 8.7.2's IWR#describe has no case for
 * "death-effects" or "curse" (it answers `unhandled:<type>`, which no roll option ever has), so `test` is false for them and the system itself
 * reads the type (pf2e.mjs 33926: `immunities.some((e) => e.type === "death-effects")`).
 */
export const liveImmunity = (type) => ({ type, exceptions: [], test: () => false });
