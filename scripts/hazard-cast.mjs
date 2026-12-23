/**
 * #3449: a hazard casting a spell. A hazard actor cannot host a spellcasting entry (pf2e's HazardPF2e only allows
 * action and melee items), so the spell is cast by a synthetic proxy caster: an UNPERSISTED npc actor, built in
 * memory only, carrying one temporary spellcasting entry that holds the spell at the given rank, with the spell DC
 * and spell attack forced to the hazard's numbers through the entry's stored spelldc (the way #1748 forces its DC).
 * The unpersisted actor is prepared by the document constructor (pf2e's prepareData builds `actor.spellcasting`
 * from the embedded items), so it is read by the existing spell resolvers exactly like a world actor. Nothing is
 * ever created in the world; `discard` only drops the references.
 *
 * Leaf: imports only npc-cast-with-ability.mjs (the entry/spell sources). Foundry globals are reached through
 * `deps`, defaulting to the live ones.
 */
import { temporaryEntrySource, temporarySpellSource } from "./npc-cast-with-ability.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function liveDeps() {
  return {
    fromUuid: (uuid) => fromUuid(uuid),
    createActor: (data) => new CONFIG.Actor.documentClass(data),
    randomID: () => foundry.utils.randomID(),
    setProperty: (obj, path, value) => foundry.utils.setProperty(obj, path, value),
  };
}

/** The spell source object for `uuid` (a compendium spell), or null. */
async function loadSpellSource(uuid, deps) {
  try {
    const doc = deps.getSpell ? await deps.getSpell(uuid) : await deps.fromUuid(uuid);
    if (!doc) return null;
    const src = typeof doc.toObject === "function" ? doc.toObject() : doc;
    return src && typeof src === "object" ? src : null;
  } catch {
    return null;
  }
}

/**
 * #3705: pf2e's SpellcastingEntry#consume spends an innate spell's use with `await spell.update({"system.location.uses.value": n - 1})` (pf2e.mjs
 * ~55218), and `cast` only skips it for an at-will spell (a cantrip or ritual). That update is an embedded-document write on the UNPERSISTED proxy
 * actor, which cannot be saved, so a rank-3 spell never cast. This gives the proxy's OWN spell item (never the compendium prototype, never a world
 * document) an `update` that applies the changed paths to the in-memory item and resolves to it: nothing is persisted.
 */
function applyInMemory(item, changes, setProperty, prefix = "") {
  for (const [key, value] of Object.entries(changes ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype) applyInMemory(item, value, setProperty, path);
    else setProperty(item, path, value);
  }
}
function stubSpellUpdate(actor, spellId, setProperty) {
  const item = actor?.items?.get?.(spellId);
  if (!item || typeof setProperty !== "function") return;
  item.update = async (changes) => {
    applyInMemory(item, changes, setProperty);
    return item;
  };
}

/**
 * Builds the proxy caster. Returns `{ actor, entryId, spellId, discard }`, or null (nothing left behind) when the
 * spell does not resolve or the host cannot be built. `discard` is idempotent.
 */
export async function buildProxyCaster({ name, dc, attack, tradition = "arcane", spellUuid, rank }, deps = {}) {
  const d = { ...liveDeps(), ...deps };
  try {
    const spellSource = await loadSpellSource(spellUuid, d);
    if (!spellSource) return null;
    const entryId = d.randomID();
    const spellId = d.randomID();
    const entry = temporaryEntrySource({ dc, adjustment: 0, tradition, name: `${name} Spellcasting` });
    entry.system.spelldc.value = attack; // the spell attack modifier (temporaryEntrySource derives dc - 10)
    entry._id = entryId;
    const spell = temporarySpellSource(spellSource, entryId, rank);
    spell._id = spellId;
    const actor = d.createActor({ type: "npc", name, items: [entry, spell] });
    if (!actor) return null;
    stubSpellUpdate(actor, spellId, d.setProperty); // #3705
    let discarded = false;
    const discard = async () => {
      if (discarded) return;
      discarded = true;
      if (typeof d.onDiscard === "function") await d.onDiscard(actor);
    };
    return { actor, entryId, spellId, discard };
  } catch (err) {
    console.error(`${MODULE_ID} | #3449: building the proxy caster failed:`, err?.message ?? err);
    return null;
  }
}

/** The spell DC and spell attack modifier the resolvers will read from the proxy's entry, or nulls. */
export function proxyNumbers(proxy) {
  const entry = proxy?.actor?.spellcasting?.contents?.find((e) => e.id === proxy.entryId);
  return {
    dc: entry?.statistic?.dc?.value ?? null,
    attack: entry?.statistic?.check?.mod ?? null,
  };
}

/** Builds a proxy, runs `fn(proxy)`, and always discards it (also when `fn` throws). Null when no proxy could be built. */
export async function withProxyCaster(opts, fn, deps = {}) {
  const proxy = await buildProxyCaster(opts, deps);
  if (!proxy) return null;
  try {
    return await fn(proxy);
  } finally {
    await proxy.discard();
  }
}
