# Spotlight (#2271)

Refs #2271, stays open as the tracker. Left out of #1590 (`docs/superpowers/specs/2026-12-12-close-ranks-and-chant-of-dominance-design.md`). Texts are from pf2e 8.7.2.

**Builds on:** `scripts/light-adapter.mjs` (the module's light-visibility model), the aura-linked save path (`scripts/aura-linked-save.mjs`) and the own-save work of #2145 (`docs/superpowers/specs/2026-12-12-aura-own-save-design.md`), and the item frequency counter.

## Problem

- **Blindheim** and **Throttled Blindheim** (level 2, 1 action; concentrate, light): "Bright light shines from the blindheim's eyes in a 30-foot emanation (also creating dim light to 60 feet). Each creature in the bright light when the blindheim uses this action, or who enters it while the light continues, must attempt a DC 18 Fortitude save. It is then temporarily immune for 1 hour. This light remains until the blindheim dims its eyes by using this action again." Critical success unaffected; success Dazzled for 1 round; failure Blinded for 1d4 rounds; critical failure Blinded for 1 hour.
- **Theater Phantasm** (level 16, free action, once per round; emotion, light, occult): "The phantasm designates a target other than itself within 50 feet with a subtle spotlight, giving the target a +2 status bonus to Performance checks and resistance 10 to mental damage for 1 minute. If it uses this ability again on a new target, the former creature loses its spotlight."
- The Clockwork Handler and the Gold Tank Broker carry a passive item also named Spotlight (a Seek bonus with an Everburning Torch), which stays never offered.

The module reads lights but cannot turn a creature's own token light on and off.

## Approaches

1. **The action toggles the token's own Foundry light (chosen).** The light is the ability's whole state, and a real token light lights the scene for the players.
2. Model the saves without moving the light. Leaves a spotlight nobody can see. Rejected.
3. Leave the Blindheim out and do only the Phantasm. Half the ticket. Rejected.

## Design

1. **The entries.** Reviewed entries pinned by name and description hash; a changed text disables them. Costs are read from `system.actions.value`: the Blindheim 1 action, the Phantasm a free action. One entry covers both Blindheim stat blocks.
2. **The Blindheim's light.** Using the action turns the token's own Foundry light on, bright to 30 feet and dim to 60. Using it again dims the light; it also goes out when the blindheim is defeated or its combat ends. The module sets only the token's light and restores the prior settings when it goes out.
3. **The saves.** Each creature in the bright light when it is switched on, and each that enters it while it stays on, makes a DC 18 Fortitude save once and is then immune for one hour, tracked per creature on the blindheim. The entering check runs after any token move, through the aura-linked save path. Allies are saved too ("each creature").
4. **The Phantasm.** A free action offered once per round from the item's own frequency counter. It designates one creature other than itself within 50 feet, giving +2 status to Performance checks and resistance 10 to mental damage for one minute. A new designation ends the old one. The model designates an ally; a player-run Phantasm picks any target.
5. **Display.** The card names the light state and each creature's save and result for the Blindheim, and the designated creature for the Phantasm.
6. **Left out.** The passive Spotlight (never offered) and sight effects of dim light beyond what the light-visibility model already does.

## Owner-review points

The light is a real token light the module sets and restores, so a GM who set their own light on that token could see it change. The Phantasm designates only allies for the AI.

## Testing

The action turns the token light on at bright 30 / dim 60 and off on a second use, defeat or combat end, restoring the prior settings. Creatures in the light when it is switched on, or entering it after, save once at DC 18 and are then immune for an hour; each degree applies its condition and duration. The Phantasm is offered once per round, designates a creature within 50 feet, gives the bonus and resistance for a minute and ends the old designation. A changed text disables the entries. Fixtures carry the live shape of token light data, effects and the frequency counter as well as the compendium shape.

## Architecture impact

None expected: edits to existing files and table entries.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
