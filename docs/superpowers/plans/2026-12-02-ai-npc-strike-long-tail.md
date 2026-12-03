# The Strike-Ability Long Tail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the ~170 remaining strike-related NPC abilities into a bounded, repeatable process: a use-frequency-ranked audit, owner-approved override entries for the top N, and a new shape only for a family that unlocks at least five abilities.

**Architecture:** A new offline audit (`tools/audit-strike-long-tail.mjs`, modeled on `tools/audit-prose-abilities.mjs`) reads the pf2e actor packs, finds every active NPC action that mentions a Strike and is not recognized by `parseStrikePlusAbility`, detects its family, ranks it by `creaturesSharingAbilityName x encounterFrequency`, and writes a golden fixture. The worker stops at an **owner checkpoint** with the ranked report; approved rows become `NPC_STRIKE_OVERRIDES` entries (existing mechanism, `scripts/npc-strike-shapes.mjs`) and, only if a family clears the threshold, a new shape (`interactThenStrike` and/or `strikeEquipment`) with its executor. A coverage test with a monotonic ratchet guards the result.

**Tech Stack:** Node ESM, Vitest, Foundry VTT client code, the pf2e system's packs (plain JSON checkout).

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-strike-long-tail-design.md`

## Global Constraints

- **All-or-nothing:** an ability is offered only when its whole text is modeled; no partial modeling. Unmodeled abilities stay out with a recorded `reason` in the golden file.
- **Descriptors use only executable vocabulary:** shapes from #933/#978 (`strikeAgainstGrabbed`, `eachInReach`, `multiStrikeVariant`, `lastActionFollowUp`, the #979 armor-damage shapes) and #1047 if it has merged by implementation time; a row that would need a new executor primitive is deferred (reason `needs-executor`), never hacked in.
- **Thresholds (planning-time decisions):** a new shape is added only when the audit shows **>= 5** abilities fit its grammar; **N (top override entries) <= 30**, chosen by the owner at the checkpoint (the worker proposes the first 30 `table-fit` rows by score); ties break by ability name ascending.
- **Override verification:** the repo's existing override mechanism is a literal-text check (`NPC_STRIKE_OVERRIDES[].text` must still be a substring of the item's plain description, `findStrikeOverride`), which already disables an entry when the compendium text changes; use it as-is (the spec's "fixture hash" is realized by that substring, no second mechanism). Each entry keeps `name`, `text`, `review` (reviewer comment naming the book) and `descriptor`.
- **Encounter frequency definition (planning-time decision):** `data/creature-environments.json` is the module's per-creature roster data (`creatures: { "<pack>__<slug>": [env, ...] }`); `encounterFrequency(creature) = environments.includes("any") ? ENVIRONMENT_COUNT : environments.length`, where `ENVIRONMENT_COUNT` is the number of distinct non-`any` environment values in that file; a creature missing from the file counts `1`. `encounterFrequency` of an ability name is the **sum** over the distinct creatures sharing it, and `score = creaturesSharingAbilityName x that sum` (the sum lets one ubiquitous creature outrank a rare group); document the formula in the tool's header comment.
- **Pack source:** `PF2E_DATA_PACKS_DIR` (plain-JSON checkout, one actor per file; same variable and default `~/pf2e-data/packs/pf2e` as `tools/audit-prose-abilities.mjs`), packs `pathfinder-bestiary`, `-2`, `-3`, `pathfinder-monster-core`, `-2`. Fixture files carry the real item text so tests need no packs.
- Interact-then-Strike state (only if Task 3 runs): actor flag `flags.pf2e-dungeon-crawl.loadedStrike = { item, rider, weapon, expiresRound, expiresTurn }`; cleared at the end of the creature's next turn (the existing `pf2e.endTurn` hook in `module.mjs`), on combat end, and when consumed. A stale/missing flag at execution: the setup action aborts unspent and a Strike ignores the rider.
- Equipment riders reuse #979's armor-damage helpers (the `damageToArmor`/`breakArmor` paths in `dungeon-combat.mjs` ~lines 11506-11550); no matching worn/held item => rider skipped, Strike resolves normally.
- **Architecture impact:** none for Tasks 1, 2, 5 (a tool + fixtures + table entries); Tasks 3-4, if run, add shape code inside the existing `npc-strike-shapes.mjs` and `dungeon-combat.mjs` (no new files, no new import edges) -- run the `update-architecture-docs` skill in the same PR anyway and record "no graph change" if so (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side data/code only; the audit tool is dev-only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.24 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- The audit must be deterministic: same packs + same roster data => byte-identical fixture (sorted rows, no timestamps) (Task 1 test).
- An override whose `text` no longer appears in the item (compendium change) is ignored and the ability falls back to "not offered" without throwing (Task 5 test).
- A loaded sachet that is never used expires at the end of the creature's next turn and at combat end, and a second load while one is loaded is refused (Task 3 test; only if the shape ships).
- An equipment rider with no matching worn/held item skips only the rider (Task 4 test; only if the shape ships).
- The ratchet never lowers: `MIN_OFFERED` in the new coverage test is set from the generated fixture and may only increase (Task 5 test).

---

### Task 1: The ranked audit, fixture and report

**Files:**
- Create: `tools/audit-strike-long-tail.mjs`, `tests/fixtures/npc-strike-long-tail.json` (generated)
- Test: `tests/audit-strike-long-tail.test.mjs` (new)

**Interfaces:**
- `strikeLongTailRows(actors, { environments, parse = parseStrikePlusAbility }) -> row[]` (pure): for every actor's `items` of `type: "action"` with `actionType.value === "action"`, 1-3 actions, whose plain description matches `/\bStrike\b/` and for which `parse(item)` is `null` (offered abilities are excluded; they are the ratchet's business), one row `{ pack, actor, name, item, family, reason, shape: null }`. `family` is one of `"interactThenStrike"` (description has a `Requirements` clause naming an owned consumable, e.g. `/has at least one|holds? (a|an|at least)/i`, **and** the effect loads/readies something before a later Strike), `"strikeEquipment"` (`/\b(armor|shield|weapon)\b/i` together with `/\b(Hardness|broken|damage|dents?|shatter)/i` in an on-hit clause), `"oneOffRider"` (everything else with a Strike plus a rider), and `reason` is `"interact-then-strike" | "equipment-effect" | "one-off-rider" | "unrecognized-trigger"` respectively (`unrecognized-trigger`: a `Requirements`/`Trigger` block the #978 predicate grammar rejects).
- `rankRows(rows, { environments }) -> ranked[]` (pure): groups by `name`, adds `creaturesSharingAbilityName` (distinct actors), `encounterFrequency` (sum per Global Constraints) and `score`, sorts by `score` desc then `name` asc; every group's `family`/`reason` is its first row's.
- CLI (same `fileURLToPath(import.meta.url) === process.argv[1]` guard as the other audit tools): reads the packs, loads `data/creature-environments.json`, writes the fixture `{ source, counts: { total, byFamily, byReason }, groups: [{ name, family, reason, creaturesSharingAbilityName, encounterFrequency, score, sample: <first row> }] }` (stable ordering, no timestamps) and prints a Markdown report (top 40 groups, per-family totals, how many groups per family have >= 5 members) to stdout.

- [x] **Step 1: Write failing tests** with 6 inline fake actors: (a) rows exclude abilities `parse` accepts and non-Strike actions; (b) family/reason detection for one example of each family built from real text snippets (Load Sachet's wording: "has at least one herbal sachet" requirement + loads it, an armor-damaging Strike rider, a one-off rider, a rejected Requirements clause); (c) `rankRows` ties and ordering (equal scores sorted by name), `encounterFrequency` for `["any"]`, a two-environment creature, and a creature missing from the data; (d) determinism: running twice yields deep-equal output and the groups array is sorted; (e) the CLI's report string contains the per-family counts line and the "groups with >= 5 members" line.
- [x] **Step 2: Run** `npx vitest run tests/audit-strike-long-tail.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the tool; run it against the local packs to generate the fixture; record the counts (total, by family, groups with >= 5 members per family) in the PR description and on the issue.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools/audit-strike-long-tail.mjs tests/audit-strike-long-tail.test.mjs tests/fixtures/npc-strike-long-tail.json
git commit -m "#1048: ranked audit of the strike-ability long tail"
```

---

### Task 2: Owner checkpoint (no code)

- [ ] **Step 1:** Post the Markdown report from Task 1 as a comment on #1048 with: per-family counts, whether `interactThenStrike` and `strikeEquipment` each reach 5 groups' worth of fitting abilities (counting abilities, not groups -- the threshold is abilities), and the proposed top-30 override list (`table-fit` rows only: abilities whose whole text maps to existing executable vocabulary; write the proposed descriptor for each in the comment). Apply the `needs-input` label (create it if missing) and **stop work on this ticket** (keep it `claimed` + `in progress` per the project rules; do not start Tasks 3-5).
- [x] **Step 2:** Resume when the owner replies with the approved list and the shape go/no-go. If the owner answers "your call", proceed with the proposal as written and note that on the issue. Remove `needs-input` on resume.

---

### Task 3 (only if the audit shows >= 5 `interactThenStrike` abilities and the owner agrees): the `interactThenStrike` shape

**Files:**
- Modify: `scripts/npc-strike-shapes.mjs` (recognition + `describeStrikePlus`), `scripts/agent-candidates.mjs` (vocabulary/candidate), `scripts/dungeon-combat.mjs` (executors, expiry), `scripts/module.mjs` (hook wiring only if the end-turn hook needs a new call)
- Test: `tests/npc-strike-shapes-interact-then-strike.test.mjs` (new), `tests/dungeon-combat-npc-load-strike.test.mjs` (new), extend `tests/npc-strike-shapes-978-coverage.test.mjs` only if its fixture membership changes

**Interfaces:**
- `parseStrikePlusAbility` recognizes `{ shape: "interactThenStrike", params: { item: { name, match }, strikeLimb: string | null, riderOnHit: [...#978 rider objects] } }` for a one-action ability whose `Requirements` names an owned consumable and whose effect loads/readies it for the creature's next Strike; the rider vocabulary is exactly #978's existing `onHit` entries (`condition`, save-with-degrees); any other sentence => `null`.
- Setup candidate (`type: "npcStrike"`, `kind: "load"`): offered when the actor owns an item matching `params.item.match` with `system.quantity >= 1` and no `loadedStrike` flag; `summary` states the cost ("loads 1 <item>"). Executor `executeLoadStrike(combat, combatant, candidate)`: decrement the consumable (delete it at 0), `setFlag(MODULE_ID, "loadedStrike", { item, rider, weapon: params.strikeLimb, expiresRound: combat.round + 1, expiresTurn: combat.turn })` -- aborts with `{ performed: false }` (nothing spent) if the item or the flag state is wrong.
- Strike candidates for the limb gain the rider while the flag is live (`withLoadedRider(candidate, flag)`); the executor applies it through the existing #978 on-hit machinery, then clears the flag.
- Expiry: `clearExpiredLoadedStrike(combat, combatant)` called from the existing end-of-turn path for the creature's next turn, and from the combat-end cleanup next to `cleanupAgentSelfEffects`.

- [ ] **Step 1: Write failing tests**: parser recognition with the real Load Sachet text (from the Task 1 fixture) and rejection of an ability with an extra unmodeled sentence; setup candidate offered with quantity 1, not offered with 0 or when already loaded; executor decrements/deletes and sets the flag; the next Strike carries the rider and clears the flag; a second load while loaded is refused; expiry at end of next turn and at combat end; stale flag ignored.
- [ ] **Step 2: Run** `npx vitest run tests/npc-strike-shapes-interact-then-strike.test.mjs tests/dungeon-combat-npc-load-strike.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-strike*.test.mjs tests/agent-candidates*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1048: interactThenStrike shape (load a consumable, next Strike carries its rider)"
```

---

### Task 4 (SKIPPED 2026-12-02: 1 genuine equipment rider of 8 audited abilities, threshold 5; Task 3 NO-GO per owner) (only if the audit shows >= 5 `strikeEquipment` abilities that #979's shapes do not already parse, and the owner agrees): the `strikeEquipment` shape

**Files:**
- Modify: `scripts/npc-strike-shapes.mjs` (grammar), `scripts/dungeon-combat.mjs` (route to the existing armor-damage helpers)
- Test: `tests/npc-strike-shapes-strike-equipment.test.mjs` (new)

**Interfaces:** recognition extends the existing `damageToArmor`/`breakArmor` grammar region (~lines 900-925 of `npc-strike-shapes.mjs`, the `BREAK_ON_HIT` / `PRONE_AND_BREAK_ON_HIT` family) with the sentence forms the audit found, producing params the **existing** executor already consumes (`damageToArmor`, `breakArmor`, `bleedWhen`); a form that needs a shield/weapon target the executor cannot damage yields `null`. No new executor unless the audit's >= 5 abilities all need the same one new target type (then add a single `targetSlot` param: `"armor" | "shield" | "weapon"` resolved by the same "equipped item of the matching type; none => rider skipped" rule).

- [ ] **Step 1: Write failing tests** with the real text of each audited ability the grammar must now accept (from the fixture) and rejection tests for the near-misses; execution test that a rider with no matching item is skipped and the Strike still resolves.
- [ ] **Step 2: Run** `npx vitest run tests/npc-strike-shapes-strike-equipment.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-strike*.test.mjs tests/dungeon-combat-npc-strike*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1048: strikeEquipment grammar for equipment-effect Strike riders"
```

---

### Task 5: Approved overrides and the coverage ratchet

**Files:**
- Modify: `scripts/npc-strike-shapes.mjs` (`NPC_STRIKE_OVERRIDES` ~line 933)
- Create: `tests/npc-strike-long-tail-coverage.test.mjs`
- Test: same

**Interfaces:** each owner-approved ability becomes a frozen entry `{ name, text, review, descriptor }` appended to `NPC_STRIKE_OVERRIDES` exactly in the style of the existing "Pull Apart" entry (`text` is the minimal literal substring of the plain-text description that makes the entry apply; `review` names the book and what was verified; `descriptor` is `{ shape, params }` using only existing executable vocabulary). The coverage test mirrors `tests/npc-strike-shapes-978-coverage.test.mjs`: reads `tests/fixtures/npc-strike-long-tail.json`, and for every group's `sample.item` classifies with `parseStrikePlusAbility`, asserting (a) every approved override name now classifies to its descriptor's shape, (b) every group with `reason` still unmodeled classifies `null` (all-or-nothing, snapshot), (c) `MIN_OFFERED` ratchet (set to the number of approved overrides plus any shape-recognized abilities, from the regenerated fixture) never drops, (d) a deliberate-regression check (`parse = () => null`) fails the ratchet.

- [x] **Step 1: Write failing tests**: the coverage test above plus, per override entry, a unit assertion that `findStrikeOverride(item)` returns the entry for the real item and returns `null` for a copy whose description text is altered (compendium-change disable).
- [x] **Step 2: Run** `npx vitest run tests/npc-strike-long-tail-coverage.test.mjs tests/npc-strike-shapes-978-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the approved entries; regenerate the fixture (`node tools/audit-strike-long-tail.mjs`) so `shape`/`offered` snapshots reflect the new parser, and set `MIN_OFFERED`. Post the final summary line ("N of the ~170 now modeled; remaining by reason: ...") on the issue.
- [x] **Step 4: Run** `npx vitest run tests/npc-strike*.test.mjs tests/agent-candidates-npc-strike.test.mjs tests/dungeon-combat-npc-strike*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-strike-shapes.mjs tests/npc-strike-long-tail-coverage.test.mjs tests/fixtures/npc-strike-long-tail.json
git commit -m "#1048: approved strike-ability overrides and the long-tail ratchet"
```

---

### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md` (only if a task added a file or import edge), `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill; if no graph change, add one sentence to the strike-plus paragraph about the long-tail audit tool and the override ratchet and note "no graph change".
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1048: docs and version for the strike long-tail work"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). If `interactThenStrike` shipped: a centaur herbalist (Load Sachet) loads a sachet (the summary shows the cost, quantity drops by 1) and its next Strike applies the sachet's effect; an unused load disappears at the end of its next turn. For each approved override, the owner spot-checks two: the vocabulary entry appears for the right creature and its summary matches the printed ability.

## Self-review

- Spec coverage: ranked audit by `creaturesSharingAbilityName x encounterFrequency` with ties by name and a fixture (Task 1); owner approval of top N (Task 2); interact-then-Strike shape with setup/Strike/expiry and the >= 5 gate (Task 3); equipment shape reusing #979 with the >= 5 gate (Task 4); one-off riders as overrides with text-verified entries and the ratchet/summary line (Task 5); error handling (stale flag, skipped rider, changed text) covered by Tasks 3-5 tests; vocabulary summaries state the loaded-item cost (Task 3).
- The spec's "fixture hash" is realized by the existing literal-text override check; "#997's reload state" is not in the code base (#997 is not merged), so `loadedStrike` is defined here.
- Names consistent: `strikeLongTailRows`, `rankRows`, `interactThenStrike`, `strikeEquipment`, `loadedStrike`, `executeLoadStrike`, `clearExpiredLoadedStrike`, `NPC_STRIKE_OVERRIDES`, `findStrikeOverride`.
