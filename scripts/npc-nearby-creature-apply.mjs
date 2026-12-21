/**
 * #1687: executing a reviewed nearby-creature ability (the table of npc-nearby-creature.mjs). The offer
 * (`nearbyCandidate` in dungeon-combat.mjs) has already re-checked range, state and the picked creature; this
 * file only applies the entry's own numbers: the heal, the rider on the picked creature (a basic-save damage
 * roll, or a save whose failure degrees raise a condition), and a linked effect on the user with its temporary
 * HP (the effect itself carries the TempHP rule when `tempHpFromEffect`, so it is not granted twice). Every
 * Foundry-touching step is injected (`deps`) so the file imports nothing.
 */

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/**
 * `ctx`: { combatant, item, entry, hit, target } (`hit.matchedBy` is 'trait' | 'name' | null; `target` is the
 * picked creature's combatant, only for entries with a rider). `deps`:
 * `ctx.count` (#2033) is the live number of matching creatures, for an entry with `healPerMatch`.
 *  heal(formula) -> { performed, healed }; rollSave(target, descriptor) -> outcome | null;
 *  rollDamage(formula, damageType) -> roll; applyBasicSave(roll, outcome, target);
 *  raiseCondition(actor, slug, value) -> { applied }; createEffect(uuid) -> boolean; grantTempHp(actor, amount);
 *  endToggle(abilityName) -> boolean (#3234: turned a toggle off; only called for an entry with `endToggle`).
 * Returns `{ performed, healed?, text, tone, target?, gmNote? }`; `performed: false` means nothing was spent.
 */
export async function applyNearbyCreature(ctx, deps) {
  const { combatant, item, entry, hit, target } = ctx;
  const rider = entry.rider ?? null;
  const parts = [];
  const notes = [];
  let healed = null;
  let done = false;

  // The rider's save comes first so a save that cannot be rolled spends nothing.
  let outcome = null;
  const saves = rider && (rider.kind === "basicSaveDamage" || (rider.kind === "saveCondition" && (!rider.saveOnlyWhenMatchedBy || hit?.matchedBy === rider.saveOnlyWhenMatchedBy)));
  if (saves) {
    if (!target?.actor) return { performed: false };
    outcome = await deps.rollSave(target, { save: rider.save, dc: rider.dc, traits: item.system?.traits?.value ?? [], rollOptions: [] });
    if (!outcome) return { performed: false };
  }

  if (entry.healFormula) {
    const result = await deps.heal(entry.healFormula);
    if (!result?.performed) return { performed: false };
    healed = result.healed ?? 0;
    done = true;
    parts.push(`regains ${healed} HP`);
  }

  if (entry.healPerMatch) {
    // #2033: `amount` per matching creature up to `max`; nothing matching heals nothing and spends nothing
    const count = Number.isInteger(ctx.count) ? ctx.count : 0;
    if (count < 1) return { performed: false };
    const result = await deps.heal(String(Math.min(entry.healPerMatch.max, entry.healPerMatch.amount * count)));
    if (!result?.performed) return { performed: false };
    healed = result.healed ?? 0;
    done = true;
    parts.push(`regains ${healed} HP`);
  }

  let effectMade = false;
  if (entry.effectUuid) {
    effectMade = await deps.createEffect(entry.effectUuid);
    if (effectMade) {
      done = true;
      parts.push("gains its effect");
    } else if (!done && !entry.tempHp) {
      return { performed: false };
    } else {
      notes.push(`${item.name}: could not apply its effect; add it manually.`);
    }
  }

  // The effect's own TempHP rule grants it; the direct write is for an entry without one (or an effect that failed).
  if (entry.tempHp && !(entry.tempHpFromEffect && effectMade)) {
    await deps.grantTempHp(combatant.actor, entry.tempHp);
    done = true;
    parts.push(`${entry.tempHp} temporary HP`);
  }

  if (rider?.kind === "basicSaveDamage") {
    const roll = await deps.rollDamage(rider.formula, rider.damageType);
    await deps.applyBasicSave(roll, outcome, target);
    done = true;
    parts.push(`${nameOf(target)} takes ${rider.damageType} damage (${outcome} ${rider.save} save)`);
  } else if (rider?.kind === "saveCondition") {
    if (!saves) {
      parts.push(`${nameOf(target)} is not saved against`);
    } else {
      const value = outcome === "criticalFailure" ? rider.criticalFailureValue : outcome === "failure" ? rider.failureValue : 0;
      if (value > 0) {
        const { applied } = await deps.raiseCondition(target.actor, rider.condition, value);
        parts.push(applied ? `${nameOf(target)} becomes ${rider.condition} ${value}` : `${nameOf(target)} already ${rider.condition}`);
      } else {
        parts.push(`${nameOf(target)} saves (${outcome})`);
      }
    }
  }

  // #3234: the named prose toggle (Go Dark) ends after the heal and the damage; its failure keeps both.
  if (entry.endToggle) {
    try {
      if (await deps.endToggle(entry.endToggle.ability)) parts.push("its glow reactivates");
    } catch {
      notes.push(`${item.name}: could not switch ${entry.endToggle.ability} off; do it by hand.`);
    }
  }

  if (entry.gmNote) notes.push(entry.gmNote);
  if (!done) return { performed: false };
  return {
    performed: true,
    ...(healed !== null ? { healed } : {}),
    text: parts.join("; "),
    tone: "success",
    ...(target && rider ? { target: { id: target.id, name: nameOf(target) } } : {}),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
