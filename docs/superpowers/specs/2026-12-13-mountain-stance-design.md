# Mountain Stance (#2587)

Refs #2587, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/class/monk/level-1/mountain-stance.json`, Monk class feat, level 1, 1 action, stance; its self effect `Stance: Mountain Stance` in feat-effects). Character: Badoink Kizzler.

**Builds on:** the module's self-effect feat path (`scripts/agent-candidates.mjs` `selfEffectEntries`), the AI stance rule (#910, `stanceUsed`: no second stance action for 1 round), the player-side Flurry of Blows (#1718, `scripts/flurry-of-blows.mjs`), `scripts/stunning-blows.mjs` and the forced-movement code in `scripts/area-move.mjs`.

## Problem and an audit correction

Mountain Stance: "Requirements: you are unarmored and touching the ground. You enter the stance of an implacable mountain. The only Strikes you can make are falling stone unarmed attacks. These deal 1d8 bludgeoning damage; are in the brawling group; and have the forceful, nonlethal, and unarmed traits. While in Mountain Stance, you gain a +4 item bonus to AC and a +2 circumstance bonus to any defenses against Reposition, Shove, Trip, and other forced movement effects. You have a Dexterity modifier cap to your AC of +0 and your Speeds are all reduced by 5 feet."

The #2569 audit listed this feat as a gap ("no module handling"). That was wrong: the pf2e system ships a complete self effect that the feat applies itself, with a `Strike` replacement (falling stone), a +4 item `FlatModifier` to AC, a `DexterityModifierCap` of 0 (unless the Monk has Mountain Stronghold or Mountain Quake), a -5 Speed `FlatModifier`, and +2 circumstance to Fortitude against Shove and to Reflex against Trip. The audit row moves from Gap to System, with the module-side additions below, leaving 7 gaps and 28 done by the system. What the data does not give: a check of the requirement, the +2 against Reposition and other forced movement (the effect covers only Shove and Trip), and how the module's Monk code handles the replaced Strikes.

## Approaches

1. **Narrow the ticket to the real gaps and correct the audit (chosen).**
2. Close it as already automated. The system does the main effect, but the requirement and the forced-movement half of the text stay unapplied. Rejected.
3. Model the whole stance in the module. Duplicates the system's effect and risks disagreeing with it. Rejected.

## Design

1. **The system's effect stays.** The module relies on `Stance: Mountain Stance` and does not reimplement it.
2. **The requirement.** "Unarmored and touching the ground." Unarmored is read from the actor's equipped armor (none worn; explorer's clothing, mystic armor and bands of force count as unarmored, which the effect's own `AdjustModifier` rows already assume). Touching the ground is the token's elevation being 0 with no active fly or swim movement. The AI does not offer the stance unless both hold. A player's feat card shows a note if either fails, and the player decides, since a GM may rule differently. Where the module cannot tell, the AI offers it with a card note.
3. **Reposition and forced movement.** While the stance effect is on the Monk, the module adds +2 circumstance to the save or check that defends against a Reposition and against the module's own forced-movement effects (the push and pull code in `scripts/area-move.mjs`). It is a module-added modifier tied to the stance effect and removed with it.
4. **Flurry of Blows and Stunning Blows.** With the stance active the Monk's only Strikes are falling-stone Strikes, so the Flurry and Stunning Blows pickers must find that Strike. The plan checks it is a real `system.actions` entry and fixes the picker if it only looks for a fist. The Flurry still combines the two Strikes' damage for resistances.
5. **One stance at a time.** Entering a new stance ends the old one. The plan checks whether the system already does it for a human; if so, nothing is added, and if not, the module removes the previous stance effect when a second is applied. The AI rule from #910 already exists.
6. **Display.** The card names the stance, the requirement result and the bonuses; the forced-movement bonus shows as a labelled modifier on the defending roll.
7. **Left out.** The AC and Dexterity cap effect and the Speed reduction, which the system applies.

## Owner-review points

The "touching the ground" read depends on the token's elevation and movement type being reported reliably, which the plan checks against a live token. The audit table is corrected in the same merge window.

## Testing

The AI is offered the stance when unarmored on the ground and not when armored or flying; a player sees the note instead of a block. The +2 circumstance applies to a defense against Reposition and to a module forced-movement effect while the stance effect is present, and is gone with it. Flurry of Blows and Stunning Blows find the falling-stone Strike under the stance and combine damage as before. A second stance replaces the first. Fixtures carry the live shape of the stance effect, equipped armor and token elevation as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
