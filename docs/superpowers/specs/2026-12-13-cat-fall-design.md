# Cat Fall (#2592)

Refs #2592, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/skill/level-1/cat-fall.json`, general and skill feat, level 1, passive; prerequisite trained in Acrobatics; no rule elements). Character: Badoink Kizzler.

**Builds on:** the module's fall code (`scripts/area-move.mjs` `fallDamage`, `resolveForcedMoveHazards`; the carry-release fall of #1868 in `scripts/dungeon-strike-riders.mjs`; `applyFall` in `scripts/dungeon-combat.mjs`) and #2220's water landing (`docs/superpowers/specs/2026-12-13-carry-landing-rules-design.md`).

## Problem

Cat Fall: "Your catlike aerial acrobatics allow you to cushion your falls. Treat falls as 10 feet shorter. If you're an expert in Acrobatics, treat falls as 25 feet shorter and 50 feet if you're a master. If you're legendary in Acrobatics, you always land on your feet and don't take damage, regardless of the distance of the fall." pf2e applies nothing, and `fallDamage(feet)` has no notion of the faller.

## Approaches

One sensible way: an optional reduction on `fallDamage`, supplied by the caller that applies the fall. Every module fall already goes through it.

## Design

1. **The entry.** A reviewed passive feat pinned by name and description hash; a changed text disables it. A general and skill feat, so the registry lookup uses the per-feat-item flag. A rider, so it has no cost.
2. **Where it applies.** `fallDamage(feet)` is pure and has no actor, so it gains an optional reduction argument. The caller that applies the fall (a forced move off a drop-off, a carried creature released from height, the fall callers in `dungeon-combat.mjs` and `dungeon-strike-riders.mjs`) reads the target actor and passes the Cat Fall reduction.
3. **The reduction.** The effective distance is the distance fallen minus the reduction, never below 0, before the existing half-the-distance rule: trained in Acrobatics (the prerequisite) 10 feet; expert 25; master 50; legendary: the creature always lands on its feet, takes no damage and is not knocked Prone, whatever the distance. The rank is read from the actor's Acrobatics skill. The existing 5-foot threshold applies to the effective distance, so a 10-foot fall at the trained rank deals nothing.
4. **Stacking.** A water landing that softens a fall by 20 feet (#2220) and Cat Fall add together before the halving. Other reductions are untouched.
5. **Prone.** A creature that takes no damage from the shortened fall is not knocked Prone, matching the existing rule that Prone follows damage.
6. **Display.** The existing fall note names the distance, and a Cat Fall note names the reduction, such as "falls 30 ft, treated as 20 ft by Cat Fall".
7. **Left out.** Falls the module never resolves, such as a player's own voluntary jump, which the table handles.

## Owner-review points

The Acrobatics rank is read from the actor's skill; the plan checks its live shape (a rank number from 0 to 4 on `actor.skills.acrobatics`). The plan confirms every call site of `fallDamage` can pass the target actor.

## Testing

Trained: a 15-foot fall is treated as 5 feet and deals nothing; a 30-foot fall is treated as 20 feet and deals 10 damage and Prone. Expert and master use 25 and 50 feet. Legendary takes no damage and is not Prone at any distance. A creature without the feat is unaffected. A water landing and Cat Fall stack before the halving. A changed text disables the entry. Fixtures carry the live shape of the skill rank and the fall call paths as well as the compendium shape, and `fallDamage` keeps its existing results with no reduction.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
