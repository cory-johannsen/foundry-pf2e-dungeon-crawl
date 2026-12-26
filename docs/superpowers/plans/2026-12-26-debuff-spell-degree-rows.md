# Silent No-Op NPC Debuff Spells Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An NPC caster no longer casts a single-target save debuff spell that applies nothing: 18 spells get reviewed per-degree rows (5 fully modelled, 13 with a GM note for the unmodelled rider), 10 are never offered, and a ratchet fixture covers all 65 in-scope spells.

**Architecture:** Reviewed rows go in `data/spell-degree-rows.json` (#3685; pinned to the pack text by `descriptionHash`), used by the caster path already: `castDebuffSpellAndApplyCondition` (`dungeon-combat.mjs:11295`) first calls `castDebuffViaDegreeRow(SPELL_DEGREE_CORE, ...)` (#3900) which looks the spell up with `spellDegreeRowFor` (`scripts/spell-degree-cast.mjs:157`) and applies the row's degree through `applyNpcAbilityDegree`; a row replaces the parse (`parseConditionsByOutcome`, `agent-candidates.mjs`), which also fixes parsed-but-wrong spells. The never-offered list is a reviewed data record read by the scope check `isDebuffSpellInScope` (`scripts/combat-primitives.mjs:702`, called at `dungeon-combat.mjs:7849`) by `descriptionHash`, so a changed pack text reopens it. A fixture `tests/fixtures/debuff-spell-review.json` plus a ratchet test lists every in-scope spell as `parses`, `row` or `never offered` with the reason.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON data, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-debuff-spell-degree-rows-design.md` (Refs #3924, #3900, #3877, #3685).

**Depends on:** nothing unmerged (#3900 and #3685 are on `main`). Shares `data/spell-degree-rows.json` and `scripts/spell-degree-cast.mjs` with any open #3685 / #3799 follow-up: rebase.

## Global Constraints

- **Scope (the code's own):** `isDebuffSpellInScope`: single target ("1 creature"), a save, no damage, 1 to 3 actions, at least one labelled condition tag. 65 spells are in scope; 29 have a Failure or Critical Failure paragraph that parses to nothing while the text names a condition or duration; Paralyze (#3900) is one, so 28 remain. Texts are read from pf2e 8.7.2; the implementer re-reads every degree text from the pack, never from this plan.
- **Row, fully modelled (5):** Mind Games (failure Stunned 1, critical failure Stunned 2); Magical Fetters (failure Clumsy 3 plus a -10 ft Speed penalty for 1 minute, critical failure also Slowed 1 for the duration); Confusion (failure Confused 1 minute with the existing turn-end save that ends it, critical failure Confused 1 minute with no save); You're Mine (critical failure Controlled for 1 round); Manifestation of Spirits (failure Stupefied 3 for 1 minute, critical failure also Confused for 1 round).
- **Row plus per-degree GM note (13):** Heart's Desire, Synesthesia, Kiss the Ring, Heinous Future, Dominate (Controlled with the turn-end save; the only-on-a-new-order critical failure is a note), Roaring Applause, Infectious Comedy, Ghoulish Cravings, Coral Scourge, Ranage's Circle, Unending Tears, Vision of Beauty, Mask of Terror: the module applies each degree's modelled conditions and whispers the unmodelled rider (the specifier's reading; flagged for the owner: if a half-working spell should not be offered, these 13 move to never offered).
- **Never offered (10), with the reason in the fixture:** Wilding Word (conditions on "each time it damages you"), Root in Place and Cursed Metamorphosis (transformation), Amalgamizing Leap (fusion and teleport), Albatross Curse (roll twice on the next save), Charitable Urge (a forced gift), Tanglecurse (terrain and a d4 spore table), Divinity Leech (counters a divine spell), Achaekek's Clutch (a curse on persistent bleed), Temporal Distortion (a d4 picks one of three conditions). **Found in the spec:** the list names nine spells for "ten"; Task 1 re-derives the list from the 28 and reconciles the count before data is written (the tenth is the one of the 28 in no other group).
- **Row schema (existing validator, reused):** `{ key: "spell-degree|<slug>", name, spellUuid (Compendium.pf2e.spells-srd.Item.<id>), descriptionHash (14 hex), save, area: { kind: "single" }, degrees, reviewer, fixture }`; each degree `{ none, conditions: [{ slug, value, durationSeconds | targetNextTurnStart | actorNextTurnStart }], penalties: [{ type, value, selectors, durationSeconds }], immuneSeconds, gmNote?, turnEndSave? }`; `descriptionHash` values computed by a throwaway script from the pack text, never typed. A Speed penalty uses `penalties` with the `speed` selector (Task 1 confirms the validator and `applyNpcAbilityDegree` carry it); `gmNote` already exists and is whispered per target with `{dc}` substituted (`spell-degree-cast.mjs:262-266`); Confusion and Dominate use `turnEndSave` (#3799) where the text has a turn-end save.
- **Ratchet (`tests/fixtures/debuff-spell-review.json`):** one entry per in-scope spell (name, uuid, `outcome`: `parses` | `row` | `never offered`, `reason`, `descriptionHash` for the last two). The test fails on a new unreviewed pack spell, a `parses` spell with an empty degree, and a `row` or `never offered` hash that no longer matches the pack (reads `~/pf2e-data` tag `pf2e-8.7.2`, as the neighbouring table tests do).
- **Unchanged:** Paralyze and Enfeeble; the 36 already-parsing spells (only the empty-degree check). No parser change. `dungeon-combat.mjs` gets at most a one-line call. Agents never bump `module.json`. Deployment impact: world reload (data and module code).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| NPC spell | an item in `actor.spellcasting.contents[].spells.contents`; `system.description.value` is the text hashed by `descriptionHash` | dungeon-combat.mjs:11295; Task 1 live read-only |
| scope fields | `system.area` null, `system.target.value` "1 creature", `system.defense.save.statistic`, `system.damage` empty, `system.time.value` "1".."3" | combat-primitives.mjs:702 |
| table | `{ version: 1, note, entries: [row] }` | spell-degree-rows.json |
| degree outcome | `"criticalSuccess" | "success" | "failure" | "criticalFailure"` | spell-degree-cast.mjs:19 |
| speed penalty | `penalties[].selectors` includes `"speed"`, a status penalty of -10 (feet) | Task 1 |

## Review Focus

- Each row applies the right condition, value and duration per degree; a critical failure that says "as failure, but" carries both parts.
- A never-offered spell is not a candidate and no slot is spent; a changed pack text reopens it (hash mismatch).
- A "row plus note" spell whispers the rider once per target; nothing is applied by the note.
- The ratchet fails on a new unreviewed spell, an empty degree on a `parses` spell, and a hash change; Paralyze and Enfeeble are unchanged.
- A spell with a row but a changed text falls back to the parse, not to a half-applied row.

## File Structure

- Create `tests/fixtures/debuff-spell-review.json`, `tests/debuff-spell-review.test.mjs`, `data/spell-never-offered.json` (the reviewed never-offered list, rows `{ name, spellUuid, descriptionHash, reason, reviewer }`), `scripts/spell-never-offered.mjs` (loader and `isNeverOffered(spell)`), `tests/spell-never-offered.test.mjs`.
- Modify `data/spell-degree-rows.json` (18 rows), `scripts/combat-primitives.mjs` (the scope check consults `isNeverOffered`), `scripts/module.mjs` (load the never-offered table at ready, like `loadFireTable`), `tests/spell-degree-rows-table.test.mjs`, `tests/cast-debuff-degree-route.test.mjs`, `docs/architecture.md` / `GROUPS` if imports change.

---

### Task 1: Reads and the exact list

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Re-derive the 65 in-scope spells from the 8.7.2 pack with the code's own `isDebuffSpellInScope`, list the 29 whose Failure or Critical Failure parses to nothing (via `parseConditionsByOutcome`) and reconcile the 28 with the spec's 5 + 13 + never-offered groups (name the tenth never-offered spell); read each of the 28 degree texts; confirm `degreeRowProblems` and `applyNpcAbilityDegree` carry a `speed`-selector penalty and a per-degree `gmNote`, and how `castDebuffViaDegreeRow` reaches `spellDegreeRowFor` for a proxy-less NPC caster (`spell-degree-cast.mjs`, the `SPELL_DEGREE_CORE` of `dungeon-combat.mjs`); decide where the sync never-offered lookup sits (a module-level loaded table like `loadFireTable`, read by `isDebuffSpellInScope` at `dungeon-combat.mjs:7849`); read a live NPC spell's `system.description.value` shape (ops-verifier, read-only).

### Task 2: The never-offered list and the 18 rows

**Files:** Create and modify the files above.

**Interfaces:**
- Produces: `loadSpellNeverOffered(): Promise<void>`, `isNeverOffered(spell, hashOf?): boolean` in `scripts/spell-never-offered.mjs`; the 18 row entries; `tests/fixtures/debuff-spell-review.json`.

- [ ] **Step 1: Write the failing tests** (a live NPC caster with a prepared spell and a live-shaped target): each of the 5 full rows applies the right condition, value and duration per degree (incl. Magical Fetters' -10 ft Speed penalty and Confusion's turn-end save); a "row plus note" spell applies its modelled conditions and whispers the rider; a never-offered spell is not a candidate (`isDebuffSpellInScope` false) and one whose text changed is reopened; a row whose text changed falls back; the ratchet test (new unreviewed spell, a `parses` spell with an empty degree, a stale hash); Paralyze and Enfeeble unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/debuff-spell-review.test.mjs tests/spell-never-offered.test.mjs tests/spell-degree-rows-table.test.mjs tests/cast-debuff-degree-route.test.mjs tests/spell-degree-cast.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the loader and the scope-check call, then the data: for each of the 18 and the never-offered spells write the entry from the re-read pack text, with `descriptionHash` from a throwaway script, and the fixture.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/agent-candidates*.test.mjs`, the debuff and cast tests that import `isDebuffSpellInScope` (`grep -ln`), the source-pin tests that read `dungeon-combat.mjs` (if touched), the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` only if imports change (the new leaf imported by `combat-primitives.mjs` and `module.mjs`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch NPC caster with Mind Games and with Wilding Word and a scratch target: Mind Games applies Stunned on a failed save; Wilding Word is not offered (no slot spent).
- [ ] **Step 7: Commit** `git commit -m "feat(#3924): reviewed rows and never-offered record for silent debuff spells"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented if imports change.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: reviewed rows (Task 2); never-offered record read by the scope check (Task 2); the ratchet (Task 2); the 5 + 13 + 10 groups (Task 1 reconciles); Speed penalty and GM note schema check (Task 1); the four spec test groups (Task 2).
- Found beyond the spec: the spec's never-offered list names nine spells for "ten" (Task 1 reconciles); `gmNote` and `turnEndSave` already exist in the row schema, so no schema change is expected; the never-offered lookup needs a synchronous loaded table because the scope check is sync.
- Left to code reads at implementation: Task 1's list, schema and lookup-placement answers.
- Types: `isNeverOffered`, `loadSpellNeverOffered`, the row and fixture shapes are named the same in every task.
