// #2965: combatant / combat fixtures in the LIVE shapes the controlled-creature code reads: a flag-bearing combatant
// (`getFlag`/`setFlag`/`unsetFlag` over a flags object, v14 Document-like), a Collection-like `combatants` (Map subclass with
// `contents` and `filter`/`find`) beside the plain-array shape, and an actor whose conditions come from `getCondition`.
import { vi } from "vitest";

export const M = "pf2e-dungeon-crawl";

export class Collection extends Map {
  [Symbol.iterator]() { return this.values(); } // Foundry's Collection iterates its values, not its entries
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  map(fn) { return this.contents.map(fn); }
}

/** A combatant with a token (`disposition`), a force flag, and a live-style actor. */
export function combatant(id, { disposition = 1, force = null, type = "npc", flags = {}, defeated = false, conditions = [], hp = 20, temp = 0 } = {}) {
  const store = { [M]: { agentControlled: true, ...flags } };
  const c = {
    id, name: id, isDefeated: defeated, flags: store,
    token: { id: `t-${id}`, disposition, x: 0, y: 0, flags: force ? { [M]: { forceId: force } } : {}, getFlag: (m, k) => (force && m === M && k === "forceId" ? force : undefined) },
    getFlag: (m, k) => (k in (store[m] ?? {}) ? structuredClone(store[m][k]) : undefined),
    setFlag: vi.fn(async (m, k, v) => { (store[m] ??= {})[k] = structuredClone(v); }),
    unsetFlag: vi.fn(async (m, k) => { delete (store[m] ?? {})[k]; }),
    actor: null,
  };
  const held = conditions.map((slug) => ({ slug, value: null, flags: {} }));
  c.actor = {
    id: `a-${id}`, type, name: id,
    conditions: held,
    getCondition: (slug) => held.find((x) => x.slug === slug) ?? null,
    hasCondition: (slug) => held.some((x) => x.slug === slug),
    increaseCondition: vi.fn(async (slug) => { if (!held.some((x) => x.slug === slug)) held.push({ slug, value: null }); }),
    decreaseCondition: vi.fn(async (slug) => { const i = held.findIndex((x) => x.slug === slug); if (i >= 0) held.splice(i, 1); }),
    system: { attributes: { hp: { value: hp, max: hp, temp }, immunities: [] }, traits: { value: [] } },
    attributes: { immunities: [], hp: { value: hp, max: hp, temp } },
    update: vi.fn(async function (d) { if ("system.attributes.hp.temp" in d) this.system.attributes.hp.temp = d["system.attributes.hp.temp"]; }),
  };
  return c;
}

/** A combat over `list`; `shape` "collection" (live) or "array". */
export function combatOf(list, { shape = "collection", forces = null, round = 1, turn = 0 } = {}) {
  const combatants = shape === "array" ? list : new Collection(list.map((c) => [c.id, c]));
  const flags = forces ? { forces } : {};
  const combat = { id: "cmb", round, turn, combatants, getFlag: (m, k) => (m === M ? flags[k] : undefined), flags: { [M]: flags } };
  for (const c of list) c.parent = combat;
  return combat;
}
