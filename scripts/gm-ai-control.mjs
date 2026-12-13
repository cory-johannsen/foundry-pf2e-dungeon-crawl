/**
 * #2321: a GM marks a party member AI-controlled for the run, and back. This file holds the pure guards and owner lookup, and the
 * Foundry-facing wrapper (`setPartyMemberAiControlled`) and its two surfaces' helpers; it never imports the combat core (the agent turn
 * start is injected). The run list (`aiControlledActorIds`, written by `setActorAiControlled`) is what `isAgentEligible`,
 * `playerReactionOwners` and `effectiveMarchingOrder` already read, so reaction prompts skip a marked character and the marching order
 * follows it with no further code. The player's sheet and ownership are untouched.
 */

/** The first failing reason, in order: `not-gm`, `not-party`, `gm-less`, `no-run`. */
export function aiControlGuard({ isGm, isParty, isGmLessRun, hasRun }) {
  if (!isGm) return { ok: false, reason: "not-gm" };
  if (!isParty) return { ok: false, reason: "not-party" };
  if (isGmLessRun) return { ok: false, reason: "gm-less" };
  if (!hasRun) return { ok: false, reason: "no-run" };
  return { ok: true, reason: null };
}

const OWNER = 3; // CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER

/** Ids of the non-GM users who own `actor` (`actor.ownership` is `{ userId: level, default: level }`). */
export function ownerUserIds(actor, users) {
  const ownership = actor?.ownership;
  if (!ownership || !users) return [];
  return Array.from(users)
    .filter((u) => u && !u.isGM && Number(ownership[u.id]) >= OWNER)
    .map((u) => u.id);
}
