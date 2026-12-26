# Dance of Death: Report Each Dancing Stride's Result Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI creature compelled to dance gets one GM whisper per turn saying what each of its dancing Strides did ("Goblin Warrior is dancing (3 actions): Stride 1 moved; Stride 2 already adjacent to Orc Brute; Stride 3 no route to Orc Brute"), instead of nothing; spending actions is unchanged.

**Architecture:** `spendDancingActions` (`scripts/forced-actions.mjs` ~201) records a result for every action it spends (the string `stepToward` returns, a caught throw, and the two silent skips) and posts one report through the existing `deps.whisper(key, data)` for an AI creature; the words live in `lang/en.json`. The player card branch is untouched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-dancing-stride-report-design.md` (Refs #3701, #3450, #3710).

**Depends on:** nothing unmerged. #3710 (charge-on-refusal) is a different path (`applyAgentDecision`) and is not touched.

## Global Constraints

- **Results (seven, plus the failure and two skips):** `moved`, `disrupted` (a reaction stopped it), `already-there`, `no-speed`, `no-route`, `blocked` (the strings `stepToward` returns; `no-closer` is never asked for by this call), `failed` (the call threw), and the silent skips `no-land-speed` (`maxFeet` is 0) and `no-opponent` (`nearestOpponent` is null). One result is recorded per spent action, in order.
- **One report, AI creatures only:** a single `deps.whisper("PF2EDC.Dungeon.Trap.Reaction.DancingReport", { name, count, results })` per dancing creature per turn, after the loop and before the turn-state write; `name` is the combatant's name, `count` the number of spent actions (the "(3 actions)"), `results` the localized joined string. Identical consecutive results are folded ("Strides 2 and 3: blocked"). The line names the foe the loop chose (`nearest.combatant.name`) in the `already-there`, `no-route`, `blocked` and `moved` words. A player character keeps only the existing `DancingCard`; no report.
- **Unchanged:** `spent`, `used`, `actionsRemaining`, the stamp, the reaction lock and the return value `{ spent, damaged: false }` are exactly as today in every case; the refused Stride is still charged (dancing is a move action that allows a Stride); nothing is retried. Per-turn idempotence is the existing `rec.spent.stamp` guard: a second call the same turn posts nothing.
- **Words:** `lang/en.json` gains `PF2EDC.Dungeon.Trap.Reaction.DancingReport` (`{name}`, `{count}`, `{results}`) and one key per result word under `PF2EDC.Dungeon.Trap.Reaction.DancingResult.<result>` (taking `{foe}` where it names one, and `{n}`/`{range}` for the folded form); localization goes through `deps.localize` (default `game.i18n.format`), so the module stays testable.
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| stepToward result | one of `"moved" | "disrupted" | "already-there" | "no-speed" | "no-route" | "blocked"` (and `"no-closer"`, not asked for) | n/a | dungeon-combat.mjs `stepToward` |
| land Speed | `actor.system.movement.speeds.land.value` (prepared) | `attributes.speed.value` (source) | forced-actions.mjs:171 |
| record | the `forcedActions` actor flag `{ source, count, kind, fraction, spent: { stamp, spent, used } }` | n/a | forced-actions.mjs:176 |
| nearest | `d.nearestOpponent(combat, combatant)` -> `{ combatant, distanceSquares }` | n/a | forced-actions.mjs:222 |
| whisper | `deps.whisper(key, data)` (module.mjs's core) localizing the key with the data | n/a | forced-actions.mjs:216 |

## Review Focus

- Each of the seven results (and the failure and two skips) produces its own words in the report; identical consecutive results fold.
- A creature with count 4 and a foe 2 squares away: the report says "already adjacent" for the actions that refused (the live case in the ticket).
- No land Speed and no opponent each produce their own line.
- A player character gets only the existing card, no report; a second call in the same turn posts nothing.
- `spent`, `actionsRemaining`, the lock and the return value are byte-identical to today in every case (the existing tests' numbers do not change); a throwing whisper never changes them.

## File Structure

- Modify `scripts/forced-actions.mjs`, `lang/en.json`, `docs/architecture.md` only if an import changes (none expected); extend `tests/forced-actions.test.mjs` (its AI case asserting `whisper` is not called changes to assert only the report).

---

### Task 1: Collect and report

**Files:** Modify `scripts/forced-actions.mjs`, `lang/en.json`; Test `tests/forced-actions.test.mjs`.

**Interfaces:**
- Produces: `dancingReportParts(results, foeName): string[]` (the folded result phrases as language-key descriptors); `foldResults(results): { first, last, result }[]` (consecutive identical results grouped); the report call itself inside `spendDancingActions`.

- [ ] **Step 1: Write the failing tests** (`stepToward` stubbed to return each real string; actors with prepared `system.movement.speeds.land`; `localize` a stub echoing key and data): each of the seven results appears in the report words; count 4 with a foe 2 squares away reports `already-there` for the refusing actions; a throwing `stepToward` records `failed` and the later Strides still run; no land Speed and no opponent each produce `no-land-speed`/`no-opponent`; identical consecutive results fold into "Strides 2 and 3"; the report names the nearest foe; a player character gets only `DancingCard` and no report; a second call the same turn posts nothing; `spent`, `used`, `actionsRemaining`, `lockReactions` calls and the return value equal today's in every case (the existing numeric assertions stay); a throwing `whisper` is caught and changes nothing; the existing AI test's `expect(t.deps.whisper).not.toHaveBeenCalled()` becomes `toHaveBeenCalledOnce()` with the `DancingReport` key.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/forced-actions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** in `spendDancingActions` push a result per iteration (the `continue` branch pushes `no-land-speed` or `no-opponent`, the `try` pushes the returned string, the `catch` pushes `failed`), then, for an AI creature with `spent > 0`, build the folded words and call `d.whisper` inside its own try/catch; add the language keys.
- [ ] **Step 4: Run to verify pass:** the same file, `tests/hazard-forced-actions.test.mjs`, `tests/hazard-reactions.test.mjs`, the `lang/en.json` key guards and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch AI creature made to dance with count 3 beside a scratch foe, then one with no route: the GM sees one whisper each with the right words, and the creature's remaining actions are the same as before the change.
- [ ] **Step 6: Commit** `git commit -m "feat(#3701): the GM is told what each dancing Stride did"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: no import changes, so no docs edit unless one appears.
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: results collected per spent action including the two silent skips (Task 1); one report per AI creature with folding and the foe named (Task 1); spending unchanged (tests); stamp idempotence (tests); the words in `lang/en.json` (Task 1); #3710 untouched; the six spec tests (Task 1).
- Found beyond the spec: the existing AI test asserts the whisper is never called and must change; the whisper takes a key and data, so the result words are localized by `deps.localize` first; a throwing whisper must not alter spending.
- Left to code reads at implementation: how `module.mjs`'s core `whisper` localizes (so `results` is passed already localized), and the exact key naming.
- Types: `dancingReportParts`, `foldResults`, `DancingReport`, `DancingResult.<result>` are named the same in every step.
