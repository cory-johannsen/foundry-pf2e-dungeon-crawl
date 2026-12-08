# Remaining-Air Counter and Chat Line (#1202)

**Issue:** #1202 — a player-facing display of the rounds of air left for a breath-holding character. Deferred from #1095. Related: #1201 (submerged Regions), #1709 (the aura overlay pattern).

**Builds on:** `docs/superpowers/specs/2026-10-09-complete-drowning-rules-design.md` (#1095), `scripts/save-outcome-effects.mjs` (`Effect: Remaining Air` with a counter badge), `scripts/breath-hooks.mjs`, `scripts/aura-overlay.mjs` (the per-client overlay on `refreshToken`).

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose both a token counter and a chat line.

## Summary

#1095 tracks remaining air as the system's `Effect: Remaining Air` with a counter badge (`system.badge`, value over max), counted down at the end of each turn and on critical events. Players do not otherwise see it at a glance. This adds a small air number beside the token and a chat line when the count drops.

## Intent and why

So players do not depend on the GM reading the effect to know how long their character can hold its breath.

## Goals, non-goals, anti-goals

- **Goals:** an always-visible air counter on the token; a short chat line when air drops; one setting to turn both off.
- **Non-goals:** changes to #1095's air rules; a GM context menu; a Foundry resource bar; a sheet or HUD panel.
- **Anti-goals:** showing a counter on a token a player cannot see; spamming chat on creation, reset or a drop to 0.

## Findings

The air effect is created with `system.badge = { type: "counter", value, max }` (`ensureRemainingAir`) and updated through `system.badge.value` (`breath-hooks.mjs`, `save-outcome-hooks.mjs`). The module already draws per-client token visuals on `refreshToken` (`aura-overlay.mjs`, `curse.mjs`, `flanking-indicator.mjs`).

## Approaches

1. **Token counter plus chat line (chosen).** Always visible, and a prompt when it changes.
2. Chat only. Smallest, but the count scrolls away. Rejected by the owner.
3. Token counter only. Always visible but no prompt on change. Rejected by the owner.

## Design

1. **Token counter.** A small air number beside the token, drawn by a per-client overlay on `refreshToken`, reading the effect's badge value over max. Visible to the owner and the GM always, and to everyone else only while the token is visible to them. Normal text, amber at 2 rounds or fewer, a red "0" while suffocating. Removed when the effect goes.
2. **Refresh.** Creating, updating (badge change) or deleting the effect redraws the counter, in addition to the normal token refresh. No polling.
3. **Chat line.** When the badge value drops, the active GM client posts a short public line, "<name> has N rounds of air left". It posts on any drop except to 0, where #1095's suffocation messages take over. Drops within about 400 ms are coalesced into one line. Nothing posts on creation, a reset to full or an increase.
4. **Setting.** A world setting "Show air counters", on by default, controls both the overlay and the chat line.

## Error handling and edge cases

- A missing or odd badge draws nothing and posts nothing.
- A token with no effect draws nothing.
- A GM-less client posts no chat line (the overlay is per client and still draws).

## Testing

A pure function maps an effect to a label and style; the reader tolerates a missing or odd badge; the chat decision fires on a drop but not on creation, a reset, a drop to 0 or an increase; coalescing; the setting off disables both; the overlay draws for the owner and GM but not for a token the player cannot see.

## Architecture impact

A new file, so `docs/architecture.md` needs a refresh in the same merge.

## Deployment impact

None.

## Left to the builder

The file name and the exact placement and styling of the label; the chat line wording.
