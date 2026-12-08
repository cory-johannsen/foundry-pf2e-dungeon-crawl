# Automate Monk Flurry of Blows (Players and AI)

**Issue:** #1718 — automate the Monk's Flurry of Blows for human-controlled players, in the way Defensive Advance (#1278) is automated, and for AI-controlled Monks.

**Builds on:** #1278 (`docs/superpowers/specs/2026-11-09-defensive-advance-player-automation-design.md`; `scripts/defensive-advance.mjs`, `scripts/defensive-advance-logic.mjs`), #1281 (`docs/superpowers/specs/2026-11-09-vicious-swing-player-automation-design.md`), #978 (`executeMultiStrikeVariant` in `scripts/dungeon-combat.mjs`), #910 (AI feat-action grammar, `scripts/feat-action-shapes.mjs`).

**Follow-up (out of scope):** #1720, Flurry of Blows against two different targets, blocked on this ticket.

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session). The owner chose both players and AI Monks, and one targeted token for the two Strikes.

## Summary

Flurry of Blows (Monk flourish, 1 action): "Make two unarmed Strikes. If both hit the same creature, combine their damage for the purpose of resistances and weaknesses. Apply your multiple attack penalty to the Strikes normally. As a flourish ability, you can use Flurry of Blows only once per turn." For a human player the module rolls both Strikes when the feat card is used; for an AI-controlled Monk it offers Flurry as a candidate.

## Investigation findings

- The module has no Flurry handling. The AI feat-action audit (`tests/fixtures/targeted-feat-action-audit.json`) records Flurry of Blows (action and class feature) as `notOffered`: "no 'Choose a target within N feet.' sentence".
- The installed tracker (`pf2e-auto-action-tracker` 0.19.1) already has a `flurry-of-blows` library entry: Strike children, one to two occurrences, modifiers `combineDamage` and `manualFinish`. So the action cost needs no corrective log edit, unlike Vicious Swing.
- Defensive Advance (#1278) is the pattern: detect the feat card on the author's client, roll through the system so the existing hooks apply damage once (`handleManualStrikeDamage`).
- `executeMultiStrikeVariant` (#978) already rolls N Strikes at the current MAP for AI, but applies damage per Strike.
- What the pf2e system itself automates for Flurry is unverified here (no system source locally); the builder or ops-verifier confirms it in a live world.

## Goals, non-goals, anti-goals

- **Goals:** a player's Flurry rolls both Strikes and applies combined damage correctly; an AI Monk can choose Flurry; one action is charged; MAP is right.
- **Non-goals:** two different targets (#1720); feats that trigger on "when you use Flurry of Blows"; Stunning Fist changes (the system handles them on the Strikes); other flourish feats.
- **Anti-goals:** applying resistance twice to one creature; charging extra actions; a second flourish in one turn.

## Approaches

- **A. One targeted token, both Strikes at it (chosen).** Mirrors #1278 and #1281.
- **B. Two targeted tokens.** Foundry's target set has no order, so which Strike goes where would be a guess. Deferred to #1720.

## Design

### Player (human-controlled Monk)

1. **Detect.** On the author's own client, a Flurry of Blows feat card from the current, non-`agentControlled`, non-defeated combatant of a started module combat.
2. **Target.** Exactly one targeted token that is hostile, in combat, not defeated and not self; otherwise a local notice and nothing is rolled.
3. **Strike selection.** The highest-modifier ready unarmed melee Strike in reach; none gives a notice.
4. **Roll.** Two Strikes through the pf2e pipeline, the first at the current MAP step and the second at the next; both count toward later MAP.
5. **Damage.** Each hit rolls damage through the player's own chat message so `handleManualStrikeDamage` applies it once (Shield Block, critical deck). When both hit the same creature the two damages are combined for resistances and weaknesses, so resistance is subtracted once from the total; the plan determines the mechanism and must not apply resistance twice.
6. **Flourish limit.** A second flourish in the same turn is refused with a notice, using a shared flourish limit if one exists.
7. **Action cost.** Charged by the tracker's own entry; nothing to fix.

### AI-controlled Monk

- The AI feat-action grammar learns "Make two unarmed Strikes", so Flurry of Blows is offered as a candidate when an unarmed Strike is ready and in reach.
- It runs through `executeMultiStrikeVariant` (both Strikes at one target, current MAP, no extra penalty), subject to the same flourish limit.
- The same combined-damage rule applies. The builder confirms the executor can defer damage so it is combined, and raises it if the executor needs a change.

## Error handling

No step throws into the hook; failures log once with the `MODULE_ID` prefix and leave the player able to finish by hand. If the first Strike defeats the target, the second is not rolled.

## Testing

- Pure logic: feat-card predicate, target validation, unarmed Strike selection and reach, MAP variant indices, flourish limit, combined-damage resistance (one subtraction on the total, not two).
- AI: the grammar offers Flurry for a Monk with an unarmed Strike and not without one; the audit fixture changes from `notOffered`.
- Contract guard: a pinned fixture asserting the tracker still has the `flurry-of-blows` entry.
- Live check before closing: a Monk uses Flurry against a target in reach, one out of reach, and with a prior attack. Pass: one action charged, MAP correct on both Strikes, one combined resistance. The ticket goes to `verification` after merge.

## Architecture impact

New `scripts/flurry-of-blows.mjs` and `scripts/flurry-of-blows-logic.mjs`, imported from `scripts/module.mjs`, plus a small grammar change in `scripts/feat-action-shapes.mjs`. The plan runs `update-architecture-docs` and refreshes `docs/architecture.md`.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`.

## Specifier's calls (marked for owner review)

- Both Strikes are at one target, one MAP step apart, with no extra penalty.
- The Strike is the one the player would pick by hand (highest modifier), not a chooser.
- The AI side only offers Flurry when an unarmed Strike is ready and in reach.
- Riders triggered by Flurry (pinning projectiles and similar) are out of scope.

## Left to the builder

File layout; message strings; how combined damage is applied; whether a shared flourish limit already exists.
