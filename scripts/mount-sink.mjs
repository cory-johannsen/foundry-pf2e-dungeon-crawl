/**
 * #3471: Marvelous Mount's heightened (3rd) "The mount can walk on water, but it must end its turn on solid ground or sink."
 * (pf2e 8.7.2; the 4th-rank text drops the clause, the 5th-rank fly clause is a flying rule, not this one).
 *
 * The mount is its owner's minion and never takes its own turn (#983), so "its turn" ends with the OWNER's: on `pf2e.endTurn` for
 * the owner's combatant (module.mjs, active GM only) each live minion carrying the actor flag `walkOnWaterEndsOnGround` (written
 * by npc-summon.mjs `applyDerivedStats`, rank 3 only) whose square reads water with no solid ground sinks. Sinking = the module
 * clears the mount's `walkOnWater` flag (water-walking.mjs stops treating it as a surface walker, so the submerged-regions seam,
 * #1201, then gives a breathing mount Remaining Air in deep water and normal swimming rules apply) and posts ONE GM card; what
 * happens to a rider stays the GM's call.
 *
 * Solid-ground rule: the module has no "bridge" terrain kind; a bridge or floor over water is a Region that carries another
 * walkable kind, or simply no water zone. So a square is solid when it has no `water` kind, or it also carries `stone`,
 * `rubble`, `uneven` or `climbable`. `chasm` and `lava` are not ground. Unreadable terrain counts as solid: never sunk on a guess.
 *
 * Leaf-ish: imports npc-summon.mjs (liveMinionsOf), terrain.mjs and clear-flag.mjs; never dungeon-combat.mjs (#2388).
 */
import { liveMinionsOf } from "./npc-summon.mjs";
import { terrainAt as defaultTerrainAt } from "./terrain.mjs";
import { clearFlag } from "./clear-flag.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const ENDS_ON_GROUND_FLAG = "walkOnWaterEndsOnGround";
/** Kinds a bridge or floor region over water adds that count as ground. */
export const SOLID_KINDS = Object.freeze(["stone", "rubble", "uneven", "climbable"]);

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The token's centre (`terrainAt` is point-based, as submerged-regions' pointOf). */
function centreOf(scene, token) {
  const size = scene?.grid?.size ?? 100;
  return {
    x: (token.x ?? 0) + ((token.width ?? 1) * size) / 2,
    y: (token.y ?? 0) + ((token.height ?? 1) * size) / 2,
    elevation: token.elevation ?? 0,
  };
}

/** True when the token's square reads water and no solid kind; false when solid or unreadable. Never throws. */
export function mountSinks(scene, token, terrainAtFn = defaultTerrainAt) {
  try {
    if (!scene || !token) return false;
    const raw = terrainAtFn(scene, centreOf(scene, token))?.kinds;
    const kinds = raw instanceof Set ? raw : Array.isArray(raw) ? new Set(raw) : null; // live terrainAt returns a Set
    if (!kinds || !kinds.has("water")) return false;
    return !SOLID_KINDS.some((k) => kinds.has(k));
  } catch {
    return false;
  }
}

function defaultPost(html) {
  const CM = globalThis.ChatMessage;
  if (typeof CM?.create !== "function") return undefined;
  const whisper = typeof CM.getWhisperRecipients === "function" ? CM.getWhisperRecipients("GM").map((u) => u.id) : [];
  return CM.create({ content: html, whisper });
}

/**
 * The end of `owner`'s turn: every live minion of the owner that must end on solid ground and does not sinks. Returns the number
 * sunk. `deps = { post(html), terrainAt }`. Never throws.
 */
export async function sinkMountsAtEndOfTurn(combat, ownerCombatant, deps = {}) {
  let sunk = 0;
  try {
    if (!combat || !ownerCombatant?.id) return 0;
    const post = deps.post ?? defaultPost;
    for (const mount of liveMinionsOf(combat, ownerCombatant.id)) {
      try {
        const actor = mount.actor;
        if (actor?.getFlag?.(MODULE_ID, ENDS_ON_GROUND_FLAG) !== true) continue;
        if (actor.getFlag(MODULE_ID, "walkOnWater") !== true) continue; // already sunk: never a second card
        const scene = combat.scene ?? mount.token?.parent;
        if (!mountSinks(scene, mount.token, deps.terrainAt)) continue;
        await clearFlag(actor, MODULE_ID, "walkOnWater", false);
        if (actor.getFlag(MODULE_ID, "walkOnWater") === true) continue; // read back, not from a diff (v14 ForcedDeletion)
        sunk += 1;
        const name = esc(mount.name ?? mount.token?.name ?? actor.name ?? "The mount");
        await post(`<p><strong>${name}</strong> ended its owner's turn on water with no solid ground and sinks: it can no longer walk on water. What happens to its rider is the GM's call.</p>`);
      } catch (err) {
        console.warn(`${MODULE_ID} | #3471: sinking a mount failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3471: mount sink failed:`, err?.message ?? err);
  }
  return sunk;
}
