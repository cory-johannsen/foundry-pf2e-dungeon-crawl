# A turn-start trigger for feats: Imperious Aura and Effortless Impulse (#2166)

Refs #2166, stays open as the tracker. Left out of #1857 (`docs/superpowers/specs/2026-12-11-kineticist-impulse-state-audit-design.md`).

**Builds on:** #1699's own-event triggers (`emitOwnEvent` in `scripts/npc-own-event.mjs`), the reviewed trigger table, the kinetic state (`scripts/kinetic-state.mjs`: `kineticState`, `impulseStateReason`), the existing Sustain handling and `sweepSustainedEffects`, and the turn-change hooks in `scripts/module.mjs`.

## Problem

Imperious Aura (kineticist level 16, free, "Your turn begins": use a stance impulse that affects your kinetic aura) and Effortless Impulse (level 12, free, "Your turn begins": you immediately Sustain one of your active impulses that can be sustained) trigger at turn start. `scripts/` has no turn-start trigger for feats, and Effortless Impulse also needs the active sustainable impulses.

## Approaches

1. **A generic `turnStart` own-event trigger plus both feats (chosen).**
2. The trigger plus Imperious Aura only; Effortless Impulse waits for sustained-impulse tracking. Rejected.
3. The trigger alone. Models neither feat. Rejected.

## Design

1. **The trigger.** A `turnStart` own-event trigger fired once when a creature's turn begins, before the AI plans that turn. It uses the reviewed trigger table and decision path of the other own-event triggers (`emitOwnEvent`), so the free-action rules and the offered-options log apply. It is fired from the turn-change hooks in `scripts/module.mjs` and guarded by a combat flag keyed by round, turn and combatant, so it runs once per turn start.
2. **Imperious Aura.** Offered when the kineticist has a stance impulse that affects the kinetic aura and the aura is active. It runs that impulse as a free action through the existing kinetic state and the stance's own effect. With several qualifying stances, one option per stance goes through the decision path.
3. **Effortless Impulse.** Offered when the kineticist has an active impulse that can be sustained. It runs the existing Sustain for that impulse. With several, one option each. The record it reads is the module's existing sustained effects; the plan checks that record's live shape.
4. **Pinned text.** Each feat is a reviewed table entry matched by name and description hash, so a changed text disables it.
5. **Audit fixture.** The two feats' `impulse-state` reasons in `tests/fixtures/kineticist-feat-audit.json` are replaced by their real entries.
6. **Left out.** Clear as Air (#2167), Walk Through the Conflagration (#2168), Two-Element Infusion (#2169) and Fresh Produce (#2170) are their own tickets. Other turn-start abilities that could use the trigger are filed by the reporter as they come up.

## Owner-review points

The trigger fires before the AI plans the turn, so a free action it spends is gone before the plan. Combat only.

## Testing

`turnStart` fires once per turn start and not twice for the same combatant, round and turn. Imperious Aura is offered with an active aura and a qualifying stance, not otherwise; Effortless Impulse is offered with an active sustainable impulse, not otherwise; several candidates give one option each. A changed text disables the entry. The audit fixture no longer lists the two feats as `impulse-state`. Fixtures carry the live shape of the actor, effect and flag data as well as the compendium shape.

## Architecture impact

A new trigger fired from `scripts/module.mjs`; the plan checks whether `docs/architecture.md` needs a refresh.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
