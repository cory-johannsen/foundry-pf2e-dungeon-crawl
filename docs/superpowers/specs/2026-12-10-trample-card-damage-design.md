# Trample result card: per-creature damage (#1347)

Refs #1347, stays open as the tracker. Follow-up to #986 (Trample, PR #1331).

## Problem

`executeNpcTrample` (`scripts/dungeon-combat.mjs`) rolls the limb's damage once and scales it per creature by that creature's basic Reflex save, but `result.results` keeps only the outcome and text ("half damage"). The card's rider line lists no amounts.

## Approaches

1. **Show the scaled rolled damage (chosen by the owner).** Known at roll time, independent of temp HP, resistances and weaknesses, and consistent with other result cards.
2. Show HP actually lost. More informative but needs before/after HP reads and misreads temp HP and resistances.

## Design

1. **Capture.** Where the loop builds `scaled` (`damageRoll.alter(multiplier, 0)`, or the shared roll at x1), the result entry records `amount: scaled.total`; a critical success records 0. An unreadable total omits the amount and the old text stands.
2. **Formatter.** A pure `describeTrampleResult({ name, outcome, amount })` in `scripts/npc-trample.mjs` next to `trampleMultiplier`, for example "Goblin 9 damage (half, success)" or "Ogre 0 damage (none, critical success)".
3. **Card.** The rider line "trampled N: ..." uses the formatter for every victim. The "no save, resolve by hand" and failure lines are unchanged.
4. **Meaning.** The number is the scaled rolled damage, not HP lost; resistances, weaknesses and temp HP are not reflected, and the card says "damage".
5. **Where it shows.** The rider text feeds the result card and the AI Action Log. The builder confirms in `buildAiLogContext` and `templates/ai-action-log.hbs` that no template change is needed.

## Testing

The formatter for all four outcomes and a missing amount; `executeNpcTrample` records `amount` per victim with a shared base roll and a doubled one; the failed-roll path is unchanged.

## Not included

HP-lost reporting (declined by the owner).

## Architecture impact

None.

## Deployment impact

None.
