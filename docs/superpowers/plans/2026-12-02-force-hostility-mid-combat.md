# GM Changes a Force's Hostility Mid-Combat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During a combat built from the multi-force builder, give the GM a **Force hostility...** dialog (combat-tracker context-menu entry) to switch each non-party force between "Party only" and "Everyone" and to make any two non-party forces hostile or at peace (including undoing a retaliation pairing), applied as one table write with a whispered record and a combat-end check afterwards.

**Architecture:** Pure `applyHostilityEdit(forces, { modes, pairs })` and `isPairLocked(forces, a, b)` (plus `listNonPartyForces`, `describeHostilityChanges`) in `scripts/force-hostility.mjs`; a new `scripts/force-hostility-dialog.mjs` (`DialogV2` form + `applyHostilityEditToCombat(combat, edit, deps)`); a GM-only entry in the existing `getCombatTrackerEntryContext` hook in `scripts/module.mjs`; the post-apply check reuses `autoResolveIfDecided` (`dungeon-combat.mjs`, currently unexported -- export it or add a thin exported wrapper).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `DialogV2`, combat flags, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-force-hostility-mid-combat-design.md`

## Global Constraints

- **Existing facts (verified):** the combat flag `pf2e-dungeon-crawl.forces` is `{ [forceId]: { hostility: "players"|"all", hostileTo: [forceId], retaliation? } }` (read by `readForces`); `areHostileForces(forces, fa, fb)` treats two non-party forces as hostile when either is `all` or either `hostileTo` names the other, and party vs any non-party force is always hostile (`PARTY_FORCE = "party"`); `withRetaliation`/`recordAttack` write the same table during play; the combat-tracker context menu is `Hooks.on("getCombatTrackerEntryContext", (html, menuItems) => ...)` in `module.mjs` (~line 1185; items are `{ name, icon, condition(li), callback(li) }`, GM checks via `game.user.isGM`); `autoResolveIfDecided(combat)` (`dungeon-combat.mjs` ~line 1444, GM-only, guards `resolvingCombatIds`, resolves via `combatSideStatus` = all disposition -1 combatants defeated, or all party combatants defeated/downed); `forceIdOf(combatant)` resolves a combatant's force; #1225's `grudges` flag (if merged) is separate and untouched by this dialog.
- **Spec-versus-code finding (record in the PR):** the spec says "`autoResolveIfDecided` ends the combat when no two living combatants are hostile" -- in the code it ends the combat on `combatSideStatus` (one side wholly defeated). Because the party is **always** hostile to every non-party force (decision 2: no ally state), an edit made through this dialog can never remove the last hostile pair while both sides have living combatants, so the spec's pre-apply "this would end the combat" warning can only fire when the combat is already decided. Implement the spec as written anyway (a cheap pure `wouldEndCombat(combat)` preview reusing `combatSideStatus`, and the post-apply `autoResolveIfDecided` call) and do **not** invent a new peace-ends-combat rule; tests assert this exact behavior.
- **`applyHostilityEdit(forces, { modes, pairs }) -> { forces, changes }` (pure, input never mutated):** `modes: { [forceId]: "players"|"all" }` sets `hostility` on **existing** forces only (unknown ids ignored; invalid values ignored); `pairs: [{ a, b, hostile: boolean }]` -- `hostile: true` adds each force to the other's `hostileTo`, `false` removes both directions; a pair edit is **rejected** (recorded in `changes` as `{ kind: "locked", a, b }`, table unchanged for that pair) when, **after the mode edits are applied**, either force is `all`; pairs with a party side, self-pairs or unknown ids are ignored; the result is normalized -- `hostileTo` de-duplicated, no self entry, no id missing from the table, other per-force fields (e.g. `retaliation`) preserved untouched; `changes` is a list of records `{ kind: "mode"|"pair"|"locked", ... }` rendered by `describeHostilityChanges(changes, nameOf) -> string` ("Undead -> Party only; Goblins-Bandits now hostile"; locked pairs listed as skipped). `isPairLocked(forces, a, b) -> boolean` true when either is `all` (used by the dialog; evaluated against the form's pending modes via `isPairLocked(withModes(forces, modes), a, b)`).
- **Dialog (`scripts/force-hostility-dialog.mjs`):** `openForceHostilityDialog(combat, deps) -> Promise<edit | null>` builds a `DialogV2` with one row per non-party force (name from the `forceName` token flag or the force id, a mode select "Party only"/"Everyone"), a pair matrix of checkboxes initialized from the **current** table (retaliation pairings appear checked and can be unchecked; checkbox disabled and annotated "`<force>` is hostile to everyone; set it to Party only to edit this pair" while either force's **form** mode is "Everyone"; re-evaluated live when a mode select changes), a read-only line "Party: always hostile to every other force (not editable)", and the combat-end warning when `wouldEndCombat(combat)`; the form is pure-built by `hostilityFormHtml({ forces, names, labels })` and read by `readHostilityForm(root, forces) -> { modes, pairs }` (only **changed** modes/pairs are emitted so a concurrent retaliation write is not clobbered by untouched fields). Strings in `lang/en.json` (`PF2EDC.Dungeon.Combat.ForceHostility.*`: Title, Entry, Mode, PartyOnly, Everyone, Pairs, Locked, PartyNote, EndWarning, Apply, Cancel, WhisperPrefix, ApplyFailed).
- **Apply (`applyHostilityEditToCombat(combat, edit, { setFlag, whisper, resolve })`):** (1) re-read the live table via `readForces(combat)` (retaliation may have changed it while the dialog was open) and apply only the GM's edits with `applyHostilityEdit`; (2) one `combat.setFlag(MODULE_ID, "forces", next)` -- skip the write when `JSON.stringify(next) === JSON.stringify(live)`; (3) whisper the GM the one-line `describeHostilityChanges` record (`ChatMessage.create({ whisper: GM ids })`); (4) run the combat-end check `autoResolveIfDecided(combat)` and hand its result to the existing caller path used by the update hooks (`onCombatAutoResolved(...)` in `module.mjs` -- **read how `maybeResolveCombatForActor` results are consumed** and mirror it). A `setFlag` failure notifies the GM (`ui.notifications.error(ApplyFailed)`) and leaves the table untouched with **no** whisper and **no** combat-end check; a missing/malformed table makes the function a no-op returning `{ ok: false, reason: "no-table" }`.
- **Entry point:** in the `getCombatTrackerEntryContext` hook add `{ name: "PF2EDC.Dungeon.Combat.ForceHostility.Entry", icon: '<i class="fa-solid fa-people-arrows"></i>', condition: () => canEditForceHostility(game.combat, game.user), callback: () => openAndApply(game.combat) }` where the pure `canEditForceHostility(combat, user)` = GM and `readForces(combat)` has **at least two non-party forces** (legacy/dungeon-room combats have no table; fewer than two forces hide the entry).
- **Consumers need no change:** AI targeting, stealth detection, area-spell ally awareness and combat end read `areHostile`/`readForces` each evaluation (verify with a regression test that `areHostile` reflects the new table immediately).
- **Out of scope:** an "allied with the party" state (#1443), permanent no-retaliation (#1444), per-creature granularity (#1225 -- grudges are not shown here; known gap), changing budgets/filters/membership mid-combat, restricting players' manual targeting.
- **Architecture impact:** new `scripts/force-hostility-dialog.mjs` imported by `module.mjs`, importing `force-hostility.mjs` and `dungeon-combat.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 3).
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** independent of #1222/#1226/#1223; shares `force-hostility.mjs` with #1225 -- whichever lands second rebases.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.47 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A pair edit naming a force that is `all` -- including one switched to `all` **in the same edit** -- is reported locked and skipped, never silently applied (Task 1 test).
- A retaliation pairing written while the dialog was open is not clobbered: only the GM's changed fields are applied to the live table (Task 1 + 2 tests).
- A failed `setFlag` leaves the table untouched, sends no whisper and runs no combat-end check (Task 2 test).
- The entry is hidden for non-GMs, for combats with no `forces` table and for combats with fewer than two non-party forces (Task 2 test).
- Unknown/party/self ids and a malformed table never throw and change nothing (Task 1 test); `areHostile` reflects an edit immediately (Task 1 test).

---

### Task 1: Pure edit helpers

**Files:**
- Modify: `scripts/force-hostility.mjs` (`applyHostilityEdit`, `isPairLocked`, `listNonPartyForces`, `describeHostilityChanges`, `canEditForceHostility`)
- Test: `tests/force-hostility.test.mjs` (extend)

**Interfaces:**
- As listed in Global Constraints.

- [x] **Step 1: Write failing tests**: mode flips (valid, invalid, unknown id); pair add/remove with symmetry; locked pairs rejected when either force is `all`, including after a mode edit in the same call; normalization (duplicates, self-pairing, unknown ids, preserved extra fields like `retaliation`); input not mutated; merge with a concurrent retaliation pairing (edit applied to a table that already gained a pair); `changes` records and `describeHostilityChanges` text (including locked entries); `isPairLocked` for all four mode combinations; `listNonPartyForces`; `canEditForceHostility` (GM/non-GM, no table, 1 force, 2 forces); `areHostileForces` before/after each scenario (peace, undo retaliation, mode flip); malformed/null table -> no-op.
- [x] **Step 2: Run** `npx vitest run tests/force-hostility.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1224: pure hostility edit helpers"
```

---

### Task 2: Dialog, apply and entry point

**Files:**
- Create: `scripts/force-hostility-dialog.mjs` (`hostilityFormHtml`, `readHostilityForm`, `openForceHostilityDialog`, `applyHostilityEditToCombat`, `wouldEndCombat`)
- Modify: `scripts/module.mjs` (the context-menu entry), `scripts/dungeon-combat.mjs` (export `autoResolveIfDecided` or a wrapper), `lang/en.json`, the module stylesheet (matrix table rules; **find** where `pf2edc-force-*` rules live)
- Test: `tests/force-hostility-dialog.test.mjs` (new)

**Interfaces:**
- `applyHostilityEditToCombat(combat, edit, deps) -> Promise<{ ok, reason?, changes? }>`, `wouldEndCombat(combat) -> boolean`, `hostilityFormHtml(args) -> string`, `readHostilityForm(root, forces) -> { modes, pairs }`.

- [ ] **Step 1: Write failing tests (stub combat/flags/chat/dialog)**: the form HTML marks locked cells with the explanation and checks existing pairs; `readHostilityForm` emits only changed modes/pairs; apply re-reads the live table and applies only the GM's edits (a pair added by retaliation meanwhile survives); one `setFlag` write, none when nothing changed; the whisper text; the combat-end check runs after a successful write (stub returns a decided combat and the result reaches the caller), not after a failed write; `setFlag` rejection notifies and leaves everything untouched; `wouldEndCombat` mirrors `combatSideStatus`; entry `condition` honors GM/table/force-count rules; HTML-escaping of force names; the dialog Cancel returns null and writes nothing.
- [ ] **Step 2: Run** `npx vitest run tests/force-hostility-dialog.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/force-hostility*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts lang styles tests
git commit -m "#1224: GM force hostility dialog and context-menu entry"
```

---

### Task 3: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new file and its edges).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1224: docs and version for mid-combat force hostility"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A three-force combat (Undead = Everyone, Goblins and Bandits = Party only): make Goblins and Bandits hostile and confirm they fight; set Undead to Party only and make peace between all three and confirm no enemy-vs-enemy attacks are chosen; undo a retaliation pairing created by a stray attack; confirm the GM whisper lists the changes and the entry is absent for players and for dungeon-room combats.

## Self-review

- Spec coverage: pure helper with locking, normalization, `changes` (Task 1); dialog rows, pair matrix, live locks, preselected retaliation pairs, party note, end-of-combat warning (Task 2); apply = live re-read, one write, whisper, combat-end check (Task 2); entry visibility rules (Tasks 1-2); error handling (Tasks 1-2).
- Deviations (planning-time): the spec's claim about `autoResolveIfDecided` is corrected against the code (it uses `combatSideStatus`), which makes the spec's pre-apply warning effectively a no-op guard -- implemented as specified and flagged; `readHostilityForm` emits only changed fields so a concurrent retaliation write is not overwritten; `autoResolveIfDecided` gets exported (or wrapped) for the dialog's call.
- Names consistent: `applyHostilityEdit`, `isPairLocked`, `listNonPartyForces`, `describeHostilityChanges`, `canEditForceHostility`, `force-hostility-dialog.mjs`, `hostilityFormHtml`, `readHostilityForm`, `openForceHostilityDialog`, `applyHostilityEditToCombat`, `wouldEndCombat`, keys `PF2EDC.Dungeon.Combat.ForceHostility.*`.
