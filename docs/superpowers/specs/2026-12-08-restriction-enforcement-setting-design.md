# Strict or Warn-Only Restriction Enforcement

**Issue:** #1198 — a world setting that switches human-turn action enforcement between blocking and warn-only. Deferred from #1094. Related: #1199 (GM-chat enforcement log), #987.

**Builds on:** `docs/superpowers/specs/2026-10-09-human-turn-action-enforcement-design.md` (#1094), `scripts/action-restriction-install.mjs` (`createRestrictionHandlers`, `onPreCreate`), `scripts/action-restriction.mjs` (`decideRoll`, `classifyRoll`).

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose both whispers (player and GM) for advisory mode.

## Summary

#1094 cancels disallowed rolls on a restricted human-driven turn and offers the GM a per-roll override. This adds a world setting letting the table choose **Strict (block)** or **Advisory (warn only)**. Strict is the default, so existing tables see no change.

## Intent and why

Some tables want the module to flag a restricted character's disallowed roll without refusing it, so the GM stays the judge. #1094 chose blocking and filed this as the unselected option.

## Goals, non-goals, anti-goals

- **Goals:** one world setting; advisory mode lets the roll through and tells both the player and the GM.
- **Non-goals:** a GM-chat log of blocked and overridden rolls (#1199); changes to AI-controlled enforcement; changes to the wasted-action pips (the Automated Action Tracker shows them and nothing blocks them).
- **Anti-goals:** loosening enforcement by accident; an unreadable setting disabling the gate.

## Findings

The gate is `onPreCreate` in `action-restriction-install.mjs`. When `decideRoll` says block, it posts a player whisper and a GM override card and returns `false` to cancel the message. The escape save is handled separately in `onCreate`. Every handler is fail-open on exceptions.

## Approaches

1. **Both whispers (chosen).** The roll goes through; the player is told why it is off-rule, the GM is told it happened.
2. Player warning only. Quieter, but the GM loses sight of an advisory table's rule-breaking. Rejected by the owner.
3. Silent allow. That is "off", not "advisory".

## Design

1. **Setting.** World setting `restrictionEnforcement`, choices `block` (default, "Strict (block)") and `warn` ("Advisory (warn only)"), registered with the other settings in `module.mjs`. It is read live on each roll, so no reload is needed. Any unreadable or unknown value is treated as `block`.
2. **Gate.** `decideRoll` is unchanged. In `onPreCreate`, when the decision is block:
   - `block` mode: unchanged (cancel, player whisper, GM override card).
   - `warn` mode: the handler returns nothing, so the roll goes through, and two whispers post. The player gets "<ability> restricts you to <permitted>; this roll was allowed because the table is set to advisory." The GM gets "<name> rolled <action> while restricted by <ability>", with no buttons.
3. **Unchanged.** A successful escape save still ends the restriction in both modes; allow-once handling is untouched (nothing is blocked in advisory mode, so nothing needs overriding); fail-open on any exception.

## Error handling and edge cases

- Setting missing, wrong type or unknown value: strict.
- A whisper that fails to post is logged and never blocks the roll.
- The setting changing mid-turn takes effect on the next roll.

## Testing

Advisory mode returns nothing from `onPreCreate` and posts exactly the player and GM whispers with no override buttons. Strict mode behaves as before. Missing or unknown values fall back to strict. The escape save clears the restriction in advisory mode. A roll that is not disallowed posts nothing in either mode.

## Architecture impact

None. No file's imports change.

## Deployment impact

None. Module code only.

## Left to the builder

The exact setting label and hint text; whether the mode reader lives in `action-restriction-install.mjs` or beside the other setting helpers.
