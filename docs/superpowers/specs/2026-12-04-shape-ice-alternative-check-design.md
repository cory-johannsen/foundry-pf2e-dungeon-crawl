# NPC Save Abilities: Alternative Reflex-or-Acrobatics Check (Shape Ice)

**Issue:** #1608 — Shape Ice (six White Dragons): the target attempts either a Reflex save or an Acrobatics check. Capability follow-up from #1352 (batch of #988); umbrella #1613.

**Builds on:** #935 golden audit (`tests/fixtures/npc-save-ability-audit.json`), `scripts/npc-ability-overrides.mjs` (`verifiedText`), the NPC save-ability descriptor and apply path in `scripts/dungeon-combat.mjs` (`applyNpcAbilityDegree`) and its placed-area targeting for burst-shaped abilities.

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; the module rolls the better modifier).

## Summary

Shape Ice (White Dragon, Young, Adult and Ancient, each with a Spellcaster variant): "The dragon reshapes a cube of ice or snow it touches, up to 10 feet across. Any creature standing atop the ice must succeed at a Reflex save or Acrobatics check [DC 15]. On a failure, the creature falls Prone atop the ice; on a critical failure, it falls off the ice entirely and is also prone." All six are `reportOnly` today (`unparsedInline`, `multipleChecks`).

## Investigation findings

- The module's save abilities assume one fixed save per ability. This is the first ability where the target chooses between a save and a skill check at the same DC.
- The ice cube has no lasting effect: only creatures standing atop it when it is reshaped are affected, so no terrain object is needed.

## Goals, non-goals, anti-goals

- **Goals:** automate Shape Ice with the alternative check; leave the audit row-by-row correct.
- **Non-goals:** a player-facing choice dialog; difficult or slippery terrain; forced movement off the ice.
- **Anti-goals:** inventing a lasting terrain effect the text does not give.

## Approaches

- **A. The module rolls the better modifier (chosen).** The rational choice, no new dialog.
- **B. A prompt to the owning player, best modifier for AI-controlled targets.** More faithful for player characters but needs a new dialog for a DC 15 check. Rejected by the owner.

## Design

1. **Overrides.** Each of the six dragons gets an override entry with `verifiedText`, replacing `reportOnly`.
2. **Alternative check.** The descriptor gains `alternativeCheck: { save: "reflex", skill: "acrobatics", dc: 15 }`. For each target the module compares its Reflex save modifier with its Acrobatics modifier and rolls the higher; a tie goes to Reflex. The result card names the one rolled.
3. **Outcomes.** Success and critical success: nothing. Failure: Prone. Critical failure: Prone, with a GM note to move the creature off the ice (forced movement of unspecified distance is not modeled).
4. **Area.** A 10-foot square at a point the dragon touches (within its reach), reusing the placed-area targeting for burst-shaped abilities, at most 10 feet across. Targets are the creatures in that area at the time of use. No lasting terrain object. The card notes that a cube of ice or snow was reshaped.
5. **AI candidates.** The ability is offered like other area save abilities, aimed at the point that catches the most enemies.

## Specifier's calls (marked for owner review)

- A tie between Reflex and Acrobatics goes to Reflex.
- A critical failure is Prone plus a GM note to move the creature.
- Flying creatures are excluded; only creatures at ground level count as "standing atop".

## Testing

- All six dragons resolve to the override; the #935 audit fixture changes only for these rows (regenerated).
- Better-modifier pick: Reflex higher, Acrobatics higher, and a tie.
- Prone on failure; Prone plus the note on critical failure; nothing on success.
- A flying creature and a creature outside the 10-foot area are unaffected.
- Existing single-save abilities are unaffected when `alternativeCheck` is absent.

## Architecture impact

None.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Where the alternative-check roll hooks into the apply path; how a skill modifier is read from the actor; the descriptor wording.
