# Go Dark prose entries for four more wisps (#1890)

Refs #1890, stays open as the tracker. Deferred from #1394 (planner finding). Parent: #984.

**Builds on:** `data/npc-prose-abilities.json`, which has one Go Dark entry (`go-dark|will-o-wisp`) pinned to the will-o'-wisp text, and #1394's reveal table (`data/npc-go-dark-reveal.json`, `scripts/go-dark-reveal.mjs`), which already covers all six wisp texts (the five here plus the Sicklight Wisp). Texts are from pf2e 8.7.2.

## Finding

For Urkhas (3-4 and 5-6), the gloaming will-o'-wisp, Sacuishu and the dread wisp, the reveal fires only when a GM toggles the `go-dark` roll option by hand: nothing makes the AI use Go Dark for them.

## Approaches

One sensible way: add text-pinned prose entries on the same roll-option toggle. The alternative of a new toggle mechanism would duplicate #1394 and is not needed.

## Design

1. **Four new prose entries**, each pinned by `descriptionHash`, same shape as the will-o'-wisp entry and the same `toggleVia` roll option: Urkhas (two stat blocks, identical text), Gloaming Will-o'-Wisp ("hypnotic glow"), Sacuishu, and Dread Wisp ("Dread Flickering", draining touch Strike). Each has cost 1, requires not already Invisible, and carries a text-pinned summary and off-summary. The `fixture` hash is computed from each creature's real item text.
2. **Shared limitation.** The entries keep the note that the revealing Strike's Hidden is applied by #1394's reveal, not by the toggle. The reveal table already names each creature's Strike (shock, or draining touch for the dread wisp).
3. **Fail closed.** A text that no longer matches its hash disables its entry. The plan confirms each entry's reveal row and prose row carry the same hash.
4. **Left out.** The Sicklight Wisp has a different Go Dark text ("deactivates their Sicklight Glow", radioactive touch). It is in the reveal table but not in this ticket. The plan checks whether it has a prose entry (the shipped table has none) and tells the specifier if it doesn't, so the reporter can file a ticket.

## Testing

The AI is offered Go Dark for each of the four creatures and not while already Invisible. The toggle sets the `go-dark` roll option and the Invisible condition. The existing reveal still makes the wisp Hidden after the named Strike. A changed text disables its entry. The prose-table count rises by four. After merge the ticket goes to `verification`: a live dread wisp goes dark, then attacks and is Hidden.

## Architecture impact

None.

## Deployment impact

`data/` only, so a world reload after the update; no restart.
