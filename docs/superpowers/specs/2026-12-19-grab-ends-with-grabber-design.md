# Releasing a grab when the grabber can no longer hold (#2805)

Refs #2805, #2371, #1917, #933, #1574. Builds on #1917's release helper (`docs/superpowers/specs/2026-12-19-grab-second-creature-design.md`), `clearGrabsInvolving` and the grab store (`scripts/dungeon-strike-riders.mjs`) and #933's `whileCondition`.

## Problem

Texts (pf2e 8.7.2): **Grabbed** "You're held in place by another creature, giving you the Off-Guard and Immobilized conditions." **Restrained** "a creature has you pinned"; it overrides Grabbed. Neither says what ends them. **Grapple**: success means "your target is grabbed until the end of your next turn unless you move or your target Escapes"; **Escape** removes "the grabbed, immobilized, and restrained conditions imposed by your chosen target", so a condition is tied to the creature imposing it. **Unconscious**: "When you gain this condition, you fall Prone and drop items you're holding"; **Paralyzed** says only "you're frozen in place". Nothing states that a hold ends when the grabber dies or is incapacitated.

`clearGrabsInvolving` forgets the grab record when the grabber is defeated or leaves the combat (called from the defeat path in `scripts/dungeon-combat.mjs`) but leaves Grabbed or Restrained on the victim, so any effect that lasts "as long as the grabber has the creature grabbed or restrained" (Smothering Grasp's Blinded and Remaining Air, #2371) waits until the condition goes.

## Owner ruling (2026-12-19)

A hold ends when the grabber is defeated, leaves the combat, or gains Unconscious. The texts are silent on all three; Unconscious's "drop items you're holding" is the nearest written anchor, and Paralyzed releases nothing. The spec records this as the module's rule.

## Design

1. **The trigger.** #1917's release helper runs for every captive of a grabber when the grabber is defeated or leaves the combat (through `clearGrabsInvolving`) and when the grabber gains the Unconscious condition (through the module's existing condition-added hook, the seam `scripts/combat-leaves-2.mjs` already uses for Invisible). Paralyzed and every other condition do not trigger it.
2. **The helper.** As #1917 specified: it removes the entry, settles the carry block, and removes the condition the grab applied (Grabbed or Restrained) from the captive only if no other grabber still holds it. A Restrained from ropes, a spell or another source is never removed, because the helper removes only what the entry says the grab applied; Off-Guard and Immobilized go with the native condition. An old record with no recorded condition is treated as Grabbed.
3. **Dependent effects.** Effects that last as long as the hold end through #933's `whileCondition`, because the Grabbed or Restrained condition they depend on is gone; no per-effect code.
4. **A defeated captive.** `clearGrabsInvolving` for a defeated target still removes only that entry.
5. **No re-grab on waking.** A grabber that regains consciousness does not get its hold back.
6. **Display.** One chat line per release: "<victim> is released: <grabber> can no longer hold it."
7. **Affected tests.** The plan updates and lists them by grepping `clearGrabsInvolving`, `clearGrab`, `recordGrab` and `storeGrab` (35 test files today, including `tests/dungeon-strike-riders-grab-list.test.mjs`, `tests/dungeon-combat-grab-state.test.mjs`, `tests/dungeon-combat-liberating-step.test.mjs`, `tests/smothering-grasp-wiring.test.mjs`, `tests/npc-punishing-momentum-gate.test.mjs`, `tests/dungeon-combat-swallow-whole.test.mjs`); each that asserts the old "condition stays" behaviour changes, the rest are unaffected.
8. **Left out.** Swallowed creatures (a separate record) and effects with their own held-by logic.

## Owner-review points

The ruling itself, recorded as the module's rule because the texts are silent. It changes every grab, so the plan runs the whole grab test group before the PR.

## Testing

A defeated grabber and one that leaves the combat each release every captive and remove the condition; a captive also held by another grabber keeps its condition. A grabber gaining Unconscious releases; gaining Paralyzed does not. A Restrained from another source stays; an old record with no condition removes Grabbed. Smothering Grasp's Blinded and Remaining Air end with the hold. A defeated captive removes only its own entry. Fixtures carry the live shape of the grab record (the `targets` list, `limb`, `condition`) and the actor's conditions as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update.
