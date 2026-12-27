/**
 * #1201: submerged Regions. A scene Region whose module Terrain behavior is
 * kind `water` with `submerged: true` starts a creature that ENDS its movement
 * inside it holding its breath (`Effect: Remaining Air`, 5 + Con modifier
 * rounds, #1095's counter), and resets its air when it ends movement outside.
 *
 * Pure decision plus an injectable reconcile; the Foundry I/O (the Region point
 * test, effect creation, chat) is supplied by dungeon-combat.mjs's
 * makeSubmergedDeps. Rules kept deliberately narrow:
 *  - Only a token's settled position counts, never mid-path: the hooks coalesce
 *    position writes with a trailing debounce (`settleMs`).
 *  - Exempt: aquatic / amphibious creatures and creatures that don't breathe
 *    (actorDoesNotBreathe, #1395); a creature already holding a Remaining Air
 *    effect (e.g. from Drown) is left alone, and on leaving ONLY an effect this
 *    module created (`saveOutcome.submerged`) is removed -- a Drown effect never is.
 *  - #3463: a creature that walks on the surface of water (`walksOnWater`, water-walking.mjs) is not submerged
 *    and starts no air; one forced under holds the Remaining Air its own effect (Drown) already gave it.
 *  - An unreadable Region/terrain result means "not known": nothing changes.
 *  - Overlapping submerged Regions count as one (any zone submerged).
 */
import { terrainAt as defaultTerrainAt } from "./terrain.mjs";
import { findSaveOutcomeEffects } from "./save-outcome-effects.mjs";
import { actorDoesNotBreathe } from "./npc-ability-parse.mjs";
import { walksOnWater } from "./water-walking.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs"; // #3859

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #1201:`;
export const SETTLE_MS = 400;

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** `true` / `false`, or `null` when the Region/terrain lookup is unreadable. */
function submergedState(scene, point, terrainAt) {
  try {
    const zones = terrainAt(scene, point)?.zones;
    if (!Array.isArray(zones)) return null;
    return zones.some((z) => z?.submerged === true);
  } catch {
    return null;
  }
}

/** True when any terrain zone at `point` is submerged; false on any error. */
export function submergedAt(scene, point, { terrainAt = defaultTerrainAt } = {}) {
  return submergedState(scene, point, terrainAt) === true;
}

/** False for aquatic / amphibious creatures and ones that don't breathe. */
export function breathesAir(actor) {
  const traits = new Set([...(actor?.traits ?? []), ...(actor?.system?.traits?.value ?? [])]);
  if (traits.has("aquatic") || traits.has("amphibious")) return false;
  return !actorDoesNotBreathe(actor);
}

/**
 * "start" when inside, breathing and not already holding air; "stop" when
 * outside and holding Region-created air; else null. `inside: null` (unreadable)
 * always yields null.
 */
export function planSubmersion({ inside, breathes, hasAir, hasRegionAir }) {
  if (inside === true && breathes && !hasAir) return "start";
  if (inside === false && hasRegionAir) return "stop";
  return null;
}

/**
 * Brings one token's air in line with its settled position. `deps = {
 * isActiveGm(), pointOf(tokenDoc, at = tokenDoc) -> {x, y, elevation} (`at`: the {x, y, width, height} the token is at or is moving to), createAir(actor) ->
 * {created, rounds}, restoreAir(actor) -> {restored}, announce(html),
 * terrainAt? }`. Never throws; does nothing off the active GM client or for a
 * token with no actor/scene.
 */
export async function reconcileSubmersion(tokenDoc, deps) {
  try {
    if (!deps.isActiveGm()) return null;
    const actor = tokenDoc?.actor;
    const scene = tokenDoc?.parent;
    if (!actor || !scene) return null;
    // #3859: where the token WILL be (the pending move destination over the document, which keeps the old square until the animation lands, longer than the settle delay).
    const inside = submergedState(scene, deps.pointOf(tokenDoc, positionOf(tokenDoc)), deps.terrainAt ?? defaultTerrainAt);
    const airEffects = findSaveOutcomeEffects(actor, "remainingAir");
    const plan = planSubmersion({
      inside,
      breathes: breathesAir(actor) && !walksOnWater(actor),
      hasAir: airEffects.length > 0,
      hasRegionAir: airEffects.some((e) => e.flags?.[MODULE_ID]?.saveOutcome?.submerged === true),
    });
    const name = esc(tokenDoc.name ?? actor.name ?? "A creature");
    if (plan === "start") {
      const made = await deps.createAir(actor);
      if (!made?.created) return null;
      await deps.announce(`<p><strong>${name}</strong> is submerged and holds its breath (${made.rounds} rounds of air).</p>`);
      return "start";
    }
    if (plan === "stop") {
      const done = await deps.restoreAir(actor);
      if (!done?.restored) return null;
      await deps.announce(`<p><strong>${name}</strong> surfaces and catches its breath.</p>`);
      return "stop";
    }
    return null;
  } catch (err) {
    console.error(`${TAG} reconcile failed:`, err?.message ?? err);
    return null;
  }
}

const REGION_HOOKS = ["createRegion", "updateRegion", "deleteRegion", "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"];

/**
 * Registers the Foundry hooks. A token's position writes (and a Region/behavior
 * change, per scene) are coalesced with a trailing debounce so only the settled
 * state is reconciled. `deps` is reconcileSubmersion's plus `tokensOf(scene)`
 * and (optionally) `sceneOf(doc)`.
 */
export function registerSubmergedHooks(
  deps,
  { hooks = globalThis.Hooks, setTimer = setTimeout, clearTimer = clearTimeout, settleMs = SETTLE_MS } = {},
) {
  const timers = new Map();
  const sceneOf =
    deps.sceneOf ?? ((doc) => (doc?.documentName === "RegionBehavior" ? doc.parent?.parent : doc?.parent));

  const debounce = (key, fn) => {
    if (timers.has(key)) clearTimer(timers.get(key));
    timers.set(
      key,
      setTimer(async () => {
        timers.delete(key);
        try {
          await fn();
        } catch (err) {
          console.error(`${TAG} hook handler failed:`, err?.message ?? err);
        }
      }, settleMs),
    );
  };

  const reconcileToken = (tokenDoc) => debounce(`token:${tokenDoc.id}`, () => reconcileSubmersion(tokenDoc, deps));
  const reconcileScene = (scene) => {
    if (!scene) return;
    debounce(`scene:${scene.id}`, async () => {
      for (const tokenDoc of deps.tokensOf(scene) ?? []) {
        try {
          await reconcileSubmersion(tokenDoc, deps);
        } catch (err) {
          console.error(`${TAG} scene reconcile failed:`, err?.message ?? err);
        }
      }
    });
  };

  hooks.on("createToken", (tokenDoc) => reconcileToken(tokenDoc));
  hooks.on("updateToken", (tokenDoc, changes) => {
    if (changes && ("x" in changes || "y" in changes || "elevation" in changes)) {
      noteArrival(tokenDoc, changes); // #3859: the reconcile runs after the settle delay and reads this destination, not the document
      reconcileToken(tokenDoc);
    }
  });
  for (const name of REGION_HOOKS) hooks.on(name, (doc) => reconcileScene(sceneOf(doc)));
}
