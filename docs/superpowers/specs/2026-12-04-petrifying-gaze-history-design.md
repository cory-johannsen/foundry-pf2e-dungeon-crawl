# NPC Save Abilities: Per-Target History for Petrifying Gaze

**Issue:** #1607 — Petrifying Gaze (Basilisk and five Dracoliscks): the outcome depends on whether the target was already slowed by this ability or Petrifying Glance. Capability follow-up from #1352 (batch of #988); umbrella #1613.

**Builds on:** #1097 (aura-linked save abilities; `scripts/npc-aura-linked-abilities.mjs`: `priorState`, `greater`, Medusa's Focus Gaze), #935 golden audit (`tests/fixtures/npc-save-ability-audit.json`), `scripts/npc-ability-overrides.mjs` (`verifiedText`), `scripts/dungeon-combat.mjs` (`applyConditionWithReactions`).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; tagged-condition approach; Petrifying Glance filed as follow-up #1646).

## Summary

Petrifying Gaze: "If it fails and hasn't already gained the slowed condition from Petrifying Glance or this ability, it gains Slowed 1. If the creature fails this save when it already has the slowed condition from this ability or Petrifying Glance, the creature is permanently turned to stone." Today all six creatures are `reportOnly`. The module must tell a Slowed from this ability apart from any other Slowed, so a spell's Slowed never petrifies.

## Investigation findings

- Affected creatures: Basilisk (Fortitude DC 22) and the Black, Blue, Green, Red and White Dracolisk (DC 28), all `reportOnly` for `unparsedInline`. The Dracolisk text differs only in the blood restoration ("fresh dracolisk or basilisk blood no more than 1 hour old").
- #1097 already provides `priorState: { kind: "condition", slug }` and a `greater` outcome that applies when the prior state is present. Medusa's Focus Gaze uses it with any Slowed, because the module could not tell the source (a GM note says so).
- The Glance reaction is not automated, so a Slowed from it would be untagged.

## Goals, non-goals, anti-goals

- **Goals:** the Gaze outcome follows the history rule; the history is carried by the condition itself so it lapses on its own.
- **Non-goals:** automating Petrifying Glance (#1646); automating blood restoration; changing Medusa's Focus Gaze.
- **Anti-goals:** petrifying a creature that was merely slowed by something else; a separate history record that can fall out of step with the conditions.

## Approaches

- **A. Tag the condition (chosen).** The Slowed the module applies from Gaze (later also Glance) carries a source-family flag; the prior-state check counts only a tagged condition.
- **B. Treat any Slowed as "already slowed".** Simpler, but petrifies on a Slowed from a spell, contradicting "from this ability or Petrifying Glance". Rejected by the owner.

## Design

1. **Overrides.** Each of the six creatures gets an override entry with `verifiedText`, replacing `reportOnly`, using the #1097 descriptor shape.
2. **`priorState` extension.** `priorState` gains an optional `taggedBy` family name. With it, the check counts only a condition of that slug carrying `flags.pf2e-dungeon-crawl.sourceFamily === taggedBy`. Without it, behavior is unchanged (Medusa's Focus Gaze).
3. **Tagging.** When Gaze applies Slowed, the condition item is flagged `sourceFamily: "petrifyingGaze"`, written when the condition is applied through the existing `applyConditionWithReactions` path.
4. **Outcome.**
   - Failure or critical failure with no tagged Slowed: Slowed 1 for 1 minute, tagged. The text gives no duration; 1 minute follows Petrifying Glance (specifier's call).
   - Failure or critical failure with a tagged Slowed: Petrified, permanently (the `greater` outcome).
   - Success or critical success: nothing.
5. **Lapse.** The history is the tagged condition, so it ends when the Slowed expires or is removed. A Slowed from a spell is untagged and never petrifies.
6. **Glance safety net.** A failed save that finds an untagged Slowed adds a GM note to the result card: "Slowed present but not tagged as from Petrifying Gaze; if it came from Petrifying Glance, the creature is petrified." The module applies nothing in that case. #1646 automates Glance and removes the need for the note.
7. **Eligibility.** The target must be able to see the creature, otherwise no save is made. The save carries the `inflicts:slowed` and `inflicts:petrified` options from the text.
8. **GM-side.** The blood restoration of a petrified creature is a note on the card, not automated.

## Specifier's calls (marked for owner review)

- Slowed 1 lasts 1 minute (the text gives no duration; matches Petrifying Glance).
- A critical failure is treated as a failure.
- Blood restoration is a note, not automated.

## Testing

- All six creatures resolve to the override; the #935 audit fixture changes only for these rows (regenerated).
- First failure applies a tagged Slowed 1; a failure with a tagged Slowed petrifies.
- An untagged Slowed does not petrify and produces the GM note.
- The tag lapses with the condition.
- A target that cannot see the source gets no save.
- `priorState` without `taggedBy` behaves as before; Medusa's Focus Gaze tests pass unchanged.

## Architecture impact

None.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

How the condition item is flagged in the apply path; the descriptor wording; the exact GM-note text.
