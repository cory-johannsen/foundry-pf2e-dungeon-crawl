// #4193: which rooms may have their trap placed once a room has been built. A `lockedDoor` trap needs the locked gate on the room's exit border, and a gate is created
// with the CHILD's build, so a room's trap waits until every one of its (non-hidden) children is built. Pure, imports nothing; `dungeon-scene.mjs` calls it.

/** The non-hidden children of `roomId` (`state.edges[roomId]`); hidden edges (`state.hiddenEdges`) are not waited for: their rooms are built on demand. */
export const childIdsOf = (state, roomId) => Array.from(state?.edges?.[roomId] ?? []);

/** The rooms whose `edges` list `roomId`, in graph order, without duplicates. */
export function parentIdsOf(state, roomId) {
  const out = [];
  for (const [id, children] of Object.entries(state?.edges ?? {})) {
    if (Array.from(children ?? []).includes(roomId)) out.push(id); // each id is a key once: no duplicates
  }
  return out;
}

/**
 * The rooms to try placing a trap in right after `builtRoomId` was built: the room itself (a leaf, or a rebuilt room whose children exist) followed by each parent of it,
 * each only when it is built and every one of its non-hidden children is built (`isBuilt(id)`). The room itself is listed only when it is built; an unknown id gives []. A room is never its own parent, so there are no duplicates.
 */
export function readyRoomIds(state, builtRoomId, isBuilt) {
  if (!builtRoomId || typeof isBuilt !== "function") return [];
  const ready = (id) => isBuilt(id) && childIdsOf(state, id).every((c) => isBuilt(c));
  const out = [];
  for (const id of [builtRoomId, ...parentIdsOf(state, builtRoomId)]) {
    if (ready(id)) out.push(id);
  }
  return out;
}
