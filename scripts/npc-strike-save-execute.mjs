/**
 * #2379: the executor half of the Strike-with-a-save abilities (npc-strike-save.mjs holds the reviewed table). Foundry-free:
 * everything it needs from the combat code arrives in the `core` bag the caller (dungeon-combat.mjs) builds, so this file imports
 * nothing from the combat modules.
 *
 * `core`: { npcStrikeActions, inStrikeReach, npcStrikeSeries, isHitOutcome, strikeResultText, strikeTone, getAgentTurnState,
 * rollSave, applyDegree, getImmunityUntil, worldTime, doubleOnCrit, DamageRoll, applyDefeat, flyAfter,
 * creatureLog, alliesOf, isolate, teleportAdjacent }.
 */
import { earlierHitOk } from "./npc-strike-save.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * #2758: Isolating Lash's "increases the number of damage dice by one": one more die of the Strike's own die size and type, read from
 * the Strike item's first damage roll (`{ [id]: { damage: "2d8+12", damageType } }`). Null when the item has no such roll.
 */
export function extraDieFor(strikeItem) {
  const roll = Object.values(strikeItem?.system?.damageRolls ?? {}).find((r) => /\d+d\d+/.test(String(r?.damage ?? "")));
  const sides = /\d+d(\d+)/.exec(String(roll?.damage ?? ""))?.[1];
  const type = roll?.damageType;
  return sides && type ? { formula: `1d${sides}`, type } : null;
}

/** The foes (`live`: alive combatants with a token) the entry's Strike can reach now; with `requiresEarlierHit`, only those the
 * creature already hit with a Strike this turn. */
export function strikeThenSaveTargets(combat, combatant, entry, live, core) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const [action] = core.npcStrikeActions(combatant.actor, entry.limb ?? null, gridDistanceFt);
  if (!action) return [];
  const log = entry.requiresEarlierHit ? core.creatureLog(combat, combatant) : null;
  return live
    // #2758: a reviewed reach (Shadow Chain's 60 feet) replaces the Strike's own for this Strike only; nothing is stored on the actor.
    .filter((t) => core.inStrikeReach(combat, combatant, t, entry.reachFeet ? entry.reachFeet / gridDistanceFt : action.reachSquares, gridSize))
    .filter((t) => !entry.requiresEarlierHit || earlierHitOk(log, t.id))
    .map((t) => ({ targetIds: [t.id] }));
}

/**
 * One Strike with the entry's limb at the turn's multiple attack penalty; on a hit (whatever damage it dealt: the texts say "on a
 * hit") the entry's extra damage (doubled on a critical hit), then the target's save and the degree of its outcome, unless the
 * target is immune to this ability. A miss makes no save. A trailing Fly (Concussive Blow) follows the Strike hit or miss. Never
 * throws: a failing step is a GM line and the Strike stands. Returns the standard Strike-plus result
 * `{ attacks, strikeRecords, results, gmLines }`, or `{ aborted, reason }` when the creature has no such Strike.
 */
export async function executeStrikeThenSave(combat, combatant, item, descriptor, target, core) {
  const { entry } = descriptor.params;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const [action] = core.npcStrikeActions(combatant.actor, entry.limb ?? null, gridDistanceFt);
  if (!action) return { aborted: true, reason: "no such Strike" };
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const gmLines = [];
  const text = [];
  if (entry.selfConditions) {
    // #2758: a condition the user puts on itself with the Strike (Isolating Lash's Off-Guard), whether or not the Strike hits.
    try {
      const applied = await core.applyDegree(combat, combatant, item, combatant, { conditions: entry.selfConditions });
      if (applied && applied !== "no effect") text.push(`${combatant.name ?? combatant.id}: ${applied}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2758: ${item.name}'s self condition failed:`, err?.message ?? err);
      gmLines.push(`${item.name}: ${entry.selfConditions.map((c) => c.slug).join(", ")} on the user failed -- apply it by hand`);
    }
  }
  const outcomes = await core.npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement]);
  const hit = outcomes.length === 1 && core.isHitOutcome(outcomes[0]);
  text.push(core.strikeResultText(outcomes));
  const bonus = entry.bonusDamage ?? (entry.extraDamageDie ? extraDieFor(action.action?.item ?? action.item) : null);
  if (entry.extraDamageDie && !bonus && hit) gmLines.push(`${item.name}: the Strike's damage die was not readable -- add one damage die by hand`);
  if (hit && !target.isDefeated) {
    if (bonus) {
      try {
        const roll = new core.DamageRoll(`${bonus.formula}[${bonus.type}]`);
        await roll.evaluate();
        const dealt = await core.doubleOnCrit(roll, outcomes[0], target.actor);
        await target.actor.applyDamage({ damage: dealt, token: target.token, outcome: "success" });
        await core.applyDefeat(target);
        text.push(`+${dealt.total ?? bonus.formula} ${bonus.type} damage`);
      } catch (err) {
        console.error(`${MODULE_ID} | #2379: ${item.name}'s extra damage failed:`, err?.message ?? err);
        gmLines.push(`${item.name}: the extra ${bonus.formula} ${bonus.type} damage failed -- apply it by hand`);
      }
    }
    try {
      const immune = target.actor?.isImmuneTo?.(item) === true || core.worldTime < core.getImmunityUntil(combat, item.id, target.id);
      if (immune) {
        text.push(`${target.name ?? target.id} is immune to ${item.name}: no save`);
      } else if (!target.isDefeated) {
        const outcome = await core.rollSave(combatant, target, item, {
          save: entry.save.type,
          dc: entry.save.dc,
          traits: [...new Set([...entry.save.traits, ...(item.system?.traits?.value ?? [])])],
          rollOptions: [],
        });
        if (!outcome) {
          text.push(`${entry.save.type} DC ${entry.save.dc}: no save result`);
          gmLines.push(`${target.name ?? target.id}: ${entry.save.type} DC ${entry.save.dc}: no save result -- resolve by hand`);
        } else {
          const applied = await core.applyDegree(combat, combatant, item, target, entry.degrees[outcome]); // records any immuneSeconds itself
          text.push(`${entry.save.type} DC ${entry.save.dc}: ${outcome}${applied && applied !== "no effect" ? ` (${applied})` : ""}`);
          if (entry.teleportAdjacent && (outcome === "failure" || outcome === "criticalFailure")) {
            // #2758: Shadow Chain: "teleported to an empty space within the shadow giant's normal reach" (the text has no degree split).
            const moved = await core.teleportAdjacent(combat, combatant, target);
            if (moved?.moved) text.push(moved.note);
            else gmLines.push(`${item.name}: ${moved?.note ?? "the teleport did not happen"}`);
          }
          if (entry.isolate && (outcome === "failure" || outcome === "criticalFailure")) {
            // #2758: imperceptible to its allies, and they to it, for the window.
            const result = await core.isolate(combat, target, core.alliesOf(combat, target), entry.isolate.seconds);
            if (result?.error) gmLines.push(`${item.name}: ${target.name ?? target.id} is Invisible but the isolation from its allies failed -- rule it by hand`);
            else if (result?.pairs) text.push(`cut off from its allies for ${entry.isolate.seconds} seconds`);
          }
        }
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #2379: ${item.name}'s save failed:`, err?.message ?? err);
      gmLines.push(`${item.name}: the save failed (${err?.message}) -- resolve it by hand`);
    }
  }
  if (entry.trailingFly && !combatant.isDefeated) {
    try {
      const flown = await core.flyAfter(combat, combatant, target, entry.trailingFly.fraction);
      if (flown) text.push(flown);
      else gmLines.push(`${item.name}: after the Strike it can Fly up to ${Math.round(entry.trailingFly.fraction * 100)}% of its Fly Speed -- move it by hand (no usable Fly Speed or route)`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2379: ${item.name}'s Fly failed:`, err?.message ?? err);
      gmLines.push(`${item.name}: the Fly failed (${err?.message}) -- move it by hand`);
    }
  }
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: text.join("; "), tone: core.strikeTone(outcomes) }],
    gmLines,
  };
}
