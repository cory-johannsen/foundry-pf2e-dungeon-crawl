/**
 * #4383: an area ability against a troop affects every segment in range, each with its own save ("make any checks or saves separately for each
 * segment", Troop Defenses, NPC Core p. 231; the #2530 spec, "an area against a troop hits each segment inside separately").
 *
 * The area FINDERS (`creaturesInEmanation`, `creaturesInShapeAt`) already return one segment view per caught segment (combat-leaves-2.mjs). The
 * executors that pick their victims from a candidate's `affectedIds` (combatant ids, one per troop) never saw those views: a two-segment troop
 * was ONE target, so one save and one condition on the first segment's actor. This module turns a list of victim combatants back into one entry per
 * caught segment, given the views the area finder returned. Foundry-free and import-free.
 */

/** The combatant a target or a segment view belongs to: a view reads through to the real combatant (`realCombatant`), anything else is itself. */
const combatantOf = (t) => t?.realCombatant ?? t;

/**
 * `targets`: the victim combatants an executor chose (a combatant, or a segment view). `caught`: what the area finder returned for the SAME area
 * (`creaturesInEmanation` / `creaturesInShapeAt`, a mix of plain combatants and segment views with `segmentTokenId`).
 * Returns the list to iterate: each target that has caught segment views is replaced, in place and in the finder's order, by those views (one per
 * caught segment); every other target (a non-troop, a single-segment troop, or a troop the finder caught no segment of: the route's own geometry
 * chose it) stays as it was, so nothing the route affected is dropped. A target appears once per segment, never twice for the same segment token.
 */
export function fanOutSegments(targets, caught) {
  const bySegment = new Map();
  for (const v of Array.from(caught ?? [])) {
    if (v?.segmentTokenId == null) continue;
    const id = combatantOf(v)?.id;
    if (id == null) continue;
    if (!bySegment.has(id)) bySegment.set(id, new Map());
    bySegment.get(id).set(v.segmentTokenId, v);
  }
  const out = [];
  for (const t of Array.from(targets ?? [])) {
    const views = bySegment.get(combatantOf(t)?.id);
    if (!views?.size) { out.push(t); continue; }
    out.push(...views.values());
  }
  return out;
}

/**
 * #4383: the same fan-out from a placement's record instead of an area finder: `segmentIds` is `{ <combatant id>: [segment token ids] }` (a candidate's `affectedSegments`,
 * written by affectedSegmentsOf from the placement's `segmentTokenIds`), `viewsOf(combatant)` is `segmentViews` (troop-segments.mjs). A target with recorded segments becomes the views of
 * exactly those segment tokens; every other target stays. Nothing recorded (a candidate from before this field, a non-troop) is `targets` unchanged.
 */
export function fanOutByTokenIds(targets, segmentIds, viewsOf) {
  const list = Array.from(targets ?? []);
  if (!segmentIds || typeof viewsOf !== "function") return list;
  const out = [];
  for (const t of list) {
    const ids = segmentIds[combatantOf(t)?.id];
    if (!Array.isArray(ids) || !ids.length) { out.push(t); continue; }
    const wanted = new Set(ids);
    const views = viewsOf(combatantOf(t)).filter((v) => v?.segmentTokenId != null && wanted.has(v.segmentTokenId));
    out.push(...(views.length ? views : [t]));
  }
  return out;
}

/**
 * #4383: `{ affectedSegments: { <combatant id>: [segment token ids] } }` for the troops a placement caught, or nothing when no troop was caught (so every non-troop
 * candidate stays byte-for-byte what it was). The executors fan a troop out to one save per caught segment from it.
 */
export function affectedSegmentsOf(affected) {
  const map = {};
  for (const o of affected ?? []) if (Array.isArray(o?.segmentTokenIds) && o.segmentTokenIds.length) map[o.id] = [...o.segmentTokenIds];
  return Object.keys(map).length ? { affectedSegments: map } : {};
}

/**
 * #4393: the segment token ids of a TROOP that lie within `radiusSquares` of `origin` (`dist(origin, token)` in squares, `tokensOf(combatant)` the troop's tokens,
 * troop-segments.mjs `troopTokens`), in token order. `[]` for a creature with one token (nothing to fan out) or no segment in range. For a route that picks its
 * victims by radius from the caster's own token, where the lead segment alone was the test.
 */
export function segmentTokenIdsInRange(combatant, origin, radiusSquares, dist, tokensOf) {
  const tokens = Array.from(tokensOf(combatant) ?? []);
  if (tokens.length <= 1) return [];
  return tokens.filter((t) => dist(origin, t) <= radiusSquares).map((t) => t.id);
}

/**
 * #4393: the harm and heal lists of a dual-nature (Harm/Heal) area from the creatures nearby. `nearby` are the opponents and allies; a creature is in range when its own token OR any troop
 * segment is within `radiusSquares` of `origin` (`dist(origin, token)` in squares, `tokensOf` troop-segments.mjs `troopTokens`). `polarity(c)` is "harm" or "heal", `canHeal(c)` is false for a
 * creature already at maximum HP. A harm entry for a troop names its in-range segment tokens (`segmentTokenIds`); a heal entry never does (a troop's HP is one shared pool: one healing).
 */
export function dualAreaTargets({ nearby, origin, radiusSquares, dist, tokensOf, polarity, canHeal }) {
  const segmentsIn = (c) => segmentTokenIdsInRange(c, origin, radiusSquares, dist, tokensOf);
  const inRange = Array.from(nearby ?? []).filter((c) => dist(origin, c.token) <= radiusSquares || segmentsIn(c).length > 0);
  const harmTargets = inRange.filter((c) => polarity(c) === "harm").map((c) => { const ids = segmentsIn(c); return ids.length ? { id: c.id, name: c.name, segmentTokenIds: ids } : { id: c.id, name: c.name }; });
  const healTargets = inRange.filter((c) => polarity(c) === "heal" && canHeal(c)).map((c) => ({ id: c.id, name: c.name }));
  return { harmTargets, healTargets };
}

/**
 * #4431: the creatures of `combatants` an area reaches when it is tested on EVERY segment token of a troop, not the lead alone. `test(token, combatant)` is the area's own
 * reach test for one token; `tokensOf(combatant)` is troop-segments.mjs `troopTokens`, `viewOf(combatant, token)` its `segmentViewOf`. A troop with more than one token gives one segment
 * view per token the area reaches (each saves by itself: "make any checks or saves separately for each segment"); any other creature is itself when its own token passes. List order is kept.
 */
export function creaturesBySegment(combatants, tokensOf, viewOf, test) {
  const out = [];
  for (const c of Array.from(combatants ?? [])) {
    const tokens = Array.from(tokensOf(c) ?? []);
    if (tokens.length > 1) {
      for (const t of tokens) if (test(t, c)) out.push(viewOf(c, t));
    } else if (test(c.token, c)) out.push(c);
  }
  return out;
}

/** #4431: `{ segmentTokenId }` for an `npcAbilityExpiry` entry written for a troop SEGMENT VIEW, `{}` for anything else (a plain combatant, a one-token troop). The entry carries only the
 * combatant id, so without this the expiry lifts the condition from the lead's actor and a non-lead segment's own copy never ends. */
export const segmentStamp = (target) => (target?.segmentTokenId != null ? { segmentTokenId: target.segmentTokenId } : {});

/** #4431: the actor an `npcAbilityExpiry` entry acts on: the named segment's own actor when `entry.segmentTokenId` names a token of `combatant`, else the combatant's own actor. */
export function entryActorOf(combatant, entry) {
  if (entry?.segmentTokenId != null) {
    const tokens = [combatant?.token, ...Array.from(combatant?.tokens ?? [])];
    const actor = tokens.find((t) => t?.id === entry.segmentTokenId)?.actor;
    if (actor) return actor;
  }
  return combatant?.actor ?? null;
}
