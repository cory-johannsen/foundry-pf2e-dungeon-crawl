# Troop Area Actions, Chant of Dominance and the Linked-Effect Funnel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3270) Orc Skullcrushers' Crush Skulls and Sacred Salvo are offered and run; (#3271) Chant of Dominance puts 1d6 persistent spirit damage on each creature the troop really damages this turn; (#3272) every self-effect family creates its linked effect through one funnel that re-checks "already has this effect" at execution and refreshes instead of duplicating.

**Architecture:** #3270: Crush Skulls is one hash-pinned row in the #2230 cost-scaled area save table (`data/npc-cost-scaled-area-saves.json`, executed by `mandible-frenzy.mjs`) plus a new `oncePerRound` field; Sacred Salvo is a reviewed burst save with `onlyTraits` on a second damage line and `shrinkAtSegments`. #3271: a new `scripts/chant-rider.mjs` on #1699's `beginDamageBy` / `finishDamageBy`, no `inline-damage` reader. #3272: a creation funnel (Task 1) that the families call.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON tables, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-troop-area-chant-and-linked-effects-design.md` (Refs #3270, #3271, #3272; all stay open as trackers).

## Global Constraints

- Refs #3270, #3271, #3272, stay open: no closing keyword anywhere.
- **Deviation from the spec, stated:** the spec says "new `scripts/linked-effect.mjs`", but that file already exists on main (#2343: pure helpers `linkedEffectKey`, `findBestiaryEntry`, `linkedEffectSourceOf`, `effectIsLinked`, no Foundry globals, covered by `tests/linked-effect-id.test.mjs`). The funnel goes in a NEW `scripts/linked-effect-create.mjs` that imports those helpers and takes a deps bag; the existing file is untouched. The spec leaves "the funnel's name" to the builder.
- **Ordering:** #3445 (every self-effect family creates its effect on every troop segment, plus the false-success fix when pf2e silently drops the item for an immune actor) is claimed and `in progress` by a worker, and #3224's `whileAdjacent` rides through effect creation too. Task 1 must be re-read against what #3445 and #3224 have merged: if #3445 already added a creation helper, the funnel EXTENDS it rather than adding a second; the PR names which. #3271 (Task 3) needs #3445's `createOnEachSegment`: Task 3's ticket is labelled `blocked` on #3445 and its worker must not start until #3445 is merged.
- PF2e text from 8.7.2: Crush Skulls (1 to 3 actions, once per round): each enemy in a 5-foot emanation, basic Reflex DC 22, 1d12 / 1d12+8 / 2d12+8 bludgeoning by actions spent. Sacred Salvo (2 actions): a 10-foot burst within 50 feet, 3d6 bludgeoning plus 1d6 vitality to undead, basic Reflex DC 22; at 2 or fewer segments the burst is 5 feet. Chant of Dominance: "Any creature damaged by the skullcrushers this turn also takes 1d6 persistent spirit damage." Dueling Dance and Close Ranks: +2 circumstance AC until the start of the next turn (Close Ranks adds Reflex); a second +2 circumstance bonus does not stack, so the offer-time check is a quality gate, not a rule.
- Rows pinned by `descriptionHash` and `heldBy` the name (Orc Skullcrushers); a changed text disables the row. Hashes come from the pf2e 8.7.2 pack text via `descriptionHash`.
- Chant: once per creature per turn (persistent damage of one type does not stack); only a creature that really loses Hit Points counts (temporary Hit Points absorbing it does not); damage by any segment counts.
- The funnel keeps the offer-time check; it additionally re-reads the target's effects immediately before creating and refreshes a copy from the same source and slug instead of adding a second.
- Segment geometry (#2530) already measures an emanation or burst from every segment token; Sacred Salvo uses #3248's `area-damage` roll-option pass-through once it lands (not a dependency: the row works without it).
- `scripts/dungeon-combat.mjs` is frozen (#2388): at most one-line call sites; run every test that `readFileSync`s it afterward, keeping pinned lines verbatim.
- Agents never bump `module.json`.
- Architecture impact: new `scripts/linked-effect-create.mjs` and `scripts/chant-rider.mjs`; refresh `docs/architecture.md` prose and GROUPS in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block); run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Troop | several unlinked scene tokens, each with its own synthetic actor and items | one actor | `troop-segments.mjs` |
| Segments | `system.attributes.hp.thresholds` gives the segment count; `troopSegments` reads it | n/a | Task 2 Step 1 |
| Effects on target | `actor.itemTypes.effect` items, source in `sourceId` / `_stats.compendiumSource` / `flags.core.sourceId` | effect pack items | `linkedEffectSourceOf` |
| Damage tracking | `beginDamageBy(attacker, target, roll, kind, extra)` / `finishDamageBy(null, tracked, outcome)` (`combat-primitives.mjs` ~2255) know who damaged whom and what was lost | n/a | Task 3 Step 1 |
| Once per round | a per-round stamp on the actor (round number) | the text's Frequency | new `oncePerRound` stamp (Task 2) |

Fixtures give a live troop with its segment tokens, damage tracked through `finishDamageBy` with Hit Points lost, an effect already on the target at execution, and the pack shape.

## Review Focus

- Using Dueling Dance or Close Ranks a second time (or the offer racing with another segment's use) leaves ONE effect, refreshed, never two.
- Crush Skulls is not offered a second time in the same round, whatever the cost; Sacred Salvo's second damage line hits undead only and the burst is 5 feet at 2 or fewer segments, 10 feet at 3 or more.
- A troop with no Strike item is still offered its area actions (the offer gate changes only for this case; a troop with a Strike behaves as before).
- A creature damaged only through temporary Hit Points, or not damaged at all, gets no persistent damage; one damaged by two segments in a turn gets exactly one 1d6 persistent spirit.
- Chant's effect missing from a segment (immune actor, #3445's false success) means no persistent damage from that segment's hits rather than an error.

---

### Task 1 (#3272): the linked-effect creation funnel

**Files:**
- Create: `scripts/linked-effect-create.mjs`
- Modify: the self-effect families' creation sites (find with `grep -n "createEmbeddedDocuments(\"Item\"" scripts/npc-gated-self.mjs scripts/npc-prose-execute.mjs scripts/npc-two-strike.mjs scripts/combat-leaves.mjs scripts/combat-leaves-4.mjs` and the existing `replaceExisting` branches at `npc-prose-execute.mjs` ~508): route Dueling Dance's and Close Ranks' families first, the rest where the change is mechanical; the PR lists which families moved and which did not, with the reason; `docs/architecture.md` (prose and GROUPS)
- Test: `tests/linked-effect-create.test.mjs` (create), `tests/linked-effect-id.test.mjs` (unchanged), the existing tests of each moved family

**Interfaces:**
- Consumes: `effectIsLinked`, `linkedEffectSourceOf`, `linkedEffectKey` (`linked-effect.mjs`); the target actor's live `itemTypes.effect`.
- Produces: `createLinkedEffect(target, source, { uuid, name, refresh = true }, deps) -> Promise<{ created: boolean, refreshed: boolean, effectId?: string, reason?: string }>`: re-reads `target`'s effects right now; when one is linked by `effectIsLinked(effect, uuid, name)` it is refreshed (duration restarted, `reason: "refreshed"`) and no second item is created; otherwise it creates the item via `deps.create` and verifies the item exists afterwards (the #3445 false-success: pf2e silently drops it for an immune actor, so `created` is false with `reason: "dropped"`); never throws.

- [x] **Step 1: Read** what #3445 and #3224 have merged on main since this plan (`git log origin/main -- scripts` for effect creation); extend an existing helper if one exists. Record the decision in the PR.
- [x] **Step 2: Write the failing tests:** an existing linked effect (matched by source and by name) is refreshed and no item is created; none present creates one; a create that leaves no item reports `created: false, reason: "dropped"`; two calls racing for one target leave one effect; a throwing dep returns a result, never throws; each moved family's existing test still passes, and one new test per moved family pins that a second use refreshes.
- [x] **Step 3: Run** `npx vitest run tests/linked-effect-create.test.mjs tests/linked-effect-id.test.mjs` and the moved families' tests. Expected: the new cases FAIL.
- [x] **Step 4: Implement** the funnel and move the families; refresh the architecture docs with the `update-architecture-docs` skill.
- [x] **Step 5: Run** the same files, every test that `readFileSync`s `dungeon-combat.mjs` if it was touched, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 6: Commit** `feat(#3272): one funnel creates linked effects and refreshes a duplicate` (Refs #3272, stays open).

### Task 2 (#3270): Crush Skulls and Sacred Salvo

**Files:**
- Modify: `data/npc-cost-scaled-area-saves.json` (Crush Skulls row, `recordsFailures: false`, new `oncePerRound: true`), `scripts/npc-cost-scaled-area-save.mjs` (`validateCostScaledTable` accepts `oncePerRound`; `costScaledOffers` drops every row when the per-round stamp is this round), `scripts/mandible-frenzy.mjs` (executor stamps the round after a use; Sacred Salvo path: a reviewed burst save entry with `secondDamage: { formula: "1d6", type: "vitality", onlyTraits: ["undead"] }` and `shrinkAtSegments: { atMost: 2, feet: 5 }`, burst 10 feet within 50 feet), the offer gate that withholds area actions from a troop with no Strike (found in Step 1; change only that gate), `tests/fixtures/npc-cost-scaled-area-save-slice.json` if it carries the real text
- Test: `tests/npc-cost-scaled-area-save.test.mjs`, `tests/orc-skullcrusher-area.test.mjs` (create), the Mandible Frenzy executor tests

**Interfaces:**
- Consumes: `troopSegments` (`troop-segments.mjs`), `applyBasicSaveDamage`, #2530's per-segment geometry, the table loader.
- Produces: `oncePerRound` validated as a boolean (default false: Mandible Frenzy unchanged); `usedThisRound(actor, round) -> boolean` and `stampRound(actor, round) -> Promise<void>` (flag `areaUsedRound`, never throws); `burstFeetFor(entry, segments) -> number` (the entry's burst, or `shrinkAtSegments.feet` when `segments <= atMost`); the two reviewed rows.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** With a zz Orc Skullcrushers troop (no Strike item) at the start of its turn report why no area action is offered (which gate rejects it: name the function) and its segment count from `system.attributes.hp.thresholds`. Record in the test header. Change only that gate.
- [ ] **Step 2: Write the failing tests:** the Crush Skulls row loads with no validation problems and matches the live-shaped item by name, hash and `heldBy`; its three cost rows give 1d12, 1d12+8 and 2d12+8 bludgeoning, Reflex DC 22, 5-foot emanation; after one use it is not offered again in the same round at any cost and is offered next round; Sacred Salvo applies 3d6 bludgeoning to all and 1d6 vitality only to undead; `burstFeetFor` gives 10 at 3 or more segments and 5 at 2 or fewer; a Skullcrusher troop with no Strike is offered both; Mandible Frenzy's behaviour is unchanged.
- [ ] **Step 3: Run** the three files. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the field, helpers, rows and the gate change.
- [ ] **Step 5: Run** the three files, the executor tests, every test that `readFileSync`s `dungeon-combat.mjs` if touched, the cycle and export-pin guards and the scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3270): Orc Skullcrushers' Crush Skulls and Sacred Salvo` (Refs #3270, stays open).

### Task 3 (#3271): Chant of Dominance rider — BLOCKED on #3445

**Files:**
- Create: `scripts/chant-rider.mjs`
- Modify: the damage-finish seam that already runs per-damage riders (where `finishDamageBy` is called; add one line), `data/` reviewed row for the Chant effect if the family needs one, `docs/architecture.md`
- Test: `tests/chant-rider.test.mjs` (create)

**Interfaces:**
- Consumes: Task 1's `createLinkedEffect`, #3445's `createOnEachSegment`, `beginDamageBy` / `finishDamageBy`, the module's persistent-damage applier (the one other riders use).
- Produces: `chantApplies(troopActors, attacker) -> boolean` (the attacker is a segment of a troop whose Chant effect is live on it); `runChantRider(combat, attacker, target, lost, deps) -> Promise<boolean>` (when `lost > 0` and the Chant is live and the target has not already had it this turn, applies 1d6 persistent spirit damage once and records the turn; returns whether it applied; never throws).

- [ ] **Step 1: Confirm #3445 is merged** (`gh issue view 3445`; `git log origin/main --oneline -- scripts` shows `createOnEachSegment`). If not, stop and message the planner; do not build a local copy. Read where `finishDamageBy` reports the Hit Points lost (Live check, read-only, ops-verifier: a zz target with temporary Hit Points reports `lost` excluding the temp HP). Record in the test header.
- [ ] **Step 2: Write the failing tests:** damage that loses Hit Points from any segment applies one 1d6 persistent spirit; two hits in one turn apply one; damage fully absorbed by temporary Hit Points applies none; no Chant effect on the attacking segment applies none; a new turn applies again; a throwing applier never escapes and the damage itself is unaffected.
- [ ] **Step 3: Run** `npx vitest run tests/chant-rider.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** `chant-rider.mjs` and the one-line call; refresh the architecture docs.
- [ ] **Step 5: Run** the file, every test that `readFileSync`s `dungeon-combat.mjs` if touched, the cycle and export-pin guards and the scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3271): Chant of Dominance persistent spirit rider` (Refs #3271, stays open).

### Gate

World reload needed (Deployment impact). The architecture-doc check passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, runs a zz Orc Skullcrushers troop: Crush Skulls once per round and not twice; Sacred Salvo with the burst shrinking at 2 segments and vitality to a zz undead only; Dueling Dance used twice leaves one effect; Chant damages a zz creature once per turn. The worker makes no live writes. The three tickets merge separately by task: Tasks 1 and 2 may merge now, Task 3 only after #3445. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3270, #3271, #3272, stay open".

## Self-review

- Spec coverage: the funnel (Task 1), the two rows with `oncePerRound`, `onlyTraits`, `shrinkAtSegments` and the no-Strike gate (Task 2), Chant rider (Task 3), architecture refresh (Tasks 1 and 3), the #3445 ordering (Global Constraints).
- The spec's "new linked-effect.mjs" collides with an existing file; resolved by a new file name and stated.
- Types: `createLinkedEffect`, `burstFeetFor`, `usedThisRound`, `stampRound`, `chantApplies`, `runChantRider` are each defined in the task that produces them.
