/**
 * #4420: TEST/VERIFICATION hooks `module.api.testing.{buildScratchKineticist, placeScratchFire}` (GM only, scratch only). They let the ops-verifier build a `zz` character kineticist with
 * Walk Through the Conflagration and a lit fire source on a scratch scene, so the Conflagration route can be run against a troop from a script. The kineticist is a NEW `character` named
 * `zz...` flagged `zzScratch` (the clone kind `startScratchCombat` and `isScratchPlayerActor` already accept, #4380); every item is a copy of the real pack document (`toObject()`, `_id` dropped),
 * flagged `testFixture`. Fire element, single gate, the aura on.
 *
 * Build strategy B (the verifier's live probe on #4420, v0.134.767): the class item given alone to an actor GRANTS its features and opens ChoiceSet dialogs on the GM's client, but ONE
 * `Actor.create` whose `items` hold the class and every feature runs no grants and opens no dialog; so the builder creates each feature item itself, in that one call, with the Kinetic Gate's
 * selections preset (`rulesSelections`). It never calls `createEmbeddedDocuments` with the class. A pack item that cannot be found refuses before anything is created; a dropped item or a
 * failed token deletes the half-built actor.
 *
 * `cell` is `{ col, row }` in canvas-origin cells (`col * grid.size` pixels from the canvas origin, like #4417's `toCell`: on a padded scene add the sceneRect offset). A leaf: imports the
 * scratch-scene guard of #4177 only; every Foundry call arrives through `deps` or is read from `game` inside calls (never at load); it never touches settings, the agent service, an existing actor,
 * a Party member or a real-play scene.
 */
import { isScratchScene } from "./scratch-dungeon.mjs";
import { sluggify } from "./choice-resolvers.mjs";
import { registerSpellFire } from "./fire-sources.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MAX_BUILDS_PER_SCENE = 3;
export const MIN_LEVEL = 14; // Walk Through the Conflagration is a level 14 feat
export const MAX_LEVEL = 20;

/** The compendium (by the table's short key) each item comes from. */
export const PACKS = Object.freeze({ classes: "pf2e.classes", classfeatures: "pf2e.classfeatures", actions: "pf2e.actionspf2e", "feat-effects": "pf2e.feat-effects", feats: "pf2e.feats-srd" });

/** The selections the Kinetic Gate and the aura effect need answered (flag names from the probe: the gate's first ChoiceSet is `kineticGate`, then `elementOne`). `uuidOf(slug)` is a table item's compendium uuid. */
export const KINETICIST_SELECTIONS = Object.freeze({
  "kinetic-gate": (uuidOf) => ({ kineticGate: "single-gate", elementOne: uuidOf("fire-gate") }),
  "effect-kinetic-aura": () => ({ auraRadius: 10 }),
});

/** The items of one build, in order: the class FIRST, then every feature the class would have granted (the probe's list) and what the Conflagration route reads. */
export const KINETICIST_ITEMS = Object.freeze([
  { pack: "classes", slug: "kineticist" },
  { pack: "classfeatures", slug: "kinetic-gate" },
  { pack: "classfeatures", slug: "fire-gate" },
  { pack: "classfeatures", slug: "kinetic-aura" },
  { pack: "classfeatures", slug: "impulses" },
  { pack: "classfeatures", slug: "extract-element" },
  { pack: "actions", slug: "elemental-blast" },
  { pack: "actions", slug: "base-kinesis" },
  { pack: "actions", slug: "channel-elements" },
  { pack: "actions", slug: "extract-element" },
  { pack: "feat-effects", slug: "effect-kinetic-aura" },
  { pack: "feats", slug: "walk-through-the-conflagration" },
]);

/** sceneId -> [{ actorId }] */
const built = new Map();

const refuse = (why) => new Error(`${why}; nothing created`);
const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const activeGm = () => globalThis.game?.user?.isGM ?? false;

/** The pack document with this slug (its name, slugified): `{ uuid, source }` or null (also null when two documents share the slug). */
async function defaultFindPackItem(packKey, slug) {
  const pack = globalThis.game?.packs?.get?.(PACKS[packKey]);
  if (!pack) return null;
  const index = await pack.getIndex();
  const hits = listOf(index).filter((e) => sluggify(e.name) === slug);
  if (hits.length !== 1) return null;
  const doc = await pack.getDocument(hits[0]._id);
  return doc ? { uuid: doc.uuid, source: doc.toObject() } : null;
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
 * `deps = { isGm, getScene, partyMemberIds, actorNameTaken, findPackItem, createActor, registerFire, runId }` (defaults read `game`).
 * `buildScratchKineticist(sceneId, { name, level = 14, cell? })` returns `{ actorId, tokenId }`; `placeScratchFire(sceneId, { cell })` returns `{ ok, sourceId, cell }`.
 */
export function createScratchKineticistApi(deps = {}) {
  const isGm = deps.isGm ?? activeGm;
  const getScene = deps.getScene ?? ((id) => globalThis.game?.scenes?.get?.(id));
  const partyIds = deps.partyMemberIds ?? defaultPartyIds;
  const nameTaken = deps.actorNameTaken ?? defaultNameTaken;
  const findPackItem = deps.findPackItem ?? defaultFindPackItem;
  const createActor = deps.createActor ?? defaultCreateActor;
  const registerFire = deps.registerFire ?? registerSpellFire;
  const runId = deps.runId ?? (() => globalThis.foundry?.utils?.randomID?.() ?? `k${Date.now().toString(36)}`);

  /** The guards both hooks share; returns the scene. */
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

  return {
    async placeScratchFire(sceneId, opts = {}) {
      const scene = guardScene(sceneId, opts?.cell, { cellRequired: true });
      const source = await registerFire(scene, { position: pixelsOf(scene, opts.cell), magical: true });
      return { ok: true, sourceId: source?.id ?? null, cell: opts.cell };
    },

    async buildScratchKineticist(sceneId, opts = {}) {
      const scene = guardScene(sceneId, opts?.cell, { cellRequired: false });
      const name = opts?.name;
      if (typeof name !== "string" || !name) throw refuse("a name is required");
      if (!name.startsWith("zz")) throw refuse(`the name must start with "zz" (got "${name}")`);
      const level = opts?.level ?? MIN_LEVEL;
      if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) throw refuse(`level must be a whole number from ${MIN_LEVEL} to ${MAX_LEVEL} (got ${String(opts?.level)})`);
      if (nameTaken(name)) throw refuse(`an actor named "${name}" already exists`);
      if ((built.get(scene.id) ?? []).length >= MAX_BUILDS_PER_SCENE) throw refuse(`at most ${MAX_BUILDS_PER_SCENE} kineticists per scene`);

      // Resolve every pack item BEFORE anything is created.
      const found = new Map();
      for (const { pack, slug } of KINETICIST_ITEMS) {
        const hit = await findPackItem(pack, slug);
        if (!hit?.source || !hit?.uuid) throw refuse(`the ${pack} pack item "${slug}" was not found (or is ambiguous)`);
        found.set(`${pack}:${slug}`, hit);
      }
      const uuidOf = (slug) => KINETICIST_ITEMS.map((i) => found.get(`${i.pack}:${i.slug}`)).find((h, k) => KINETICIST_ITEMS[k].slug === slug)?.uuid;
      const items = KINETICIST_ITEMS.map(({ pack, slug }) => {
        const { uuid, source } = found.get(`${pack}:${slug}`);
        const copy = structuredClone(source);
        delete copy._id;
        const preset = KINETICIST_SELECTIONS[slug]?.(uuidOf);
        copy.flags = {
          ...(copy.flags ?? {}),
          core: { ...(copy.flags?.core ?? {}), sourceId: uuid },
          [MODULE_ID]: { ...(copy.flags?.[MODULE_ID] ?? {}), testFixture: { sceneId: scene.id } },
          ...(preset ? { pf2e: { ...(copy.flags?.pf2e ?? {}), rulesSelections: { ...(copy.flags?.pf2e?.rulesSelections ?? {}), ...preset } } } : {}),
        };
        copy._stats = { ...(copy._stats ?? {}), compendiumSource: uuid };
        return copy;
      });

      let actor;
      try {
        actor = await createActor({ name, type: "character", system: { details: { level: { value: level } } }, flags: { [MODULE_ID]: { zzScratch: String(runId()) } }, items });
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

      let tokenId = null;
      if (opts.cell) {
        try {
          const tokenDoc = await actor.getTokenDocument(pixelsOf(scene, opts.cell));
          const made = await scene.createEmbeddedDocuments("Token", [tokenDoc.toObject()]);
          tokenId = Array.isArray(made) ? made[0]?.id ?? null : null;
        } catch (err) {
          await undo(`placing the token failed: ${err?.message ?? err}`);
        }
        if (!tokenId) await undo("the token was not created");
      }
      const list = built.get(scene.id) ?? [];
      list.push({ actorId: actor.id });
      built.set(scene.id, list);
      return { actorId: actor.id, tokenId };
    },
  };
}

/** Deletes the kineticists built on a scene (`deleteScratchDungeon`'s `afterDelete`): only an actor whose `zzScratch` flag is a non-empty string and whose name starts with `zz` still. Never throws. */
export async function removeScratchKineticistsOnScene(sceneId) {
  const list = built.get(sceneId) ?? [];
  built.delete(sceneId);
  for (const { actorId } of list) {
    try {
      const actor = globalThis.game?.actors?.get?.(actorId);
      const flag = actor?.getFlag?.(MODULE_ID, "zzScratch");
      if (actor && typeof flag === "string" && flag !== "" && String(actor.name ?? "").startsWith("zz")) await actor.delete();
    } catch (err) {
      console.warn(`${MODULE_ID} | #4420: removing a scratch kineticist failed:`, err?.message ?? err);
    }
  }
}
