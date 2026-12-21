/**
 * #2340: Technology Control (Synthetic Khismar). "Synthetic Khismar chooses the target of one technological construct or
 * hazard; if this would cause the technological construct or hazard to attack a creature it would not normally attack, it takes
 * a -2 circumstance penalty to its attack rolls and DCs against that creature."
 *
 * The pick is a module flag on the construct's or hazard's actor, never the pack's `Effect: Technology Control` (a blanket -2 on
 * every roll): `flags.pf2e-dungeon-crawl.technologyControl = { chosenActorUuid, chosenTokenId, sourceActorUuid, combatId, round,
 * expiresWorldTime, until }`. A construct's pick lasts until the end of its next turn (`until`; the effect's own "turn-start"
 * expiry is the start of the source's next turn, which a construct's next turn always falls inside); a hazard takes no turns, so
 * its pick is 1 round: 6 seconds of world time inside the round it was chosen in (`expiresWorldTime`, as #1966's hazard buffs).
 *
 * This file is pure rules and reads of the scene; it imports no combat code (`trap-combat.mjs` and `dungeon-combat.mjs` import it).
 * Who a creature's opponents are is injected (`opponentsOf`), defaulting to the token disposition.
 */
import { footprint } from "./placement.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #3289: a leaf, so this file still imports no combat code
import { footprintDistanceFeet } from "./trap-mechanics.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const TECHNOLOGY_CONTROL_FLAG = "technologyControl";
export const CONTROL_RANGE_FEET = 100;
const CONTROL_PENALTY = -2;
/** A hazard's pick is one round: 6 seconds of world time. */
const HAZARD_PICK_SECONDS = 6;

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const docOf = (token) => token?.document ?? token ?? null;
const flagOf = (doc, key) => (typeof doc?.getFlag === "function" ? doc.getFlag(MODULE_ID, key) : doc?.flags?.[MODULE_ID]?.[key]);

/** Whether the actor has the `technological` trait: the live `actor.traits` Set, else the source `system.traits.value` Array. */
export function isTechnological(actor) {
  if (!actor) return false;
  if (actor.traits && typeof actor.traits.has === "function") return actor.traits.has("technological");
  const value = actor.system?.traits?.value;
  return Array.isArray(value) && value.includes("technological");
}

/** The prepared land Speed in feet (live `system.movement.speeds.land.value`, else `attributes.speed`); 0 when unreadable. */
function landSpeedFeet(actor) {
  const v = Number(actor?.system?.movement?.speeds?.land?.value ?? actor?.system?.attributes?.speed?.total ?? actor?.system?.attributes?.speed?.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Disposition-based opponents of `combatant` in `combat` (the default for `opponentsOf`). */
export function dispositionOpponents(combat, combatant) {
  const sideDisposition = (c) => docOf(sideCombatant(combat, c)?.token)?.disposition; // #3289: a controlled creature fights for its controller
  const mine = sideDisposition(combatant);
  return listOf(combat?.combatants).filter((c) => c.id !== combatant?.id && !c.isDefeated && c.token && sideDisposition(c) !== mine);
}

/**
 * The technological constructs (combatants) and hazards (tokens on the scene) within `rangeFeet` of Khismar, nearest first:
 * `[{ kind, tokenId, actorUuid, combatantId | null, name, distanceFeet, actor, token }]`. A hazard that is disabled, already
 * triggered or spent is skipped. Never throws.
 */
export function controlTargets(combat, khismar, { rangeFeet = CONTROL_RANGE_FEET } = {}) {
  try {
    const scene = combat?.scene;
    const from = docOf(khismar?.token);
    if (!scene || !from) return [];
    const gridSize = scene.grid?.size ?? 100;
    const gridDistance = scene.grid?.distance ?? 5;
    const origin = footprint(from, gridSize);
    const seen = new Set([from.id]);
    const out = [];
    const add = (kind, token, actor, combatantId) => {
      const doc = docOf(token);
      const distanceFeet = footprintDistanceFeet(origin, footprint(doc, gridSize), gridDistance);
      if (distanceFeet > rangeFeet) return;
      seen.add(doc.id);
      out.push({ kind, tokenId: doc.id, actorUuid: actor.uuid ?? null, combatantId, name: doc.name ?? actor.name ?? doc.id, distanceFeet, actor, token: doc });
    };
    for (const c of listOf(combat.combatants)) {
      const actor = c.actor;
      if (c.id === khismar.id || c.isDefeated || !c.token || actor?.type === "hazard" || !isTechnological(actor)) continue;
      add("construct", c.token, actor, c.id);
    }
    for (const token of listOf(scene.tokens)) {
      const actor = token?.actor;
      if (!token || seen.has(docOf(token).id) || actor?.type !== "hazard" || !isTechnological(actor)) continue;
      if (flagOf(actor, "trapDisabled") || flagOf(actor, "trapTriggered") || flagOf(token, "trapSpent")) continue;
      add("hazard", token, actor, null);
    }
    return out.sort((a, b) => a.distanceFeet - b.distanceFeet || String(a.tokenId).localeCompare(String(b.tokenId)));
  } catch {
    return [];
  }
}

/**
 * Whether the -2 applies: it does when the chosen creature is one the construct would not normally attack (not among its own
 * opponents -- the proxy for "would not normally attack"); a pick it would have made anyway takes no penalty.
 */
export function controlPenaltyApplies({ chosenId, opponentIds = [] } = {}) {
  return !new Set(opponentIds).has(chosenId);
}

/**
 * Every (target, chosen creature) pair Khismar can set up. A construct hostile to Khismar is paired with its nearest opponent
 * of Khismar within the construct's reach (land Speed + 5 ft, edge to edge) that the construct would not normally attack (an
 * ally of the construct, so the -2 applies); a hazard with the nearest opponent of Khismar within `rangeFeet` of it (the hazard's
 * own range is not checked). A creature on Khismar's own side is never chosen. `opponentsOf(combat, combatant)` gives a
 * combatant's opponents (the disposition-based default when omitted). Never throws.
 */
export function controlPairs(combat, khismar, { rangeFeet = CONTROL_RANGE_FEET, opponentsOf = dispositionOpponents } = {}) {
  try {
    const targets = controlTargets(combat, khismar, { rangeFeet });
    if (!targets.length) return [];
    const scene = combat.scene;
    const gridSize = scene.grid?.size ?? 100;
    const gridDistance = scene.grid?.distance ?? 5;
    const khismarOpponents = listOf(opponentsOf(combat, khismar));
    const khismarOpponentIds = new Set(khismarOpponents.map((c) => c.id));
    const out = [];
    for (const target of targets) {
      let reach = rangeFeet;
      let constructOpponentIds = [];
      if (target.kind === "construct") {
        const construct = listOf(combat.combatants).find((c) => c.id === target.combatantId);
        if (!construct || !khismarOpponentIds.has(construct.id)) continue;
        reach = landSpeedFeet(target.actor) + gridDistance;
        constructOpponentIds = listOf(opponentsOf(combat, construct)).map((c) => c.id);
      }
      const from = footprint(target.token, gridSize);
      let best = null;
      for (const o of khismarOpponents) {
        if (o.id === target.combatantId || !o.token) continue;
        if (target.kind === "construct" && !controlPenaltyApplies({ chosenId: o.id, opponentIds: constructOpponentIds })) continue;
        const distanceFeet = footprintDistanceFeet(from, footprint(docOf(o.token), gridSize), gridDistance);
        if (distanceFeet > reach) continue;
        if (!best || distanceFeet < best.distanceFeet || (distanceFeet === best.distanceFeet && String(o.id) < String(best.combatantId))) {
          best = { distanceFeet, combatantId: o.id, tokenId: docOf(o.token).id, actorUuid: o.actor?.uuid ?? null, name: docOf(o.token).name ?? o.name ?? o.id };
        }
      }
      if (!best) continue;
      const { distanceFeet, ...chosen } = best;
      out.push({ target, chosen, distanceFeet, penalty: true });
    }
    return out;
  } catch {
    return [];
  }
}

/** The pair to use: a construct before a hazard (a construct acts on its turn), then the nearer pair, then by token id; null when there is none. */
export function pickControlPair(pairs) {
  const list = Array.isArray(pairs) ? pairs : [];
  if (!list.length) return null;
  const rank = (p) => (p.target?.kind === "construct" ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.distanceFeet - b.distanceFeet || String(a.target?.tokenId).localeCompare(String(b.target?.tokenId)))[0];
}

/**
 * The marker written on the construct's or hazard's actor. A construct's lasts until `until` ({ round, turn }, the end of its
 * next turn); a hazard's is 6 seconds of world time from `worldTime`, inside `round`.
 */
export function controlMarker({ sourceActorUuid = null, chosen, combatId = null, round = null, worldTime = null, until = null, kind = "construct" }) {
  const hazard = kind === "hazard";
  return {
    chosenActorUuid: chosen?.actorUuid ?? null, chosenTokenId: chosen?.tokenId ?? null, sourceActorUuid, combatId, round,
    expiresWorldTime: hazard && Number.isFinite(worldTime) ? worldTime + HAZARD_PICK_SECONDS : null,
    until: hazard ? null : until,
  };
}

/**
 * Whether a marker still holds at `{ combatId, round, turn, worldTime }`: it belongs to this combat; a construct's holds before
 * its `until` (round, turn); a hazard's holds in the round it was chosen and before `expiresWorldTime`. A marker with neither
 * clock, or a hazard's with no readable world time, does not hold.
 */
export function markerLive(marker, { combatId = null, round = null, turn = 0, worldTime = null } = {}) {
  if (!marker || typeof marker !== "object") return false;
  if (marker.combatId && combatId && marker.combatId !== combatId) return false;
  if (Number.isFinite(marker.expiresWorldTime)) return Number.isFinite(worldTime) && worldTime < marker.expiresWorldTime && round === marker.round;
  const u = marker.until;
  if (u && Number.isFinite(u.round) && Number.isFinite(round)) return round < u.round || (round === u.round && (turn ?? 0) < u.turn);
  return false;
}

/** The -2 circumstance Modifier (an instance of PF2e's `Modifier`), or null when the system class is not available. */
export function controlModifier(Modifier = globalThis.game?.pf2e?.Modifier) {
  if (typeof Modifier !== "function") return null;
  return new Modifier({ label: "Technology Control", slug: "technology-control", modifier: CONTROL_PENALTY, type: "circumstance" });
}
