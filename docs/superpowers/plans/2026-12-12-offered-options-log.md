# Offered Options Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record, as one GM-only `agentLog` record per decision made through `resolveReactions`, which options were offered, which (if any) was chosen and the decision's source; and log "not offered (no option passed its gates)" when a creature has a free row for an own-event trigger but no option survived. Players never see these records.

**Architecture:** A new `scripts/offered-options-log.mjs` holds the pure line and record builders and `logOfferedOptions`/`logNotOffered`, which write through injected `append` and `render` functions (the combat file passes `appendAgentActionRecord` and `renderAgentTurnCard`), so the file imports nothing from the combat file. `resolveReactions` calls the logger after `decideReaction`; `emitOwnEvent`'s empty-options branch calls `deps.logNotOffered`, supplied by `ownEventDeps()`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-offered-options-log-design.md`; builds on #1878 (`onDecision`), #1699 (`emitOwnEvent`), #925/#1188 (the AI action log and GM-only records). Unblocks #1701's live check steps 1 to 5.

## Global Constraints

- One record per `resolveReactions` reactor group that reaches a decision, written right after `decideReaction` returns and before the choice is executed, covering reactions, own-event options and the Cover Fire duck. It is written whatever the source: `policy` (a single option that ran or was refused), `model`, `player`, `timeout`, `declined`, `fallback`.
- Line formats (exact): `<ability>: offered A, B, C; chose B (model)`; `<ability>: offered A, B; declined (model)` (source `declined`: the model said decline); `<ability>: offered A, B; none chosen (timeout)`; `<ability>: offered A; ran A` for a single option with source `policy` and a choice; `<ability>: offered A; not used (policy)` for a single option the policy refused; `<ability>: offered A, B; chose A (fallback)` for the default priority. A player decision reads `... chose B (player)`. `<ability>` is the reactor's item or def label of the first option; the names are `option.ctx.optionLabel ?? option.optionKey-derived label ?? option.ctx.summary ?? option.def.label`, de-duplicated only when identical.
- `emitOwnEvent`: when the reactor is an agent-controlled NPC with a free row for the trigger (`hasOwnEventRow`) and `collectOwnEventOptions` returns nothing, log `<row label>: not offered (no option passed its gates)` once per free row label; a creature with no row for the trigger logs nothing (the existing early return).
- Records are GM-only: `visibility: "gm"` and `type: "offeredOptions"`, appended through `appendAgentActionRecord` and followed by `renderAgentTurnCard(combat, reactor.id, combat.round)`; a failure in any step is `console.warn`ed with the ticket number and never stops the reaction or the emit.
- Left out: a player-facing line, decisions made outside the dispatcher.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2143, stays open"; the ticket goes to `verification` after the merge and #1701 re-runs its live check.

## Live shape of the fields read

Read from the source (`resolveReactions`, `decideReaction`, `collectOwnEventOptions`, `appendAgentActionRecord`, `recordAgentAction`); Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Shape |
|---|---|
| reaction option | `{ reactor: Combatant, def: { id, label, free?, kind, decision? }, ctx: { summary, trigger, item, ... }, optionKey? }`; own-event choose-one options carry `ctx.summary` from `describeChooseOne` (the Debilitate and Drain variants) and `optionKey` |
| decision | `{ choice: option wrapper \| null, source: "policy" \| "model" \| "player" \| "timeout" \| "declined" \| "fallback", rationale }`; `decision.choice.option` is the chosen option (note the wrapper: `decideReaction` receives `{ def, ctx, option }` items) |
| `agentLog` record | a plain object in the Combat flag `flags.pf2e-dungeon-crawl.agentLog` (an **Array**): `{ combatantId, tokenId, round, turn, candidateId, type, kind, cost, summary, target, result, gmNote, rationale, source, visibility: "gm" \| "all", index }`; `appendAgentActionRecord` adds `index` |
| records a non-GM sees | `visibleRecords` (#950) drops `visibility: "gm"`; the turn card marks such rows `data-visibility="gm"` |
| combat id and round | `combat.id` string, `combat.round` Number |

Type branches: single option with and without `def.decision`; several options; a player reactor; each source value; a `free` option group; an own-event trigger with a row and with none. Each is in the tests.

## Review Focus

- A single option that runs reads "ran"; one the policy refuses reads "not used" (Task 1).
- A decline, timeout and fallback each log their own source (Task 1).
- A creature with no row for the trigger logs nothing; a row whose options all fail their gates logs "not offered" (Task 2).
- The record never reaches a non-GM's visible records (Task 1).
- A failing write or render never stops the reaction or the emit (Tasks 1, 2).
- Busy fights: the plan measures the flag growth (Task 3).

## Planner findings

- **`resolveReactions` already calls `onDecision(decision, reactor)`** for every group that reaches `decideReaction`, including player reactors; a group skipped earlier (reaction used, defeated, no owners) logs nothing, which matches "decisions made through the dispatcher". The new logger is called beside that hook and is independent of the caller's own `onDecision`.
- **A single option with no `def.decision` returns `source: "policy"`** with the choice or null (`safePolicy`), so "ran" versus "not used" is decided by `decision.choice`, not the source.
- **The option names** differ by kind: choose-one options (Wicked Bite's variants) carry their name in `ctx.summary` (`describeChooseOne`), others only `def.label`; the builder prefers `ctx.optionLabel`, then the `summary`, then the label, and a test pins the Wicked Bite shape.
- **No import cycle:** `npc-own-event.mjs` gets `logNotOffered` through `deps`, the pattern `resolveReactions` already uses there; `ownEventDeps()` in `dungeon-combat.mjs` supplies it.

---

### Task 1: The log helper and the dispatcher hook

**Files:**
- Create: `scripts/offered-options-log.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`resolveReactions`: one call after `decideReaction`)
- Test: `tests/offered-options-log.test.mjs` (new), `tests/dungeon-combat-resolve-reactions.test.mjs` (the file that tests `resolveReactions`; `grep -ln "resolveReactions" tests`, name it)

**Interfaces:**
- Produces: `optionName(option) => string`; `offeredLine(group, decision) => string`; `buildOfferedRecord({ combat, reactor, group, decision }) => record` (with `type: "offeredOptions"`, `visibility: "gm"`, `summary` the line, `source: decision.source`, `rationale: decision.rationale ?? null`, `offered: [names]`, `chosen: name | null`); `logOfferedOptions({ combat, reactor, group, decision }, { append, render }) => Promise<void>` never throwing.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print one agent NPC's reaction option objects for a trigger it has (use the debug accessor already used for the #1701 check) and one `agentLog` record, confirming the shapes above; record differences on the ticket.
- [ ] **Step 2: Write the failing tests:** each line format in Global Constraints with the Wicked Bite shape (three options Debilitate (Clumsy), Debilitate (Enfeebled), Drain; chose Drain, model); a single option ran; a single option refused; a decline; a timeout (`none chosen (timeout)`); a fallback; a player decision; the record carries `visibility: "gm"` and `type: "offeredOptions"` and is dropped by `visibleRecords` for a non-GM (import it from the display module); a throwing `append` and a throwing `render` each resolve without throwing; `resolveReactions` with a fake `append` writes exactly one record per decided group and none for a group skipped because the reaction was used.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/offered-options-log.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass,** plus the `resolveReactions` test file and `tests/agent-action-display.test.mjs` (name the real files). PASS.
- [ ] **Step 6: Commit** `feat(#2143): log offered options`.

---

### Task 2: Not offered

**Files:**
- Modify: `scripts/npc-own-event.mjs` (`emitOwnEvent` empty-options branch), `scripts/dungeon-combat.mjs` (`ownEventDeps()` supplies `logNotOffered`)
- Test: `tests/npc-own-event.test.mjs` (or the file that tests `emitOwnEvent`; `grep -ln emitOwnEvent tests`), `tests/offered-options-log.test.mjs`

**Interfaces:**
- Produces: `logNotOffered({ combat, reactor, trigger, labels }, { append, render })` (writes `<label>: not offered (no option passed its gates)` once per label); `emitOwnEvent` calls `deps.logNotOffered?.(combat, reactor, trigger, labelsOfFreeRows)` only when `hasOwnEventRow` is true and the options are empty.

- [ ] **Step 1: Write the failing tests:** a Wicked Bite creature whose gates all fail logs one "not offered" record; a creature with no free row for the trigger logs nothing and `logNotOffered` is not called; a player-controlled reactor logs nothing (the existing early return); a `deps` without `logNotOffered` behaves as before; a throwing `logNotOffered` does not escape `emitOwnEvent`.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus the own-event neighbours (`grep -ln "own-event\|ownEventDeps" tests`, name them). PASS.
- [ ] **Step 5: Commit** `feat(#2143): log not-offered own events`.

---

### Task 3: Flag size, architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`, `tests/offered-options-log.test.mjs` (a size test)

- [ ] **Step 1: Measure the flag.** Add a test that appends 200 typical records (each `buildOfferedRecord` for a three-option group) and asserts `JSON.stringify(log).length` stays under 150 KB (the owner-review point: the plan reports the real figure in the PR body; adjust the bound to the measured value plus margin and state it).
- [ ] **Step 2: Run `update-architecture-docs`** (the new file and its imports from the combat and own-event files, if any) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 3: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/offered-options-log.test.mjs` plus the neighbours named above; PASS; one full suite on the branch before the PR.
- [ ] **Step 4: Commit** `feat(#2143): offered options log (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2143, stays open"); the ticket moves to `verification` and #1701 re-runs its steps 1 to 5.

---

## Gate

- **Architecture impact:** a new file; Task 3 refreshes `docs/architecture.md` (the import graph change is small: the combat file imports the helper).
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Wicked Bite in a live fight: the AI Action Log shows `offered Debilitate (Clumsy), Debilitate (Enfeebled), Drain; chose ... (model)` or `declined`, and a creature whose options all fail their gates shows `not offered`; a non-GM's log shows none of these.
- **Owner-review points:** (1) more `agentLog` records in busy fights (the measured size is reported); (2) the line wording is the spec's, with "not used (policy)" added for a refused single option.
