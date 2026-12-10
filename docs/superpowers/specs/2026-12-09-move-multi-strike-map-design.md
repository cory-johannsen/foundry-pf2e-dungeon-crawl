# Move With Up to N Strikes and the MAP Rule (#1408)

**Issue:** #1408 — the MAP deferred-increase rider for multi-Strike moves (Flying Fists, Mauling Rush). Child of #1345, parent #972.

**Builds on:** `docs/superpowers/specs/2026-12-02-npc-movement-rider-variants-design.md` (#1345), #1038's `stride-strike-each` grammar rule in `scripts/npc-move-parse.mjs`, `runStrideStrikes` in `scripts/npc-move-trailing.mjs`, and `executeStrideStrikes` in `scripts/dungeon-combat.mjs`.

**Status:** Approved by the owner on 2026-12-09 (design reviewed in the foreground session). Owner chose: one general "move with up to N Strikes" shape for the plain family, with the rider variants ticketed.

## Summary

The module can make one Strike per Stride at a different creature, with MAP applied after all of them (Skittering Assault). About 20 creatures instead make up to N Strikes at any point during a single Stride, Fly or Climb, each at a different target. This generalizes the grammar and the executor to cover them, with the MAP rule as a parameter.

## Intent and why

Flying Fists and Mauling Rush are the named cases, but the same wording appears across about 13 abilities. One general shape covers them without a bespoke parser per creature.

## Goals, non-goals, anti-goals

- **Goals:** parse "up to N <limb> Strikes at any point during this movement, each against a different target" for Stride, Fly and Climb; honor both MAP rules.
- **Non-goals:** the rider variants (#1898), Dual Pounce's same-target combined damage, any change to Skittering Assault's behavior.
- **Anti-goals:** hitting the same creature twice; a partially parsed ability being offered.

## Findings

The deferred-MAP executor already exists: `executeStrideStrikes` rolls every Strike at the MAP from before the ability, and the caller counts the made Strikes into MAP afterwards. Nothing parses "up to N Strikes during the movement". In the compendium about 13 plain abilities across about 20 creatures use it. Deferred MAP: Flying Fists, Mauling Rush, Claw Storm, Rampaging Strikes, Slashing Surge, Aerial Attack, Rolling Assault, Storm of Blades, Flying Kicks. Normal MAP: Flying Strafe (12 creatures), Lumbering Swings, Whirling Slashes.

## Approaches

1. **General shape for the plain family, both MAP rules (chosen).**
2. Only the two named carriers. A bespoke parser for two creatures. Rejected.
3. The full family including the riders. Three more mechanisms in one spec. Rejected.

## Design

1. **Grammar.** The `stride-strike-each` rule generalizes into a `strideStrikes` plan carrying `maxStrikes`, `mapRule` (`deferredIncrease` or `normal`), `limb`, `endsOnCritFailure` and `perStride`. It recognizes:
   - "Strides / Flies / Climbs [up to its Speed]. It can make up to N <limb> Strikes at any point during this movement, each against a different target", and "Strikes twice" and repeat phrasings ("Strides twice and makes up to two spine Strikes");
   - the deferred sentences ("doesn't increase until after all the attacks", "after Flying Fists is complete");
   - the normal sentences ("each attack takes the normal multiple attack penalty", "applies as usual").
   - Parsing is all-or-nothing (the #972 rule); the limb must be named. The "once per Stride" wording still parses with `perStride`, so Skittering Assault is unchanged.
2. **Move mode.** Stride, Fly, Climb and "Strides or Climbs" use the mover's matching Speed through the existing movement planning.
3. **Executor.** `runStrideStrikes` caps total Strikes at `maxStrikes` across the whole movement and keeps each Strike on a different creature. `deferredIncrease`: every Strike at the pre-ability MAP, MAP then rises by the number made (existing caller behavior). `normal`: each Strike at `mapIncrement` plus the Strikes already made.
4. **Vocabulary.** The summary reads "Fly and Strike up to 4 targets with fists; MAP rises after all of them", or "normal MAP".
5. **Coverage.** The plain abilities above. Whether Rolling Assault's "Strides twice" parses is the builder's finding; if not it stays unoffered.

## Error handling and edge cases

- An unrecognized sentence leaves the ability unoffered.
- Fewer reachable targets than N makes fewer Strikes; none makes the move alone, as today.
- A critical failure ends the movement only where the text says so.

## Testing

Each phrasing parses to the right count, limb and MAP rule, and an unrecognized sentence is rejected; the executor caps at N across several Strides and never hits a creature twice; deferred versus normal MAP per Strike with the caller adding the made Strikes afterwards; a Fly move uses the Fly Speed; the existing Skittering Assault tests are unchanged; the golden move audit gains the new offered abilities.

## Not included (ticketed)

- Move-plus-multi-Strike variants with riders (Flying Leap, Heads Will Roll!, Rocketing Strafe, Darting Flurry, Opportune Dodge): #1898.

## Architecture impact

None.

## Deployment impact

None.

## Left to the builder

The exact regexes and count words, how Rolling Assault's repeated Strides parse, and where the MAP variant is computed.
