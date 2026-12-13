// #2130: shared fixtures for Taljjae (Change Characters, Second Act). The eight stat blocks are the REAL pf2e 8.7.2 pack documents
// (Lost Omens: Monsters of Myth), read through tools/lib/pf2e-data-dir.mjs and found by actor name, not by path.
//
// Live shapes (pf2e 8.7.2 pack read directly; the live Foundry shapes are the ones the pf2e system documents):
//   - `actor.items` is an EmbeddedCollection (a Map of documents: `.contents`, `.get`, iteration, `.filter`/`.find`/`.some`/`.map`);
//     a plain Array is the compendium/fixture shape. `actor.itemTypes.<type>` is derived from the items.
//   - an item's flags are `item.flags[scope][key]` and `item.getFlag(scope, key)`; `toObject()` returns the plain source.
//   - the prepared Change Characters item carries `system.frequency = { max: 1, per: "round", value: 1 }`; `item.slug` is
//     derived (null in the pack source), `item.system.traits.value` an Array (`item.traits` a Set on the live document).
//   - HP are Numbers at `actor.system.attributes.hp.{value,max}`; the write is `actor.update({ "system.attributes.hp.value": n })`.
//   - spells point at their spellcasting entry by `system.location.value` (an item id); a prepared entry names its spells by id
//     in `system.slots.slotN.prepared[].id`.
//   - a pack document: `game.packs.get(id)` with `.index` (a Map keyed by id of `{ _id, name }`) and `getDocument(id)` whose
//     `items` is an EmbeddedCollection of documents with `toObject()`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { vi } from "vitest";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./feat-execution-fixture.mjs";

export { turnState, MODULE_ID };

const { packsDir } = requirePf2eDataDir();
const BESTIARY = `${packsDir}/lost-omens-bestiary`;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = `${dir}/${name}`;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/^taljjae.*\.json$/.test(name)) out.push(p);
  }
  return out;
}
/** Every real Taljjae stat block, by actor name (found by name, not by a hard-coded path). */
export const PACK_ACTORS = Object.fromEntries(walk(BESTIARY).map((p) => JSON.parse(readFileSync(p, "utf8"))).filter((a) => a.type === "npc").map((a) => [a.name, a]));
export const PERSONAS = ["Beast", "General", "Grandmother", "Hermit", "Hero", "Nobleman", "Wanderer"];
export const MASKS = PERSONAS.map((p) => `Taljjae's Mask (The ${p})`);
export const personaActorName = (persona) => (persona ? `Taljjae (The ${persona})` : "Taljjae");
export const block = (persona) => structuredClone(PACK_ACTORS[personaActorName(persona)]);

const sluggify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const getIn = (o, path) => path.split(".").reduce((a, k) => a?.[k], o);
function setIn(o, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  keys.reduce((a, k) => (a[k] ??= {}), o)[last] = value;
}

/** An EmbeddedCollection stand-in: a Map of documents with the Collection helpers the module and the system use. */
export class LiveItems extends Map {
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  some(fn) { return this.contents.some(fn); }
  map(fn) { return this.contents.map(fn); }
}

let nextId = 0;
/** A live-shaped item document made from a pack source (`_id` becomes `id`; a prepared item has its frequency counter). */
export function liveItem(source, { actor = "taljjae", live = true } = {}) {
  const src = structuredClone(source);
  const id = src._id ?? `gen${nextId++}`;
  if (live && src.system?.frequency && src.system.frequency.value === undefined) src.system.frequency.value = src.system.frequency.max;
  const item = {
    ...src, id, uuid: `Actor.${actor}.Item.${id}`, slug: live ? sluggify(src.name) : null, flags: src.flags ?? {},
    ...(live ? { traits: new Set(src.system?.traits?.value ?? []) } : {}),
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    toObject() { const { id: _i, uuid: _u, slug: _s, traits: _t, getFlag: _g, toObject: _o, update: _up, toMessage: _m, getOriginData: _og, delete: _d, ...rest } = this; return structuredClone({ ...rest, _id: this.id, system: { ...this.system } }); },
    update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) setIn(this, k, v); }),
    toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
  return item;
}

/** The fake pack `pf2e.lost-omens-bestiary`: the eight real Taljjae documents, `loadFails` makes `getDocument` throw for those names. */
export function installPack({ loadFails = [], missing = [] } = {}) {
  const index = new Map(Object.values(PACK_ACTORS).filter((a) => !missing.includes(a.name)).map((a) => [a._id, { _id: a._id, name: a.name }]));
  const pack = {
    collection: "pf2e.lost-omens-bestiary",
    index,
    getDocument: vi.fn(async (id) => {
      const a = Object.values(PACK_ACTORS).find((x) => x._id === id);
      if (!a || loadFails.includes(a.name)) throw new Error(`cannot load ${id}`);
      const items = new LiveItems(a.items.map((i) => [i._id, { ...structuredClone(i), id: i._id, toObject: () => structuredClone(i) }]));
      return { id, name: a.name, items, toObject: () => structuredClone(a) };
    }),
  };
  globalThis.game.packs = { get: (id) => (id === "pf2e.lost-omens-bestiary" ? pack : undefined) };
  return pack;
}

/**
 * A module combat with Taljjae (built from `persona`, null for the plain Taljjae) at (0,1) and a foe. `live` picks the live shape
 * (EmbeddedCollection items, prepared frequency, derived slug and Set traits) or the compendium/array shape.
 */
export function taljjaeSetup({
  persona = "Hero", live = true, hp = 400, max = 400, actions = 3, picks = [], effects = [], round = 1, failCreateAt = null, failDelete = false,
  failUpdate = false, failSetFlag = false, flags = {}, itemMutate = null, withPack = true, packOptions = {},
} = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  globalThis.game.scenes = { viewed: null };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 1; return this; } };
  const pack = withPack ? installPack(packOptions) : null;

  const source = block(persona);
  const docs = source.items.map((i) => liveItem(i, { live }));
  if (itemMutate) itemMutate(docs);
  const effectDocs = effects.map((e) => ({ type: "effect", system: { rules: [] }, flags: {}, ...e, id: e.id ?? sluggify(e.name) }));
  const store = new LiveItems([...docs, ...effectDocs].map((d) => [d.id, d]));

  const taljjae = makeCombatant({ id: "taljjae", gx: 0, gy: 1, disposition: -1 });
  taljjae.name = source.name;
  taljjae.initiative = 15;
  const actor = taljjae.actor;
  actor.name = source.name;
  actor.system.details = { level: { value: 18 } };
  actor.system.attributes.hp = { value: hp, max, temp: 0 };
  const calls = { create: [], delete: [], update: [], actorUpdate: [], setFlag: [] };
  Object.defineProperty(actor, "items", { get: () => (live ? store : store.contents), configurable: true }); // the array shape is re-read on every access
  const all = () => [...store.values()];
  Object.defineProperty(actor, "itemTypes", {
    get() {
      const out = { weapon: [], feat: [], effect: [], action: [], spell: [], equipment: [], melee: [], spellcastingEntry: [] };
      for (const i of all()) (out[i.type] ??= []).push(i);
      return out;
    },
  });
  const actorFlags = { ...flags };
  actor.getFlag = (scope, key) => actorFlags[scope]?.[key];
  actor.setFlag = vi.fn(async (scope, key, value) => {
    calls.setFlag.push([scope, key, structuredClone(value)]);
    if (failSetFlag) throw new Error("setFlag failed");
    (actorFlags[scope] ??= {})[key] = structuredClone(value);
  });
  actor.unsetFlag = vi.fn(async (scope, key) => { delete actorFlags[scope]?.[key]; });
  let created = 0;
  actor.createEmbeddedDocuments = vi.fn(async (_type, sources) => {
    calls.create.push(structuredClone(sources));
    if (failCreateAt !== null && calls.create.length - 1 === failCreateAt) throw new Error("create failed");
    return sources.map((s) => {
      const doc = liveItem({ ...structuredClone(s), _id: `new${created++}` }, { live, actor: "taljjae" });
      store.set(doc.id, doc);
      return doc;
    });
  });
  actor.deleteEmbeddedDocuments = vi.fn(async (_type, ids) => {
    calls.delete.push([...ids]);
    if (failDelete && calls.delete.length === 1) throw new Error("delete failed"); // the first delete only: the rollback delete must work
    for (const id of ids) store.delete(id);
    return [];
  });
  actor.updateEmbeddedDocuments = vi.fn(async (_type, updates) => {
    calls.update.push(structuredClone(updates));
    if (failUpdate) throw new Error("update failed");
    for (const u of updates) {
      const item = store.get(u._id);
      for (const [k, v] of Object.entries(u)) if (k !== "_id") setIn(item, k, v);
    }
  });
  actor.update = vi.fn(async (changes) => {
    calls.actorUpdate.push(structuredClone(changes));
    for (const [k, v] of Object.entries(changes)) setIn(actor, k, v);
  });

  const foe = makeCombatant({ id: "foe", gx: 1, gy: 1, disposition: 1, type: "character" });
  foe.initiative = 5;
  foe.name = "foe";
  foe.actor.name = "foe";
  foe.actor.system.attributes.hp = { value: 100, max: 100, temp: 0 };
  foe.actor.attributes = { hp: { value: 100, temp: 0 }, resistances: [], immunities: [] };
  const combat = makeCombat(taljjae, [foe], { picks, actionsRemaining: actions, mapIncrement: 0, width: 12 });
  combat.round = round;
  combat.turns = [taljjae, foe];
  return { combat, taljjae, actor, foe, store, calls, flags: actorFlags, pack, source };
}

/** The names of the actor's items of the given types, in item order. */
export const namesOf = (s, ...types) => s.store.contents.filter((i) => !types.length || types.includes(i.type)).map((i) => i.name);
export const changeFlag = (s) => s.flags[MODULE_ID]?.changeCharacters;
export const itemNamed = (s, name) => s.store.contents.find((i) => i.name === name);
export const pickChange = () => ({ type: "npcSelf", slug: "change-characters", targetId: null, rationale: "swap" });

/** Persists `pick` as the turn's pick and returns the pending turn. */
export async function pending(api, s, pick) {
  if (pick) turnState(s.combat).maneuverPicks = [pick];
  return api.getPendingAgentTurn(s.combat);
}
export { getIn };
