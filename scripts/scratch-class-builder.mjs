/**
 * #4473: the shared machinery of the scratch class builders (`module.api.testing.buildScratchKineticist`, #4420, and `buildScratchMagus`, #4473; the gunslinger builder of #4474 builds on it too),
 * moved out of scratch-kineticist.mjs with no change of behaviour: the guards, the compendium lookup and copy, the preset merge, ONE `Actor.create` (build strategy B: the class FIRST and every
 * feature in the same call, so no grants run and no dialog opens on the GM's client), the undo of a half-built actor, the token placement, and the per-scene record plus cleanup every class shares.
 *
 * A leaf, import-light: it imports the scratch-scene guard of #4177 and `sluggify` only; every Foundry call arrives through `deps` or is read from `game` inside calls (never at load). It never
 * touches settings, the agent service, an existing actor, a Party member or a real-play scene. Imported by module.mjs and the class modules only, never `dungeon-combat.mjs` (#2388).
 */
import { isScratchScene } from "./scratch-dungeon.mjs";
import { sluggify } from "./choice-resolvers.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

/** The compendium (by the table's short key) each item comes from. */
export const PACKS = Object.freeze({
  classes: "pf2e.classes", classfeatures: "pf2e.classfeatures", actions: "pf2e.actionspf2e", "feat-effects": "pf2e.feat-effects", feats: "pf2e.feats-srd",
  equipment: "pf2e.equipment-srd", spells: "pf2e.spells-srd",
});

/** sceneId -> [{ actorId, classKey }]: every class builder's characters on a scene, so one cleanup removes them all. */
const built = new Map();

export const refuse = (why) => new Error(`${why}; nothing created`);
export const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const activeGm = () => globalThis.game?.user?.isGM ?? false;

/** The pack document with this slug (its name, slugified): `{ uuid, source }` or null (also null when two documents share the slug). */
async function defaultFindPackItem(packKey, slug, id = null) {
  const pack = globalThis.game?.packs?.get?.(PACKS[packKey]);
  if (!pack) return null;
  const index = await pack.getIndex();
  // #4473: a live class document's feature uuids end in the item's own id (the compiled pack), not its name; an id wins over the slug
  const hits = id ? listOf(index).filter((e) => e._id === id) : listOf(index).filter((e) => sluggify(e.name) === slug);
  if (hits.length !== 1) return null;
  const doc = await pack.getDocument(hits[0]._id);
  return doc ? { uuid: doc.uuid, source: doc.toObject() } : null;
}

const ID_TAIL = /^[A-Za-z0-9]{16}$/;

/**
 * The class features a build of `level` gets: the class document's `system.items` map filtered to `level <= level`, as `{ pack, slug }` (plus `id` when the uuid tail is an item id) in level order. Pure.
 * LIVE shape (#4473): the installed pf2e's compiled packs write each entry's uuid with the item ID as its tail (`Compendium.pf2e.classfeatures.Item.09il38czzea0q0mt`), while the on-disk
 * 8.7.2 JSON writes the NAME (`...Item.Spellstrike`); a name tail is the slug source, an id tail is resolved BY ID and the slug comes from the entry's display name (a trailing "(Level N)" dropped).
 */
export function classFeatureSpecs(classDoc, level) {
  const out = [];
  for (const entry of Object.values(classDoc?.system?.items ?? {})) {
    if (!(Number(entry?.level) <= level) || typeof entry?.name !== "string") continue;
    const m = /^Compendium\.pf2e\.([^.]+)\.Item\.(.+)$/.exec(String(entry.uuid ?? ""));
    if (!m) continue;
    const byId = ID_TAIL.test(m[2]);
    out.push({ pack: m[1], slug: sluggify(byId ? entry.name.replace(/\s*\(Level \d+\)\s*$/, "") : m[2]), ...(byId ? { id: m[2] } : {}), level: Number(entry.level) });
  }
  return out.sort((a, b) => a.level - b.level || a.slug.localeCompare(b.slug)).map(({ level: _l, ...spec }) => spec);
}

const defaultCreateActor = (data) => globalThis.Actor.create(data);
const defaultNameTaken = (name) => listOf(globalThis.game?.actors).some((a) => a?.name === name);
const defaultPartyIds = () => {
  try {
    return listOf(globalThis.game?.actors?.party?.members).map((m) => m?.id).filter(Boolean);
  } catch {
    return [];
  }
};

/**
 * `deps = { isGm, getScene, partyMemberIds, actorNameTaken, findPackItem, createActor, runId }` (defaults read `game`).
 * Returns `{ guardScene, pixelsOf, checkName, preflight, resolveItems, lookup, copyItem, buildCharacter }`; each message and the order the callers run them in are the kineticist's of #4420, character for character.
 */
export function createScratchClassCore(deps = {}) {
  const isGm = deps.isGm ?? activeGm;
  const getScene = deps.getScene ?? ((id) => globalThis.game?.scenes?.get?.(id));
  const partyIds = deps.partyMemberIds ?? defaultPartyIds;
  const nameTaken = deps.actorNameTaken ?? defaultNameTaken;
  const findPackItem = deps.findPackItem ?? defaultFindPackItem;
  const createActor = deps.createActor ?? defaultCreateActor;
  const runId = deps.runId ?? (() => globalThis.foundry?.utils?.randomID?.() ?? `k${Date.now().toString(36)}`);

  /** The guards every hook shares; returns the scene. */
  function guardScene(sceneId, cell, { cellRequired }) {
    if (!isGm()) throw refuse("module.api.testing is for the GM only");
    const scene = getScene(sceneId);
    if (!scene || !isScratchScene(scene)) throw refuse(`${String(sceneId)} is not a scratch dungeon scene (it needs the scratch flag AND the zz-scratch name prefix)`);
    const party = new Set(partyIds());
    for (const t of listOf(scene.tokens)) {
      if (party.has(t?.actorId) || t?.actor?.type === "party") throw refuse("a Party member's token is on this scene");
    }
    if (cell !== undefined || cellRequired) {
      const size = scene.grid?.size;
      const ok = Number.isInteger(cell?.col) && Number.isInteger(cell?.row) && cell.col >= 0 && cell.row >= 0 && Number.isFinite(size) && size > 0
        && Number.isFinite(scene.width) && Number.isFinite(scene.height) && (cell.col + 1) * size <= scene.width && (cell.row + 1) * size <= scene.height;
      if (!ok) throw refuse(`cell must be { col, row } of integers inside the scene (got ${JSON.stringify(cell ?? null)})`);
    }
    return scene;
  }
  const pixelsOf = (scene, cell) => ({ x: cell.col * scene.grid.size, y: cell.row * scene.grid.size });

  /** The name rules: a non-empty string that starts with "zz". */
  function checkName(name) {
    if (typeof name !== "string" || !name) throw refuse("a name is required");
    if (!name.startsWith("zz")) throw refuse(`the name must start with "zz" (got "${name}")`);
  }

  /** The name is free and the class has room on this scene (`cap` characters of `classKey` per scene; `label` is the plural in the message). */
  function preflight({ scene, name, classKey, cap, label }) {
    if (nameTaken(name)) throw refuse(`an actor named "${name}" already exists`);
    if ((built.get(scene.id) ?? []).filter((e) => e.classKey === classKey).length >= cap) throw refuse(`at most ${cap} ${label} per scene`);
  }

  /** Resolves every `{ pack, slug }` BEFORE anything is created: a Map `"pack:slug"` -> `{ uuid, source }`; a missing or ambiguous item refuses. */
  async function resolveItems(specs) {
    const found = new Map();
    for (const { pack, slug, id } of specs) {
      const hit = await (id ? findPackItem(pack, slug, id) : findPackItem(pack, slug));
      if (!hit?.source || !hit?.uuid) throw refuse(`the ${pack} pack item "${slug}" was not found (or is ambiguous)`);
      found.set(`${pack}:${slug}`, hit);
    }
    return found;
  }

  /** One pack document as a creatable item: `_id` dropped, flagged `testFixture`, `core.sourceId` and `_stats.compendiumSource` set, `selections` merged into `flags.pf2e.rulesSelections`. */
  function copyItem({ source, uuid, sceneId, selections = null }) {
    const copy = structuredClone(source);
    delete copy._id;
    copy.flags = {
      ...(copy.flags ?? {}),
      core: { ...(copy.flags?.core ?? {}), sourceId: uuid },
      [MODULE_ID]: { ...(copy.flags?.[MODULE_ID] ?? {}), testFixture: { sceneId } },
      ...(selections ? { pf2e: { ...(copy.flags?.pf2e ?? {}), rulesSelections: { ...(copy.flags?.pf2e?.rulesSelections ?? {}), ...selections } } } : {}),
    };
    copy._stats = { ...(copy._stats ?? {}), compendiumSource: uuid };
    return copy;
  }

  /** The one `Actor.create`, the undo of a dropped item or a failed token, the token and the per-scene record. Returns `{ actorId, tokenId }`. */
  async function buildCharacter({ scene, name, level, cell, classKey, items }) {
    let actor;
    try {
      actor = await createActor({ name, type: "character", system: { details: { level: { value: level }, alliance: "party" } }, flags: { [MODULE_ID]: { zzScratch: String(runId()) } }, items });
    } catch (err) {
      throw refuse(`creating the actor failed: ${err?.message ?? err}`);
    }
    if (!actor?.id) throw refuse("the actor was not created");
    const undo = async (why) => {
      try {
        await actor.delete();
      } catch (err) {
        console.warn(`${MODULE_ID} | #4420: removing the half-built ${name} failed:`, err?.message ?? err);
      }
      throw refuse(why);
    };
    if (listOf(actor.items).length !== items.length) await undo(`the system dropped ${items.length - listOf(actor.items).length} of ${items.length} items`);
    // #4474: a new character starts at 0 HP (the max is derived from the class items, so it is known only now); heal it to the max so its turn can be played.
    // A max that cannot be read (not a positive number) writes nothing: the named limit.
    const maxHp = actor.system?.attributes?.hp?.max;
    if (Number.isFinite(maxHp) && maxHp > 0) {
      try {
        await actor.update({ "system.attributes.hp.value": maxHp });
      } catch (err) {
        await undo(`healing the new character to ${maxHp} HP failed: ${err?.message ?? err}`);
      }
    }

    let tokenId = null;
    if (cell) {
      try {
        const tokenDoc = await actor.getTokenDocument(pixelsOf(scene, cell));
        const made = await scene.createEmbeddedDocuments("Token", [tokenDoc.toObject()]);
        tokenId = Array.isArray(made) ? made[0]?.id ?? null : null;
      } catch (err) {
        await undo(`placing the token failed: ${err?.message ?? err}`);
      }
      if (!tokenId) await undo("the token was not created");
    }
    const list = built.get(scene.id) ?? [];
    list.push({ actorId: actor.id, classKey });
    built.set(scene.id, list);
    return { actorId: actor.id, tokenId };
  }

  /** One pack lookup without the refusal: `{ uuid, source }` or null (missing or ambiguous). Lets a class module word its own refusal (with the allowed list). */
  const lookup = (pack, slug) => findPackItem(pack, slug);

  return { guardScene, pixelsOf, checkName, preflight, resolveItems, lookup, copyItem, buildCharacter };
}

/** Deletes the characters every class builder made on a scene (`deleteScratchDungeon`'s `afterDelete`): only an actor whose `zzScratch` flag is a non-empty string and whose name starts with `zz` still. Never throws. */
export async function removeScratchClassActorsOnScene(sceneId) {
  const list = built.get(sceneId) ?? [];
  built.delete(sceneId);
  for (const { actorId } of list) {
    try {
      const actor = globalThis.game?.actors?.get?.(actorId);
      const flag = actor?.getFlag?.(MODULE_ID, "zzScratch");
      if (actor && typeof flag === "string" && flag !== "" && String(actor.name ?? "").startsWith("zz")) await actor.delete();
    } catch (err) {
      console.warn(`${MODULE_ID} | #4420: removing a scratch class character failed:`, err?.message ?? err);
    }
  }
}
