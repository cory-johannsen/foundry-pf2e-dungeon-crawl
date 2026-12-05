# Mark Target GM Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only "Sustained effects…" combat-tracker menu item opens a dialog on a source combatant listing its sustained abilities, with a Dismiss button (#1624) and a trusted-ally editor (#1625) for Mark Target. #1628 (dead source) is ruled rules as written: the mark stays, so it needs only that the dialog works for a defeated source.

**Architecture:** Pure helpers (`applyAllyEdit`, `planDismissal`) live in `scripts/sustained-effects.mjs` beside the existing mark helpers. A new `scripts/sustained-effects-dialog.mjs` holds the form HTML builder, form reader, apply functions and the menu item factory, with every Foundry/combat dependency injected (so it imports only `sustained-effects.mjs`, never `dungeon-combat.mjs`). `scripts/dungeon-combat.mjs` exports one `gmSustainedDeps(combat)` that reuses the existing `dismissDepsFor`/`extendSustainedMark`/`combatantAllies`; `scripts/module.mjs` registers the menu item beside the #1224 item. Pattern: `scripts/force-hostility-dialog.mjs` (`forceHostilityMenuItem`).

**Tech Stack:** Node ESM, vitest, Foundry v14 (Dialog/DialogV2 as the #1224 dialog uses).

**Spec:** `docs/superpowers/specs/2026-12-04-mark-target-gm-controls-design.md`

## Global Constraints

- Tickets: #1624 (Dismiss), #1625 (ally editing), #1628 (dead source; no mark-ending code, no `deleteToken` listener; closes with the ruling). The worker comments the ruling on #1628 and closes it at merge; #1624 and #1625 go to `verification` (live look).
- Menu item: GM only (`game.user.isGM`), shown only when the combatant's actor has a non-empty `readSustaining(actor)` record, including a defeated combatant. Registered in `combatantContextEntries()` in `scripts/module.mjs` next to `forceHostilityMenuItem`.
- Dismiss is offered only for a record with `dismissible: true` (Mark Target). It removes each target's mark effect and clears the record exactly as `executeDismissMark` does; the AI's `shouldDismissMark` hostile-alive check does NOT apply. The GM confirms first; a GM-whisper chat note records it. AI Sustain/Dismiss behavior is unchanged.
- Ally editor only for a record with `allyDesignation`. Checklist = the source's allies (`combatantAllies(combat, source)`, NO line-of-sight requirement), pre-checked from `entry.trustedAllies`; cap `allyDesignation.max`; the GM can also uncheck (the AI never removes). Save rebuilds each live target's mark through `extendMarkEffect(effect, signatures, trustedAllies)` (rules slug `trusted-ally`) and writes the record via `recordSustaining`. A vanished mark effect is skipped with a GM whisper and the record is still written. A record with no live targets writes the list and changes no effects. A trusted ally that has since left the combat stays editable as unchecked/dropped (unknown tokens are dropped by `applyAllyEdit`).
- Only the GM who opened the dialog applies the edit. Writes never throw into the UI (log with the `${MODULE_ID} |` prefix, notify on failure).
- Existing #1102 tests still pass. Localized strings in `lang/en.json` under `PF2EDC.Dungeon.Combat.SustainedEffects.*`.
- **Architecture impact:** new `scripts/sustained-effects-dialog.mjs` imported from `module.mjs`, and `dungeon-combat.mjs` gains an export consumed by `module.mjs`: run `update-architecture-docs` in the same PR (Task 3).
- **Deployment impact:** none (`scripts/` and `lang/` only).
- Patch bump `module.json` above `origin/main`'s at merge time.

## Review Focus

- The menu item appears for a defeated source that still has a record, and never for a non-GM or an actor with no record (Task 3 test).
- Dismiss on a mark whose targets are all still hostile and alive still works (the AI check is bypassed), and a missing effect does not stop the rest (Task 2 test).
- Checking more allies than `max` is capped, not rejected silently: the form disables further boxes at the cap, and `applyAllyEdit` caps anyway (Tasks 1, 2 tests).
- Unchecking every ally clears `trustedAllies` and the `trusted-ally` rules from each mark (Task 2 test).
- A defeated source: Dismiss and the editor both work, and the mark is otherwise left alone (Task 3 test; #1628).

---

### Task 1: Pure helpers

**Files:**
- Modify: `scripts/sustained-effects.mjs`
- Test: `tests/sustained-effects.test.mjs` (or `tests/sustained-mark-target.test.mjs`, whichever already covers `designateAllies`)

**Interfaces:**
- Produces: `applyAllyEdit(entry, tokenIds, validIds) -> string[]` — de-duplicated, order preserved, drops ids not in `validIds` (a Set/array of the source's current ally token ids), capped at `entry.allyDesignation.max` (0/absent max -> `[]`); never mutates `entry`; non-array input -> `[]`.
- Produces: `planDismissal(entry) -> { targets: Array<{ id, effectId }>, note: string }` — the entry's targets with an `effectId` plus a one-line note "dismissed <abilityName> (<n> mark(s))"; `null`/non-dismissible entry -> `{ targets: [], note: "" }`.

- [x] **Step 1: Write failing tests**: `applyAllyEdit` caps at max, de-duplicates, removes (shorter list returned as given), drops unknown ids, handles empty/`undefined`, preserves order, does not mutate; `planDismissal` returns each target's effect id, skips targets without one, empty for a non-dismissible entry, note pluralization (1 mark / 2 marks).
- [x] **Step 2: Run** `npx vitest run tests/sustained-effects.test.mjs tests/sustained-mark-target.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** both next to `designateAllies`/`shouldDismissMark`.
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts/sustained-effects.mjs tests && git commit -m "#1624: pure ally-edit and dismissal helpers"`

### Task 2: The dialog module and the apply paths

**Files:**
- Create: `scripts/sustained-effects-dialog.mjs`
- Modify: `scripts/dungeon-combat.mjs` (export `gmSustainedDeps(combat, source)`), `lang/en.json`
- Test: `tests/sustained-effects-dialog.test.mjs` (new)

**Interfaces:**
- Consumes: `readSustaining`, `recordSustaining`, `applyAllyEdit`, `planDismissal`, `executeDismissMark` from `sustained-effects.mjs`; deps from `gmSustainedDeps`.
- Produces in the dialog module:
  - `sustainedFormHtml({ entries, alliesOf, names, labels }) -> string` (pure): per ability `<section data-ability="<slug>">` with name, living targets (names), `roundsSustained/maxRounds`, a Dismiss button (`data-dismiss="<slug>"`) only when `entry.dismissible`, and, only with `allyDesignation`, a checklist `<input type="checkbox" data-ally="<tokenId>">` per ally pre-checked from `trustedAllies`, with a "n/max" counter.
  - `readAllyForm(root, slug) -> string[]` (checked token ids in DOM order).
  - `dismissSustained(combatant, slug, deps) -> Promise<{ ok, removed }>` (uses `executeDismissMark` with `deps.targetOf`/`deps.removeMark`, GM-whispers the note via `deps.whisper`, never throws).
  - `saveTrustedAllies(combatant, slug, tokenIds, deps) -> Promise<{ ok, rebuilt, skipped }>` (normalizes with `applyAllyEdit`, rebuilds each live target's mark via `deps.extendMark(target, t, entry, ids)`, whispers per skipped target, writes the record through `recordSustaining` with `trustedAllies` set and everything else unchanged, never throws).
  - `openSustainedEffectsDialog(combatant, deps) -> Promise<void>`.
- `gmSustainedDeps(combat, source)` in `dungeon-combat.mjs` returns `{ targetOf, removeMark, extendMark, alliesOf, whisper }` built from the existing `dismissDepsFor(combat)`, `extendSustainedMark`, `combatantAllies` (no LOS filter) and `whisperGmContent`; `alliesOf(source) -> [{ tokenId, name }]`.

- [ ] **Step 1: Write failing tests**: form HTML shows Dismiss only for `dismissible`, the ally checklist only with `allyDesignation`, pre-checks current allies, disables unchecked boxes at the cap, escapes names; `dismissSustained` deletes every target's effect, clears the record, whispers once, continues past a target whose effect is gone, and works when every target is still hostile and alive; `saveTrustedAllies` calls `extendMark` once per live target with the capped, validated list, writes `trustedAllies`, leaves `roundsSustained`/targets untouched, skips a vanished target with a whisper but still writes the record, with no live targets writes the list and calls `extendMark` zero times, unchecking all yields `[]` and `extendMark` still runs (to strip the rules); both functions swallow thrown deps and return `ok: false`.
- [ ] **Step 2: Run** `npx vitest run tests/sustained-effects-dialog.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the module (dialog shell and confirm prompt follow `force-hostility-dialog.mjs`'s `openForceHostilityDialog`; Dismiss asks for confirmation before calling `dismissSustained`) and `gmSustainedDeps`; add lang keys (`Entry` "Sustained effects…", `Dismiss`, `DismissConfirm`, `Allies`, `Save`, `Targets`, `Rounds`, `Dismissed` note, `AllyCap`).
- [ ] **Step 4: Run** `npx vitest run tests/sustained-effects-dialog.test.mjs tests/sustained*.test.mjs tests/dungeon-combat-sustained-save.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts lang tests && git commit -m "#1624 #1625: GM dismiss and trusted-ally editor for sustained effects"`

### Task 3: Menu item, architecture docs, version

**Files:**
- Modify: `scripts/sustained-effects-dialog.mjs` (add `sustainedEffectsMenuItem({ getGame, getDeps })`), `scripts/module.mjs` (push the item next to `forceHostilityMenuItem(...)` in `combatantContextEntries`), `docs/architecture.md`, `module.json`
- Test: `tests/sustained-effects-dialog.test.mjs`, a module wiring test following `tests/module-force-hostility-entry.test.mjs`

**Interfaces:**
- Produces: `sustainedEffectsMenuItem({ getGame = () => globalThis.game, getDeps }) -> { name, icon, condition(li), callback(li) }`; `condition` true only for a GM and a combatant whose actor has a non-empty `readSustaining` (a defeated combatant qualifies); `callback` opens the dialog for that combatant.

- [ ] **Step 1: Write failing tests**: `condition` true for a GM with a record, false for a non-GM, false with `{}`/no record, true for a defeated combatant with a record; `callback` calls `openSustainedEffectsDialog` once; module wiring: the item is among `combatantContextEntries()`' entries (copy the shape of the #1224 wiring test).
- [ ] **Step 2: Run** `npx vitest run tests/sustained-effects-dialog.test.mjs tests/module-sustained-effects-entry.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the factory and registration. Run the `update-architecture-docs` skill (new file, new import edges) and add one sentence on the GM sustained-effects dialog to the sustained-effects paragraph. Bump `module.json` (patch) after re-reading `origin/main`'s version.
- [ ] **Step 4: Run** the full suite `npx vitest run` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts docs module.json tests && git commit -m "#1624 #1625 #1628: Sustained effects menu item, architecture docs and version"`

### Planner decisions (spec was silent)

- The dialog module takes every Foundry/combat dependency by injection and `dungeon-combat.mjs` exports one `gmSustainedDeps`, so `sustained-effects-dialog.mjs` has no import of the 20k-line `dungeon-combat.mjs` (keeps the import graph acyclic, matching `force-hostility-dialog.mjs`).
- The ally checklist caps at `max` in the UI by disabling further boxes; `applyAllyEdit` enforces it again server-side.
- #1628 gets no code: the worker comments the ruling (mark persists per "fades away naturally after 1 day") and closes it at merge; its only test is the defeated-source case in Tasks 2/3.
- Live check for `verification`: open the menu on a venator with a mark, dismiss it, re-mark and edit allies, and open it on a defeated venator.
