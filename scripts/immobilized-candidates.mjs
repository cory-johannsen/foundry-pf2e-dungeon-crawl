// #3828: PF2e Immobilized: "You can't use any action with the move trait." A creature that is Immobilized (or Grabbed, Restrained or
// Paralyzed, which carry it) is offered no Stride, Fly, take-off or landing, and no NPC move that walks. A leaf: it imports nothing
// (never dungeon-combat.mjs, #2388).

/** NPC move kinds that walk: a plain move, and a move-plus-Strike (which includes a Stride). A teleport is kept unless its text carries the move trait. */
const WALKING_KINDS = new Set(["move", "strike"]);

const hasMoveTrait = (c) => Array.isArray(c?.traits) && c.traits.some((t) => String(t).toLowerCase() === "move");

/** True when `candidate` is an action with the move trait, or one that includes a Stride. */
export function isMoveAction(candidate) {
  if (!candidate) return false;
  if (candidate.type === "stride") return true; // walking Strides and the Fly candidates (take-off, hover, land, land the mount)
  if (candidate.type === "npcMove" && WALKING_KINDS.has(candidate.kind)) return true;
  return hasMoveTrait(candidate);
}

/** `candidates` without the move actions when `immobilized`; the same array otherwise (and for a non-array). */
export function withoutMoveActions(candidates, immobilized) {
  if (!immobilized || !Array.isArray(candidates)) return candidates;
  return candidates.filter((c) => !isMoveAction(c));
}
