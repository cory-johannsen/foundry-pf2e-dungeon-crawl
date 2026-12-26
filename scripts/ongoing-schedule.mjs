/**
 * #2381: the clock of the ongoing-effect abilities (npc-ongoing-execute.mjs makes the record, this file runs what happens to it over time).
 *
 *  - A repeat save (Braincloud once per day, Dancer's Curse once per hour) is due when world time reaches the record's `nextSaveAt`. An AI-
 *    controlled creature rolls it at the start of its turn (`runTurnStartSaves`, through the module's own save path): a pass ends exactly that
 *    effect and the condition items it granted (a curse through #1096's `removeCurse`, so counteract and the curse card keep working); a
 *    failure sets the next save one step on. A player character is never rolled for: one GM whisper ("<name> may attempt a new Will DC <n>
 *    save against <ability>") and the next save one step on, at turn start or, outside combat, when world time passes it.
 *  - A stacking value (the Caresses) falls by 1 at each 24 hours of world time (`decayStep`), and the effect ends at 0 (`runWorldTimeDecay`).
 *  - Vanth's curse rises by 1 each time the target gains dying, to its maximum (`onConditionGained`); only a failure or critical failure does.
 *  - An attack by the source on a creature carrying its group C record (`onAttacked`, from the attack-roll chat message through
 *    `handleOngoingAttack`): per the entry's `attacked` rule the effect ends now (Worm Trill, a failure), ends at the end of the source's turn
 *    (`freeAtEndOf`, ended by `runTurnEnd` from the `pf2e.endTurn` hook; Beckoning Call, a failure), allows a new Will save at the start of the
 *    carrier's next turn (`attackSave`, rolled by `runTurnStartSaves`; Beckoning Call, a critical failure) or changes nothing (Worm Trill, a
 *    critical failure).
 *
 *  - #2764 (Spray Pollen): `by: "anyone"` -- an attack roll by anyone against the carrier or one of its allies (`onAttackedByAnyone`) ends a
 *    failure now and leaves a critical failure alone; `repeat: { atTurnEnd: true }` -- a new save at the end of the carrier's own turn
 *    (`runTurnEnd`): a success ends the effect and grants the immunity the text gives ("succeeds at any save"), a failure changes nothing, a
 *    player character is only whispered about. The module sees attack rolls only: any other hostile action is the GM's call.
 *
 * Each decay, rise or end is posted as one line. The time base is world time, an owner-review point of the spec. This file never imports
 * dungeon-combat.mjs (#2388): `deps` is { entryByKey(key), isAgentControlled(combatant), rollSave(combatant, { save, dc, traits }) -> degree |
 * null, post(html), whisper(html), actors() -> actor[], worldTime(), setImmunity(combat, itemId, targetId, worldSeconds) (#2764), alliesOf(combatant) -> combatant[] (#2764) }.
 */
import { ongoingOf, saveDue, decayStep, loadOngoingTable, getOngoingTable } from "./npc-ongoing-effects.mjs";
import { curseOf, removeCurse } from "./curse.mjs";
import { deleteOnEachSegmentOf } from "./troop-segments.mjs"; // #3479

const MODULE_ID = "pf2e-dungeon-crawl";
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const nameOf = (actor) => actor?.name ?? actor?.id ?? "The creature";
const titleCase = (s) => String(s).replace(/(^|-)([a-z])/g, (_m, a, b) => (a ? " " : "") + b.toUpperCase());
const stepWords = (seconds) => (seconds % 86400 === 0 ? `${seconds / 86400 === 1 ? "once per day" : `every ${seconds / 86400} days`}` : seconds % 3600 === 0 ? `${seconds / 3600 === 1 ? "once per hour" : `every ${seconds / 3600} hours`}` : `every ${seconds} seconds`);

/** Every module effect on `actor` carrying an ongoing record: `[{ effect, record }]`. */
export function recordsOf(actor) {
  return list(actor?.itemTypes?.effect).map((effect) => ({ effect, record: ongoingOf(effect) })).filter((r) => r.record);
}

/** The records on `actor` whose repeat save is due at world time `now`. */
export function dueRepeatSaves(actor, now) {
  return recordsOf(actor).filter(({ record }) => saveDue(record, now));
}

async function writeRecord(effect, record) {
  if (typeof effect?.setFlag === "function") return effect.setFlag(MODULE_ID, "ongoing", record);
  if (typeof effect?.update === "function") return effect.update({ [`flags.${MODULE_ID}.ongoing`]: record });
  return null;
}

/** Ends `effect` and what it granted: a curse through #1096's removeCurse, anything else by deleting the effect and the condition items this
 * use created. A condition the use only raised (it was there already) is lowered by the value the record gave it. */
async function endOngoing(actor, effect, record, reason, deps) {
  const granted = [...new Set([...(record.grantedItemIds ?? []), ...(curseOf(effect)?.grantedItemIds ?? [])])];
  if (curseOf(effect)) {
    await removeCurse(effect, { reason }, { announce: deps.post, whisper: deps.whisper });
  } else {
    const ids = granted.filter((id) => !actor.items?.get || actor.items.get(id));
    await deleteOnEachSegmentOf(actor, [effect.id, ...ids]); // #3479: the copies on a troop's other segments go too
    await deps.post?.(`<p>${esc(record.sourceAbility)} on <strong>${esc(nameOf(actor))}</strong> ends (${esc(reason)}).</p>`);
  }
  for (const grant of record.grants ?? []) {
    const cond = actor.getCondition?.(grant.slug);
    if (cond && !granted.includes(cond.id) && grant.value) for (let i = 0; i < grant.value; i++) await actor.decreaseCondition?.(grant.slug);
  }
}

/** #3297: ends one module record on a combatant the general Fascinated rule freed: its condition-expiry entries go first (as `onAttacked` does), then
 * `endOngoing` with the world chat as `post`. `carrier` is the combatant. Throws as `endOngoing` does (the caller guards). */
export async function endOngoingRecord(combat, carrier, effect, record, reason) {
  await dropExpiry(combat, carrier.id, record.sourceAbility);
  await endOngoing(carrier.actor, effect, record, reason, { post: (html) => globalThis.ChatMessage?.create?.({ content: html }) });
}

/** #3297: `entryByKey(key)` over the loaded ongoing table (loading it first); a table that cannot load answers null for every key. Never throws. */
export async function ongoingEntryLookup() {
  try { await loadOngoingTable(); } catch (err) { console.error(`${MODULE_ID} | #3297: the ongoing table did not load:`, err?.message ?? err); }
  return (key) => list(getOngoingTable()).find((e) => e.key === key) ?? null;
}

/** Resolves one due save for `actor` (a creature `combatant` the module rolls for, or a whisper for a player character). */
async function resolveDue(actor, combatant, { effect, record }, deps, now) {
  const entry = deps.entryByKey?.(record.key);
  if (!entry?.repeat && !record.attackSave) return;
  // A repeat save moves the next one a step on; the single save an attack allows (attackSave) is spent whatever the result.
  const spent = { ...record, nextSaveAt: null, attackSave: false };
  const next = entry?.repeat ? now + entry.repeat.everySeconds : null;
  const stays = entry?.repeat ? { ...record, nextSaveAt: next } : spent;
  const again = entry?.repeat ? stepWords(entry.repeat.everySeconds) : "it was attacked";
  const name = nameOf(actor);
  if (!deps.isAgentControlled(combatant)) {
    await writeRecord(effect, stays);
    await deps.whisper?.(`<p>${esc(name)} may attempt a new Will DC ${record.save.dc} save against ${esc(record.sourceAbility)} (${again}).</p>`);
    return;
  }
  const outcome = await deps.rollSave(combatant, { save: record.save.stat, dc: record.save.dc, traits: record.traits ?? [] });
  if (outcome === "success" || outcome === "criticalSuccess") {
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalSuccess" ? "critically succeeds" : "succeeds"} the new Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} ends.</p>`);
    await endOngoing(actor, effect, record, "a new save passed", deps);
  } else if (outcome === "failure" || outcome === "criticalFailure") {
    await writeRecord(effect, stays);
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalFailure" ? "critically fails" : "fails"} the new Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} stays${entry?.repeat ? ` (next save ${stepWords(entry.repeat.everySeconds)})` : ""}.</p>`);
  }
}

/** The start of `combatant`'s turn: every repeat save of theirs that is due. */
export async function runTurnStartSaves(combat, combatant, deps) {
  const actor = combatant?.actor;
  if (!actor) return;
  const now = deps.worldTime();
  for (const due of dueRepeatSaves(actor, now)) {
    try {
      await resolveDue(actor, combatant, due, deps, now);
    } catch (err) {
      console.error(`${MODULE_ID} | #2381: ${due.record.sourceAbility}'s repeat save for ${nameOf(actor)} failed:`, err?.message ?? err);
    }
  }
  await whisperAttackTargets(combat, combatant, deps, now);
}

/** #2765: a player character's turn under False Foe is a GM whisper (the module does not play its turn): who it must reach and attack. */
async function whisperAttackTargets(combat, combatant, deps, now) {
  if (deps.isAgentControlled?.(combatant) === true) return;
  for (const { record } of recordsOf(combatant.actor)) {
    if (deps.entryByKey?.(record.key)?.compulsion?.kind !== "attackTarget") continue;
    if (typeof record.expiresAt === "number" && now > record.expiresAt) continue;
    const chosen = list(combat?.combatants).find((c) => c?.id === record.chosenId);
    if (!chosen || chosen.isDefeated) continue;
    try {
      const foe = esc(chosen.name ?? chosen.actor?.name ?? "the chosen creature");
      await deps.whisper?.(`<p>${esc(nameOf(combatant.actor))} believes ${foe} is its mortal foe: it must spend all its actions to reach and attack ${foe} (${esc(record.sourceAbility)}).</p>`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2765: whispering ${record.sourceAbility} for ${nameOf(combatant.actor)} failed:`, err?.message ?? err);
    }
  }
}

/** World time has moved to `now`: every stacking value steps down, and a player character's due save is whispered to the GM. */
export async function runWorldTimeDecay(now, deps) {
  for (const actor of deps.actors?.() ?? []) {
    for (const due of recordsOf(actor)) {
      try {
        const { effect, record } = due;
        if (record.decay) {
          const step = decayStep(record, now);
          const was = Number(record.grants?.[0]?.value) || 0;
          if (step.value !== was) {
            const slug = record.grants[0].slug;
            for (let i = 0; i < was - step.value; i++) await actor.decreaseCondition?.(slug);
            const next = { ...record, grants: [{ slug, value: step.value }], decay: { ...record.decay, nextAt: step.nextAt } };
            await writeRecord(effect, next);
            await deps.post?.(`<p>${esc(nameOf(actor))}'s ${esc(titleCase(slug))} from ${esc(record.sourceAbility)} falls to ${step.value}.</p>`);
            if (step.ended) await endOngoing(actor, effect, next, `the ${slug} value decayed to 0`, deps);
            continue;
          }
        }
        if (actor.type === "character" && saveDue(record, now)) await resolveDue(actor, { actor }, due, { ...deps, isAgentControlled: () => false }, now);
      } catch (err) {
        console.error(`${MODULE_ID} | #2381: the clock for ${nameOf(actor)} failed:`, err?.message ?? err);
      }
    }
  }
}

/** `actor` gained the condition `slug`: Vanth's stupefied value rises by 1 (to its maximum) on each gain of dying, for a failure or critical failure. */
export async function onConditionGained(actor, slug, deps) {
  if (!actor || slug !== "dying") return;
  for (const { effect, record } of recordsOf(actor)) {
    const entry = deps.entryByKey?.(record.key);
    if (!entry?.dyingRaise || !["failure", "criticalFailure"].includes(record.outcome)) continue;
    const grantSlug = record.grants?.[0]?.slug;
    const was = Number(record.grants?.[0]?.value) || 0;
    const value = Math.min(entry.dyingRaise.max, was + 1);
    if (!grantSlug || value === was) continue;
    try {
      const current = Number(actor.getCondition?.(grantSlug)?.value) || was;
      if (value > current) await actor.increaseCondition?.(grantSlug, { value: value - current });
      await writeRecord(effect, { ...record, grants: [{ slug: grantSlug, value }] });
      await deps.post?.(`<p>${esc(nameOf(actor))}'s ${esc(titleCase(grantSlug))} from ${esc(record.sourceAbility)} rises to ${value} (it gained the dying condition).</p>`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2381: raising ${record.sourceAbility} on ${nameOf(actor)} failed:`, err?.message ?? err);
    }
  }
}

/** The combat `actor` fights in (its own combatant's, else the first combat listing it), or null. */
function combatOfActor(actor) {
  const own = actor?.combatant?.combat;
  if (own) return own;
  const all = globalThis.game?.combats;
  return list(all?.contents ?? all).find((c) => list(c?.combatants).some((cc) => cc?.actor === actor)) ?? null;
}

/** Registers the five hooks (called once from module.mjs). `deps()` builds the deps bag (it may be async); only the active GM's client acts, once. */
export function registerOngoingHooks(Hooks, { isActiveGM, deps }) {
  Hooks.on("updateWorldTime", async (worldTime) => {
    if (!isActiveGM()) return;
    await runWorldTimeDecay(worldTime, await deps());
  });
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!isActiveGM() || (changes?.turn === undefined && changes?.round === undefined)) return;
    await runTurnStartSaves(combat, combat?.combatant ?? null, await deps());
  });
  Hooks.on("pf2e.endTurn", async (combatant, combat) => {
    if (!isActiveGM()) return;
    await runTurnEnd(combat ?? combatant?.combat, combatant?.id, await deps());
  });
  // #2765: the creature took damage (pf2e's applyDamage writes the HP update with `damageTaken` > 0, temp HP included; healing is negative)
  Hooks.on("updateActor", async (actor, _changes, options) => {
    if (!(options?.damageTaken > 0) || !isActiveGM()) return;
    const combat = combatOfActor(actor);
    const victim = list(combat?.combatants).find((c) => c?.actor === actor);
    if (victim) await onDamaged(combat, victim, await deps());
  });
  Hooks.on("createItem", async (item) => {
    if (!isActiveGM() || item?.type !== "condition") return;
    await onConditionGained(item.actor ?? item.parent ?? null, item.slug ?? item.system?.slug, await deps());
  });
}

/**
 * The deps bag the hooks run with, built from `core` (dungeon-combat.mjs's ONGOING_SCHEDULE_CORE, #2388): loadTable(), table(), rollSave(combatant,
 * { save, dc, traits }), post(html), whisper(html). `actors()` is every creature that can carry a record: the world's actors and the actors of every
 * scene's tokens (an unlinked token's synthetic actor is its own creature), each once.
 */
export async function scheduleDeps(core) {
  await core.loadTable();
  return {
    entryByKey: (key) => list(core.table()).find((e) => e.key === key) ?? null,
    isAgentControlled: (combatant) => combatant?.getFlag?.(MODULE_ID, "agentControlled") === true,
    rollSave: core.rollSave,
    setImmunity: core.setImmunity, // #2764: a succeeded end-of-turn save grants the text's immunity
    post: core.post,
    whisper: core.whisper,
    worldTime: () => globalThis.game?.time?.worldTime ?? 0,
    actors: () => {
      const seen = new Map();
      for (const actor of list(globalThis.game?.actors)) seen.set(actor.uuid ?? actor.id, actor);
      for (const scene of list(globalThis.game?.scenes)) for (const token of list(scene?.tokens)) if (token?.actor) seen.set(token.actor.uuid ?? token.actor.id, token.actor);
      return [...seen.values()];
    },
  };
}


/** Removes the condition-expiry entries `source` made for combatant `targetId`, so a later condition from elsewhere is not taken by them. */
async function dropExpiry(combat, targetId, source) {
  const entries = list(combat?.getFlag?.(MODULE_ID, "npcAbilityExpiry"));
  const kept = entries.filter((e) => !(e?.targetId === targetId && e?.source === source));
  if (kept.length !== entries.length) await combat.setFlag(MODULE_ID, "npcAbilityExpiry", kept);
}

/**
 * `attackerId` attacked `victim` (a combatant): for each group C record the victim carries from that attacker, the entry's `attacked` rule for the
 * record's outcome (failure or critical failure): "free" ends the effect now, "freeAtEndOfSourceTurn" marks it to end when the attacker's turn
 * ends, "saveNextTurn" allows one new Will save at the start of the victim's next turn, "keep" changes nothing. An attack by anyone else changes
 * nothing. deps: { entryByKey, post, worldTime }.
 */
export async function onAttacked(combat, victim, attackerId, deps) {
  const actor = victim?.actor;
  if (!actor || attackerId == null) return;
  for (const { effect, record } of recordsOf(actor)) {
    if (record.sourceCombatantId !== attackerId) continue;
    const rule = deps.entryByKey?.(record.key)?.attacked ?? record.attacked; // #2765: a record may carry its own rule (Luring Cry)
    if (!rule || rule.by === "anyone" || rule.trigger === "damage") continue; // #2764: an "anyone" rule is read by onAttackedByAnyone; #2765: a damage rule (Compel Condemned) is `onDamaged`'s
    try {
      const mode = record.outcome === "criticalFailure" ? rule.criticalFailure : rule.failure;
      if (mode === "free") {
        await dropExpiry(combat, victim.id, record.sourceAbility);
        await endOngoing(actor, effect, record, "the creature was attacked", deps);
      } else if (mode === "freeAtEndOfSourceTurn") await writeRecord(effect, { ...record, freeAtEndOf: attackerId });
      else if (mode === "saveNextTurn") await writeRecord(effect, { ...record, attackSave: true, nextSaveAt: deps.worldTime?.() ?? 0 });
    } catch (err) {
      console.error(`${MODULE_ID} | #2381: ${record.sourceAbility}'s attacked rule for ${nameOf(actor)} failed:`, err?.message ?? err);
    }
  }
}

/**
 * #2764: an attack by `attackerId` on `victim` ends the records whose entry's `attacked.by` is "anyone" (Spray Pollen: "if anyone takes a
 * hostile action against the creature or its allies") on every carrier that is the victim or has the victim as an ally: a failure is freed
 * ("free"), a critical failure is kept. deps: { entryByKey, post, worldTime, alliesOf(combatant) -> combatant[] }.
 */
export async function onAttackedByAnyone(combat, victim, attackerId, deps) {
  if (!victim || attackerId == null) return;
  for (const carrier of list(combat?.combatants)) {
    if (!carrier?.actor || carrier.id === attackerId) continue; // a creature never hostile-acts on itself
    const mine = recordsOf(carrier.actor).filter(({ record }) => deps.entryByKey?.(record.key)?.attacked?.by === "anyone");
    if (!mine.length) continue;
    const involved = carrier.id === victim.id || list(deps.alliesOf?.(carrier)).some((c) => c?.id === victim.id);
    if (!involved) continue;
    for (const { effect, record } of mine) {
      try {
        const rule = deps.entryByKey(record.key).attacked;
        const mode = record.outcome === "criticalFailure" ? rule.criticalFailure : rule.failure;
        if (mode !== "free") continue;
        await dropExpiry(combat, carrier.id, record.sourceAbility);
        await endOngoing(carrier.actor, effect, record, carrier.id === victim.id ? "the creature was attacked" : "its ally was attacked", deps);
      } catch (err) {
        console.error(`${MODULE_ID} | #2764: ${record.sourceAbility}'s hostile-action rule for ${nameOf(carrier.actor)} failed:`, err?.message ?? err);
      }
    }
  }
}

/**
 * #2765: `victim` (a combatant) took damage (an `updateActor` whose options carry a positive `damageTaken`): for each record it carries whose entry's
 * `attacked` rule is triggered by damage (Compel Condemned), a failure is ended now with the entry's `immuneOnFree` seconds of immunity to the ability,
 * and a critical failure keeps it (`keep`). Damage from anyone counts. deps: { entryByKey, post, worldTime, setImmunity(combat, itemId, targetId, until) }.
 */
export async function onDamaged(combat, victim, deps) {
  const actor = victim?.actor;
  if (!actor) return;
  for (const { effect, record } of recordsOf(actor)) {
    const entry = deps.entryByKey?.(record.key);
    const rule = entry?.attacked;
    if (rule?.trigger !== "damage") continue;
    try {
      const mode = record.outcome === "criticalFailure" ? rule.criticalFailure : rule.failure;
      if (mode !== "free") continue;
      await dropExpiry(combat, victim.id, record.sourceAbility);
      await endOngoing(actor, effect, record, "the creature took damage", deps);
      if (rule.immuneOnFree && record.itemId) await deps.setImmunity?.(combat, record.itemId, victim.id, (deps.worldTime?.() ?? 0) + rule.immuneOnFree);
    } catch (err) {
      console.error(`${MODULE_ID} | #2765: ${record.sourceAbility}'s damage rule for ${nameOf(actor)} failed:`, err?.message ?? err);
    }
  }
}

const ROUND_SECONDS = 6;

/** #3799: moves the condition-expiry entries `source` made for combatant `targetId` in by `seconds` (the clock end, and the round the
 * round-counted expiry names, by the rounds those seconds make): one read of the flag array, one write. */
async function shortenExpiry(combat, targetId, source, seconds) {
  const entries = list(combat?.getFlag?.(MODULE_ID, "npcAbilityExpiry"));
  const rounds = Math.ceil(seconds / ROUND_SECONDS);
  let changed = false;
  const next = entries.map((e) => {
    if (e?.targetId !== targetId || e?.source !== source) return e;
    changed = true;
    const round = e.expiry?.untilRoundTurn;
    return {
      ...e,
      ...(round && typeof round.round === "number" ? { expiry: { ...e.expiry, untilRoundTurn: { ...round, round: round.round - rounds } } } : {}),
      ...(typeof e.expiresAtWorldTime === "number" ? { expiresAtWorldTime: e.expiresAtWorldTime - seconds } : {}),
    };
  });
  if (changed) await combat.setFlag(MODULE_ID, "npcAbilityExpiry", next);
}

/** #3799: whether a reducing record has already run out: its time is up, or every condition it granted is gone (the expiry sweep removed them). */
function reducingRecordOver(actor, record, now) {
  if (typeof record.expiresAt === "number" && now >= record.expiresAt) return true;
  const ids = list(record.grantedItemIds);
  return ids.length > 0 && typeof actor?.items?.get === "function" && ids.every((id) => !actor.items.get(id));
}

/**
 * #3799: the end-of-turn save of a record that carries `turnEndReduceSeconds` (Paralyze's critical failure: a new Will save "to reduce the remaining
 * duration by 1 round, or end it entirely on a critical success"). A critical success ends the effect; a success takes the field off the record and the
 * expiry entries, and ends it when nothing is left; a failure or critical failure changes nothing. A player character is whispered about.
 */
async function resolveReducingSave(combat, carrier, { effect, record }, deps) {
  const actor = carrier.actor;
  const name = nameOf(actor);
  const now = deps.worldTime?.() ?? 0;
  if (reducingRecordOver(actor, record, now)) {
    await dropExpiry(combat, carrier.id, record.sourceAbility);
    await endOngoing(actor, effect, record, "its time ran out", deps);
    return;
  }
  if (!deps.isAgentControlled(carrier)) {
    await deps.whisper?.(`<p>${esc(name)} may attempt a new Will DC ${record.save.dc} save against ${esc(record.sourceAbility)} (at the end of each of its turns): a success shortens it by ${record.turnEndReduceSeconds === ROUND_SECONDS ? "1 round" : `${record.turnEndReduceSeconds} seconds`}, a critical success ends it.</p>`);
    return;
  }
  const outcome = await deps.rollSave(carrier, { save: record.save.stat, dc: record.save.dc, traits: record.traits ?? [] });
  if (outcome === "criticalSuccess") {
    await deps.post?.(`<p>${esc(name)} critically succeeds the Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} ends.</p>`);
    await dropExpiry(combat, carrier.id, record.sourceAbility);
    await endOngoing(actor, effect, record, "a new save passed", deps);
  } else if (outcome === "success") {
    const expiresAt = (record.expiresAt ?? now) - record.turnEndReduceSeconds;
    const left = expiresAt - now;
    const rounds = Math.ceil(left / ROUND_SECONDS);
    await deps.post?.(`<p>${esc(name)} succeeds the Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} ${left > 0 ? `shortens to ${rounds} round${rounds === 1 ? "" : "s"}` : "ends"}.</p>`);
    if (left > 0) {
      await writeRecord(effect, { ...record, expiresAt });
      await shortenExpiry(combat, carrier.id, record.sourceAbility, record.turnEndReduceSeconds);
    } else {
      await dropExpiry(combat, carrier.id, record.sourceAbility);
      await endOngoing(actor, effect, record, "a new save passed", deps);
    }
  } else if (outcome === "failure" || outcome === "criticalFailure") {
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalFailure" ? "critically fails" : "fails"} the new Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} stays.</p>`);
  }
}

/** The new save a `turnEndSave` record allows at the end of its carrier's own turn (#2764); a success ends it and grants the immunity.
 * #3799: a record with `turnEndReduceSeconds` shortens instead (resolveReducingSave). */
async function resolveTurnEndSave(combat, carrier, { effect, record }, deps) {
  if (typeof record.turnEndReduceSeconds === "number" && record.turnEndReduceSeconds > 0) return resolveReducingSave(combat, carrier, { effect, record }, deps);
  const name = nameOf(carrier.actor);
  if (!deps.isAgentControlled(carrier)) {
    await deps.whisper?.(`<p>${esc(name)} may attempt a new Will DC ${record.save.dc} save against ${esc(record.sourceAbility)} (at the end of each of its turns).</p>`);
    return;
  }
  const outcome = await deps.rollSave(carrier, { save: record.save.stat, dc: record.save.dc, traits: record.traits ?? [] });
  if (outcome === "success" || outcome === "criticalSuccess") {
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalSuccess" ? "critically succeeds" : "succeeds"} the new Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} ends.</p>`);
    if (record.successImmuneSeconds && record.sourceItemId) await deps.setImmunity?.(combat, record.sourceItemId, carrier.id, deps.worldTime() + record.successImmuneSeconds);
    await endOngoing(carrier.actor, effect, record, "a new save passed", deps);
  } else if (outcome === "failure" || outcome === "criticalFailure") {
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalFailure" ? "critically fails" : "fails"} the new Will DC ${record.save.dc} save: ${esc(record.sourceAbility)} stays.</p>`);
  }
}

/** The end of combatant `endedId`'s turn: every record marked to end then (`freeAtEndOf`) is ended, and the ended combatant's own records that allow a
 * save at the end of each of its turns (`endTurnSave`, False Foe's critical success) get it. */
export async function runTurnEnd(combat, endedId, deps) {
  if (endedId == null) return;
  const carrier = list(combat?.combatants).find((c) => c?.id === endedId);
  for (const due of recordsOf(carrier?.actor).filter(({ record }) => record.turnEndSave === true)) {
    try {
      await resolveTurnEndSave(combat, carrier, due, deps);
    } catch (err) {
      console.error(`${MODULE_ID} | #2764: ${due.record.sourceAbility}'s end-of-turn save for ${nameOf(carrier.actor)} failed:`, err?.message ?? err);
    }
  }
  for (const victim of list(combat?.combatants)) {
    for (const { effect, record } of recordsOf(victim?.actor)) {
      if (record.freeAtEndOf !== endedId) continue;
      try {
        await dropExpiry(combat, victim.id, record.sourceAbility);
        await endOngoing(victim.actor, effect, record, victim.id === endedId ? "its first turn ended" : "freed when it was attacked", deps); // #2765: False Foe's success frees its own carrier
      } catch (err) {
        console.error(`${MODULE_ID} | #2381: ending ${record.sourceAbility} for ${nameOf(victim.actor)} failed:`, err?.message ?? err);
      }
    }
  }
  const ended = list(combat?.combatants).find((c) => c?.id === endedId);
  if (!ended?.actor) return;
  const now = deps.worldTime?.() ?? 0;
  for (const { effect, record } of recordsOf(ended.actor)) {
    if (!record.endTurnSave || (typeof record.expiresAt === "number" && now > record.expiresAt)) continue;
    try {
      await resolveEndTurnSave(combat, ended, { effect, record }, deps);
    } catch (err) {
      console.error(`${MODULE_ID} | #2765: ${record.sourceAbility}'s end-of-turn save for ${nameOf(ended.actor)} failed:`, err?.message ?? err);
    }
  }
}

/** #2765: the Will save at the end of the carrier's turn that may end the record early (False Foe, critical success). A creature the module plays rolls
 * it; a player character gets a GM whisper and the record stays. */
async function resolveEndTurnSave(combat, ended, { effect, record }, deps) {
  const actor = ended.actor;
  const name = nameOf(actor);
  if (deps.isAgentControlled?.(ended) !== true) {
    await deps.whisper?.(`<p>${esc(name)} may attempt a Will DC ${record.save.dc} save against ${esc(record.sourceAbility)} (at the end of each of its turns).</p>`);
    return;
  }
  const outcome = await deps.rollSave(ended, { save: record.save.stat, dc: record.save.dc, traits: record.traits ?? [] });
  if (outcome === "success" || outcome === "criticalSuccess") {
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalSuccess" ? "critically succeeds" : "succeeds"} the Will DC ${record.save.dc} save at the end of its turn.</p>`);
    await dropExpiry(combat, ended.id, record.sourceAbility);
    await endOngoing(actor, effect, record, "a Will save passed", deps);
  } else if (outcome === "failure" || outcome === "criticalFailure") {
    await deps.post?.(`<p>${esc(name)} ${outcome === "criticalFailure" ? "critically fails" : "fails"} the Will DC ${record.save.dc} save at the end of its turn: ${esc(record.sourceAbility)} stays.</p>`);
  }
}

/** The attack-roll chat message's entry point (combat-leaves-4.mjs handleAttackEndsCompulsion): loads the table and applies `onAttacked`. Never throws. */
export async function handleOngoingAttack(combat, victim, attackerId, { alliesOf } = {}) {
  try {
    await loadOngoingTable();
    const deps = {
      entryByKey: (key) => list(getOngoingTable()).find((e) => e.key === key) ?? null,
      post: (html) => globalThis.ChatMessage?.create?.({ content: html }),
      worldTime: () => globalThis.game?.time?.worldTime ?? 0,
      alliesOf,
    };
    await onAttacked(combat, victim, attackerId, deps);
    await onAttackedByAnyone(combat, victim, attackerId, deps); // #2764
  } catch (err) {
    console.error(`${MODULE_ID} | #2381: the attacked rule failed:`, err?.message ?? err);
  }
}
