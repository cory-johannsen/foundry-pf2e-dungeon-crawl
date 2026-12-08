# Automate Stunning Blows (Monk Flurry of Blows Stun)

**Issue:** #1751 — automate the Monk feat Stunning Blows (the Remaster name for Stunning Fist), for human players and AI-controlled Monks.

**Builds on:** #1718 (`docs/superpowers/specs/2026-12-07-flurry-of-blows-automation-design.md`; `scripts/flurry-of-blows.mjs`, `scripts/flurry-of-blows-logic.mjs`), `rollSaveWithReactions` and `applyConditionWithReactions` in `scripts/dungeon-combat.mjs`, `classDcOf` in `scripts/feat-action-sequences.mjs`.

**Follow-ups (out of scope):** #1754 (Stunning Blows applies to Triangle Shot, blocked on this ticket), #1720 (Flurry against two targets).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; the feat's own toggle for players, AI Monks always try, Triangle Shot as a follow-up).

## Summary

Stunning Blows (Monk 2, passive): "When you target the same creature with two Strikes from your Flurry of Blows, you can try to stun the creature. If either Strike hits and deals damage, the target must succeed at a Fortitude save against your class DC or be Stunned 1 (or Stunned 3 on a critical failure). This is an incapacitation effect." After a Flurry whose Strikes landed, the module rolls the save and applies the condition.

## Investigation findings

- The pf2e feat item carries a toggleable roll option (`stunning-blows`, domain `damage`) and a note on Strike damage. The system rolls no save and applies no condition.
- #1718's Flurry rolls both Strikes at one targeted creature and posts one combined damage message; it is the natural hook.
- `rollSaveWithReactions` rolls a target's save against a DC and runs the save reactions; pf2e's own `Check#roll` applies the incapacitation trait from roll options.
- The Monk's class DC is read by `classDcOf` (highest class DC).
- The feat text and the pf2e effect (success and critical success: unaffected) are as in the summary.

## Goals, non-goals, anti-goals

- **Goals:** a Flurry with Stunning Blows on rolls the save and applies the condition once, with the incapacitation rule, and reports it.
- **Non-goals:** Triangle Shot (#1754); Stunning Finisher and other stun feats; the two-target Flurry (#1720).
- **Anti-goals:** a new toggle UI; a prompt on every Flurry; applying the stun when no damage was dealt.

## Approaches

- **A. The feat's own toggle for players (chosen).** The existing system control; no new UI; the "you can try" choice is made in advance.
- **B. Always on when the feat is present.** Removes the player's choice. Rejected.
- **C. A prompt after each Flurry.** A dialog on every Flurry slows it. Rejected.

## Design

1. **Players.** When a Monk's Flurry (#1718) resolves and the actor's `stunning-blows` toggle is on, the module checks the stun. Toggle off, or no feat: nothing changes.
2. **AI Monks.** An AI-controlled Monk with the feat is treated as having the toggle on, so it always tries.
3. **Same creature.** Flurry's two Strikes target one creature here. If #1720 later splits them, Stunning Blows does not fire for split Strikes.
4. **Condition.** Either Strike hit and dealt damage; a hit whose damage is reduced to 0 by resistance or immunity does not count.
5. **Save.** The target rolls Fortitude against the Monk's class DC through `rollSaveWithReactions`, carrying the incapacitation trait so pf2e's incapacitation rule applies to higher-level targets.
6. **Result.** Critical success or success: unaffected. Failure: Stunned 1. Critical failure: Stunned 3, applied through `applyConditionWithReactions`, so immunities and reactions apply.
7. **Report.** One chat line with the save result, the DC and the outcome.
8. **Once per Flurry.** The check runs once, after the combined damage lands.

## Error handling

No step throws into the Flurry flow; a failure logs once with the `MODULE_ID` prefix and the Flurry still resolves. A target that is gone or defeated after damage skips the save.

## Testing

- Pure logic: toggle and feat gating, the "deals damage" test (including a fully resisted hit), degree to condition mapping, class DC selection.
- Flurry integration: both Strikes miss (no save), one hits for 0 after resistance (no save), one hits (save rolled once), toggle off (no save), AI Monk with the feat (save rolled).
- Incapacitation: a higher-level target improves its save by one degree per the pf2e rule.
- Live check before closing: a Monk with the toggle on stuns an ogre on a failed save; with the toggle off nothing happens; an incapacitation-immune or higher-level target behaves per the rule. The ticket goes to `verification` after merge.

## Architecture impact

A new `scripts/stunning-blows.mjs`, called from `scripts/flurry-of-blows.mjs` and the AI Flurry path. The plan runs `update-architecture-docs` and refreshes `docs/architecture.md`.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`.

## Specifier's calls (marked for owner review)

- "Deals damage" means the applied damage after resistances is greater than 0.
- The AI always tries when it has the feat.
- The class DC is the highest class DC.

## Left to the builder

How to read the toggle (`actor.rollOptions` or the item's rule option); how to get the applied damage from the combined roll; how pf2e 8.7.2 applies the incapacitation level comparison (unverified here); message strings.
