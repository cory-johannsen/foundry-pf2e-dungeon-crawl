/**
 * #2226: Dispelling Spellstrike (Magus 16, a 3-action `feat`, requirement "Your Spellstrike is charged"): make a Spellstrike; if it
 * hits, also attempt to counteract a single spell effect active on the target. The counteract rank is half the Magus's level rounded
 * up; the check modifier is "the standard modifier for counteracting with a spell", which the system itself computes as the spell's
 * (or the spellcasting entry's) `counteraction` statistic (pf2e 8.7.2 `SpellPF2e#counteraction` / `SpellcastingEntry#counteraction`,
 * created by its private `createCounteractStatistic`: attribute + proficiency + counteract-specific bonuses). That statistic is the
 * modifier used here; the entry's spell-attack check modifier is only the fallback.
 *
 * "Of your choice" is the deterministic `chooseDispelTarget` pick (owner-approved on the ticket): the highest counteract rank among
 * the target's spell effects, ties to the longest duration, never an effect the Magus's own side applied. The roll and the removal are
 * #1047's `dispelEffect` over #1021's `rollCounteract` (the rank/degree table), shared with the NPC Dispelling Strike.
 *
 * Shapes read (live, checked read-only): `entry.counteraction.check.mod` a finite Number (a level-1 Magus: 3); an effect's
 * `system.context.origin.actor` a uuid string, `effect.origin` the caster Actor (derived), `remainingDuration.remaining` (derived).
 */
import { chooseDispelTarget, effectCounteractDc, dispelEffect } from "./npc-dispel.mjs";
import { counteractRank, rollCounteract as defaultRollCounteract } from "./counteract.mjs";
import { dispelLine, sameSideAs } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const HIT = new Set(["success", "criticalSuccess"]);

/** The actor uuids of every combatant sharing `combatant`'s token disposition (their own side). */
export function sideActorUuids(combat, combatant) {
  return Array.from(combat?.combatants ?? [])
    .filter((c) => combatant && sameSideAs(combat, combatant, c)) // #3289
    .map((c) => c.actor?.uuid)
    .filter(Boolean);
}

/** `{ chosen, dc }` for the effect to counteract on `targetActor`, or null (nothing dispellable, or the DC is unknown). Never throws. */
export function dispellablePlan(targetActor, sideIds = []) {
  try {
    const chosen = chooseDispelTarget(targetActor, { sideIds });
    if (!chosen) return null;
    const dc = effectCounteractDc(chosen.effect);
    if (dc == null) {
      console.debug(`${MODULE_ID} | #2226: ${chosen.effect.name}'s counteract DC is unknown; not dispellable`);
      return null;
    }
    return { chosen, dc };
  } catch (err) {
    console.error(`${MODULE_ID} | #2226: reading the target's effects failed:`, err?.message ?? err);
    return null;
  }
}

/** What Dispelling Spellstrike would counteract on `target` for `combatant`, or null. */
export const dispellingSpellstrikePlan = (combat, combatant, target) => dispellablePlan(target?.actor, sideActorUuids(combat, combatant));

const finite = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const safe = (read) => {
  try {
    return finite(read());
  } catch {
    return null;
  }
};

/** The Magus's counteract modifier: the cast spell's `counteraction`, else its entry's, else the entry's check modifier; null when none is readable. */
export function counteractModifier({ spell, entry } = {}) {
  return safe(() => spell?.counteraction?.check?.mod) ?? safe(() => entry?.counteraction?.check?.mod) ?? safe(() => entry?.statistic?.check?.mod);
}

/**
 * The counteract after a Dispelling Spellstrike: `{ line, gmLines }`. Only on a hit (`outcomes[0]`); the effect is re-chosen now, so
 * one that ended during the Strike is not counteracted. Never throws. `deps`: `rollCounteract`, `deleteEffect`, `rng` (as `dispelEffect`).
 */
export async function applyDispellingSpellstrike(combat, combatant, target, picked, deps = {}) {
  const none = { line: null, gmLines: [] };
  try {
    const { entry, spell, outcomes } = picked ?? {};
    if (!HIT.has(outcomes?.[0])) return none;
    const plan = dispellingSpellstrikePlan(combat, combatant, target);
    if (!plan) return { line: null, gmLines: [`Dispelling Spellstrike: nothing to counteract on ${target?.name ?? "the target"}`] };
    const modifier = counteractModifier({ spell, entry });
    if (modifier === null) return { line: null, gmLines: [`Dispelling Spellstrike: the counteract modifier could not be read; counteract ${plan.chosen.effect.name ?? "the effect"} by hand (DC ${plan.dc})`] };
    const level = Number(combatant.actor?.system?.details?.level?.value ?? combatant.actor?.level);
    const result = await dispelEffect(
      { chosen: plan.chosen, modifier, dc: plan.dc, spellRank: counteractRank({ level }) },
      { rollCounteract: deps.rollCounteract ?? defaultRollCounteract, deleteEffect: deps.deleteEffect, rng: deps.rng },
    );
    return { line: dispelLine("Dispelling Spellstrike", plan.chosen.effect.name ?? "an effect", plan.dc, result, "counteract"), gmLines: [] };
  } catch (err) {
    console.error(`${MODULE_ID} | #2226: Dispelling Spellstrike failed:`, err?.message ?? err);
    return none;
  }
}
