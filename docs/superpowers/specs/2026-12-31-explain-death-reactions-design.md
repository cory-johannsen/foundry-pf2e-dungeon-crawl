# A read-only `explainDeathReactions` testing API (#4514)

Refs #4514, #4512, #4431, #2970. Stays open as the tracker.

## Intent

When a `died` or `reducedToZero` reaction does not fire, nothing shows why (#4431 item 8: Thus Always to Tyrants silent live after a burst kill, while Soul Feast fires). The verifier needs the failing gate read on the real combatants. Worker-1 proposed the hook; the owner approved this design on 2026-12-31.

## Finding

`collectOtherDeathReactionOptions` (`scripts/combat-leaves-2.mjs` ~1813) runs its gates inline and skips with a bare `continue`. Two more things can silence a reaction after it returns:

- `runOtherDeathReactions` (`combat-death-and-movement.mjs` ~637) returns early when `otherDeathHandled` already holds `combat:subject:round:trigger`; the key is added as soon as any option exists.
- The free-ability executors in `npc-trigger-abilities.mjs` return `{ performed: false }` when `frequencySpent(item, entry)` or the reactor or target is no longer live (`executeKillAura` is one of them).

## Design

1. **Hook.** `module.api.explainDeathReactions({ combatId?, subjectId, killerId?, trigger? })`, registered by one line in `module.mjs` beside `explainNpcAbilityGates`. `trigger` is `"died"` or `"reducedToZero"`; omitted, both print. Plain JSON, no writes. It never calls `takeDamageSource`, so a pending killer note is not consumed. The killer is the `killerId` parameter (a combatant id); omitted, the printout says `killer: unknown` and `killedByReactor` is reported as unknown, not guessed. Mirroring production, the killer applies only to the `died` trigger.
2. **One evaluator, no drift.** The loop body of `collectOtherDeathReactionOptions` is split into a pure evaluator returning one verdict per reactor and trigger row: `{ reactor, ability, offered, firstFailingGate, facts }`. The collector keeps its exact behaviour and returns the offered rows (`takeDamageSource` stays in the collector). The hook calls the same evaluator. A test pins that the collector's options equal the evaluator's offered rows. A not-offered row with no named gate prints `unexplained:` (the #2970 rule).
3. **Gates, in the live order, each named with its measured facts:** reactor defeated, no token or no actor; not `agentControlled`; reaction already spent (ignored for free rows); the row's `self` relation against the subject; `subjectMatches`, naming the failing clause (`relation`, `killedByReactor`, `levelAtLeast`, `levelAtLeastReactor`, `wasLiving`, `within`, `perception`); the kind-specific check, including the trigger-table match (item name, description hash, entry trigger).
4. **Post-collector rows, labelled `executor:`** and read-only: the `otherDeathHandled` key for this round (a read-only accessor over the existing set), `frequencySpent` (exported for this, no behaviour change) and the reactor's liveness. These are reported as facts about what the live run would do next, not as collector gates.
5. **Facts reported** per row: killedByReactor, sameSide, subject and reactor levels, agentControlled, distance and line of sight, trigger-table match, frequency.
6. **Tests first, live shape.** Fixtures use segment or shared actor ids, Set-valued traits and combatants with flags, plus the compendium shape where code branches. Tests: the evaluator equals the collector; one failing gate per kind (agentControlled, `killedByReactor`, level, table hash mismatch, frequency spent, handled key); the call changes no state (no flags, chat or combatant updates, and the killer note survives).

## Approaches

- **Shared evaluator (chosen).** The printout cannot disagree with production.
- Re-implement the gates in the new file: rejected; it drifts.

## Non-goals

No change to which reactions fire. No write path. Reactions of the reactor's own `reducedToZero` (`collectDeathReactionOptions`) are out of scope unless the planner finds they share the evaluator cheaply.

## Architecture impact

New leaf `scripts/explain-death-reactions.mjs`; `combat-leaves-2.mjs` gains the evaluator; `module.mjs` imports the hook. `docs/architecture.md` prose and the `GROUPS` list gain the file. `dungeon-combat.mjs` is untouched.

## Deployment impact

`scripts/` changes are installed module code, so the release job assigns a version. No container restart.
