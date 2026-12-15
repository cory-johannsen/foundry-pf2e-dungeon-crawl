# Share Life constant effect while bonded (#2359)

Refs #2359, #2011, #1673, stays open as the tracker. Left out of #2011 (`docs/superpowers/specs/2026-12-12-guardian-bond-lifecycle-design.md`). Text is from pf2e 8.7.2 (Chakanaj, Tattoo Guardian, Thorn Guardian; Share Life, rank 2).

**Builds on:** `scripts/bond-lifecycle.mjs` (#2011) and `scripts/bond.mjs` (#1673: `readBond`, `bondedWithHost`, `bondTargetToken`), and the stashed-HP `preUpdateActor`/`updateActor` pattern of `scripts/fated-duel-guards.mjs`.

## Problem

Bond with Host and Bond with Ward: while worn, the guardian "establishes a constant Share Life effect with its host" (or ward). Share Life: "The target takes half damage from all effects that deal Hit Point damage, and you take the remainder of the damage. When you take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage ... If either you or the target is reduced to 0 Hit Points, any damage from this spell is resolved and then the spell ends." Its 10-minute duration and 30-foot range do not apply to a constant effect between creatures that share a space. #2011 models the bond (a hidden guardian token that follows the host) but not Share Life.

## Approaches

1. **An after-the-fact `preUpdateActor`/`updateActor` pair, like the fated duel guard (chosen).** The module's established pattern and the one stashed-HP seam; no change to pf2e damage code.
2. Hook the system's damage application so the split happens before the damage lands. Cleaner, but touches system code and the module has no seam for it. Rejected.

## Design

1. **The pair.** Registered with the bond hooks in `bond-lifecycle.mjs`, using the stashed-HP pattern of `fated-duel-guards.mjs`. It acts only when the actor is the host of a guardian whose bond record is `bonded` (read through `readBond`, `bondedWithHost` and `bondTargetToken`).
2. **The split.** When a bonded host's HP drops by D, the host is put back to its HP minus half of D rounded down, so it keeps half the damage, and the guardian takes the remainder (D minus that half). D is the damage that actually landed on the host after its own resistances. Healing and other HP changes are ignored.
3. **The guardian's side.** The remainder is applied to the guardian's HP directly, with no resistances, weaknesses or immunities, temporary HP first. It is a plain HP write on the guardian's actor, flagged with an update option so the guard does not split it again.
4. **When it stops.** If either creature reaches 0 HP, the split for that hit is resolved and the effect stops for later hits. The bond's own lifecycle (Peel Away, a defeated or deleted host) already frees the guardian, which ends the effect with no extra code. A guardian that is not `bonded` has no effect.
5. **A real-damage guard.** Only a drop in HP counts, so a heal followed by a hit is split on the hit only. A single update that changes HP from several sources is split once, on the net drop.
6. **Display.** A chat line names the host, the guardian and the amounts, whispered to the GM.
7. **Left out.** The higher AC or saving throw of guardian and host and area effects applying to both (#2360), and any hook into the system's own damage application.

## Limits

- Recorded deviation D1 (owner decision on #2359, 2026-12-14, option c): the split is of the damage that LANDED on the host after its own immunities, weaknesses and resistances (`options.damageTaken`, else the stashed net drop). RAW (Share Life: "The target takes half damage from all effects that deal Hit Point damage, and you take the remainder of the damage. When you take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage") and the pf2e order is halve FIRST, then the host's IWR. Example: the host has resistance 5 to fire and takes 20 fire damage. RAW: the host takes 10, resists 5 and loses 5; the guardian takes 10. This plan: 15 lands, the host loses 7 and the guardian 8. The two agree when no host IWR applies. A follow-up ticket covers the RAW order.

## Owner-review points

Applying the split to the damage that landed after the host's own resistances is this spec's reading of "takes half damage". Using the net HP drop per update is also this spec's call, because the pair sees only the HP change.

## Testing

A bonded host taking D damage keeps floor(D/2) of it and the guardian takes the rest, with no resistances applied on the guardian's side and temporary HP first. A free or unbonded guardian has no effect. A heal is not split; a net drop from several sources is split once. When either reaches 0 HP the split for that hit is resolved and later hits are not split. The guardian's own write is not split again. Fixtures carry the live shape of HP (`system.attributes.hp` with temp) and of the bond record as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
