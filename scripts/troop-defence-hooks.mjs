/**
 * #2270: the troop-defence hooks (the pure logic is troop-defence.mjs). `createItem`: a creature that becomes Deafened loses its effects flagged
 * `endsWhenDeafened` (Commanding Shout, an auditory effect that acts "within earshot"). `updateToken` (a change of x, y or elevation) and
 * `updateCombat` (a turn or round change): an effect flagged `endsWhenNotAdjacent` (Raise Defenses on an adjacent creature) is removed when its two
 * tokens are no longer adjacent, using the module's footprint-aware one-square test (chebyshevSquares <= 1, as bondedOrAdjacentToWard). Registered by
 * module.mjs through safeRegister; `deps` (`isActiveGm`, `isAdjacent`) default to the live world. Active GM only, idempotent, never throws.
 */
import { endsWhenDeafenedIds, endAdjacencyEffects } from "./troop-defence.mjs";
import { isActiveGmClient } from "./combat-primitives.mjs";
import { chebyshevSquares } from "./combat-leaves.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The PF2e auditory trait: "A spell or effect with the auditory trait has its effect only if the target can hear it", and Deafened: "You are immune to
 * auditory effects while deafened" (pf2e 8.7.2, lang TraitDescriptionAuditory and the Deafened condition). */
export async function handleDeafenedCreated(item, deps = {}) {
  try {
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return;
    if (item?.type !== "condition" || item.slug !== "deafened") return;
    const actor = item.parent;
    if (!actor || typeof actor.deleteEmbeddedDocuments !== "function") return;
    const ids = endsWhenDeafenedIds(actor);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: ending a Deafened creature's earshot effect failed:`, err?.message ?? err);
  }
}

/** #3178: the default test reads each token where it WILL be (positionOf: the pending move destination over the document, which keeps the old position until the animation lands). */
const adjacencyTest = (scene, deps) => deps.isAdjacent ?? ((a, b) => chebyshevSquares(positionOf(a), positionOf(b), scene?.grid?.size ?? 100) <= 1);

/** updateToken: a token that changed position or elevation re-checks the adjacency records that name it. */
export async function handleTokenMoved(tokenDoc, changes, deps = {}) {
  try {
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return;
    if (!changes || !("x" in changes || "y" in changes || "elevation" in changes)) return;
    noteArrival(tokenDoc, changes);
    const scene = tokenDoc?.parent;
    if (scene) await endAdjacencyEffects(scene, { isAdjacent: adjacencyTest(scene, deps), tokenId: tokenDoc.id });
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: the adjacency check after a token move failed:`, err?.message ?? err);
  }
}

/** updateCombat: every turn or round change re-checks every adjacency record. */
export async function handleTurnBoundary(combat, changes, deps = {}) {
  try {
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return;
    if (!changes || !("turn" in changes || "round" in changes)) return;
    const scene = combat?.scene;
    if (scene) await endAdjacencyEffects(scene, { isAdjacent: adjacencyTest(scene, deps) });
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: the adjacency check at a turn boundary failed:`, err?.message ?? err);
  }
}

export function registerTroopDefenceHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("createItem", (item) => handleDeafenedCreated(item, deps));
  hooks.on("updateToken", (tokenDoc, changes) => handleTokenMoved(tokenDoc, changes, deps));
  hooks.on("updateCombat", (combat, changes) => handleTurnBoundary(combat, changes, deps));
}
