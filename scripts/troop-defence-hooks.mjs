/**
 * #2270: the troop-defence hooks (the pure logic is troop-defence.mjs). `createItem`: a creature that becomes Deafened loses its effects flagged
 * `endsWhenDeafened` (Commanding Shout, an auditory effect that acts "within earshot"). `updateToken` (a change of x, y or elevation) and
 * `updateCombat` (a turn or round change): an effect flagged `endsWhenNotAdjacent` (Raise Defenses on an adjacent creature) is removed when its two
 * tokens are no longer adjacent, using the module's footprint-aware one-square test (chebyshevSquares <= 1, as bondedOrAdjacentToWard). Registered by
 * module.mjs through safeRegister; `deps` (`isActiveGm`, `isAdjacent`) default to the live world. Active GM only, idempotent, never throws.
 */
import { endsWhenDeafenedIds, endAdjacencyEffects, syncWhileAdjacent } from "./troop-defence.mjs";
import { isActiveGmClient } from "./combat-primitives.mjs";
import { chebyshevSquares, cannotActNow } from "./combat-leaves.mjs";
import { CANNOT_ACT_CONDITIONS } from "./npc-timed-self-state.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs";
import { deleteOnEachSegment, troopConditions } from "./troop-segments.mjs"; // #3445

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
    if (ids.length) await deleteOnEachSegment({ actor, token: null }, ids); // #3445: a troop hears as one creature, so its other segments' copies end too
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: ending a Deafened creature's earshot effect failed:`, err?.message ?? err);
  }
}

/** #3178: the default test reads each token where it WILL be (positionOf: the pending move destination over the document, which keeps the old position until the animation lands). */
const adjacencyTest = (scene, deps) => deps.isAdjacent ?? ((a, b) => chebyshevSquares(positionOf(a), positionOf(b), scene?.grid?.size ?? 100) <= 1);

/** #3224: the `syncWhileAdjacent` inputs: the same adjacency test, and "can't act" read from the bodyguard's token's actor (`deps.cannotAct(token)` overrides). */
const whileAdjacentDeps = (scene, deps, tokenId = null) => ({ isAdjacent: adjacencyTest(scene, deps), cannotAct: deps.cannotAct ?? ((token) => cannotActNow(token?.actor)), tokenId });

/** updateToken: a token that changed position or elevation re-checks the adjacency records that name it. */
export async function handleTokenMoved(tokenDoc, changes, deps = {}) {
  try {
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return;
    if (!changes || !("x" in changes || "y" in changes || "elevation" in changes)) return;
    noteArrival(tokenDoc, changes);
    const scene = tokenDoc?.parent;
    if (scene) await endAdjacencyEffects(scene, { isAdjacent: adjacencyTest(scene, deps), tokenId: tokenDoc.id });
    if (scene) await syncWhileAdjacent(scene, whileAdjacentDeps(scene, deps, tokenDoc.id)); // #3224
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
    if (scene) await syncWhileAdjacent(scene, whileAdjacentDeps(scene, deps)); // #3224
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: the adjacency check at a turn boundary failed:`, err?.message ?? err);
  }
}

/** #3224: syncs the while-adjacent records naming `tokenId` right now (a just-created effect starts off; this turns it on when the pair is already adjacent). Never throws. */
export async function syncWhileAdjacentNow(scene, tokenId, deps = {}) {
  try {
    if (scene && tokenId) await syncWhileAdjacent(scene, whileAdjacentDeps(scene, deps, tokenId));
  } catch (err) {
    console.error(`${MODULE_ID} | #3224: the while-adjacent check at creation failed:`, err?.message ?? err);
  }
}

/** Whether `actor` has a can't-act condition other than the one item `ignoreId` (deleteItem can fire while the deleted condition still reads on the actor). */
const cannotActIgnoring = (actor, ignoreId) => CANNOT_ACT_CONDITIONS.some((slug) => troopConditions(actor).some((c) => c.slug === slug && (ignoreId == null || c.id !== ignoreId)));

/**
 * #3224: createItem / deleteItem of a condition that stops the bodyguard acting (CANNOT_ACT_CONDITIONS, as cannotActNow reads): re-syncs the
 * while-adjacent records that name its token(s). `deps.deleted` marks a deleteItem (the deleted condition is then ignored).
 */
export async function handleConditionChanged(item, deps = {}) {
  try {
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return;
    if (item?.type !== "condition" || !CANNOT_ACT_CONDITIONS.includes(item.slug)) return;
    const actor = item.parent;
    const tokens = Array.from(actor?.getActiveTokens?.(false, true) ?? (actor?.token ? [actor.token] : []));
    for (const token of tokens) {
      const scene = token?.parent;
      if (!scene) continue;
      const cannotAct = deps.cannotAct ?? (deps.deleted ? (t) => cannotActIgnoring(t?.actor, item.id) : (t) => cannotActNow(t?.actor));
      await syncWhileAdjacent(scene, { ...whileAdjacentDeps(scene, deps, token.id), cannotAct });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3224: the while-adjacent check after a condition change failed:`, err?.message ?? err);
  }
}

export function registerTroopDefenceHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("createItem", (item) => handleDeafenedCreated(item, deps));
  hooks.on("createItem", (item) => handleConditionChanged(item, deps)); // #3224
  hooks.on("deleteItem", (item) => handleConditionChanged(item, { ...deps, deleted: true })); // #3224
  hooks.on("updateToken", (tokenDoc, changes) => handleTokenMoved(tokenDoc, changes, deps));
  hooks.on("updateCombat", (combat, changes) => handleTurnBoundary(combat, changes, deps));
}
