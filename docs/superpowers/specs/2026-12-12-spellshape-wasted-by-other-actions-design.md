# A pending spellshape is wasted by any other action (#2190)

Refs #2190, stays open as the tracker. Bug from #1856 (PR #2189, v0.134.39), reported by the dispatcher.

**Builds on:** #1120's pending-spellshape record (`scripts/agent-candidates.mjs` `applyCandidateToTurnState`, `scripts/spellshape-pending.mjs`, `scripts/dungeon-combat.mjs`) and #1856's `extendRange` (`docs/superpowers/specs/2026-12-11-spellshape-extend-range-design.md`).

## The rule

pf2e 8.7.2, the Spellshape trait description (`PF2E.TraitDescriptionSpellshape`): "Spellshape actions tweak the properties of your spells. You must use a spellshape action directly before casting the spell you want to alter. If you use any action (including free actions and reactions) other than casting a spell directly after, you waste the benefits of the spellshape action. The benefit is also lost if your turn ends before you cast the spell. Any additional effects added by a spellshape action are part of the spell's effect, not of the spellshape action itself."

## The bug

`applyCandidateToTurnState` clears `pendingSpellshape` only when a spell candidate is applied. Any other candidate (a Stride, a Strike) spreads the old turn state and keeps the record, so Reach Spell or Dizzying Spell, then Stride, then a cast wrongly keeps the benefit. Existing tests assert that survival (`tests/agent-candidates-spellshape-range.test.mjs`, `tests/agent-turn-state-spellshape.test.mjs`). Reactions the caster uses on its own turn run through the reaction framework and never touch the candidate transition, so they have the same hole.

## Approaches

1. **Drop the record on every other action, including reactions (chosen).**
2. Fix only the candidate transition and ticket reactions. Smaller, but leaves the same bug when the caster uses a reaction between the spellshape and the cast. Rejected.

## Design

1. **The transition.** In `applyCandidateToTurnState`, any candidate other than a spell cast drops `pendingSpellshape`, as a spell cast already does. The exceptions are the spellshape feat itself, which sets the record, and a cast that fails to start, which keeps it because nothing was spent. The existing "turn ends" clearing stays.
2. **Reactions.** A reaction the caster uses during its own turn drops the record. The hook sits where the reaction executor already reads and writes the caster's turn state (`getAgentTurnState`, `setAgentTurnState` in `scripts/dungeon-combat.mjs`), so a Reactive Strike triggered by an opponent's move on the caster's own turn wastes the spellshape. A reaction on another creature's turn has no record to drop.
3. **Free actions.** The module has no free-action candidate today, so there is nothing to hook. A test pins that every candidate type either drops the record or is a spell cast, so a future free-action candidate cannot silently keep it.
4. **Offering.** The vocabulary keeps offering non-spell candidates while a record is pending, and a summary note says the action wastes the spellshape, so the AI can choose it knowingly. Nothing is hidden.
5. **Entries.** Dizzying Spell and Reach Spell share this one path and are the only approved spellshape entries, so the fix covers all of them.

## Testing

A Stride, a Strike and a non-spell candidate of each type drop the record; a spell cast consumes it; a cast that fails to start keeps it; the spellshape feat sets it; a reaction on the caster's own turn drops it and a reaction on another creature's turn does not touch it; the two existing tests that assert survival now assert the record is dropped; Dizzying Spell and Reach Spell each run through the sequence. After merge the ticket goes to `verification`: a caster with Reach Spell uses it, then a Stride, then tries a cast beyond normal range, which is refused or not offered.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `tests/` only, so a world reload after the update; no restart.
