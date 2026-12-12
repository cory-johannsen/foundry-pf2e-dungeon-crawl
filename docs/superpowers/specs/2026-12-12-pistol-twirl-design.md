# Pistol Twirl (#1877)

Refs #1877, stays open as the tracker. Cut from #1390's first slice (`docs/superpowers/plans/2026-12-09-gunslinger-firearm-state.md`); parent #997.

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: the reviewed `GUNSLINGER_FEATS` table, `wieldedWeapons`, `firearmFacts`), the Feint code (`scripts/feint-off-guard-effect.mjs`, `applyFeintOffGuard`, #1860) and `docs/superpowers/specs/2026-12-12-scouts-charge-feint-rules-text-design.md`. Texts are from pf2e 8.7.2.

## The feats

- **Pistol Twirl** (level 2, 1 action; requires a loaded one-handed ranged weapon): "You Feint against an opponent within the required weapon's first range increment, rather than an opponent within melee reach. If you succeed, the foe is Off-Guard against your melee and ranged attacks, rather than only your melee attacks. On a critical failure, you're off-guard against the target's melee and ranged attacks, rather than only its melee attacks."
- **Paired Shots** (level 4, 2 actions; two loaded one-handed firearms or crossbows): "Make two Strikes, one with each of your two ranged weapons, each using your current multiple attack penalty. Both Strikes must have the same target. If both attacks hit, combine their damage and then add any applicable effects from both weapons... Combine the damage from both Strikes and apply resistances and weaknesses only once. This counts as two attacks when calculating your multiple attack penalty."
- **Ostentatious Reload** (level 4, 1 action; two one-handed firearms): a Performance check against an easy DC for your level. A critical success reloads up to two firearms, a success one; a failure drops one firearm and a round of ammunition on the ground in your space, a critical failure both firearms and two rounds.

## Finding

Pistol Twirl is a use of merged machinery: the firearm facts give the weapon and its first range increment and #1860's Feint code gives the outcomes. Paired Shots needs combined damage from two Strikes with resistance applied once, which the Strike executor does not do (it rolls and applies each Strike separately). Ostentatious Reload needs an easy-DC helper and dropping items onto the battlefield, which the module has neither of.

## Approaches

1. **Model Pistol Twirl; leave Paired Shots and Ostentatious Reload out (chosen).**
2. Pistol Twirl and Ostentatious Reload. Closer to the reload code, but a dropped firearm leaves the AI with no way to pick it up. Rejected.

## Design

1. **The entry.** One reviewed entry in `GUNSLINGER_FEATS`, pinned by `verifiedText`, so a changed text disables it. It needs a wielded, loaded, one-handed ranged weapon and an opponent within that weapon's first range increment, read from the existing firearm facts.
2. **The Feint.** A Deception check against the target's Perception DC, made from the first range increment instead of melee reach. Success: the foe is Off-Guard against the Gunslinger's melee and ranged attacks until the end of the Gunslinger's next turn. Critical success is as for any Feint. Critical failure: the Gunslinger is Off-Guard against the target's melee and ranged attacks. The outcomes are the ones #1860 closed.
3. **The widening.** The plan confirms how the Feint effect limits Off-Guard to melee attacks today and widens it for this action only. If it cannot be widened without changing the ordinary Feint, the entry stays off and the audit says why (**owner-review point**), since a half-modelled twirl would give the wrong condition.
4. **Candidates.** The entry goes through the ordinary Gunslinger vocabulary, one candidate per opponent within the first range increment, ranked as the other Feint candidates are.
5. **Left out, filed by the reporter.** Paired Shots and Ostentatious Reload, with their reasons in the audit fixture.

## Testing

Pistol Twirl is offered with a loaded one-handed ranged weapon and a target within the first range increment, and not with an empty or two-handed weapon, a target beyond it, or none. A success makes the foe Off-Guard to melee and ranged attacks; a critical failure makes the Gunslinger Off-Guard to melee and ranged attacks; the ordinary Feint's melee-only effect is unchanged. A changed text disables the entry; the audit fixture lists Paired Shots and Ostentatious Reload with their reasons; existing Gunslinger and Feint tests still pass. After merge the ticket goes to `verification`: a live AI gunslinger with a pistol using Pistol Twirl at range and then shooting the Off-Guard target.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
