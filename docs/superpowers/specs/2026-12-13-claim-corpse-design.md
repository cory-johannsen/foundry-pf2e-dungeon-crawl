# Claim Corpse and Wisp Form (#2301)

Refs #2301, #1584, #1589, stays open as the tracker. Left out of #1584 (`docs/superpowers/specs/2026-12-12-stoke-the-fervent-design.md`). Texts are from pf2e 8.7.2 (Corpselight, Abomination Vaults bestiary; `Effect: Claim Corpse - Fleshy` and `- Skeletal` in bestiary-effects).

**Builds on:** the corpse abilities (#1685: `scripts/corpse-cleanup.mjs` `corpseAbilitiesOf`, `scripts/corpses.mjs` corpse records and `isConsumedBy`).

## Problem

**Claim Corpse** (Corpselight, 1 action): "Prerequisites: the corpselight is in wisp form and is adjacent to a Medium or Small corpse that hasn't been claimed by a corpselight in the past 24 hours. Effect: the corpselight merges with the corpse, causes the corpse to Stand, and regains 3d6 Hit Points", with `Effect: Claim Corpse - Fleshy` (Medium, Weakness 5 slashing) or `- Skeletal` (Medium, Weakness 5 bludgeoning) on the corpselight itself. **Wisp Form:** "When a corpselight is reduced to 0 Hit Points while merged with a corpse, it is instead reduced to 1 Hit Point as the corpse collapses to the ground and the corpselight emerges in its wisp form. While in wisp form, a corpselight is Tiny and can take no actions other than Claim Corpse or Fly. A corpselight that starts its turn in wisp form must attempt a flat DC 16 check at the end of its turn; if it fails, it loses 1 Hit Point. A corpselight reduced to 0 Hit Points while in wisp form is destroyed." **Sunlight Powerlessness:** exposed to sunlight it is Stunned 2 and Clumsy 2 and cannot Claim a Corpse. The module has no wisp-form state and no claimed-by-a-corpselight mark.

## Approaches

1. **The corpselight's own token takes the corpse's place; the corpse is hidden until the merge ends (chosen).**
2. Spawn a second token for the standing corpse with the wisp as a hidden passenger. Closer to the fiction but needs a second actor and an HP split the text does not define. Rejected.
3. Only apply the effects. The state that makes Claim Corpse legal would be missing. Rejected.

## Design

1. **The entries.** Claim Corpse (cost read from `system.actions.value`) and Wisp Form are reviewed entries pinned by name and description hash; a changed text disables each. `corpseAbilitiesOf` gets Claim Corpse with a 24-hour window, once per corpse.
2. **Wisp-form state.** A flag on the actor records the merge (the corpse token and which effect applies); wisp form is the absence of it. In wisp form the corpselight is Tiny and the AI offers it only Claim Corpse and Fly.
3. **Prerequisites.** Wisp form and an adjacent Medium or Small corpse (size read from the corpse record) with no corpselight claim stamp in the past 24 hours (a stamp with its world time on the corpse record). Not while exposed to sunlight, read from the module's lighting where it can tell; otherwise a card note.
4. **The claim.** The corpselight moves into the corpse's cell and regains 3d6 healing. It gains `Effect: Claim Corpse - Skeletal` for a skeleton-trait or skeletal undead corpse, otherwise `- Fleshy`. The corpse token is hidden, not deleted, so its loot stays, and the claim stamp is written on its record.
5. **Collapse.** At 0 HP while merged the corpselight is set to 1 HP, the effect is removed, the merge flag cleared, it is Tiny again and the corpse token reappears in the cell. Dying in wisp form destroys it as normal.
6. **Wisp loss.** A corpselight that starts its turn in wisp form attempts a flat DC 16 check at the end of its turn and loses 1 HP on a failure, on the combat turn hook the module already uses for end-of-turn effects.
7. **When the AI uses it.** In wisp form, when an eligible corpse is adjacent or reachable by Flying and sunlight is not on it; it prefers a corpse it can reach this turn.
8. **Display.** The card names the corpse, the effect applied and the healing.
9. **Left out.** Death Light and the rest of the stat block, covered by existing candidates or #1589; a standing-corpse second token.

## Owner-review points

The Fleshy or Skeletal choice is this spec's reading of the corpse's actor. The sunlight check depends on what the lighting code can report; the plan confirms.

## Testing

Claim Corpse is offered only in wisp form beside an unclaimed Medium or Small corpse and not in sunlight; it heals 3d6, applies the right effect, hides the corpse and stamps it; a second claim within 24 hours is refused and one after 24 hours is allowed. Collapse at 0 HP sets 1 HP, removes the effect and restores the corpse token; death in wisp form destroys it. The end-of-turn flat DC 16 costs 1 HP on a failure. In wisp form only Claim Corpse and Fly are offered. A changed text disables each entry. Fixtures carry the live shape of corpse records, effects and tokens as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
