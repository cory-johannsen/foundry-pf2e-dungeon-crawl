# NPC Save Abilities: Locked Frightened and a Misfortune Reveal Reaction (Unveil Secret)

**Issue:** #1612 — Unveil Secret (Whisper Dragon, Adult and Ancient, each with a Spellcaster variant): a failure gives Frightened 1 that cannot be reduced for 1 minute or until the secret is revealed, plus a dragon reaction that makes the target roll twice and take the lower result. Capability follow-up from #1352 (batch of #988); umbrella #1613.

**Builds on:** #1034 and #1035 (`scripts/check-roll-intercept.mjs`, `scripts/check-roll-install.mjs`: the `Check.roll` wrapper that holds a roll for a reaction decision and can roll twice and pick one), `scripts/reaction-intercept.mjs`, #931 (reaction economy, `reactionUsed`), #935 golden audit (`tests/fixtures/npc-save-ability-audit.json`), `scripts/npc-ability-overrides.mjs` (`verifiedText`).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; a reveal prompt with an AI policy).

## Summary

Unveil Secret (two actions): "The dragon delves into the mind of a creature within 60 feet ... unless they succeed [at a Will save, DC 30 or 37]. The target becomes Frightened 1 and can't reduce their frightened condition for 1 minute or until the dragon reveals the secret. As a reaction when the affected creature attempts a check, the dragon can reveal their secret to discomfit them, requiring them to roll twice and take the lower result; this is a misfortune effect." The four audit rows are `reportOnly` (`unparsedInline`).

## Investigation findings

- PF2e lowers Frightened at the end of each of the creature's turns; the module has no way to stop that for one condition.
- The module has no hook on a creature's check attempt except the `Check.roll` wrapper from #1034 and #1035, which already holds a roll for a reaction decision, rolls twice and picks a winner, and has a hold timeout (3 seconds today). The reveal is a misfortune roll that fits it.

## Goals, non-goals, anti-goals

- **Goals:** automate the save, the locked Frightened, and the reveal reaction through the existing wrapper.
- **Non-goals:** a new check-interception mechanism; blocking removal of Frightened by other means.
- **Anti-goals:** revealing the secret on a trivial check; a reveal that costs no reaction; a lock that outlives the effect.

## Approaches

- **A. A reveal prompt to the dragon's controller, with an AI policy (chosen).** A Reveal or Hold prompt per check; the AI dragon reveals on the first attack roll or save.
- **B. Reveal automatically on the creature's first check.** Simpler, but removes the "can" choice and wastes the reveal on a trivial check. Rejected by the owner.

## Design

1. **Overrides.** The four Whisper Dragon rows get an override entry with `verifiedText`, replacing `reportOnly`. Two actions, within 60 feet, Will DC 30 or 37 from each dragon's text. Success and critical success: nothing. Failure or critical failure: Frightened 1 plus the secret effect.
2. **The secret effect.** A module-built effect "Unveil Secret" on the target, 1 minute, flagged with the source dragon and the locked condition `frightened`. It ends when the dragon reveals the secret or after 1 minute.
3. **Locked Frightened.** A `preUpdateItem` handler blocks any reduction of the target's Frightened value while a live Unveil Secret effect names it, including PF2e's own end-of-turn reduction and manual reductions. Raising it is allowed. The GM can still delete the effect item to end the lock.
4. **The reveal reaction.** The `Check.roll` wrapper gains a reveal decider. When an affected creature attempts any check, the dragon's controller gets a Reveal or Hold prompt. On Reveal, the check is rolled twice and the lower result kept (misfortune), and the secret effect ends, lifting the Frightened lock.
5. **Reaction economy.** The reveal spends the dragon's reaction through #931's `reactionUsed`; a dragon with no unused reaction cannot reveal.
6. **AI policy.** An AI-run dragon reveals on the creature's first attack roll or saving throw; other checks (such as Perception) are held.
7. **Timeout and fallback.** The prompt uses the wrapper's hold timeout; a timeout counts as Hold. Where the wrapper is not installed (an unverified PF2e version), the controller gets a chat note and applies the effect by hand.
8. **Player rolls.** A player's check rolls on their own client, so the decider stays read-only there and the commit is relayed to the active GM, as #1035 does.

## Specifier's calls (marked for owner review)

- Only reductions of Frightened are blocked, not removal by a counteract or a spell.
- The AI reveals on the first attack roll or save, never on skill or Perception checks.
- The reveal needs an unused reaction.

## Testing

- The four rows resolve to the override with their own DCs; the #935 audit fixture changes only for these rows (regenerated).
- A failure creates Frightened 1 plus the secret effect; a success creates neither.
- Reductions are blocked while the effect lives; raising is allowed; reductions resume after the effect ends.
- Reveal rolls twice and keeps the lower, ends the effect, and spends the reaction.
- Hold or a timeout leaves the roll and the effect unchanged; a dragon with no reaction cannot reveal.
- The AI policy reveals on the first attack or save and holds on other checks.
- The 1-minute expiry ends the effect.
- Existing #1034 and #1035 tests still pass.

## Architecture impact

None expected. If a new import edge appears, run the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

How the reveal decider plugs into the wrapper; the prompt layout and wording; how the lock handler identifies the effect on the condition's actor.
