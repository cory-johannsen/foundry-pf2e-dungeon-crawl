# AI NPC abilities: the Totum Font attunement family (#1980)

Refs #1980, stays open as the tracker. Split from #1591 (which built Brilliance of Flame). Tracker: #1590.

**Builds on:** #1591's fire-ability table (`data/npc-fire-abilities.json`, `scripts/npc-fire-abilities.mjs`), whose `moveThenUse` family already runs Brilliance of Flame (Fly 30 then an Elemental Eruption) gated by `requiresRollOption: "elemental-attunement:fire"`, plus `attunementMet`, `readEruption` and `damageTypeOverride`; `scripts/area-move.mjs`; #1408's different-creature Strike machinery; the Grapple executor; #1688's event log; and #1701's choose-one options. Texts are from pf2e 8.7.2 (Totum Font, level 15).

## The abilities

The font is always attuned to one element (air, earth, fire, metal, water or wood), changed as a single action or free when it rolls initiative (`elemental-attunement:<element>` roll options).
- **Tempest Charge** (air, 1 action): Flies 60 feet and makes a tendril Strike against a creature it hasn't attacked this turn.
- **Overflowing Tide** (water, 2 actions): a torrential Elemental Eruption pushing creatures in the area 20 feet (10 on a successful save).
- **Serrated Flurry** (metal, 1 action, once per round): two tendril Strikes, each against a different creature within reach, dealing slashing damage.
- **Entomb** (earth, free action): requires its last action to be a successful tendril Strike; attempts an Athletics check to Grapple the target.
- **Briar's Hold** (wood, 2 actions): each creature within 20 feet makes a Fortitude DC 36 save or becomes Slowed 1 for 1 minute; a creature already slowed by Briar's Hold that fails becomes Petrified for 1 minute, turned to wood.
- **Reactive Strike** (air, fire or water) and **Shield Block** (earth, metal or wood): the glossary reactions, gated by "attuned to".

## Approaches

One sensible way: a reviewed entry per ability on the shapes #1591 and its siblings already provide. A bespoke executor per ability would duplicate them.

## Design

1. **The gate.** Each entry carries `requiresRollOption`, extended to accept a list ("any of") for the two reactions. The roll option is the font's own `elemental-attunement:<element>`.
2. **Entries**, each pinned by `descriptionHash`:
   - **Tempest Charge:** the `moveThenUse` shape with a Strike as the second step; "not attacked this turn" reads the turn's event log.
   - **Overflowing Tide:** the font's own Elemental Eruption, then each creature in the 20-foot emanation is pushed 20 feet, or 10 on a success, through `area-move.mjs` (a push stops at a wall or forbidden zone).
   - **Serrated Flurry:** two tendril Strikes at different creatures with the item's own slashing damage-type override.
   - **Entomb:** offered only when the last action was a successful tendril Strike; the Grapple executor does the Athletics check.
   - **Briar's Hold:** a reviewed save entry with an "already carries my effect" escalation (the new part): Slowed 1 for 1 minute on a failure, Petrified for 1 minute on a failure by a creature already carrying Briar's Hold's Slowed.
   - **Reactive Strike and Shield Block:** registered through the reaction registry with the any-of requirement.
3. **Switching attunement.** Elemental Attunement is changed as a single action, or free on rolling initiative, to any of the six elements. The AI chooses with #1701's choose-one machinery, setting the font's roll option; at initiative it picks the element whose abilities have targets.
4. **Fail closed.** An entry whose gate or executor cannot run is not offered and the audit says why (**owner-review point** for the Briar's Hold escalation and the initiative switch).
5. **Left out.** Nothing is dropped by this spec beyond fail-closed entries.

## Testing

Each ability is offered only under its own attunement, and a switch to another element turns the set off and on. Tempest Charge: the fly then the Strike against an unattacked creature. Serrated Flurry: two Strikes at different creatures with the slashing override. Overflowing Tide: the eruption then the 20-foot or 10-foot push. Entomb: offered only after a successful tendril Strike. Briar's Hold: Slowed on a failure, Petrified on a repeat failure. A changed text disables its entry. The audit rows move to offered. After merge the ticket goes to `verification`: a live Totum Font switching attunements and using Tempest Charge, then Briar's Hold twice on one creature.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
