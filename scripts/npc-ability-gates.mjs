/**
 * #2970: a READ-ONLY printout of why each NPC ability of a combatant is, or is not, in the AI's vocabulary
 * (`npcAbilityVocabulary` for save abilities, `npcMoveVocabulary` for movement abilities such as Powerful Dive). It exists so
 * a verifier can run it on a live scratch turn (`game.modules.get("pf2e-dungeon-crawl").api.explainNpcAbilityGates`) and read
 * the gate that rejects an ability, instead of guessing from the table and the geometry.
 *
 * `offered` is never re-derived: it is whether the ability is in what the REAL builders return for the same board
 * (computeNpcAbilityVocabulary, computeNpcMoveEntries + buildNpcMoveVocabulary). The only difference from the live path is
 * the area placements, which the real code gets by creating (and deleting) a hidden MeasuredTemplate; here they are plain
 * geometry (a circle around each token centre, the way the template's shape contains a point), so this function creates
 * nothing. The reasons are computed beside that result from the same exported predicates; a not-offered ability whose
 * reasons come out empty says `unexplained:` so a printout that drifted from the code cannot pass for an answer.
 *
 * Not evaluated here (said in `notes`): a cone's template shape (those rows are `offered: null` when the real path holds
 * nothing), the bonded-guardian widening of a placement (#2360), and the pistol move entries (#2317).
 */
import { nearestSquares, anySegmentSees } from "./troop-reach.mjs"; // #4441
import { tokenSquareCentres } from "./area-inclusion.mjs"; // #4256
import { moveSaveSetOpts, computeNpcAbilityVocabulary, computeNpcMoveEntries, combatantTargets, npcMoveDescriptorFor, planNpcMove, computeNpcProseEntries, proseDeps } from "./combat-leaves-4.mjs";
import { computeReadyNpcAbilities } from "./combat-leaves-3.mjs";
import { buildNpcMoveVocabulary, NPC_ABILITY_VOCABULARY_CAP, withinRangeAndSight, npcAbilityRangeSquares } from "./agent-candidates.mjs";
import { parseSaveAbility, npcAbilityExcludesTarget } from "./npc-ability-parse.mjs";
import { footprintGapSquares, actorActionItems, actionItemSlug, tokenCenter, isAirborne, abilityRequiresHold, MELEE_REACH_SQUARES, strikeUsable, combatantAllies } from "./combat-primitives.mjs";
import { combatantsSee, chebyshevSquares, combatantOpponents, getNpcAbilityImmunityUntil, hasLineOfSight, moverSpeedsOf, actionReachSquares } from "./combat-leaves.mjs";
import { getAgentTurnState, isAbilityRecharged, isNpcAbilityTurnImmune } from "./combat-leaves-2.mjs";
import { filterDuelOpponents } from "./fated-duel-guards.mjs";
import { isImmuneToAbility } from "./sustained-effects.mjs";
import { npcMoveBudget, scorePathHits } from "./npc-move-parse.mjs";
import { bonusStridePostures } from "./reposition-bonus-strides.mjs";
import { requiredEndStrike } from "./npc-optional-end-strike.mjs"; // #2809
import { getSaveOverridesTable } from "./npc-save-overrides-table.mjs";
import { getDiveTable, loadDiveTable } from "./npc-powerful-dive.mjs";
import { blindheimEntryFor, getBlindheimTable, loadBlindheimTable } from "./blindheim-light.mjs";
import { ongoingOffered, getOngoingTable, loadOngoingTable } from "./npc-ongoing-effects.mjs";
import { soundMimicryEntryFor, getSoundMimicryTable, loadSoundMimicryTable } from "./sound-mimicry.mjs"; // #2765
import { endedByEntryFor, getEndedByTable, loadEndedByTable } from "./npc-ended-by.mjs";
import { isLightOfAvariceAction } from "./light-of-avarice.mjs";
import { descriptionHash, matchProseEntry, loadProseAbilityTable } from "./npc-prose-table.mjs";
import { fireSourcesOnScene } from "./fire-sources.mjs";
import { fireSideOf } from "./npc-counteract-targets.mjs";
import { fireGateRecord, fireFailure } from "./npc-flames-gates.mjs";
import { loadFireTable } from "./npc-fire-abilities.mjs";
import { loadMoveSaveTable, setFor as moveSaveSetFor } from "./npc-move-save.mjs"; // #3676
import { troopTokens, isTroop } from "./troop-segments.mjs"; // #4459
import { trampleBudget, sizeAtMost } from "./npc-trample.mjs"; // #4459
import { loadTimedTable } from "./npc-timed-self-state.mjs";
import { ownOfferFamilyOf, ownOfferReason, loadOwnOfferTables } from "./npc-own-offer-families.mjs"; // #4520

const MODULE_ID = "pf2e-dungeon-crawl";
const AREA_SHAPES_WITH_PLACEMENT = ["emanation", "cone", "burst"];
const POSTURES = ["approach", "retreat"];
const TELEPORT_POSTURES = ["next-to", "away-from"];

const nameOf = (c) => c?.name ?? c?.id ?? "?";
const list = (ids) => ids.join(", ");

/** The placements of the real vocabulary, replaced by plain geometry; records what each ability's placement saw. */
function readOnlyPlacers(seen) {
  const record = (ability) => (seen.get(ability?.itemId) ?? seen.set(ability?.itemId, { placements: [] }).get(ability?.itemId));
  const area = async (combat, centers, rawOpponents, rawAllies, radiusFeet, ability) => {
    const rec = record(ability);
    const scene = combat.scene;
    if (!scene || globalThis.game?.scenes?.viewed?.id !== scene.id) {
      rec.sceneNotViewed = { scene: scene?.id ?? null, viewed: globalThis.game?.scenes?.viewed?.id ?? null };
      return [];
    }
    if (!centers.length) {
      rec.noCenters = true;
      return [];
    }
    const gridSize = scene.grid?.size ?? 100;
    const radiusPx = (radiusFeet / (scene.grid?.distance ?? 5)) * gridSize;
    const placements = centers.map((center) => {
      const origin = tokenCenter(center.originToken, gridSize);
      const inside = (pool) =>
        pool
          .filter((o) => tokenSquareCentres(o.token, gridSize).some((c) => Math.hypot(c.x - origin.x, c.y - origin.y) <= radiusPx)) // #4256: any square of the space, as computeAreaPlacements
          .map((o) => ({ id: o.id, name: o.name }));
      return { centerType: center.centerType, centerId: center.centerId, affected: inside(rawOpponents), affectedAllies: inside(rawAllies) };
    });
    rec.placements = placements;
    return placements;
  };
  const cone = async (_combat, _token, _opponents, _distance, _allies, ability) => {
    record(ability).coneNotEvaluated = true;
    return [];
  };
  return { area, cone };
}

/** Why `target` is in an ability's `immuneIds`, by the same predicates computeReadyNpcAbilities reads. */
function immunityWhy(combat, item, descriptor, combatant, target, worldTime) {
  if (worldTime < getNpcAbilityImmunityUntil(combat, item.id, target.id)) return "temporary immunity window";
  if (isNpcAbilityTurnImmune(combat, item.id, target.id)) return "turn immunity";
  if (npcAbilityExcludesTarget(descriptor, target.actor, { sourceLevel: combatant.actor?.level })) return "outside the ability's stated targets";
  try {
    if (isImmuneToAbility(target.actor, item, descriptor.targeting)) return "immune to the ability's traits";
  } catch {
    /* falls through */
  }
  return "once-per-turn or once-per-round limit";
}

function tableMissReasons(item) {
  const hash = descriptionHash(String(item.system?.description?.value ?? ""));
  const reasons = [];
  const saveRows = (getSaveOverridesTable() ?? []).filter((e) => e.name === item.name);
  if (saveRows.length) reasons.push(`table-miss: the save-overrides table has row(s) named "${item.name}" (descriptionHash ${list(saveRows.map((e) => e.descriptionHash))}) but this item's text hashes to ${hash}`);
  const diveRows = (getDiveTable() ?? []).filter((e) => e.name === item.name);
  if (diveRows.length) reasons.push(`table-miss: the dive table has a row named "${item.name}" (descriptionHash ${list(diveRows.map((e) => e.descriptionHash))}) but this item's text hashes to ${hash}`);
  return { reasons, saveRows: saveRows.length > 0, diveRows: diveRows.length > 0 };
}

function ownOfferSkip(item) {
  if (blindheimEntryFor(item, getBlindheimTable())) return "the Blindheim's Spotlight is the reviewed light switch (#2271)";
  if (ongoingOffered(item, getOngoingTable())) return "a reviewed ongoing-effect text has its own offer (#2381)";
  if (soundMimicryEntryFor(item, getSoundMimicryTable())) return "Luring Cry is the reviewed offer (#2765)";
  if (endedByEntryFor(item, getEndedByTable())) return "a reviewed ended-by text has its own offer (#2382)";
  if (isLightOfAvariceAction(item)) return "Light of Avarice is the reviewed prose entry (#2353)";
  return null;
}

function saveRow({ item, descriptor, ctx, ready, vocabulary, seen, skip }) {
  const { combat, combatant, actions, opponents, rawOpponents, rawAllies, worldTime } = ctx;
  const row = { ability: item.name, itemId: item.id, vocabulary: "npcAbility", offered: vocabulary.some((e) => e.itemId === item.id), reasons: [] };
  if (row.offered) return row;
  const reasons = row.reasons;
  if (skip) reasons.push(`skip-if: ${skip}`);
  if (descriptor.family === "areaMove") reasons.push("skip-if: an area-move ability (Hurricane Blast, Solidify Mist) is offered through the area-move entries, never as a plain area save");
  if (!abilityRequiresHold(combatant.actor, descriptor.requires)) reasons.push(`requires: ${JSON.stringify(descriptor.requires)} does not hold`);
  const uses = descriptor.frequency?.value;
  if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) reasons.push(`frequency: frequency.value is ${uses === undefined ? "absent (a compendium-shaped item; a live item derives it)" : uses} of max ${descriptor.frequency.max ?? "?"}, so no uses are left`);
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) reasons.push(`recharge: ${actionItemSlug(item)} is still recharging`);
  if (descriptor.cost > actions) reasons.push(`cost: costs ${descriptor.cost}, ${actions} action(s) left`);
  const readyAbility = [...ready.readyAreaAbilities, ...ready.readySingleTargetAbilities].find((a) => a.itemId === item.id);
  const shape = descriptor.shape ?? {};
  const targets = [...rawOpponents, ...rawAllies];
  if (readyAbility) {
    for (const t of rawOpponents.filter((o) => readyAbility.immuneIds.includes(o.id))) reasons.push(`immune: ${nameOf(t)} (${immunityWhy(combat, item, descriptor, combatant, t, worldTime)})`);
  }
  if (shape.areaType) {
    if (readyAbility?.groundOnly && rawOpponents.length && rawOpponents.every((o) => isAirborne(o.token))) {
      reasons.push(`elevation: the ability is ground-only (standing atop); ${rawOpponents.length} of ${rawOpponents.length} opponents are airborne (token elevation > 0): ${list(rawOpponents.map((o) => `${nameOf(o)} ${o.token?.elevation ?? 0} ft`))}`);
    }
    if (!AREA_SHAPES_WITH_PLACEMENT.includes(shape.areaType)) reasons.push(`shape: a ${shape.areaType} has no placement helper (only emanation, cone and burst with a stated range are offered)`);
    else if (shape.areaType === "burst" && !shape.rangeFeet) reasons.push("range: the burst states no range, so it has no centre to place (#2450)");
    else if (shape.areaType === "burst") {
      const squares = npcAbilityRangeSquares(shape.rangeFeet);
      const near = opponents.filter((o) => o.distanceSquares <= squares);
      if (!near.length) reasons.push(`range: no opponent within ${squares} squares (${shape.rangeFeet} ft) to centre the burst on; nearest ${opponents.length ? `${nameOf(opponents.slice().sort((a, b) => a.distanceSquares - b.distanceSquares)[0])} at ${Math.min(...opponents.map((o) => o.distanceSquares))} squares` : "none (no targetable opponents)"}`);
      else if (!near.some((o) => o.hasLineOfSight !== false)) reasons.push(`sight: ${list(near.map(nameOf))} within ${squares} squares but without line of sight`);
    }
    const rec = seen.get(item.id);
    if (rec?.sceneNotViewed) reasons.push(`scene: the combat's scene (${rec.sceneNotViewed.scene}) is not the viewed scene (${rec.sceneNotViewed.viewed}), so computeAreaPlacements returns no placements`);
    if (rec?.coneNotEvaluated) reasons.push("cone: a cone's placements need a template shape; this printout does not evaluate them (offered stays null if the real path holds none)");
    if (rec?.placements?.length && readyAbility) {
      const immune = new Set(readyAbility.immuneIds ?? []);
      const counts = rec.placements.map((p) => ({ p, hit: p.affected.filter((o) => !immune.has(o.id)).length, allies: readyAbility.affectsAllies ? p.affectedAllies.filter((o) => !immune.has(o.id)).length : 0 }));
      if (!counts.some((c) => c.hit > 0)) reasons.push(`count: no placement catches an opponent that is not immune (${counts.length} placement(s) considered)`);
      else if (!counts.some((c) => c.hit > 0 && c.allies === 0)) reasons.push("allies: every placement that catches an opponent also catches an ally, and the ability affects allies");
    } else if (!rec?.placements?.length && !rec?.sceneNotViewed && !rec?.noCenters && !rec?.coneNotEvaluated && readyAbility && descriptor.cost <= actions && !reasons.some((r) => r.startsWith("elevation:") || r.startsWith("shape:") || r.startsWith("range:") || r.startsWith("sight:"))) {
      if (shape.areaType === "emanation") reasons.push("count: no placement was computed for this emanation");
    }
  } else if (readyAbility && descriptor.cost <= actions) {
    const squares = npcAbilityRangeSquares(readyAbility.rangeFeet);
    const usable = opponents.filter((o) => !readyAbility.immuneIds.includes(o.id));
    if (!opponents.length) reasons.push("range: there is no targetable opponent");
    else if (!usable.some((o) => o.distanceSquares <= squares)) {
      const nearest = opponents.slice().sort((a, b) => a.distanceSquares - b.distanceSquares)[0];
      reasons.push(`range: nearest opponent ${nameOf(nearest)} is ${nearest.distanceSquares} squares away; the range is ${readyAbility.rangeFeet} ft (${squares} squares)`);
    } else if (!usable.some((o) => withinRangeAndSight(o, squares))) reasons.push(`sight: opponents within ${squares} squares have no line of sight`);
  }
  if (!reasons.length && vocabulary.length >= NPC_ABILITY_VOCABULARY_CAP) reasons.push(`cap: dropped by NPC_ABILITY_VOCABULARY_CAP (${NPC_ABILITY_VOCABULARY_CAP})`);
  if (!reasons.length) reasons.push("unexplained: the real vocabulary does not hold this ability and no gate in this printout failed (the printout is out of date)");
  if (seen.get(item.id)?.coneNotEvaluated && row.offered === false && shape.areaType === "cone") row.offered = null;
  return row;
}

const PATH_HIT_PAIR_CAP = 6;

/**
 * #3676: the smallest footprint-aware gap, in squares, between any square of `path` (cells `{ gx, gy }`, the mover's footprint size from `mover`
 * `{ width, height }`) and an enemy token, minus the move's `reachSquares`, floored at 0: how far the nearest enemy is beyond what the move's set
 * would catch. `{ name, squares }`, or null when no enemy has a token. Read only.
 */
export function nearestEnemyGap(path, enemies, gridSize, reachSquares, mover) {
  let best = null;
  for (const enemy of enemies ?? []) {
    if (!enemy?.token) continue;
    for (const token of troopTokens(enemy)) { // #4459: every segment of a troop, not the lead token alone
      for (const cell of path ?? []) {
        const { dx, dy } = footprintGapSquares({ x: cell.gx * gridSize, y: cell.gy * gridSize, width: mover?.width ?? 1, height: mover?.height ?? 1 }, token, gridSize);
        const squares = Math.max(0, Math.max(dx, dy) - (reachSquares ?? 0));
        if (!best || squares < best.squares) best = { name: nameOf(enemy), squares };
      }
    }
  }
  return best;
}

/** How far from its path squares a move-save set catches a creature, in feet (the reviewed row's `set`): the path itself 0, adjacent one square, near its own distance. `null` for a set that is not distance-based (seen). */
function moveSaveReachFeet(entry, gridDistanceFt) {
  if (entry.set === "path") return 0;
  if (entry.set === "adjacent") return gridDistanceFt;
  if (entry.set === "near") return entry.setParams?.feet ?? 0;
  return null;
}

/**
 * #3676: why a `moveSave` ability (Wailing Dive and kin) is not offered even though it costs what is left: `computeNpcMoveEntries` drops every (posture,
 * target) pair whose planned path catches no enemy, so the ability goes missing with nothing to say. This re-runs the offer's own reads per pair
 * (`planNpcMove`, `moveSaveSetFor` over the planned path with `moveSaveSetOpts`, `scorePathHits`) and returns the lines: `plan:` for an unroutable pair
 * (the planner's own reason), `path-hit:` for a route that catches no enemy (with the nearest enemy and its distance beyond the move's reach), at most
 * 6 pair lines then `(+N more)`, and a summary when no pair catches an enemy. Reads only; `ctx` is the printout's own (rawOpponents, gridDistanceFt).
 */
export function pathHitReasons({ combat, combatant, descriptor, plan, ctx }) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = ctx.gridDistanceFt;
  const enemies = combatantOpponents(combat, combatant);
  const enemyIds = new Set(enemies.map((c) => c.id));
  const reachFeet = moveSaveReachFeet(plan.moveSave.entry, gridDistanceFt);
  const lines = [];
  let caught = false;
  for (const target of ctx.rawOpponents) {
    for (const posture of POSTURES) {
      const planned = planNpcMove(combat, combatant, descriptor, posture, target);
      if (!planned.ok) {
        lines.push(`plan: ${posture} vs ${nameOf(target)}: ${planned.reason}`);
        continue;
      }
      const path = [planned.walk.start, ...planned.walk.waypoint.steps];
      const hits = scorePathHits(moveSaveSetFor(plan.moveSave.entry, combat, combatant, path, moveSaveSetOpts(gridSize, gridDistanceFt)), (c) => enemyIds.has(c.id));
      if (hits.enemies) {
        caught = true;
        continue;
      }
      const gap = nearestEnemyGap(path, enemies, gridSize, reachFeet == null ? 0 : reachFeet / gridDistanceFt, combatant.token);
      const catches = reachFeet == null ? "catches no enemy that can see its squares" : `catches no enemy within ${reachFeet} ft of its squares`;
      lines.push(`path-hit: ${posture} vs ${nameOf(target)}: the planned path (${path.length} squares) ${catches}; nearest enemy: ${gap ? `${gap.name}, ${gap.squares} squares beyond the path's reach` : "no enemy on the scene"}`);
    }
  }
  const out = lines.slice(0, PATH_HIT_PAIR_CAP);
  if (lines.length > PATH_HIT_PAIR_CAP) out.push(`(+${lines.length - PATH_HIT_PAIR_CAP} more)`);
  if (!caught) out.push("path-hit: no posture and target pair has a route that catches an enemy");
  return out;
}

/**
 * #4459: the gate lines of a Trample row. `npcMoveBudget` reads `plan.modes` and only a "move" plan, so a trample plan (`mode`, `maxSize`) printed "no usable Speed for " with a blank
 * mode. This reads the trample budget on its own `mode`, and names each foe over the size limit ("Large or smaller": a Gargantuan troop is never run over, #4460). Reads only.
 */
export function trampleGateReasons({ plan, combatant, rawOpponents, gridDistanceFt }) {
  const out = [];
  const mode = plan.mode ?? "land";
  if (!trampleBudget(plan, moverSpeedsOf(combatant.actor), gridDistanceFt)) out.push(`speed: the creature has no usable ${mode} Speed for Trample`);
  for (const o of rawOpponents ?? []) {
    const size = o.actor?.system?.traits?.size?.value;
    if (sizeAtMost(size, plan.maxSize)) continue;
    out.push(`trample: ${nameOf(o)} is larger than Trample's limit (${plan.maxSize} or smaller; it is ${size}${isTroop(o.actor) ? ", a troop" : ""}), so it is never run over and blocks the Stride`);
  }
  return out;
}

function moveRow({ item, descriptor, ctx, moveVocabulary, moveEntries }) {
  const { combat, combatant, actions, rawOpponents, opponents, gridDistanceFt } = ctx;
  const row = { ability: item.name, itemId: item.id, vocabulary: "npcMove", offered: moveVocabulary.some((e) => e.itemId === item.id), reasons: [] };
  if (row.offered) return row;
  const reasons = row.reasons;
  const plan = descriptor.plan;
  if (descriptor.cost > actions) reasons.push(`cost: costs ${descriptor.cost}, ${actions} action(s) left`);
  if (plan.moveSave?.entry.aiOffered === false) reasons.push("skip-if: the reviewed move-save row is not offered to the AI (aiOffered: false)");
  const uses = descriptor.frequency?.value;
  if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) reasons.push(`frequency: frequency.value is ${uses === undefined ? "absent" : uses}, so no uses are left`);
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) reasons.push(`recharge: ${actionItemSlug(item)} is still recharging`);
  if (plan.kind === "trample") reasons.push(...trampleGateReasons({ plan, combatant, rawOpponents, gridDistanceFt })); // #4459: a trample plan has `mode`, not `modes`, and a size limit
  else if (!npcMoveBudget(plan, moverSpeedsOf(combatant.actor), gridDistanceFt)) reasons.push(`speed: the creature has no usable Speed for ${list(plan.modes ?? [])}`);
  if (plan.dive) {
    for (const o of rawOpponents) {
      const from = Number(combatant.token?.elevation ?? 0);
      const to = Number(o.token?.elevation ?? 0);
      if (from - to < plan.dive.descendFeet) reasons.push(`elevation: ${nameOf(o)}: carrier ${from} ft, target ${to} ft; the dive must descend at least ${plan.dive.descendFeet} ft (carrier minus landing elevation)`);
    }
  }
  if (!moveEntries.some((e) => e.itemId === item.id) && descriptor.cost <= actions) {
    const required = requiredEndStrike(plan); // #2809: an optional end Strike does not gate the plan
    const postures = plan.kind === "teleport" ? TELEPORT_POSTURES : required ? bonusStridePostures(plan) : POSTURES;
    if (plan.moveSave) reasons.push(...pathHitReasons({ combat, combatant, descriptor, plan, ctx })); // #3676: the offer drops a moveSave pair whose path catches no enemy
    if (plan.kind !== "trample" && (required || plan.kind === "teleport")) {
      for (const o of rawOpponents) for (const posture of postures) {
        const planned = planNpcMove(combat, combatant, descriptor, posture, o);
        if (!planned.ok) reasons.push(`${planned.reason === "dive-path" || planned.reason === "dive-target" ? planned.reason : "plan"}: ${posture} vs ${nameOf(o)}: ${planned.reason}${plan.dive && planned.reason === "dive-path" ? ` (needs a walk and net distance of at least ${plan.dive.forwardFeet} ft and a descent of at least ${plan.dive.descendFeet} ft; ${nameOf(o)} is ${opponents.find((x) => x.id === o.id)?.distanceSquares} squares away)` : ""}`);
      }
    }
  }
  if (!reasons.length) reasons.push("unexplained: the real move vocabulary does not hold this ability and no gate in this printout failed (the printout is out of date)");
  return row;
}

/**
 * #2346: the row of a Manipulate Flames style item (a prose row whose step is `counteractFire`), or null for any other item.
 * `offered` is whether the real prose vocabulary holds an entry for the item; `prose` says whether the table row matched the
 * item's text (its hash against the row's); `fires` is every fire source on the combat's scene with its gates. An offered
 * entry is still not a candidate until the candidate stage picks it (`candidateStage`), which the AI turn card does not show.
 */
async function flamesRow({ item, combat, combatant, actions, gridSize, gridDistanceFt, table }) {
  const named = table.filter((e) => e.name === item.name && e.steps.some((s) => s.op === "counteractFire"));
  if (!named.length) return null;
  const hash = descriptionHash(String(item.system?.description?.value ?? ""));
  const { entry } = matchProseEntry(table, item);
  const step = (entry ?? named[0]).steps.find((s) => s.op === "counteractFire");
  const row = {
    ability: item.name, itemId: item.id, vocabulary: "npcSelf", offered: false, reasons: [],
    prose: { key: (entry ?? named[0]).key, matched: !!entry, itemHash: hash, tableHash: named.map((e) => e.fixture.descriptionHash) },
    fires: [], candidateStage: null,
  };
  const entries = (await computeNpcProseEntries(combat, combatant, actions)).filter((e) => e.itemId === item.id);
  row.offered = entries.length > 0;
  const deps = await proseDeps();
  const scene = combat.scene;
  const token = combatant.token?.document ?? combatant.token;
  const inRadiusIds = new Set((deps.fireSourcesNear(combatant, step.radiusFeet) ?? []).map((s) => s.id));
  const side = fireSideOf(combatant, deps.alliesOf(combat, combatant));
  const sources = fireSourcesOnScene(scene);
  row.fires = sources.map((source) => fireGateRecord({ source, center: token, radiusFeet: step.radiusFeet, inRadiusIds, controller: deps.fireControllerOf(combat, source), side, gridSize, gridDistanceFt }));
  const state = getAgentTurnState(combat, combatant.id);
  const picked = (state.maneuverPicks ?? []).some((p) => entries.some((e) => e.slug === p?.slug));
  row.candidateStage = state.maneuverPicks == null ? "not run this turn: an offered entry becomes a candidate only when the candidate stage picks it" : picked ? "picked" : "run, not picked: the model did not pick it, so it is not a candidate";
  if (row.offered) return row;
  const reasons = row.reasons;
  if (!entry) reasons.push(`table-miss: the prose row ${named[0].key} (descriptionHash ${list(named.map((e) => e.fixture.descriptionHash))}) does not match this item's text, which hashes to ${hash}`);
  if (entry && entry.cost > actions) reasons.push(`cost: costs ${entry.cost}, ${actions} action(s) left`);
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) reasons.push(`recharge: ${actionItemSlug(item)} is still recharging`);
  if (!sources.length) reasons.push(`fire: no fire source on the combat's scene (${scene?.id ?? "none"})`);
  for (const f of row.fires) {
    const failure = fireFailure(f);
    if (failure) reasons.push(failure);
  }
  if (!reasons.length) reasons.push("unexplained: the real prose vocabulary does not hold this ability and no gate in this printout failed (the printout is out of date)");
  return row;
}

/**
 * The printout for one combatant: an array of `{ ability, itemId, vocabulary, offered, reasons }`, one row per vocabulary an
 * action item can be offered through. `offered` is true / false (or null for a cone the real path holds nothing for);
 * `reasons` is empty when offered, else `"gate: detail"` strings, the first failing gate first and every other failing
 * gate after it. Reads only; see the file header.
 */
export async function explainCombatantAbilityGates(combat, combatant, { actionsRemaining } = {}) {
  const actor = combatant.actor;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const turnState = getAgentTurnState(combat, combatant.id);
  const actions = actionsRemaining ?? turnState.actionsRemaining;
  const rawOpponents = filterDuelOpponents(combat, combatant, combatantTargets(combat, combatant));
  const rawAllies = combatantAllies(combat, combatant);
  const opponents = rawOpponents.map((c) => ({ id: c.id, name: c.name, distanceSquares: nearestSquares(combatant, c, gridSize, chebyshevSquares), hasLineOfSight: anySegmentSees(combatant, c, (a, b) => hasLineOfSight(combat, a, b)) })); // #4441: the nearest segment on each end
  const hasRangedOrReach = (actor?.system?.actions ?? []).filter((a) => strikeUsable(a)).some((a) => actionReachSquares(a, gridDistanceFt) > MELEE_REACH_SQUARES);
  const worldTime = globalThis.game?.time?.worldTime ?? 0;

  const seen = new Map();
  const vocabulary = await computeNpcAbilityVocabulary(combat, combatant, rawOpponents, rawAllies, opponents, actions, gridSize, readOnlyPlacers(seen));
  const ready = computeReadyNpcAbilities(combat, combatant, [...rawOpponents, ...rawAllies]);
  const moveEntries = computeNpcMoveEntries(combat, combatant, rawOpponents, actions);
  const moveVocabulary = buildNpcMoveVocabulary({ npcMoveEntries: moveEntries, opponents, hasRangedOrReach, turnState });
  const ctx = { combat, combatant, actions, opponents, rawOpponents, rawAllies, gridDistanceFt, worldTime };

  const rows = [];
  const read = (fn) => {
    try {
      return fn();
    } catch (err) {
      return { error: err?.message ?? String(err) };
    }
  };
  const actionItems = actorActionItems(actor);
  const proseTable = await loadProseAbilityTable();
  for (const item of actionItems) {
    const flames = await flamesRow({ item, combat, combatant, actions, gridSize, gridDistanceFt, table: proseTable }).catch((err) => ({ ability: item.name, itemId: item.id, vocabulary: "npcSelf", offered: false, reasons: [`error: ${err?.message ?? String(err)}`] }));
    if (flames) {
      rows.push(flames);
      continue;
    }
    const skip = read(() => ownOfferSkip(item));
    // #4520: an ability whose offer path is its own (scripts/npc-own-offer-families.mjs) is not evaluated here: `offered: null` and a pointer, never "parse: not a save..."
    const own = read(() => ownOfferFamilyOf(item, { actor }));
    if (own && !own.error) {
      rows.push({ ability: item.name, itemId: item.id, vocabulary: "ownOffer", offered: null, reasons: [...(typeof skip === "string" ? [`skip-if: ${skip}`] : []), ownOfferReason(own)] });
      continue;
    }
    const descriptor = read(() => parseSaveAbility(item));
    const moveDescriptor = read(() => npcMoveDescriptorFor(combat, combatant, item, actor));
    const saveOk = descriptor && !descriptor.error;
    const moveOk = moveDescriptor && !moveDescriptor.error;
    if (saveOk) rows.push(saveRow({ item, descriptor, ctx, ready, vocabulary, seen, skip: typeof skip === "string" ? skip : null }));
    else if (typeof skip === "string") rows.push({ ability: item.name, itemId: item.id, vocabulary: "npcAbility", offered: false, reasons: [`skip-if: ${skip}`] });
    if (moveOk) rows.push(moveRow({ item, descriptor: moveDescriptor, ctx, moveVocabulary, moveEntries }));
    if (!saveOk && !moveOk && typeof skip !== "string") {
      const miss = tableMissReasons(item);
      if (miss.reasons.length) rows.push({ ability: item.name, itemId: item.id, vocabulary: miss.diveRows && !miss.saveRows ? "npcMove" : "npcAbility", offered: false, reasons: miss.reasons });
      else rows.push({ ability: item.name, itemId: item.id, vocabulary: null, offered: false, reasons: [`parse: not a save or movement ability (parseSaveAbility returned null${descriptor?.error ? `, threw: ${descriptor.error}` : ""} and there is no movement descriptor); it may be offered through another vocabulary (Strike, self, prose, ...)`] });
    }
  }
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type === "action" || actionItems.includes(item) || !item?.system?.actionType?.value) continue;
    const parsed = read(() => parseSaveAbility(item));
    const miss = tableMissReasons(item);
    if ((parsed && !parsed.error) || miss.reasons.length) rows.push({ ability: item.name, itemId: item.id, vocabulary: null, offered: false, reasons: [`feat-kind: item type is "${item.type}"; NPC abilities are read from itemTypes.action only`, ...miss.reasons] });
  }
  return rows;
}

async function loadTables() {
  await loadOwnOfferTables(); // #4520
  for (const load of [loadBlindheimTable, loadOngoingTable, loadSoundMimicryTable, loadEndedByTable, loadFireTable, loadMoveSaveTable, loadDiveTable, loadTimedTable]) {
    try {
      await load();
    } catch {
      /* a table that cannot load reads as empty, as in the offer */
    }
  }
}

/**
 * The api entry: `explainNpcAbilityGates({ combatId?, combatantId?, actorName? })`. The combat is `combatId`, else the active
 * combat; the combatant is `combatantId`, else the one whose name or actor name is `actorName`, else the current turn's.
 * Returns plain JSON (no documents): `{ combat, combatant, actionsRemaining, scene, viewedScene, opponents, abilities, notes }`, or
 * `{ error }` naming what could not be resolved. Writes nothing. `actionsRemaining` (optional, an integer 0 to 3) is a what-if for the
 * printout only (#4472): the gates read it in place of the turn state's value; it is never written back.
 */
export async function explainNpcAbilityGates({ combatId, combatantId, actorName, actionsRemaining } = {}) {
  // #4472: an optional what-if, an integer 0 to 3 (0 counts as passed); anything else is refused before anything is read
  if (actionsRemaining !== undefined && !(Number.isInteger(actionsRemaining) && actionsRemaining >= 0 && actionsRemaining <= 3)) {
    return { error: `actionsRemaining must be an integer from 0 to 3; got ${typeof actionsRemaining === "string" ? JSON.stringify(actionsRemaining) : String(actionsRemaining)}` };
  }
  const game = globalThis.game;
  const combat = (combatId ? game?.combats?.get?.(combatId) : null) ?? game?.combat ?? null;
  if (!combat) return { error: "no combat: pass combatId, or start one" };
  const all = Array.from(combat.combatants ?? []);
  const combatant = combatantId
    ? all.find((c) => c.id === combatantId)
    : actorName
      ? all.find((c) => c.name === actorName || c.actor?.name === actorName)
      : combat.combatant;
  if (!combatant?.actor) return { error: `no combatant matches ${combatantId ? `combatantId ${combatantId}` : actorName ? `actorName ${actorName}` : "the current turn"} in combat ${combat.id}` };
  await loadTables();
  const turnState = getAgentTurnState(combat, combatant.id);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const targetable = new Set(filterDuelOpponents(combat, combatant, combatantTargets(combat, combatant)).map((c) => c.id));
  const abilities = await explainCombatantAbilityGates(combat, combatant, actionsRemaining === undefined ? {} : { actionsRemaining });
  return {
    combat: { id: combat.id, round: combat.round ?? null },
    combatant: { id: combatant.id, name: combatant.name ?? null, actor: combatant.actor?.name ?? null, elevation: combatant.token?.elevation ?? 0 },
    actionsRemaining: actionsRemaining ?? turnState.actionsRemaining,
    scene: combat.scene?.id ?? null,
    viewedScene: game?.scenes?.viewed?.id ?? null,
    opponents: combatantOpponents(combat, combatant).map((c) => ({ id: c.id, name: c.name ?? null, targetable: targetable.has(c.id), elevation: c.token?.elevation ?? 0, distanceSquares: nearestSquares(combatant, c, gridSize, chebyshevSquares), hasLineOfSight: combatantsSee(combat, combatant, c) })), // #4441
    abilities,
    notes: ["Area placements are plain geometry (no template is created); cones, bonded-guardian widening and pistol move entries are not evaluated.", "A row with vocabulary \"ownOffer\" and offered null has its own offer path and is not evaluated here: read the candidate list (module.api.testing.runCandidate(combatId, { name }) lists the pending candidates without running one; it refuses an unknown name).", `module ${MODULE_ID}`],
  };
}
