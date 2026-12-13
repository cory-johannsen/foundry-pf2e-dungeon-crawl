# Grit and Tenacity (#2289)

Refs #2289, stays open as the tracker. Left out of #1880 (`docs/superpowers/specs/2026-12-12-gunslinger-triggered-feats-design.md`). Text is from pf2e 8.7.2 (Gunslinger feats).

**Builds on:** the save reaction framework (`scripts/npc-reactions-saves.mjs`: the save-failed trigger, `REROLL_DEF_IDS`, the `deps.reroll` hook Cat's Luck uses, `scripts/reaction-intercept.mjs`), delivered by #960 and #1035, and the per-feat-item flag from #1872.

## Problem

Grit and Tenacity (Gunslinger, level 8, reaction; fortune; once per hour): "Trigger: you fail a Fortitude or Will save. You call upon deep reserves of toughness and mental fortitude to power through an otherwise debilitating effect. Reroll the triggering save with a +2 circumstance bonus; you must use the second result." Unlike Cat's Luck, the second result is mandatory, not the better of the two. The module has no entry for it.

## Approaches

1. **Reuse the after-the-fact reroll path with a mandatory-second-result adjuster (chosen).**
2. Reuse Cat's Luck's keep-the-better adjuster. Wrong: the text forces the second result. Rejected.

## Design

1. **The entry.** A reviewed reaction pinned by name and description hash; a changed text disables it. A class feat, so the registry lookup uses the per-feat-item flag. The hybrid decision applies: the AI decides, a player Gunslinger gets the Use/Decline card.
2. **The trigger.** The save-failed trigger, restricted to Fortitude and Will. A critical failure counts as a failure. The Gunslinger spends its reaction.
3. **The reroll.** Through the existing `deps.reroll` path, with a +2 circumstance bonus. A new `adjustGritAndTenacity` returns the second outcome unconditionally (even when worse), with a note naming both results. The id joins `REROLL_DEF_IDS`.
4. **Once per hour.** A frequency flag on the feat records the use and expires after one hour of world time, using the module's existing frequency tracking; the plan confirms how it is stored.
5. **When the AI uses it.** Whenever a Fortitude or Will save failed and the reaction is free, since a +2 reroll is better than the failed roll in expectation.
6. **Display.** The card names the save, the original roll, the reroll with the +2 and the result applied.
7. **Left out.** Saves the module does not see (a player's sheet-rolled save outside the intercept path); the plan confirms how a player Gunslinger's saves arrive.

## Owner-review points

The second result is mandatory, so the reaction can make a save worse; the AI rule in point 5 is this spec's call.

## Testing

Offered on a failed or critically failed Fortitude or Will save and not on Reflex or a success; the reroll carries +2 circumstance; the second result is used even when worse; the reaction is spent; a second use within an hour is refused and one an hour later is allowed. A changed text disables the entry. Fixtures carry the live shape of save events, reaction state and frequency flags as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
