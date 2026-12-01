/**
 * #785: advances Foundry's world clock for the two real mechanical-time
 * gaps this module has: corridor traversal and non-combat room-kind
 * resolution. Combat rounds (Foundry core's own Combat#nextRound) and
 * rests (#613's restForTheNight) already advance game.time on their own
 * and are deliberately not touched here — see
 * docs/superpowers/specs/2026-10-07-game-clock-design.md.
 */

const MODULE_ID = "pf2e-dungeon-crawl";

export const ROOM_KIND_TIME_COST_DEFAULTS = Object.freeze({
  skill_challenge: 1,
  puzzle: 1,
  trap: 0,
  narrative: 0,
  treasure: 0,
});

export function mergeRoomKindTimeCosts(stored) {
  return { ...ROOM_KIND_TIME_COST_DEFAULTS, ...(stored ?? {}) };
}

/** 0 for any kind not in the registry (combat/safe_rest/safe_entry/unknown) — fail safe to "advance nothing". */
export function minutesForRoomResolution(kind, { attempts = 1 } = {}) {
  const costs = mergeRoomKindTimeCosts(game.settings.get(MODULE_ID, "roomKindTimeCosts"));
  const perAttempt = costs[kind];
  if (typeof perAttempt !== "number" || !Number.isFinite(perAttempt)) return 0;
  return perAttempt * attempts;
}

export function isValidRoomKindTimeCostUpdate(kind, minutes) {
  return (
    Object.prototype.hasOwnProperty.call(ROOM_KIND_TIME_COST_DEFAULTS, kind) &&
    typeof minutes === "number" &&
    Number.isFinite(minutes) &&
    minutes >= 0
  );
}

// PF2e's own common baseline land speed, used only when no party member has a readable one.
const DEFAULT_SPEED_FEET = 25;

/** PF2e's Travel-speed convention: Speed * 10ft/minute at a normal explore pace, slowest member sets the pace. */
export function feetToMinutesAtSlowestSpeed(feet, partyMembers = []) {
  if (!feet || feet <= 0) return 0;
  const speeds = (partyMembers ?? [])
    .map((m) => m?.system?.movement?.speeds?.land?.value)
    .filter((s) => typeof s === "number" && Number.isFinite(s) && s > 0);
  const slowest = speeds.length > 0 ? Math.min(...speeds) : DEFAULT_SPEED_FEET;
  return feet / (slowest * 10);
}

function segmentLengthCells(segment) {
  return Math.max(segment.gw, segment.gh);
}

/** Grid distance is 5ft/cell (scripts/dungeon-scene.mjs's own scene.grid config); CORRIDOR_LEN (the
 * corridor's fixed short side) is 1 cell, so a segment's long dimension is its length in cells. */
export function corridorLengthFeetFromSegments(mainSegments = [], transitCells = []) {
  const segments = [
    ...mainSegments,
    ...transitCells.flatMap((c) => c.corridorSegments ?? []),
  ];
  const cells = segments.reduce((sum, seg) => sum + segmentLengthCells(seg), 0);
  return cells * 5;
}

/** GM-only wrapper around game.time.advance — degrades to a silent no-op (never throws) if the current
 * user isn't GM or the API is unavailable, matching this module's established graceful-degradation
 * convention (scripts/foundry-api.mjs) rather than blocking dungeon progression. */
export async function advanceGameTime(seconds) {
  if (!seconds || seconds <= 0) return;
  if (!game.user?.isGM) return;
  if (typeof game.time?.advance !== "function") return;
  await game.time.advance(seconds);
}
