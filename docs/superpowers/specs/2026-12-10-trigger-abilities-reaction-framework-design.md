# Trigger abilities through the reaction framework (#1699)

Refs #1699, stays open as the tracker. Capability ticket from the #1587 screen (`docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`, group B). Shared with #1669 (triggered frenzies), which is specced after this.

**Depends on:** `scripts/npc-reactions.mjs` and `resolveReactions`, #959's death-reaction seam, #1675's free-action step (`docs/superpowers/specs/2026-12-10-undying-myth-design.md`), #1019's `died` subject filter.

## Scope

The ticket says the self-ability offering code cannot evaluate a Trigger. The module already has a trigger framework for reactions (about 30 trigger kinds, name-matched definitions with a kind and policy, `resolveReactions`), so the trigger abilities go through it rather than a second evaluator in the self-ability code. Eight abilities are built: Never Fall (Obrimar), Recovery (Spiral Seal), Lifedrinker (Balor), Absorb Sin (Atrixyl), Thus Always to Tyrants (Fangwood Sentinel Corps), Numbing Strike (Lograsi), Warded Casting (Emaliza Zandivar) and Pallid Curse (Sanctum Guardian).

## Approaches

1. **Reaction-framework definitions plus a reviewed table (chosen).**
2. A separate trigger evaluator inside the self-ability code. Duplicates the framework's trigger kinds, policies and per-round bookkeeping. Rejected.

## Design

1. **Definitions.** Each ability is an `npc-reactions.mjs` entry (name match, trigger, kind, policy `always`, since a free beneficial response has no downside). Numbers come from a reviewed `data/npc-trigger-abilities.json`, one hash-pinned entry per text with its heal formula, effect and frequency, cross-checked against the item's enrichers. All eight are free actions and run through #1675's free-action step, so they do not spend the creature's reaction.
2. **Triggers and entries.**
   - Never Fall: `reducedToZero`, only the first time that day; it stays standing and regains 25 HP, as a cancel-defeat entry like Undying Myth.
   - Recovery: `reactorDamaged` while above its Broken Threshold; regains 30, once per round. The plan confirms the Broken Threshold is readable for the Spiral Seal; if not, it is left out.
   - Lifedrinker: `died` with subject "killed by the reactor", a living creature of level 15 or higher; regains (10d8+80).
   - Absorb Sin: the same kill trigger against a creature within the true sin scent range, read by the plan from the sense's range; regains 6d6.
   - Thus Always to Tyrants: the kill trigger against an enemy of equal or higher level, once per hour; allies in a 15-ft emanation gain +1 status to attack rolls for 1 round and each enemy there makes a Will DC 18 save against the text's debuff.
   - Numbing Strike: a new own-Strike-hit trigger, fired by the Strike executor when the target was off-guard and took damage; the target becomes Clumsy and takes -10 ft to Speeds until the end of Lograsi's next turn.
   - Warded Casting: a new own-spell-cast trigger, fired by the spell executor; 20 temporary HP and resistance 20 to acid, cold, electricity or fire until its next turn, once per round. The type is chosen as the one matching the most damage from the creature's current opponents' known attacks, falling back to fire; the plan confirms this is evaluable, otherwise the entry is left out.
   - Pallid Curse: a new own-damage-dealt trigger for void damage to a creature within 30 ft, once per day; the target makes a Fortitude DC 32 save with the text's Sickened outcomes through the save-outcome path.
3. **New triggers.** `ownStrikeHit`, `ownSpellCast` and `ownDamageDealt`, each fired once by the executor that already knows the result, so there is no new bookkeeping. The `died` subject filter gains `killedByReactor` and a target level and living filter.
4. **Left out and pointed.** Chemical Fertilizer (an alchemical item activation) and Primal Sink (an effect's primal trait): the module does not hold those facts. Shelyn's Thanks (a haunt disabled) and Ancestral Response (a creature calling out): not evaluable. Warning Hoot and Read the Cards: initiative-timing triggers that never go through `resolveReactions` (Warning Hoot's ally buff also needs #1590; pointer there). Blood Soak and Bloodletting: no trigger, a kill memory and a last-action requirement (pointer on #1688). Unleash Psyche, Debilitating Strike and Precise Debilitations: passives granting actions or choices (pointer on #1701).
5. **Audit.** Modeled rows move to modeled; left-out rows stay listed with their owner.

## Testing

Each definition fires on its trigger and not otherwise (first versus second 0 HP of the day, a kill by the reactor versus an ally's, level 14 versus 15, an on-hit versus a miss, off-guard versus not); the once per round, day and hour limits hold; a free action does not spend the reaction and a normal reaction remains available after it; each applies its heal, temporary HP, resistance or condition; the hash pins and audit fixture pass and an unreviewed variant fails the audit.

## Architecture impact

None expected: edits to existing files and one data table.

## Deployment impact

None.
