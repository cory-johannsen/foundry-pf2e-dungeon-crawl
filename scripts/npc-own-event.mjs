/**
 * #1699: the creature's own events -- its Strike hit something, it dealt damage
 * of a given type, it cast a spell -- as reaction triggers (`ownStrikeHit`,
 * `ownDamageDealt`, `ownSpellCast`) for the free trigger abilities in
 * npc-reactions.mjs (Numbing Strike, Pallid Curse, Warded Casting).
 *
 * Also the damage-source note: `beginOwnDamage` records who is about to damage
 * a creature (so the death seam can tell who killed it, see
 * `takeDamageSource`), remembers the target's Off-Guard state and HP before
 * the damage, and `finishOwnDamage` emits the triggers once the damage and the
 * defeat handling are done. Everything that needs the combat engine (running
 * the reactions, measuring distance, the table load) is injected through
 * `deps`, so this module stays pure of dungeon-combat.mjs.
 */
import { reactionItemsFor } from "./npc-reactions.mjs";
import { getTriggerTable, matchTriggerEntry, noteDamageSource, takeDamageSource } from "./npc-trigger-abilities.mjs";
import { withDamager } from "./corpses.mjs"; // #2088
import { notePendingDamager, settlePendingDamager } from "./pending-damagers.mjs"; // #2302
import { frenzyEntryFor } from "./npc-rage-execute.mjs"; // #1669
import { describeFrenzy } from "./npc-rage.mjs"; // #1669
import { divineWeaponEntryFor, getRiderTable } from "./npc-spell-weapon-riders.mjs"; // #1700
import { sustainingSteelPlan } from "./sustaining-steel.mjs"; // #1872
import { getChooseOneTable, matchChooseOneEntry, expandOptions, describeChooseOne, debilitationUseful } from "./npc-choose-one.mjs"; // #1701
import { normLimb } from "./creature-events.mjs"; // #1701
import { strikeSaveEntryFor } from "./npc-strike-save.mjs"; // #2379
import { imperiousAuraOptions, effortlessImpulseOptions } from "./turn-start-feat-trigger.mjs"; // #2166
import { unleashPsycheOptions } from "./unleash-psyche.mjs"; // #2845
import { cloakOptions } from "./cloak-of-high-tide.mjs"; // #3729
import { icyProtectionOptions } from "./icy-protection.mjs"; // #2149
import { runChantRider } from "./chant-rider.mjs"; // #3271
import { settleStrikeExposure } from "./strike-exposure-rider.mjs"; // #3665

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

const isHit = (outcome) => outcome === "success" || outcome === "criticalSuccess";

/** Hit points plus temporary HP, or null when unreadable. */
export function hpPool(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || typeof hp.value !== "number") return null;
  return hp.value + (Number(hp.temp) || 0);
}

/** Hit Points alone (no temporary Hit Points), or null when unreadable. */
export function hpValue(actor) {
  const hp = actor?.system?.attributes?.hp;
  return hp && typeof hp.value === "number" ? hp.value : null;
}

/** Whether `actor` currently has the Off-Guard condition. */
export function hasOffGuard(actor) {
  try {
    return troopHasCondition(actor, "off-guard");
  } catch {
    return false;
  }
}

/** Whether an attack roll's own options say the target was Off-Guard to it (flanked, ...). */
export function attackSawOffGuard(attackMessage) {
  const options = attackMessage?.flags?.pf2e?.context?.options;
  return Array.isArray(options) && options.includes("target:condition:off-guard");
}

/**
 * #2233: whether a landed Strike is a sneak attack: the attack roll's options hold both the weapon's
 * `item:tag:sneak-attack` and `target:condition:off-guard`. The options are an Array on a created message
 * (flags are serialised) and a Set on an in-memory roll context; both are read. When the message lacks the tag
 * the Strike item's own `getRollOptions("item")` may carry it. Never throws.
 */
export function attackIsSneakAttack(attackMessage, strikeItem = null) {
  try {
    const has = (opts, value) => (Array.isArray(opts) ? opts.includes(value) : opts instanceof Set && opts.has(value));
    const options = attackMessage?.flags?.pf2e?.context?.options;
    if (!has(options, "target:condition:off-guard")) return false;
    if (has(options, "item:tag:sneak-attack")) return true;
    const itemOptions = strikeItem?.getRollOptions?.("item");
    return has(itemOptions, "item:tag:sneak-attack");
  } catch {
    return false;
  }
}

// #1701: whether each Strike's target was Off-Guard when hit, noted where the Strike is rolled (the state is read
// before the roll and its riders) and read once by the creature event log, which cannot see it afterwards.
const STRIKE_OFF_GUARD = new Map();

/** Notes that `attackerId`'s latest Strike at `targetId` found the target Off-Guard (or not). */
export function noteStrikeOffGuard(attackerId, targetId, offGuard) {
  if (attackerId == null || targetId == null) return;
  STRIKE_OFF_GUARD.set(`${attackerId}|${targetId}`, offGuard === true);
}

/**
 * `records` (strike records, `{ slug, targetId, outcome }`) with `targetOffGuard` where a note exists for the
 * attacker's Strike at that target; every note of the attacker is cleared (a note is read once).
 */
export function annotateStrikeRecords(attackerId, records) {
  const prefix = `${attackerId}|`;
  const notes = new Map();
  for (const [key, value] of [...STRIKE_OFF_GUARD]) {
    if (!key.startsWith(prefix)) continue;
    notes.set(key.slice(prefix.length), value);
    STRIKE_OFF_GUARD.delete(key);
  }
  return (records ?? []).map((r) => (r && notes.has(r.targetId) ? { ...r, targetOffGuard: notes.get(r.targetId) } : r));
}

/** The damage types of a PF2e DamageRoll (`instances[].type`), as dealt. */
export function damageTypesOfRoll(roll) {
  try {
    return (roll?.instances ?? []).map((i) => i.type).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Whether the event `ctx` satisfies the entry's `when` gate for `trigger`:
 * ownStrikeHit needs a hit that dealt damage (and, when the entry says so, a
 * target that was Off-Guard BEFORE the hit); ownDamageDealt needs damage dealt
 * of the entry's type to a target within its range; ownSpellCast has no gate.
 */
export function ownEventGatesPass(entry, trigger, ctx) {
  const when = entry?.when ?? {};
  if (trigger === "ownStrikeHit") {
    if (!isHit(ctx?.outcome) || !(ctx?.damaged > 0)) return false;
    if (when.offGuardTarget && ctx.offGuardBefore !== true) return false;
  } else if (trigger === "ownDamageDealt" || trigger === "nearbyPersistentBleed") { // #2088: the bleeding creature is the target
    if (!(ctx?.damaged > 0)) return false;
    if (when.damageType && !(ctx.damageTypes ?? []).includes(when.damageType)) return false;
    if (when.withinFeet !== undefined && !(Number.isFinite(ctx.distanceFeet) && ctx.distanceFeet <= when.withinFeet)) return false;
  }
  return true;
}

/**
 * #1701: whether a Strike-hit event satisfies a choose-one entry's gate: a hit that dealt damage to a creature still
 * standing; a debilitation also needs the target to have been Off-Guard before the hit, Wicked Bite a jaws Strike.
 */
export function chooseOneStrikeGatesPass(entry, ctx) {
  if (!isHit(ctx?.outcome) || !(ctx?.damaged > 0)) return false;
  if (!ctx.target?.actor || ctx.target.isDefeated) return false;
  if (entry.kind === "debilitation") return ctx.offGuardBefore === true;
  return ctx.limb != null && normLimb(ctx.limb) === normLimb("jaws");
}

/**
 * #1701: the options of one choose-one ability on its own Strike hit: one per option the entry offers (Kharostan's
 * Drain Blood / Drain Vitality, and both after a critical hit; each debilitation the target does not already carry
 * from this creature), each a decision option with its own `optionKey` and summary.
 */
function chooseOneStrikeOptions(combat, reactor, def, item, trigger, ctx) {
  const entry = matchChooseOneEntry(getChooseOneTable(), item);
  if (!entry || entry.trigger !== trigger) return [];
  if (entry.kind !== (def.kind === "debilitate" ? "debilitation" : "wickedBite")) return [];
  if (!chooseOneStrikeGatesPass(entry, ctx)) return [];
  if (entry.frequency === "item") {
    const uses = item.system?.frequency?.value;
    if (typeof uses === "number" && uses <= 0) return [];
  }
  const critical = ctx.outcome === "criticalSuccess";
  const expiry = combat?.getFlag?.(MODULE_ID, "npcAbilityExpiry") ?? [];
  const targetName = ctx.target.name ?? ctx.target.actor?.name ?? "the target";
  const out = [];
  for (const option of expandOptions(entry, { critical })) {
    if (entry.kind === "debilitation") {
      const own = entry.options.find((o) => o.key === option.key);
      if (!debilitationUseful({ target: ctx.target, attackerId: reactor.id, attackerUuid: reactor.actor?.uuid, option: own, expiry })) continue;
    }
    out.push({ reactor, def, optionKey: option.key, ctx: { ...ctx, trigger, item, entry, option, summary: describeChooseOne(entry, option, { targetName }) } });
  }
  return out;
}

/**
 * The reactor's options for its own `trigger`: each free registry row it has
 * whose reviewed table entry (name + description hash) names the trigger and
 * whose `when` gates pass. Free means no reaction spend, so the reactor's
 * reaction state is not consulted.
 */
export function collectOwnEventOptions(combat, reactor, trigger, ctx = {}) {
  const options = [];
  if (!reactor?.actor || reactor.isDefeated) return options;
  const table = getTriggerTable();
  for (const { def, item } of reactionItemsFor(reactor.actor)) {
    // #2312: the Beheaded Bison's Toss is a derived reaction (it spends the reactor's reaction), offered after its own horn Strike that
    // dealt damage; the limb is the Strike's slug.
    if (def.derived && def.shape === "tossMove" && def.triggers.includes(trigger)) {
      if (!isHit(ctx?.outcome) || !(ctx?.damaged > 0) || (def.limb && ctx?.limb !== def.limb)) continue;
      if (combat?.getFlag?.(MODULE_ID, "reactionUsed")?.[reactor.id] === combat.round) continue;
      options.push({ reactor, def, ctx: { ...ctx, trigger, item } });
      continue;
    }
    if (!def.free || !def.triggers.includes(trigger)) continue;
    if (def.kind === "frenzy") { // #1669: a reviewed rage-table entry, offered as a decision
      const frenzy = frenzyEntryFor(reactor.actor, item, ctx);
      if (frenzy) options.push({ reactor, def, ctx: { ...ctx, trigger, item, entry: frenzy, summary: `Use ${describeFrenzy(frenzy)}` } });
      continue;
    }
    if (def.kind === "strikeSaveRider") { // #2379: a reviewed Strike-with-a-save trigger (Frightful Strike, Exquisite Pain)
      const rider = strikeSaveRiderEntry(item, ctx);
      if (rider) options.push({ reactor, def, ctx: { ...ctx, trigger, item, entry: rider } });
      continue;
    }
    if (def.kind === "debilitate" || def.kind === "chooseOneStrike") { // #1701: one option per debilitation or drain
      options.push(...chooseOneStrikeOptions(combat, reactor, def, item, trigger, ctx));
      continue;
    }
    if (def.kind === "divineWeapon") { // #1700: a reviewed rider-table entry, gated by the cast and the turn
      const rider = divineWeaponEntryFor(item, ctx, { table: getRiderTable(), ownTurn: combat?.combatant?.id === reactor.id, actor: reactor.actor });
      if (rider) options.push({ reactor, def, ctx: { ...ctx, trigger, item, entry: rider } });
      continue;
    }
    if (def.kind === "sustainingSteel") { // #1872: a pinned text, offered when the cast used a slot and there is something to do
      const plan = sustainingSteelPlan({ actor: reactor.actor, item, spell: ctx.spell, rank: ctx.spellRank, slotCast: ctx.slotCast === true });
      if (plan) options.push({ reactor, def, ctx: { ...ctx, trigger, item, plan } });
      continue;
    }
    if (def.kind === "bodyguardEffect") { // #2149: Icy Protection, one option per eligible bodyguard on a cold-trait cast
      options.push(...icyProtectionOptions({ combat, reactor, def, item, trigger, ctx }, table));
      continue;
    }
    if (def.kind === "turnStartStance") { // #2166: Imperious Aura, one option per qualifying stance
      options.push(...imperiousAuraOptions({ reactor, def, item, trigger, ctx }));
      continue;
    }
    if (def.kind === "turnStartSustain") { // #2166: Effortless Impulse, one option per Sustain candidate
      options.push(...effortlessImpulseOptions({ combat, reactor, def, item, trigger, ctx }));
      continue;
    }
    if (def.kind === "cloakOfHighTide") { // #3729: the Tide Giant's cloak flips at the start of its turn
      options.push(...cloakOptions({ reactor, def, item, trigger, ctx }, matchTriggerEntry(table, item)));
      continue;
    }
    if (def.kind === "unleashPsyche") { // #2845: Tisbah's Unleash Psyche, only at half HP or less
      options.push(...unleashPsycheOptions({ reactor, def, item, trigger, ctx }, matchTriggerEntry(table, item)));
      continue;
    }
    const entry = matchTriggerEntry(table, item);
    if (!entry || entry.trigger !== trigger) continue;
    if (!ownEventGatesPass(entry, trigger, ctx)) continue;
    options.push({ reactor, def, ctx: { ...ctx, trigger, item, entry } });
  }
  return options;
}

/**
 * #2379: the reviewed Strike-save trigger entry the hit `ctx` satisfies, or null: a hit that dealt damage to a creature still
 * standing, by the entry's limb (Frightful Strike: a barb Strike) or, for a `meleeOnly` entry, by any melee Strike. A hit that dealt
 * no damage never reaches here: the ownStrikeHit event needs damage dealt, though both texts say "hit" (a known limit).
 */
export function strikeSaveRiderEntry(item, ctx) {
  const entry = strikeSaveEntryFor(item);
  if (!entry || entry.family !== "trigger" || entry.trigger !== "ownStrikeHit") return null;
  if (!isHit(ctx?.outcome) || !(ctx?.damaged > 0) || !ctx.target?.actor || ctx.target.isDefeated) return null;
  if (entry.limb && !(ctx.limb != null && normLimb(ctx.limb) === normLimb(entry.limb))) return null;
  if (entry.meleeOnly && ctx.melee !== true) return null;
  return entry;
}

/** Whether `reactor` has any free row for `trigger` (so the table is worth loading). */
function hasOwnEventRow(reactor, trigger) {
  return reactionItemsFor(reactor.actor).some(({ def }) => (def.free || (def.derived && def.shape === "tossMove")) && def.triggers.includes(trigger));
}

/** #2143: the names of the free rows `reactor` has for `trigger` (the item's name, else the registry label). */
function ownEventRowLabels(reactor, trigger) {
  return reactionItemsFor(reactor.actor)
    .filter(({ def }) => (def.free || (def.derived && def.shape === "tossMove")) && def.triggers.includes(trigger))
    .map(({ def, item }) => item?.name ?? def.label);
}

/**
 * Emits `trigger` for `reactor`: finds its matching reviewed rows and runs
 * them through `deps.resolveReactions` (free, no reaction spent). A no-op for
 * a reactor with no matching row; never throws. `deps`: `{ resolveReactions,
 * execute(combat, chosen, decision), loadTriggerTable(), distanceFeet(combat,
 * reactor, target) }`. Resolves the executed results.
 */
export async function emitOwnEvent(combat, reactor, trigger, ctx, deps) {
  try {
    if (!combat || !reactor?.actor || reactor.isDefeated || !reactor.token) return [];
    if (typeof reactor.getFlag === "function" && !reactor.getFlag(MODULE_ID, "agentControlled")) return [];
    if (!hasOwnEventRow(reactor, trigger)) return [];
    await deps.loadTriggerTable?.();
    const full = { ...ctx };
    if (full.distanceFeet === undefined && full.target?.token) full.distanceFeet = deps.distanceFeet?.(combat, reactor, full.target);
    full.measureFeet = deps.distanceFeet; // #2149: the collectors that range over several creatures measure with the core's PF2e distance
    const options = collectOwnEventOptions(combat, reactor, trigger, full);
    if (!options.length) {
      // #2143: the creature has a free row for this trigger but nothing passed its gates: the log says "not offered".
      try { await deps.logNotOffered?.(combat, reactor, trigger, ownEventRowLabels(reactor, trigger)); } catch { /* logging never blocks the emit */ }
      return [];
    }
    return await deps.resolveReactions(combat, { trigger, subject: full.target ?? reactor, options }, (chosen, decision) => deps.execute(combat, chosen, decision));
  } catch (err) {
    console.error(`${MODULE_ID} | #1699: ${trigger} reactions for ${reactor?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * Starts tracking one attacker-known damage application: notes the source
 * (BEFORE the damage, so the death seam reads it), and captures the target's
 * Off-Guard state and HP. `offGuardBefore`, when given, was read earlier (before
 * the attack roll and its riders); otherwise it is read now. `attackMessage`'s
 * own roll options may add that the attack saw the target Off-Guard.
 */
export function beginOwnDamage(attacker, target, { damageTypes = [], kind = "save", offGuardBefore = null, attackMessage = null, limb = null, melee = null } = {}) {
  const t = { attacker, target, damageTypes, kind, noted: false, hpBefore: null, hpValueBefore: null, hpLost: 0, damaged: 0, offGuardBefore: false, limb, melee }; // #1701: the Strike's slug
  try {
    t.offGuardBefore = (offGuardBefore ?? hasOffGuard(target?.actor)) || attackSawOffGuard(attackMessage);
    t.hpBefore = hpPool(target?.actor);
    t.hpValueBefore = hpValue(target?.actor); // #3271: Hit Points alone, temporary Hit Points excluded
    const targetId = target?.actor?.id;
    if (attacker?.id && targetId) {
      noteDamageSource(targetId, { attackerCombatantId: attacker.id, damageTypes, kind });
      t.noted = true;
    }
    // #2302: the system's own defeat writes the corpse record inside the damage call, before the flag is written
    t.pendingKey = null;
    const combatId = attacker?.parent?.id ?? target?.parent?.id;
    if (attacker?.id && target?.id && combatId) {
      notePendingDamager(combatId, target.id, attacker.id);
      t.pendingKey = [combatId, target.id, attacker.id];
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1699: noting a damage source failed:`, err?.message ?? err);
  }
  return t;
}

/** #2302: removes this tracked damage's pending-damager entry (idempotent, never throws). */
function settlePendingOf(t) {
  try {
    if (!t?.pendingKey) return;
    const key = t.pendingKey;
    t.pendingKey = null;
    settlePendingDamager(...key);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2302: settling a pending damager failed:`, err?.message ?? err);
  }
}

/**
 * Drops the note this tracked damage wrote when the damage or defeat step threw,
 * so a later untracked death of the target does not read a stale killer. A note
 * from a DIFFERENT attacker is put back; idempotent (no-op once dropped).
 */
export function abortOwnDamage(t, { keepIfDowned = false } = {}) {
  settlePendingOf(t); // #2302
  try {
    const targetId = t?.target?.actor?.id;
    if (!t?.noted || !targetId) return;
    t.noted = false;
    const left = takeDamageSource(targetId);
    if (left && left.attackerCombatantId !== t.attacker?.id) noteDamageSource(targetId, left);
    // #4512: the system's defeat hook is not awaited by the damage call, so its death reactions can run AFTER this point: a target left at 0 HP keeps its note for that late read (cleared on read).
    else if (left && keepIfDowned && (hpValue(t.target?.actor) ?? 1) <= 0) noteDamageSource(targetId, { ...left, keptRound: t.target?.parent?.round ?? t.attacker?.parent?.round ?? 0 });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1699: dropping a damage source failed:`, err?.message ?? err);
  }
}

/** Runs `fn` (damage, defeat handling, finish); a throw anywhere in it drops the note, then rethrows. */
export async function withOwnDamage(t, fn) {
  try {
    return await fn();
  } catch (err) {
    abortOwnDamage(t);
    throw err;
  }
}

/**
 * #2088: notes in the combat's `damagers` flag ({targetCombatantId: [attackerCombatantId, ...]}) that `attacker`
 * damaged `target`, so the corpse record can list who helped kill it. Best-effort: a failure is logged only.
 * The flag is keyed by combatant ids (alphanumeric), never a dotted string.
 */
export async function recordDamager(combat, target, attacker) {
  try {
    if (!combat?.setFlag || !target?.id || !attacker?.id) return;
    const next = withDamager(combat.getFlag?.(MODULE_ID, "damagers") ?? {}, target.id, attacker.id);
    await combat.setFlag(MODULE_ID, "damagers", { [target.id]: next[target.id] });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2088: recording a damager failed:`, err?.message ?? err);
  }
}

/** Runs `applyFn` (the damage call) for the tracked damage, then measures the HP it removed. */
export async function applyTrackedDamage(t, applyFn) {
  try {
    return await applyFn();
  } catch (err) {
    abortOwnDamage(t);
    throw err;
  } finally {
    const after = hpPool(t.target?.actor);
    t.damaged = t.hpBefore !== null && after !== null ? Math.max(0, t.hpBefore - after) : 0;
    const valueAfter = hpValue(t.target?.actor);
    t.hpLost = t.hpValueBefore !== null && valueAfter !== null ? Math.max(0, t.hpValueBefore - valueAfter) : 0; // #3271
    // #2088: before the caller's defeat step, so the killing blow's attacker is in the corpse record
    try {
      if (t.damaged > 0) await recordDamager(t.attacker?.parent ?? t.target?.parent, t.target, t.attacker);
    } finally {
      settlePendingOf(t); // #2302: after the flag holds the attacker (or at once when no HP was removed)
    }
  }
}

/**
 * After the damage AND the defeat handling: drops a source note the death
 * seam did not read (the target lived), then emits `ownStrikeHit` (a Strike
 * hit that dealt damage) and `ownDamageDealt` (any damage dealt) for the
 * attacker. `outcome` is the Strike's or the save's degree.
 */
export async function finishOwnDamage(combat, t, outcome, deps) {
  try {
    abortOwnDamage(t, { keepIfDowned: true }); // #4512
    try {
      await (deps?.strikeExposure ?? settleStrikeExposure)(t); // #3665: a Strike's queued disease exposure, now that the damage landed (or did not)
    } catch (err) {
      console.error(`${MODULE_ID} | #3665: the Strike exposure failed:`, err?.message ?? err);
    }
    if (!(t.damaged > 0) || !t.attacker) return;
    if (t.hpLost > 0) {
      try {
        await (deps?.chantRider ?? runChantRider)(combat, t.attacker, t.target, t.hpLost); // #3271: Chant of Dominance
      } catch (err) {
        console.error(`${MODULE_ID} | #3271: the Chant of Dominance rider failed:`, err?.message ?? err);
      }
    }
    const ctx = { target: t.target, damageTypes: t.damageTypes, offGuardBefore: t.offGuardBefore, damaged: t.damaged, outcome, ...(t.limb ? { limb: t.limb } : {}), ...(t.melee !== null ? { melee: t.melee } : {}) };
    if (t.kind === "strike") await emitOwnEvent(combat, t.attacker, "ownStrikeHit", ctx, deps);
    await emitOwnEvent(combat, t.attacker, "ownDamageDealt", ctx, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #1699: emitting own damage events failed:`, err?.message ?? err);
  }
}
