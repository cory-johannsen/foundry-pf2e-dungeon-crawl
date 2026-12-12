# Magus's Analysis (#1874)

Refs #1874, stays open as the tracker. Cut from #1389's first slice (`docs/superpowers/plans/2026-12-09-magus-spellstrike.md`); parent #997.

**Builds on:** #1389's Spellstrike (`scripts/spellstrike.mjs`, Recharge Spellstrike and the charge state in `scripts/agent-feature-state.mjs`), #1688's event log (`scripts/creature-events.mjs`) and #1817's world-time actor-flag immunity pattern (`docs/superpowers/specs/2026-12-11-post-save-immunity-actor-record-design.md`).

## The feat (pf2e 8.7.2, Magus's Analysis, level 1, 1 action)

"You make an assessment informed by your knowledge of how a creature fights. Attempt a check to Recall Knowledge about a creature, then recharge your Spellstrike. You gain a +1 circumstance bonus to your check if you previously hit the creature with a Strike this turn. The subject of your check is temporarily immune to Magus's Analysis for 1 day."

## Finding

The recharge half is a reuse of Recharge Spellstrike. The bonus reads the event log. The immunity is the world-time actor-flag shape #1817 built. The check is the gap: the module has no Recall Knowledge model (no DC, no skill choice; `scripts/npc-check-abilities.mjs` leaves Sage's Analysis out for the same reason). The check's only output is information for the GM, since the AI has nothing to do with the answer, and the recharge happens whatever the result.

## Approaches

1. **Roll the check through the system's own Recall Knowledge action and report to the GM (chosen).**
2. Skip the roll and only recharge. Smaller, but it drops the "attempt a check" half and the GM sees no result card. Rejected.

## Design

1. **The entry.** One reviewed entry in the Magus feat table, pinned by `descriptionHash`, so a changed text disables it. It is a candidate when the Spellstrike is spent (there is nothing to recharge otherwise) and a visible creature is a legal subject that is not immune.
2. **The check.** The Magus rolls Recall Knowledge through the system's own action. The skill is the knowledge skill with the highest modifier among those that apply to the target's type (Arcana, Nature, Occultism, Religion, Society, or a Lore the Magus has). The DC and degree come from the system's Recall Knowledge handling; the plan confirms that it computes them for a target creature, and if not the check is rolled flat with a GM note and the recharge still happens. The result is a chat card for the GM; the AI does not use it. A +1 circumstance bonus applies if the Magus hit that creature with a Strike earlier this turn, read from the event log; a missing or unreadable log means no bonus.
3. **The recharge.** After the check the Spellstrike recharges whatever the degree, as the text says. A failed or unavailable check does not prevent it. It uses the same path as Recharge Spellstrike, so conflux recharge and the charge record behave as today.
4. **The immunity.** The subject becomes immune to Magus's Analysis for 1 day, stored as a world-time actor flag on the Magus keyed by the target (the #1817 pattern), so it holds across combats. The candidate is not offered against an immune creature.
5. **Left out.** Nothing is left out. A general Recall Knowledge action for the AI, and Sage's Analysis in the check table, are outside this ticket and the audit fixture says so; Sage's Analysis can reuse this check once it exists.

## Testing

The entry is offered only with the Spellstrike spent, a visible creature and no immunity; the check uses the Magus's best applicable knowledge skill; the +1 applies only after a Strike hit on that creature this turn; the chat card is posted once; the Spellstrike recharges on every degree and when the check is unavailable; the immunity is set for a day and blocks a second use on that creature but not on another; it holds across a new combat and expires after a day; a changed text disables the entry; the existing Spellstrike and recharge tests still pass. After merge the ticket goes to `verification`: a live AI magus with a spent Spellstrike using Magus's Analysis on a creature.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
