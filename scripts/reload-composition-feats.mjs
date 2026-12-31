/**
 * #3164: three of the Gunslinger's reload-composition feats (firearm-state.mjs GUNSLINGER_FEATS): Clear a Path, Raconteur's Reload and
 * Spinning Crush. Each composes an Interact to reload (or a round fired) with something the module already runs:
 *  - Clear a Path (1 action): "an Athletics check to Shove an opponent within your reach using your weapon, then Interact to reload.
 *    For this Shove, you don't need a free hand, and you add the weapon's item bonus on attack rolls (if any) to the Athletics check.
 *    If your last action or activity this round included a ranged Strike with the weapon, use the same multiple attack penalty as the
 *    last Strike you attempted with the weapon for the Shove; the Shove still counts toward your multiple attack penalty."
 *  - Raconteur's Reload (1 action): "Interact to reload and then attempt a Deception check to Create a Diversion or an Intimidation
 *    check to Demoralize." Only the Demoralize branch is modelled (there is no Create a Diversion executor).
 *  - Spinning Crush (3 actions): every creature adjacent to the shooter takes 4d6 + Strength bludgeoning (6d6, 8d6, 10d6 with a
 *    striking, greater striking, major striking rune), a basic Reflex save against the class DC; a failure also pushes it 10 feet.
 *    No other damage bonus applies, and the shot spends one round from the loaded weapon.
 * Covered Reload (Hide or Take Cover) is not offered: the module has no Hide or Take Cover executor.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there arrives as `core`, handed
 * in by the dispatch line in executeGunslingerFeat. None of the three texts has a misfire clause, so none is gated on the owner-pinned
 * misfire rule (as Ostentatious Reload and Warning Shot).
 */
import { anySegmentSees, nearestSquares } from "./troop-reach.mjs"; // #4441
import { ammoLoaded, handsOf, isRangedFirearm, wieldedWeapons } from "./firearm-state.mjs";
import { MELEE_REACH_SQUARES, reloadsWithOneInteract, sizeOkForManeuver } from "./combat-primitives.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs";
import { troopTokens, segmentViewOf } from "./troop-segments.mjs"; // #4431
import { creaturesBySegment } from "./troop-area-fanout.mjs"; // #4431

export const RELOAD_COMPOSITION_KINDS = new Set(["clearAPath", "raconteursReload", "spinningCrush"]);
export const SPINNING_CRUSH_PUSH_FEET = 10;
const DEMORALIZE_RANGE_FEET = 30;
const RANGED_HIT_ACTIONS = new Set(["strike", "multiStrike"]);
const HIT_DEGREES = new Set(["success", "criticalSuccess"]);
const RUNE_DICE = { striking: 6, greaterStriking: 8, majorStriking: 10 };

const gridOf = (combat) => ({ size: combat?.scene?.grid?.size ?? 100, feet: combat?.scene?.grid?.distance ?? 5 });
const strikeSlugOf = (a) => a?.item?.slug ?? a?.slug ?? a?.label;
const toArray = (v) => (Array.isArray(v) ? v : v instanceof Set ? [...v] : []);

/** The weapon's item bonus on attack rolls: its potency rune (live `system.runes.potency` a number) or a base weapon bonus (`system.bonus.value`), the larger. */
export function weaponItemBonus(weapon) {
  const potency = Number(weapon?.system?.runes?.potency);
  const bonus = Number(weapon?.system?.bonus?.value);
  return Math.max(Number.isFinite(potency) ? potency : 0, Number.isFinite(bonus) ? bonus : 0, 0);
}

/**
 * The number of d6 Spinning Crush rolls for `weapon`: 4, or 6/8/10 with a striking, greater striking or major striking rune. The rune
 * reads as the live number (`system.runes.striking` 0-3) or the slug string of an older shape ("striking", "greaterStriking", "majorStriking").
 */
export function spinningCrushDice(weapon) {
  const raw = weapon?.system?.runes?.striking;
  if (typeof raw === "string" && RUNE_DICE[raw]) return RUNE_DICE[raw];
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? 4 + 2 * Math.min(Math.floor(n), 3) : 4;
}

/** The damage formula of Spinning Crush: `<n>d6` plus the shooter's Strength modifier (a negative modifier subtracts); nothing else is added. */
export function spinningCrushDamage(weapon, strengthMod) {
  const dice = spinningCrushDice(weapon);
  const mod = Number.isFinite(Number(strengthMod)) ? Math.trunc(Number(strengthMod)) : 0;
  return { dice, formula: mod === 0 ? `${dice}d6` : `${dice}d6${mod > 0 ? "+" : "-"}${Math.abs(mod)}` };
}

/** The shooter's Strength modifier (live `system.abilities.str.mod`), 0 when unreadable. */
const strengthModOf = (actor) => {
  const mod = Number(actor?.system?.abilities?.str?.mod);
  return Number.isFinite(mod) ? mod : 0;
};

/** "You're wielding a two-handed firearm or two-handed crossbow" that has a chamber one Interact can fill. */
export function clearAPathWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && handsOf(w) === 2 && reloadsWithOneInteract(actor, w));
}

/** Raconteur's Reload: a held firearm or crossbow that one Interact can reload. */
export function raconteursReloadWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && reloadsWithOneInteract(actor, w));
}

/** "You're wielding a loaded firearm or loaded crossbow". */
export function spinningCrushWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && ammoLoaded(w));
}

/**
 * The offers of one reload-composition feat: `[{ weapon, foe, summary }]` (`foe` null for Spinning Crush, which has no single target).
 * `foes` are the opponents in sight (`distanceSquares`, `distanceFeet`, `actor`); `ctx` may carry `demoralizeImmune(foe)` and
 * `adjacentAllies` (a count). Never throws.
 */
export function reloadCompositionOffers(kind, { actor, itemName, foes = [], ctx = {} }) {
  try {
    const label = (o) => o.name ?? o.id;
    if (kind === "clearAPath") {
      const near = foes.filter((o) => o.distanceSquares <= MELEE_REACH_SQUARES + 1e-6 && sizeOkForManeuver(actor, o.actor, 1));
      if (!actor?.skills?.athletics) return [];
      return clearAPathWeapons(actor).flatMap((weapon) => near.map((foe) => ({
        weapon, foe,
        summary: `${itemName} (1 action): Shove ${label(foe)} with your ${weapon.name} (no free hand needed, ${weaponItemBonus(weapon) ? `+${weaponItemBonus(weapon)} item bonus` : "no item bonus"}), then reload it`,
      })));
    }
    if (kind === "raconteursReload") {
      const targets = foes.filter((o) => o.distanceFeet <= DEMORALIZE_RANGE_FEET + 1e-6 && ctx.demoralizeImmune?.(o) !== true);
      return raconteursReloadWeapons(actor).flatMap((weapon) => targets.map((foe) => ({
        weapon, foe,
        summary: `${itemName} (1 action): reload your ${weapon.name}, then Demoralize ${label(foe)}`,
      })));
    }
    if (kind === "spinningCrush") {
      const adjacent = foes.filter((o) => o.distanceSquares <= MELEE_REACH_SQUARES + 1e-6);
      if (!adjacent.length || (ctx.adjacentAllies ?? 0) >= adjacent.length) return []; // it hits allies too: offered only while it hurts more foes than allies
      return spinningCrushWeapons(actor).map((weapon) => ({
        weapon, foe: null,
        summary: `${itemName} (3 actions): spin and fire your ${weapon.name}: every adjacent creature takes ${spinningCrushDamage(weapon, strengthModOf(actor)).formula} bludgeoning (basic Reflex against your class DC), and a failure also pushes it ${SPINNING_CRUSH_PUSH_FEET} feet`,
      }));
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * The Shove's multiple attack penalty step: the last Strike's own when the last action included a ranged Strike with `weapon`
 * (the turn's attack count then already includes that Strike, so one less), else the turn's current count.
 */
export function clearAPathMapIncrement(actor, weapon, turnState) {
  const current = Math.max(Number(turnState?.mapIncrement) || 0, 0);
  const last = turnState?.lastAction;
  if (!last || !RANGED_HIT_ACTIONS.has(last.type) || !last.strike) return current;
  const slugs = toArray(actor?.system?.actions).filter((a) => a?.item?.id === weapon?.id).map(strikeSlugOf);
  return slugs.includes(last.strike.limb) ? Math.max(current - 1, 0) : current;
}

const tone = (outcome) => (HIT_DEGREES.has(outcome) ? "success" : "failure");

/**
 * Executes a reload-composition pick: `candidate` carries `weaponId` and `targetId` (null for Spinning Crush) and the feat's cost; `now`
 * is `{ item, feat }` from gunslingerFeatNow; `core` the collaborators from dungeon-combat.mjs: `{ reloadOneInteract, spendFirearmRound,
 * resolveOpponentForTurn, hasLineOfSight, chebyshevSquares, pf2eDistanceFeet, getAgentTurnState, mapModifier, itemModifier, shove, demoralize,
 * rollSharedDamageAndSaves, classDcOf, pushTokenAway }`. Everything is re-read now (the weapon, the foe, the Requirements); a pick
 * that no longer holds, or a check that returns no result, is `{ performed: false }` and spends nothing.
 */
export async function executeReloadCompositionFeat(combat, combatant, candidate, now, core) {
  const noop = { performed: false };
  const actor = combatant.actor;
  const kind = now.feat.kind;
  const name = now.item.name;
  const pool = kind === "clearAPath" ? clearAPathWeapons(actor) : kind === "raconteursReload" ? raconteursReloadWeapons(actor) : kind === "spinningCrush" ? spinningCrushWeapons(actor) : [];
  const weapon = pool.find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;

  if (kind === "spinningCrush") return executeSpinningCrush(combat, combatant, weapon, name, core);

  const target = core.resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target || target.isDefeated || !anySegmentSees(combatant, target, (a, b) => core.hasLineOfSight(combat, a, b))) return noop;
  const { size, feet } = gridOf(combat);

  if (kind === "clearAPath") {
    if (nearestSquares(combatant, target, size, core.chebyshevSquares) > MELEE_REACH_SQUARES + 1e-6) return noop; // #4441
    if (!sizeOkForManeuver(actor, target.actor, 1)) return noop;
    const turn = core.getAgentTurnState(combat, combatant.id);
    const modifiers = [];
    const map = core.mapModifier(actor, "shove", clearAPathMapIncrement(actor, weapon, turn));
    if (map) modifiers.push(map);
    const bonus = weaponItemBonus(weapon);
    const item = bonus ? core.itemModifier("clear-a-path-item-bonus", `${weapon.name} item bonus`, bonus) : null;
    if (item) modifiers.push(item);
    const shoved = await core.shove(combat, combatant, target, modifiers);
    if (!shoved) return noop; // no check result: nothing was spent
    const reloaded = combatant.isDefeated ? null : await core.reloadOneInteract(actor, weapon.id);
    return {
      performed: true,
      attacks: 1, // the Shove counts toward the multiple attack penalty of further attacks
      results: [{ targetId: target.id, text: `${name}: Shove ${shoved.outcome} (${shoved.text}); ${reloaded ? `reloaded the ${reloaded.name}` : "could not reload"}`, tone: tone(shoved.outcome) }],
      ...(reloaded ? {} : { gmNote: `${name}: the ${weapon.name} could not be reloaded after the Shove -- reload it by hand if that is wrong` }),
    };
  }

  // raconteursReload: the Interact first, then the Demoralize.
  if (nearestSquares(combatant, target, size, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, feet)) > DEMORALIZE_RANGE_FEET + 1e-6) return noop; // #4441
  const reloaded = await core.reloadOneInteract(actor, weapon.id);
  if (!reloaded) return noop;
  const result = combatant.isDefeated ? null : await core.demoralize(combat, combatant, target);
  if (!result || result === "immune") {
    return {
      performed: true,
      attacks: 0,
      results: [{ targetId: target.id, text: `${name}: reloaded the ${reloaded.name}; ${result === "immune" ? `${target.name} cannot be Demoralized now` : "no Demoralize result"}`, tone: "failure" }],
      gmNote: `${name}: the reload was made but the Demoralize could not be resolved -- resolve it by hand if that is wrong`,
    };
  }
  return {
    performed: true,
    attacks: 0,
    results: [{ targetId: target.id, text: `${name}: reloaded the ${reloaded.name}; Demoralize ${result.outcome} (${result.text})`, tone: tone(result.outcome) }],
  };
}

/** Spinning Crush: the round is spent first (the shot is fired whatever the saves do), then one shared damage roll and a basic Reflex save per adjacent creature. */
async function executeSpinningCrush(combat, combatant, weapon, name, core) {
  const noop = { performed: false };
  const actor = combatant.actor;
  const dc = core.classDcOf(actor);
  if (!Number.isFinite(dc)) return noop;
  const { size, feet } = gridOf(combat);
  // #4431: a troop is tested on every segment token, and each adjacent segment saves by itself
  const victims = creaturesBySegment(
    [...(combat.combatants ?? [])].filter((c) => c?.token && !c.isDefeated && c.id !== combatant.id),
    troopTokens, segmentViewOf,
    (token) => core.chebyshevSquares(combatant.token, token, size) <= MELEE_REACH_SQUARES + 1e-6,
  );
  if (!victims.length) return noop;
  if (!(await core.spendFirearmRound(weapon))) return noop;
  const { dice, formula } = spinningCrushDamage(weapon, strengthModOf(actor));
  const shared = await core.rollSharedDamageAndSaves(combat, combatant, victims, {
    parts: [{ formula, type: "bludgeoning" }], save: "reflex", dc, flavor: `(${name})`, lead: name,
    rollOptions: areaDamageOptionsFor({ area: "emanation" }), area: "emanation", // the save's @Check carries area-effect; the @Damage carries area-damage
  });
  const results = [];
  const notes = [...shared.lines];
  for (const r of shared.results) {
    const victim = r.target ?? victims.find((v) => v.id === r.targetId); // #4393: the segment that rolled, not the first view of its troop
    let text = `${victim?.name ?? r.targetId}: ${r.text}`;
    if ((r.outcome === "failure" || r.outcome === "criticalFailure") && victim && !victim.isDefeated) {
      try {
        await core.pushTokenAway(combat, combatant, victim, SPINNING_CRUSH_PUSH_FEET / feet);
        text += `; pushed ${SPINNING_CRUSH_PUSH_FEET} feet`;
      } catch (err) {
        notes.push(`${name}: could not push ${victim.name} -- move it ${SPINNING_CRUSH_PUSH_FEET} feet away by hand`);
      }
    }
    results.push({ targetId: r.targetId, text, tone: "neutral" });
  }
  notes.push(`${name}: ${dice}d6 bludgeoning from the ${weapon.name}, one round spent; every adjacent creature is hit, allies included (the forced-movement roll option is not set on the save).`);
  return { performed: true, attacks: 0, results, gmNote: notes.join("\n") };
}
