/**
 * Decision logic for the GM-less dungeon crawl (#109, agent-relay design) —
 * see docs/superpowers/specs/2026-09-20-gm-less-dungeon-crawl-agent-relay-design.md.
 * Every mutating action still only ever runs on a genuinely GM-privileged
 * client (a human GM, or a client logged in as the world's "Agent" GM
 * account); this file decides two separate things: whether THIS client's
 * own DungeonApp should render interactive vs. read-only, and whether a
 * routed request from another client should be honored.
 *
 * Refs are injectable so this is testable without a live Foundry — same
 * pattern as draw-target.mjs's canvasRef/userRef.
 */
function resolveUser(userRef) {
  return userRef ?? (typeof game !== "undefined" ? game.user : null);
}

/** Whether THIS client's own window should be interactive: a GM always is;
 * otherwise only the run's own tracked host. */
export function canActOnDungeon(run, { userRef = null } = {}) {
  const user = resolveUser(userRef);
  return !!user?.isGM || (!!run?.hostUserId && run.hostUserId === user?.id);
}

/** What `module.mjs`'s `openDungeon()` should do — a GM always renders; a
 * non-GM may render (starting fresh, or reopening their own already-hosted
 * run) unless a *different* player already hosts the one active run. */
export function decideOpenDungeon(hostedRun, { userRef = null } = {}) {
  const user = resolveUser(userRef);
  if (user?.isGM) return { action: "render" };
  if (hostedRun && hostedRun.hostUserId !== user?.id) {
    return { action: "warnAlreadyHosted", hostUserId: hostedRun.hostUserId };
  }
  return { action: "render" };
}

/**
 * What a non-GM client should do with its own local `DungeonApp` instance
 * whenever the `dungeonRuns` setting changes or the canvas settles — open a
 * fresh copy, re-render an existing one, close one whose run just ended, or
 * nothing. This now also drives the HOST's own client: since a non-GM host
 * no longer writes locally (it routes a request and waits), it has no
 * synchronously-fresh data to render from the moment its own request
 * resolves — the broadcast is what actually delivers the update, same as
 * for a read-only viewer. Never touches a GM's own window (never
 * auto-opened; a GM interacts directly and already has fresh data after
 * its own calls).
 */
export function decideGmLessBroadcast(
  hostedRun,
  hasOpenInstance,
  { userRef = null, autoOpenAllowed = true } = {},
) {
  const user = resolveUser(userRef);
  if (user?.isGM) return { action: "none" };
  if (hostedRun) {
    if (hasOpenInstance) return { action: "render" };
    // #845: gates only the closed -> open transition, on every client
    // (host or not) -- an already-open tracker (branch above) keeps
    // rendering regardless, and a run ending (branch below) always still
    // closes everything, matching #771's "never force-close, only skip
    // re-opening" rule.
    return { action: autoOpenAllowed ? "open" : "none" };
  }
  return { action: hasOpenInstance ? "close" : "none" };
}

/**
 * #845: whether the GM-less broadcast may auto-OPEN the tracker right now,
 * from the CURRENT room kind of the hosted run's own state on this client.
 * Dependency-injected (getRunState / the shared kind rule come from
 * dungeon-runner / dungeon-scene via module.mjs) so this file stays
 * import-free and the module.mjs wiring is unit-testable. A missing run,
 * state, room or kind (or a lookup that throws) defaults to allowed, so
 * nothing regresses when state is unavailable.
 */
export function broadcastAutoOpenAllowed(
  hostedRun,
  { getRunState, roomKindAllowsTrackerAutoOpen },
) {
  if (!hostedRun) return true;
  let kind;
  try {
    const state = getRunState(hostedRun.sceneId);
    kind = state?.rooms?.[state.currentRoomId]?.kind;
  } catch {
    return true;
  }
  return roomKindAllowsTrackerAutoOpen(kind);
}

/** Actions a non-host, non-GM owner of a party character may send. */
export const WIDENED_ACTIONS = new Set([
  "roomFeatureInteract",
  "attemptTrapDisable",
  "attemptPuzzleStage",
  "attemptSkillChallenge",
  // #852: reordering the marching order from the standalone window. The
  // handler re-validates the payload is a pure permutation (setMarchingOrder).
  "setMarchingOrder",
  // #95: taking the stairs between levels of a multi-level dungeon. useStairs
  // re-validates eligibility (goal resolved / level links) GM-side.
  "useStairs",
  // #1067: the Loot to Stash button on a corpse's loot sheet. The GM handler
  // re-validates the actor is a defeated-hostile corpse and re-reads it live.
  "lootToStash",
]);

/**
 * Whether the GM-side relay handler (dungeon-remote.mjs) should honor a
 * routed request from `requestingUserId` — the actual authorization
 * boundary for the whole feature, since the handler itself only checks
 * `game.user.isGM` (am I allowed to act at all), not who asked. For every
 * action except starting a fresh run, the requester must be the run's own
 * tracked host. Starting a run instead just checks there's no *other*
 * active host already — `run` here is whatever `findActiveHostedRun()`
 * returned (world-wide, not scene-specific, since the scene doesn't exist
 * yet when this fires).
 */
export function isAuthorizedRequest(
  actionName,
  requestingUserId,
  run,
  { ownsPartyCharacter = false } = {},
) {
  if (!requestingUserId) return false;
  if (actionName === "startRun") {
    return !run || run.hostUserId === requestingUserId;
  }
  if (WIDENED_ACTIONS.has(actionName)) {
    // #611/#623 (+ #754 attemptTrapDisable, #822 attemptPuzzleStage /
    // attemptSkillChallenge, #852 setMarchingOrder): room-feature prop tokens may be triggered by
    // any non-GM player who owns a party character (relay computes the
    // flag), or the host. The recordPuzzleStageOutcome /
    // recordSkillChallengeOutcome actions stay host-only: the widened
    // attempt actions roll AND record GM-side, so no player ever relays a
    // self-reported outcome.
    return (
      !!run &&
      !run.completed &&
      (ownsPartyCharacter ||
        (!!run.hostUserId && run.hostUserId === requestingUserId))
    );
  }
  return !!run?.hostUserId && run.hostUserId === requestingUserId;
}

/** Whether `userId` owns (OWNER level, 3) at least one `character` actor in
 * the party's member list. Pure; the relay supplies the members. */
export function ownsPartyCharacter(userId, partyMembers) {
  return (partyMembers ?? []).some(
    (m) => m?.type === "character" && (m.ownership?.[userId] ?? 0) >= 3,
  );
}

/** Whether the relay should treat `user` ({ id, active, isGM } or null) as
 * a party-character owner for `roomFeatureInteract`: must exist, be active,
 * not be a GM, and own a party character. Pure. */
export function canRelayRoomFeature(user, partyMembers) {
  if (!user || !user.active || user.isGM) return false;
  return ownsPartyCharacter(user.id, partyMembers);
}

/**
 * #852: whether THIS client's user is entitled to send `actionName` (a
 * WIDENED_ACTIONS member) -- the same rule the relay applies, by delegating
 * to isAuthorizedRequest + canRelayRoomFeature rather than restating it. A
 * GM always may (acts directly, no relay). Pure.
 */
export function canUserSendWidenedAction(actionName, user, run, partyMembers) {
  if (!user) return false;
  if (user.isGM) return true;
  return isAuthorizedRequest(actionName, user.id, run, {
    ownsPartyCharacter:
      WIDENED_ACTIONS.has(actionName) &&
      canRelayRoomFeature({ ...user, active: true }, partyMembers),
  });
}

/** #4378: why a relayed dungeon action is refused. One code per cause, one lang key per code (`failed` = the GM client's handler could
 * not complete it, or an older GM client sent no reason). */
export const REFUSAL_REASONS = Object.freeze({ noRun: "noRun", runComplete: "runComplete", noPartyCharacter: "noPartyCharacter", notHost: "notHost" });
export const REFUSAL_LANG_KEYS = Object.freeze({
  noRun: "PF2EDC.Dungeon.Refusal.NoRun",
  runComplete: "PF2EDC.Dungeon.Refusal.RunComplete",
  noPartyCharacter: "PF2EDC.Dungeon.Refusal.NoPartyCharacter",
  notHost: "PF2EDC.Dungeon.Refusal.NotHost",
  failed: "PF2EDC.Dungeon.Refusal.ActionFailed",
});

/**
 * #4378: the reason `isAuthorizedRequest` would refuse `actionName` from `user` ({ id, isGM }), or null when it would allow it. Reuses
 * the same predicates and never changes them; a GM acts directly (no relay) so a GM gets null. `isAuthorizedRequest` is the arbiter: a
 * request it refuses never comes back null. Pure.
 */
export function explainRequestRefusal(actionName, user, run, partyMembers) {
  if (user?.isGM) return null;
  if (!user?.id) return REFUSAL_REASONS.notHost;
  const authorised = isAuthorizedRequest(actionName, user.id, run, {
    ownsPartyCharacter: WIDENED_ACTIONS.has(actionName) && canRelayRoomFeature({ ...user, active: true }, partyMembers),
  });
  if (authorised) return null;
  if (actionName === "startRun") return REFUSAL_REASONS.notHost;
  if (WIDENED_ACTIONS.has(actionName)) {
    if (!run) return REFUSAL_REASONS.noRun;
    if (run.completed) return REFUSAL_REASONS.runComplete;
    return REFUSAL_REASONS.noPartyCharacter;
  }
  if (!run?.hostUserId) return REFUSAL_REASONS.noRun;
  return REFUSAL_REASONS.notHost;
}

/** #4378, GM client: the `reason` of a dungeon-action ack. Null on success; the refusal code when authorization refused the request;
 * `"failed"` for a handler that threw (authorised but not ok) and for an unknown action. Pure. */
export function ackReasonFor({ ok, hasHandler, actionName, user, run, partyMembers }) {
  if (ok) return null;
  if (!hasHandler) return "failed";
  return explainRequestRefusal(actionName, user, run, partyMembers) ?? "failed";
}

/** #4378, requesting client: the lang key of the warning for an ack (`null` ack = the wait timed out). Null when nothing to say. An ack
 * without a known reason (an older GM client, or a handler failure) is "could not complete", never the timeout line. Pure. */
export function ackWarningKey(ack) {
  if (!ack) return "PF2EDC.Dungeon.RequestFailedWarning";
  if (ack.ok) return null;
  return REFUSAL_LANG_KEYS[ack.reason] ?? REFUSAL_LANG_KEYS.failed;
}

/** #4378, requesting client, before a dialog or relay: the lang key of the refusal this click would meet, or null to go ahead. A GM
 * acts directly: null without reading the run. A click with no scene reads no run (`noRun`). `deps`: `user` ({ id, isGM }),
 * `getRun(sceneId)`, `members` (party members). Pure given its deps. */
export function refusalNoticeKey(actionName, args, { user, getRun, members }) {
  if (user?.isGM) return null;
  const run = args?.sceneId ? getRun(args.sceneId) : null;
  const reason = explainRequestRefusal(actionName, user, run, members);
  return reason ? REFUSAL_LANG_KEYS[reason] : null;
}

/** #754: whether `userId` may roll a trap-disable attempt as `actor`. Like
 * the tracker's other skill checks, any party member may be chosen: the
 * actor must be in `partyMembers`, and the requester must be the GM, the
 * run host, or own at least one party character (so a stranger can't roll).
 * Pure. */
export function userMayAttemptTrapDisable({
  userId,
  isGM = false,
  isHost = false,
  actor,
  partyMembers = [],
} = {}) {
  if (!userId || !actor) return false;
  if (!(partyMembers ?? []).some((m) => m?.id === actor.id)) return false;
  return isGM || isHost || ownsPartyCharacter(userId, partyMembers);
}

/** #822: whether `userId` may attempt a puzzle stage / skill-challenge check
 * as `actor`. The actor must be a party member, and the requester must be
 * the GM, the run host, or OWN the chosen actor (stricter than #754's
 * any-party-member rule: a player can't roll someone else's character).
 * Pure. */
export function userMayAttemptRoomFeatureCheck({
  userId,
  isGM = false,
  isHost = false,
  actor,
  partyMembers = [],
} = {}) {
  if (!userId || !actor) return false;
  if (!(partyMembers ?? []).some((m) => m?.id === actor.id)) return false;
  if (isGM || isHost) return true;
  return (actor.ownership?.[userId] ?? 0) >= 3;
}

/** #822: the party characters `userId` may pick in the check dialog
 * (everyone for the GM/host, otherwise only the ones they own). Pure. */
export function attemptableCharacters({
  userId,
  isGM = false,
  isHost = false,
  partyMembers = [],
} = {}) {
  return (partyMembers ?? []).filter(
    (m) =>
      m?.type === "character" &&
      userMayAttemptRoomFeatureCheck({
        userId,
        isGM,
        isHost,
        actor: m,
        partyMembers,
      }),
  );
}
