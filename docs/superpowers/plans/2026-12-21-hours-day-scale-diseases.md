# Hours- and Day-Scale Diseases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vargouille's Kiss, five filth-fever variants and Sarcovalt's Befouled Body run through the existing affliction machinery: variant resolution by item text, an onset dice field, a sunlight/light halt rule, multiple locked conditions, and a world-time clock so hour- and day-scale stages advance out of combat.

**Architecture:** `data/npc-afflictions.json` is already in seconds, so no duration machinery is added. `scripts/afflictions.mjs` gains `resolveAfflictionForItem`, `onsetDice`, `haltedBy` and `lockedConditions` validation; a new pure `scripts/affliction-halt.mjs` decides whether progression is halted from light facts; a new leaf `scripts/affliction-clock.mjs` calls `onAfflictionTurn` on `updateWorldTime` for combatants-less actors.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hours-day-scale-diseases-design.md` (Refs #3562, #3377, #3448, #1103, #2799).

**Depends on:** nothing.

## Global Constraints

- **Premise:** no hours- or day-scale duration capability is missing (`UNIT_LABEL` covers 3600 and 86400; Black Apoxia and Flea Fever are rows). Do not add duration machinery.
- **Vargouille's Kiss** (Vargouille, 3 actions, disease, occult): Fortitude DC 18; Stage 1 no ill effect, 2 Sickened 1, 3 Stupefied 1, 4 as stage 3 but unconscious, 5 death (the new vargouille is a GM card line); each stage 2 hours (`duration: 7200`). Sickened, stupefied and unconscious "don't improve on their own until the disease is cured". "This disease can't progress in stage as long as the victim is in sunlight or in the area of a 3rd-rank or higher light effect." Every number is read from the pack text (`~/pf2e-data/packs/pf2e`), never from memory.
- **Filth fever** (11 pack files; 10 share one shape): carrier with no ill effect, Sickened 1 (1 day), Sickened 1 and Slowed 1 (1 day), Unconscious (1 day), dead. One row per distinct (DC, stage-1 length) variant: DC 14 (1d4 hours), DC 19, DC 20 (1d4 hours), DC 25, and the Injured Weak Otyugh variant (stage 1 of 1 day); slugs carry the DC (`filth-fever-dc14`). Each row is hash-pinned to its own pack text via `reviewed.textHash`. The ticket cites 12 files and 11 were found: the implementer rechecks the twelfth.
- **Sarcovalt's Befouled Body** is a different disease with the same name: Onset 1d4 days, then Sickened 1, Drained 1, Drained 2, each 1 day, DC 23. Its own row, with the new `onsetDice: { formula, unitSeconds }` (shape of `durationDice`); its full stage list is read from the pack.
- **Halt rule (Vargouille only):** definition field `haltedBy: [{ kind: "sunlight" } | { kind: "magicalLight", minRank: 3 }]`. When a recurring save is due and progression is halted, the save still rolls (a success still improves the stage) but a failure leaves the stage unchanged and the stage timer restarts. **Sunlight (a specifier call):** the scene has Foundry global illumination on and its darkness reads as bright (`baselineLevel`); a scene without global illumination is never sunlit. **A 3rd-rank light effect:** a magical light source of rank 3 or higher covering the token's position (`lightAt` returns `magical` with `rank >= 3`), not suppressed by darkness; a source with no rank counts as rank 0. The check is independent of the `lightAffectsVisibility` setting.
- **Locks:** `lockedConditions: ["stupefied", "unconscious"]` is a list form validated against the stage's own conditions; the single `lockedCondition` stays valid. The record's `lockedCondition` is read by `unveil-secret.mjs` and the flash-web flag as a single string, never by affliction code, so the change is validation and record only.
- **The clock:** `onAfflictionTurn` is called only at a combat turn start (`dungeon-combat.mjs:12002`: out of combat afflictions "resume at the next combat turn"). Hour- and day-scale stages need a world-time seam (#2381 pattern, `drain-decay.mjs` registers `updateWorldTime`).
- Callers that hold the source item use `resolveAfflictionForItem`; `resolveAffliction(name)` stays for callers with only a name. Death is `outcome: "death"`. Perilous Flash Flood stays a GM card under #3448; its one-line exposure follow-up is a File request after this merges.
- `dungeon-combat.mjs` is frozen (#2388): only the existing line 12002 may change if needed, and the clock lives in a new module registered from `module.mjs`. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| affliction marker flag | `flags[MODULE].affliction` record `{ slug, stage, lastSaveAt, afflictedAt, stageDuration, onsetUntil?, onsetStage?, lockedCondition?, pending?, nextSaveBonus? }` (afflictions.mjs `recordOf`) | n/a | afflictions.mjs:137-185 |
| affliction table | `loadAfflictionTable` returns `{ entries: Map<slug, def>, disabled }`; `def.reviewed = { book, textHash, sourceText }` | the pack item description html | afflictions.mjs:56 |
| live source item | an NPC `action`/`passive` item on the creature, `system.description.value` html, found by `name` (afflictions.mjs:379) | the pack's item of the same name | afflictions.mjs:371-385 |
| scene light | `scene.environment.globalLight.enabled` and `scene.environment.darknessLevel` (Foundry 14); `readLightSources(scene)` yields `{ kind: "baseline", darkness }` and `{ kind: "light", magical, rank, ... }` sources; `lightAt(sources, point)` returns `{ level, magical, rank }` | n/a | light-model.mjs:119, light-adapter.mjs:154,174; the implementer reads the `globalLight` field live-shape before use |
| token | `token.x/y/width/height` document fields; `tokenPoint(scene, token)` | n/a | light-adapter.mjs:174 |

## Review Focus

- A live filth-fever item with the DC 14 text resolves to the DC 14 row, never the first filth-fever row; unknown text with the same name resolves to nothing and no exposure is applied (no wrong DC).
- A failed save at a halting position leaves Vargouille's stage unchanged and restarts the stage timer; a success still lowers it; a rank-2 light does not halt, a rank-3 light does; a scene without global illumination never halts, and unreadable light data does not halt (fails open to progression, noted in the GM line).
- Sarcovalt's onset dice roll once and hold stage 0 until it passes; a 1d4-hour stage 1 rolls its dice once; a day-long stage saves after 86400 s.
- A stage 4 victim keeps Stupefied and unconscious after a save that would lower them.
- The out-of-combat clock does not double-roll a save already handled at a combat turn, never throws, and skips an actor with no markers.

## File Structure

- Create `scripts/affliction-halt.mjs`, `scripts/affliction-clock.mjs`, `tests/afflictions-variants.test.mjs`, `tests/affliction-halt.test.mjs`, `tests/affliction-clock.test.mjs`.
- Modify `scripts/afflictions.mjs`, `data/npc-afflictions.json`, `scripts/module.mjs` (one registration line), `tools/generate-architecture-graph.mjs` GROUPS, `docs/architecture.md`.

---

### Task 1: Variant resolution, onset dice, lock list

**Files:** Modify `scripts/afflictions.mjs`; Test `tests/afflictions-variants.test.mjs`, extend `tests/afflictions-lock.test.mjs`.

**Interfaces:**
- Produces: `resolveAfflictionForItem(name, itemHtml, table, hashOf): def | null` (the entry whose `reviewed.textHash` equals `hashOf(itemHtml)`; when no hash matches, the name lookup only if exactly one entry has that name, else `null`); `onsetDice` validation in `validateDefinition` (`{ formula: NdM, unitSeconds }`, exclusive with a fixed `onset`); `lockedConditions` list validation (every slug is one of the stage's conditions; exclusive with `lockedCondition`).
- `applyExposure` uses `resolveAfflictionForItem` with the live source item's html (`ctx.combatant.actor.items` entry of `effect.affliction`'s name) before the name fallback. The save-outcome and swarm callers keep passing `effect.affliction` (unchanged) and pick the variant through `ctx.item`'s description.

- [ ] **Step 1: Write the failing tests** (live-shaped: a table built by `loadAfflictionTable` from the real pack-derived rows, and a live item whose `system.description.value` is the DC 14 text): the DC 14 item resolves to `filth-fever-dc14`; the DC 25 text resolves to `filth-fever-dc25`; a changed text with the shared name resolves to `null`; a name with one entry resolves by name; `onsetDice` with a bad formula is rejected; Sarcovalt's onset dice roll once and the record holds stage 0 with `onsetUntil` set; a stage 1 `durationDice: 1d4 hours` rolls once at entry; `lockedConditions` naming a condition the stage does not list is rejected and a valid list is recorded.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/afflictions-variants.test.mjs tests/afflictions-lock.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the three changes; `enterStage`/`createMarker` roll `onsetDice` the way `durationDice` rolls (afflictions.mjs:272) and write `record.lockedConditions` beside `lockedCondition` (the `withRemovalMarkers` key list gets `lockedConditions`).
- [ ] **Step 4: Run to verify pass:** the two files plus `tests/afflictions-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3562): resolve affliction variants by item text, onset dice, lock lists"`.

### Task 2: The rows and the halt rule

**Files:** Create `scripts/affliction-halt.mjs`, `tests/affliction-halt.test.mjs`; Modify `data/npc-afflictions.json`, `scripts/afflictions.mjs`.

**Interfaces:**
- Produces: `progressionHalted(def, lightFacts): boolean` (pure: `lightFacts = { sunlit: boolean, magicalRank: number|null }`; true when any `haltedBy` item holds; `{ kind: "sunlight" }` needs `sunlit`; `{ kind: "magicalLight", minRank }` needs `magicalRank >= minRank`; no `haltedBy` or null facts is false); `lightFactsForActor(scene, token): { sunlit, magicalRank } | null` (the adapter: `sunlit` from the scene's global illumination and `baselineLevel(darkness) === "bright"`; `magicalRank` from `lightAt(readLightSources(scene), tokenPoint(scene, token))` when `magical`, else null; null on any unreadable input); `haltedBy` validation in `validateDefinition`.
- Rows (each `reviewed: { book, textHash, sourceText }` with the hash computed by `npc-prose-table.mjs descriptionHash` from the real pack text; the implementer writes a throwaway script that prints the hashes and never types one): `vargouilles-kiss`, `filth-fever-dc14`, `filth-fever-dc19`, `filth-fever-dc20`, `filth-fever-dc25`, the Injured Weak Otyugh variant, `befouled-body`. Vargouille carries `haltedBy: [{ kind: "sunlight" }, { kind: "magicalLight", minRank: 3 }]`, stage 3 `lockedConditions: ["stupefied"]`, stage 4 `lockedConditions: ["stupefied", "unconscious"]`, stage 2 locks Sickened; stage 5 `outcome: "death"`.
- The halt check sits in `onAfflictionTurn` in front of `decideNextStage` (afflictions.mjs:446): when `progressionHalted` and the result would advance, keep the stage and rewrite the record's `lastSaveAt` to now (the timer restart); a success still lowers it. `afflictions.mjs` imports `affliction-halt.mjs`; the adapter imports `light-adapter.mjs`, so check the cycle first: `light-adapter.mjs` imports `light-model`, `obscuring-zones` (-> `terrain`) and `counteract` (-> `npc-reactions`) and none import `afflictions.mjs`; run the repo's cycle check (`tests/` import-cycle guard, or `extract-combat-cluster`'s cycle script) and, if a cycle appears, inject `lightFactsFor` through `deps` (`afflictionDeps` in `dungeon-combat.mjs` at its existing definition) instead of importing.

- [ ] **Step 1: Write the failing tests** (live-shaped scene: global illumination on with darkness 0, an ambient light flagged `{ magical: true, rank: 3 }` and one with rank 2, a token inside each; a scene with global illumination off): `progressionHalted` is true for sunlit and for rank 3, false for rank 2 and for a scene without global light; a failed save at a halting position keeps the stage and rewrites `lastSaveAt`; a success at a halting position still lowers the stage; a stage 4 victim keeps stupefied and unconscious after a lowering save; every filth-fever row loads with its own DC and Flea Fever and the other existing rows still load; each row's hash matches its pack text (read from `~/pf2e-data`); the twelfth ticket-cited file is accounted for (a row's `reviewed.book` or a note in the data `note`).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/affliction-halt.test.mjs tests/afflictions-recurring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the pure module, the adapter, the `haltedBy` validation, the hook in `onAfflictionTurn` and the rows. List which of the ten creature items already have an offering row (`grep -rn "filth-fever\|Filth Fever" data scripts`) and record the result in the PR body.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/afflictions-*.test.mjs`, the light-model and light-adapter tests, the import-cycle guards and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3562): Vargouille's Kiss, filth fever and Befouled Body rows with a sunlight halt"`.

### Task 3: The world-time clock, docs and the live check

**Files:** Create `scripts/affliction-clock.mjs`, `tests/affliction-clock.test.mjs`; Modify `scripts/module.mjs` (one registration line beside `drain-decay`'s), `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

**Interfaces:**
- Produces: `registerAfflictionClock(hooks, deps)` (registers `updateWorldTime`; GM only; for each actor with an affliction marker (`findAfflictions`) calls `onAfflictionTurn` with a combatant-shaped `{ actor, token }` and the same `afflictionDeps`; skips an actor whose combat turn already ran at this world time; never throws); `deps` follows `drain-decay.mjs`'s (`{ isGm, actors }` default to the live world).

- [ ] **Step 1: Write the failing tests:** advancing world time by 2 hours rolls a Vargouille victim's due save out of combat; a day-scale filth-fever stage saves after 86400 s and not before; an actor with no markers is skipped; a thrown error in one actor does not stop the next; a non-GM client does nothing.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/affliction-clock.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the clock (read `drain-decay.mjs:125` first for the registration and the world actor listing) and register it from `module.mjs` through `safeRegister`. Update the `dungeon-combat.mjs:12000` comment only if it stays one line; otherwise leave it.
- [ ] **Step 4: Run to verify pass:** the new file, `tests/afflictions-*.test.mjs`, the `module.mjs` registration tests and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `affliction-halt.mjs` (imported by `afflictions.mjs`), `affliction-clock.mjs` (registered by `module.mjs`), and the new import of `light-adapter.mjs` (or the deps injection); GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** expose a scratch creature to Vargouille's Kiss; advance world time 2 hours and see the stage save roll out of combat; place it in a rank-3 light and see a failed save leave the stage unchanged; expose another to the DC 14 filth fever from a creature carrying that text and see DC 14 (not another variant's) on the save.
- [ ] **Step 7: Commit** `git commit -m "feat(#3562): out-of-combat affliction clock, architecture docs"`.

## Gate

- Targeted tests, the import-cycle guards and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`. After merge: a File request to the reporter for the Perilous Flash Flood filth-fever exposure under #3448, when the dispatcher says.

## Self-review

- Spec coverage: the premise correction (Global Constraints, no duration work); variant resolution by hash (Task 1); the rows (Task 2); `onsetDice` (Task 1); the halt rule with the sunlight definition (Task 2); `lockedConditions` (Tasks 1-2); the light-adapter cycle check (Task 2); the clock check, which found no out-of-combat seam, so the clock is built (Task 3); stage 5 death and the GM card line; the seven spec tests (Tasks 1-3).
- Left to code reads at implementation: the live `scene.environment.globalLight` field shape (Foundry 14), which creature items already have an offering row, the twelfth filth-fever file, and Sarcovalt's full stage text.
- Types: `resolveAfflictionForItem`, `progressionHalted`, `lightFactsForActor`, `registerAfflictionClock`, `onsetDice`, `haltedBy`, `lockedConditions` are named the same in every task.
