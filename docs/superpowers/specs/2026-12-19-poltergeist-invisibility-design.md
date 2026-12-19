# Poltergeist Natural Invisibility and Frighten's visibility toggle (#2874)

Refs #2874, #2390, #1394, #1613, #1574. Builds on #2390's four reviewed Frighten rows (`docs/superpowers/specs/2026-12-14-coupled-conditions-design.md`, #915's engine), the native-condition precedent of #1394 (`docs/superpowers/specs/2026-12-09-go-dark-reveal-design.md`) and the `hasCondition` Requirements case.

## Problem

Texts (pf2e 8.7.2):

- **Natural Invisibility** (passive, `rules: []` on every poltergeist): "A poltergeist is naturally Invisible. It becomes visible only when it uses Frighten."
- **Frighten** (1 action, four texts): "Requirements: the poltergeist must be Invisible. The poltergeist becomes visible, appearing as a skeletal, ghostlike humanoid. Each creature within 30 feet must attempt a Will save (DC 21 for Poltergeist and Holy Hand; DC 33 for Saggorak and Watchtower), becoming Frightened 2 on a failure. On a critical failure, it's also Fleeing for as long as it's frightened. On a success, the creature is temporarily immune for 1 minute. At the start of its next turn, the poltergeist becomes invisible again."

The save, conditions and immunity are already in #2390's rows. Nothing makes a poltergeist Invisible, so the requirement can never hold, and Go Dark's `go-dark` roll option does not fit (it is a rule-element toggle and the passive has no rules).

## Design

1. **Natural Invisibility entry.** A reviewed table row pinned by `descriptionHash` (the Poltergeist, Holy Hand, Watchtower and Saggorak texts are identical) naming the creatures. For a matching creature the module adds the native Invisible condition when it enters combat and records a `naturalInvisibility` flag; nothing is added, and no flag set, if the creature is already Invisible from another source.
2. **Native condition.** Every system rule and module check that reads Invisible then behaves as printed (the #1394 precedent).
3. **Frighten requirement.** The gate is "the actor has the Invisible condition" through the existing `hasCondition` case, so a visible poltergeist does not offer Frighten.
4. **Frighten use.** The use removes the module's Invisible condition and sets a `frightenRevealed` flag (combatant, round). #2390's row then runs unchanged. At the start of the poltergeist's next turn the module re-adds Invisible and clears the flag; it also restores at combat end, adds nothing for a defeated or removed combatant, and adds nothing if the creature was visible from another source. If something else removes the module's condition first, the restore re-adds it only while the flag is set. A condition from another source is never removed.
5. **The AI.** Frighten is offered when the poltergeist is Invisible and at least one non-immune enemy is within 30 feet. Once visible, the AI treats it as an ordinary creature that turn.
6. **Display.** The card says "the poltergeist appears" on use and "the poltergeist fades from sight" at the start of its next turn.
7. **Left out.** Other naturally Invisible creatures (a data row each, through the same table; the reporter can file them).

## Owner-review points

The poltergeist is Invisible from the start of combat, as the passive says; outside combat it keeps whatever the GM set. Per-observer visibility remains a separate topic (#1424).

## Testing

Spawn gives Invisible with the flag, and an already-Invisible creature gets no flag. Frighten is offered only while Invisible. Use removes the module's condition and sets the flag; the next turn's start restores it; the restore is skipped when the flag is gone or the combatant is defeated; a condition from another source is never removed. Each of the four DCs matches its creature; a changed text disables the entry. Fixtures carry the live shape of the condition item and its flags as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
