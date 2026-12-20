import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { foundrySetFlag } from "./foundry-flag-store.mjs";

// #2766: a small world for the Suspend Soul / Brand of the Impenitent tests. The items are the REAL pf2e 8.7.2 pack items (read through
// tools/lib/pf2e-data-dir.mjs); the actors carry the live shape of what the code reads: `attributes.hp { value, max, temp }`,
// `attributes.dying { value }` (derived from the dying condition item), `attributes.immunities: []`, embedded effects with `flags`, `delete` and `update`,
// `items` an Array (plain) or a Collection-like Map (live), `traits` a Set when live.
export const MODULE = "pf2e-dungeon-crawl";
export const pack = checkPf2eDataDir();
const FILES = { Quintessivore: "pathfinder-bestiary-3/quintessivore.json", Balisse: "pathfinder-monster-core/balisse.json" };

export const readPack = (rel) => JSON.parse(readFileSync(join(pack.packsDir, rel), "utf8"));
/** The real pack item `name` of `creature` (compendium shape). */
export function packItem(creature, name) {
  const raw = readPack(FILES[creature]).items.find((i) => i.name === name);
  if (!raw) throw new Error(`${creature} has no ${name}`);
  return { type: raw.type, name: raw.name, system: structuredClone(raw.system) };
}
/** The real pack effect `Effect: Brand of the Impenitent` (with its pack id, as `fromUuid(...).toObject()` returns it). */
export const brandPackEffect = () => structuredClone(readPack("bestiary-effects/effect-brand-of-the-impenitent.json"));

export class Collection extends Map {
  *[Symbol.iterator]() { yield* this.values(); }
  get contents() { return Array.from(this.values()); }
}

let nextId = 0;
export function liveItem(raw) {
  const id = `it${nextId++}`;
  const it = { ...structuredClone(raw), id, uuid: `Actor.c1.Item.${id}`, toMessage: vi.fn(async () => {}) };
  it.update = vi.fn(async (c) => { if ("system.frequency.value" in c) it.system.frequency.value = c["system.frequency.value"]; });
  return it;
}

/**
 * A stateful live-shaped actor. `dying` is the dying condition's value (0: none); the dying condition item is in `items` and `itemTypes.condition`.
 * `live`: `items` a Collection and `traits` a Set. `effects`: embedded effect sources.
 */
export function actorOf(id, { type = "npc", name = id, hp = 60, max = 60, temp = 0, dying = 0, items = [], effects = [], live = false, resistances = [] } = {}) {
  const flags = {};
  const store = [...items];
  let n = 0;
  const wrap = (src, kind) => {
    const e = { ...structuredClone(src), id: src.id ?? `${kind}-${id}-${n++}`, type: src.type ?? kind };
    e.flags = structuredClone(src.flags ?? {});
    e.delete = vi.fn(async () => { const i = store.indexOf(e); if (i >= 0) store.splice(i, 1); sync(); });
    e.update = vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { const p = k.split("."); let o = e; for (const x of p.slice(0, -1)) o = o[x] ??= {}; o[p.at(-1)] = v; } sync(); });
    e.parent = actor; e.actor = actor;
    return e;
  };
  const actor = {
    id, uuid: `Actor.${id}`, type, name, flags, hasPlayerOwner: type === "character",
    system: { attributes: { hp: { value: hp, max, temp }, dying: { value: dying, max: 4 } }, traits: { value: [] } },
    attributes: { hp: { value: hp, max, temp }, dying: { value: dying, max: 4 }, resistances: [...resistances], weaknesses: [], immunities: [] },
    traits: live ? new Set() : [],
    itemTypes: { effect: [], action: [], condition: [] },
    items: [],
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { if (k === "system.attributes.hp.value") { actor.system.attributes.hp.value = v; actor.attributes.hp.value = v; } if (k === "system.attributes.hp.temp") { actor.system.attributes.hp.temp = v; actor.attributes.hp.temp = v; } } }),
    applyDamage: vi.fn(async () => actor),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s) => { const e = wrap(s, "effect"); store.push(e); sync(); return e; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) { const k = store.findIndex((x) => x.id === i); if (k >= 0) store.splice(k, 1); } sync(); return []; }),
    getActiveTokens: () => [],
  };
  function sync() {
    actor.itemTypes.effect = store.filter((i) => i.type === "effect");
    actor.itemTypes.action = store.filter((i) => i.type === "action");
    actor.itemTypes.condition = store.filter((i) => i.type === "condition");
    actor.items = live ? new Collection(store.map((i) => [i.id, i])) : [...store];
  }
  for (const f of effects) store.push(wrap(f, "effect"));
  if (dying > 0) store.push(wrap({ type: "condition", slug: "dying", name: "Dying", system: { slug: "dying", value: { isValued: true, value: dying } } }, "condition"));
  for (const it of store) { it.parent = actor; it.actor = actor; }
  sync();
  actor.addEffect = (src) => { const e = wrap(src, "effect"); store.push(e); sync(); return e; };
  actor.dyingItem = () => store.find((i) => i.type === "condition" && (i.slug ?? i.system?.slug) === "dying") ?? null;
  return actor;
}

/** A fake Hooks bus: `on` records, `call(name, ...args)` runs every handler in order and answers false when one returned false. */
export function makeHooks() {
  const handlers = {};
  return {
    on: (name, fn) => { (handlers[name] ??= []).push(fn); },
    handlers,
    async call(name, ...args) { let out; for (const fn of handlers[name] ?? []) { const r = await fn(...args); if (r === false) out = false; } return out; },
    callSync(name, ...args) { let out; for (const fn of handlers[name] ?? []) { const r = fn(...args); if (r === false) out = false; } return out; },
  };
}

/**
 * One actor.update the way Foundry runs it: preUpdateActor (the module may edit `changes`), the write, updateActor. Resolves the applied changes.
 */
export async function foundryUpdate(hooks, actor, changes, options = {}) {
  hooks.callSync("preUpdateActor", actor, changes, options, "u1");
  const hp = changes?.system?.attributes?.hp;
  if (hp && "value" in hp) { actor.system.attributes.hp.value = hp.value; actor.attributes.hp.value = hp.value; }
  if (hp && "temp" in hp) { actor.system.attributes.hp.temp = hp.temp; actor.attributes.hp.temp = hp.temp; }
  await hooks.call("updateActor", actor, changes, options, "u1");
  return changes;
}

/** A combat of `members` ({ id, square, actor, name?, x?, y? }) in a row on a 100px grid. The first is the user. */
export function combatOf(members, { flags = {} } = {}) {
  const store = { ...flags };
  const list = members.map((m) => ({
    id: m.id, name: m.name ?? m.id, tokenId: `tok-${m.id}`, actorId: m.actor.id, isDefeated: false, actor: m.actor,
    token: { id: `tok-${m.id}`, x: (m.square ?? 0) * 100, y: (m.row ?? 0) * 100, width: 1, height: 1, disposition: m.disposition ?? -1 },
    flags: m.flags ?? {},
    getFlag(mod, k) { return mod === MODULE ? this.flags[MODULE]?.[k] : undefined; },
    async setFlag(mod, k, v) { if (mod === MODULE) { this.flags[MODULE] ??= {}; this.flags[MODULE][k] = v; } },
    async unsetFlag(mod, k) { if (mod === MODULE && this.flags[MODULE]) delete this.flags[MODULE][k]; },
  }));
  const combat = { round: 1, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: list, turns: list, getFlag: (m, k) => (m === MODULE ? store[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }) };
  return { combat, who: (id) => list.find((c) => c.id === id) };
}
