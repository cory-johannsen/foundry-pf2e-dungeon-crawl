# Go Dark Reveal to Hidden (#1394)

**Issue:** #1394 — when a wisp Strikes with its revealing attack while Invisible, mark it Hidden to observers until it moves. Deferred from #984.

**Builds on:** #984's Go Dark toggle (`data/npc-prose-abilities.json`, `scripts/npc-prose-toggle.mjs`; the `go-dark` roll option grants the native Invisible condition), the module Strike-resolution path and manual attack-roll chat handler, and the reviewed text-pinned table pattern.

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: the native Hidden condition.

## Summary

Go Dark makes a wisp Invisible. The compendium text adds: "If it uses its shock attack while invisible, the arc of electricity lets any observer determine its location, making it Hidden to all observers until it moves." The dread wisp's version uses its draining touch Strike. Nothing models the reveal today.

## Intent and why

An invisible wisp that attacks should give away its position, as the rule says; otherwise the toggle is stronger than printed.

## Goals, non-goals, anti-goals

- **Goals:** Hidden applied when the named attack is used while Invisible; removed when the creature moves; only what the module added is removed.
- **Non-goals:** per-observer hiding through #1424's visibility model, other creatures' reveal rules, changing how Go Dark toggles.
- **Anti-goals:** removing a Hidden condition the module did not add; revealing a creature that is not Invisible.

## Findings

Five compendium entries carry the clause: will-o'-wisp, Urkhas, gloaming will-o'-wisp and Sacuishu (the shock attack), and the dread wisp (the draining touch Strike). Go Dark is a native toggleable `RollOption` (`go-dark`) that grants the Invisible condition. The text says "all observers", which matches the system's own Hidden condition.

## Approaches

1. **Native Hidden condition (chosen).** Every system and module rule that reads Hidden behaves correctly.
2. Per-observer module state through #1424. More precise but the text says all observers, and it bypasses every rule that reads the condition. Rejected.

## Design

1. **Reviewed table.** A data table keyed by creature, each entry pinned to the compendium text of its Go Dark (a changed text disables the entry) and naming the revealing attack.
2. **Trigger.** A Strike with that attack while the creature is Invisible (the `go-dark` roll option on and the Invisible condition present). It fires on any use, hit or miss, because the text says "if it uses". One idempotent helper is called from the Strike-resolution path and the manual attack-roll chat handler, so a roll seen by both reveals once.
3. **Effect.** Add the native Hidden condition and set a `goDarkReveal` flag recording that the module added it. If the creature already had Hidden from another source, add nothing and set no flag. A chat line: "X's electricity gives away its position".
4. **End.** Remove the condition and flag when the token's position or elevation changes, including forced movement (the specifier's call, since the text only says "until it moves"); also when Go Dark is turned off first, and at combat end.
5. **Invisible stays.** The roll option and condition are untouched, so after the creature moves it is unseen again.

## Error handling and edge cases

- A failed condition write is logged and nothing is flagged.
- A drifted entry text disables the reveal for that creature.
- A creature with the Hidden condition from elsewhere is left alone, and nothing is removed later.

## Testing

Entries against the fixture text, including a drifted-text rejection; hit and miss both reveal; no reveal when not Invisible or with a different Strike; an existing Hidden is left alone with no flag; a move, forced movement and turning Go Dark off each clear it, removing only what the module added; a roll seen by both handlers reveals once.

## Architecture impact

None, or a refresh if the plan adds a new `scripts/` file.

## Deployment impact

None.

## Left to the builder

The Strike-resolution seam, the move-detection hook, and the chat wording.
