# The Juggernaut's Energy Projector: area, save and type from the power source (#4353)

Refs #4353, #4348, #4306. Stays open as the tracker.

## Rules text (pf2e 8.7.2, `pathfinder-npc-core/engineer/juggernaut`, Energy Projector)

2 actions, offensive, trait alchemical. "... deals `@Damage[14d6[@actor.flags.system.powerSource]|options:area-damage]`
damage to all creatures in its area with a DC 31 basic save; the damage type, area, and save are based on the armor's power
source ... Once activated, Energy Projector can't be used again for `[[/gmr 1d4 #Recharge Energy Projector]]` (1d4 rounds)."

| Power source | Area | Save |
|---|---|---|
| Cold | `@Template[type:cone|distance:30]` of cold | Reflex basic DC 31 |
| Electricity | `@Template[type:line|distance:60]` of electricity | Reflex basic DC 31 |
| Fire | `@Template[type:cone|distance:30]` of fire | Reflex basic DC 31 |
| Poison | `@Template[type:cone|distance:30]` of poison gas | **Fortitude** basic DC 31 |

The power source is the actor flag `flags.system.powerSource` (cold, electricity, fire or poison; live default `"cold"`,
see #4348).

## What the code does

Cone breath weapons already run through `parseBreathWeaponEffect` (`agent-candidates.mjs`), `isBreathWeaponInScope`,
`computeConePlacements`, `castBreathWeaponAndApplyDamage` (`combat-strike-executors.mjs`) and the recharge
(`isAbilityRecharged`). The parser already reads the `[[/gmr 1d4 #Recharge` formula in this text. It fails here because
(1) the damage type is the placeholder, (2) the template has a `type:` prefix, (3) area and save differ per source. The
breath executor is cone-only; the module's line helper is `linePlacements` (`npc-ongoing-execute.mjs`).

## Design

1. New leaf `scripts/power-source.mjs`: `readPowerSource(actor)` reads `actor.flags.system.powerSource` and accepts only
   `cold | electricity | fire | poison`. **#4348's `resolveBlastDamageType` uses the same reader** (one rule for both
   abilities); the plan for #4348 imports it from here.
2. The same leaf reads the four variants from the item's own text (the bullet list: template type and distance, save
   statistic, DC, trait). Numbers come from the text, never from code. A missing bullet means the ability is not offered
   and one warning names it.
3. `parseBreathWeaponEffect(html, { actor })` returns, for this text shape, the variant of the actor's power source:
   literal `damageType`, `areaType` cone or line, `distanceFeet`, `save`, `dc`, and the parsed `rechargeFormula` `1d4`.
   Literal-type texts are unchanged. `isBreathWeaponInScope` and `combat-agent-turn.mjs` pass the actor.
4. Line support: when `areaType` is `line` the breath candidates use `linePlacements` (5 ft wide, from the creature's own
   centre) instead of `computeConePlacements`, and `castBreathWeaponAndApplyDamage` passes the right shape to
   `saveAreaFor`. The #4306 geometry-note inventory lists the line executor so the scan guard stays green.
5. A missing or invalid flag: not offered, one warning naming the flag. **My call (as in #4348):** no silent default to cold.

## Tests

- Parser: all four sources, in the compendium shape (the item's text) and the live shape (the flag a plain string on the
  actor); literal texts unchanged.
- Placement: a cone and a line each pick the right foes; allies behind are handled as for cone breaths.
- Poison uses Fortitude; recharge: unavailable 1d4 rounds after use, then ready.
- Real driver (held scratch `zz` combat, scratch actors only): a Juggernaut of each source uses the Projector and the damage
  type and save match.

## Non-goals

The Self-Destruct (#4348); "requires two hands" (no hand model for this ability).

## Architecture impact

New leaf `scripts/power-source.mjs`, imported by `agent-candidates.mjs` and the death-reaction code: refresh
`docs/architecture.md` prose and the GROUPS list in the same merge.

## Deployment impact

None (module code only).
