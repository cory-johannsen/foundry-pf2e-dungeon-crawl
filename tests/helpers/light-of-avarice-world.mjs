// #2353: a fake Foundry world for the Light of Avarice tests, in the LIVE shapes (read-only live query, Foundry 14 / pf2e 8.7.2):
//  - an actor's `items` is an EmbeddedCollection (iterates VALUES, has `.contents`/`.get`); `itemsMode: "array"` gives the plain-Array shape;
//  - an actor's `traits` is a Set (`actor.traits.has("demon")`) built from `system.traits.value` (an Array): `traits: "set" | "array" | "both"`;
//  - an item's `system.equipped` is an object `{ carryType, handsHeld, ... }`; a COMPENDIUM item has no `equipped` at all;
//  - a flag is read through `getFlag(scope, key)`; `plain: true` gives the document with only `flags` (no getFlag).
import { readFileSync } from "node:fs";
import { resolvePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

export const MID = "pf2e-dungeon-crawl";

/** Foundry's Collection: iterates VALUES. */
export class FakeCollection extends Map {
  constructor(docs = []) { super(docs.map((d, i) => [d.id ?? `k${i}`, d])); }
  get contents() { return Array.from(this.values()); }
  [Symbol.iterator]() { return this.values(); }
}

/** The real pack file under pf2e-data (the tests that need it skip when the checkout is missing). */
export function readPack(rel) {
  const { packsDir } = resolvePf2eDataDir();
  return JSON.parse(readFileSync(`${packsDir}/${rel}`, "utf8"));
}

let seq = 0;
const nextId = (p) => `${p}${++seq}`;

/**
 * A physical item. `equipped` is the live object (`{ carryType, handsHeld }`); `flag` is the glow flag.
 * `setFlag`/`unsetFlag` are async and, when `gate` is given, apply their data only when `gate.release()` is called
 * (a Foundry `setFlag` applies its local data after the server roundtrip).
 */
export function makeItem({ id = nextId("it"), name = "Item", type = "equipment", level = 0, carryType = "stowed", handsHeld = 0, flag, extraFlags = {}, containerId = null, plain = false, gate = null, traits = [], base = null } = {}) {
  const flags = { [MID]: { ...extraFlags, ...(flag === undefined ? {} : { lightOfAvarice: structuredClone(flag) }) } };
  const apply = (fn) => (gate ? gate.defer(fn) : Promise.resolve(fn()));
  const item = {
    ...(base ?? {}),
    id, _id: id, name, type, flags,
    system: { ...(base?.system ?? {}), containerId, level: { value: level }, traits: { value: [...traits] }, equipped: { carryType, handsHeld } },
    parent: null,
    get isHeld() { return this.system.equipped.carryType === "held" && (this.system.equipped.handsHeld ?? 1) > 0; },
    get isWorn() { return this.system.equipped.carryType === "worn"; },
    level,
    deleted: false,
  };
  if (!plain) {
    item.getFlag = (s, k) => item.flags?.[s]?.[k];
    item.setFlag = vi_fn(async (s, k, v) => { if (item.deleted) throw new Error("document deleted"); return apply(() => { item.flags[s] = { ...(item.flags[s] ?? {}), [k]: structuredClone(v) }; }); });
    item.unsetFlag = vi_fn(async (s, k) => apply(() => { if (item.flags[s]) delete item.flags[s][k]; }));
  }
  item.update = vi_fn(async (patch) => {
    if (item.deleted) throw new Error("document deleted");
    for (const [path, value] of Object.entries(patch ?? {})) setPath(item, path, value);
  });
  item.delete = vi_fn(async () => { item.deleted = true; item.parent?.items?.delete?.(item.id); const arr = item.parent?._itemsArray; if (arr) arr.splice(arr.indexOf(item), 1); });
  item.toObject = () => structuredClone({ _id: item.id, name: item.name, type: item.type, flags: item.flags, system: item.system });
  return item;
}

function setPath(obj, path, value) {
  const parts = path.split(".");
  let cur = obj;
  for (const p of parts.slice(0, -1)) cur = cur[p] ??= {};
  const last = parts.at(-1);
  if (last.startsWith("-=")) delete cur[last.slice(2)];
  else cur[last] = value;
}

// vi is imported lazily by each test file; the helper takes the spy factory from the test.
let vi_fn = (fn) => fn;
/** Call once from the test file: `useSpies(vi.fn)`. */
export function useSpies(fn) { vi_fn = fn; }

/** A promise-gated writer: `defer(fn)` returns a promise that applies `fn` when `release()` runs (FIFO). */
export function makeGate() {
  const pending = [];
  return {
    pending,
    defer(fn) { return new Promise((resolve) => { pending.push(() => { fn(); resolve(); }); }); },
    release() { const next = pending.shift(); next?.(); return !!next; },
    releaseAll() { while (pending.length) pending.shift()(); },
  };
}

/**
 * An actor. `items`: initial items (their `parent` is set). `traits`: how the demon test reads (set, array, both).
 * `saves`: `{ reflex: true }` etc. (a statistic is present). `createGate` defers `createEmbeddedDocuments` until `release()`.
 */
export function makeActor({ id = nextId("act"), name = "Creature", type = "npc", traitList = [], traits = "both", items = [], itemsMode = "collection", hasPlayerOwner = false, createGate = null, level = 5 } = {}) {
  const list = [];
  const coll = new FakeCollection([]);
  const actor = {
    id, name, type, uuid: `Actor.${id}`, level, hasPlayerOwner, flags: { [MID]: {} },
    system: { traits: traits === "set" ? {} : { value: [...traitList] }, details: { level: { value: level } } },
    _itemsArray: list,
    items: itemsMode === "array" ? list : coll,
    getFlag: (s, k) => actor.flags?.[s]?.[k],
    setFlag: async (s, k, v) => { actor.flags[s] = { ...(actor.flags[s] ?? {}), [k]: structuredClone(v) }; },
    created: [],
    deletedEffects: [],
  };
  if (traits === "set" || traits === "both") actor.traits = new Set(traitList);
  actor.itemTypes = { get effect() { return Array.from(actor.items).filter((i) => i.type === "effect"); } };
  const add = (item) => { item.parent = actor; list.push(item); coll.set(item.id, item); return item; };
  for (const item of items) add(item);
  actor.addItem = add;
  actor.createEmbeddedDocuments = async (kind, sources) => {
    const run = async () => sources.map((src) => {
      const made = makeItem({ id: nextId("eff"), name: src.name, type: src.type, base: src });
      made.system = { ...structuredClone(src.system), equipped: undefined };
      made.flags = structuredClone(src.flags ?? {});
      made.isExpired = false;
      made.source = src;
      add(made);
      actor.created.push(made);
      return made;
    });
    if (!createGate) return run();
    await new Promise((resolve) => createGate.defer(resolve));
    return run();
  };
  actor.deleteEmbeddedDocuments = async (kind, ids) => {
    for (const idToDelete of ids) {
      const item = coll.get(idToDelete);
      if (item) { await item.delete(); actor.deletedEffects.push(item); }
    }
    return ids;
  };
  return actor;
}

/** The effects of this module's Light of Avarice on an actor. */
export const loaEffects = (actor) => Array.from(actor.items).filter((i) => i.type === "effect" && i.flags?.[MID]?.lightOfAvariceEffect && !i.deleted);
export const immunityEffects = (actor) => Array.from(actor.items).filter((i) => i.type === "effect" && i.flags?.[MID]?.lightOfAvariceImmune && !i.deleted);

/** The rules of a module effect, as the conditions they grant: `{ sickened: 2, slowed: 1 }`. */
export function grantedValues(effect) {
  const out = {};
  for (const rule of effect.system.rules ?? []) {
    if (rule.key !== "GrantItem") continue;
    const value = rule.alterations?.find((a) => a.property === "badge-value")?.value ?? null;
    const slug = String(rule.uuid).endsWith("fesd1n5eVhpCSS18") ? "sickened" : String(rule.uuid).endsWith("xYTAsEpcJE1Ccni3") ? "slowed" : rule.uuid;
    out[slug] = value;
  }
  return out;
}

/** A token on a scene. */
export function tokenFor(actor, { id = `tok-${actor.id}`, gx = 0, gy = 0, disposition = -1, w = 1, h = 1 } = {}) {
  return { id, name: actor.name, x: gx * 100, y: gy * 100, width: w, height: h, disposition, actor, flags: {}, document: null };
}

/** A scene + combat with the given combatants (`{ actor, token }` rows); the first is the demon unless told. */
export function makeCombat({ tokens = [], combatants = [], round = 3, id = "combat1" } = {}) {
  const scene = { id: "scene1", grid: { size: 100, distance: 5 }, tokens: new FakeCollection(tokens) };
  const rows = combatants.map((c, i) => ({ id: `cb${i}`, name: c.token.name, actor: c.actor, token: c.token, tokenId: c.token.id, isDefeated: false }));
  const combat = { id, round, turn: 0, scene, combatants: rows, getFlag: () => undefined };
  for (const row of rows) row.parent = combat;
  return { combat, scene, rows };
}
