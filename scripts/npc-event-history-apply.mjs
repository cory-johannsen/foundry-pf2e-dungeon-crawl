/**
 * #1688: executing a reviewed event-history ability (the table of npc-event-history.mjs). The offer
 * (`eventHistoryCandidate` in dungeon-combat.mjs) has already re-checked the history and the live target;
 * this file only applies the entry's own numbers: a linked effect, temporary HP (the larger of the existing and
 * the new value, since temp HP never stack), a heal (never above maximum HP, the excess of Soulfire Inhalation
 * as temp HP), and the rider (a flagged condition, healed conditions, an ally's effect, or a save with its
 * degree outcomes). Every Foundry-touching step is injected (`deps`) so the file imports nothing.
 *
 * It also holds the `endsOnHealing` hook pair: Feed on Blood's Drained lasts "until it receives healing of any
 * kind", and PF2e conditions have no such lifetime, so the condition carries
 * `flags.pf2e-dungeon-crawl.endsOnHealing` and a rise of the actor's HP removes it.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/**
 * Applies `entry`. `ctx`: { combat, combatant, item, entry, target, damagedIds, slug }. `deps`:
 *  createEffect(recipient, uuid, until?) -> boolean; grantTempHp(actor, amount); heal(formula) -> { performed, healed };
 *  raiseCondition(actor, slug, value, flags?) -> { applied }; conditionValue(actor, slug) -> number;
 *  removeCondition(actor, slug); lowerCondition(actor, slug, by); rollSave(target, descriptor) -> outcome | null;
 *  recordExpiry(combat, entry); writeImmunity(target, seconds); now() -> world seconds;
 *  minimumStrikeDamage(target, limb) -> { performed, total? } (#1587: the Strike's damage at its minimum).
 * Returns `{ performed, healed?, text, tone, target?, gmNote? }`; `performed: false` means nothing was spent.
 */
export async function applyEventHistory(ctx, deps) {
  const { combatant, item, entry, target, damagedIds = [], victims = null } = ctx; // #2799: `victims` are the combatants a `targets: "damaged"` rider reaches (the damaged ones still standing)
  const parts = [];
  const notes = [];
  let healed = null;
  let done = false;

  // The rider's save comes first so a save that cannot be rolled spends nothing.
  let saved = null;
  if (entry.rider?.kind === "saveOutcomes") {
    if (!target?.actor) return { performed: false };
    const r = entry.rider;
    const outcome = await deps.rollSave(target, { save: r.save, dc: r.dc, traits: item.system?.traits?.value ?? [], rollOptions: [] });
    if (!outcome) return { performed: false };
    saved = outcome;
    done = true;
  }

  // #3610 Distracting Halfling: Tumble Through the target first. No outcome (a timeout) spends nothing; a failed check spends the action (the
  // roll was made, and a retry would reroll it) and applies nothing; a success places the creature past the target and applies the effect.
  if (entry.rider?.kind === "tumbleThenEffect") {
    if (!target?.actor) return { performed: false };
    const tumble = await deps.tumbleThrough(target);
    if (!tumble) return { performed: false };
    if (!tumble.success) return { performed: true, text: `fails to Tumble Through ${nameOf(target)} (${tumble.degree})`, tone: "failure", target: { id: target.id, name: nameOf(target) } };
    const placed = await deps.placeBeyond(target);
    const applied = await deps.createTumbleEffect(target);
    const notes2 = [];
    if (!placed) notes2.push(`${item.name}: no free square past ${nameOf(target)}; the GM places ${nameOf(combatant)}.`);
    if (!applied) notes2.push(`${item.name}: could not apply its effect to ${nameOf(target)}; make them off-guard to the next attack by hand.`);
    return {
      performed: true,
      text: `Tumbles Through ${nameOf(target)}${applied ? `, who is off-guard to the next attack against them` : ""}`,
      tone: applied ? "success" : "failure",
      target: { id: target.id, name: nameOf(target) },
      ...(notes2.length ? { gmNote: notes2.join("\n") } : {}),
    };
  }

  // #1587 Feed: the last Strike's own damage at its minimum, before the heal; nothing is spent when it cannot be dealt.
  if (entry.damage?.kind === "minimumOfStrike") {
    if (!target?.actor) return { performed: false };
    const limb = entry.requirements.find((r) => r.type === "lastActionWas" && r.limb)?.limb;
    const dealt = await deps.minimumStrikeDamage(target, limb);
    if (!dealt?.performed) return { performed: false };
    done = true;
    parts.push(`${nameOf(target)} takes ${dealt.total} damage (the minimum)`);
  }

  if (entry.heal) {
    const formula = entry.heal.perDamaged ? String(entry.heal.perDamaged * (victims ? victims.length : damagedIds.length)) : entry.heal.formula; // #2799: per victim drained when the rider names them
    const result = await deps.heal(formula);
    if (!result?.performed) return { performed: false };
    healed = result.healed ?? 0;
    done = true;
    parts.push(`regains ${healed} HP`);
    if (entry.heal.excessAsTempHp) {
      const excess = Number(formula) - healed;
      if (excess > 0) {
        await deps.grantTempHp(combatant.actor, excess);
        parts.push(`${excess} temporary HP`);
      }
    }
  }

  if (entry.effect) {
    const recipient = entry.rider?.kind === "allyEffect" || entry.rider?.kind === "lastStrikeTargetEffect" ? target : combatant; // #3609: Create Opening goes to the struck opponent
    const ok = recipient?.actor ? await deps.createEffect(recipient, entry.effect.uuid, entry.effect.until ?? null) : false; // #2833: until "endOfTurn" for an effect whose pack copy has no end
    if (ok) {
      done = true;
      parts.push(recipient === combatant ? "gains its effect" : `gives its effect to ${nameOf(recipient)}`);
    } else if (!done) {
      return { performed: false };
    } else {
      notes.push(`${item.name}: could not apply its effect${recipient === combatant ? "" : ` to ${nameOf(recipient)}`}; add it manually.`);
    }
  }

  if (entry.tempHp) {
    await deps.grantTempHp(combatant.actor, entry.tempHp);
    done = true;
    parts.push(`${entry.tempHp} temporary HP`);
  }

  const rider = entry.rider;
  if (rider?.kind === "condition" && rider.targets === "damaged") {
    // #2799: every damaged victim becomes the condition (Suck Blood: "Each victim becomes Drained 1"); one that already has it is reported, not an error.
    const drained = [];
    const already = [];
    for (const victim of victims ?? []) {
      try {
        const { applied } = await deps.raiseCondition(victim.actor, rider.slug, rider.value, rider.endsOnHealing ? { endsOnHealing: true } : null);
        (applied ? drained : already).push(nameOf(victim));
      } catch (err) {
        console.error(`${MODULE_ID} | #2799: ${rider.slug} on ${nameOf(victim)} failed:`, err?.message ?? err);
        notes.push(`${nameOf(victim)}: ${rider.slug} ${rider.value} could not be applied; add it by hand.`);
      }
    }
    done = true;
    if (drained.length) parts.push(`${drained.join(", ")} become${drained.length === 1 ? "s" : ""} ${rider.slug} ${rider.value}`);
    if (already.length) parts.push(`${already.join(", ")} already ${rider.slug}`);
  } else if (rider?.kind === "condition") {
    const { applied } = await deps.raiseCondition(target.actor, rider.slug, rider.value, rider.endsOnHealing ? { endsOnHealing: true } : null);
    done = true;
    parts.push(applied ? `${nameOf(target)} becomes ${rider.slug} ${rider.value}${rider.endsOnHealing ? " until healed" : ""}` : `${nameOf(target)} already ${rider.slug}`);
  } else if (rider?.kind === "healConditions") {
    for (const slug of rider.remove) {
      if (deps.conditionValue(combatant.actor, slug) > 0) {
        await deps.removeCondition(combatant.actor, slug);
        parts.push(`no longer ${slug}`);
      }
    }
    if (rider.reduce && deps.conditionValue(combatant.actor, rider.reduce.slug) > 0) {
      await deps.lowerCondition(combatant.actor, rider.reduce.slug, rider.reduce.by);
      parts.push(`${rider.reduce.slug} lowered by ${rider.reduce.by}`);
    }
    done = true;
  } else if (rider?.kind === "saveOutcomes") {
    const out = await applySaveOutcome({ ctx, deps, saved, notes });
    parts.push(out.text);
    if (out.healed !== null) healed = (healed ?? 0) + out.healed;
  }

  if (!done) return { performed: false };
  const summary = parts.length ? parts.join("; ") : "no effect";
  return {
    performed: true,
    ...(healed !== null ? { healed } : {}),
    text: summary,
    tone: "success",
    ...(target && entry.rider ? { target: { id: target.id, name: nameOf(target) } } : {}),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

const DEGREE_KEY = { criticalSuccess: "success", success: "success", failure: "failure", criticalFailure: "criticalFailure" };

/** The save rider: immunity in every outcome, then the degree's condition, the already-affected rule and the heal. */
async function applySaveOutcome({ ctx, deps, saved, notes }) {
  const { combat, combatant, item, entry, target } = ctx;
  const rider = entry.rider;
  if (rider.immunityMinutes) await deps.writeImmunity(target, rider.immunityMinutes * 60);
  const spec = rider.outcomes[DEGREE_KEY[saved]] ?? {};
  const label = `${nameOf(target)} ${saved === "criticalSuccess" ? "critically succeeds" : saved === "criticalFailure" ? "critically fails" : saved === "failure" ? "fails" : "succeeds"} the ${rider.save} save`;
  if (!spec.condition && !spec.heal) return { text: `${label}, no effect`, healed: null };

  const out = [label];
  const cond = spec.condition;
  const existing = cond ? deps.conditionValue(target.actor, cond.slug) : 0;
  const already = spec.whenAlready && cond && existing > 0 && spec.whenAlready.slug === cond.slug ? spec.whenAlready : null;
  const expire = async (slugToExpire, seconds) => {
    const now = deps.now();
    await deps.recordExpiry(combat, {
      targetId: target.id,
      conditionSlug: slugToExpire,
      expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(seconds / 6), turn: combat.turn ?? 0 } },
      expiresAtWorldTime: now + seconds,
      source: item.name,
    });
  };
  let healAllowed = true;
  let healed = null;
  if (cond && already?.increaseBy) {
    // Already affected: its value rises (to a maximum) instead of a fresh application, and nothing heals.
    const next = Math.min(already.max ?? Infinity, existing + already.increaseBy);
    if (next > existing) await deps.raiseCondition(target.actor, cond.slug, next);
    out.push(`${cond.slug} ${existing} -> ${Math.max(next, existing)}`);
    healAllowed = !already.noHeal;
  } else if (cond) {
    const { applied } = await deps.raiseCondition(target.actor, cond.slug, cond.value);
    out.push(`${cond.slug} ${cond.value}`);
    if (applied && cond.minutes) await expire(cond.slug, cond.minutes * 60);
    if (already?.also) {
      const also = await deps.raiseCondition(target.actor, already.also.slug, already.also.value ?? 1);
      out.push(`also ${already.also.slug}`);
      if (also.applied && already.also.rounds) await expire(already.also.slug, already.also.rounds * 6);
    }
  }
  if (spec.heal && healAllowed) {
    const result = await deps.heal(spec.heal);
    if (result?.performed) {
      healed = result.healed ?? 0;
      out.push(`${nameOf(combatant)} regains ${healed} HP`);
    } else notes.push(`${item.name}: the healing could not be applied; apply ${spec.heal} by hand.`);
  }
  return { text: out.join(", "), healed };
}

// --- endsOnHealing ----------------------------------------------------------

/** actor key -> its HP before the latest HP-changing update (kept only for actors carrying a flagged condition). */
const hpBefore = new Map();
const keyOf = (actor) => actor?.uuid ?? actor?.id ?? null;
const hpChange = (changes) => changes?.system?.attributes?.hp?.value;

/** Condition items on `actor` flagged to end when the actor is healed. */
export function endsOnHealingConditions(actor) {
  return Array.from(actor?.items ?? []).filter((i) => i?.type === "condition" && i.flags?.[MODULE_ID]?.endsOnHealing);
}

/** `preUpdateActor`: remembers the HP an actor with a flagged condition had before the update. */
export function rememberHpBeforeHealingUpdate(actor, changes) {
  try {
    const key = keyOf(actor);
    if (!key || typeof hpChange(changes) !== "number") return;
    if (endsOnHealingConditions(actor).length && Number.isFinite(actor?.system?.attributes?.hp?.value)) hpBefore.set(key, actor.system.attributes.hp.value);
    else hpBefore.delete(key);
  } catch (err) {
    console.error(`${MODULE_ID} | #1688: remembering HP before a healing update failed:`, err?.message);
  }
}

/**
 * `updateActor`: HP rose (any amount, any source) -> every flagged condition ends. HP loss and unchanged HP leave
 * it, as do temp HP changes. Active GM only. Resolves true when something was removed.
 */
export async function handleEndsOnHealingActorUpdate(actor, changes, _options = {}, deps = {}) {
  try {
    if (typeof hpChange(changes) !== "number") return false;
    const key = keyOf(actor);
    const before = key ? hpBefore.get(key) : undefined;
    if (key) hpBefore.delete(key);
    const isGm = deps.users ? deps.users.activeGM?.isSelf : (globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM);
    if (!isGm) return false;
    const after = actor?.system?.attributes?.hp?.value;
    if (!Number.isFinite(before) || !Number.isFinite(after) || !(after > before)) return false;
    const flagged = endsOnHealingConditions(actor);
    for (const condition of flagged) await condition.delete();
    return flagged.length > 0;
  } catch (err) {
    console.error(`${MODULE_ID} | #1688: ending a condition on healing failed:`, err?.message);
    return false;
  }
}
