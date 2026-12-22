/**
 * #3297: the native Fascinated condition ends when a creature makes a hostile act against the Fascinated creature or one of its allies.
 *
 * pf2e `conditions/fascinated.json` (8.7.2): "This condition ends if a creature uses hostile actions against you or any of your allies." The
 * condition item carries only a FlatModifier; pf2e automates none of the ending. "Hostile action" here is what the module can see: an attack roll
 * (a Strike or a spell attack) against the creature or an ally, run from the attack-roll chat-message seam (`handleAttackEndsCompulsion`, #1102,
 * whose inline removal moved here so nothing is processed twice). Damage is the two seams below. Anything else is the GM's call (`fascinatedCardLine`).
 *
 * Specific over general: Luring Cry (and any record that granted the Fascinated and carries its own `attacked` rule) governs its OWN source's
 * attacks ("if the leucrotta attacks, the fascinated condition ends only for the creature that is attacked"), so `isLuringCrySource` carriers are
 * left to `onAttacked`; every other creature's hostile acts use the general rule.
 *
 * Imports nothing from the combat core (#2388): `deps` is { alliesOf(combatant) -> combatant[], removeFascinated(actor), endRecord(combat,
 * carrier, effect, record, reason), entryByKey?(key) }. Never throws.
 */
import { recordsOf, endOngoingRecord, ongoingEntryLookup } from "./ongoing-schedule.mjs";
import { pendingDamagersFor } from "./pending-damagers.mjs"; // #2302, #3297: who is mid-damage on a creature, readable inside its updateActor

const MODULE_ID = "pf2e-dungeon-crawl";
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);

export const fascinatedCardLine = "Fascinated ends when a creature attacks it or an ally or damages it; other hostile acts are the GM's call.";

const grantsFascinated = (record, cond) => list(record?.grants).some((g) => g?.slug === "fascinated") || (cond?.id != null && list(record?.grantedItemIds).includes(cond.id));

/** True when `carrier` holds a module record that granted Fascinated, came from combatant `attackerId` and has its own `attacked` rule: that
 * rule (not the general one) answers `attackerId`'s attacks (Luring Cry, Beckoning Call, Worm Trill, Spray Pollen). */
export function isLuringCrySource(carrier, attackerId, deps) {
  if (attackerId == null) return false;
  const cond = carrier?.actor?.getCondition?.("fascinated");
  return recordsOf(carrier?.actor).some(({ record }) => record.sourceCombatantId === attackerId && grantsFascinated(record, cond) && !!(record.attacked ?? deps?.entryByKey?.(record.key)?.attacked));
}

/**
 * `attackerId` (a combatant id, or null when the attacker could not be matched: the attack signal alone counts) attacked `victim`. Every combatant
 * carrying the native Fascinated condition that is the victim or has the victim among its allies (read both ways, since a token-less troop is in no
 * `combatantAllies` list) loses it, unless it is the attacker itself or `isLuringCrySource`. A module record that granted it ends through
 * `deps.endRecord`. Returns `{ endedIds }` (combatant ids).
 */
export async function endFascinatedOnHostile(combat, victim, attackerId, deps) {
  const endedIds = [];
  try {
    if (!victim) return { endedIds };
    for (const carrier of list(combat?.combatants)) {
      try {
        const actor = carrier?.actor;
        if (!actor || carrier.id === attackerId) continue; // a creature never hostile-acts on itself
        let cond = actor.getCondition?.("fascinated");
        if (!cond) continue;
        const involved = carrier.id === victim.id || list(deps.alliesOf(carrier)).some((c) => c?.id === victim.id) || list(deps.alliesOf(victim)).some((c) => c?.id === carrier.id);
        if (!involved || isLuringCrySource(carrier, attackerId, deps)) continue;
        const reason = carrier.id === victim.id ? "the creature was attacked" : "its ally was attacked";
        for (const { effect, record } of recordsOf(actor)) if (grantsFascinated(record, cond)) await deps.endRecord(combat, carrier, effect, record, reason);
        cond = actor.getCondition?.("fascinated");
        if (cond) await deps.removeFascinated(actor);
        endedIds.push(carrier.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #3297: ending Fascinated on ${carrier?.id ?? "a creature"} failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3297: the Fascinated hostile-act rule failed:`, err?.message ?? err);
    return { endedIds: [] };
  }
  return { endedIds };
}

const isId = (v) => typeof v === "string" && v !== "";
const isGm = (deps) => { try { return !!deps?.isActiveGM?.(); } catch { return false; } };
const combatantOfActor = (combat, actor) => list(combat?.combatants).find((c) => c?.actor && (c.actor === actor || (isId(actor?.uuid) && c.actor.uuid === actor.uuid))) ?? null;

/** True when an ongoing-table entry applies Fascinated at any degree (its card then carries `fascinatedCardLine`). Never throws. */
export function grantsFascinatedEntry(entry) {
  try {
    const degrees = entry?.degrees;
    return !!degrees && typeof degrees === "object" && Object.values(degrees).some((d) => list(d?.conditions).some((c) => c?.slug === "fascinated"));
  } catch {
    return false;
  }
}

/**
 * The damage seam for damage the MODULE applies. `updateActor` carries no attacker in `options` (live, v0.134.481: { damageTaken, finePowder, ... }),
 * but the module's own damage calls (`beginOwnDamage`, #2302) stamp the attacker combatant in pending-damagers.mjs BEFORE the call and keep it until
 * it settles, readable synchronously here. For each stamped attacker, `endFascinatedOnHostile`. Damage with no stamp (persistent damage, falling,
 * a hazard, a direct HP edit, the unstamped direct `applyDamage` calls) ends nothing: it is the GM's call (`fascinatedCardLine`). Healing
 * (`damageTaken` <= 0), a non-GM client and a creature out of combat do nothing. `deps`: the `endFascinatedOnHostile` deps plus `isActiveGM()` and
 * `combatOf(actor)`. Never throws.
 */
export async function handleDamageEndsFascinated(actor, options, deps) {
  const endedIds = [];
  try {
    if (!(typeof options?.damageTaken === "number" && options.damageTaken > 0) || !actor || !isGm(deps)) return { endedIds };
    const combat = deps.combatOf?.(actor);
    const victim = combatantOfActor(combat, actor);
    if (!victim || !isId(combat?.id) || !isId(victim.id)) return { endedIds };
    for (const attackerId of pendingDamagersFor(combat.id, victim.id)) endedIds.push(...(await endFascinatedOnHostile(combat, victim, attackerId, deps)).endedIds);
  } catch (err) {
    console.error(`${MODULE_ID} | #3297: Fascinated and module damage failed:`, err?.message ?? err);
    return { endedIds: [] };
  }
  return { endedIds };
}

/** The origin creature's actor uuid of a pf2e damage-taken message (`flags.pf2e.origin.actor`), or null when absent or malformed. */
export function damageMessageOrigin(message) {
  const origin = message?.flags?.pf2e?.origin;
  return origin && typeof origin === "object" && isId(origin.actor) ? origin.actor : null;
}

/**
 * The damage seam for a PC's card-Apply (and any applyDamage that pf2e ties to a source message): pf2e 8.7.2 writes the damage-taken message with
 * `flags.pf2e.appliedDamage` (the victim's actor uuid, `isHealing`) and `flags.pf2e.origin = sourceMessage.getOriginData()`, whose `actor` is the
 * attacker's uuid. Acts ONLY when the origin actor resolves to a creature that is a combatant in the victim's combat; with no origin (the module's
 * own damage, which `handleDamageEndsFascinated` handles, and a direct HP edit) it leaves it to the GM. A damage already handled through the stamp
 * finds nothing left to end. `deps`: the `endFascinatedOnHostile` deps plus `isActiveGM()`, `combats()` and `resolveActor(uuid)`. Never throws.
 */
export async function handleDamageMessageEndsFascinated(message, deps) {
  try {
    const flags = message?.flags?.pf2e;
    const applied = flags?.appliedDamage;
    if (flags?.context?.type !== "damage-taken" || !applied || typeof applied !== "object" || applied.isHealing === true || !isId(applied.uuid) || !isGm(deps)) return { endedIds: [] };
    const originUuid = damageMessageOrigin(message);
    if (!originUuid) return { endedIds: [] };
    const victimActor = deps.resolveActor?.(applied.uuid);
    const attackerActor = deps.resolveActor?.(originUuid);
    if (!victimActor || !attackerActor) return { endedIds: [] };
    for (const combat of list(deps.combats?.())) {
      const victim = combatantOfActor(combat, victimActor);
      const attacker = combatantOfActor(combat, attackerActor);
      if (victim && attacker) return await endFascinatedOnHostile(combat, victim, attacker.id, deps);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3297: Fascinated and an applied-damage message failed:`, err?.message ?? err);
  }
  return { endedIds: [] };
}

/**
 * Registers both damage seams (called once from module.mjs). `host`: { isActiveGM(), isModuleCombat(combat), combatantAllies(combat, c) }. The
 * `updateActor` handler must read the pending-damager stamp before its first await (the tracked call settles it as soon as `applyDamage` returns), so
 * the Luring Cry entry table is primed once at `ready` and read synchronously (a record carries its own `attacked` rule, so an unprimed table only
 * loses the fallback for a record without one).
 */
export function registerFascinatedDamageHooks(Hooks, host) {
  let entryLookup = null;
  Hooks.once("ready", async () => { try { entryLookup = await ongoingEntryLookup(); } catch (err) { console.error(`${MODULE_ID} | #3297: loading the ongoing table failed:`, err?.message ?? err); } });
  const game = () => globalThis.game;
  const base = () => ({
    isActiveGM: host.isActiveGM,
    alliesOf: (c) => host.combatantAllies(c?.parent ?? c?.combat, c), // a Combatant's parent is its combat
    removeFascinated: (actor) => actor.decreaseCondition?.("fascinated", { forceRemove: true }),
    endRecord: endOngoingRecord,
    entryByKey: (key) => entryLookup?.(key) ?? null,
  });
  Hooks.on("updateActor", (actor, _changes, options) => {
    if (!(typeof options?.damageTaken === "number" && options.damageTaken > 0)) return undefined; // every actor update passes here: only damage costs a combat lookup
    const combatOf = (a) => {
      const own = a?.combatant?.combat;
      const found = own ?? list(game()?.combats?.contents).find((c) => list(c?.combatants).some((cc) => cc?.actor === a));
      return found && host.isModuleCombat(found) ? found : null;
    };
    const combat = combatOf(actor);
    return handleDamageEndsFascinated(actor, options, { ...base(), combatOf: () => combat });
  });
  Hooks.on("createChatMessage", (message) => {
    const resolveActor = (uuid) => { const doc = globalThis.fromUuidSync?.(uuid); return doc?.actor ?? doc ?? null; };
    const combats = () => list(game()?.combats?.contents).filter((c) => host.isModuleCombat(c));
    return handleDamageMessageEndsFascinated(message, { ...base(), combats, resolveActor });
  });
}
