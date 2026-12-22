# Admit Dueling Parry to the feat-effect allow-list (#3331)

Refs #3331, #3211, #3213. Date 2026-12-21.

## Problem

#3330 recorded Dueling Parry as `off` in `tests/fixtures/stance-choice-review.json` (12 off feats rather than 11): its `selfEffect` is the shared `Effect: Parry`, which grants +1, and the feat text says +2.

## Real texts

- **Dueling Parry** (`feats/class/fighter/level-2/dueling-parry.json`, pf2e 8.7.2): "You gain a +2 circumstance bonus to AC until the start of your next turn as long as you continue to meet the requirements." Requirements: a single one-handed melee weapon and nothing else in the hands. Its rules are two `AdjustModifier`s on selector `ac`, slug `parry-bonus`: upgrade to 2 when `hands-free` is at least 1, override to 0 when `hands-free:0`. pf2e emits `hands-free:N` itself (`pf2e.mjs:36937`).
- **Effect: Parry** (`equipment-effects/effect-parry.json`): a +1 circumstance bonus to AC with the slug `parry-bonus`, 1 round, expiring at turn start, behind a `weapon-parry` yes/no ChoiceSet.
- **`feat-effects/effect-dueling-parry.json`** is a fixed +2 with no slug, so it would lose the hands-free end; it is not used.

An actor holding the feat with the shared effect on the "no" choice gets +2 with a hand free and 0 otherwise, which is the text. Twin Parry works the same way and is admitted with `allowedChoices: ["no"]`.

## Design (owner approved 2026-12-21)

1. **Admit `dueling-parry`** in `scripts/feat-effect-choices.mjs` with `allowedChoices: ["no"]` and a note citing the text, the other flags as for `twin-parry`. Its row in `tests/fixtures/stance-choice-review.json` changes from `off` to the "no" route (12 off feats become 11); the ratchet test keeps the two in step.
2. **The plan's first task is a read-only live check:** a fighter with the feat and the effect shows `parry-bonus` at 2 on AC with a hand free and 0 with none.
3. **Fallback if the live check shows +1:** link a module-owned copy of `effect-dueling-parry` with the slug `parry-bonus` and a base of 2 in the same entry. A +1 under-grant is never shipped.
4. **Left out.** The NPC versions (Dueling Dance, Aldori Parry) are reviewed own-state rows (#1686) and are unchanged.

## Tests (live-shaped)

The allow-list entry and the review row stay in step; `allowedChoices` is `["no"]`; a live read of the feat's two `AdjustModifier` rules (rule array, slug) is used; the AC modifier is checked with one hand free and with none.

## Architecture impact

None.

## Deployment impact

World reload.
