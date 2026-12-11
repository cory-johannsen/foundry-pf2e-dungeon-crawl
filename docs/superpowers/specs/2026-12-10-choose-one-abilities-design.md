# Choose-one abilities: Wicked Bite and the Debilitating Strike family (#1701)

Refs #1701, stays open as the tracker. Capability ticket from the #1587 screen (`docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`, group D).

**Depends on:** #1688's event log (`lastActionWas` with a limb and "damaged", `docs/superpowers/specs/2026-12-10-creature-event-log-design.md`), #1699's `ownStrikeHit` trigger (`docs/superpowers/specs/2026-12-10-trigger-abilities-reaction-framework-design.md`), #1669's plan flag `decision: true` on a reaction definition, the one-candidate-per-option pattern of #1117.

## Scope

Wicked Bite (the Urdefhan family, 13 texts, 10 audit rows) and the Debilitating Strike and Precise Debilitations free actions (Sizkmi, Thrune Agent, Drandle Dreng, Scarlet Triad Agent; 7 texts). The Sizkmi passive rows only grant the action or add options and are not offered themselves. Read the Cards (17 texts) is a random suit effect at initiative, not a choice, and is ticketed with Warning Hoot as an initiative-timing family.

## Approaches

1. **Wicked Bite as one candidate per option; Debilitating Strike as a decision reaction (chosen).**
2. Choose the option by a fixed rule. Simpler, but the owner chose a real model decision for #1669 and a fixed rule would often pick the wrong debilitation. Rejected.

## Design

1. **Wicked Bite.** A reviewed `data/npc-choose-one-abilities.json`, one hash-pinned entry per text with the Fortitude DC, the Drain Blood heal amounts (5 and 10, or 10 and 20 for the Blood Mages) and the option names, cross-checked against each item's `@Damage` and `@Check` values.
   - Requirement: the last action was a jaws Strike that damaged a creature, read through `lastActionWas` (limb `jaws`, `damaged`); the Blood Mage wording "on its last action" is the same.
   - Candidates: one per option, as #1117 does for Mythic Point spends. Drain Blood: Fortitude save; on a failure the target is Drained and the user regains the failure amount, on a critical failure the critical amount. Drain Vitality: Fortitude save; Enfeebled for 1 hour on a failure or critical failure, as the text words it. The Blood Mage's necromancy trait on Drain Vitality is carried on the check.
   - Critical hit: if the jaws Strike was a critical hit, one both-effects candidate applies both options with the one save result.
   - Execution: the existing save-outcome path with a reviewed outcome per option.
2. **Debilitating Strike family.** A reaction definition on `ownStrikeHit` with `decision: true`, so the AI really chooses and every fallback declines. Trigger: the Strike hit an off-guard creature and dealt damage; Thrune Agent's text instead says its last action was a successful Strike against an off-guard creature, read through the log. Options are the debilitations the creature's own items list: -10 ft status penalty to Speeds, or Enfeebled (Debilitating Strike); Drandle Dreng adds "can't flank or contribute to allies' flanking"; Precise Debilitations adds Off-Guard and an extra 2d6 precision damage from its attacks; Scarlet Triad Agent lists Brow Gash, Deep Cut, Hamstring and Low Blow; Sizkmi's list combines both of its items. Each debilitation is a module effect on the target lasting until the end of the creature's next turn and never stacking with itself.
3. **Read the Cards and Warning Hoot.** A follow-up ticket for initiative-timing free actions, which never go through `resolveReactions`: Read the Cards (a random suit with its effect for 1 minute, doubled if it matches the harrowkin's suit) and Warning Hoot (allies +1 to initiative).
4. **Audit.** Modeled rows move to modeled; Read the Cards stays listed against the new ticket.

## Testing

Wicked Bite is offered only after a damaging jaws Strike, with one candidate per option and one both-effects candidate on a critical hit; each save outcome applies its condition and heal and the DC and amounts are right per text; Debilitating Strike fires only on a damaging hit against an off-guard creature, offers the creature's own options, applies the chosen one until the end of the creature's next turn and a decline applies nothing; Thrune Agent's last-action wording works through the log; the hash pins and audit fixture pass.

## Architecture impact

None expected: edits to existing files and one data table.

## Deployment impact

None.
