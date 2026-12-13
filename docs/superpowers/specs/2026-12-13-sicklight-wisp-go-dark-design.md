# Go Dark for the Sicklight Wisp (#2310)

Refs #2310, stays open as the tracker. Left out of #1890 (`docs/superpowers/specs/2026-12-12-go-dark-wisps-design.md`). Text is from pf2e 8.7.2 (Sicklight Wisp, Vaultlines bestiary, adventure-toolbox).

**Builds on:** `data/npc-prose-abilities.json` (the shipped Go Dark entries on the `go-dark` roll-option toggle) and #1394's reveal table (`data/npc-go-dark-reveal.json`, `scripts/go-dark-reveal.mjs`), which already has the Sicklight Wisp row (`goDarkHash` `0a4ccdeaa5cc16`, Strike `touch`).

## Problem

Sicklight Wisp Go Dark (1 action, concentrate): "The sicklight wisp deactivates their Sicklight Glow, becoming Invisible. They can end this effect with another use of this action. If the wisp makes a radioactive touch Strike while invisible, the tracing of green energy left behind lets any observer determine the wisp's location, making them only Hidden to all observers until the wisp moves." Sicklight Glow (aura, light, radiation, 50 feet): "A sicklight wisp, though naturally Invisible, glows with a greenish illumination, casting dim light in the aura and making them visible. A creature that ends its turn within the aura is subjected to the wisp's sickening touch." The shipped prose table has no entry for it, so nothing makes the AI use Go Dark for this creature.

## Approaches

One sensible way: a text-pinned prose entry on the same roll-option toggle. A new toggle mechanism would duplicate #1394 and is not needed.

## Design

1. **The entry.** One new entry, `go-dark|sicklight-wisp`, on the same `toggleVia` roll option (`go-dark`, domain `all`), pinned by `descriptionHash` over the text above, cost 1 action read from `system.actions.value`, with a reviewer note and a fixture like the existing rows.
2. **The toggle.** Use sets the `go-dark` roll option and grants Invisible; a second use revokes both, as for the will-o'-wisp. The summaries read "extinguish its glow and become Invisible" and "relight its glow, ending Invisible".
3. **The reveal.** The existing reveal row makes the wisp Hidden after its touch Strike with no new code. A test pins that the prose entry and the reveal row carry the same hash.
4. **The glow.** Deactivating Sicklight Glow also stops the 50-foot dim light and its sickening touch aura. The module has no per-aura toggle; the plan checks whether the wisp's light can be switched off with the toggle (as #2271 does for Blindheim through the light adapter). If it cannot, the light stays and a card note says so.
5. **Fail closed.** A text that no longer matches its hash disables the entry.
6. **Left out.** Switching the aura's sickening touch off if the plan finds no supported way; the reporter files it then.

## Owner-review points

The glow and aura handling in point 4 depends on what the light adapter allows.

## Testing

The AI is offered Go Dark for the Sicklight Wisp and not while already Invisible. The toggle sets the `go-dark` roll option and the Invisible condition and the second use revokes both. The existing reveal makes the wisp Hidden after its touch Strike. The prose and reveal rows share a hash. A changed text disables the entry. The prose-table count rises by one.

## Architecture impact

None.

## Deployment impact

`data/` only, so a world reload after the update; no restart.
