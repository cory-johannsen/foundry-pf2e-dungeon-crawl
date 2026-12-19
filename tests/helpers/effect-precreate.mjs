import { vi } from "vitest";

// #2671: pf2e 8.7.2 EffectPF2e._preCreate (pf2e.mjs ~51023), reproduced exactly: for every OWNED effect it overwrites
//   this._source.system.start = { value: game.time.worldTime,
//     initiative: this.origin?.combatant?.initiative ?? game.combat?.combatant?.initiative ?? null }
// A document runs its own _preCreate and the preCreateItem hooks in an order not verified live, so `runCreation` runs both:
//   order "A": system _preCreate, then the preCreateItem hooks, then createItem;
//   order "B": the hooks first, then the system _preCreate (overwriting what the hook wrote), then createItem.

const setPath = (obj, path, value) => {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
};

/** The overwrite itself, on `source`, as pf2e 8.7.2 writes it. */
export function systemPreCreate(source, { owned, worldTime, originInitiative = null, viewedInitiative = null }) {
  if (!owned) return;
  source.system.start = { value: worldTime, initiative: originInitiative ?? viewedInitiative ?? null };
}

/** A live-shaped EffectPF2e: `_source`, `parent`/`isOwned`, dotted `updateSource`/`update`, flags with `unsetFlag`, pf2e's `_preCreate`. */
export function makeEffect(data, { parent, originCombatant = null } = {}) {
  const doc = {
    type: data.type,
    name: data.name,
    parent,
    get isOwned() { return !!parent; },
    get id() { return this._source._id ?? null; },
    _source: structuredClone(data),
    get flags() { return doc._source.flags ?? {}; },
    get origin() { return originCombatant ? { combatant: originCombatant } : null; },
    updateSource: vi.fn((changes) => { for (const [k, v] of Object.entries(changes)) setPath(doc._source, k, v); return doc._source; }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) setPath(doc._source, k, v); }),
    unsetFlag: vi.fn(async (scope, key) => { if (doc._source.flags?.[scope]) delete doc._source.flags[scope][key]; }),
    async _preCreate() {
      systemPreCreate(doc._source, {
        owned: doc.isOwned,
        worldTime: globalThis.game.time.worldTime,
        originInitiative: doc.origin?.combatant?.initiative ?? null,
        viewedInitiative: globalThis.game.combat?.combatant?.initiative ?? null,
      });
    },
  };
  return doc;
}

export function makeHooks() {
  const handlers = {};
  return { handlers, on: vi.fn((name, fn) => { (handlers[name] ??= []).push(fn); return handlers[name].length; }) };
}

/** Creates one embedded document in the given order; returns it (null when a hook cancels). */
export async function runCreation(data, opts, Hooks, { userId = "gm1", order = "A" } = {}) {
  const doc = makeEffect(data, opts);
  const hooks = async () => {
    for (const h of Hooks.handlers.preCreateItem ?? []) if (h(doc, data, {}, userId) === false) return false;
    return true;
  };
  if (order === "B") {
    if (!(await hooks())) return null;
    await doc._preCreate(data, {}, userId);
  } else {
    await doc._preCreate(data, {}, userId);
    if (!(await hooks())) return null;
  }
  for (const h of Hooks.handlers.createItem ?? []) await h(doc, {}, userId);
  return doc;
}
