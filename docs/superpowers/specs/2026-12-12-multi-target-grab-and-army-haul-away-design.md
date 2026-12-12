# A grab store with several targets per grabber, and the army's Haul Away (#1865)

Refs #1865, stays open as the tracker. Deferred from #1385 (carry mechanism): the giant ant army's Haul Away has a different footprint and multi-creature grab model than #1385's single carried creature.

**Builds on:** #1385's carry (`scripts/npc-carry.mjs`, `data/npc-carry-abilities.json`, `storeGrab`, `readGrabs`, `clearGrab` and `settleCarry` in `scripts/dungeon-strike-riders.mjs`).

## The ability (pf2e 8.7.2, Giant Ant Army, a Gargantuan troop)

"Requirements The giant ant army has at least one creature Restrained. Effect The army Strides up to its Speed, carrying any restrained creatures with it. If the creature is Gargantuan, the giant ant army is Encumbered." #1385 modelled the other three Haul Away texts and left this one out: the army restrains several creatures at once (Grasping Mandibles grabs up to a number of creatures; Overwhelm restrains Large and larger ones).

## Finding

`storeGrab` keeps one record per grabber, keyed by the grabber's id, holding one `targetId`. Grabbing a second creature replaces the first record after settling its carry block. The module cannot represent an army holding several creatures, and #1862's "every grabbed or restrained creature" has the same limit.

## Approaches

1. **Change the store to a list of targets per grabber, with old records read as a list of one (chosen).**
2. Model only the single-creature case and ticket multi-grab. Smaller, but the army's Haul Away would carry one creature and #1862's multi-grab check stays open. Rejected.

## Design

1. **The store.** A grabber's record becomes `{ targets: [{ targetId, targetActorUuid, limb, round, escapeDc, expiresOnGrabberTurn, carry }] }`.
   - **Old records** in the single-target shape are read as a list of one, so a live combat keeps working and no migration step is needed; the first write converts.
   - **Replace rule:** grabbing a creature already in the list refreshes its entry and keeps its carry block (today's re-grab rule). Grabbing a different creature adds an entry instead of replacing the record, except for abilities that hold only one creature, which keep today's behaviour through a `single: true` option on the store call, so every existing single-grab ability is unchanged.
   - **Readers:** every function that reads grab records (`readGrabs` and its callers) is inventoried at plan time and moved to the list form, with a test for each.
2. **Carry.** The carry block lives on each list entry. When the carrier moves, `carryDestination` runs once per carried creature, in list order, so each lands in a different open square adjacent to the carrier. A creature with no free square stays where it is and is released, with a GM note.
3. **Encumbered.** Applied to the carrier if any carried creature is Gargantuan, using the existing module-applied marker, and removed when the last such creature is released.
4. **Escape and clear.** `clearGrab` removes one entry; `clearGrabsInvolving` removes the carrier's whole list when the carrier is defeated and an entry when its target is defeated; `settleCarry` restores elevation per entry.
5. **The army's row.** One reviewed entry pinned by `descriptionHash`: mode `stride`, full Speed, condition `restrained`, requirement "has at least one creature Restrained", and an `encumberedAtSize: "gargantuan"` field. It leaves the carry fixture's excluded list.
6. **Consequence for #1862.** Rough Rampage's "every grabbed or restrained creature" works on the same list. Nothing in the #1862 spec changes; its plan reads the list form instead of the single-grab check.
7. **Left out.** The army's other abilities (Grasping Mandibles' multi-creature Grapple, Overwhelm and the troop segments) are checked against the open AI NPC tickets at plan time and ticketed if unowned.

## Testing

An old single-target record reads as a list of one and converts on the first write; a second grab adds an entry and a `single: true` grab replaces as before; each existing single-grab ability behaves as today; the army carries two restrained creatures into two different adjacent squares; a creature with no free square is released with a note; Encumbered is applied for a Gargantuan creature and removed when it is released; Escape removes one entry; the carrier's defeat clears the list; every reader of the grab records has a list-form test. After merge the ticket goes to `verification`: a live Giant Ant Army with two restrained PCs and one Haul Away.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
