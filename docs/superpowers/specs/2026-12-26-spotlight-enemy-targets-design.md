# Theater Phantasm's Spotlight can target enemies (#2726)

Refs #2726, #2271, #1762, #1759. Date 2026-12-26.

## Rules text

Theater Phantasm, Spotlight (`blood-lords-bestiary`, pf2e 8.7.2; emotion, light, occult; free action; once per round): "The phantasm designates a target other than itself within 50 feet with a subtle spotlight, giving the target a +2 status bonus to Performance checks and resistance 10 to mental damage for 1 minute. If it uses this ability again on a new target, the former creature loses its spotlight." Any creature except the phantasm is a legal target, so enemies are legal. (The ticket's "blindheim" is a slip: the blindheim's own Spotlight is a different light-and-save ability with its own table.)

## What exists today

The row `ally-single|spotlight-theater-phantasm` has `targetFilter: "creature"`, 50 ft and `replacesPrevious`. The target pool is built by `resolveAllyBuffTargets` (`scripts/combat-leaves-3.mjs`) from `combatantAllies`, so opponents never appear. The area entries already have the pattern: a reviewed `audience: "all"` (#1762, Scraping Clamor) adds the standing opponents to the pool.

## Design

1. **`audience: "all"` on single-ally entries**, mirroring the area key. The validator accepts `"all"` only on a single entry whose text allows any creature; absent means allies only, as today. `resolveAllyBuffTargets` adds the standing opponents (not unconscious or dying) to the pool for such an entry. Range, line of sight, the emotion and mental immunity check (`immuneTraitsOf`) and "already has the effect" apply to them as to allies.
2. **The self exclusion stays**: the text says "other than itself" and the row has no `includeSelf`.
3. **The Spotlight row gets `audience: "all"`**, and its reviewer note drops the "owner-review point" sentence.
4. **The AI (my call, flagged for the owner):** a vocabulary candidate whose target is an opponent is tagged `hostileTarget: true`. A pure benefit (+2 Performance, resistance 10) on an enemy can only hurt the AI, so the scorer never picks a `hostileTarget` buff. The candidate is legal and visible but not chosen; a creature with only enemies in range spends no action. The text gives the AI no reason to buff an enemy, so the machinery is made ready without inventing one. Plan Task 1 checks whether anything else lists the vocabulary (a GM panel) so enemy targets help a GM-run phantasm.
5. **`replacesPrevious`** works unchanged: an earlier spotlight on an ally or an enemy ends when a new target is chosen.

## Left out

AI heuristics that would make buffing an enemy worthwhile (the text gives none), and the passive Spotlight of the Clockwork Handler.

## Tests (live-shaped)

An unlinked Theater Phantasm with its real item, one ally and one enemy within 50 ft:

- the vocabulary lists both, the enemy tagged `hostileTarget`;
- the AI scorer does not pick the enemy;
- the executor applies the effect to an enemy when forced (the GM path);
- a second use on a new target removes the old one, whichever side;
- an enemy out of range or out of line of sight is not listed;
- a creature immune to emotion is skipped;
- the existing ally-only single entries behave exactly as before.

## Architecture impact

None (edits to existing files).

## Deployment impact

World reload (module code under `scripts/`, `data/`).
