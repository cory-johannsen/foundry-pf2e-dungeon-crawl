# GM Log of Blocked and Overridden Rolls

**Issue:** #1199 — a GM-only chat log line each time a roll is blocked or overridden under human-turn action enforcement. Deferred from #1094. Related: #1198 (strict or advisory setting).

**Builds on:** `docs/superpowers/specs/2026-10-09-human-turn-action-enforcement-design.md` (#1094), `scripts/action-restriction-install.mjs` (`onPreCreate`, `bindOverrideCard`), `scripts/action-restriction.mjs` (`decideRoll`).

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose all four log events.

## Summary

The restriction gate blocks a disallowed roll and gives the GM an Allow once / Keep blocked card, but leaves no permanent record: clicking disables the buttons without recording who chose what, and an overridden roll that goes through is not marked. This adds one compact GM-only whisper per decision so the table can audit enforcement afterward.

## Intent and why

#1094 chose blocking with a per-roll override and filed this as the unselected audit option. The owner wants the whole trail: what was blocked, what the GM decided, and which roll the override let through.

## Goals, non-goals, anti-goals

- **Goals:** four log lines (blocked, override granted, override spent, kept blocked); machine-findable via a flag; never affecting a roll.
- **Non-goals:** a persistent journal or export; changes to enforcement decisions, the override card or the player whisper; AI-controlled enforcement.
- **Anti-goals:** a logging failure blocking, delaying or changing a roll; leaking log lines to players.

## Findings

`onPreCreate` already posts a player whisper and a GM override card when it blocks. The card's buttons only set or skip an allow-once flag on the restriction effect and disable themselves; nothing records the choice. `decideRoll` returns `consumeAllowOnce` for the roll an override lets through, and that branch posts nothing.

## Approaches

1. **One whisper per decision, four kinds (chosen).** A permanent record in chat.
2. Overrides only. Quieter, but the table cannot see how often enforcement fired. Rejected by the owner.
3. Update the card in place. No new lines, but the record vanishes if the card scrolls off or chat is cleared. Rejected.

## Design

1. **Shared logger.** `postRestrictionLog(kind, details)` in `scripts/action-restriction-install.mjs` (or a nearer home if the builder finds one) posts one GM-only whisper through `ChatMessage.create`, addressed to the GM users. Each message carries `flags.pf2e-dungeon-crawl.restrictionLog = { kind, actorId, ability, label, userId }` so lines can be found, filtered or cleared. Text is a plain single line with escaped names.
2. **Events.**
   - Blocked: in `onPreCreate` beside the existing posts: "<name>'s <action> was blocked (<ability>)."
   - Override granted: on the Allow once click: "GM <name> allowed one <kind> roll for <name>."
   - Override spent: in `onPreCreate` when `decideRoll` returns `consumeAllowOnce`: "<name>'s overridden <action> went through."
   - Kept blocked: on the Keep blocked click: "GM <name> kept <name>'s <action> blocked."
3. **Advisory mode (#1198).** Its GM whisper becomes a fifth `kind` through the same helper ("was allowed (advisory)"). #1198's plan and this change touch the same gate; whichever lands second adapts to the other.
4. **Unchanged.** The override card, the player whisper and every enforcement decision. The log is write-only and fail-open: a failed post is logged to the console and never affects a roll.
5. **Out of scope.** No persistent journal or export; the chat whispers are the record, and the GM can clear them like any other chat.

## Error handling and edge cases

- `ChatMessage.create` fails: console error only.
- A button clicked twice logs once (the buttons disable on the first click).
- No restricted sender, or a roll the gate does not judge: nothing is posted.

## Testing

Each of the four events posts exactly one GM-only whisper with the right flags and text; names are escaped; a failing post does not change the roll's decision; nothing posts for an unrestricted roll; double-clicking a button logs once.

## Architecture impact

None.

## Deployment impact

None. Module code only.

## Left to the builder

Where the logger lives if a nearer home exists; the exact wording of each line; how the fifth (advisory) kind is wired depending on which of #1198 and #1199 lands first.
