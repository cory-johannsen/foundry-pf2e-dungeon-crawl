# Double Spellstrike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI magus can use Double Spellstrike (level 19, 2 actions, once per day, charged Spellstrike): two eligible spells whose combined rank is 10 or less, each spending its own slot, one Strike at the current multiple attack penalty, both spell outcomes applied from that one Strike result.

**Architecture:** One reviewed entry in `MAGUS_FEATS` (`kind: "doubleSpellstrike"`) pinned by `verifiedText`. A pure pair builder in `scripts/spellstrike.mjs` decides which pairs fit. The vocabulary builder (`computeSpellstrikeVocabularyEntries`) offers pair entries; `executeSpellstrike` takes an optional second spell and runs the existing cast, Strike and post-roll appliers once per spell. Split Spellstrike stays unmodeled (#2246).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-double-spellstrike-design.md`

## Global Constraints

- Combined rank of the two spells is 10 or less; a cantrip counts as half the Magus's level rounded up (spec). Both spells pass `spellstrikeEligibleSpell` (`scripts/spellstrike.mjs:29`).
- Once per day: the item's own `system.frequency` (`{ max: 1, per: "day" }`), spent through `spendTargetedFeatUse(item)` (`dungeon-combat.mjs:27375`), offered only while `frequency.value > 0` (the Rapid Recharge pattern, `dungeon-combat.mjs:10944`).
- One charge spent, one Strike at the current MAP, `attacks: 2` as for one Spellstrike. Both outcomes go through the existing `applyAttackSpellOutcome` (`dungeon-combat.mjs:21548`) and `applySaveSpellOutcome`.
- `verifiedText` pins are exact substrings of the 8.7.2 action text (`packs/pf2e/actions/class/magus/double-spellstrike.json`); a drifted text disables the entry.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1873, stays open". The ticket goes to `verification` after merge (a live level-19 AI magus using Double Spellstrike once).

## Review Focus

- The same spell twice with one slot (prepared: one unexpended instance; spontaneous: one slot left): not offered (Task 1 pair builder, Task 2 re-check).
- Two focus spells with one focus point: not offered; a cantrip plus a focus spell spends one point (Task 1).
- The target is defeated by the first spell's damage: the second spell is skipped and its slot is still spent (Task 3).
- Strike critical failure: both spells disrupted, both slots spent, no spell effect (Task 3).
- Daily use already spent, or the charge gone between the offer and the execution: nothing is spent and the turn continues (Task 3).
- The class-feature `feat` item named `double-spellstrike` (passive, different text) must not warn or be offered; only the `action` item is the entry (Task 1).

## Planner findings

- **Two items share the slug.** `class-features/magus/double-spellstrike.json` (a passive `feat`, text "You gain the Double Spellstrike activity") and `actions/class/magus/double-spellstrike.json` (the 2-action `action`, frequency once per day). The vocabulary loop reads `[...feat, ...action]` and `findMagusFeat` warns once on a pin mismatch, so the entry carries `itemType: "action"` and `findMagusFeat` returns null silently for another type.
- **`parseFeatRequirements` already reads the Requirements line** as `spellstrikeCharged` (`tests/marked-target-requirements.test.mjs:133` lists `double-spellstrike`), so no requirement work is needed; the entry only needs `featActionCost` (2 actions) and the frequency check.
- **How the second outcome applies to one Strike result (the spec's open question).** The Strike is rolled once. `executeSpellstrike` already selects `chosen = { target, outcome }`; Double Spellstrike is single-target, so `chosen` is that one foe and both spells apply to it in order (the higher-rank spell first, the cantrip last): an attack spell takes the Strike's outcome as its attack roll (`applyAttackSpellOutcome(combatant, target, spell, outcome)`, a critical hit doubles as the applier already does); a save spell makes the target roll its own save (`applySaveSpellOutcome`), once per spell; a critical failure disrupts both. If the target is already defeated after the first spell, the second is skipped (nothing to affect), its slot already spent.
- **How a failed cast restores the charge (the spec's open question), and a deviation to flag.** The spec's "a failed cast of either restores the charge and spends nothing" is achievable only for the first cast: `castSpellEntry` (`dungeon-combat.mjs:13253`) spends the slot when it casts, and the module has no way to refund a slot. Both picks are re-validated before any cast (`resolveSpellstrikePick`, which already checks slot and focus). Behavior: the first cast throws → restore the charge, spend nothing (the frequency is spent only after the first cast succeeds), return `performed: false`, as today. The second cast throws after the first succeeded → the first slot is gone, so the Spellstrike proceeds as an ordinary one-spell Spellstrike with the first spell (the Strike is made, the charge and the daily use stay spent) and a GM note names the failed second spell. This differs from the spec sentence; it is raised as an owner-review point rather than refunding a slot.
- **Rank rules the spec leaves open.** `spellstrikeSpellRank` (`spellstrike.mjs:17`) returns the heightened or base rank, which for a cantrip is not "half level". `spellstrikeRayRank` (`dungeon-combat.mjs:~28455`) already computes `ceil(level / 2)` for a cantrip; Task 1 moves that into `spellstrike.mjs` as a pure `effectiveSpellRank(spell, actorLevel, recorded)` and also applies it to a focus spell (a focus spell is cast at half the caster's level rounded up in PF2e). The spec names only cantrips; the focus extension is raised as an owner-review point.
- **Pair slot accounting.** `hasSpellSlotRemaining` (`agent-candidates.mjs:756`) answers per spell. A pair needs per-pair accounting: the same spell twice needs two unexpended prepared instances (or two spontaneous slots at that rank); two different spells of the same rank on a spontaneous entry need two slots; two focus spells need two focus points. Task 1's builder takes a `slotsAvailable(entry, rank)` count so it stays pure.
- **Vocabulary identity.** The model's pick matches on `(slug, targetId)` (`buildFeatCandidates`, `agent-candidates.mjs:~1525`), so each pair needs a unique slug, and the second spell's ids ride new `SPELLSTRIKE_FIELDS` entries.

---

### Task 1: The reviewed entry, rank rule and pair builder (pure)

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS`, `findMagusFeat`), `tests/feat-population-audit.test.mjs` (`reviewed` list), `tests/fixtures/magus-gunslinger-feat-audit.json` only if `tools/audit-archetype-feats.mjs` regenerates it differently
- Test: `tests/spellstrike.test.mjs`, `tests/feat-population-audit.test.mjs`

**Interfaces:**
- Produces: `MAGUS_FEATS` entry `"double-spellstrike"`: `{ kind: "doubleSpellstrike", itemType: "action", verifiedText: [...], reviewer }`; `findMagusFeat(item)` returns null (no warning) when `entry.itemType` is set and `item.type` differs; `export function effectiveSpellRank(spell, actorLevel, recorded): number` (cantrip or focus → `ceil(level / 2)`, else `recorded`); `export const DOUBLE_SPELLSTRIKE_MAX_RANK = 10`; `export function doubleSpellstrikePairs(choices, { actorLevel, focusPoints, slotsAvailable }): Array<{ first, second, combinedRank }>` where each choice is `{ spell, entry, rank }` and `slotsAvailable(entry, spell, rank)` returns the number of casts of that spell left; pairs are unordered, the same spell may pair with itself only when `slotsAvailable >= 2`, sorted by `combinedRank` descending then slugs.

- [ ] **Step 1: Write the failing tests** in `tests/spellstrike.test.mjs` (real text from `tests/fixtures/magus-gunslinger-feat-audit.json`, the `double-spellstrike` row): `findMagusFeat` returns the `doubleSpellstrike` entry for the real action item and returns null with no `console.warn` for a `feat`-type item of the same slug; a drifted text (replace "ten" wording: change `10 or less` to `12 or less`) disables it; `effectiveSpellRank` gives 10 for a cantrip at level 19 and 10 for a focus spell, and the recorded rank otherwise; `doubleSpellstrikePairs` offers rank 6 + 4 and 5 + 5, not 6 + 5 (11); a cantrip at level 19 counts 10 so cantrip + any rank-1 spell is over; the same spell twice needs `slotsAvailable >= 2`; two focus spells need `focusPoints >= 2` and a cantrip plus a focus spell needs 1; an ineligible spell (area, 3-action) never appears (the choices list comes from eligible spells only, so assert the builder does not re-admit one handed a bad `spell`: it ignores a choice failing `spellstrikeEligibleSpell`); an empty or one-spell list gives `[]`.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 3: Implement** the entry (pins from the real text: `"You Spellstrike, but you cast two spells instead of one."`, `"The combined rank of the spells must be 10 or less"`, `"they must both meet the normal criteria for spells you can cast in a Spellstrike."`, `"Frequency once per day"`), the `itemType` gate in `findMagusFeat`, `effectiveSpellRank` (and make `spellstrikeRayRank` in `dungeon-combat.mjs` call it so there is one rule) and `doubleSpellstrikePairs`.
- [ ] **Step 4: Update the audit expectations.** In `tests/feat-population-audit.test.mjs` add `"double-spellstrike"` to `reviewed`; assert `split-spellstrike` stays `outcome: "partial"` with `reason: "requirement outside the closed set"` (the spec's "fixture lists Split Spellstrike with its reason"). Run `node tools/audit-archetype-feats.mjs` only if the fixture needs regeneration (the Double Spellstrike row's `outcome` is computed in the test via `classifyEntry`, not stored by hand).
- [ ] **Step 5: Run to verify they pass, then the neighbours.** `npx vitest run tests/spellstrike.test.mjs tests/feat-population-audit.test.mjs tests/marked-target-requirements.test.mjs tests/dungeon-combat-spellstrike.test.mjs` PASS (the Cascading Ray rank test must still pass through the shared helper).
- [ ] **Step 6: Commit** `feat(#1873): Double Spellstrike entry, rank rule and pair builder`.

---

### Task 2: Offer the pairs in the vocabulary

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeSpellstrikeVocabularyEntries` ~10918, `spellstrikeSpellChoices` ~10708), `scripts/agent-candidates.mjs` (`SPELLSTRIKE_FIELDS` ~1516)
- Test: `tests/spellstrike-vocabulary.test.mjs`

**Interfaces:**
- Consumes: Task 1's `doubleSpellstrikePairs`, `findMagusFeat` kind `doubleSpellstrike`.
- Produces: entries `{ kind: "spellstrike", slug: "spellstrike:double-spellstrike:<weaponSlug>:<spellSlug>-r<rank>+<spellSlug>-r<rank>", baseSlug: "spellstrike:double-spellstrike", cost: 2, targetId, weaponSlug, spellId, entryId, spellRank, secondSpellId, secondEntryId, secondSpellRank, summary }`; `SPELLSTRIKE_FIELDS` gains `secondSpellId`, `secondEntryId`, `secondSpellRank`.

- [ ] **Step 1: Write the failing tests** (the existing `magus(...)`/`withFeats(...)`/`real(...)` helpers in `spellstrike-vocabulary.test.mjs`; the Double Spellstrike item is the real action row): a level-19 magus with the daily use left, a charge and two eligible spells gets pair entries (2 actions, one per weapon, target in reach with line of sight); none when `frequency.value` is 0, when uncharged, when fewer than 2 actions remain, when no pair fits the rank cap, and none for the passive class-feature `feat` of the same slug; the same spell twice is offered only with two slots; the list is capped by `SPELLSTRIKE_VOCABULARY_CAP`; the entries carry the second-spell fields through `buildFeatVocabulary` (assert on the built vocabulary, not just the entry); plain Spellstrike and the other feats' entries are unchanged.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/spellstrike-vocabulary.test.mjs` FAIL.
- [ ] **Step 3: Implement.** In the `for (const item of feats)` loop add a `doubleSpellstrike` branch beside `lunging`/`distracting` (requires `charged`, `item.system.frequency.value > 0`, reach from the weapon and the first spell), building pairs from `spellstrikeSpellChoices(actor)` with `slotsAvailable` computed from the entry (prepared: count of unexpended `slot<rank>.prepared` instances of that spell id; spontaneous: `slot<rank>.value`; cantrip: unlimited) and `focusPoints` from `actor.system.resources.focus.value`, and `actorLevel` from the actor.
- [ ] **Step 4: Run to verify they pass, then the neighbours.** `npx vitest run tests/spellstrike-vocabulary.test.mjs tests/agent-candidates-feat-vocabulary.test.mjs` plus `ls tests | grep -i "feat-vocab\|spellstrike"` files PASS.
- [ ] **Step 5: Commit** `feat(#1873): offer Double Spellstrike pairs in the Spellstrike vocabulary`.

---

### Task 3: Execute the pair; version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`resolveSpellstrikePick` ~28314, `executeSpellstrike` ~28373, the allowed-kinds list at `:28378`), `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-spellstrike.test.mjs`, `tests/magus-feats-exec.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 2's candidate fields; `spendTargetedFeatUse(item)`; `recordSpellstrikeCharge(combat, combatantId, charged)`.
- Produces: `executeSpellstrike` handles `kind === "doubleSpellstrike"` (added to the allowed list): re-validates both picks (second via `resolveSpellstrikePick` with `secondSpellId`/`secondEntryId`/`secondSpellRank`), re-checks the combined rank with `effectiveSpellRank`, the per-pair slot and focus counts, and `frequency.value > 0`; returns the existing result shape with `spellstrike.spellIds` (both) and `results` holding one line per spell.

- [ ] **Step 1: Write the failing tests** (`dungeon-combat-spellstrike.test.mjs` fixtures; one Strike mock): a pair of attack spells casts both (two cast calls, two slots spent, a cantrip none), rolls ONE Strike at the current MAP, applies both on a hit and doubles on a critical hit, and returns `attacks: 2`; a miss applies neither; a Strike critical failure applies neither, both slots spent; an attack spell plus a save spell makes the target roll one save, not two; the charge is spent once and the daily use is spent after the first cast succeeds, so a second Double Spellstrike is not offered afterwards; the first cast throwing restores the charge, spends no frequency and returns `performed: false`; the second cast throwing after the first succeeded makes the Strike with the first spell alone, keeps the charge and the daily use spent, and sets a `gmNote` naming the second spell; the second spell is skipped when the first defeats the target; a pick whose combined rank is now over 10, whose slot count dropped to 1 for the same spell twice, or whose daily use is gone returns `performed: false` and spends nothing; the single-spell paths (`spellSwipe`, `lunging`, `distracting`, plain) are unchanged.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-spellstrike.test.mjs tests/magus-feats-exec.test.mjs` FAIL.
- [ ] **Step 3: Implement** in `executeSpellstrike`: after the existing validation, resolve the second pick when `kind === "doubleSpellstrike"`; spend the charge once; cast the first spell, then call `spendTargetedFeatUse(featNow.item)`; cast the second inside its own try/catch (failure handling per Planner findings); run the one Strike unchanged; apply each spell in rank order against `chosen` with the same attack-or-save branching the function already has (extract the per-spell block into a local `applyOne(spell, entry)` so both paths share it, keeping the single-spell output identical); record both spells in `spellstrike` (`spellIds`), keeping the first spell's fields as today so Cascading Ray still reads one spell.
- [ ] **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** `npx vitest run tests/spellstrike.test.mjs tests/spellstrike-vocabulary.test.mjs tests/dungeon-combat-spellstrike.test.mjs tests/magus-feats-exec.test.mjs tests/feat-population-audit.test.mjs tests/marked-target-requirements.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#1873): Double Spellstrike casts two spells in one Spellstrike (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1873, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files; `spellstrike.mjs` gains pure helpers with no new import edge).
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a level-19 AI magus with two eligible spells prepared (one attack spell, one save spell) uses Double Spellstrike once: both slots spent, one Strike roll, both effects applied, the activity is not offered again that day.
- **Owner review points:** (1) a failed second cast cannot refund the first slot, so the Spellstrike continues with the first spell alone (the spec said "restores the charge and spends nothing"); (2) a focus spell counts as half the Magus's level rounded up, like a cantrip (the spec names only cantrips); (3) the second spell is skipped when the first defeats the target, its slot still spent.
