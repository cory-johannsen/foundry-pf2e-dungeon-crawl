# AI NPC guardians: the bond lifecycle (#2011)

Refs #2011, stays open as the tracker. Split from #1673 (which builds Interpose on a GM-settable bond record). Tracker: #1590.

**Builds on:** #1673's bond record (`scripts/bond.mjs`, `docs/superpowers/specs/2026-12-10-interpose-bond-design.md`: a flag on the guardian with state `bonded` or `free`, which Interpose already reads), the reaction registry, and the module's free-square placement helpers. Texts are from pf2e 8.7.2.

## The abilities

- **Bond with Host** (Chakanaj) and **Bond with Ward** (Tattoo Guardian, Thorn Guardian), 1 action, requiring an adjacent willing creature: the guardian enters its space, occupies the same space and moves with it. Attacks that target the guardian target the host or ward instead, using the higher AC or save of the two; area effects apply to both; a constant Share Life effect is established while worn.
- **Peel Away** (Chakanaj) and **Fly Free** (Tattoo and Thorn Guardian), 1 action, requiring a bond: the guardian removes itself and enters an adjacent space.
- **Retaliate** (all three, a reaction): a creature within the guardian's reach attacks its host or ward; the guardian makes a leg (Chakanaj), ink blade (Tattoo Guardian) or briar (Thorn Guardian, plus 2d6 bleed on a hit) Strike against it. The Chakanaj's ends its Impersonating when it makes the Strike.

## Approaches

1. **The guardian keeps its token, hidden while bonded, and its position follows the host (chosen).** Hiding is the module's model of occupying the same space: the guardian is never separately targetable, so attacks on it land on the host.
2. A visible second token that follows the host. Rejected: both tokens stay targetable and the attack redirect would have to be built.

## Design

1. **Entries**, each pinned by `descriptionHash`, one per distinct text. Bond with Host or Ward is offered only when the guardian is adjacent to a willing creature and has no bond. Willing means an ally; a player character is offered only if the GM has marked it as the guardian's ward (**owner-review point**). Peel Away and Fly Free are offered only while `bonded`. Retaliate is offered while bonded, or free and bonded to a ward.
2. **Bond.** The action sets the bond record to `bonded` with the host's token id, hides the guardian's token (the token document's hidden flag) and moves it onto the host's square.
3. **Moving with the host.** An `updateToken` hook, handled on the active GM client, moves the hidden guardian token to the host's new position whenever the host moves, including forced movement and teleports. The guardian takes no movement of its own while bonded. If the host's token is deleted or defeated, the record clears and the guardian is unhidden on the host's square (the existing read of a gone host as "no bond").
4. **Peel Away and Fly Free.** The action sets the record to `free`, places the guardian on an adjacent free square using the module's free-square search, and unhides it.
5. **Retaliate.** The registry trigger is a creature within the guardian's reach attacking the host or ward, with the guardian's distance read from the host's square. The Chakanaj's version ends its Impersonating condition if it has one. The Strike uses the guardian's own item.
6. **Left out, filed by the reporter.** The higher AC or save of the guardian and its host (a recomputed flat modifier would drift as either changes); the constant Share Life effect; area effects applying to both (the hidden guardian takes no separate hit).

## Testing

Bond needs an adjacent willing ally and no existing bond, then hides and co-locates the guardian. The hidden guardian follows the host through a move, a push and a teleport, and unhides on a defeated or deleted host. Peel Away and Fly Free are offered only while bonded, place the guardian adjacent and clear the bond. Retaliate triggers on an attack on the host or ward within reach and not on an attack on someone else. A changed text disables its entry. The audit rows move to offered. After merge the ticket goes to `verification`: a live Chakanaj bonding to a host, moving with it, retaliating against an attacker, then peeling away.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
