/**
 * #1673: the bond record behind Interpose (Chakanaj, Tattoo Guardian, Thorn Guardian): who a guardian is bonded
 * to, read by two requirement predicates and by the Interpose target. Pure: no Foundry imports; the scene and the
 * adjacency test are passed in.
 *
 * The record is a flag on the guardian actor, set by hand (there is no UI; a later ticket's Bond with Host or Ward
 * ability can set it, #2011). A GM sets it from the console or a macro, with the host's (or ward's) token id on
 * the same scene:
 *
 *   await actor.setFlag("pf2e-dungeon-crawl", "bond", { hostTokenId: "<token id>", state: "bonded" });
 *   // state "bonded": the guardian is worn by that creature; "free": it is loose and that creature is its ward
 *   await clearFlag(actor, "pf2e-dungeon-crawl", "bond");   // no bond
 *
 * Unreadable or malformed data, or a host token that is gone from the scene, reads as no bond; the record is then
 * cleaned best-effort (never throws), as aura-source.mjs cleans a missing marker. A host that is merely defeated
 * keeps its record but is not a target.
 */

import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
const BOND_FLAG = "bond";
const STATES = new Set(["bonded", "free"]);

function clean(actor) {
  try {
    Promise.resolve(clearFlag(actor, MODULE_ID, BOND_FLAG)).catch(() => {});
  } catch {
    // Cleaning is best-effort; the read is already "no bond".
  }
}

function tokenOn(scene, id) {
  const tokens = scene?.tokens;
  if (!tokens) return null;
  if (typeof tokens.get === "function") return tokens.get(id) ?? null;
  return Array.from(tokens?.contents ?? tokens).find((t) => t?.id === id) ?? null;
}

/** A host token that can still be a target: an actor, and not defeated or dead. */
function tokenIsLive(token) {
  if (!token?.actor) return false;
  if (token.combatant?.isDefeated === true) return false;
  return !(token.actor.statuses?.has?.("dead") ?? false);
}

/**
 * The actor's bond `{ hostTokenId, state }`, or null. The host token must be on `scene`; a record that fails
 * either check is cleaned and read as no bond.
 */
export function readBond(actor, scene) {
  let raw;
  try {
    raw = actor?.getFlag?.(MODULE_ID, BOND_FLAG);
  } catch {
    return null;
  }
  if (raw === undefined || raw === null) return null;
  const valid =
    typeof raw === "object" && !Array.isArray(raw) && typeof raw.hostTokenId === "string" && raw.hostTokenId.length > 0 && STATES.has(raw.state);
  if (!valid || !tokenOn(scene, raw.hostTokenId)) {
    clean(actor);
    return null;
  }
  return { hostTokenId: raw.hostTokenId, state: raw.state };
}

/** The bond's host (or ward) token when it is live, else null. */
export function bondTargetToken(actor, scene) {
  const bond = readBond(actor, scene);
  const token = bond ? tokenOn(scene, bond.hostTokenId) : null;
  return tokenIsLive(token) ? token : null;
}

/** "Is Bonded with a Host": a bonded record with a live host. */
export function bondedWithHost(actor, scene) {
  return readBond(actor, scene)?.state === "bonded" && bondTargetToken(actor, scene) !== null;
}

/**
 * "Is Bonded with or adjacent to its ward": bonded, or the ward is adjacent. `isAdjacent(selfToken, wardToken)` is
 * injected (the footprint-aware one-square test); without it, or without the guardian's token, only a bond counts.
 */
export function bondedOrAdjacentToWard(actor, scene, { isAdjacent, selfToken } = {}) {
  const bond = readBond(actor, scene);
  const ward = bond ? bondTargetToken(actor, scene) : null;
  if (!ward) return false;
  if (bond.state === "bonded") return true;
  if (typeof isAdjacent !== "function" || !selfToken) return false;
  try {
    return isAdjacent(selfToken, ward) === true;
  } catch {
    return false;
  }
}

/**
 * The scene's tokens whose actor is bonded (state `bonded`) to the host token `hostTokenId` (#2011; moved here by #2360 so
 * guardian-defenses.mjs can use it without importing bond-lifecycle.mjs, which imports that module). The raw flag is read:
 * a record whose host has just gone must still be found (readBond would clean it).
 */
export function guardiansBondedTo(scene, hostTokenId) {
  const tokens = Array.from(scene?.tokens?.contents ?? scene?.tokens ?? []);
  return tokens.filter((t) => {
    if (!t || t.id === hostTokenId) return false;
    try {
      const raw = t.actor?.getFlag?.(MODULE_ID, BOND_FLAG);
      return raw?.state === "bonded" && raw.hostTokenId === hostTokenId;
    } catch {
      return false;
    }
  });
}

/** A combatant whose token is hidden because it is bonded to a host: nothing can target it (attacks land on the host).
 * Reads the raw flag, so it never cleans a record. (Moved here from bond-lifecycle.mjs by #2857.) */
export function isHiddenBondedGuardian(combatant) {
  try {
    if (combatant?.token?.hidden !== true) return false;
    return combatant.actor?.getFlag?.(MODULE_ID, BOND_FLAG)?.state === "bonded";
  } catch {
    return false;
  }
}
