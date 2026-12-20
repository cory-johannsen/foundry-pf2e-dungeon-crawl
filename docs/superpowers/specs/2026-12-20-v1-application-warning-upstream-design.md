# The V1 Application deprecation warning in the console (#2350)

Refs #2350, #1034. Builds on `scripts/check-roll-intercept.mjs` (the #1034 `Check.roll` wrapper).

## Problem

The browser console logs "The V1 Application framework is deprecated" when a check dialog opens, with a stack passing through `check-roll-intercept.mjs:198`. Is the module creating a V1 dialog?

## Finding

A grep of all of `scripts/` for V1 classes (`extends Application`, `FormApplication`, `new Application(`, `foundry.appv1`, `new Dialog(`) has no hits; the module's own dialogs use `DialogV2` (`agent-seat.mjs`, `combat-leaves.mjs`). The installed pf2e 8.7.2 defines `CheckModifiersDialog` as `class extends foundry.appv1.api.Application` and opens it from `Check.roll`. Our frame, `check-roll-intercept.mjs:198`, is the pass-through `original.call(...)` of the #1034 wrapper: the module is on the stack but creates nothing V1. The warning is an upstream pf2e deprecation (V1 support goes in Foundry 16). We are Foundry 14 only, and it appears only when a human roll opens that dialog.

## Decision

No suppression. The dialog is the PF2e modifiers dialog a player chose to see (Shift skips it); hiding it would change play for a notice two major versions out.

## Design

1. A guard test: no file in `scripts/` uses a V1 Application class, `FormApplication`, `foundry.appv1` or `new Dialog(`. A V1 class added later fails with a pointer to this spec. It passes today.
2. A note in `docs/architecture.md` (or the README's known-limits section, whichever the plan finds), recording that the console warning is pf2e's own, with the installed version and the Foundry 16 removal.
3. A read-only audit in the plan: every module-initiated pf2e check roll (an AI or agent roll) that does not pass `skipDialog: true`, since a roll opening the dialog on an NPC turn would be a real bug. Findings go to the reporter, one ticket each. Eight scripts already pass it (`flurry-of-blows`, `combat-primitives`, `dungeon-scene`, `vicious-swing`, `defensive-advance`, `triangle-shot`, `dungeon-combat`, `combat-leaves-4`).
4. The plan's final step comments the finding on #2350; the ticket closes when the guard test and note merge.

## Left out

Patching pf2e's dialog; migrating anything (nothing is V1).

## Owner-review points

None that change the build.

## Testing

The guard test fails on a planted V1 class and passes on the repo.

## Architecture impact

A documentation line only.

## Deployment impact

None (a test and docs).
