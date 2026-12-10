# NPC rage and frenzy family (#1668)

Refs #1668, stays open as the tracker. Capability ticket split from #1584 (`docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md`).

**Builds on:** #1584's screen, #1858's requirement predicates (`npcSelfRequirementHolds`), `abilityRecharge`, the form exit funnel pattern (`leaveForm` in `scripts/npc-prose-execute.mjs`), and the candidate choke point used by #1554 (`formDropsCandidate`) and #1664.

## Scope

- **Built:** Rage (all 14 rows), Tainted Rage (2), Celestial Rage, Armag's Rage, Badger Rage, Ruinous Rage, Tempest Rage, Divine Frenzy, Renewed Vigor, and the Drunken Rage row for the Drunken Brawler.
- **Left out, listed in the audit with the missing requirement, owned by #1586:** Fanatical Frenzy (4 rows, requires "has taken damage"), the Drunkard's Drunken Rage (requires "is drunk", ends on sobering up), Scent of Blood (requires a bleeding creature in scent range). A pointer comment goes on #1586.
- **Not here:** Blood Frenzy and Poison Frenzy (#1669).

## Findings

Most NPC Rage items carry rule elements predicated on `self:effect:rage` plus a temp HP rule (`flags.system.rageTempHP` or `TempHP`), but they are inconsistent: Fanatical Frenzy has `rules: []`; Villamor Koth and the Giant Badger have absolute AC and damage in the text with only deltas in the rules; temp HP appears as `ActiveEffectLike` with `override` or `upgrade`, or as `TempHP`. The linked character effect "Effect: Rage" has temp HP of level plus Con and cannot stand in. The riders (concentrate ban, end conditions, "can't voluntarily stop", Fatigued afterwards, cooldown) appear only in the text.

## Approaches

1. **A hand-entered reviewed table with a module marker slug and a cross-check against the item rules (chosen).**
2. Let the marker use the slug `rage` so each item's own rules apply, the table adding only temp HP and riders. About a third of the items are missing, partial or absolute, and a changed compendium rule would silently change play. Rejected.
3. Build the left-out abilities without their requirements. The AI would rage when it should not; breaks the completeness rule. Rejected.

## Design

1. **Table.** `data/npc-rage-abilities.json`, keyed by ability and pinned by `descriptionHash`. Each entry carries its numbers by hand: temp HP, bonuses by selector, absolute AC or AC change, speed bonus, damage dice (Tempest Rage's 1d4 electricity, Ruinous Rage's persistent bleed), weakness (Celestial Rage's unholy 10) and Divine Frenzy's Perception and Will penalty and spell DC and attack bonus. The completeness rule applies.
2. **Marker effect.** The module creates its own marker from the entry with the slug `module-rage` (not `rage`), so the item's own `self:effect:rage` rules never fire alongside it. It lasts 1 minute through normal effect expiry.
3. **Cross-check.** A test compares each entry with the item's own rule elements where they exist (the `rageTempHP` value, the AC delta, the damage bonuses) and fails on a mismatch.
4. **End and exit.** One `endRage` funnel, as `leaveForm` is for forms. End conditions: `duration`, `noPerceivedEnemies` (checked at the start of the creature's turn and after each action using the existing visibility helper; the approximation is flagged for owner review), `unconscious`, `combatEnd`. Every exit removes the marker and only the temp HP the rage granted, applies `fatiguedAfter` if the entry says so, and starts the cooldown (`cooldownRounds` 10 through `abilityRecharge`; Tempest Rage's 1d10 minutes is a dice recharge in rounds). Temp HP is granted as the larger of the current value and the entry's, since temporary HP does not stack.
5. **Riders.** `noVoluntaryStop` generates no Dismiss entry. The concentrate ban drops concentrate-trait actions except Seek and rage-trait actions (Divine Frenzy also allows Casting a Spell) at the candidate choke point, as a predicate beside the form and speech ones. Requirements the grammar can read ("isn't Fatigued or raging") are evaluated through #1858's predicates.
6. **Audit.** The `characterLinkedEffect` rows for the accepted abilities move to modeled; the left-out ones keep their owner pointers. #1584 stays open as the tracker.

## Testing

Per-entry numbers and the cross-check; temp HP stacking and removal; each end condition; fatigued after; cooldown and recharge; no Dismiss entry for `noVoluntaryStop`; the concentrate predicate; requirements; the hash pin and audit fixture.

## Architecture impact

A new `scripts/` file for `endRage` and the family; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.
