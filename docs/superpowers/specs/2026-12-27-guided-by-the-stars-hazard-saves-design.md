# Guided by the Stars on hazard and trap saves (#4112)

Refs #4112, #4104, #3319. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-26-trigger-timed-self-effects-design.md` (Guided by the Stars, saves only).

## What the code shows (each call site read)

- None of the four hits of the ticket's grep is an unhooked save: `scripts/combat-base-reactions.mjs:929` is the reroll helper; `:2019` is inside `rollNpcAbilitySaveDetailed` (already hooked); `scripts/combat-primitives.mjs:3088` and `scripts/combat-leaves.mjs:3998` are skill rolls. The grep missed the real ones because they roll a save as `saveStat.roll(` or `stat.roll(`.
- The unhooked save rolls are four sites in two files: `scripts/trap-combat.mjs:294` (area-trap saves, one per target) and `scripts/hazard-reaction-runtime.mjs:205`, `:467` and `:507` (hazard-reaction saves). Hazard routine-step saves (#3251) already go through `rollSaveWithReactions`.
- Guided by the Stars (free action, once per day, "You are about to attempt a skill check or saving throw") is the only feat that uses the pre-roll hook: it creates an effect before the roll. The other save rerolls (Cat's Luck, Shift Fate) run after the roll, and the `Check.roll` wrapper (`scripts/check-roll-install.mjs`) already intercepts them for any save the module is not rolling itself, trap and hazard saves included. So "other save-triggered reroll feats using the hook" is an empty set today.
- A wrapper cannot do this one: the effect must exist before the roll's context is built, so it has to be a call at each site, as the two existing funnels do.

## Design (owner approved 2026-12-27)

Route the four sites through the same hook with one small helper; no limit is documented for them.

1. A new `guidedByTheStarsForToken(origin, { actor, token }, saveSlug)` in `scripts/trigger-timed-live.mjs`: it finds the target's combatant through the token (`combatantForTokenId`, as `findSceneTokenForSpeaker` does) and calls the existing `guidedByTheStarsBeforeSave`. It never throws.
2. One line before each of the four `statistic.roll` calls (`trap-combat.mjs:294` and the three in `hazard-reaction-runtime.mjs`).
3. A hazard origin counts as hostile (my call, flagged): `applyGuidedByTheStars` requires the save's origin to be hostile to the character; a hazard has no side, so the helper passes a flag that skips that test. The feat's text has no hostility condition, so this is the module's own heuristic, not a rule.
4. No combatant, no reroll (named limit): AI control is a combatant flag, so a trap fired outside any combat does not offer it.
5. Skill checks stay out: the feat also triggers on skill checks, #3319 chose saves only, and the puzzle and skill-challenge rolls are skill rolls.

## Left out

Skill-check Guided by the Stars; a player-controlled character (still not acted for).

## Plan Task 1 (live)

Read how a hazard and a trap target resolve to a combatant in a live combat, what `areHostile` returns for a hazard combatant, and whether `trap-combat.mjs:294`'s `area.targets` carry a token id.

## Tests (live-shaped)

A live AI character with the real feat and effect, a live trap and a live hazard reaction in a combat:

- each of the four sites creates the effect before the roll and spends the day's use;
- out of combat it creates nothing;
- a player character and a character with no use left are skipped;
- a second save the same day does not re-apply it;
- a throw in the helper does not stop the save.

## Architecture impact

None expected (one new function in an existing module).

## Deployment impact

World reload (module code under `scripts/`).
