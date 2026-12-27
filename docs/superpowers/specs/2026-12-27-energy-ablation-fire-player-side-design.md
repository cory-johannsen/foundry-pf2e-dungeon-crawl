# Energy Ablation and fire on the player side (#4095)

Refs #4095, #4038. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-27-energy-ablation-spellshape-design.md`, which first recorded the gap.

## Verified (pf2e 8.7.2, the pack and the installed system)

- The text lists fire: "a spell that deals at least one type of energy damage (acid, cold, electricity, fire, force, sonic, vitality, or void)".
- The effect itself handles fire: the system's `energyDamageTypes` config has exactly those eight, fire included, and the effect's own rules carry no predicate that excludes fire, so a player can pick fire for the resistance.
- Only the convenience link is missing: the feat's `ItemAlteration` adds the "Effect: Energy Ablation" link to a cast spell's card, predicated on `item:trait:` for acid, cold, electricity, force, sonic, vitality and void. There is no `fire`, so a fire spell cast with the spellshape on gets no link on its card; a player can still drag the effect from the compendium.
- It reads as an upstream data gap: the predicate is the text's list minus fire. No live cast was run.

## Decision (owner approved 2026-12-27)

A documented named limit with a tripwire, not a module-side fix.

1. No module patch: fixing it in the module means rewriting the system's feat rules at load, or building a new chat-card feature to inject a link. Both are fragile against a pf2e update, and the project prefers the system's own implementation. The fix belongs upstream, and the cost of the gap is one drag from the compendium.
2. The named limit is written in the #4038 spec ("A player casting a fire spell gets no card link from the system") and gets a code comment at the AI path in the plan: the AI follows the text, the player card follows the pack.
3. A tripwire test reads the pinned pack feat (tag `pf2e-8.7.2`) and asserts its predicate still lacks `item:trait:fire`, with the message "pf2e fixed it: remove the named limit in #4095". When the pack moves to a version that adds fire, the test fails and the limit is removed.
4. An upstream report to the pf2e project is outward-facing and is the owner's call; none is sent.

My call, flagged for the owner: "player side" is read as only the card link; the effect and the AI path are unaffected.

## Left out

Any module patch of the system's feat rules; a chat-card injection.

## Plan Task 1 (live, read-only)

Cast a fire spell with the spellshape on and confirm its card has no link, which closes the item the ticket lists as unverified.

## Tests

The tripwire above.

## Architecture impact

None.

## Deployment impact

None beyond a test and a comment (no restart).
