# Ability-gate printout actionsRemaining what-if Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `module.api.explainNpcAbilityGates` accepts an optional `actionsRemaining` (integer 0 to 3) so the ops-verifier can read "is this ability offered with N actions left" live (#4441).

**Architecture:** One optional parameter threaded through the existing api entry `explainNpcAbilityGates` in `scripts/npc-ability-gates.mjs` into `explainCombatantAbilityGates`, which already accepts it. No new hook, file or import; `module.mjs` already registers the call (`explainNpcAbilityGates: (opts) => explainNpcAbilityGates(opts)`, ~884), which passes the whole options object, so it is not edited.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-ability-gates-actions-remaining-design.md` (issue #4472; refs #4441, #2970, stays open as the tracker)

## Global Constraints

- `actionsRemaining` is optional. When given it must satisfy `Number.isInteger(v) && v >= 0 && v <= 3`; anything else (negative, 4, fractional, a string, `null`, `NaN`) returns `{ error }` naming the value and the allowed range, before any table load or read, and nothing runs. `undefined` means "not passed".
- When passed it is handed to `explainCombatantAbilityGates(combat, combatant, { actionsRemaining })`, and the result's `actionsRemaining` is the value used. When not passed the result is exactly what it was before (the turn state's value).
- It is a what-if on the printout only: no write to the turn state, no flag, chat message or template, no roll. The call stays unguarded (no scratch guard) and is not renamed or removed.
- Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code module only; the release job versions it; a Foundry reload picks it up; no container or host change. Architecture impact: none (no file or import change), so no `docs/architecture.md` change.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `turnState.actionsRemaining` | integer 0 to 3 from `getAgentTurnState(combat, combatant.id)` | `npc-ability-gates.mjs` ~331, ~419 | the file's own `board({ actionsRemaining })` helper |
| the `opts` object | a plain object from the relay or console; `actionsRemaining` may be a string if typed so | spec | the bad-value list below |

## Review Focus

1. `0` is a valid value, not "not passed" (a truthiness check would drop it) (Task 1).
2. A cost-gated row flips with the value: 2-action ability offered at 3 and 2, refused with a `cost:` reason at 1 and 0 (Task 1).
3. Rows decided from `turnState` rather than `actions` (the move vocabulary takes `turnState`, ~345) either follow the what-if or are named in the PR and the result `notes` (Task 1, Step 1).
4. A bad value refuses even when the combat or combatant is unresolvable, with the value error first or the existing error first, one stated order (Task 1).
5. The call makes no write (the existing read-only spy test still passes with a value passed) (Task 1).

---

## File Structure

- Modify `scripts/npc-ability-gates.mjs`: `explainNpcAbilityGates` (~400) destructures `actionsRemaining`, validates it, passes it down, reports it; update the docblock (~395) to list the option.
- Modify `tests/npc-ability-gates.test.mjs`: a `describe("actionsRemaining what-if (#4472)")` block beside the api-entry block (~392).

---

### Task 1: the what-if option

**Files:** Modify `scripts/npc-ability-gates.mjs`; Test `tests/npc-ability-gates.test.mjs`.

**Interfaces:**
- Consumes: `explainCombatantAbilityGates(combat, combatant, { actionsRemaining })` (already accepts it, ~326).
- Produces: `explainNpcAbilityGates({ combatId?, combatantId?, actorName?, actionsRemaining? })` returning the same JSON, with `actionsRemaining` equal to the value used, or `{ error: string }`.

- [ ] **Step 1: Read** how `actions` and `turnState` each reach the gates inside `explainCombatantAbilityGates` (`computeNpcAbilityVocabulary`, `computeNpcMoveEntries` take `actions`; `buildNpcMoveVocabulary` takes `turnState`, ~345). If a gate reads the real `turnState.actionsRemaining` instead of `actions`, either pass the what-if through (preferred when it is a one-argument change) or add a line to the result's `notes` naming that gate as not following the what-if; record the finding in the PR. This was not run live.
- [ ] **Step 2: Write the failing tests** (the file's `board` helper, `globalThis.game.combats` set as in the api-entry tests): (a) with the Terrifying Display fixture (a 2-action ability), `actionsRemaining` 3, 2, 1 and 0 on a board whose real turn state is 3: offered true, true, false, false, and for 1 and 0 `reasons[0]` matches `/^cost: costs 2, N action\(s\) left/` (N the passed value), and the result's `actionsRemaining` equals the passed value; (b) `actionsRemaining: 0` is treated as passed (assert the cost reason, not the default); (c) each of `-1`, `4`, `1.5`, `"2"`, `null`, `NaN` returns `{ error }` matching `/actionsRemaining/`, and `loadTables`, `getAgentTurnState` and every write spy are not called (spy as the read-only test does); (d) with `actionsRemaining` omitted the whole result deep-equals the result from the call made before this change (assert against a literal captured from the current code for the Terrifying Display board); (e) a call with `actionsRemaining: 1` on a board whose real turn state is 3 leaves `getAgentTurnState(combat, id).actionsRemaining` at 3 afterwards and `combat.setFlag`, `ChatMessage.create`, `scene.createEmbeddedDocuments` and every combatant write method uncalled (reuse the read-only test's spy list); (f) the result survives `JSON.parse(JSON.stringify(x))` unchanged; (g) a bad value on a missing combat returns the value error (the one stated order: value first).
- [ ] **Step 3: Run** `npx vitest run tests/npc-ability-gates.test.mjs`. Expected: FAIL on (a)-(c), (e), (g); (d) and (f) pass.
- [ ] **Step 4: Implement** in `explainNpcAbilityGates`: validate first (`!== undefined` check, then the integer and range test), pass `{ actionsRemaining }` to `explainCombatantAbilityGates` only when given, and set the result's `actionsRemaining` to `actionsRemaining ?? turnState.actionsRemaining`; extend the docblock with the option and the "what-if, never written" line. Apply the Step 1 finding.
- [ ] **Step 5: Run** `tests/npc-ability-gates.test.mjs tests/npc-ability-gates-path-hit.test.mjs tests/npc-flames-real-path.test.mjs tests/optional-end-strike-wiring.test.mjs tests/troop-ability-reach.test.mjs` plus the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4472): actionsRemaining what-if on explainNpcAbilityGates`.

## Gate

- Targeted tests and the scan guards pass; `test` is green on the PR.
- **Ops-verifier live check** (read-only; any combat, a scratch one preferred): `game.modules.get("pf2e-dungeon-crawl").api.explainNpcAbilityGates({ combatId, combatantId, actionsRemaining: 1 })` shows a 2-action ability refused with a `cost:` reason and `actionsRemaining: 1`; the same call with 3 shows it offered; the combat's real turn state is unchanged afterwards. Hands the printout to #4441's check.
- Deployment impact: code module only. Architecture impact: none.

## Self-review

- **Spec coverage:** design 1 (validation) -> Step 2 (c), Step 4; 2 (pass-through, reported value, no write) -> (a), (e); 3 (no new hook) -> no file added; 4 (comments by the specifier) -> not a plan task; tests list -> (a), (c), (d), (e). The spec's "no chat message, template or flag" -> (e).
- **Addition:** Step 1 reads whether any gate ignores the what-if (`turnState` is passed to the move vocabulary); the spec did not say, so the plan makes it a recorded finding with a notes fallback rather than an assumption.
- **Type consistency:** one name, `actionsRemaining`, in the option, the argument object and the result.
