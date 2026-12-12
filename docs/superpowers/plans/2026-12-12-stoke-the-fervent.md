# Stoke the Fervent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Urdefhan High Tormentor's and Urdefhan Tormentor's Stoke the Fervent are offered as reviewed ally-area buffs lasting a rolled 2d4 rounds, only when every creature that would hear the call is AI-controlled, and every affected AI creature's turn includes a Strike while the effect lasts.

**Architecture:** Two entries in the #1758 ally-area table (pinned by `descriptionHash`) carry the buff; two small table extensions (`durationRounds`, `requiresAgentControlledTargets`) express the rolled duration and the player gate. The forced Strike is a pure candidate-list filter, `withForcedStrike`, in `scripts/agent-candidates.mjs` (already imported by `dungeon-combat.mjs`, so no new file), hooked next to `dropRageRestricted` and reading the turn's Strike log.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-stoke-the-fervent-design.md`; builds on `docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md` (#1758).

## Global Constraints

- Hashes verified against the pf2e 8.7.2 packs (`descriptionHash`, `scripts/npc-prose-table.mjs`). High Tormentor: `1671f2e6bcf89d` (2 creatures: Urdefhan High Tormentor and its PFS 4-11 copy), 2 actions, once per day, effect `Compendium.pf2e.bestiary-effects.Item.J6EwMsXtXg30eaiB` (FlatModifier status +4 attack and damage, +2 saving-throw, -2 ac). Tormentor: `14464a6d191561` (1 creature), 2 actions, once per day, effect `Compendium.pf2e.bestiary-effects.Item.eE3FEpjk2HdZDzSA` (status +1 attack, damage and saving-throw, -1 ac). Both effects ship 5 rounds, `turn-start`, which the entries replace with the rolled value.
- The Tormentor item text has no `Effect:` link (the High Tormentor's does); the entry names the effect itself and the reviewer note says so.
- Pack text: "This lasts for 2d4 rounds" (High Tormentor `[[/br 2d4 #rounds]]`, Tormentor `[[/gmr 2d4 #rounds]]`); traits `auditory, divine, emotion, mental`, not `linguistic`, so the hear filter is `{ type: "hears", understand: false }`.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; `origin/main` is at 0.134.56 now; never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1584, stays open"; no closing keyword even negated.

## Review Focus

- The duration is rolled once per use, 2 to 8 rounds, and every affected creature gets the same value (Task 1).
- A player character among the hearing allies (or the user itself being player-controlled) means the ability is not offered and a stale offer is not executed (Task 1).
- A creature out of earshot, a defeated, unconscious or dying creature and a creature already carrying the effect are not affected (Task 1, existing resolution).
- A changed text disables its entry; the Tormentor row includes itself, the High Tormentor row does not (Task 2).
- An affected creature with a Strike available never ends its turn, or spends its last action, on something else; with only an ally in reach it Strikes the ally; with no Strike possible it is not stuck (Task 3).
- The requirement ends when the effect does, and a creature without the effect is untouched (Task 3).

## Planner findings

- **The text gives no radius.** Every #1758 table entry is an emanation with a stated distance, and the table requires `distanceFeet`. Stoke the Fervent says only "each ally that hears the call". `Recount Epic` was left out of the table for exactly this ("a hear range would be invented"). The plan uses 60 ft, the radius the other reviewed battle cries in the table (Battle Cry, Dire Warning, Enraging Whistle) all state, with the hear filter doing the rest; this is an owner-review point, and if the owner rejects it both entries move to `LEFT_OUT` with that reason (Task 2 Step 5 names the change).
- **The audit owners change.** `tests/npc-self-parse-coverage.test.mjs:290` asserts `owners[1758]` equals `['Stoke the Fervent']`; Stoke leaves the not-offered list, so that assertion and the golden both move (Task 4).
- **Claim Corpse is re-pointed** from `[1674, 1685]` to the single ticket `#2301`, in the owner map (`tests/fixtures/npc-self-ability-audit.json`, key `Claim Corpse`) and its rows' `tickets`/`ticket` field, per the specifier.
- **No new file.** The spec's "Architecture impact: none" holds because the forced-Strike filter lives in `agent-candidates.mjs`; if the worker moves it to a new file, run `update-architecture-docs` in the same PR.
- **Ally Strikes depend on the executor.** The Strike executor was written for opponent targets; Task 3 Step 1 checks it runs against an ally combatant. If it cannot, an affected creature with only an ally in reach is exempt (the "if they are able" clause) and the audit records it; the owner is told.
- **Sibling work.** #1586/#1588/#1590 edit the own-state and rage tables, not the ally-area table, so no serialization is needed with them; any other open ticket editing `data/npc-ally-area-effects.json` or `tests/fixtures/npc-self-ability-audit.json` should run first or after.

---

### Task 1: Table extensions for a rolled duration and the player gate

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` (`entryProblems`, `descriptorFromEntry`), `data/schema/npc-ally-area-effects.schema.json`, `scripts/dungeon-combat.mjs` (`resolveAllyBuffTargets` ~8592, `applyNpcAllyEffect` ~24228)
- Test: `tests/npc-ally-area-table.test.mjs`, `tests/dungeon-combat-ally-area-filters.test.mjs`, `tests/dungeon-combat-ally-area-extras.test.mjs`, `tests/npc-ally-area-apply.test.mjs`

**Interfaces:**
- Produces: entry field `durationRounds?: string` (a dice formula matching `/^\d+d\d+$/`) and `requiresAgentControlledTargets?: true`; both copied into the descriptor's `params` by `descriptorFromEntry`; `resolveAllyBuffTargets` returns `[]` when `params.requiresAgentControlledTargets` is set and any resolved target, or the acting combatant, lacks the `agentControlled` flag (`combatant.getFlag(MODULE_ID, "agentControlled") === true`); `applyNpcAllyEffect` rolls `params.durationRounds` once with `new Roll(formula).evaluate()` and passes the total to every `createEffect` call, which merges `system.duration.value = total` and `system.duration.unit = "rounds"` over the effect source (the pack's own `expiry` kept); the roll is posted to chat with flavor "`<item name>`: duration".

- [ ] **Step 1: Write the failing tests.** Table: an entry with `durationRounds: "2d4"` and `requiresAgentControlledTargets: true` validates and reaches `descriptorFromEntry(...).params`; `"2d4+1"`, `""` and `4` are each a problem; the schema accepts both fields. Resolution: with the flag on, an ally list containing a combatant without `agentControlled` gives `[]`, all-agent lists give the usual targets, and without the field the behavior is unchanged. Application (stub `Roll` returning total 5): both allies get `system.duration` `{ value: 5, unit: "rounds" }`, the roll is made once, and no `durationRounds` leaves the effect's own duration.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-ally-area-table.test.mjs tests/dungeon-combat-ally-area-filters.test.mjs tests/dungeon-combat-ally-area-extras.test.mjs tests/npc-ally-area-apply.test.mjs` FAIL.
- [ ] **Step 3: Implement** the validation, the schema entries, the descriptor copy, the target gate and the duration roll.
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#1584): ally-area table duration roll and player gate`.

---

### Task 2: The two Stoke the Fervent entries

**Files:**
- Modify: `data/npc-ally-area-effects.json`, `tests/fixtures/npc-ally-area-slice.json` (add the three real items), `scripts/npc-ally-area-table.mjs` (`LEFT_OUT` only if the owner rejects the radius)
- Test: `tests/npc-ally-area-table.test.mjs` (the slice-count assertions at its top), `tests/npc-ally-area-vocabulary.test.mjs`

**Interfaces:**
- Consumes: Task 1's two fields.
- Produces: entries `ally-area|stoke-the-fervent-high-tormentor` (name `Stoke the Fervent`, hash `1671f2e6bcf89d`, cost 2, `distanceFeet` 60, `includeSelf` false, filters `[{ type: "hears", understand: false }]`, effect `J6EwMsXtXg30eaiB`, `durationRounds` `"2d4"`, `requiresAgentControlledTargets` true) and `ally-area|stoke-the-fervent` (hash `14464a6d191561`, effect `eE3FEpjk2HdZDzSA`, `includeSelf` true, otherwise the same); each with `reviewer` and `fixture` filled the way the existing entries are.

- [ ] **Step 1: Read the real texts.** Print both items from `~/pf2e-data/packs/pf2e/` (use the scratchpad script pattern of `descriptionHash` + `renderPlain`) and confirm the hashes and effect ids above; add the three items (High Tormentor, its PFS 4-11 copy, Tormentor) to `npc-ally-area-slice.json` and bump the "holds the N built texts" counts in the table test.
- [ ] **Step 2: Write the failing tests.** Each entry matches only its own hash (a drifted text, the Tormentor's text under the High Tormentor's name and an unrelated "Stoke the Fervent" do not match); the High Tormentor's targets exclude itself and the Tormentor's include it; an ally beyond 60 ft, a deafened ally and a defeated ally are not targets; an ally with `agentControlled` unset blocks the offer; the vocabulary builder offers a 2-action, once-per-day ability and not after it is spent.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-ally-area-table.test.mjs tests/npc-ally-area-vocabulary.test.mjs` FAIL.
- [ ] **Step 4: Add the two entries** with reviewer notes that quote the pack text, name the invented-radius decision and the Tormentor's missing `Effect:` link.
- [ ] **Step 5: Run to verify they pass.** PASS. If the owner rejects the 60 ft radius before this ships, replace both entries with `LEFT_OUT` rows ("the text gives no radius, only allies 'that hear the call', so a hear range would be invented") and skip Task 3.
- [ ] **Step 6: Commit** `feat(#1584): Stoke the Fervent ally-area entries`.

---

### Task 3: The forced Strike

**Files:**
- Modify: `scripts/agent-candidates.mjs` (new export `withForcedStrike`), `scripts/dungeon-combat.mjs` (import; the candidate chain at ~15883 beside `dropRageRestricted`; ally Strike candidates built where `readyActions` and `rawAllies` are in scope)
- Test: `tests/agent-candidates-forced-strike.test.mjs` (new), `tests/dungeon-combat-forced-strike.test.mjs` (new)

**Interfaces:**
- Produces: `STOKE_EFFECT_SLUGS` (the two effects' own `system.slug` values, read from the pack; the worker prints them); `withForcedStrike(list, { owed, actionsRemaining, allyStrikes = [] })` returning the narrowed list: when `owed` it keeps a candidate only if it is a Strike (`type` `strike`, `multiStrike` or `npcStrike`) or costs less than `actionsRemaining` (free actions stay), drops `endTurn`, and when the list holds no Strike it adds `allyStrikes`; if there is still no Strike candidate it returns `list` unchanged (the creature is unable). In `dungeon-combat.mjs`, `owed` is "the combatant's actor has an effect whose slug is in `STOKE_EFFECT_SLUGS` and `getTurnStrikeLog(combat, combatant.id)` is empty", and `allyStrikes` are `buildStrikeCandidates({ readyActions, opponents: <rawAllies in reach as opponent-shaped entries>, mapIncrement })` with each summary prefixed "Stoke the Fervent: ".

- [ ] **Step 1 (gate): ally targets.** Read the `strike` executor path (`applyAgentDecision`, `rollAndApplyStrikeAtVariant`) and confirm a Strike candidate whose `targetId` is an ally combatant runs (no opponent-only guard such as `detectableOpponents`). Record the answer in the new test file's header. If an executor guard refuses an ally, drop `allyStrikes` from this task, keep every other rule, and add the exemption (a GM whisper "<name> is Stoked but has no opponent to Strike") to the audit note in Task 4.
- [ ] **Step 2: Write the failing tests.** Pure: `owed` with 3 actions keeps a Stride and a Strike, drops `endTurn` and a 3-action spell; with 1 action keeps only Strikes; with 2 actions drops a 2-action non-Strike; no Strike and no ally candidates returns the list unchanged (endTurn kept); no Strike but `allyStrikes` adds them; not `owed` returns the list unchanged. Integration: an affected creature with a Strike this turn (a one-record Strike log) is unconstrained; a creature without the effect is untouched; removing the effect ends the constraint; a Strike candidate against an ally appears only when no opponent Strike exists.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/agent-candidates-forced-strike.test.mjs tests/dungeon-combat-forced-strike.test.mjs` FAIL.
- [ ] **Step 4: Implement** the filter and the hook; never throw (a failure logs and returns the list unchanged, as the other candidate wrappers do).
- [ ] **Step 5: Run to verify they pass, then** `npx vitest run tests/agent-candidates.test.mjs tests/npc-rage-restrictions.test.mjs` PASS.
- [ ] **Step 6: Commit** `feat(#1584): affected creatures must Strike each round`.

---

### Task 4: The audit, Claim Corpse's new owner and the version bump

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerated; `Claim Corpse` re-pointed), `tests/npc-self-parse-coverage.test.mjs` (`MIN_OFFERED_COUNT` line 48, the `owners[1758]` assertion at 290), `module.json` (`version`, `download`)
- Test: `tests/npc-self-parse-coverage.test.mjs`, `tests/module-manifests.test.mjs`

- [ ] **Step 1: Regenerate the golden** with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`. Confirm the diff moves every Stoke the Fervent row (the High Tormentor, its PFS copy and the Tormentor) from `characterLinkedEffect` to offered, removes the `Stoke the Fervent: 1758` owner entry, and changes nothing else except Claim Corpse.
- [ ] **Step 2: Re-point Claim Corpse.** In the owner map and every Claim Corpse row replace `[1674, 1685]` with `2301`; update the `owners[1758]` assertion (the ticket no longer owns Stoke) and add `owners[2301]` equal to `['Claim Corpse']`.
- [ ] **Step 3: Raise `MIN_OFFERED_COUNT`** by the number of offered rows the regenerated golden gained (read the golden's `offeredCount` before and after) and append "; #1584: +N (Stoke the Fervent rows)" to the comment.
- [ ] **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-ally-area-table.test.mjs tests/npc-ally-area-vocabulary.test.mjs tests/npc-ally-area-apply.test.mjs tests/dungeon-combat-ally-area-filters.test.mjs tests/dungeon-combat-ally-area-extras.test.mjs tests/agent-candidates-forced-strike.test.mjs tests/dungeon-combat-forced-strike.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#1584): Stoke the Fervent audit and Claim Corpse owner (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1584, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none expected (edits to existing files; the filter lives in `agent-candidates.mjs`). If a new file or a new import appears, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an Urdefhan High Tormentor with AI allies in earshot uses Stoke the Fervent; each ally gets the effect for the same rolled 2d4 rounds and each Strikes on its turn; with a player character in earshot the ability is not offered.
- **Owner review points:** (1) the 60 ft hearing radius is not in the text (the sibling battle cries state it); (2) the High Tormentor does not buff itself (the spec's wording: hearing allies) although the text's opening sentence says "itself and its allies"; (3) the offer is refused whenever any hearing creature is player-controlled; (4) an affected creature with only an ally in reach Strikes the ally, and with no Strike possible it is exempt; (5) Claim Corpse moves to #2301.
