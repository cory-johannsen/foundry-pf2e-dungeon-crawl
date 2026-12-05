# NPC Save Abilities: Chosen Skill With Matching Bonus (Steal Knowledge)

**Issue:** #1609 — Steal Knowledge (six Whisper Dragons): the actor chooses a skill; a failure gives the target a status penalty to it and the actor the matching bonus. Capability follow-up from #1352 (batch of #988); umbrella #1613.

**Builds on:** #935 golden audit (`tests/fixtures/npc-save-ability-audit.json`), `scripts/npc-ability-overrides.mjs` (`verifiedText`), the NPC save-ability descriptor and apply path in `scripts/dungeon-combat.mjs` (`applyNpcAbilityDegree`).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; the module picks the target's highest-modifier skill).

## Summary

Steal Knowledge (Whisper Dragon, Young, Adult and Ancient, each with a Spellcaster variant): "The dragon plucks a fragment of knowledge from the mind of a creature within 60 feet, choosing a skill to affect. The creature must attempt a Will save [DC 23, 28 or 35]. Success: unaffected. Failure: for the next minute, the creature takes a -1 status penalty to checks using that skill, and the dragon gets a +1 status bonus to using that skill. Critical Failure: as failure, but the penalty is -2 and the bonus is +2." All six are `reportOnly` today (`unparsedBlock`).

## Investigation findings

- The module can apply conditions and granted effects, but it has no way to choose a skill at use time and apply a matching bonus to the actor.
- The penalty and bonus are both status modifiers on one skill, so each can be a PF2e effect item with a `FlatModifier` rule.

## Goals, non-goals, anti-goals

- **Goals:** automate Steal Knowledge with a per-use skill choice and paired target and actor effects.
- **Non-goals:** a GM prompt for the skill; Lore skills.
- **Anti-goals:** stacking that PF2e's status-bonus rules forbid; an orphaned bonus left on the dragon after the target's penalty is gone.

## Approaches

- **A. The module picks the target's highest-modifier skill (chosen).** Deterministic; hits where the target is strongest.
- **B. A GM prompt each use.** Interrupts every use for a dragon the AI usually runs. Rejected by the owner.
- **C. The dragon's best skill.** The bonus is flat, so the skill matters little to the dragon, and it ignores what the target loses. Rejected by the owner.

## Design

1. **Overrides.** Each of the six dragons gets an override entry with `verifiedText`, replacing `reportOnly`. The save is Will with the DC from each dragon's own text.
2. **Skill choice.** The descriptor gains `chosenSkill: { pick: "targetHighest" }`. At use time the module reads the target's core skills (Lore excluded), picks the highest modifier, breaks ties alphabetically, and names the skill on the result card.
3. **Outcomes.** Success and critical success: nothing. Failure: a module-built effect "Steal Knowledge (<Skill>)" on the target with a -1 status penalty to checks with that skill for 1 minute, and a matching effect on the dragon with a +1 status bonus to the same skill for 1 minute. Critical failure: -2 and +2.
4. **Effect items.** Generated in code rather than granted from a compendium. Each carries `FlatModifier` rules selecting the skill, a 1-minute duration, and a module flag naming its source use, so the pair is created and removed together.
5. **Stacking.** PF2e's rules handle it: status bonuses and penalties do not stack, only the highest applies. A repeat use on the same target and skill replaces the earlier effects. Different skills or targets create separate effects.
6. **AI candidates.** Offered like other single-target save abilities within 60 feet.

## Specifier's calls (marked for owner review)

- The dragon's effect is removed with the target's effect if the target's is removed early (for example, the target dies).
- Only core skills count; Lore skills are excluded.
- The pick uses the target's displayed modifier, including conditions.

## Testing

- All six dragons resolve to the override, each with its own DC; the #935 audit fixture changes only for these rows (regenerated).
- Skill pick: highest modifier, a tie, a Lore skill ignored.
- Failure creates -1 and +1 effects; critical failure creates -2 and +2; success creates none.
- A repeat use on the same target and skill replaces the earlier effects.
- Removing the target's effect removes the dragon's.

## Architecture impact

None.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

How the generated effect items are created and flagged; how the skill modifiers are read from the actor; the descriptor wording.
