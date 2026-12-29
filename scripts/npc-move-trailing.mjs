/**
 * #1038: the trailing effects of NPC movement abilities (#932/#972/#1037
 * model the movement itself). Grounded against the compendium text:
 *   - Impaling Charge (narwhal): "If it moved at least 20 feet from its
 *     starting position, the narwhal deals an extra 1d10 damage on this
 *     Strike." + "A target damaged by Impaling Charge is Grabbed until the
 *     start of the narwhal's next turn unless it Escapes before then (DC
 *     20). The narwhal can't Grapple to extend the duration of this grab."
 *   - Skittering Assault (gogiteth): "Strides three times. Once per Stride,
 *     it can attempt a leg Strike against a creature in its reach at any
 *     point during the Stride; it must make each attack against a different
 *     creature, but it doesn't apply its multiple attack penalty until after
 *     making all its Strikes. If any of the Strikes result in a critical
 *     failure, Skittering Assault ends."
 * Everything Foundry-facing is injected (`deps`) so the logic is testable
 * without a world. Deferred (no mechanism exists to extend): difficult
 * terrain left behind a move (Devour All) and transformation / hide-in-place
 * moves.
 */

import { sizeAtMost } from "./npc-trample.mjs";
import { recordGrab } from "./dungeon-strike-riders.mjs";
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf

const HIT = new Set(["success", "criticalSuccess"]);

/**
 * Impaling Charge's grab: "A target damaged by <ability> is Grabbed" -- so
 * only on a hit (success or critical success; the text has no Restrained
 * clause, unlike the Grapple action), never on a miss or when the plan
 * carries no `grabOnHit` rider. The grab is recorded through the same
 * `recordGrab` the Grapple executor uses, marked to end at the start of the
 * grabber's next turn and carrying the stated Escape DC.
 * `deps.recordGrab` is injectable. Returns `{ grabbed, note }`.
 */
export async function applyGrabOnHit(combat, combatant, target, outcome, plan, deps = {}) {
  const grab = plan?.grabOnHit;
  if (!grab) return { grabbed: false, note: null };
  if (!HIT.has(outcome) || !target?.actor || target.isDefeated) return { grabbed: false, note: null };
  const record = deps.recordGrab ?? recordGrab;
  if (grab.impaled === true) return await applyImpale(combat, combatant, target, outcome, grab, record, deps);
  await target.actor.increaseCondition("grabbed");
  await record(combat, combatant, target, {
    expiresOnGrabberTurn: grab.untilNextTurn === true,
    escapeDc: grab.escapeDc ?? null,
    condition: "grabbed",
  });
  const dc = grab.escapeDc ? ` (Escape DC ${grab.escapeDc})` : "";
  return { grabbed: true, note: `${target.name ?? "target"} is Grabbed until the start of its next turn${dc}` };
}

/**
 * #1863: Impaling Charge / Tail Impalement on a hit: the target becomes Grabbed and the grab is
 * recorded as impaled (no expiry; `grab.escapeDc` when the text fixes one). A critical hit also
 * makes it Restrained for `grab.criticalRestrainedRounds` rounds where the row says so
 * (`deps.applyRestrained(target, rounds)`). A target that did not take Grabbed (immune, or the
 * actor threw) leaves no record. Never throws. Returns `{ grabbed, note }`.
 */
export async function applyImpale(combat, combatant, target, outcome, grab, record, deps = {}) {
  const name = target?.name ?? "target";
  try {
    await target.actor.increaseCondition("grabbed");
    const held = Array.from(target.actor.conditions ?? []).some((c) => c?.slug === "grabbed" || c?.slug === "restrained");
    if (!held) return { grabbed: false, note: `${name} is immune to Grabbed and is not impaled` };
    await record(combat, combatant, target, { limb: deps.limb ?? grab.limb ?? null, escapeDc: grab.escapeDc ?? null, impaled: true, single: false, condition: "grabbed" });
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1863: impaling failed:", err?.message);
    return { grabbed: false, note: null };
  }
  const parts = [`${name} is impaled and Grabbed`];
  if (grab.escapeDc) parts.push(`(Escape DC ${grab.escapeDc})`);
  if (outcome === "criticalSuccess" && grab.criticalRestrainedRounds && typeof deps.applyRestrained === "function") {
    try {
      await deps.applyRestrained(target, grab.criticalRestrainedRounds);
      parts.push(`and Restrained for ${grab.criticalRestrainedRounds} round${grab.criticalRestrainedRounds === 1 ? "" : "s"}`);
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #1863: applying Restrained failed:", err?.message);
    }
  }
  return { grabbed: true, note: parts.join(" ") };
}

/**
 * The start of the grabber's turn ends a grab that was marked to expire
 * then (Impaling Charge): releases it (the Grabbed condition included).
 * Never throws. `deps.grabRecordOf` / `deps.releaseGrab` are required.
 */
export async function releaseExpiredGrab(combat, combatant, { grabRecordOf, releaseGrab, grabEntriesOf }) {
  try {
    // #1865: a grabber may hold several creatures; each expiring entry is released on its own.
    if (typeof grabEntriesOf === "function") {
      const expired = grabEntriesOf(combat, combatant?.id).filter((e) => e?.expiresOnGrabberTurn && (e.round ?? 0) < (combat?.round ?? 0));
      let any = false;
      for (const e of expired) any = (await releaseGrab(combat, combatant, { targetId: e.targetId })) || any;
      return any;
    }
    const record = grabRecordOf(combat, combatant?.id);
    if (!record?.expiresOnGrabberTurn) return false;
    if ((record.round ?? 0) >= (combat?.round ?? 0)) return false;
    return await releaseGrab(combat, combatant);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1038: expiring a grab failed:", err?.message);
    return false;
  }
}

/** #1294/#1430: PF2e RAW -- a creature immune to critical hits takes normal
 * damage from a crit. Reads the derived `actor.attributes.immunities` list
 * the system's own applyIWR reads (entries of `type: "critical-hits"`). */
export function immuneToCriticalHits(targetActor) {
  return (targetActor?.attributes?.immunities ?? []).some((i) => i?.type === "critical-hits");
}

/** #1430: double `roll` on a critical hit unless the target is immune to
 * critical hits. `alter()` drops degreeOfSuccess, so the system's applyIWR
 * can't apply that immunity for us. */
export async function doubleOnCrit(roll, outcome, targetActor) {
  return outcome === "criticalSuccess" && !immuneToCriticalHits(targetActor) ? await roll.alter(2, 0) : roll;
}

/**
 * A charge clause's "extra XdY damage on this Strike": rolled and applied
 * as one more damage roll against the target after the Strike, only on a
 * hit and doubled on a critical hit. `type`: the stated type, else the
 * Strike's own (`fallbackType`). `deps.DamageRoll` is injectable (default:
 * the system's own class). Returns the report line or null.
 */
export async function applyChargeExtraDamage(target, extra, outcome, fallbackType, deps = {}) {
  if (!extra || !HIT.has(outcome) || !target?.actor || target.isDefeated) return null;
  const DamageRollClass = deps.DamageRoll ?? globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
  if (!DamageRollClass) return null;
  const roll = new DamageRollClass(`(${extra.formula})[${extra.type ?? fallbackType ?? "untyped"}]`);
  await roll.evaluate();
  const final = await doubleOnCrit(roll, outcome, target.actor);
  const args = { damage: final, token: target.token, outcome };
  if (deps.by) await offerEnemyDamageReactions(deps.by.combat, deps.by.combatant, target, args); // dmg-reaction: wired a charge rider damages like the Strike does, when it is handed its attacker
  else await target.actor.applyDamage(args); // dmg-reaction: counter no attacker was handed in, so no reactor can be offered it
  await deps.afterDamage?.(target);
  return `+${final.total ?? extra.formula} extra damage`;
}

/**
 * #1345: "+N circumstance bonus to damage" on a movement Strike (Massive
 * Rush). Rolled as one more flat damage roll after the Strike, hits only, in
 * the Strike's own damage type; a critical hit doubles it (PF2e doubles all
 * damage on a critical hit, circumstance bonuses included). Reuses
 * applyChargeExtraDamage. Returns the report line or null.
 */
export async function applyStrikeDamageBonus(target, bonus, outcome, fallbackType, deps = {}) {
  if (!bonus?.amount) return null;
  const note = await applyChargeExtraDamage(target, { formula: String(bonus.amount), type: null }, outcome, fallbackType, deps);
  return note ? note.replace("extra damage", "bonus damage") : null;
}

/**
 * #1898: whether a movement Strike's `bonusDamage` ({ dice, precision, whenAbove }) applies. An unconditional
 * bonus always does. `whenAbove` (Flying Leap: "if the disciple is above the target") needs both token
 * elevations to be numbers with the mover's strictly greater; otherwise it does not apply and `note` says what
 * to add by hand. Pure.
 */
export function bonusDamageApplies(bonus, { moverElevation, targetElevation, moverName = "The attacker", targetName = "the target" } = {}) {
  if (!bonus?.whenAbove) return { apply: true, note: null };
  const known = Number.isFinite(moverElevation) && Number.isFinite(targetElevation);
  if (known && moverElevation > targetElevation) return { apply: true, note: null };
  return { apply: false, note: `${moverName} is not above ${targetName} by token elevation; add ${bonus.dice}${bonus.precision ? " precision" : ""} damage by hand if it is` };
}

/**
 * #1898: a movement Strike's `bonusDamage`, rolled as one more damage roll after the Strike (hits only, doubled
 * on a critical hit) through applyChargeExtraDamage. A precision term is `2d6[precision]` inside the group, the
 * way the system writes it (`(2d6[precision])[slashing]`); the damage type is the Strike's own (`fallbackType`).
 * `deps` as applyChargeExtraDamage. Returns `{ note, gmNote }`: `note` the report line when damage was applied,
 * `gmNote` the by-hand reminder when a hit could not be checked against `whenAbove`.
 */
export async function applyMoveBonusDamage(bonus, { target, mover, outcome, fallbackType = null }, deps = {}) {
  const none = { note: null, gmNote: null };
  if (!bonus || !HIT.has(outcome) || !target?.actor || target.isDefeated) return none;
  const gate = bonusDamageApplies(bonus, {
    moverElevation: mover?.token?.elevation,
    targetElevation: target.token?.elevation,
    moverName: mover?.name,
    targetName: target.name,
  });
  if (!gate.apply) return { note: null, gmNote: gate.note };
  const formula = bonus.precision ? `${bonus.dice}[precision]` : bonus.dice;
  const note = await applyChargeExtraDamage(target, { formula, type: null }, outcome, fallbackType, deps);
  return { note: note ? note.replace("extra damage", "bonus damage") : null, gmNote: null };
}

/**
 * #1898: Darting Flurry's `strikes` (the two item names its text lists, in order): every one of them must be
 * a ready Strike, else none is (the entry is off). `actions` are the ready Strikes the names matched, in the
 * order of the names. A plan with no named Strikes passes `actions` through unchanged.
 */
export function requireAllNamedStrikes(spec, actions) {
  const names = spec?.strikes;
  if (!Array.isArray(names)) return actions;
  return actions.length === names.length ? actions : [];
}

/**
 * #1898: wraps a movement Strike roller `roll(opponent, action, variant) -> outcome` so each Strike is followed by
 * the plan's `bonusDamage` (applyMoveBonusDamage). Without a bonus it returns `roll` unchanged. What the executor
 * reports is collected in `sink`: `notes` (one line per bonus applied) and `gm` (a by-hand reminder, once each).
 * `strikeFor(action)` finds the actor's Strike action, `damageTypeOf(strike)` its damage type; `afterDamage` and
 * `DamageRoll` are applyChargeExtraDamage's deps.
 */
export function withMoveBonusDamage(roll, bonus, { mover, strikeFor, damageTypeOf, afterDamage, DamageRoll }, sink) {
  if (!bonus) return roll;
  return async (opponent, action, variant) => {
    const outcome = await roll(opponent, action, variant);
    const applied = await applyMoveBonusDamage(
      bonus,
      { target: opponent, mover, outcome, fallbackType: damageTypeOf(strikeFor(action)) },
      { afterDamage, ...(DamageRoll ? { DamageRoll } : {}) },
    );
    if (applied.note) sink.notes.push(`${opponent.name ?? "target"}: ${applied.note}`);
    if (applied.gmNote && !sink.gm.includes(applied.gmNote)) sink.gm.push(applied.gmNote);
    return outcome;
  };
}

/**
 * #1345: the save after a hit (Daeodon / Rhinoceros Charge): "A Medium or
 * smaller creature struck by this attack must succeed at a Reflex save or be
 * [automatically Shoved back 5 feet and] knocked Prone". Only on a hit
 * (success or critical success), never above the size cap (no save, noted).
 * The text does not separate failure from critical failure, so both get the
 * effect. Order: shove, then Prone. A throwing shove never blocks Prone.
 * #2379: the effect is `rider.conditions` (`[{ slug, value?, durationSeconds? }]`: Prone, Slowed 1 for 1 round, Stunned 1), and
 * `rider.when === "damaged"` (Thundering Charge) needs the Strike to have dealt damage: a hit that dealt none makes no save.
 * Deps (all injectable): rollSave(descriptor) -> degree|null, shove(squares),
 * applyConditions(conditions) -> string, damagedBy(target) -> number (only for "damaged"), targetSize(target) -> size slug.
 * Returns `{ note }` (null when the rider did not come into play).
 */
export async function applyPostHitSave(combat, combatant, target, outcome, plan, gridDistanceFt, deps) {
  const rider = plan?.postHitSave;
  if (!rider || !HIT.has(outcome) || !target?.actor || target.isDefeated) return { note: null };
  const label = `${rider.save[0].toUpperCase()}${rider.save.slice(1)} DC ${rider.dc}`;
  if (!sizeAtMost(deps.targetSize(target), rider.maxSize)) {
    return { note: `${target.name ?? "target"} is too large for the ${label} save` };
  }
  if (rider.when === "damaged" && !(Number(deps.damagedBy?.(target)) > 0)) {
    return { note: `${target.name ?? "target"} took no damage: no ${label} save` };
  }
  const degree = await deps.rollSave({ save: rider.save, dc: rider.dc, traits: [], rollOptions: [] });
  if (!degree) return { note: null };
  if (degree === "success" || degree === "criticalSuccess") return { note: `${label}: resisted` };
  const effects = [];
  if (rider.shoveFeet) {
    try {
      await deps.shove(rider.shoveFeet / (gridDistanceFt || 5));
      effects.push(`shoved ${rider.shoveFeet} ft`);
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #1345: post-hit shove failed:", err?.message);
      effects.push("shove failed");
    }
  }
  try {
    const applied = await deps.applyConditions(rider.conditions);
    effects.push(rider.conditions.length === 1 && rider.conditions[0].slug === "prone" ? "knocked Prone" : String(applied || "no effect"));
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #2379: post-hit save conditions failed:", err?.message);
    effects.push("the condition could not be applied; apply it by hand");
  }
  return { note: `${label}: failed — ${effects.join(" and ")}` };
}

/**
 * Splits a walked path into the separate Strides of "Strides three times":
 * greedily, a new Stride starts when the next square would exceed
 * `perStrideCost` (the squares one Stride may cover; `costOf(cell)` is a
 * square's cost, default 1). Returns an array of step arrays.
 */
export function splitStrides(steps, perStrideCost, costOf = () => 1) {
  const strides = [];
  let current = [];
  let spent = 0;
  for (const cell of steps ?? []) {
    const cost = costOf(cell);
    if (current.length && spent + cost > perStrideCost + 1e-9) {
      strides.push(current);
      current = [];
      spent = 0;
    }
    current.push(cell);
    spent += cost;
  }
  if (current.length) strides.push(current);
  return strides;
}

/**
 * Skittering Assault, rules as written: in each Stride the creature may make
 * ONE Strike against a creature in reach at any point of that Stride, each
 * Strike at a different creature, all at the turn's multiple attack penalty
 * as it stood before the ability (the penalty applies only after all the
 * Strikes -- so `strike` is simply called with the same variant each time),
 * and a critical failure ends the ability (no further movement either).
 *
 * `segments`: the Strides' steps (splitStrides). `start`: the mover's cell.
 * `opponents`: candidate creatures, in preference order. Deps:
 *   canStrikeFrom(cell, opponent) -> action | null  (reach and line)
 *   walk(fromCell, steps) -> { disrupted, cell }    (moves the token)
 *   strike(opponent, action) -> outcome
 *   isDown() -> true when the mover can no longer act
 * Returns `{ attacks, strikeOutcomes, strikeRecords, moveStatus, ended }`.
 */
export async function runStrideStrikes({ segments, start, opponents, endsOnCritFailure = false }, deps) {
  const struck = new Set();
  const strikeOutcomes = [];
  const strikeRecords = [];
  let cell = start;
  let moveStatus = "moved";
  let ended = null;

  const finish = () => ({ attacks: strikeOutcomes.length, strikeOutcomes, strikeRecords, moveStatus, ended });
  const walkSteps = async (steps) => {
    if (!steps.length) return true;
    const result = await deps.walk(cell, steps);
    cell = result.cell ?? steps.at(-1);
    if (result.disrupted) {
      moveStatus = "disrupted";
      ended = "move disrupted";
      return false;
    }
    return true;
  };

  for (const segment of segments ?? []) {
    if (deps.isDown()) break;
    // The first point of this Stride (the cell the creature stands on, or
    // one of the Stride's own squares) where an unstruck creature is in reach.
    let hit = null;
    const points = [{ index: -1, at: cell }, ...segment.map((c, i) => ({ index: i, at: c }))];
    for (const point of points) {
      for (const opponent of opponents) {
        if (struck.has(opponent.id) || opponent.isDefeated) continue;
        const action = deps.canStrikeFrom(point.at, opponent);
        if (action) {
          hit = { index: point.index, opponent, action };
          break;
        }
      }
      if (hit) break;
    }
    if (!hit) {
      if (!(await walkSteps(segment))) return finish();
      continue;
    }
    if (!(await walkSteps(segment.slice(0, hit.index + 1)))) return finish();
    struck.add(hit.opponent.id);
    const outcome = (await deps.strike(hit.opponent, hit.action)) ?? null;
    strikeOutcomes.push(outcome);
    strikeRecords.push({ slug: hit.action.slug, targetId: hit.opponent.id, outcome });
    if (outcome === "criticalFailure" && endsOnCritFailure) {
      ended = "critical failure";
      return finish();
    }
    if (deps.isDown()) return finish();
    if (!(await walkSteps(segment.slice(hit.index + 1)))) return finish();
  }
  return finish();
}

/**
 * #1408: "Strides / Flies / Climbs and makes up to N Strikes at any point
 * during this movement, each against a different target", rules as written.
 * The whole route is ONE movement: at each point along it (the starting cell,
 * then each step) the mover Strikes the first unstruck, undefeated opponent
 * in preference order that is in reach, repeating at the same point until
 * `maxStrikes` Strikes are made or nobody else is in reach, then walks on.
 * No creature is struck twice (unless `allowRepeat`, #1958: the text never
 * says different targets), the total never exceeds `maxStrikes`, fewer
 * reachable creatures means fewer Strikes, none means the move alone. A
 * critical failure ends the movement only when `endsOnCritFailure`; a
 * disrupted move or a downed mover stops everything.
 *
 * Which multiple attack penalty each Strike rolls at is the caller's: it
 * gets the Strikes already made (`madeSoFar`) so a "normal" penalty can climb
 * and a deferred one can ignore it.
 *
 * `steps`: the route's cells; `start`: the mover's cell; `opponents`:
 * candidates in preference order. Deps (as runStrideStrikes, but):
 *   strike(opponent, action, madeSoFar) -> outcome
 *   canStrikeFrom(cell, opponent, madeSoFar) -> action | null  (#1898: madeSoFar picks a named Strike)
 * Returns `{ attacks, strikeOutcomes, strikeRecords, moveStatus, ended }`.
 */
export async function runMoveStrikes({ steps, start, opponents, maxStrikes, endsOnCritFailure = false, allowRepeat = false }, deps) {
  const route = steps ?? [];
  const struck = new Set();
  const strikeOutcomes = [];
  const strikeRecords = [];
  let cell = start;
  let moveStatus = "moved";
  let ended = null;

  const finish = () => ({ attacks: strikeOutcomes.length, strikeOutcomes, strikeRecords, moveStatus, ended });
  const walkTo = async (fromIndex, toIndex) => {
    const batch = route.slice(fromIndex + 1, toIndex + 1);
    if (!batch.length) return true;
    const result = await deps.walk(cell, batch);
    cell = result.cell ?? batch.at(-1);
    if (result.disrupted) {
      moveStatus = "disrupted";
      ended = "move disrupted";
      return false;
    }
    return true;
  };
  const pointAt = (index) => (index < 0 ? start : route[index]);
  const nextInReach = (at, repeat = false) => {
    for (const opponent of opponents) {
      if ((!repeat && struck.has(opponent.id)) || opponent.isDefeated) continue;
      const action = deps.canStrikeFrom(at, opponent, strikeOutcomes.length); // #1898: the Strike's position, for named Strikes
      if (action) return { opponent, action };
    }
    return null;
  };

  let index = -1;
  while (strikeOutcomes.length < maxStrikes && !deps.isDown()) {
    // The next point from here on where an unstruck creature is in reach.
    let at = index;
    while (at < route.length && !nextInReach(pointAt(at))) at += 1;
    // #3056: a repeat-target plan (`allowRepeat`) takes a creature not struck yet first, wherever along the route it
    // is; only when none is left in reach does it Strike a creature already struck again (the one creature in reach
    // takes every Strike).
    let repeat = false;
    if (at >= route.length && allowRepeat) {
      repeat = true;
      at = index;
      while (at < route.length && !nextInReach(pointAt(at), true)) at += 1;
    }
    if (at >= route.length) break;
    if (!(await walkTo(index, at))) return finish();
    index = at;
    for (let hit = nextInReach(pointAt(index), repeat); hit && strikeOutcomes.length < maxStrikes; hit = nextInReach(pointAt(index), repeat)) {
      struck.add(hit.opponent.id);
      const outcome = (await deps.strike(hit.opponent, hit.action, strikeOutcomes.length)) ?? null;
      strikeOutcomes.push(outcome);
      strikeRecords.push({ slug: hit.action.slug, targetId: hit.opponent.id, outcome });
      if (outcome === "criticalFailure" && endsOnCritFailure) {
        ended = "critical failure";
        return finish();
      }
      if (deps.isDown()) return finish();
    }
  }
  if (deps.isDown()) return finish();
  await walkTo(index, route.length - 1);
  return finish();
}

const CHAIN_COUNT_LABEL = Object.freeze({ 2: "two", 3: "three", 4: "four" });

/**
 * #1388: Dance of Burning War, rules as written. "Strides, then makes a
 * melee Strike. If the Strike hits, [it] can Stride again and Strike again,
 * repeating this until [it has] either missed with a Strike or made [N]
 * Strikes total." Each round: pick a target (round 1 `firstTarget`, later
 * `nextTarget(cell)`), Stride to it unless already in reach, Strike. A miss
 * (failure or critical failure) ends the dance; a hit continues. Every
 * Strike is its own sequential Strike, so the caller's multiple attack
 * penalty accumulates across them. `hits` is the creatures a Strike hit,
 * each once however many Strikes landed.
 *
 * Deps: canStrikeFrom(cell, opponent) -> action | null; nextTarget(cell,
 * hitIds) -> opponent | null (a creature already hit takes the shared damage
 * once, so a new one is the better pick); strideTo(opponent) -> Promise<{ disrupted, cell }>;
 * strike(opponent, action) -> Promise<outcome>; isDown() -> boolean.
 * Returns `{ attacks, strikeOutcomes, strikeRecords, hits, moveStatus, ended }`.
 */
export async function runStrideStrikeChain({ firstTarget, maxStrikes, start }, deps) {
  const strikeOutcomes = [];
  const strikeRecords = [];
  const hits = [];
  let cell = start;
  let moveStatus = "moved";
  let ended = null;
  const finish = () => ({ attacks: strikeOutcomes.length, strikeOutcomes, strikeRecords, hits, moveStatus, ended });

  for (let round = 0; round < maxStrikes; round += 1) {
    if (deps.isDown()) return finish();
    const target = round === 0 ? firstTarget : deps.nextTarget(cell, hits.map((h) => h.id));
    if (!target) {
      ended = "no target";
      return finish();
    }
    if (!deps.canStrikeFrom(cell, target)) {
      const stride = await deps.strideTo(target);
      cell = stride.cell ?? cell;
      if (stride.disrupted) {
        moveStatus = "disrupted";
        ended = "move disrupted";
        return finish();
      }
    }
    const action = deps.canStrikeFrom(cell, target);
    if (!action) {
      ended = "out of reach";
      return finish();
    }
    const outcome = (await deps.strike(target, action)) ?? null;
    strikeOutcomes.push(outcome);
    strikeRecords.push({ slug: action.slug, targetId: target.id, outcome });
    if (outcome === "failure" || outcome === "criticalFailure" || outcome === null) {
      ended = "miss";
      return finish();
    }
    if (!hits.some((h) => h.id === target.id)) hits.push(target);
  }
  ended = `${CHAIN_COUNT_LABEL[maxStrikes] ?? maxStrikes} Strikes`;
  return finish();
}
