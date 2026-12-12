# AI NPC vermlek: Unsettling Movement (#2016)

Refs #2016, stays open as the tracker. Split from #1674.

**Builds on:** #1674's inhabit and abandon abilities (`scripts/inhabit-body.mjs`: `performInhabit`, `performAbandon`; `docs/superpowers/specs/2026-12-10-vermlek-inhabit-abandon-body-design.md`), #1056's per-ability immunity window (the `abilityImmunity` flag) and the module's NPC area-save machinery. Texts are from pf2e 8.7.2.

## The ability

Unsettling Movement (passive; traits emotion, fear, mental, visual): "Whenever the vermlek Abandons a Body or Inhabits a Body, all creatures within 30 feet who can see the vermlek must succeed at a Will save or become Frightened 1. On a critical failure, the creature is Frightened 1 and Sickened 1. Regardless of the result, creatures are immune to the same vermlek's unsettling movement for 24 hours."

The ticket says Will DC 19 or 23; the real texts have four DCs: Vermlek 19, Vermlek Centaur (3-4) and Veteran Vermlek 20, Vermlek Centaur (5-6) 23, Festering Vermlek 16.

## Approaches

One sensible way: a reviewed entry per text, fired from the inhabit and abandon executors, on the existing save and immunity-window machinery.

## Design

1. **Four reviewed entries**, one per distinct text, pinned by `descriptionHash`, each carrying its Will DC.
2. **Trigger.** `performInhabit` and `performAbandon` call a new after-the-fact hook once the action has succeeded. A vermlek without a matching entry does nothing, and a failed or refused Inhabit or Abandon fires nothing.
3. **Who is affected.** Every creature within a 30-foot emanation (measured edge to edge) that can see the vermlek: its visibility of the vermlek, through `visibilityBetween`, reads clear or concealed and the creature is not blinded. The vermlek and its own allies are excluded. A creature already inside the 24-hour window for this vermlek is skipped and not rolled. Immunity to fear or mental effects is handled by the normal save pipeline.
4. **The save.** Each affected creature rolls a Will save at the entry's DC through the existing save pipeline for NPC-applied effects (the one NPC area saves use for player characters and for other NPCs). A failure gives Frightened 1; a critical failure gives Frightened 1 and Sickened 1; a success or critical success changes nothing.
5. **The 24-hour immunity.** Regardless of the result, every creature that was rolled gets an immunity window against this vermlek's Unsettling Movement, written through #1056's `abilityImmunity` flag with the key naming the vermlek's token id and expiring 24 hours of world time later. A creature that was out of range or could not see the vermlek gets no window.
6. **Left out.** Nothing is dropped by this spec.

## Testing

Each of the four texts pins its DC and a changed text disables its entry. The trigger fires after a successful Inhabit and a successful Abandon and not after a refused one. Only creatures within 30 feet that can see the vermlek are rolled. A failure gives Frightened 1, a critical failure Frightened 1 and Sickened 1, a success nothing. Every rolled creature gets a 24-hour window for that vermlek, a second trigger inside the window rolls nothing for it, and a different vermlek still affects it. The audit rows move to offered. After merge the ticket goes to `verification`: a live Vermlek inhabiting a corpse in front of a party, with the Will saves and the 24-hour immunity.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
