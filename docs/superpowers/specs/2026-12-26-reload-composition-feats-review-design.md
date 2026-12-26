# Bespoke review of the 7 Gunslinger reload-composition feats (#3164)

Refs #3164, #3148, #2240, #1390. Date 2026-12-26.

## Scope

The seven feats routed `reload-composition` in `tests/fixtures/magus-gunslinger-review.json` (#3148): Covered Reload, Raconteur's Reload, Thoughtful Reload, Quick Draw, Spinning Crush, Clear a Path, Black Powder Boost. Texts read in pf2e 8.7.2 (`actions/class/gunslinger` for Clear a Path, Covered Reload, Raconteur's Reload, Spinning Crush and Thoughtful Reload; the feats pack for Black Powder Boost and Quick Draw).

## What the machinery has

`GUNSLINGER_FEATS` in `scripts/firearm-state.mjs` holds bespoke kinds (`reloadingStrike`, `runningReload`, `nightwaveSpringingReload`, `ostentatiousReload`). `executeGunslingerFeat` (`scripts/dungeon-combat.mjs`) re-reads the feat's pinned text, requirements, weapon, ammunition and target at execution and finishes with `reloadOneInteract` (one Interact, no free hand needed). "Do X, then reload" is a table row plus a branch in that executor.

## Design (owner approved 2026-12-26): model four, record three as never offered

### Modelled (4), as new `GUNSLINGER_FEATS` kinds

| Feat | Text (8.7.2) | Reading |
|---|---|---|
| Clear a Path (1 action) | wielding a two-handed firearm or crossbow: Athletics to Shove an opponent within reach with the weapon (no free hand; add the weapon's item bonus on attack rolls; if the last action this round included a ranged Strike with it, use that Strike's MAP, and the Shove still counts toward MAP), then Interact to reload | kind `clearAPath`: the existing Shove executor with the item bonus and the MAP source, then `reloadOneInteract` |
| Raconteur's Reload (1 action) | Interact to reload, then Deception to Create a Diversion or Intimidation to Demoralize | kind `raconteursReload`: `reloadOneInteract`, then the existing Demoralize executor |
| Covered Reload (1 action) | Take Cover or Hide, then Interact to reload | kind `coveredReload`: the Hide branch through the existing Hide executor, then `reloadOneInteract` |
| Spinning Crush (3 actions) | wielding a loaded firearm or crossbow: every adjacent creature takes 4d6 + Strength modifier bludgeoning (6d6, 8d6, 10d6 with a striking, greater striking, major striking rune; no other damage increases) with a basic Reflex save against the class DC (`@Check[reflex\|against:gunslinger\|basic\|options:area-effect,forced-movement]`); a failure is also pushed 10 feet directly away | kind `spinningCrush`: an adjacent-area save with the rune-scaled damage, the push through `pushTokenAway`, and one round spent |

### Recorded never offered (3), with reasons

- **Thoughtful Reload:** a Recall Knowledge check has no effect the AI can use, so the feat is only a plain reload, which already exists as its own action.
- **Quick Draw:** Interact to draw a weapon, then Strike with it. The module has no NPC weapon-draw state for the Strike to use, and the feat is shared with the Ranger and the Rogue.
- **Black Powder Boost:** a High or Long Jump with a +10-foot status bonus, discharging the firearm. The module has no jump distance model.

## My readings (flagged for the owner)

1. Covered Reload models only the Hide choice (Take Cover has no executor; choosing one of the two options the text offers is a legal play). Plan Task 1 confirms the Hide executor accepts a gunslinger NPC; if it does not, Covered Reload moves to never offered.
2. Raconteur's Reload models only the Demoralize choice, for the same reason (the module has no Create a Diversion executor for an actor's own actions; only the ally table has one).
3. Spinning Crush spends one round from the firearm ("increasing your momentum by firing"; the Requirements say loaded), as Warning Shot does.
4. Spinning Crush sits in this route because it fires, though it is not a reload.

## The review record

`tests/fixtures/magus-gunslinger-review.json` gains, for each of the seven, an outcome (`modelled` or `not offered`) and the reason. Each modelled row also names its `GUNSLINGER_FEATS` kind, and the ratchet test checks it.

## Tests (live-shaped)

A live actor (`system.traits.value` an Array) and a real loaded firearm item (one-handed and two-handed), through `executeGunslingerFeat`:

- each modelled feat re-reads its requirements and returns `performed: false` without spending anything when one fails (unloaded; one-handed for Clear a Path);
- Clear a Path uses the last ranged Strike's MAP, adds the item bonus and ends with a reload;
- Raconteur's Reload reloads, then Demoralizes;
- Spinning Crush scales with the rune and pushes on a failure;
- a failed first part still reloads where the text says "then Interact".

## Left out

#3165; modelling the three never-offered feats.

## Architecture impact

None beyond the new table rows and branches.

## Deployment impact

World reload (module code and data).
