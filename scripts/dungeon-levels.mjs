// Pure multi-level run logic (#95). No Foundry access: every function takes
// plain run-state objects. A run state without a `levels` block is a
// single-level run and behaves exactly as before multi-level support.

export const MAX_LEVELS = 10;

/** Clamp a user-supplied level count into 1..MAX_LEVELS (floors fractions). */
export function clampLevelCount(n) {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v < 1) return 1;
  return Math.min(v, MAX_LEVELS);
}

/** Zero-based difficulty offset for a level (level 1 = 0). */
export function levelOffset(state) {
  return state?.levels?.levelIndex ?? 0;
}

/**
 * The party level used to derive difficulty for this run. With a `levels`
 * block: the party level captured when the level was built plus the level
 * index. Without one: the live party level.
 */
export function runPartyLevel(state, livePartyLevel) {
  const levels = state?.levels;
  if (!levels) return livePartyLevel;
  return (levels.partyLevel ?? livePartyLevel) + (levels.levelIndex ?? 0);
}

export function makeLevelsBlock({
  levelIndex,
  levelCount,
  parentSceneId = null,
  originSceneId = null,
  partyLevel,
  roomCount = null,
}) {
  return {
    levelIndex,
    levelCount,
    parentSceneId,
    childSceneId: null,
    originSceneId,
    goalResolved: false,
    partyLevel,
    // N, so a lazily built lower level has the same room count (null on a
    // block built without one).
    roomCount,
  };
}

/** Which stairs a level carries. */
export function stairsFor(state) {
  const l = state?.levels;
  if (!l) return { down: false, up: false };
  return {
    down: l.levelIndex < l.levelCount - 1,
    up: l.levelIndex > 0,
  };
}

/** Whether the party may use the stairs in `direction` right now. */
export function canUseStairs(state, direction) {
  const s = stairsFor(state);
  if (direction === "up") return s.up;
  if (direction === "down") return s.down && state.levels.goalResolved === true;
  return false;
}

/** True when resolving the goal room should complete the whole run. */
export function goalEndsRun(state) {
  const l = state?.levels;
  if (!l) return true;
  return l.levelIndex >= l.levelCount - 1;
}

export function withChild(state, childSceneId) {
  return { ...state, levels: { ...state.levels, childSceneId } };
}

export function withGoalResolved(state) {
  return { ...state, levels: { ...state.levels, goalResolved: true } };
}

/**
 * Every scene id in the chain containing `anySceneId`, top level first.
 * Walks parent links up, then child links down. Tolerates missing scenes or
 * state and cycles.
 */
export function levelChain(stateBySceneId, anySceneId) {
  const seen = new Set([anySceneId]);
  const up = [];
  let cur = anySceneId;
  for (;;) {
    const parent = stateBySceneId(cur)?.levels?.parentSceneId;
    if (!parent || seen.has(parent)) break;
    seen.add(parent);
    up.unshift(parent);
    cur = parent;
  }
  const chain = [...up, anySceneId];
  cur = anySceneId;
  for (;;) {
    const child = stateBySceneId(cur)?.levels?.childSceneId;
    if (!child || seen.has(child)) break;
    seen.add(child);
    chain.push(child);
    cur = child;
  }
  return chain;
}

/** "Level N of L" data for the tracker, or null for single-level runs. */
export function levelLabel(state) {
  const l = state?.levels;
  if (!l || !(l.levelCount > 1)) return null;
  return { n: l.levelIndex + 1, total: l.levelCount };
}

/**
 * `chain` plus any run whose parent/child link points into it, repeated to a
 * fixed point. Catches levels stranded by a level scene deleted by hand (its
 * run entry is pruned, so the link walk stops there but a deeper level still
 * points at the missing scene). `allRuns` is the dungeonRuns map.
 */
export function chainWithOrphans(chain, allRuns) {
  const known = new Set(chain);
  const out = [...chain];
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, st] of Object.entries(allRuns ?? {})) {
      if (known.has(id)) continue;
      const l = st?.levels;
      if (!l) continue;
      if ((l.parentSceneId && known.has(l.parentSceneId)) || (l.childSceneId && known.has(l.childSceneId))) {
        known.add(id);
        out.push(id);
        grew = true;
      }
    }
  }
  return out;
}
