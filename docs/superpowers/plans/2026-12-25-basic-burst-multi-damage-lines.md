# Basic-Save Bursts with Two Unlimited Damage Lines: One Damage Application Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A burst whose damage is two lines that hit every creature (Poisoned Bolts: 2d6 piercing plus 2d6 poison; Seiya! Soiya!: 3d10 sonic plus 4d6 mental) is rolled once for the ability and applied once per creature as one damage instance with several damage types (so a creature brought to 0 HP has its dying value raised once), and the validator rule that rejected a second unlimited line is lifted.

**Architecture:** In `scripts/npc-basic-burst-execute.mjs` build one `DamageRoll` from all of a row's lines (the formula joined by commas, as `applySpellshapeEffects` builds multi-part rolls at `dungeon-combat.mjs:~10890`), keyed by line index; per creature, apply it once through `applyBasicSaveDamage` with the lines that do not hit that creature dropped; the validator in `scripts/npc-basic-burst.mjs` drops its "limited by onlyTraits" rule for non-first lines; the audit stops reporting a second line as uncovered.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-multi-damage-lines-design.md` (Refs #3651, #3481, #3648, #3649, #3653).

**Depends on:** #3648's code for Seiya! Soiya! only (its "8 or fewer squares" wording uses the `whenSquaresAtMost` alias, plan `2026-12-25-basic-burst-squares.md`); Poisoned Bolts depends on nothing unmerged. The ticket gets `blocked` while #3648's code is unmerged (the dispatcher unblocks it); if the dispatcher prefers, the implementer ships Poisoned Bolts first and adds Seiya! Soiya! after #3648. Shared seam: the #3647, #3649, #3650 plans edit the same validator and executor, so later merges rebase.

## Global Constraints

- **Texts (pf2e 8.7.2; read each from the pack, never memory):** Poisoned Bolts (Ratfolk Shank Squad): 2d6 piercing plus 2d6 poison, Reflex DC 22, 10-ft burst within 60 ft, shrinking to 5 ft at 2 segments. Seiya! Soiya! (Dancing Night Parade): 3d10 sonic plus 4d6 mental, Will DC 41, 10-ft burst within 20 ft, "8 or fewer squares" shrink (#3648). The pack's own enricher is one roll with two parts (`@Damage[3d10[sonic],4d6[mental]|options:area-damage]`). **Rows that wait:** Fire in the Hole! (Brastlewark Sapper Squad: critical failure Deafened 1 round; needs #3649's `riders`) and Apocalyptic Roar (Executor Archdragon x2: once per day; needs #3653). **Out of scope:** Laruhao's "Dance, Puppets, Dance!" (a leader commanding an ally troop's ability as a reaction; the reporter is asked to ticket it, when the dispatcher says).
- **One damage application per creature (RAW):** the whole effect is one damage instance with several damage types. The executor rolls ALL of the row's lines once for the ability (shared dice for every creature), keyed by line index (`rolls` keyed by index, not `formula|type`, so two lines of one type cannot collide), posts ONE chat roll ("2d6 piercing + 2d6 poison"), and for each creature calls `applyBasicSaveDamage(roll, outcome, victim, combatant, { rollOptions })` exactly once with that creature's roll variant (the lines that do not hit it, by `onlyTraits`, dropped). Basic scaling stays `applyBasicSaveDamage`'s (half, none, double). Task 1 fixes how the per-creature variant is built without re-rolling the dice.
- **The validator:** `damage[i]` for `i > 0` may be unlimited or trait-limited; `damage[0]` stays unlimited (the first line hits every target); the rule "damage[i] must be limited by onlyTraits" is removed, other rules unchanged (`DAMAGE_RE`, a non-empty list, `onlyTraits` a non-empty trait list when present). A row with no `onlyTraits` and two lines is the new valid shape. Sacred Salvo's row and every shipped row are unchanged and keep passing, now through the single-application path.
- **Audit:** the "second damage line no trait limits" reason is dropped; Poisoned Bolts and Seiya! Soiya! classify covered; Fire in the Hole! and Apocalyptic Roar classify "waiting on riders" / "waiting on frequency"; Laruhao's text is not a match. A changed pack text (its `descriptionHash`) disables its row.
- No new files, fields or core collaborators: `BASIC_BURST_CORE` and `dungeon-combat.mjs` are untouched. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| damage roll | a pf2e `DamageRoll` from `CONFIG.Dice.rolls`; a multi-part formula `(2d6)[piercing],(2d6)[poison]` evaluates to one roll whose instances are the parts | the enricher `@Damage[2d6[piercing],2d6[poison]]` | dungeon-combat.mjs:~10890 (`applySpellshapeEffects`) |
| scaling | `roll.alter(0.5, 0)` / `roll.alter(2, 0)` return a new roll (instances kept); `applyDamage({ damage, token, outcome, rollOptions: Set })` | n/a | dungeon-combat.mjs:10815 |
| target traits | `victim.actor.system.traits.value` an Array (a Set is read too) | n/a | npc-basic-burst.mjs `damageLinesFor` |
| dying | one `applyDamage` call to 0 HP raises dying once; a second call on a dying creature raises it again | n/a | the spec's reason |
| row | `damage: [{ formula, type, onlyTraits? }]` | the item description HTML | npc-basic-burst.mjs |

## Review Focus

- A creature at 1 HP that fails the save is damaged once and its dying value rises once, not twice (one `applyBasicSaveDamage` call per creature, asserted in the test).
- A creature with piercing resistance 5 and poison immunity gets each instance reduced separately (pf2e applies IWR per instance); a success halves each instance; a critical success takes none.
- Sacred Salvo still gives its vitality line to undead only, and a non-undead gets one application of the bludgeoning alone.
- The roll is posted once; every creature in the burst shares the same dice.
- Two lines of one damage type do not collide in the keyed roll map.
- A changed pack text disables the row; Fire in the Hole! and Apocalyptic Roar stay cards.

## File Structure

- Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `tools/audit-basic-burst-saves.mjs`, `data/npc-basic-burst-saves.json`, `tests/fixtures/npc-basic-burst-slice.json`; extend `tests/npc-basic-burst.test.mjs`, `tests/npc-basic-burst-execute.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`; docs only if an import changes.
- Create `tests/npc-basic-burst-multi-line.test.mjs`.

---

### Task 1: Read how pf2e builds and halves a multi-instance roll

**Files:** none (read-only; the result is a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): on a live pf2e 8.7.2, evaluate `new DamageRoll("(2d6)[piercing],(2d6)[poison]")` and read its `instances` (each `{ type, total, formula }`), the result of `alter(0.5, 0)` and `alter(2, 0)`, and how `applyDamage` reduces each instance by resistance and immunity (use a scratch creature with piercing resistance 5 and poison immunity); then determine how to build a roll for a creature that a trait-limited line misses without re-rolling dice: (a) a new `DamageRoll` from the evaluated roll's JSON with the missing line's instance removed (`Roll.fromData` of the filtered `terms`), or (b) one evaluated roll per line (`roll.alter` of each) combined into a fresh evaluated roll with the same terms. Record the chosen route, which must keep one chat message for the one roll and one `applyDamage` per creature. Also confirm a creature at 1 HP brought to 0 by one multi-instance `applyDamage` is dying once (value 1, 2 on a critical failure's doubled roll is still one raise).

### Task 2: The validator rule and the single application

**Files:** Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`; Test `tests/npc-basic-burst.test.mjs`, `tests/npc-basic-burst-execute.test.mjs`, `tests/npc-basic-burst-multi-line.test.mjs`.

**Interfaces:**
- Produces: `rollFormulaFor(lines): string` (the comma-joined `(formula)[type]` for a list of lines); `victimRollFor(rolls, entry, victimActor)` returning the one roll for that creature built by the Task 1 route (the shared roll itself when every line hits it); the executor's `rolls` map keyed by line index.

- [ ] **Step 1: Write the failing tests** (unlinked Ratfolk Shank Squad and Dancing Night Parade from the real pack items; `DamageRoll` and `core` spies per the existing tests; creatures with live-shaped actors: `system.traits.value` an Array, resistances): `validateBasicBurstTable` accepts two unlimited lines (no `onlyTraits` on `damage[1]`) and still rejects an unlimited `damage[0]` with `onlyTraits`, a malformed formula and an empty `onlyTraits`; `executeBasicBurst` rolls once (one `DamageRoll` evaluated, one `toMessage`), calls `applyBasicSaveDamage` exactly once per creature (a creature at 1 HP that fails is damaged once; dying raised once via the spy count), applies half on a success and nothing on a critical success; with a creature that has piercing resistance 5 and poison immunity the one roll carries both instances to `applyDamage`; Sacred Salvo (real item) gives a non-undead one application of the bludgeoning alone and an undead one application of both, from the same dice; two lines of one type do not collide; the `rolls` map is keyed by index.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-basic-burst-multi-line.test.mjs tests/npc-basic-burst.test.mjs tests/npc-basic-burst-execute.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** remove the "limited by onlyTraits" push in `rowProblems`; in `executeBasicBurst` replace the per-line `rolls` roll and per-line apply loop (`npc-basic-burst-execute.mjs:~93-125`) with one `DamageRoll` of `rollFormulaFor(entry.damage)`, one `toMessage` ("2d6 piercing + 2d6 poison"), and per victim one `applyBasicSaveDamage` of `victimRollFor(...)`; `damagedIds` and the card line keep their meaning (the card still lists the lines that hit that creature); a roll failure still yields the GM note (apply by hand).
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-basic-burst-wiring.test.mjs`, `tests/area-damage-option.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3651): a basic burst applies all its damage lines as one instance"`.

### Task 3: The audit, the rows and the live check

**Files:** Modify `tools/audit-basic-burst-saves.mjs`, `data/npc-basic-burst-saves.json`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md` (only if an import changed); Test `tests/audit-basic-burst-saves.test.mjs`, `tests/npc-basic-burst-multi-line.test.mjs`.

- [ ] **Step 1: Write the failing tests:** the audit classifies Poisoned Bolts and Seiya! Soiya! (real texts from the fixture slice) covered, Fire in the Hole! "waiting on riders", Apocalyptic Roar "waiting on frequency", and reports no text under the old "second damage line" reason; each shipped row's `descriptionHash` equals the pack item's; at 4/3 segments Poisoned Bolts' burst is 10 ft and at 2 segments 5 ft; Seiya! Soiya! shrinks on the squares threshold (#3648's alias, 8 squares = 2 segments); a changed pack text disables each row; Fire in the Hole! and Apocalyptic Roar match no row.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/audit-basic-burst-saves.test.mjs tests/npc-basic-burst-multi-line.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** drop the audit's "second damage line no trait limits" reason and add the two waiting reasons; write the two rows (hashes by `descriptionHash` in a throwaway script from the pack items, never typed; each with a `reviewer` line citing the pack text and this plan; Seiya! Soiya! only once #3648's alias is on `main`); add the real items to the slice fixture.
- [ ] **Step 4: Run to verify pass:** the two files plus `tests/npc-basic-burst*.test.mjs` and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Ratfolk Shank Squad uses Poisoned Bolts on a scratch creature at 1 HP that fails the save: one damage application, dying 1 not 2; on a creature with piercing resistance and poison immunity each instance is reduced separately; Sacred Salvo still gives vitality to undead only.
- [ ] **Step 6: Commit** `git commit -m "feat(#3651): Poisoned Bolts and Seiya! Soiya! basic-burst rows"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented only if an import changes.
- Live check (Task 3 Step 5); the ticket goes to `verification`. After merge, when the dispatcher says: a File request to the reporter for a leader commanding an ally troop's burst as a reaction (Laruhao's Dance, Puppets, Dance!).

## Self-review

- Spec coverage: one roll for the ability and one application per creature (Task 2); the validator rule lifted and Sacred Salvo unchanged (Task 2); the two rows (Task 3) and the two waiting ones (audit, Task 3); the first task checks how pf2e builds and halves a multi-instance roll (Task 1); the five spec tests (Tasks 2-3).
- Found beyond the spec: building a per-creature variant of the shared roll for a trait-limited miss is the one open mechanism, so Task 1 fixes it (JSON filter or recombination) before code; `applySpellshapeEffects` is the module's precedent for a comma-joined multi-part `DamageRoll`; Seiya! Soiya!'s row needs #3648's squares alias, so the ticket is `blocked` on that code (the other three plans on the same files cause rebases only).
- Left to code reads at implementation: the Task 1 route, each row's range, DC and lines from the pack item, and the card wording.
- Types: `rollFormulaFor`, `victimRollFor`, `rolls` (keyed by index), `damage`, `onlyTraits` are named the same in every task.
