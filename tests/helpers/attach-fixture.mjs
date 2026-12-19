import { vi } from "vitest";
import { readFileSync } from "node:fs";
import { foundrySetFlag } from "./foundry-flag-store.mjs";

// #2738: live-shaped stand-ins for the attach tests. A Collection (get / iterator of values / contents, as Foundry's), combatants with a
// token document (pixel x/y, width/height in squares, an id), an actor whose size is `system.traits.size.value`, effects embedded as items,
// and a Combat whose flags write like Foundry's setFlag (an object MERGES; a `-=key` marker deletes), so a record that forgets a `-=` key
// shows up here as a stale entry instead of passing against a fake that stores the value untouched.
export const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/npc-attach-8.7.2.json", import.meta.url), "utf8"));
export const G = 100;

export class Collection {
  constructor(items = []) { this.map = new Map(items.map((i) => [i.id, i])); }
  get(id) { return this.map.get(id); }
  get contents() { return [...this.map.values()]; }
  get size() { return this.map.size; }
  [Symbol.iterator]() { return this.map.values(); }
  add(i) { this.map.set(i.id, i); }
  delete(id) { this.map.delete(id); }
}

/** The compendium shape of the Attach item the hash names. */
export const attachItem = (hash) => structuredClone(FIXTURE.attach.find((a) => a.hash === hash).item);
export const drainItem = (hash) => structuredClone(FIXTURE.drains.find((a) => a.hash === hash).item);

/** An Attach item as it lives on an actor (an embedded Item with an id). */
export const liveItem = (src, id) => ({ id, ...structuredClone(src) });

/** A Strike (the live shape: `slug` derived from the name, `item.system.attackEffects.value` an Array). */
export function liveStrike(slug, effects = ["attach"]) {
  return { slug, label: slug, item: { slug, name: slug, type: "melee", system: { attackEffects: { value: [...effects] } } } };
}

export function makeActor({ id, size = "med", type = "npc", items = [], hp = 20, name = id, athleticsDc = 14 }) {
  const effects = [];
  const bag = new Collection([...items]);
  const actor = {
    id, uuid: `Actor.${id}`, type, name,
    items: bag,
    itemTypes: { effect: effects, action: items },
    system: { traits: { value: [], size: { value: size } }, attributes: { hp: { value: hp, max: hp } } },
    skills: { athletics: { mod: 9, dc: { value: athleticsDc }, roll: vi.fn(async () => {}) }, acrobatics: { mod: 5, roll: vi.fn(async () => {}) } },
    conditions: [],
    applyDamage: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => {
      const doc = { id: `fx-${id}-${effects.length + i}`, type: "effect", ...structuredClone(s) };
      effects.push(doc); bag.add(doc); return doc;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); bag.delete(i); }
      return [];
    }),
  };
  return actor;
}

export function makeCombatant({ id, gx, gy, size = "med", gw = 1, gh = 1, type = "npc", items = [], hp = 20, tokenId = `tok-${id}`, hasPlayerOwner = false }) {
  const actor = makeActor({ id: `a-${id}`, size, type, items, hp, name: id });
  actor.hasPlayerOwner = hasPlayerOwner;
  const token = { id: tokenId, x: gx * G, y: gy * G, width: gw, height: gh, update: vi.fn(async function (c) { Object.assign(this, c); }) };
  return { id, name: id, tokenId, isDefeated: false, actor, token, parent: null, getFlag: () => undefined };
}

export function makeCombat(combatants, { round = 3 } = {}) {
  const flags = {};
  const scene = { id: "scene-1", grid: { size: G, distance: 5 }, width: 20 * G, height: 20 * G, walls: { contents: [] }, tokens: new Collection(combatants.map((c) => c.token)) };
  const combat = {
    id: "combat-1", round, turn: 0, scene, flags,
    combatants: new Collection(combatants),
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { foundrySetFlag(flags, key, value); }),
  };
  for (const c of combatants) c.parent = combat;
  return combat;
}

/** Deps for the rider with every Foundry step recorded. */
export function recorderDeps(combat, extra = {}) {
  const calls = { whispers: [], bleeds: [], moves: [] };
  return {
    calls,
    deps: {
      createEffect: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
      deleteEffects: (actor, ids) => actor.deleteEmbeddedDocuments("Item", ids),
      applyBleed: async (host) => { calls.bleeds.push(host.id); return true; },
      whisper: async (html) => { calls.whispers.push(html); },
      moveToken: async (attacker, spot) => { calls.moves.push([attacker.id, spot]); attacker.token.x = spot.gx * G; attacker.token.y = spot.gy * G; },
      rollSkill: async () => "success",
      ...extra,
    },
  };
}
