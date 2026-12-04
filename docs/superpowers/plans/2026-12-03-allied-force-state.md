# "Allied with the Party" Force State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can mark a non-party force allied with the party (mid-combat via the #1224 editor, or at build time); its tokens turn friendly so every existing hostility consumer treats them as party-side, and the state is reversible.

**Architecture:** Approach A from the spec: marking a force allied sets `allied: true` and `flipped: { [tokenId]: originalDisposition }` on its `forces` table entry and flips the recorded tokens to `disposition: 1`, leaving the `forceId` flag intact. `forceIdOf` already returns the party force for friendly tokens, so `areHostile`, `combatantOpponents`, `combatantAllies` and the force-aware reads need no change. The plan fixes what that does not cover: `combatSideStatus` party defeat, `forceNamesFor`, the editor gate, late joiners, build time, and an audit of raw `disposition` reads.

**Tech Stack:** Node ESM, vitest, Foundry v14.

**Spec:** `docs/superpowers/specs/2026-12-03-allied-force-state-design.md`

## Global Constraints

- Table entry shape gains `allied?: true` and `flipped?: { [tokenId: string]: number }` (original disposition). Never remove the `forceId` flag. Hostility pairings (`hostileTo`, `hostility`, `retaliation`) are untouched by allying/un-allying.
- Un-allying restores ONLY tokens in `flipped`, each to its recorded disposition, then clears `flipped` and `allied`.
- `combatSideStatus`: allied-force creatures count on the party side for `hostilesDefeated` (the hostile group is unchanged) but `partyDefeated` looks at party characters and other friendly combatants only; a creature belonging to an allied force NEVER keeps the party from being defeated.
- Allied creatures pay no XP and no loot (they are not disposition -1, so `defeatedHostileCombatants` at `scripts/dungeon-combat.mjs` ~1374 already excludes them) and are removed at combat end by the existing non-hostile cleanup in `resolveCombat`.
- A summon does not inherit the allied state unless it already carries the `forceId` flag. Non-party forces only (never `party`).
- Only the active GM applies flips (`game.users?.activeGM?.isSelf`). A missing/unreadable token is skipped; the table entry is still written. All writes log on failure, never throw into hooks.
- Existing #1083, #1224, #1225 tests still pass. Localized strings go in `lang/en.json` next to `PF2EDC.Dungeon.Combat.ForceHostility.*`.
- Patch bump `module.json` above the highest on `origin/main` (minor if the owner calls it a feature release; default patch). If a new `scripts/` file or import edge is added (Task 3 adds `scripts/force-allied.mjs`), run `update-architecture-docs` in the same PR. Deployment impact: none.

## Review Focus

- Total party knockout with an allied survivor still resolves as defeat (Task 2 test).
- Flipping the last hostile force allied ends the combat in victory through `autoResolveIfDecided`, with the editor's end warning shown first (Task 4 test).
- Un-allying a token that began neutral returns it to neutral, not hostile (Task 3 test).
- A force with a single non-party force can still reach the allied control although the pair editor needs two (Task 4 test).
- A late joiner carrying an allied force's `forceId` becomes friendly and is recorded in `flipped`; a summon without the flag does not (Task 3 test).

---

### Task 1: Pure table helpers

**Files:**
- Modify: `scripts/force-hostility.mjs`
- Test: `tests/force-hostility.test.mjs`

**Interfaces:**
- Produces:
  - `rawForceIdOf(token): string | null` — the token's `forceId` flag (`getFlag` or `flags[MODULE_ID].forceId`) regardless of disposition, else `null`.
  - `isAlliedForce(forces, id): boolean` — entry exists, is non-party, `allied === true`.
  - `isAlliedForceCombatant(forces, combatant): boolean` — true when the combatant's token id is a key of some allied force's `flipped`, or its `rawForceIdOf` names an allied force.
  - `applyAlliedEdit(forces, id, allied, flippedMap): { forces, changed: boolean }` — pure, never mutates; sets `allied: true` with `flipped: flippedMap` (merged over existing) or, for `allied: false`, deletes `allied` and `flipped`; ignores `party`, unknown ids and a malformed table (returns it unchanged, `changed: false`); setting the current state is a no-op.

- [ ] **Step 1: Write failing tests** for each function including: `rawForceIdOf` on a friendly flagged token returns its id while `forceIdOf` returns `party`; `applyAlliedEdit` set/clear round-trips equal to the original table (deep equal), preserves `retaliation`/`hostileTo`, no-ops for `party`, unknown id, repeated set; `isAlliedForceCombatant` by flipped token id and by flag.
- [ ] **Step 2: Run** `npx vitest run tests/force-hostility.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the four functions.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/force-hostility.mjs tests/force-hostility.test.mjs && git commit -m "#1443: allied force table helpers"`

### Task 2: Party-defeat rule

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`combatSideStatus`, ~line 1141)
- Test: `tests/dungeon-combat-side-status.test.mjs`

**Interfaces:**
- Consumes: `readForces`, `isAlliedForceCombatant` (Task 1) from `scripts/force-hostility.mjs`.
- Produces: `combatSideStatus(combat)` keeps its return shape.

- [ ] **Step 1: Write failing tests** (extend the existing file's combatant/token stubs; set `combat.getFlag("forces")` to a table with `allied` + `flipped`): all party characters down + one standing allied-force creature → `partyDefeated: true`; hostiles all down with an allied creature standing → `hostilesDefeated: true`; allied creature down but a party character up → `partyDefeated: false`; a combat without a table behaves exactly as before.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-side-status.test.mjs` — Expected: the all-party-down case FAILS.
- [ ] **Step 3: Implement:** when `readForces(combat)` exists, build the party group excluding combatants for which `isAlliedForceCombatant(forces, c)`; if that leaves the party group empty, keep `partyDefeated` false only when the group was empty before the exclusion (no party at all), as today.
- [ ] **Step 4: Run** the side-status, force-hostility and existing combat-end tests (`npx vitest run tests/dungeon-combat-side-status.test.mjs tests/force-hostility*.test.mjs`) — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "#1443: allied-force creatures never keep the party from being defeated"`

### Task 3: Flip runtime and late joiners

**Files:**
- Create: `scripts/force-allied.mjs`
- Modify: `scripts/module.mjs` (register the late-joiner hook beside the other combat hooks)
- Test: `tests/force-allied.test.mjs`

**Interfaces:**
- Consumes: Task 1 helpers; `readForces`.
- Produces:
  - `setForceAllied(combat, forceId, allied, deps = {}): Promise<{ ok: boolean, flipped: string[], reason?: string }>` — active GM only; allied=true: scan `combat.combatants` (minions/summons included) for tokens with `rawForceIdOf(token) === forceId` and `disposition !== 1`, compute `flippedMap` of `tokenId → original disposition`, write the table (`combat.setFlag(MODULE_ID, "forces", next)`) FIRST, then `token.update({ disposition: 1 })` per token (skip a throwing/missing token); allied=false: restore each `flipped` token to its recorded disposition (skip missing), then write the table with `allied`/`flipped` cleared. Returns `{ ok: false, reason: "no-table" | "not-gm" | "write-failed" }` on failure.
  - `handleCombatantCreatedForAlliedForce(combatant): Promise<void>` — on `createCombatant`: if the token's `rawForceIdOf` names an allied force and its disposition is not already 1, flip it and add it to that entry's `flipped`; no-op for tokens without the flag (summons) and for non-active-GM clients.

- [ ] **Step 1: Write failing tests**: set allied flips every flagged token including a minion, keeps the `forceId` flag, records originals (`-1` and `0` both preserved); clear restores each to its original (neutral returns neutral) and clears the table fields; table written before tokens; a missing token is skipped and the table still written; non-GM returns `not-gm`; late joiner with the flag is flipped and recorded; a joiner without the flag is untouched; applying twice is idempotent.
- [ ] **Step 2: Run** `npx vitest run tests/force-allied.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** both exports; register `Hooks.on("createCombatant", handleCombatantCreatedForAlliedForce)` in `module.mjs`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/force-allied.mjs scripts/module.mjs tests/force-allied.test.mjs && git commit -m "#1443: flip and restore allied force tokens"`

### Task 4: Editor and build time

**Files:**
- Modify: `scripts/force-hostility-dialog.mjs` (`forceNamesFor`, `hostilityFormHtml`, `readHostilityForm`, `applyFormLocks`, `applyHostilityEditToCombat`, `forceHostilityMenuItem`), `scripts/force-hostility.mjs` (`canEditForceHostility`), `scripts/encounter-generator.mjs` (table build ~line 78, spawn ~357 and ~462), `lang/en.json`
- Test: `tests/force-hostility-dialog.test.mjs`, `tests/force-hostility.test.mjs`, the encounter-generator test file that covers the table build (`ls tests | grep encounter-generator`)

**Interfaces:**
- Consumes: `setForceAllied` (Task 3), `rawForceIdOf`, `isAlliedForce` (Task 1).
- Produces:
  - `forceNamesFor(combat, ids)` names a force from the `forceName` flag of any token whose `rawForceIdOf` matches, whatever its disposition (the disposition-`-1` skip is removed).
  - `canEditForceHostility(combat, user)`: GM and the table has at least ONE non-party force (was two) so the allied control is reachable for a single force; the pair editor part still needs two forces (its rows render only for pairs).
  - Form edit gains `allied: { [forceId]: boolean }`; `applyHostilityEditToCombat` applies mode/pair edits via the existing helper, then each changed `allied` entry via `setForceAllied`, whispers a line via `describeHostilityChanges` (add `{ kind: "allied", id, allied }` rendering with new labels `Allied`, `NoLongerAllied`), and runs the existing combat-end check last.
  - Build time: the generator's force config accepts `allied: boolean`; when true the table entry is written `allied: true` and its tokens are created with `disposition: 1`, recording `flipped: { [tokenId]: -1 }` once created.

- [ ] **Step 1: Write failing tests**: `forceNamesFor` returns the name of a force whose tokens are all friendly; `canEditForceHostility` true for a table with one non-party force and false with none and for non-GMs; the form shows an "Allied with party" checkbox per non-party force, mode and pair controls disabled with the explanation for an allied force while the allied control stays enabled; `readHostilityForm` returns `allied` changes only; `applyHostilityEditToCombat` with `{ allied: { g: true } }` calls `setForceAllied` once, whispers, and runs `resolve`; flipping the last hostile force ends in victory (`resolve` called after the flip); the end warning (`wouldEndCombat`) is true when allying the last hostile force would end the fight (compute from the table as if applied, via the same `combatSideStatus` stubs); generator: a force with `allied: true` yields `allied: true` and `disposition: 1` tokens, others unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/force-hostility-dialog.test.mjs tests/force-hostility.test.mjs` plus the generator test — Expected: FAIL.
- [ ] **Step 3: Implement** the changes above; layout of the control and strings are the builder's call; add the lang keys (`...ForceHostility.Allied`, `AlliedNote`, `NoLongerAllied`, build-time label) and make `describeHostilityChanges` handle `kind: "allied"` (new default labels).
- [ ] **Step 4: Run** the three test files and `npm test` — Expected: PASS (existing #1083/#1224/#1225 tests included).
- [ ] **Step 5: Commit** `git commit -am "#1443: allied control in the force editor and builder"`

### Task 5: Audit of raw `token.disposition` reads

**Files:**
- Modify: `scripts/dungeon-combat.mjs` only where a read is wrong; Test: `tests/dungeon-combat-allied-force.test.mjs`
- Create: audit notes in the PR description (table of every read and its verdict)

**Interfaces:**
- Consumes: Tasks 1-3.

Planner's preliminary screen of `scripts/dungeon-combat.mjs` (24 `disposition` mentions; `foundry-api.mjs` spawn writes and `force-hostility*.mjs` are covered by Tasks 1-4). The worker re-greps (`grep -n "\.disposition" scripts/*.mjs`) and confirms each:

| Line (approx.) | Read | Expected verdict |
|---|---|---|
| 742-750 | stealth observer sides | forces table present → `areHostile`; fine (allied needs a table). Test: an allied creature is not an observer for a sneaking PC and a hostile force is. |
| 1147 | `combatSideStatus` | fixed in Task 2 |
| 1374 | defeated hostile for XP/loot | `=== -1` excludes allied; test: no XP/loot from an allied defeat |
| 2201-2207, 2314-2320 | opponents/allies, no-table branch | unreachable for allied (needs a table); confirm and note |
| 7210-7213 | hazard token side by disposition | allied disposition 1 = party side; test hazard side from an allied creature's view is `"ally"` of party |
| 10053 | `sameSideAs` no-table branch | unreachable for allied; note |
| 13379 | `trampleParties` `forces \|\| disposition !== 0` | forces branch; fine |
| 9095, 9123, 19303, 19362 | disposition serialized into AI/UI context | friendly renders as ally; confirm the prompt text for an allied combatant reads as friendly |

Also check the AI turn drivers: that a flipped NPC (not a party actor id) is still driven by the AI loop on its turn and targets hostile-force combatants through `combatantOpponents`; and that `resolveCombat` deletes surviving allied combatants (non-hostile cleanup) without XP/loot.

- [ ] **Step 1: Write failing tests** in `tests/dungeon-combat-allied-force.test.mjs` for each row marked "Test:" above, plus: hostile-force combatant selects the allied creature as an opponent and the allied creature selects the hostile force's creature (`combatantOpponents` both ways); `resolveCombat` victory pays no XP/loot for an allied creature and removes it; AI loop includes the allied combatant.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-allied-force.test.mjs` — Expected: any real gap FAILS; rows that already work pass.
- [ ] **Step 3: Fix** each failing read minimally (prefer routing through `forceIdOf`/`areHostile` over adding allied special cases), keeping the audit table in the PR description current.
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Docs and version.** Run `update-architecture-docs` (new `scripts/force-allied.mjs`); bump `module.json`.
- [ ] **Step 6: Commit and PR.** `git add -A scripts tests lang docs module.json && git commit -m "#1443: allied-with-party force state"`; open the PR with the audit table; automerge with explicit `--subject/--body` (no closing keyword) and move #1443 to `verification` (needs a live playtest: ally a force mid-combat, check targeting both ways, end of combat, un-allying).

## Self-review notes

Spec coverage: state and toggle (T1, T3), un-allying restores originals (T1, T3), late joiners and summons (T3), build time (T4), hostile targeting both ways and relation reuse (T5), combat end and party-defeat rule (T2), XP/loot/removal (T5), editor listing via `forceNamesFor` and disabled controls (T4), disposition audit with a test per read (T5), single active GM (T3). Planner decision where the spec was silent: the allied control must be reachable with a single non-party force, so the editor gate drops from two forces to one while pair editing still needs two.
