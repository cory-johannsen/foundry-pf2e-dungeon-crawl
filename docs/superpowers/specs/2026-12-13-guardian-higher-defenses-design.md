# Higher AC or save of a bonded guardian and its host, and area effects on both (#2360)

Refs #2360, #2011, #1673, stays open as the tracker. Left out of #2011 (`docs/superpowers/specs/2026-12-12-guardian-bond-lifecycle-design.md`). Text is from pf2e 8.7.2 (Chakanaj, Tattoo Guardian, Thorn Guardian).

**Builds on:** `scripts/bond-lifecycle.mjs` (#2011), `scripts/bond.mjs` (#1673) and #2586's module-managed ward AC effect (`scripts/devoted-guardian.mjs`).

## Problem

Bond with Host and Bond with Ward: "Attacks that target the guardian target the host instead, but use the higher AC or saving throw values between the guardian and the host. Area effects apply to both the guardian and the host, as normal." #2011 hides the guardian's token on the host's square and leaves these out: a flat modifier on the host drifts as either creature's AC or saves change, and the hidden guardian takes no separate hit from an area effect. The module has no seam that overrides a target's AC or save at roll time for every attack, and player attacks go straight through the pf2e system.

## Approaches

1. **A module-managed effect on the host, recomputed on events, as in #2586 (chosen).** Works for player and AI attacks alike with no change to the system's roll code.
2. Override the target's AC and saves at roll time in the module's own attacks only. Exact for AI attacks, but a player's attack against the host would use the host's value alone. Rejected.

## Design

1. **One module-managed effect.** While a guardian's bond record is `bonded`, its host carries one module-managed effect, tagged with the guardian, holding a circumstance modifier to AC and one to each of the three saves. Each modifier is how much the guardian's value exceeds the host's own, never negative. When it does not exceed, the effect carries zero or is removed.
2. **No feedback.** Each value is computed with the module's own effect left out: the host's AC and saves are read without that effect's modifier. The guardian's values are read from its own actor.
3. **Recomputed when** either creature's effects or items change, either creature's level or attributes change, the guardian bonds, peels away, is freed or dies, or the host changes (the events #2586 re-checks). A peeled-away or freed guardian removes the effect at once.
4. **Attacks and saves.** Because the effect sits on the host, player and AI attacks against the host use the higher AC, and the host's saves use the higher save, with no change to the system's roll code.
5. **Area effects.** For abilities the module resolves, the guardian is added as a target whenever its bonded host is a target, so it takes the effect too, rolling its own save as normal. A template a player places is targeted by the system, which the module cannot change, so the card whispers a note to the GM naming the guardian.
6. **Display.** A whisper to the GM names the host, the guardian and each modifier when the effect changes.
7. **Left out.** Any change to the system's targeting for player-placed areas, and Impersonating, which has no model in the module.

## Owner-review points

A circumstance modifier is this spec's reading of "uses the higher value", since the text names no bonus type. Circumstance bonuses do not stack, so another circumstance bonus the host has applies only if larger. The GM note for player-placed areas is this spec's call.

## Testing

A guardian with a higher AC raises the host's AC by the difference, and likewise each save; equal or lower values leave no effect. The comparison ignores the module's own effect, so it does not grow. A change to either creature's AC or saves, a peel away, a free or a death recomputes or removes the effect. A module-resolved area includes the guardian when the host is a target, and the guardian rolls its own save. A player-placed area whispers the GM note. Fixtures carry the live shape of AC and save statistics (the derived values and their modifiers) as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
