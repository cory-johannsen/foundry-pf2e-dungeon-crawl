# A controlled-creature model, with Spectral Corruption (#2965)

Refs #2965, #2758, #1613, #1574. Builds on #2758's strike-save-specials machinery (`docs/superpowers/specs/2026-12-19-strike-save-specials-design.md`), #2381's ongoing-effect record and its end-of-turn re-save (`docs/superpowers/specs/2026-12-13-ongoing-effects-design.md`), #1817's immunity flag, the side helpers (`sameSideAs` in `scripts/combat-primitives.mjs`, `combatantOpponents` in `scripts/combat-leaves.mjs`, `areHostile`) and the `agentControlled` turn branch in `scripts/dungeon-combat.mjs`.

## Problem

Texts (pf2e 8.7.2):

- **Controlled** (condition): "You have been commanded, magically dominated, or otherwise had your will subverted. The controller dictates how you act and can make you use any of your actions, including attacks, reactions, or even Delay. The controller usually doesn't have to spend their own actions when controlling you."
- **Spectral Corruption** (Specter, Poisoning Room Specter; 2 actions; traits curse, divine, incapacitation, mental): "The specter makes a Vile Touch Strike. If it damages a living creature, the specter gains 5 temporary Hit Points and the target must attempt a Will save (DC 24). Critical success: unaffected and temporarily immune to spectral corruption for 1 minute. Success: Stupefied 2 for 1 hour. Failure: the creature becomes a spectral thrall temporarily, Controlled by the specter, obeying its telepathic or spoken orders, though a spectral thrall does not obey obviously self-destructive orders. This lasts until the end of the thrall's next turn, at which point it is no longer controlled but becomes Stupefied 2 for 1 hour. Critical failure: as failure, but the duration is unlimited. The thrall can attempt a new Will save at the end of each of its turns; on a success, it is no longer controlled but becomes Stupefied 2 for 1 hour."

Sides come from token disposition or the combat's forces, and the AI takes a turn through the `agentControlled` branch. Nothing lets one creature take another's turn.

## Design

1. **Controlled record.** A flag on the thrall's combatant: the controller's combatant id, the source key, the duration kind (`untilEndOfNextTurn` or `unlimited`), the round and turn it started, and an optional re-save (Will DC 24 at the end of each of its turns). The module also adds the native Controlled condition, flagged as its own so only the module's condition is removed.
2. **Side swap.** While the record holds, `sameSideAs`, `combatantOpponents` and `areHostile` treat the thrall as on its controller's side. One helper reads the record so every caller follows it.
3. **Who plays the turn.** The turn dispatcher treats a controlled combatant like an agent-controlled one, so the module's AI chooses its actions with the swapped sides. A player-driven character who is a thrall is the exception: the module posts a card "controlled by the specter: the GM plays this turn" and leaves the turn to the GM.
4. **Obeying orders.** The thrall's candidate list drops candidates that move into hazard terrain (the kinds the module already treats as hazards) and candidates that damage the thrall itself. Orders are otherwise the AI's choice of what helps the controller.
5. **Duration.** `untilEndOfNextTurn` ends at the end of the thrall's first turn that starts after the effect was applied; unlimited ends only through the re-save or another removal. On either end the module removes the record, restores the sides, removes its own Controlled condition and applies Stupefied 2 for 1 hour (the existing timed-effect path). An unlimited thrall rolls its re-save automatically at the end of each of its own turns through #2381's machinery.
6. **Controller gone.** If the controller is defeated or leaves the combat, the control ends and the thrall acts normally, with no Stupefied (the text is silent; a defeated specter cannot give orders).
7. **The ability.** A reviewed entry pinned by `descriptionHash`, one per text (the two differ only in capitalization), on #2758's machinery. After the Vile Touch Strike damages a living creature the specter gains 5 temporary HP (the larger-temp-HP helper) and the target rolls Will DC 24: critical success, unaffected plus 1 minute of immunity through #1817's flag; success, Stupefied 2 for 1 hour; failure, a record with `untilEndOfNextTurn`; critical failure, a record with `unlimited` and the re-save. The incapacitation trait is on the item, so a target of higher level than the specter improves its save result by one degree through the engine's existing handling.
8. **The AI.** Offered when a living enemy is in reach, preferring a target not immune or already controlled.
9. **Display.** The cards name the save, the result, the controller and the end time; the thrall's turn is announced as "controlled by the specter".
10. **Left out.** Other Controlled effects (Dominate and similar): the record is generic, so each is a later reviewed entry; the reporter can file them if wanted.

## Owner-review points

A player-driven character who is a thrall is played by the GM and the module does not take over (recommended: taking a player's character away is a table decision; the alternative is that the AI plays any thrall). When the controller is defeated the control ends with no Stupefied (the text is silent). The "obviously self-destructive" filter is hazard terrain and self-damage only, not a general judgment.

## Testing

With the record the thrall's opponents are its former allies and the controller's allies are its allies; without it nothing changes. An NPC thrall's turn runs the AI with the swapped sides; a player-driven thrall gets the GM card and no AI. Hazard moves and self-damaging candidates are dropped. A failure ends at the end of the thrall's next turn with Stupefied 2 for 1 hour; a critical failure re-saves each turn and a success ends the control with Stupefied 2 for 1 hour; a defeated controller ends control with no Stupefied. The temporary HP are granted only when a living creature was damaged; each save degree gives the listed result; the incapacitation shift applies; a changed text disables the entry. Fixtures carry the live shape of the combatant flag, the condition item and the actor's saves as well as the compendium shape.

## Architecture impact

A new module for the controlled record; the plan refreshes `docs/architecture.md`.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
