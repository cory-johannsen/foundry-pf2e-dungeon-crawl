/**
 * #4474: TEST/VERIFICATION hooks `module.api.testing.buildScratchGunslinger` and `setScratchFirearmLoaded` (GM only, scratch only), built on the shared class-builder core (scratch-class-builder.mjs, #4473).
 * They let the ops-verifier drive the gunslinger feat target sites of #4441 (`executeGunslingerFeat`, `gunslingerFeatNow`) from a script.
 *
 * Build strategy B (the #4474 probe): ONE `Actor.create`, the class FIRST and every class-document feature at or below the level, so no grants run and no dialog opens; Gunslinger's Way is preset through
 * `flags.pf2e.rulesSelections.way` (a FILTER choice on the tag `gunslinger-way`; the value is the chosen Way item's uuid). A firearm's loaded state is its `system.subitems` (ammo item data with a `quantity`;
 * `firearm-state.mjs`: `isLoadable`, `loadedRounds`), the same field the system's own `weapon.attach` writes, so a loaded firearm is built with the ammo as a subitem and the setter writes `system.subitems`.
 *
 * A leaf over the core: imports `firearm-state.mjs` (pure) and `sluggify`. Imported by module.mjs only, never `dungeon-combat.mjs` (#2388).
 */
import { createScratchClassCore, classFeatureSpecs, PACKS, refuse, listOf, MODULE_ID } from "./scratch-class-builder.mjs";
import { sluggify } from "./choice-resolvers.mjs";
import { isLoadable, loadedRounds, ammoCapacity } from "./firearm-state.mjs";

export const GUNSLINGER_MAX_PER_SCENE = 3;
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 20;
export const MAX_FIREARMS = 2;
/** #4474: the most rounds one spareAmmo stack may hold. */
export const MAX_SPARE_AMMO = 100;
export const WAYS = Object.freeze(["drifter", "pistolero", "sniper", "triggerbrand", "vanguard"]);
export const DEFAULT_WAY = "pistolero";
/** The flag name of Gunslinger's Way's ChoiceSet (`flags.pf2e.rulesSelections.way`, the probe). */
export const WAY_FLAG = "way";
const CLASS = "gunslinger";

/** actorId -> Map(weaponId -> { ammo: the ammo subitem's source data, rounds }): the firearms this family built (only these may be loaded or unloaded). */
const recorded = new Map();
export function recordFirearm(actorId, weaponId, info) {
  const m = recorded.get(actorId) ?? new Map();
  m.set(weaponId, info);
  recorded.set(actorId, m);
}
export const isRecordedFirearm = (actorId, weaponId) => recorded.get(actorId)?.has(weaponId) === true;

/** The class features a build of `level` gets: the class document's `system.items` map filtered to `level <= level`, as `{ pack, slug }` in level order. Pure. */
export const gunslingerFeatureSpecs = classFeatureSpecs;

async function defaultGunslingerFeatSlugs() {
  try {
    const pack = globalThis.game?.packs?.get?.(PACKS.feats);
    const index = await pack.getIndex({ fields: ["system.traits.value", "system.category"] });
    return listOf(index).filter((e) => e?.system?.category === "class" && Array.from(e?.system?.traits?.value ?? []).includes("gunslinger")).map((e) => sluggify(e.name)).sort();
  } catch {
    return [];
  }
}

const isGunslingerClassFeat = (source) => source?.type === "feat" && source?.system?.category === "class" && Array.from(source?.system?.traits?.value ?? []).includes("gunslinger");
const randomId = () => globalThis.foundry?.utils?.randomID?.() ?? `g${Math.random().toString(36).slice(2, 10)}`;
const allowed = (list) => (list.length ? ` (allowed: ${list.join(", ")})` : "");
const refuseChange = (why) => new Error(`${why}; nothing changed`);

/** One ammo item as a weapon subitem (what `weapon.attach` stores): its source with `_id`, `quantity` and the attached carry type. */
function ammoSubitem(ammoSource, quantity, id) {
  const sub = structuredClone(ammoSource);
  sub._id = id;
  sub.system = { ...(sub.system ?? {}), quantity, equipped: { carryType: "attached", handsHeld: 0 } };
  delete sub.flags?.[MODULE_ID];
  return sub;
}

/**
 * `deps` = the core's plus `gunslingerFeatSlugs()`, `randomId()`, `getActor(id)` (default `game.actors.get`) and `isGm()`.
 * `buildScratchGunslinger(sceneId, { name, level?, cell?, way?, firearms, ammo?, spareAmmo?, feats? })`; `spareAmmo: { slug, quantity }` adds ONE inventory ammo stack (what Reload reads; the attached ammo is a separate subitem), none by default returns `{ actorId, tokenId, weaponIds }`;
 * `setScratchFirearmLoaded(actorId, weaponId, loaded)` returns `{ ok, actorId, weaponId, loaded, was }`.
 */
export function createScratchGunslingerApi(deps = {}) {
  const core = createScratchClassCore(deps);
  const featSlugs = deps.gunslingerFeatSlugs ?? defaultGunslingerFeatSlugs;
  const newId = deps.randomId ?? randomId;
  const isGm = deps.isGm ?? (() => globalThis.game?.user?.isGM ?? false);
  const getActor = deps.getActor ?? ((id) => globalThis.game?.actors?.get?.(id));

  return {
    async buildScratchGunslinger(sceneId, opts = {}) {
      const scene = core.guardScene(sceneId, opts?.cell, { cellRequired: false });
      const name = opts?.name;
      core.checkName(name);
      const firearms = opts?.firearms;
      const feats = opts?.feats ?? [];
      const ammo = opts?.ammo;
      if (!Array.isArray(firearms) || firearms.length < 1 || firearms.length > MAX_FIREARMS
        || firearms.some((f) => typeof f?.slug !== "string" || !f.slug || typeof f?.loaded !== "boolean")) {
        throw refuse(`firearms must be 1 to ${MAX_FIREARMS} entries of { slug, loaded: true | false } (got ${JSON.stringify(firearms ?? null)})`);
      }
      if (!Array.isArray(feats) || feats.some((f) => typeof f !== "string" || !f)) throw refuse(`feats must be an array of gunslinger class feat slugs (got ${JSON.stringify(feats)})`);
      if (ammo !== undefined && (typeof ammo?.slug !== "string" || !ammo.slug || !Number.isInteger(ammo.quantity) || ammo.quantity < 1)) throw refuse(`ammo must be { slug, quantity } with a whole quantity of at least 1 (got ${JSON.stringify(ammo)})`);
      if (ammo === undefined && firearms.some((f) => f.loaded)) throw refuse("a loaded firearm needs ammo: { slug, quantity }");
      const spare = opts?.spareAmmo;
      if (spare !== undefined && (typeof spare?.slug !== "string" || !spare.slug || !Number.isInteger(spare.quantity) || spare.quantity < 1)) throw refuse(`spareAmmo must be { slug, quantity } with a whole quantity of at least 1 (got ${JSON.stringify(spare)})`);
      if (spare !== undefined && spare.quantity > MAX_SPARE_AMMO) throw refuse(`spareAmmo holds at most ${MAX_SPARE_AMMO} rounds (asked ${spare.quantity})`);
      const way = opts?.way ?? DEFAULT_WAY;
      if (!WAYS.includes(way)) throw refuse(`unknown Way "${String(way)}"${allowed(WAYS)}`);
      if (opts?.level !== undefined && (!Number.isInteger(opts.level) || opts.level < MIN_LEVEL || opts.level > MAX_LEVEL)) throw refuse(`level must be a whole number from ${MIN_LEVEL} to ${MAX_LEVEL} (got ${String(opts.level)})`);
      core.preflight({ scene, name, classKey: CLASS, cap: GUNSLINGER_MAX_PER_SCENE, label: "gunslingers" });

      // Every pack item is resolved BEFORE anything is created.
      const featHits = [];
      for (const slug of new Set(feats)) {
        const hit = await core.lookup("feats", slug);
        if (!hit || !isGunslingerClassFeat(hit.source)) throw refuse(`"${slug}" is not a gunslinger class feat${allowed(await featSlugs())}`);
        featHits.push({ slug, ...hit, level: Number(hit.source?.system?.level?.value) || 1 });
      }
      const level = opts?.level ?? Math.max(MIN_LEVEL, ...featHits.map((f) => f.level));
      const tooHigh = featHits.find((f) => f.level > level);
      if (tooHigh) throw refuse(`the feat "${tooHigh.slug}" is level ${tooHigh.level}, above the build level ${level}`);

      let ammoHit = null;
      if (ammo !== undefined) {
        ammoHit = await core.lookup("equipment", ammo.slug);
        if (!ammoHit || ammoHit.source?.type !== "ammo") throw refuse(`"${ammo.slug}" is not an ammunition item in the equipment pack (use its slug, for example "rounds-flintlock-pistol")`);
      }
      // #4474: an inventory stack of ammunition (Reload finds ammunition in `actor.itemTypes.ammo`, never in a firearm's attached subitems).
      let spareHit = null;
      if (spare !== undefined) {
        spareHit = await core.lookup("equipment", spare.slug);
        if (!spareHit || spareHit.source?.type !== "ammo") throw refuse(`"${spare.slug}" is not an ammunition item in the equipment pack (use its slug, for example "rounds-flintlock-pistol")`);
      }
      const weaponHits = [];
      for (const { slug, loaded } of firearms) {
        const hit = await core.lookup("equipment", slug);
        if (!hit || hit.source?.type !== "weapon") throw refuse(`"${slug}" is not a weapon in the equipment pack (use its slug, for example "flintlock-pistol")`);
        if (!isLoadable(hit.source)) throw refuse(`"${slug}" is not a loadable firearm or crossbow (built-in ammunition or no ammo model)`);
        if (ammoHit) {
          if (ammo.quantity > ammoCapacity(hit.source)) throw refuse(`"${slug}" holds at most ${ammoCapacity(hit.source)} rounds (asked ${ammo.quantity})`);
          if ((ammoHit.source?.system?.baseItem ?? null) !== (hit.source?.system?.ammo?.baseType ?? null)) throw refuse(`"${ammo.slug}" is not ammunition for "${slug}" (it takes ${String(hit.source?.system?.ammo?.baseType)})`);
        }
        weaponHits.push({ slug, loaded, ...hit, hands: hit.source?.system?.usage?.value === "held-in-two-hands" ? 2 : 1 });
      }
      if (spareHit && !weaponHits.some((w) => (spareHit.source?.system?.baseItem ?? null) === (w.source?.system?.ammo?.baseType ?? null))) throw refuse(`"${spare.slug}" is not ammunition for any of the built firearms`);
      if (weaponHits.reduce((sum, w) => sum + w.hands, 0) > 2) throw refuse("the firearms need more than two hands");

      const classHit = await core.lookup("classes", CLASS);
      if (!classHit?.source) throw refuse(`the classes pack item "${CLASS}" was not found (or is ambiguous)`);
      const featureSpecs = gunslingerFeatureSpecs(classHit.source, level);
      const features = await core.resolveItems(featureSpecs);
      const wayHit = await core.lookup("classfeatures", `way-of-the-${way}`);
      if (!wayHit?.uuid) throw refuse(`the classfeatures pack item "way-of-the-${way}" was not found (or is ambiguous)`);

      const sid = scene.id;
      const items = [core.copyItem({ source: classHit.source, uuid: classHit.uuid, sceneId: sid })];
      for (const { pack, slug } of featureSpecs) {
        const { uuid, source } = features.get(`${pack}:${slug}`);
        items.push(core.copyItem({ source, uuid, sceneId: sid, selections: slug === "gunslingers-way" ? { [WAY_FLAG]: wayHit.uuid } : null }));
      }
      for (const f of featHits) items.push(core.copyItem({ source: f.source, uuid: f.uuid, sceneId: sid }));
      if (spareHit) {
        const stack = core.copyItem({ source: spareHit.source, uuid: spareHit.uuid, sceneId: sid });
        stack.system = { ...(stack.system ?? {}), quantity: spare.quantity, containerId: null, equipped: { ...(stack.system?.equipped ?? {}), carryType: "worn", handsHeld: 0 } };
        items.push(stack);
      }
      const planned = [];
      for (const w of weaponHits) {
        const copy = core.copyItem({ source: w.source, uuid: w.uuid, sceneId: sid });
        const sub = ammoHit ? ammoSubitem(ammoHit.source, ammo.quantity, newId()) : null;
        copy.system = { ...(copy.system ?? {}), equipped: { ...(copy.system?.equipped ?? {}), carryType: "held", handsHeld: w.hands }, subitems: w.loaded && sub ? [sub] : [] };
        items.push(copy);
        planned.push({ name: copy.name, ammo: sub });
      }

      const made = await core.buildCharacter({ scene, name, level, cell: opts.cell, classKey: CLASS, items });
      // The weapon ids as the world holds them (read back, not assumed from the ids sent), in the order asked.
      const actor = getActor(made.actorId);
      const weapons = listOf(actor?.items).filter((i) => i?.type === "weapon");
      const weaponIds = [];
      planned.forEach((p, k) => {
        const item = weapons.filter((i) => i.name === p.name)[weaponIds.filter((_, j) => planned[j].name === p.name).length] ?? weapons[k];
        if (!item?.id) return;
        weaponIds.push(item.id);
        recordFirearm(made.actorId, item.id, { ammo: p.ammo }); // the ammo subitem (also for an unloaded firearm, so the setter can load it); null when built without ammo
      });
      return { ...made, weaponIds };
    },

    async setScratchFirearmLoaded(actorId, weaponId, loaded) {
      if (!isGm()) throw refuseChange("module.api.testing is for the GM only");
      if (typeof loaded !== "boolean") throw refuseChange(`loaded must be true or false (got ${JSON.stringify(loaded ?? null)})`);
      if (!isRecordedFirearm(actorId, weaponId)) throw refuseChange("that actor and weapon were not built by buildScratchGunslinger");
      const actor = getActor(actorId);
      const flag = actor?.getFlag?.(MODULE_ID, "zzScratch");
      if (!actor || typeof flag !== "string" || flag === "" || !String(actor.name ?? "").startsWith("zz")) throw refuseChange("the actor is not a scratch (zz) character any more");
      const weapon = listOf(actor.items).find((i) => i?.id === weaponId);
      if (!weapon || weapon.type !== "weapon" || !weapon.flags?.[MODULE_ID]?.testFixture) throw refuseChange("the weapon is not a scratch fixture item of that actor");
      const was = loadedRounds(weapon) > 0;
      if (was !== loaded) {
        const { ammo } = recorded.get(actorId).get(weaponId);
        if (loaded && !ammo) throw refuseChange("the firearm was built without ammo; build it with ammo: { slug, quantity } to load it");
        await weapon.update({ "system.subitems": loaded ? [structuredClone(ammo)] : [] });
      }
      return { ok: true, actorId, weaponId, loaded, was };
    },
  };
}
