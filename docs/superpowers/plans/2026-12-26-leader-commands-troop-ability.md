# Leader Commands a Troop to Use an Ability as a Reaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Laruhao's Dance, Puppets, Dance! lets the Dancing Night Parade use Seiya! Soiya! or the two-action Wasshoi! Wasshoi! as a reaction: a third `useAbility` kind in the #1949 ally-reaction-grants table, with the troop's own planner choosing the ability.

**Architecture:** `scripts/ally-reaction-grants.mjs` gains the kind `useAbility` (validator, `scan`, offer and executor branches); `data/npc-ally-reaction-grants.json` gains the hash-pinned entry; the `ALLY_REACTION_GRANT_CORE` line in `dungeon-combat.mjs` gains the ability-candidate and executor collaborators (a one-line change; no logic in the frozen file). The ability runs through the ally's usual executor, charged to the ally's reaction, not its actions.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-leader-commands-troop-ability-design.md` (Refs #3735, #3651, #1949, #3481).

**Depends on:** nothing unmerged for Wasshoi! Wasshoi! (the basic-burst or its own row on `main`; Task 1 confirms it has a runnable row). Seiya! Soiya! stays a GM card until #3651's damage-lines work lands (merged: confirm with `git log origin/main --oneline | grep 3651`); the entry names both so it works when its row exists.

## Global Constraints

- **The entry** (hash-pinned with `descriptionHash` computed by a throwaway script from the real Laruhao item, never typed): Dance, Puppets, Dance! (`fists-of-the-ruby-phoenix-bestiary/book-3-king-of-the-mountain/laruhao.json`), `cost 2`, `kind "useAbility"`, `hears true`, `rangeFeet null`, `allyName "Dancing Night Parade"`, `abilities: [{ name: "Seiya! Soiya!" }, { name: "Wasshoi! Wasshoi!", actions: 2 }]`, each ability pinned by its own `descriptionHash` from the troop's items; `reviewer` note and `fixture` as the other entries. Key `ally-reaction|dance-puppets-dance`.
- **Who:** allies of the leader, AI-controlled (`agentControlled`), with exactly the creature name `allyName`, standing (not defeated, Dying or Unconscious), hearing and understanding (`hears`), reaction unspent this round (`getReactionUsed`). A player-controlled troop is named on the card and never acted for.
- **The troop's own planner chooses:** the offer builds the ally's normal ability candidates, keeps only the named abilities at the stated cost (Wasshoi at 2 actions), and picks the one the ally's own planner ranks best (the ranking function Task 1 names), then table order. If none can run now (no foe in range, Wasshoi already used this round, an ability still a GM card), the troop declines and the leader is not offered the command. The ranking function reused is stated in the PR; this is AI tuning for the dispatcher to accept.
- **Execution:** the chosen ability runs through the ally's usual executor, so its frequency is spent and its save, damage and text use the troop's own rows; the cost is the ally's reaction (`markReactionUsed` for the round), NOT its actions (its `actionsRemaining` and MAP on its own turn are untouched). A failed run is a GM note and nothing is spent.
- **Left out:** other leader commands (each is its own reviewed entry); Call Dancers' healing (already specced); #3651's changes. Changed text of the leader item or either troop ability disables that entry or ability.
- `dungeon-combat.mjs`: only the `ALLY_REACTION_GRANT_CORE` line grows; source-pin tests that `readFileSync` it run after the edit. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| grant entry | `{ key, name, descriptionHash, cost, kind, hears, ... }` in `data/npc-ally-reaction-grants.json` `entries` | n/a | ally-reaction-grants.mjs:50-70 |
| ally | combatant with flag `agentControlled`; `getReactionUsed(combat, id, round)`, `markReactionUsed` | n/a | ally-reaction-grants.mjs core list |
| the troop's abilities | action items named "Seiya! Soiya!" and "Wasshoi! Wasshoi!" on the Dancing Night Parade actor | the pack item | Task 1 |
| candidates | the offer vocabulary entries `{ itemId, slug, name, family, cost, tier, ... }` | n/a | ally-reaction-grants.mjs:239 |

## Review Focus

- With a foe adjacent to the troop the command is offered and Wasshoi! runs as a reaction at 2 actions: the troop's reaction and once-per-round frequency are spent and its actions untouched.
- With Wasshoi! already used and Seiya! not runnable, the command is not offered.
- A different creature name, a deaf troop, a defeated troop, a spent reaction and a player-controlled troop are each skipped or only named.
- Changed text disables the entry (and a changed troop ability disables just that ability); the existing `strike` and `step` kinds behave exactly as before.

## File Structure

- Modify `scripts/ally-reaction-grants.mjs`, `data/npc-ally-reaction-grants.json`, the `ALLY_REACTION_GRANT_CORE` line in `scripts/dungeon-combat.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.
- Tests: extend the `ally-reaction-grants` tests.

---

### Task 1: Read how an ability candidate runs off the ally's turn, and the ranking function

**Files:** none (read-only; findings go in the PR body and Task 2's notes).

- [ ] **Step 1: Read** how a troop's ability candidate is built and executed (the `getPendingAgentTurn` / `applyAgentDecision` path, the `basicBurstEntries` and npcSelf vocabulary entry builders) and whether the executor needs a turn state (`actionsRemaining`, MAP) that an off-turn run must stub; name the planner's ranking function (the heuristic's candidate ordering, e.g. `tier` then the heuristic's score) and where it lives; record whether Wasshoi! Wasshoi! has a runnable row today and how a once-per-round frequency is spent (`frequencyLeft`, `spendBurstFrequency`).
- [ ] **Step 2: Live read (ops-verifier, read-only):** the real Laruhao and Dancing Night Parade items (names, `actions`, descriptions) and the troop's reaction state.

### Task 2: The `useAbility` kind

**Files:** Modify `scripts/ally-reaction-grants.mjs`, `data/npc-ally-reaction-grants.json`, the core line; Test the `ally-reaction-grants` tests.

**Interfaces:**
- Consumes: Task 1's ranking function and off-turn executor; Produces: kind `useAbility`; core collaborators `allyAbilityCandidates(combat, ally)` and `runAllyAbility(combat, ally, candidate)` (names as Task 1 finds them).

- [ ] **Step 1: Write the failing tests** (Laruhao and a Dancing Night Parade as unlinked actors with the real items): offered with a foe adjacent and Wasshoi! runs at 2 actions as a reaction (reaction and once-per-round frequency spent, actions untouched); not offered when Wasshoi! is used and Seiya! not runnable; other name, deaf, defeated, spent reaction and player-controlled troops skipped or only named; the planner's best-ranked ability wins, then table order; a failing run is a GM note and spends nothing; changed leader text disables the entry and changed Wasshoi! text disables only that ability; the `strike` and `step` tests are unchanged; the validator rejects a `useAbility` entry without `allyName` or `abilities`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/ally-reaction-grants*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the kind in `KINDS`, `entryProblems`, `scan`, the offer text and `executeAllyReactionGrant`, add the entry, and extend the core line.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/combat-module-cycles.test.mjs`, the source-pin tests that `readFileSync` `dungeon-combat.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the #1949 paragraph and `GROUPS` if an import changed; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Laruhao with a Dancing Night Parade beside a foe: Dance, Puppets, Dance! is offered; the troop uses Wasshoi! as a reaction (damage, push, reaction spent, own actions intact); a second use the same round is not offered.
- [ ] **Step 7: Commit** `git commit -m "feat(#3735): a leader commands a troop's ability as a reaction"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the entry with both abilities pinned (Task 2); who qualifies (Task 2); the troop's planner choosing and declining (Tasks 1-2); execution charged to the reaction (Task 2); Seiya! staying a GM card until its row exists (Global Constraints); the live read first (Task 1); the five spec tests (Task 2).
- Found beyond the spec: the module's reaction spending (`markReactionUsed`) is per round and already used by the other kinds, so the new kind reuses it; the core line is the only frozen-file change.
- Left to code reads at implementation: Task 1's ranking function and off-turn executor names, and whether the existing executor needs a stubbed turn state.
- Types: `useAbility`, `allyName`, `abilities`, `allyAbilityCandidates`, `runAllyAbility` are named the same in every task.
