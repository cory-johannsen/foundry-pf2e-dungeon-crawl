/**
 * Interactable room-feature prop tokens (#611/#623): a player-visible,
 * player-targetable scene object for a treasure/puzzle/skill-challenge
 * room, replacing the sidebar-only trigger those rooms used to have.
 * Pure data + a builder — no Foundry documents touched here; dungeon-scene.mjs
 * is the one place that turns this into a real Actor/Token (same pure/glue
 * split cover-items.mjs already uses for its own scene-prop actors).
 */
export const ROOM_FEATURE_TOKEN_TYPES = {
  treasure: { name: "Treasure Chest", img: "icons/svg/chest.svg" },
  puzzle: { name: "Puzzle Mechanism", img: "icons/svg/clockwork.svg" },
  skill_challenge: { name: "Challenge Marker", img: "icons/svg/dice-target.svg" },
};

const MODULE_ID = "pf2e-dungeon-crawl";

/** Full Actor-creation payload for one room-feature prop — a PF2e `loot`
 * actor (needs no HP/combat schema, confirmed live), flagged with its own
 * kind and room id so module.mjs's `targetToken` handler can tell which
 * room/feature was interacted with without any further lookup. */
export function buildRoomFeatureTokenActorData(kind, roomId, { art } = {}) {
  const type = ROOM_FEATURE_TOKEN_TYPES[kind];
  if (!type) throw new Error(`Unknown room-feature kind: ${kind}`);
  const img = art ?? type.img;
  return {
    name: type.name,
    type: "loot",
    img,
    prototypeToken: { texture: { src: img } },
    flags: {
      [MODULE_ID]: { roomFeatureKind: kind, roomFeatureRoomId: roomId },
    },
  };
}

/**
 * Authoritative guard for a room-feature interaction (#611/#623). Pure.
 * Check order (first failing wins): no-state, unknown-kind, run-completed,
 * missing room (-> room-kind-mismatch), not-current-room,
 * room-kind-mismatch, already-resolved.
 */
export function planRoomFeatureAction({ state, kind, roomId }) {
  if (!state) return { ok: false, reason: "no-state" };
  if (!ROOM_FEATURE_TOKEN_TYPES[kind]) return { ok: false, reason: "unknown-kind" };
  if (state.completed) return { ok: false, reason: "run-completed" };
  const room = state.rooms?.[roomId];
  if (!room) return { ok: false, reason: "room-kind-mismatch" };
  if (roomId !== state.currentRoomId) return { ok: false, reason: "not-current-room" };
  if (room.kind !== kind) return { ok: false, reason: "room-kind-mismatch" };
  if ((state.history ?? []).some((h) => h.roomId === roomId)) {
    return { ok: false, reason: "already-resolved" };
  }
  return { ok: true, room };
}

const moduleInFlight = new Set();

/**
 * GM-side executor: re-reads state, plans, takes a per-room lock
 * synchronously after the plan check (no await in between, so two
 * simultaneous callers cannot both pass), then acts. All collaborators
 * are injected so this stays Foundry-free.
 */
export async function runRoomFeatureAction(
  { sceneId, roomId, kind },
  {
    // MUST be the real SYNCHRONOUS getRunState: the in-flight lock's
    // correctness relies on there being no await between plan and lock.
    getRunState,
    claimTreasureFor,
    revealRoomFeature,
    // #764: swaps the resolved token's art to its used/solved variant.
    // Optional no-op default; a failure never un-resolves the action.
    applyUsedArt = async () => {},
    // #1267: first-time room description (popup + chat card). Optional
    // no-op default; a failure never affects the action's result.
    presentDescription = async () => {},
    inFlight = moduleInFlight,
  },
) {
  const plan = planRoomFeatureAction({ state: getRunState(sceneId), kind, roomId });
  if (!plan.ok) return { ok: false, reason: plan.reason };
  const key = `${sceneId}:${roomId}`;
  if (inFlight.has(key)) return { ok: false, reason: "in-flight" };
  inFlight.add(key);
  try {
    if (kind === "treasure") await claimTreasureFor(sceneId);
    else await revealRoomFeature(sceneId, roomId, kind);
    // #764: only treasure is "used" at this point (the claim). A puzzle /
    // skill challenge is merely revealed here; its used art swaps when it
    // completes (applyUsedArtOnCompletion).
    if (kind === "treasure") {
      try {
        await applyUsedArt(sceneId, roomId, kind, { theme: plan.room.locationTag });
      } catch (err) {
        console.warn("pf2e-dungeon-crawl | used-state art failed", err);
      }
    }
    if (kind === "puzzle" || kind === "skill_challenge") {
      try {
        await presentDescription({ sceneId, roomId, kind });
      } catch (err) {
        console.warn("pf2e-dungeon-crawl | room description failed", err);
      }
    }
    return { ok: true };
  } finally {
    inFlight.delete(key);
  }
}

/**
 * #764: swap a puzzle / skill-challenge token to its used art once the
 * challenge has COMPLETED (any final outcome). Never throws: an art failure
 * must not break completion. Other room kinds are ignored (treasure swaps
 * at claim, in runRoomFeatureAction).
 */
export async function applyUsedArtOnCompletion(
  { sceneId, roomId, state },
  { applyUsedArt = async () => {} } = {},
) {
  try {
    const room = state?.rooms?.[roomId];
    if (room?.kind !== "puzzle" && room?.kind !== "skill_challenge") return;
    await applyUsedArt(sceneId, roomId, room.kind, { theme: room.locationTag });
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | used-state art failed", err);
  }
}

/**
 * Pure decision for the `targetToken` hook: null (no-op) or the route to
 * run. Guard order: targeted, user-id, flag, sceneId, state, plan.
 * `flags` is the token's `flags["pf2e-dungeon-crawl"]` (may be undefined).
 */
export function routeTargetTokenEvent({ userId, gameUserId, targeted, flags, sceneId, state }) {
  if (!targeted) return null;
  if (userId !== gameUserId) return null;
  if (!flags?.roomFeatureKind) return null;
  if (!sceneId) return null;
  if (!state) return null;
  const kind = flags.roomFeatureKind;
  const roomId = flags.roomFeatureRoomId;
  if (!planRoomFeatureAction({ state, kind, roomId }).ok) return null;
  return { sceneId, roomId, kind };
}

/**
 * #4390: whether a targeting event is THIS user's own click on a room-feature prop token in a scene: the same first four guards as
 * routeTargetTokenEvent (targeted on, this user, a `roomFeatureKind` flag, a scene id) without the run. Pure; never throws.
 */
export function isOwnPropClick({ userId, gameUserId, targeted, flags, sceneId } = {}) {
  return !!(targeted && userId === gameUserId && flags?.roomFeatureKind && sceneId);
}

/** #4390: a prop click is notified once per token per second (the same guard idea as a double trap click). */
const PROP_NOTICE_WINDOW_MS = 1000;

/**
 * #4390: a click that routed nowhere (no hosted run, a completed run, a player who may not act): say why through `refuse` (#4378's
 * refusalNotice, injected because dungeon-remote.mjs cannot be imported here). `click` is the routeTargetTokenEvent input; `guard` a Map the caller
 * owns. Returns true when `refuse` posted a notice. A refuse that posts nothing (a GM, an allowed click, a refused plan on a live run) or
 * throws leaves the click silent, as before. Never throws.
 */
export function noticeForUnroutedPropClick({ click, tokenId, now, guard, refuse }) {
  try {
    if (!isOwnPropClick(click ?? {})) return false;
    const key = tokenId ?? "";
    const last = guard.get(key);
    if (last !== undefined && now - last < PROP_NOTICE_WINDOW_MS) return false;
    const posted = refuse("roomFeatureInteract", { sceneId: click.sceneId }) === true;
    if (posted) guard.set(key, now);
    return posted;
  } catch {
    return false;
  }
}

/**
 * Whether a prop for (roomId, kind) already exists. `flagsList` is an
 * iterable of each scene token's `flags["pf2e-dungeon-crawl"]` object
 * (possibly undefined). Pure; lets a rebuild skip spawning duplicates.
 */
export function hasRoomFeatureToken(flagsList, roomId, kind) {
  for (const f of flagsList ?? []) {
    if (f?.roomFeatureRoomId === roomId && f?.roomFeatureKind === kind) return true;
  }
  return false;
}

/**
 * #611/#623: whether the tracker shows the sidebar claim/reveal controls.
 * The GM always does; a non-GM operator (the run's host) only when the room
 * has no prop token to interact with, so a prop-less room is never a dead end.
 */
export function showRoomFeatureFallback({ interactive, isGM, tokenPresent }) {
  if (!interactive) return false;
  return !!isGM || !tokenPresent;
}
