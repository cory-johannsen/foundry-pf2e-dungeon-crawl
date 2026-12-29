/**
 * #4177 remainder: a scratch run's `forceTrap` must LAND. The first version only swapped the pick (`selectTrap({ force })`), so the trap still needed the 1/12 room roll AND a
 * room whose site could take the trap's tag; live, 3 dungeons built 13 traps and none was the forced door trap. The plan's wording ("a slot it does not fit keeps the normal pick")
 * was the cause: nothing guaranteed a slot, and a miss was silent.
 *
 * Now: the FIRST eligible room of a scratch scene whose site the forced trap's placement fits takes it regardless of the roll (`forcedTrapWantsRoom`), the placed token is flagged
 * `scratchForced: "landed"` (or `"missed"` when the pick still came out as another trap, e.g. a drifted text hash) so only one room is ever guaranteed, and `forcedOutcomeOf`
 * lets `startDungeon` report `forced` and the reason instead of doing nothing silently. A real run has no `forceTrap` and never reaches any of this.
 */
import { placementFor, siteSatisfies } from "./trap-placement.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FORCED_FLAG = "scratchForced";

const flagOf = (token, key) => {
  try {
    return token?.flags?.[MODULE_ID]?.[key] ?? token?.getFlag?.(MODULE_ID, key) ?? undefined;
  } catch {
    return undefined;
  }
};
const tokensOf = (scene) => {
  try {
    return Array.from(scene?.tokens?.contents ?? scene?.tokens ?? []);
  } catch {
    return [];
  }
};

/** `"landed"`, `"missed"` or null (not tried yet): the forced trap's outcome on `scene`, read from the flags `populateSlotTrap` stamps. */
export function forcedOutcomeOf(scene) {
  let outcome = null;
  for (const token of tokensOf(scene)) {
    const v = flagOf(token, FORCED_FLAG);
    if (v === "landed") return "landed";
    if (v === "missed") outcome = "missed";
  }
  return outcome;
}

/**
 * Whether a room with `site` must take the forced trap now: a `force` is set, nothing was tried on this scene yet, and the trap's own placement (name-matched, no hash: the live
 * hash is checked by `selectTrap`) fits the site. Corridor edges never ask: a door tag cannot sit in a corridor.
 */
export function forcedTrapWantsRoom({ force, scene, site }) {
  if (!force?.name || !site) return false;
  if (forcedOutcomeOf(scene)) return false;
  const placement = placementFor({ name: force.name, pack: force.pack });
  return !!placement && siteSatisfies(placement, site);
}

/**
 * The flag value to stamp on a trap token spawned while `force` was set: `"landed"` when the pick is the forced trap, `"missed"` when the site DID fit the forced placement but the pick
 * came out as another trap (a drifted hash), and undefined when the site could not take it anyway (a room that rolled its own trap without a door): that room must not use up the guarantee.
 */
export function forcedFlagValue(force, trap, site) {
  if (!force?.name) return undefined;
  if (trap?.name === force.name && (!force.pack || trap?.pack === force.pack)) return "landed";
  const placement = placementFor({ name: force.name, pack: force.pack });
  return placement && site && siteSatisfies(placement, site) ? "missed" : undefined;
}

/** `{ forced, forcedReason }` for a scene built with `force`: the reason names the first thing that stopped it. */
export function forcedReportOf(scene, force, placement = null) {
  const outcome = forcedOutcomeOf(scene);
  if (outcome === "landed") return { forced: true, forcedReason: null };
  const tag = placement?.tag ?? "its";
  if (outcome === "missed") return { forced: false, forcedReason: `"${force.name}" was tried but the pick came out as another trap (its pinned text no longer matches the live document, or it is not in the compendium)` };
  return { forced: false, forcedReason: `no room of this dungeon had a site that fits "${force.name}" (placement tag ${tag}): a door trap needs a non-entry, non-rest, non-goal room with a free door cell, and a dungeon of few rooms can lack one; rebuild with more rooms or another seed` };
}
