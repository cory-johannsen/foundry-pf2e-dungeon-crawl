# Clear as Air (#2167)

Refs #2167, stays open as the tracker. Left out of #1857 (`docs/superpowers/specs/2026-12-11-kineticist-impulse-state-audit-design.md`).

**Builds on:** the kinetic state (`scripts/kinetic-state.mjs`: `kineticState`, `impulseStateReason`), the existing Sustain candidate, the hostile-action definition in `scripts/antagonize.mjs` (`isHostileCheckContext`, the hostile candidate types) and world-time flags as in #1817.

## Problem

Clear as Air (kineticist level 6 impulse, 1 action): you become Invisible until the end of your next turn; you can Sustain it; if you use a hostile action the impulse ends after that action; using it again within 10 minutes makes you Concealed instead. Heightened (10th): a hostile action doesn't end it, but an Invisible kineticist becomes Concealed until the start of their next turn. Heightened (16th): a hostile action has no effect. If you activate your kinetic aura the impulse conceals its elements. Nothing of this is modelled.

## Approaches

1. **The module owns the whole lifecycle, applying the system's Invisible or Concealed condition, at all three level tiers (chosen).**
2. Base level only. Ignores the real 10th and 16th level text. Rejected.
3. Never ending on a hostile action. Breaks the impulse's own rule. Rejected.

## Design

1. **Who and when.** Kineticist NPCs with the Clear as Air impulse, offered as a normal 1-action impulse. A reviewed table entry pinned by name and description hash, so a changed text disables it.
2. **The effect.** One effect item carrying the system's Invisible condition until the end of the kineticist's next turn. The existing Sustain candidate extends it by another turn.
3. **Reuse penalty.** A flag records the world time of the last use. Using it again within 10 minutes of world time applies Concealed instead of Invisible.
4. **Hostile actions by level tier.** The kineticist's level picks the tier. Below 10: the first hostile action ends the effect after that action completes. 10th to 15th: a hostile action does not end it, but an Invisible kineticist becomes Concealed until the start of their next turn. 16th and above: a hostile action has no effect.
5. **What counts as hostile.** The existing definition in `scripts/antagonize.mjs`: attack, spell attack and damage rolls, Demoralize, Feint, and the hostile candidate types. Healing, buffing and movement are not hostile.
6. **Kinetic aura.** "The impulse conceals its elements" is a note on the action card only; the aura's visuals and effects are not changed.
7. **Audit fixture.** The `impulse-state` reason for `clear-as-air` in the kinetic audit is replaced by the real entry.
8. **Left out.** Visual effects for the invisibility, the player-character version, and the other kineticist impulses (#2168, #2169, #2170); filed by the reporter if the owner wants them.

## Owner-review points

The 10-minute window counts world time, so out-of-combat time passing resets it. The module owns the lifecycle rather than the system's duration, so a GM editing the effect by hand can override it.

## Testing

First use applies Invisible until the end of the next turn; Sustain extends it; a second use inside 10 minutes of world time applies Concealed; after 10 minutes it is Invisible again. Tier below 10: a hostile action ends it after the action; 10 to 15: Invisible becomes Concealed until the next turn start, and a Concealed kineticist stays Concealed; 16 and above: no change. Healing and movement are not hostile. A changed text disables the entry. Fixtures carry the live shape of effect items, flags and conditions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and one table entry.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
