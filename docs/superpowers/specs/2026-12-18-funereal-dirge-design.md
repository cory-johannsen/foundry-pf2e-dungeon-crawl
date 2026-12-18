# A predicated save penalty on a degree: Funereal Dirge (#2449)

Refs #2449, #1613, stays open as the tracker. Left out of #1613 batch 1 (PR #2444; plan `docs/superpowers/plans/2026-12-12-save-remainder-batch-1.md`). Texts are from pf2e 8.7.2.

**Builds on:** #915's degree engine, the area-degree machinery (`scripts/npc-area-degree.mjs`, `scripts/npc-area-degree-execute.mjs`) and the module's effect-grant helper.

## Real text

Funereal Dirge (Cairn Wight, hash `0e271b346bdfe1`): living creatures within a 50-foot emanation make a Will DC 21 save; a critical success is unaffected, a success is Frightened 1, a failure Frightened 2, a critical failure Frightened 2 and a -2 status penalty to saving throws against drain life; recharge 1d4 rounds. The pack's `Effect: Funereal Dirge` carries one rule: a FlatModifier on `saving-throw` of -2 (status) with the predicate `item:slug:drain-life`, and an unlimited duration.

## Design

1. **The link kind.** A degree outcome in the override table can name a system effect item to grant (`effectItem`, the compendium UUID), alongside its conditions. The engine creates it on each affected creature through the effect-grant helper, so the system's own predicate does the work, with no module-side predicate language and no copy of the penalty's numbers. If the UUID does not resolve the grant is skipped with a GM note.
2. **The entry.** One reviewed entry pinned by `descriptionHash`: Will DC 21, living creatures in a 50-foot emanation; Frightened 1 on a success, Frightened 2 on a failure, Frightened 2 plus the effect item on a critical failure; the recharge handled as for other recharging abilities.
3. **Living creatures only.** The affected set excludes creatures without the living state, using the filter other "living creatures" entries use.
4. **Duration.** The effect item is unlimited as in the pack; the text gives no duration. It is removed when the Frightened it came with is removed, and at the end of combat by the existing cleanup of agent-tagged effects.
5. **Other users.** Any reviewed text with a pack effect item of this form can use the same field; the plan lists those already deferred for this reason and adds none unprompted.
6. **Display.** The card names the save, the Frightened value and the drain-life penalty.
7. **Left out.** A module-side predicate language, and the drain-life abilities themselves.

## Dependencies

#915, the area-degree machinery and the effect-grant helper (merged).

## Owner-review points

Ending the unlimited effect when Frightened ends (or at combat end) is this spec's call, because the text says nothing.

## Testing

Each degree gives the right Frightened value and only the critical failure grants the effect item; the penalty reaches a creature rolling a drain-life save (the live rule predicate matches a save whose origin item's slug is `drain-life`); an unresolved UUID adds a GM note and no error; the living filter; cleanup at combat end. Fixtures carry the live shape of the effect item (rules array, `duration.unit: "unlimited"`) as well as the compendium shape.

## Architecture impact

None.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
