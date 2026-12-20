/**
 * #2369: executing the four candidate Drain Blood variants (the entries of npc-drain-variants.mjs): the Sabosan, the Drainberry Bush, the
 * Strangleroot and the Fulthrethu. Pure: every Foundry-touching step is injected (`deps`), so this imports only the pure drain step. The
 * dispatch lives in dungeon-combat.mjs (`applyNpcGrabSave`), so there is no cycle. The Anophilex is a passive rider (drain-blood-rider.mjs).
 *
 * `ctx`: { combatant, item, entry, target }. `deps`:
 *  rollSaveFor(victim, dc) -> { outcome } | null (a victim's Fortitude save; null: nothing was rolled and nothing is spent);
 *  rollDamage(formula, type) -> roll; applyDamage(roll, victim, { multiplier }) -> { dealt } (dealt null: unreadable);
 *  conditionValue(actor, slug) -> number; applyCondition(victim, slug, value) -> true | false | "negated" (raises to the value, never lowers);
 *  kill(victim); heal(amount) -> { performed, healed }; grantTempHp(amount) (to the user, the larger-of rule);
 *  heldTargets() -> combatant[] (the creatures the user holds Grabbed right now, read fresh); rollTotal(formula) -> number;
 *  settle?() (awaited between a condition and a read of the HP it may have lowered);
 *  #2746: growBerries(count) -> number of clusters added (the Drainberry Bush), liveBerries?() -> the live count; createEngorged(userCombatant) ->
 *  true | false (the Strangleroot's Blood Engorged effect); markDrainDecay(victimCombatant) -> true | false (the hourly Drained decrease marker).
 *  #2370 (Middenworm): round() -> the combat round NOW; hasRestrictedQuickened(round) -> boolean (the user already has a restricted Quickened
 *  for that round: Quickened does not stack); createEffect(actor, source) (the effect on the user's own actor).
 * Returns `{ performed, text?, tone?, target?, healed?, died?, gmNote? }`; `performed: false` means nothing was spent. Never throws: a
 * failing step is a GM note and the earlier steps stand.
 */
import { drainStep } from "./npc-drain.mjs";
import { VARIANT_ABILITIES } from "./npc-drain-variants.mjs";
import { restrictedQuickenedSource } from "./hear-and-understand.mjs"; // #2370: pure, no Foundry imports

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const hpValueOf = (actor) => {
  const v = actor?.system?.attributes?.hp?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const failed = (outcome) => outcome === "failure" || outcome === "criticalFailure";

/** Applies `slug` raised to `value`: "applied", "present" (already that or more), "negated" or "failed" (threw). */
async function raise(deps, victim, slug, value) {
  try {
    const r = await deps.applyCondition(victim, slug, value);
    return r === true ? "applied" : r === false ? "present" : r === "negated" ? "negated" : "failed";
  } catch (err) {
    console.error(`#2369: applying ${slug} ${value} threw:`, err?.message ?? err);
    return "failed";
  }
}

async function sabosan({ combatant, item, entry, target }, deps) {
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const saved = await deps.rollSaveFor(target, entry.dc);
  if (!saved) return { performed: false };
  const base = { performed: true, target: { id: target.id, name: victim } };
  if (!failed(saved.outcome)) return { ...base, tone: "failure", text: `${victim} resists ${item.name}` };
  const { conditionSlug, value } = entry.variant.onFail;
  const notes = [];
  const parts = [];
  const before = hpValueOf(target.actor);
  const result = await raise(deps, target, conditionSlug, value);
  let landed = false;
  if (result === "applied") {
    landed = true;
    parts.push(`${victim} becomes ${cap(conditionSlug)} ${value}`);
    try { await deps.settle?.(); } catch { /* the read below is what counts */ }
    const after = hpValueOf(target.actor);
    const lost = before !== null && after !== null ? Math.max(0, before - after) : 0;
    if (lost > 0) {
      try {
        await deps.grantTempHp(lost);
        parts.push(`${user} gains ${lost} temporary Hit Points`);
      } catch (err) {
        notes.push(`${user}: could not apply ${lost} temporary Hit Points (${err?.message ?? err}); apply them by hand.`);
      }
    } else notes.push(`${victim}: no HP loss to ${cap(conditionSlug)} ${value} could be read; if it lost Hit Points to the drained condition, give ${user} that many temporary Hit Points by hand.`);
  } else if (result === "present") parts.push(`${victim} is already ${cap(conditionSlug)} ${value} or more (not lowered)`);
  else if (result === "negated") parts.push(`${victim} resists the drain`);
  else notes.push(`${victim}: ${cap(conditionSlug)} ${value} could not be applied; add it by hand and give ${user} temporary Hit Points equal to the HP it cost.`);
  return { ...base, tone: landed ? "success" : "failure", text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

async function drainberry({ item, entry, target }, deps) {
  let held = [];
  try {
    held = deps.heldTargets() ?? [];
  } catch {
    held = [];
  }
  const parts = [];
  const notes = [];
  let rolled = 0;
  let damaged = 0;
  for (const victimC of held) {
    const victim = nameOf(victimC);
    const saved = await deps.rollSaveFor(victimC, entry.dc); // each creature rolls its own save, once
    if (!saved) {
      notes.push(`${victim}: its Fortitude save could not be rolled; resolve ${item.name} for it by hand.`);
      continue;
    }
    rolled += 1;
    if (!failed(saved.outcome)) { parts.push(`${victim} resists`); continue; }
    const crit = saved.outcome === "criticalFailure";
    const spec = crit ? entry.variant.onCritFail : entry.variant.onFail;
    const multiplier = crit ? entry.variant.onCritFail.damageMultiplier : 1;
    let dealt = null;
    let applied = false;
    try {
      const roll = await deps.rollDamage(entry.damage.formula, entry.damage.type);
      const res = await deps.applyDamage(roll, victimC, { multiplier });
      dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
      applied = true;
      parts.push(`${victim} takes ${entry.damage.formula} ${entry.damage.type} damage${multiplier === 2 ? " (doubled)" : ""}`);
    } catch (err) {
      notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${entry.damage.formula} ${entry.damage.type}${multiplier === 2 ? " doubled" : ""} damage by hand.`);
    }
    if (applied && dealt !== 0) damaged += 1;
    const result = await raise(deps, victimC, spec.conditionSlug, spec.value);
    if (result === "applied") parts.push(`${victim} becomes ${cap(spec.conditionSlug)} ${spec.value}`);
    else if (result === "present") parts.push(`${victim} is already ${cap(spec.conditionSlug)} ${spec.value} or more (not lowered)`);
    else if (result === "negated") parts.push(`${victim} resists the drain`);
    else notes.push(`${victim}: ${cap(spec.conditionSlug)} ${spec.value} could not be applied; add it by hand.`);
  }
  if (!rolled) return { performed: false };
  // #2746: "For every creature damaged this way, a cluster of blood berries immediately grows along the bush's branches."
  if (damaged > 0) {
    let added = 0;
    try {
      added = Number(await deps.growBerries?.(damaged)) || 0;
    } catch (err) {
      console.error("#2746: growing blood berries threw:", err?.message ?? err);
    }
    if (added > 0) {
      let live = null;
      try { live = deps.liveBerries?.() ?? null; } catch { live = null; }
      parts.push(`Blood berries: +${added}${Number.isFinite(live) ? ` (now ${live} live clusters)` : ""}`);
    } else notes.push(`A cluster of blood berries should grow for every creature damaged (${damaged} creature${damaged === 1 ? "" : "s"} damaged), but they could not be added to the bush; add them by hand.`);
  }
  return { performed: true, tone: parts.some((p) => /takes|becomes/.test(p)) ? "success" : "failure", target: { id: target.id, name: nameOf(target) }, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

async function strangleroot({ combatant, item, entry, target }, deps) {
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const parts = [];
  const notes = [];
  let landed = false;
  let died = false;
  const { conditionSlug, start, killAt } = entry.variant.firstDrain;
  // The step is read BEFORE the damage: "a creature that's already drained" is the state the Strangleroot found it in.
  const step = drainStep({ conditions: [{ slug: conditionSlug, start }], killAt, maxDrained: null }, { [conditionSlug]: deps.conditionValue(target.actor, conditionSlug) });

  let dealt = null;
  let damageNoted = false; // a thrown damage already has its own GM note
  try {
    const roll = await deps.rollDamage(entry.damage.formula, entry.damage.type);
    const res = await deps.applyDamage(roll, target, { multiplier: 1 });
    dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
    parts.push(`${victim} takes ${entry.damage.formula} ${entry.damage.type} damage`);
    if (dealt !== null && dealt > 0) landed = true;
  } catch (err) {
    damageNoted = true;
    notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${entry.damage.formula} ${entry.damage.type} damage by hand${step.kind === "first" ? `, then ${user} regains that many HP` : ""}.`);
  }

  if (step.kind === "kill") {
    try {
      await deps.kill(target);
      died = true;
      landed = true;
      parts.push(`${victim} dies of ${cap(conditionSlug)} ${killAt}`);
    } catch (err) {
      notes.push(`${victim}: ${item.name} would make it ${cap(conditionSlug)} ${killAt} and kill it, but the death could not be applied (${err?.message ?? err}); mark it dead by hand.`);
    }
  } else {
    const value = step.set[conditionSlug];
    const result = await raise(deps, target, conditionSlug, value);
    if (result === "applied") { landed = true; parts.push(`${victim} becomes ${cap(conditionSlug)} ${value}`); }
    else if (result === "present") parts.push(`${victim} is already ${cap(conditionSlug)} ${value} or more (not lowered)`);
    else if (result === "negated") parts.push(`${victim} resists the drain`);
    else notes.push(`${victim}: ${cap(conditionSlug)} ${value} could not be applied; add it by hand.`);
    // #2746: "A creature's drained condition decreases by 1 per hour": a marker on the victim schedules the hourly decrease (drain-decay.mjs).
    if (result === "applied" || result === "present") {
      let marked = false;
      try { marked = (await deps.markDrainDecay?.(target)) === true; } catch (err) { console.error("#2746: marking the Drained decay threw:", err?.message ?? err); }
      if (marked) parts.push(`${victim}'s Drained decreases by 1 per hour`);
      else notes.push(`A creature's drained condition decreases by 1 per hour, but the decrease could not be scheduled: lower ${victim}'s Drained by hand as the hours pass.`);
    }
  }

  // Reading: dice sum (#3232). "Regains HP equal to the bleed damage dealt" uses the rolled bleed amount (`dealt`, from persistentDamageTaken for a
  // persistent bleed, whose live roll total is 0), not the HP actually lost (0 now, ticks later); the owner may overturn it.
  // Heals only on a first drain: "doesn't gain Hit Points from draining a creature that's already drained".
  let healed = null;
  if (step.kind === "first") {
    const hp = combatant.actor?.system?.attributes?.hp ?? {};
    if (dealt === null) {
      if (!damageNoted) notes.push(`${victim}: the bleed damage ${item.name} dealt could not be read; apply healing equal to it to ${user} by hand.`);
    } else if (dealt > 0) {
      if (!(typeof hp.value === "number" && typeof hp.max === "number")) notes.push(`${user}: its HP could not be read; apply ${dealt} HP of healing by hand.`);
      else {
        const amount = Math.min(dealt, Math.max(0, hp.max - hp.value));
        healed = 0;
        if (amount > 0) {
          try {
            const result = await deps.heal(amount);
            if (result?.performed) healed = result.healed ?? amount;
            else notes.push(`${user}: could not apply ${item.name}'s healing; apply ${amount} HP by hand.`);
          } catch (err) {
            notes.push(`${user}: healing failed (${err?.message ?? err}); apply ${amount} HP by hand.`);
          }
        }
        if (healed > 0) { landed = true; parts.push(`${user} regains ${healed} HP`); }
      }
    }
  }
  // #2746: "uses Drain Blood" is what engorges it (the text does not need the damage to land): 1 hour or until Blood Spray (blood-engorged.mjs).
  let engorged = false;
  try { engorged = (await deps.createEngorged?.(combatant)) === true; } catch (err) { console.error("#2746: making the user blood engorged threw:", err?.message ?? err); }
  if (engorged) parts.push(`${user} becomes blood engorged for 1 hour or until Blood Spray (it loses its bleed immunity)`);
  else notes.push(`${user} becomes blood engorged for 1 hour or until it uses Blood Spray, but the effect could not be added; add the Blood Engorged effect by hand (it loses its bleed immunity while engorged).`);
  return { performed: true, tone: landed ? "success" : "failure", target: { id: target.id, name: victim }, ...(healed ? { healed } : {}), ...(died ? { died: true } : {}), text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

async function fulthrethu({ combatant, item, entry, target }, deps) {
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const parts = [];
  const notes = [];
  const { conditionSlug, value } = entry.variant.floor;
  const result = await raise(deps, target, conditionSlug, value);
  let landed = false;
  if (result === "applied") { landed = true; parts.push(`${victim} becomes ${cap(conditionSlug)} ${value}`); }
  else if (result === "present") parts.push(`${victim} is already ${cap(conditionSlug)} ${value} or more (not lowered)`);
  else if (result === "negated") parts.push(`${victim} resists the drain`);
  else notes.push(`${victim}: ${cap(conditionSlug)} ${value} could not be applied; add it by hand.`);
  if (result !== "negated") {
    const formula = entry.variant.tempHpRoll;
    let total = null;
    try {
      total = Number(await deps.rollTotal(formula));
    } catch (err) {
      notes.push(`${user}: the ${formula} temporary Hit Points could not be rolled (${err?.message ?? err}); roll and apply them by hand.`);
    }
    if (total !== null && !(Number.isFinite(total) && total > 0)) {
      notes.push(`${user}: the ${formula} roll gave no usable total; roll and apply the temporary Hit Points by hand.`);
    } else if (total !== null) {
      try {
        await deps.grantTempHp(total);
        landed = true;
        parts.push(`${user} gains ${total} temporary Hit Points (${formula})`);
      } catch (err) {
        notes.push(`${user}: could not apply ${total} temporary Hit Points (${err?.message ?? err}); apply them by hand.`);
      }
    }
  }
  notes.push(`${user}'s temporary Hit Points last 1 minute (${item.name}); that duration is not tracked: remove them by hand when the minute ends.`);
  return { performed: true, tone: landed ? "success" : "failure", target: { id: target.id, name: victim }, text: parts.join("; "), gmNote: notes.join("\n") };
}

/**
 * #2370: the Middenworm's Blood Drain. The victim rolls Fortitude (not basic); a failure or critical failure makes it Drained 1, or raises an
 * existing Drained by 1 to a maximum of 4 (`drainStep`, no kill). Whatever the save, the worm becomes Quickened until the end of its next
 * turn: a restricted extra action (Strike or Stride) on its NEXT round, created once (Quickened does not stack).
 */
async function middenworm({ combatant, item, entry, target }, deps) {
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const saved = await deps.rollSaveFor(target, entry.dc);
  if (!saved) return { performed: false };
  const parts = [];
  const notes = [];
  let landed = false;
  if (failed(saved.outcome)) {
    const { conditionSlug, value } = entry.variant.onFail;
    // Read fresh after the save's await: a reaction may have changed the condition.
    const step = drainStep({ conditions: [{ slug: conditionSlug, start: value }], killAt: null, maxDrained: entry.variant.maxDrained }, { [conditionSlug]: deps.conditionValue(target.actor, conditionSlug) });
    const next = step.set[conditionSlug];
    const result = await raise(deps, target, conditionSlug, next);
    if (result === "applied") { landed = true; parts.push(`${victim} becomes ${cap(conditionSlug)} ${next}`); }
    else if (result === "present") parts.push(`${victim} is already ${cap(conditionSlug)} ${next} or more (not lowered)`);
    else if (result === "negated") parts.push(`${victim} resists the drain`);
    else notes.push(`${victim}: ${cap(conditionSlug)} ${next} could not be applied; add it by hand (it rises by 1 to a maximum of ${entry.variant.maxDrained}).`);
  } else parts.push(`${victim} resists ${item.name}`);
  const only = entry.variant.quickened.restrictTo.join(" or ");
  try {
    const round = Number(deps.round()) + 1; // read fresh now, after every await above
    if (!Number.isFinite(round)) throw new Error("the combat round is unreadable");
    if (deps.hasRestrictedQuickened(round) === true) parts.push(`${user} is already Quickened (it does not stack)`);
    else {
      await deps.createEffect(combatant.actor, restrictedQuickenedSource({ name: user, abilityName: item.name, restrictTo: entry.variant.quickened.restrictTo, round }));
      landed = true;
      parts.push(`${user} is Quickened until the end of its next turn (${only} only)`);
    }
  } catch (err) {
    notes.push(`${user}: Quickened could not be applied (${err?.message ?? err}); add it by hand for its next turn (${only} only, Climb and Swim are not planned by the module).`);
  }
  return { performed: true, tone: landed ? "success" : "failure", target: { id: target.id, name: victim }, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

/** Runs one of the five candidate variants; anything else is a no-op that spends nothing. */
export async function applyDrainVariant(ctx, deps) {
  const ability = ctx?.entry?.ability;
  if (!VARIANT_ABILITIES.includes(ability)) return { performed: false };
  try {
    switch (ability) {
      case "sabosanDrain": return await sabosan(ctx, deps);
      case "drainberryDrain": return await drainberry(ctx, deps);
      case "strangleDrain": return await strangleroot(ctx, deps);
      case "fulthrethuDrain": return await fulthrethu(ctx, deps);
      case "middenwormDrain": return await middenworm(ctx, deps); // #2370
      default: return { performed: false }; // the Anophilex is a passive rider, never a candidate
    }
  } catch (err) {
    console.error(`#2369: ${ability} threw:`, err?.message ?? err);
    return { performed: true, tone: "failure", target: { id: ctx.target?.id, name: nameOf(ctx.target) }, text: "", gmNote: `${ctx.item?.name ?? "Drain Blood"} could not be fully resolved (${err?.message ?? err}); resolve the rest by hand.` };
  }
}
