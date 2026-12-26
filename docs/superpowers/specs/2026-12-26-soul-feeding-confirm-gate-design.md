# Soul Feeding goes through the #1188 soul-confirm gate (#2144)

Refs #2144, #1188, #1064, #1685. Date 2026-12-26.

## Decision

The owner decided (relayed 2026-12-11) that Soul Feeding goes behind the #1188 GM confirm card like Drain Soul and Trap Soul. The code still exempts it, so this is a mechanical spec.

## What the gate does today

`soulPolicyFor` (`scripts/combat-leaves-3.mjs`) returns `offer`, `confirm` or `hide` from the world setting `soulAbilitiesOnPcs` (`automatic`, `confirm`, `never`). It matters only for a dying player-character target; `automatic` always returns `offer` and a non-PC target is always `offer`. Soul Feeding (`dyingFeed`, `scripts/npc-dying-abilities.mjs`) is exempt in `dyingEntries` and absent from the confirm path, so with the setting on `confirm` it still runs unasked on a dying PC.

## Change points (read in the code)

1. `scripts/combat-leaves-4.mjs:854` (`dyingEntries`): drop the `dyingFeed ? "offer"` exemption. Soul Feeding then gets the same policy: `hide` drops it, `confirm` marks the entry `needsConfirm`.
2. `scripts/dungeon-combat.mjs:4729` (`requestSoulConfirm`): the family check `dyingDrain && dyingTrap` also accepts `dyingFeed`; without it a `confirm` Soul Feeding is excluded as a malformed pair.
3. `scripts/dungeon-combat.mjs:16782`: the executor's "held for a GM card" gate lists `dyingDrain` and `dyingTrap`; `dyingFeed` joins it so the ability is not applied before the confirmation.
4. `scripts/soul-confirm.mjs` (`buildSoulStakesText`): a stakes text for Soul Feeding built deterministically from the descriptor: "raises <name>'s dying by 1 on a failed Will DC <dc> save (currently dying <n>) and heals <formula>; a dying value of 4 means death".
5. The family list lives in one place: a small exported `SOUL_CONFIRM_FAMILIES` in `soul-confirm.mjs` (a leaf), read by the three call sites. `dungeon-combat.mjs` is frozen (#2388): its edits are one-line call-throughs.

## A risk found while reading

`scripts/combat-leaves-3.mjs:999`, the resume path after a confirmation, builds a stub candidate with the family hardcoded to `dyingDrain`. For a confirmed Soul Feeding it would run the wrong executor. Plan Task 1 reads that path and takes the family from the pending record.

## Not changed

The setting, the card's three buttons, the timeout, and "allow for the rest of this combat" (keyed by ability slug, so it works for Soul Feeding as is).

## Left out

Other soul-consuming abilities: each adopts the gate by being added to `SOUL_CONFIRM_FAMILIES`.

## Tests (live-shaped)

An unlinked Shroudwing with its real Soul Feeding item:

- with `automatic` it is offered and runs, unchanged;
- with `confirm` and a dying PC it is offered with `needsConfirm`, a card is posted and nothing is rolled until Allow;
- Decline and timeout apply nothing;
- "Allow for the rest of this combat" stops repeat prompts;
- with `never` it is dropped for a PC;
- a dying NPC target is never gated;
- the confirmed run uses the Soul Feeding executor, not Drain Soul's.

## Architecture impact

None beyond the new export in `soul-confirm.mjs`.

## Deployment impact

World reload (module code under `scripts/`).
