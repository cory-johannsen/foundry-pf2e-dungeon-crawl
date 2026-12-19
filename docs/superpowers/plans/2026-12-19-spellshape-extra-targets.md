# Spellshape `extraTargets` Executor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI caster with Split Shot (sorcerer 4) or Split Hex (witch 18) can set the spellshape and have the next qualifying spell hit a second target: Split Shot rolls one attack against both ACs and deals half damage with no riders to the second target; Split Hex casts the harmful hex at maximum rank minus 2 against both targets.

**Architecture:** The pending-spellshape machinery (`spellshape-pending.mjs`, `spellshape-state.mjs`, #1120/#1856) already carries a record, filters candidates and passes `spellshapeCastOptions(candidate)` to the cast executors. This plan (1) makes `extraTargets` executable with two reviewed, hash-pinned entries (`mode` `singleRollHalf` and `lowerRank`), (2) lets `applyPendingSpellshape` pair each qualifying candidate with a second target taken from its sibling candidates, and (3) adds `scripts/spellshape-extra-targets.mjs` with the two executors, entered through one call-through line in the `castAttack` and `cast` dispatch branches of `dungeon-combat.mjs` (~16240-16275, #2388). The existing single-target executors are not edited.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-spellshape-extra-targets-design.md`. Refs #2162, #1856, #1574.

## Global Constraints

- **Pack text (8.7.2), quoted.** **Split Shot** (`feats/class/sorcerer/level-4/split-shot.json`; 1 action; traits concentrate, sorcerer, spellshape; `descriptionHash` `04149f2531b1d0`): "You fragment a ranged spell. If your next action is to Cast a Spell without a duration that requires an attack roll against a single target, you can choose a second target within range. You roll a single attack roll and compare the result to the AC of both targets. This counts as one attack for your multiple attack penalty. To the second target, the spell deals half the amount of damage it would normally deal and has no effects beyond the spell's initial damage (such as imposing conditions or penalties)." **Split Hex** (`feats/class/witch/level-18/split-hex.json`; 1 action; traits concentrate, spellshape, witch; hash `06509937b035b7`): "You siphon some of the power from an offensive hex you cast to direct it at a second target as well. If the next action you use is to Cast a Spell to cast a harmful hex with a single target, reduce its rank by 2 (making it 2 ranks lower than the maximum spell rank you can cast). If you do, you can select a second target for that hex to affect." The hashes are `descriptionHash` of the feat text, printed by the planner; the worker re-prints them from the world.
- **The two reviewed entries (spec 1),** in `FEAT_STATE_META` and `FEAT_ALLOWLIST.caster` (`feat-action-allowlist.mjs` ~55, ~101): `"split-shot": { modification: { kind: "extraTargets", count: 1, mode: "singleRollHalf" } }` and `"split-hex": { modification: { kind: "extraTargets", count: 1, mode: "lowerRank" } }`. `classifySpellshape` (`spellshape-state.mjs` ~88) reads only closed one- or two-sentence templates, so it gets a **pinned-hash branch**: when `descriptionHash` of the full text equals one of the two hashes above it returns `parses-with-modification` with that entry's modification; any other text stays `spellshape` (a changed text disables the entry). `validateModification` (`spellshape-state.mjs` ~44) for `extraTargets` accepts only `count === 1` and `mode` one of the two (a wrong pair is invalid). `extraTargets` joins `EXECUTABLE_KINDS` (`spellshape-pending.mjs` ~17); `modificationRunnable` accepts it when `count === 1` and the mode is known.
- **Eligibility (spec 2):** Split Shot: a `castAttack` candidate whose spell has **no duration** (`system.duration.value` empty, not sustained) and whose target is single. Split Hex: a `cast` or `castAttack` candidate whose spell has the `hex` trait and a single target, that is harmful (it targets an opponent: every candidate the builders emit is against an opponent), and whose reduced rank is castable (below). `castArea`, `castDebuff` and others are filtered out as other modifications are. The candidates carry the spell's `traits` (Array) and `hasDuration` (boolean) from the ready lists (Task 2).
- **Pairing (spec 3):** each qualifying candidate is rewritten into a pair: `spellshape.extraTargets = { mode, secondTargetId, secondTargetName }`, `secondTargetId` the **first sibling candidate of the same spell and entry** with a different `targetId` (the builders already filtered siblings by the spell's own range and sight, so "within the spell's range" holds); "best" is the builders' order (nearest first, as they emit). A candidate with no sibling stays a single-target cast without the modification (it is filtered out, as an inapplicable modification is, since the rule says the shape applies to the next spell). The summary names the feat and both targets. The module chooses the second target (owner-review; the rules let the caster choose).
- **Split Shot cast (spec 4):** one cast (`castSpellEntry`), **one** `spell.rollAttack(null, 1, { target })` against the first target (it counts as one attack: `attacks: 1`, one MAP increment), the roll's total compared with the second target's AC through `degreeVsDc(total, ac, natural)` (`combat-primitives.mjs` ~3055; `DEGREE_OUTCOMES` maps 0-3 to the outcome strings). First target: the existing `applyAttackSpellOutcome` (unchanged). Second target: on a hit (`success`/`criticalSuccess`) the spell damage is rolled once through `spell.rollDamage({ target, outcome })`, scaled by the second target's own degree (doubled on a critical success, as `applyAttackSpellOutcome` does, ~11000), **then halved** (`roll.alter(0.5 * multiplier, 0)`), and applied through `target.actor.applyDamage({ damage, token, outcome })`; **no** rider, condition or `applySpellshapeEffects` for the second target. Immunity to critical hits is read as the first target's path does (`immuneToCriticalHits`). A miss deals nothing.
- **Split Hex cast (spec 5):** the spell is cast at rank `maxRank - 2` (floor 1): cantrip hexes at their auto-heightened rank minus 2, other hexes through a variant (`spell.loadVariant({ castRank })` or the cast option Task 1 Step 1 finds in 8.7.2) and a slot of that rank (`hasSpellSlotRemaining` at that rank); a hex with no castable reduced rank is not offered. After the cast, the existing single-target resolution (`applySaveSpellOutcome` for a `cast` hex, the attack path for a `castAttack` hex) runs once for each of the two targets; each rolls its own save or attack. `maxRank` = `ceil(actor.level / 2)` for a character (`actor.system.spellcasting` maximum rank read live, Step 1).
- **Fallback (spec 6):** at execution the second target is re-resolved (`resolveOpponentForTurn`, still alive, still within range and sight); if it is no longer legal the spell resolves against the first target as a normal cast (Split Hex then at the normal rank) and the record is consumed: the card says so.
- **Display (spec 7):** the card (`recordAgentAction` summary) names the feat and both targets, with a line "second target: half damage, no effects" for Split Shot and "cast at rank N" for Split Hex.
- **Left out:** `changeDamageType` (Chaotic Spell, #2163), every other spellshape feat, a second target chosen by a player or by an AI model (the module chooses).
- New code goes outside `scripts/dungeon-combat.mjs` (#2388): two call-through lines only. Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2162, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat `system.description.value`, `system.traits.value`, `system.actions.value` | HTML, Array, 1 | read through `actor.itemTypes.feat`/`action`; `traits.value` an Array live; Step 1 prints the hash from a live sorcerer and witch |
| pending record | `{ slug, modification, setAtAction }` | the turn-state `pendingSpellshape` (`spellshape-pending.mjs` `pendingRecord`); candidates carry `spellshape: { slug, modification, baseSummary, extraTargets? }` |
| spell `system.duration` | `{ value: "", sustained: false }` (a string value, not `{ value, unit }`) | `parseSpellDurationSeconds(spell.system.duration)` reads this shape (`spell-region.mjs` ~33); empty means no duration |
| spell `system.traits.value`, `system.target.value`, `system.time.value` | Array, `"1 creature"`, `"2"` | Array / string; `hex` is read from the Array |
| spell `rank`, cast rank | `system.level.value` | `SpellPF2e#rank` the cast rank, `castRank(spell)` (`npc-reactions-spells.mjs`) the module's reader; Step 1 prints how 8.7.2 casts a heightened variant |
| attack message | n/a | `game.messages.contents.at(-1).flags.pf2e.context.outcome` and `rolls[0].total`/natural d20 (`naturalD20`, as `castAttackSpellAndApplyRoll` reads) |
| target AC | `system.attributes.ac.value` | `target.actor.attributes.ac.value` (a number on the live actor); the module reads it through the same helper the strike path uses |
| candidate lists | n/a | `castAttack`/`cast` candidates `{ id, type, spellId, entryId, targetId, cost, summary }`, plus `traits`, `hasDuration` added here |

Type branches: Split Shot versus Split Hex; attack versus save hex; hit, critical hit and miss on each target; second target legal versus illegal at execution; critical-hit immune target; cantrip versus slotted hex.

## Review Focus

- A spell with a duration, an area spell and a non-hex spell never get the modification; a changed feat text disables the entry (Tasks 1 and 2).
- One attack roll, one MAP increment, two degrees: the second target's damage is half after degree and doubling and carries no rider (Task 3).
- Split Hex casts at maximum rank minus 2 and both targets resolve; a hex with no castable lower rank is not offered (Tasks 2 and 3).
- A second target that dies or moves out of range between offer and cast turns the cast into a normal single-target cast and still consumes the record (Task 3).
- With no second target available the modification is not offered rather than silently wasted (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test sets the real pending record from a live-shaped Split Shot item, builds candidates with the real builders and `applyPendingSpellshape`, then runs the real dispatch seam with a stubbed `rollAttack`; it must **fail** while the allowlist entry, the pairing or the dispatch line is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** rolling a second attack for the second target (Task 3); halving before doubling (Task 3); applying the rider to the second target (Task 3); casting Split Hex at the normal rank (Task 3); offering the modification on a spell with a duration (Task 1); changing the pinned hash (Task 1).

---

### Task 1: Make `extraTargets` valid, pinned and offered

**Files:**
- Modify: `scripts/spellshape-pending.mjs` (`EXECUTABLE_KINDS`, `modificationRunnable`, `applies`, `describeModification`, `applyModificationToCast`, `applyPendingSpellshape` pairing), `scripts/spellshape-state.mjs` (`validateModification` `extraTargets` case, `classifySpellshape` pinned-hash branch), `scripts/feat-action-allowlist.mjs` (`FEAT_ALLOWLIST.caster`, `FEAT_STATE_META`)
- Test: `tests/spellshape-extra-targets-state.test.mjs` (new); neighbours `tests/feat-action-allowlist.test.mjs` (its expected key list and `caster` set are updated to include the two slugs), `tests/spellshape-state.test.mjs`, `tests/spellshape-pending.test.mjs` (`ls tests | grep -i spellshape`), and `tests/fixtures/caster-feat-audit.json` (the two entries' outcome moves to `parses`: regenerate with `tools/audit-archetype-feats.mjs` per its header)

**Interfaces:**
- Consumes: `descriptionHash` (`npc-prose-table.mjs`), `degreeVsDc` not here.
- Produces: `applyPendingSpellshape(candidates, pending)` rewrites an eligible candidate with `spellshape.extraTargets = { mode, secondTargetId, secondTargetName }` and a summary naming both targets, and filters an ineligible or unpaired one; `applyModificationToCast` returns `{ extraTargets: { mode, secondTargetId }, label }` for the new kind; `describeModification` returns `+1 target (half damage)` / `+1 target (rank -2)`.

- [x] **Step 1 (live gate, worker, read-only):** on a live sorcerer with Split Shot and a witch with Split Hex print each feat's `system.description.value` hash (expect `04149f2531b1d0` and `06509937b035b7`; if different, stop and tell the dispatcher) and `system.traits.value`; on a witch print how a cantrip hex and a slotted hex cast at a lower rank in 8.7.2 (`spell.loadVariant({ castRank })`, the `rank` option of `entry.cast`, or neither) and the maximum spell rank the actor reads; paste on #2162.
- [x] **Step 2: Write the failing tests** (compendium-shaped and live-shaped feat items and candidates): `validateModification` accepts `{ kind: "extraTargets", count: 1, mode: "singleRollHalf" | "lowerRank" }` and rejects count 2, an unknown mode and a missing mode; `classifySpellshape` returns `parses-with-modification` for the exact pack text of each feat and `spellshape` for the text with one word changed; `featStateMeta("split-shot")` and `("split-hex")` return the reviewed entries; `applyPendingSpellshape` for Split Shot: a `castAttack` candidate with `hasDuration: false` is rewritten and paired with its sibling (summary names both), one with `hasDuration: true`, a `cast` candidate, a `castArea` candidate and a lone candidate with no sibling are filtered; for Split Hex: a `cast` or `castAttack` candidate with the `hex` trait is paired, without the trait is filtered; `applyModificationToCast` returns the `extraTargets` options and the label; an unrelated pending record behaves exactly as before (regression). FAIL.
- [x] **Step 3: Implement.** The pairing helper `pickSecondTarget(candidate, all)` is exported from `spellshape-pending.mjs` (pure, import-free like the rest of the file).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/spellshape-extra-targets-state.test.mjs tests/feat-action-allowlist.test.mjs tests/spellshape-state.test.mjs tests/spellshape-pending.test.mjs` (plus the audit-fixture test for the caster group): PASS.
- [x] **Step 5: Commit** (`#2162: extraTargets entries and pairing`).

### Task 2: The candidates carry what eligibility reads

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`buildSpellCandidates` ~257 and `buildAttackSpellCandidates` ~668: copy `traits` and `hasDuration` from the ready-list entry onto each candidate), `scripts/dungeon-combat.mjs` (**the ready-list builders only, #2388:** the `readySpells` (~7481) and `readyAttackSpells` (~7686) `.map` objects gain `traits: Array.from(spell.system?.traits?.value ?? []), hasDuration: !!String(spell.system?.duration?.value ?? "").trim()` and, for a hex, `lowerRankCastable`)
- Test: `tests/agent-candidates-spell-traits.test.mjs`

**Interfaces:**
- Produces: `cast` and `castAttack` candidates with `traits: string[]`, `hasDuration: boolean`, and `lowerRankCastable: boolean | undefined` (true when Split Hex can cast this spell at `maxRank - 2` with a slot or as a cantrip; only set for `hex` spells).

- [x] **Step 1: Write the failing tests:** the builders pass `traits`, `hasDuration` and `lowerRankCastable` through unchanged; a spell without them yields candidates exactly as today (deep-equal to the old fixtures); the Split Hex eligibility in Task 1 uses `lowerRankCastable !== false`. FAIL.
- [x] **Step 2: Implement** the two builder copies and the two ready-list fields.
- [x] **Step 3: Run to verify they pass,** neighbours `tests/agent-candidates.test.mjs` unchanged. PASS.
- [x] **Step 4: Commit** (`#2162: spell candidates carry traits and duration`).

### Task 3: The two executors

**Files:**
- Create: `scripts/spellshape-extra-targets.mjs` (`castSplitShot`, `castSplitHex`)
- Test: `tests/spellshape-extra-targets-execute.test.mjs`

**Interfaces:**
- Consumes: Task 1's candidate field `spellshape.extraTargets`; `core = { castSpellEntry, rollAttackSpell, applyAttackSpellOutcome, applySaveSpellOutcome, resolveOpponent(combat, combatant, id), inRangeAndSight(combat, combatant, target, candidate), degreeVsDc, naturalD20, immuneToCriticalHits, applyDamage(target, roll, outcome), suppressDialogs(run), lowerRankCast(entry, spell, rank) }`.
- Produces: `castSplitShot(combat, combatant, candidate, core) -> Promise<outcome | null>` (the first target's outcome, as `castAttackSpellAndApplyRoll` returns); `castSplitHex(combat, combatant, candidate, core) -> Promise<outcome | null>`; both set `executionResult.splitNote` text for the card and return null when the cast never started (the record is kept and the action not spent, as `spellshapeCastFailed` expects).

- [x] **Step 1: Write the failing tests:** (Split Shot) one `rollAttack` call whatever the number of targets; the first target resolved through `applyAttackSpellOutcome` unchanged; a second target with a higher AC than the roll's total misses and takes nothing, with a lower AC takes `rollDamage` scaled by its own degree then halved; a critical success on the second target is doubled **then** halved (net 1x of the rolled damage), a plain success half; no rider call for the second target; a critical-hit-immune second target is not doubled; the second target no longer legal or dead: the cast resolves as a normal single-target attack and the card says so; (Split Hex) the cast uses rank `maxRank - 2` through `lowerRankCast`, `applySaveSpellOutcome` runs once per target with each target's own save, the second target skipped when no longer legal; a hex with no castable lower rank returns null without casting; the dialogs are suppressed and restored around both; a throwing second-target step is caught and the first target's result stands. FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** (`#2162: Split Shot and Split Hex executors`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (**two call-through lines, #2388:** in the `castAttack` branch (~16267) `executionResult = candidate.spellshape?.modification?.kind === "extraTargets" ? await castSplitShot(combat, combatant, candidate, SPLIT_CORE) : <existing call>;` and the same for the `cast` branch with `castSplitHex`; `export const SPLIT_CORE = Object.freeze({ ... })` assembled from the helpers in `Interfaces` above; the import), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/spellshape-extra-targets-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see Wiring-red): live-shaped sorcerer and two enemies, the real record, the real builders, the real dispatch seam. FAIL while any wiring is absent.
- [x] **Step 2: Add the wiring.**
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/spellshape-extra-targets-wiring.test.mjs tests/spellshape-extra-targets-execute.test.mjs tests/spellshape-extra-targets-state.test.mjs tests/agent-candidates-spell-traits.test.mjs` and the neighbours `tests/spellshape-pending.test.mjs tests/spellshape-state.test.mjs` (unchanged). PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [x] **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, new imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification, ops-verifier):** a sorcerer with Split Shot and a ranged attack cantrip against two goblins: the AI sets the shape then casts; one attack card, two degrees, the second goblin takes half damage and no condition; the multiple attack penalty rose by one. A witch with Split Hex and a save hex cantrip: cast at max rank minus 2, both targets roll their saves. Note results on the ticket.
- [x] **Step 7: Commit** (`#2162: wire the extra-targets spellshape`).

---

## Gate

- **Architecture impact:** one new `scripts/` file and an import in `dungeon-combat.mjs`; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) the two allowlist entries (Split Shot and Split Hex, hash-pinned) are the owner's to approve under the umbrella rule, since the allowlist is an owner-approved list; the dispatcher has the owner see them before a worker merges Task 1; (2) the module picks the second target (the builders' first other candidate, nearest first); the rules let the caster choose; (3) Split Shot halves **after** degree and doubling ("half the amount of damage it would normally deal"): a critical hit on the second target nets 1x the rolled damage; (4) Split Hex scope: only hexes that are cantrips or have a castable slot at maximum rank minus 2 are offered, and only `cast`/`castAttack` hex candidates (a hex that is a condition-only `castDebuff` is not in the supported spell types today); (5) the planner's reading that the second target's damage uses the one damage roll scaled by the second target's own degree, not a second roll.
- **Ordering:** Task 1, then 2, then 3, then 4. `agent-candidates.mjs` and `dungeon-combat.mjs` seams overlap other open plans (#2494, #1991): run one at a time. #2163 (Chaotic Spell, `changeDamageType`) is independent.
