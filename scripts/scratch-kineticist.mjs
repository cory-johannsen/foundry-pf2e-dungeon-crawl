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
 * shared class-builder core (#4473) only; every Foundry call arrives through `deps` or is read from `game` inside calls (never at load); it never touches settings, the agent service, an existing actor,
 * a Party member or a real-play scene.
 */
import { createScratchClassCore, removeScratchClassActorsOnScene, refuse } from "./scratch-class-builder.mjs"; // #4473: the shared core
import { registerSpellFire } from "./fire-sources.mjs";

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

const KINETICIST = "kineticist";

/**
 * `deps = { isGm, getScene, partyMemberIds, actorNameTaken, findPackItem, createActor, registerFire, runId }` (defaults read `game`).
 * `buildScratchKineticist(sceneId, { name, level = 14, cell? })` returns `{ actorId, tokenId }`; `placeScratchFire(sceneId, { cell })` returns `{ ok, sourceId, cell }`.
 */
export function createScratchKineticistApi(deps = {}) {
  const registerFire = deps.registerFire ?? registerSpellFire;
  const core = createScratchClassCore(deps);

  return {
    async placeScratchFire(sceneId, opts = {}) {
      const scene = core.guardScene(sceneId, opts?.cell, { cellRequired: true });
      const source = await registerFire(scene, { position: core.pixelsOf(scene, opts.cell), magical: true });
      return { ok: true, sourceId: source?.id ?? null, cell: opts.cell };
    },

    async buildScratchKineticist(sceneId, opts = {}) {
      const scene = core.guardScene(sceneId, opts?.cell, { cellRequired: false });
      const name = opts?.name;
      core.checkName(name);
      const level = opts?.level ?? MIN_LEVEL;
      if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) throw refuse(`level must be a whole number from ${MIN_LEVEL} to ${MAX_LEVEL} (got ${String(opts?.level)})`);
      core.preflight({ scene, name, classKey: KINETICIST, cap: MAX_BUILDS_PER_SCENE, label: "kineticists" });

      // Resolve every pack item BEFORE anything is created.
      const found = await core.resolveItems(KINETICIST_ITEMS);
      const uuidOf = (slug) => KINETICIST_ITEMS.map((i) => found.get(`${i.pack}:${i.slug}`)).find((h, k) => KINETICIST_ITEMS[k].slug === slug)?.uuid;
      const items = KINETICIST_ITEMS.map(({ pack, slug }) => {
        const { uuid, source } = found.get(`${pack}:${slug}`);
        return core.copyItem({ source, uuid, sceneId: scene.id, selections: KINETICIST_SELECTIONS[slug]?.(uuidOf) });
      });
      return core.buildCharacter({ scene, name, level, cell: opts.cell, classKey: KINETICIST, items });
    },
  };
}

/** Deletes the kineticists built on a scene: the shared cleanup of every class builder (#4473), kept under its old name. */
export const removeScratchKineticistsOnScene = removeScratchClassActorsOnScene;
