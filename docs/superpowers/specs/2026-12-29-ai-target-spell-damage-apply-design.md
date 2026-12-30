# AI-controlled targets of a player's spell: apply the damage and conditions (#4268)

Refs #4268, #4259, #4184, #3385. Stays open as the tracker. Owner-approved design (2026-12-29). Builds on #4259's handler (PR #4267, `scripts/spell-save-auto.mjs`, `scripts/reaction-intercept.mjs`).

## Problem

#4259's handler rolls an AI-controlled target's save when a player's spell card targets it, but applies no damage or conditions. In a hosted GM-less run nobody clicks the card's buttons, so the result still waits. A player-cast burst also gets no cover origin, because the burst centre is not on the card (`areaFor` covers only a cone, line or emanation).

## What was read

- `buildSpellSaveStamp` / `aiSaveTargets` / `areaFor` in `spell-save-auto.mjs` (PR #4267 branch; the PR was still open when read).
- The AI-caster path, `castAreaSpellAndApplySaves` (`combat-npc-abilities.mjs` ~397): roll the save, `spell.rollDamage({ target, outcome })`, `applyBasicSaveDamage(roll, outcome, target, caster, { rollOptions })` (`combat-spell-executors.mjs` ~795, #3385), then `applySpellshapeEffects`.
- On a player's cast the player rolls damage with the card's own Damage button; that card is not the module's.

## Design

1. **Damage: apply the player's roll, never roll a second one.** The module does not call `spell.rollDamage` for a player's cast, because the player's own Damage click would then roll damage twice. A `createChatMessage` handler on the acting client watches for the caster's `damage-roll` card from the same spell, tied to the stamped cast card. For each AI target with a recorded save outcome it applies that roll through `applyBasicSaveDamage`, which scales by the save degree and applies the spell rule and `rollOptions`. Each damage card is handled once, marked `aiDamageApplied`. Plan task 1 confirms live how pf2e links the damage card to the cast card (`flags.pf2e.origin.messageId`; if absent, the same caster and spell in the same round).
2. **Conditions.** Conditions that follow from the save degree, and spellshape effects, apply at save time through the helpers the AI-caster path uses; no damage roll is needed. Plan task 1 names those helpers. A spell whose conditions cannot be applied that way goes to a GM-only note naming the target and degree, as today (a named limit).
3. **The card's own button.** Not removed: it is one button for every target of the card, so hiding it would also hide it from a player-controlled target. After the module applies damage, #4259's GM-only note changes to "damage applied automatically; do not click Apply on the card".
4. **Cover origin for a burst.** Use the player's placed `MeasuredTemplate` for the card (`flags.pf2e.origin.messageId`) when it exists as the save rolls, so a burst gets the same cover as an AI caster's. With no template placed yet, no cover, and the note says so. The handler does not wait, because a GM-less run must not stall.
5. **Scope.** Spells with a save from a human-driven caster, as in #4259. Not in this ticket: saves from other cards, spells with no save.

## Tests

Damage applies once per damage card and scales by degree (full, half, double, none); a second `createChatMessage` applies nothing; a player-controlled target is untouched; no template means no cover and a placed template gives a burst cover origin; a damage card from another spell or caster is ignored. Fixtures use the live shapes (`flags.pf2e.origin`, the damage-roll context, `MeasuredTemplate` flags, unlinked tokens). Live check: a player's Frostbite at an AI Gold Dragon in a hosted GM-less scratch run, then the player's Damage click.

## Approaches considered

(a) Apply the player's damage roll to AI targets (chosen). (b) The module rolls its own damage on the cast card (rejected: doubles damage with the player's click). (c) Hide the card's button (rejected: hides it for player targets).

## Architecture impact

None expected: handlers in `reaction-intercept.mjs` and `spell-save-auto.mjs`; the plan checks the import graph.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
