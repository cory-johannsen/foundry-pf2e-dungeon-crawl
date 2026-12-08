# Strict or Advisory Restriction Enforcement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A world setting `restrictionEnforcement` (`block` default, `warn`) so a restricted human's disallowed roll is either cancelled (today) or allowed through with a player whisper and a GM whisper.

**Architecture:** `createRestrictionHandlers` in `scripts/action-restriction-install.mjs` gains an injected `enforcementMode()` dep read live on each roll. In `onPreCreate`, when `decideRoll` says block and the mode is `warn`, it posts two notice whispers (no override buttons) and returns `undefined` instead of `false`. The setting is registered in `scripts/module.mjs`, with labels in `lang/en.json`.

**Tech Stack:** Foundry VTT v13 module (ESM), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-restriction-enforcement-setting-design.md` (#1198)

## Global Constraints

- Setting key `restrictionEnforcement`, scope `world`, `config: true`, type String, choices `block` ("Strict (block)", default) and `warn` ("Advisory (warn only)"); read live per roll, no reload.
- Any unreadable, missing or unknown value is treated as `block` (never loosens enforcement by accident).
- `decideRoll` is unchanged. Allow-once handling, the escape-save handling in `onCreate`, and fail-open on exceptions are unchanged.
- Advisory player whisper text: "<ability> restricts you to <permitted>; this roll was allowed because the table is set to advisory." GM whisper text: "<name> rolled <action> while restricted by <ability>", no buttons.
- A whisper that fails to post is logged and never blocks the roll.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code only; no `tools/agent-service/` change, no `ops` ticket. No live playtest is required beyond the unit tests; the PR body says "Refs #1198" (never a closing keyword) and the worker closes #1198 by hand after the merge.

## Architecture impact

None. No file's imports change.

## Planner decisions

- **Mode reader:** an exported pure `readEnforcementMode(raw)` in `action-restriction-install.mjs` returns `"warn"` only for the exact string `"warn"`, else `"block"`. The dep `enforcementMode` defaults to `() => readEnforcementMode(game.settings.get(MODULE_ID, "restrictionEnforcement"))` wrapped in try/catch returning `"block"` on a throw.
- **"<permitted>" text:** the spec's wording has `<permitted>` for what the restriction allows; use `decision.reason` (the same text strict mode shows) rather than inventing a second phrase. The builder renders `"<ability> restricts you: <reason>; this roll was allowed because the table is set to advisory."` if `decide` has no separate permitted list.
- No `isOwnTurn`/allow-once logic changes: in advisory mode nothing is blocked, so nothing needs an override.

## Review Focus

- Setting holds a non-string, `undefined`, or an unknown string: behaves as strict (Task 1 test).
- `game.settings.get` throws (setting not registered yet): strict, roll not lost (Task 1 test).
- Advisory mode with a whisper that rejects: roll still allowed, error logged (Task 2 test).
- A roll that is not disallowed posts nothing in either mode (Task 2 test).
- Mode flips mid-turn: next roll follows the new value (Task 2 test).

### Task 1: Mode reader and setting

**Files:**
- Modify: `scripts/action-restriction-install.mjs`, `scripts/module.mjs` (beside the `suffocationConfirm` registration, ~line 262), `lang/en.json` (beside `PF2EDC.Settings.SuffocationConfirm.*`)
- Test: `tests/action-restriction-install.test.mjs`

**Interfaces:**
- Produces: `export function readEnforcementMode(raw: unknown): "block" | "warn"`; `createRestrictionHandlers(deps)` accepts optional `deps.enforcementMode: () => "block" | "warn"` (default `() => "block"` when absent, so existing tests and callers are unchanged); `installActionRestriction` supplies the live reader.

- [ ] **Step 1: Write the failing tests:** `readEnforcementMode("warn")` is `"warn"`; `"block"`, `"WARN"`, `""`, `undefined`, `null`, `1`, `{}` are all `"block"`.
- [ ] **Step 2: Run** `npx vitest run tests/action-restriction-install.test.mjs` → FAIL (export missing).
- [ ] **Step 3: Implement** `readEnforcementMode`; register the setting in `module.mjs` (`name`/`hint` via `PF2EDC.Settings.RestrictionEnforcement.Name`/`.Hint`, `choices: { block: "PF2EDC.Settings.RestrictionEnforcement.Block", warn: "PF2EDC.Settings.RestrictionEnforcement.Warn" }`, `default: "block"`); add the four `lang/en.json` keys ("Human-turn restriction enforcement"; hint explaining strict cancels a restricted character's disallowed roll and advisory lets it through with a whisper to the player and the GM; "Strict (block)"; "Advisory (warn only)"); in `installActionRestriction` pass `enforcementMode: () => { try { return readEnforcementMode(game.settings.get(MODULE_ID, "restrictionEnforcement")); } catch { return "block"; } }`.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1198: restrictionEnforcement setting and mode reader"`

### Task 2: Advisory behaviour in onPreCreate

**Files:**
- Modify: `scripts/action-restriction-install.mjs` (`onPreCreate`)
- Test: `tests/action-restriction-install.test.mjs`

**Interfaces:**
- Consumes: `deps.enforcementMode` (Task 1); the existing `world()` helper (extend it with an `enforcementMode` option passed through `deps`).

- [ ] **Step 1: Write the failing tests** in the `onPreCreate` describe: `advisory: a disallowed Strike returns undefined and posts exactly two whispers` (player whisper `["p1"]` containing "advisory" and the ability name; GM whisper `["gm1"]` containing the character name and the ability; neither contains `data-restrict-allow` or "Allow once"); `strict (explicit "block") is unchanged` (returns `false`, two whispers, GM card has "Allow once"); `enforcementMode absent defaults to strict`; `advisory: damage, plain skill, initiative, no-roll, and the escape save post nothing and return undefined`; `advisory: a failing ChatMessage.create is logged and the roll is still allowed` (`ChatMessage.create` rejects; after `flush()`, `log.error` called, return value was `undefined`); `advisory: the escape save success still clears the restriction` (call `onCreate` with the `fortitudeSave` success shape as the existing escape test does, with mode `warn`); `mode flip mid-turn` (a mutable mode variable: first roll warn → `undefined`, set block → `false`).
- [ ] **Step 2: Run** `npx vitest run tests/action-restriction-install.test.mjs` → FAIL.
- [ ] **Step 3: Implement** in `onPreCreate`: after `if (!decision.block) return;`, read `const mode = enforcementMode()` (defaults to `"block"` when the dep is absent; a throwing dep also yields `"block"`). For `"warn"`, post the player whisper and the GM whisper (same `Promise.resolve().then(...).catch(log.error)` pattern as strict, GM content without buttons or the `pf2edc-restrict-override` class) and `return;` (undefined). The `"block"` path is untouched.
- [ ] **Step 4: Run** the same command → PASS, then `npx vitest run tests/action-restriction.test.mjs tests/action-restriction-install.test.mjs` → PASS, then the full `npx vitest run` → PASS.
- [ ] **Step 5: Bump** `module.json` patch (fetch `origin/main` first); **Commit** `git add -A && git commit -m "#1198: advisory restriction enforcement mode"`; open the PR "Refs #1198" and merge; the worker closes #1198 after merge since no live test is needed.
