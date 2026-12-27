// #3011: the Strike-path pieces RAW applies to an impulse attack, for the AI Elemental Blast (elemental-blast.mjs). Pure of combat imports
// (#2388): every combat function arrives in the `core` object dungeon-combat.mjs wires (BLAST_PARITY_CORE), so this leaf imports only the
// light physical-damage set from blast-reactions.mjs. Every wrapper is fail-closed: a missing or throwing core function leaves the roll,
// the outcome or the damage exactly as the blast had them, and none throws.
//
// RAW (pf2e 8.7.2): Concealed flat DC 5 / Hidden flat DC 11 "when targeting you with an attack, spell, or other effect"; cover is a circumstance
// bonus to AC against attacks; Shield Block's trigger is "you would take physical damage (bludgeoning, piercing, or slashing) from an attack",
// so a fire, cold or electricity blast is never blocked and an earth or wood one can be; a counter-Strike row applies when its own trigger text
// says "attack" (`onImpulseAttack`, npc-reaction-triggers.mjs), not when it says "Strike"; Fake Out ("an ally is about to use an action that
// requires an attack roll") applies. NOT APPLICABLE, with the reason: Instant Return needs "a ranged attack using ammunition" and Redirecting
// Shot needs "a thrown weapon or ammunition": a blast is neither, so `applyAllyAssistReactions` is never called for a blast.
import { PHYSICAL_DAMAGE_TYPES } from "./blast-reactions.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
/** The roll domain a Fake Out FlatModifier targets. ONE constant: the live value is a one-line fix (#3011 probe: the blast attack message's `domains`). */
export const BLAST_FAKE_OUT_SELECTOR = "elemental-blast-attack-roll";
export const BLAST_PARITY_FLAG = "blastFakeOut";

/** Before the roll: whether a concealed (DC 5) or hidden (DC 11) target makes the blast miss on the flat check. Fail-open to "no miss". */
export async function blastFlatCheckMisses(core, combat, combatant, target) {
  try {
    if (typeof core?.lightFlatCheckMisses !== "function") return false;
    return (await core.lightFlatCheckMisses(combat, combatant, target)) === true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3011: the blast's flat check failed:`, err?.message ?? err);
    return false;
  }
}

/** Runs `roll` inside the temporary cover effect (`withCoverBonus`); with no core function, or one that throws before rolling, `roll` runs plain. */
export async function withBlastCover(core, combat, combatant, target, roll) {
  if (typeof core?.withCoverBonus !== "function") return roll();
  let rolled = false;
  try {
    return await core.withCoverBonus(combat, combatant, target, async () => { rolled = true; return roll(); });
  } catch (err) {
    if (rolled) throw err; // the roll itself failed: the caller handles it
    console.warn(`${MODULE_ID} | #3011: the blast's cover wrap failed:`, err?.message ?? err);
    return roll();
  }
}

/** Fake Out's pre-roll offer: the `{ modifiers: [...] }` extras the Strike path spreads into its roll, or `{}`. */
export async function blastFakeOutExtras(core, combat, combatant, target) {
  try {
    if (typeof core?.preAttackAssist !== "function") return {};
    return (await core.preAttackAssist(combat, combatant, target, null)) ?? {};
  } catch (err) {
    console.warn(`${MODULE_ID} | #3011: the blast's Fake Out check failed:`, err?.message ?? err);
    return {};
  }
}

/** The temporary Effect carrying the blast's roll modifiers (the system's attack() takes none): one FlatModifier rule per modifier. Pure. */
export function blastAssistEffectData(modifiers, selector = BLAST_FAKE_OUT_SELECTOR) {
  const rules = (modifiers ?? [])
    .filter((m) => Number.isFinite(Number(m?.modifier)))
    .map((m) => ({ key: "FlatModifier", selector, slug: m.slug ?? "blast-assist", label: m.label ?? "Fake Out", value: Number(m.modifier), type: m.type ?? "circumstance" }));
  if (!rules.length) return null;
  return {
    name: "Fake Out (Elemental Blast)", type: "effect", img: "icons/svg/aura.svg",
    system: { slug: "blast-fake-out", rules, duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, tokenIcon: { show: false }, badge: null, traits: { value: [] }, level: { value: 0 }, description: { value: "" } },
    flags: { [MODULE_ID]: { [BLAST_PARITY_FLAG]: true } },
  };
}

/** Runs `roll` with the extras' modifiers on the attacker as a temporary Effect, removed in a `finally` (even when `roll` throws). Never blocks the roll. */
export async function withBlastAssist(extras, combatant, roll) {
  let effect = null;
  try {
    const data = blastAssistEffectData(extras?.modifiers);
    if (data && combatant?.actor?.createEmbeddedDocuments) [effect] = await combatant.actor.createEmbeddedDocuments("Item", [data]);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3011: Fake Out's effect could not be created; the blast rolls without it:`, err?.message ?? err);
    effect = null;
  }
  try {
    return await roll();
  } finally {
    try { if (effect) await effect.delete(); } catch (err) { console.warn(`${MODULE_ID} | #3011: Fake Out's effect could not be removed:`, err?.message ?? err); }
  }
}

/** After the roll: the attack-triggered counter-Strikes (rows flagged `onImpulseAttack`); returns the outcome they leave. Fail-closed to `outcome`. */
export async function blastCounterStrikes(core, combat, combatant, target, attackMessage, outcome) {
  try {
    if (typeof core?.applyOtherTriggeredReactions !== "function" || !attackMessage) return outcome;
    return (await core.applyOtherTriggeredReactions(combat, combatant, target, attackMessage, outcome)) ?? outcome;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3011: the blast's counter-Strike check failed:`, err?.message ?? err);
    return outcome;
  }
}

/** Whether `target` Shield Blocks this blast's damage: PHYSICAL damage types only, and only with a rolled damage. Fail-closed to false. */
export async function blastShieldBlock(core, combat, combatant, target, damageRoll, damageType) {
  try {
    if (!PHYSICAL_DAMAGE_TYPES.has(damageType) || !damageRoll || typeof core?.resolveShieldBlockForHit !== "function") return false;
    return (await core.resolveShieldBlockForHit(combat, combatant, target, damageRoll)) === true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3011: the blast's Shield Block check failed:`, err?.message ?? err);
    return false;
  }
}
