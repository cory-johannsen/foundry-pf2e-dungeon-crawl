// #1917: a live-shaped Combat for the grab store. Foundry's `combat.combatants` and `actor.conditions` are Collections
// (a Map that iterates VALUES, with `.find`/`.get`/`.contents`); a Combat flag write MERGES plain objects (#2418), so a removed
// key must go out as `-=<id>: null`; conditions are ConditionPF2e-like items with `slug` and `value`.
import { vi } from "vitest";

export class FakeCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  find(fn) { return this.contents.find(fn); }
  filter(fn) { return this.contents.filter(fn); }
  some(fn) { return this.contents.some(fn); }
}

const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Set);

/** Foundry's mergeObject with performDeletions: objects merge, arrays replace, `-=key: null` deletes. */
export function mergeFlag(stored, incoming) {
  const out = isPlain(stored) ? { ...stored } : {};
  for (const [k, v] of Object.entries(incoming)) {
    if (k.startsWith("-=")) { if (v === null) delete out[k.slice(2)]; continue; }
    out[k] = isPlain(v) ? mergeFlag(isPlain(out[k]) ? out[k] : {}, v) : v;
  }
  return out;
}

export function liveActor(id, { conditions = [], traits = ["humanoid"], items = [] } = {}) {
  const actor = {
    id, uuid: `Actor.${id}`, name: id,
    traits: new Set(traits), // live shape: a Set
    items,
    conditions: new FakeCollection(),
    get itemTypes() { return { condition: this.conditions.contents }; },
    increaseCondition: vi.fn(async function (slug) { this.conditions.set(`c-${slug}`, { id: `c-${slug}`, type: "condition", slug, value: 1, actor: this }); }),
    decreaseCondition: vi.fn(async function (slug) { for (const [k, c] of [...this.conditions.entries()]) if (c.slug === slug) this.conditions.delete(k); }),
  };
  for (const slug of conditions) actor.conditions.set(`c-${slug}`, { id: `c-${slug}`, type: "condition", slug, value: 1, actor });
  return actor;
}

export function liveCombatant(id, opts = {}) {
  const actor = opts.actor ?? liveActor(id, opts);
  const token = { elevation: 0, update: vi.fn(async function (d) { Object.assign(this, d); }) };
  return { id, name: id, isDefeated: false, actor, token };
}

/** `seed` is the stored grab object as Foundry holds it (list form). */
export function liveCombat(combatants, seed = null) {
  const flags = seed ? { grabs: structuredClone(seed) } : {};
  const collection = new FakeCollection(combatants.map((c) => [c.id, c]));
  return {
    id: "combat1", round: 2, combatants: collection, flags,
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = isPlain(value) ? mergeFlag(flags[key], value) : value; }),
  };
}

export const heldBy = (combat, grabberId) => (combat.getFlag("pf2e-dungeon-crawl", "grabs")?.[grabberId]?.targets ?? []).map((e) => e.targetId);
export const slugsOf = (actor) => [...actor.conditions].map((c) => c.slug);
