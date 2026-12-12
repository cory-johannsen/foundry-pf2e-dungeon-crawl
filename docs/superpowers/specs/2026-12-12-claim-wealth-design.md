# AI NPC abilities: Claim Wealth (#1979)

Refs #1979, stays open as the tracker. Split from #1591. Tracker: #1590.

**Builds on:** the loot-type actors that hold unattended items on a scene (corpse and loot tokens; `scripts/equipment-damage.mjs` `unattendedCandidates`), the NPC prose table and the item-flag conventions in `scripts/`. Texts are from pf2e 8.7.2.

## The ability

Claim Wealth (Nalfeshnee, 1 action): "steals all unattended items glowing with its Light of Avarice into an extradimensional space. The demon can Interact to regurgitate any number of these items into their hand or onto the ground. If the demon dies, is affected by a teleportation effect, or consumes an extradimensional space (such as a bag of holding), they vomit up all the items."

Light of Avarice (the same demon's 2-action ability, once per hour, Reflex DC 34, Will DC 29 to recover) makes four items within 60 feet glow for 1 minute and Sickens 2 and Slows 1 any non-demon holding, wearing or touching one. In this module it is a "report only" row (the GM resolves it), so no item is ever marked as glowing.

## Approaches

1. **Specify Claim Wealth now, reading the glow from an item flag a GM sets by hand until Light of Avarice's own spec sets it (chosen).**
2. Hold #1979 until Light of Avarice is specified and build both together. Rejected: it waits on a sibling that is not in #1574's list.

## Design

1. **One reviewed entry** (Nalfeshnee, pinned by `descriptionHash`): Claim Wealth, 1 action.
2. **The glow.** Claim Wealth reads a flag on the item, `lightOfAvarice: { sourceTokenId, expiresAtWorldTime }`. A GM sets it by hand today and Light of Avarice's own spec will set it later. An expired flag, or one set by a different demon, is ignored.
3. **The claim.** The action claims every flagged, unattended item within reach: items held by a loot-type actor on the scene or lying on the ground, never an item someone holds or wears. The items move into a record on the nalfeshnee (`stolenItems`: the item data and where each came from) and are removed from the loot actors. The AI offers the action only when at least one such item is in reach.
4. **Vomiting them up.** If the nalfeshnee dies or is teleported, a handler drops every stored item as a loot token on its square, restoring the item data unchanged. A teleport is detected from the module's own teleport paths (the same seam #470's `{teleport:true}` uses); an unseen teleport stays a GM note (**owner-review point**).
5. **Left out, filed by the reporter.** Light of Avarice itself (the four-item glow, the Sickened 2 and Slowed 1 on touchers, the Will recovery and the 24-hour immunity); regurgitating items by Interact into its hand or onto the ground; consuming another extradimensional space.

## Testing

The entry pins its hash and a changed text disables it. The claim takes only flagged, unattended items in reach, ignores expired or foreign flags and held or worn items, and records the data needed to restore them. A death drops every stored item as a loot token on the nalfeshnee's square and a teleport does too. Nothing is offered with no flagged item in reach. The audit row moves to offered. After merge the ticket goes to `verification`: a live Nalfeshnee claiming hand-flagged items, then dying and dropping them.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
