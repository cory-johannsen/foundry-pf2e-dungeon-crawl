/**
 * #2919: the AI Elemental Blast's AC-bonus reactions. The Strike path runs the target's reactions (Wing Deflection, Ghost Dodge,
 * Swat Projectile) and an ally's (Deflecting Shot) after its attack roll (`applyTargetedByAttackReactions`, #931, #1880); a blast
 * reads its outcome and goes straight to damage, so none ran for it. This module gives `executeElementalBlast` one call that does.
 *
 * PF2e text (pf2e 8.7.2, Stone Giant / Fetch Behemoth, Swat Projectile): "Trigger The giant is targeted by a physical ranged
 * attack ... Effect The stone giant gains a +4 circumstance bonus to AC against the triggering attack." Physical damage is
 * bludgeoning, piercing and slashing (Player Core, damage types), so an energy blast is not a physical ranged attack, and an earth or
 * wood blast can be. A blast has no Strike item: no Strike rider (`attackEffects`, critical specialization) is built, and a row that
 * needs a Strike (`requiresStrike`) is never offered.
 *
 * Live (read-only, v0.134.358): a blast's attack message has `flags.pf2e.context.action === "elemental-blast"`, an `identifier` of
 * `<element>.<damageType>.<melee|ranged>.<cost>` and `options` (an Array in the stored message; the pre-roll check context may hold a
 * Set) with `ranged`|`melee`. FAIL-CLOSED: an unreadable damage type is not physical; a failing reaction check returns the rolled outcome.
 *
 * Static imports stay light on purpose: `check-roll-intercept.mjs` imports the pure helpers here, so the combat modules are loaded
 * lazily by `applyBlastReactions` only.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** PF2e RAW (Player Core, damage types): physical damage is bludgeoning, piercing and slashing. */
export const PHYSICAL_DAMAGE_TYPES = new Set(["bludgeoning", "piercing", "slashing"]);
export const BLAST_ACTION = "elemental-blast";

const toArray = (o) => (o instanceof Set || Array.isArray(o) ? Array.from(o) : []);

/** Whether an attack with these roll options (Array or Set) and damage type is a physical ranged attack (Swat Projectile's trigger). */
export function isPhysicalRangedAttack(options, damageType) {
  const list = toArray(options);
  const ranged = list.includes("ranged") || list.includes("item:ranged");
  return ranged && !list.includes("melee") && PHYSICAL_DAMAGE_TYPES.has(damageType);
}

/** The context a blast overrides on the message-derived one: never a Strike, physical ranged only for physical damage. */
export function blastReactionContext({ melee, damageType }) {
  const isMelee = melee === true;
  return { isStrike: false, isMelee, isPhysicalRanged: !isMelee && PHYSICAL_DAMAGE_TYPES.has(damageType) };
}

/** The damage type a blast's roll context names (its `identifier`'s second segment), or null (not a blast, or unreadable). */
export function blastDamageTypeOf(context) {
  if (context?.action !== BLAST_ACTION || typeof context.identifier !== "string") return null;
  return context.identifier.split(".")[1] || null;
}

/** The pre-roll seam's `isPhysicalRanged`: a blast by its damage type (RAW), every other attack by the roll's `ranged` option as before. */
export function preRollPhysicalRanged(context, rollOptions) {
  if (context?.action === BLAST_ACTION) return isPhysicalRangedAttack(rollOptions, blastDamageTypeOf(context));
  return rollOptions.includes("ranged");
}

const isHit = (o) => o === "success" || o === "criticalSuccess";

async function liveDeps() {
  const leaves4 = await import("./combat-leaves-4.mjs");
  const leaves = await import("./combat-leaves.mjs");
  const leaves3 = await import("./combat-leaves-3.mjs");
  return {
    applyReactions: leaves4.applyTargetedByAttackReactions,
    collectOptions: leaves4.collectDefensiveReactionOptions,
    collectAllyOptions: leaves3.collectAllyAcBonusOptions,
    attackReactionContext: leaves.attackReactionContext,
    getReactionUsed: leaves.getReactionUsed,
  };
}

/** The AC-bonus options open to the target and its allies BEFORE the reactions run (a spent reactor is skipped by the collectors). */
function openOptions(d, combat, target, combatant, ctx) {
  try {
    return [
      ...(d.collectOptions(combat, target, combatant, "targetedByAttack", ctx) ?? []),
      ...(d.collectAllyOptions(combat, combatant, target, ctx) ?? []),
    ];
  } catch {
    return [];
  }
}

/** The label of the reaction that was spent: the option whose reactor's reaction is now used (it was unused when collected). */
const spentLabel = (d, combat, options) => options.find((o) => d.getReactionUsed(combat, o.reactor.id, combat.round))?.def?.label ?? null;

/**
 * After a blast's attack roll: runs the target's and its allies' AC-bonus reactions with a blast context and returns
 * `{ outcome, turnedBy }`: the outcome to resolve with (a hit turned into a miss is a miss) and the reaction's label (or null).
 * `attackMessage` is the blast's attack chat message, captured by the caller before any reaction posts more. Never throws; on any
 * failure it returns the rolled outcome.
 */
export async function applyBlastReactions(args, deps = null) {
  const rolled = args?.outcome;
  try {
    const { combat, combatant, target, attackMessage, outcome, melee, damageType } = args;
    if (!isHit(outcome)) return { outcome: rolled, turnedBy: null };
    const d = deps ?? (await liveDeps());
    // A stored message holds an Array; a Set (the pre-roll shape) is normalised so the shared context reader works on both.
    const context = attackMessage?.flags?.pf2e?.context ?? {};
    const message = { ...attackMessage, flags: { ...attackMessage?.flags, pf2e: { ...attackMessage?.flags?.pf2e, context: { ...context, options: toArray(context.options) } } } };
    const overrides = blastReactionContext({ melee, damageType });
    const ctx = { ...d.attackReactionContext(message, outcome), ...overrides };
    const open = openOptions(d, combat, target, combatant, ctx);
    const result = await d.applyReactions(combat, combatant, target, message, outcome, overrides);
    if (result === rolled || isHit(result)) return { outcome: result ?? rolled, turnedBy: null };
    return { outcome: result, turnedBy: spentLabel(d, combat, open) ?? "a reaction" };
  } catch (err) {
    console.error(`${MODULE_ID} | #2919: the blast's reaction check failed:`, err?.message ?? err);
    return { outcome: rolled, turnedBy: null };
  }
}
