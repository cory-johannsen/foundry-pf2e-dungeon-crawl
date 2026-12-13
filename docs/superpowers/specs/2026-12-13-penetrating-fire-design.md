# Penetrating Fire (#2283)

Refs #2283, stays open as the tracker. Left out of #1879 (`docs/superpowers/specs/2026-12-12-gunslinger-shot-modifier-feats-design.md`). Texts are from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: `GUNSLINGER_FEATS`, `firearmFacts`), the cover calculation (`coverBetween` in `scripts/cover-calc.mjs`) and the module's existing multi-target damage application.

## Problem

Penetrating Fire (Gunslinger, level 10, 2 actions; requirement: you're wielding a loaded firearm or crossbow): "You blast a bullet through one foe and into another. Choose two targets, one of which would give the other lesser cover against your ranged attacks. Make a single ranged Strike with the required weapon against both targets. This attack ignores any lesser cover the nearer target provides the other. Roll damage only once and apply it to each creature you hit. Penetrating Fire counts as two attacks for your multiple attack penalty." The module's Strike executor makes one attack against one target and rolls and applies damage separately.

## Approaches

1. **One attack roll compared against each target's AC, damage rolled once (chosen).**
2. Two separate Strikes. Applies resistance and the attack roll twice, against the text. Rejected.

## Design

1. **The entry.** A reviewed entry in `GUNSLINGER_FEATS`, text-pinned with `verifiedText`; a changed text disables it. The cost is read from `system.actions.value`. Requirement: a loaded firearm or crossbow.
2. **The targets.** Two foes, one of which would give the other lesser cover against the Gunslinger's ranged attacks, found with `coverBetween`. The nearer foe is the cover-giver, the farther the covered target. Both must be in range of the weapon. One candidate per qualifying pair, ranked by the combined value of the two.
3. **One attack roll against both.** A single ranged Strike with the required weapon, one attack roll compared against each target's AC separately, each with its own degree of success. The attack ignores any lesser cover the nearer target provides the other, so the farther target gets no cover bonus from the nearer one. Any other cover, such as a wall between them, still applies.
4. **Damage once.** Damage is rolled once and applied to each creature hit. A target the attack critically hits takes the doubled damage and a target it merely hits the normal damage, as for the module's existing multi-target damage. Resistances and weaknesses apply per target.
5. **Multiple attack penalty.** The Strike uses the current penalty once; it counts as two attacks, so the penalty rises two steps afterwards.
6. **Ammunition.** One round is spent, since it is a single Strike. A misfire follows the normal misfire rules, for the whole attack.
7. **Display.** The card names both targets, the one roll, each target's degree of success and the damage each took.
8. **Left out.** A player prompt, since players roll from the sheet; the reporter files a human-sheet version if the owner wants it.

## Owner-review points

The per-target crit doubling follows the module's existing multi-target damage, which the plan confirms. A single roll compared against two ACs needs the Strike executor's multi-target path; the plan checks how an area Strike handles it today.

## Testing

Offered only with a loaded firearm or crossbow and a pair where the nearer foe gives the other lesser cover, both in range; not offered with no such pair. One roll is compared against each AC with its own degree; the farther target gets no lesser cover from the nearer one but still gets other cover; damage is rolled once and applied per target, doubled on a critical hit, with resistances per target; the penalty rises two steps afterwards; one round is spent. A changed text disables the entry. Fixtures carry the live shape of tokens, cover results and firearm state as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
