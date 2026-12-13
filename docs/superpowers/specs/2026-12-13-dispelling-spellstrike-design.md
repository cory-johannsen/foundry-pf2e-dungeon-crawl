# Dispelling Spellstrike (#2226)

Refs #2226, stays open as the tracker. Left out of #1871 (`docs/superpowers/specs/2026-12-12-devastating-and-overwhelming-spellstrike-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, the text-pinned `MAGUS_FEATS` table), #1047's NPC dispel (`scripts/npc-dispel.mjs`: `chooseDispelTarget`, `effectCounteractDc`, `dispelEffect`) and the counteract roll in `scripts/counteract.mjs`. Related: #1956.

## Problem

Dispelling Spellstrike (Magus, level 16, 3 actions): "Requirements: your Spellstrike is charged. Make a Spellstrike. If it hits, you also attempt to counteract a single spell of your choice that is active on the target. The counteract rank is half your level rounded up, and the counteract check modifier is the standard modifier for counteracting with a spell (your Intelligence modifier plus your spellcasting proficiency bonus, plus any bonuses or penalties that specifically apply to counteract checks)."

## Approaches

1. **Counteract the effect `chooseDispelTarget` picks (chosen).** Already reviewed and tested, never dispels an effect the Magus's own side applied, needs no new choice step.
2. Let the AI model pick among the target's active spells. More faithful to "of your choice" but needs a new offered-options step and a rank the model cannot judge. Rejected.

## Design

1. **The entry.** A reviewed entry in the `MAGUS_FEATS` table, text-pinned with `verifiedText`, so a changed text disables it. The cost is read from `system.actions.value`.
2. **Offering.** A charged Spellstrike, a legal spell and a target in reach, as the other entries require, plus at least one dispellable effect on the target. With nothing dispellable the entry is not offered and no use is spent.
3. **The cast.** A Spellstrike through the existing executor, so the charge, MAP and the slot are handled as today. The counteract happens only if the Strike hits; a miss or critical failure does nothing extra.
4. **Which spell.** The effect `chooseDispelTarget` picks: the target's highest-rank spell-created effect, ties broken by the longest remaining duration, never one the Magus's own side applied. The card names the chosen effect.
5. **The check.** `rollCounteract` through `dispelEffect`. Counteract rank is half the Magus's level rounded up; the modifier is Intelligence plus spellcasting proficiency plus any counteract bonuses or penalties; the DC is the effect's counteract DC (`effectCounteractDc`). The effect is deleted only when counteracted, and the card reports the outcome.
6. **Exclusions.** One Spellstrike feat per turn, as the table already enforces. Creature targets only, as `chooseDispelTarget` limits.
7. **Left out.** Model-chosen effect selection and counteracting effects on objects; filed by the reporter if the owner wants them.

## Owner-review points

The effect is chosen deterministically rather than "of your choice". The modifier reads the Magus's own spellcasting proficiency, which the plan checks against the live actor.

## Testing

Offered only with a charged Spellstrike, a legal spell, a target in reach and a dispellable effect; not offered with nothing to dispel. A hit counteracts the chosen effect at rank ceil(level/2) with the Magus's modifier and the effect's DC; success deletes it, failure leaves it; a miss does nothing extra. An effect applied by the Magus's side is never chosen. A changed text disables the entry. Fixtures carry the live shape of effects (origin, rank, remaining duration) and the actor's proficiency as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
