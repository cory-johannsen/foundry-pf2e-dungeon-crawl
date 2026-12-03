# Corpses of Dead Party Characters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dead party character leaves a corpse record on its token that the corpse abilities (#982 Consume Flesh/Feed, #1062 Collect Brain, #1063/#1064 follow-ups) can use, behind a world setting `deadPcCorpses` (default on); the PC's death is read from the system's dead state, feeding on a PC corpse is announced publicly with a GM-only resurrection note, and reviving the PC clears the record.

**Architecture:** Extend `scripts/corpses.mjs` (record gets `pc`/`creatureType`; `corpsesNear` gates PC records on the setting so every existing caller is covered with no call-site edits), add a PC-death detector (`scripts/pc-corpses.mjs`: pure `isPcDead`, `writePcCorpseRecords`, `clearPcCorpseRecords`) wired to the module's defeat seam plus `createActiveEffect` / `deleteActiveEffect` / `updateActor` fallbacks in `module.mjs`, and one shared helper `recordCorpseConsumed` that replaces the three `markConsumed`+`setFlag` call sites in `dungeon-combat.mjs` and posts the PC announcements.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-party-character-corpses-design.md`

## Global Constraints

- **Setting:** `deadPcCorpses`, world scope, GM-configurable (`config: true`), boolean, default `true`; name/hint in `lang/en.json` under `PF2EDC.Settings.DeadPcCorpses.*` ("Dead party characters leave corpses"). Read at call time. When false: no PC record is written, existing PC records are ignored by `corpsesNear` (not deleted, so toggling back restores them), no PC announcements.
- **Record shape (spec):** `buildCorpseRecord` output plus `pc: true` and `creatureType` (derived from traits: the first of `humanoid`, `animal`, `beast`, `fey`, `fiend`, `celestial`, `dragon`, `giant`, `monitor`, `plant`, `fungus`, `aberration`, `ooze`, `construct`, `elemental`, `spirit`, `undead` found among the traits, else `null`; one pure table in `corpses.mjs`). Written once per token (idempotent; an existing record is never overwritten), to **every token of the actor** (`actor.getDependentTokens()`, falling back to `actor.getActiveTokens()`), only where a token exists (none -> no record, debug log). `diedAtWorldTime` = `game.time.worldTime` at detection (unreadable clock -> no record).
- **Detection (discover the reliable signal first, Task 2 step 1):** read the installed PF2e 8.5 code (and a real dead PC via the `foundry-rest` skill if available) for how a character is marked dead (expected: the core `dead` status effect on the actor, `actor.statuses.has("dead")`, and the combatant `defeated`); write `isPcDead(actor)` over that signal with a documented fallback (`hp.value <= 0` and the `dying` condition value `>= 4 - doomed`). Paths: (1) the module's defeat seam when a character target reaches dead, (2) `createActiveEffect` for the `dead` status, (3) `updateCombatant` with `defeated: true` for a character combatant, (4) `updateActor` fallback when HP <= 0 and `isPcDead`. All idempotent, GM client only (`game.users.activeGM?.isSelf`), each isolated in try/catch.
- **Revival:** `deleteActiveEffect` of the `dead` status, or `updateActor` raising HP above 0 with `isPcDead` false -> clear the PC's corpse records (the flag on each token, including `consumedBy`); the creature is alive again. A record on a deleted token disappears with it.
- **Abilities:** every corpse ability treats a PC corpse like a monster corpse when the setting is on, because they all query through `corpsesNear`; their candidate summaries add "(a fallen party member)" after the corpse name via a shared `corpseDisplayName(corpse)` helper (`record.pc` -> `"<name> (a fallen party member)"`) used where #982/#1062 build `corpseInfo`/summaries; the NON_FLESH trait filter applies to PCs unchanged.
- **Feeding announcement:** `recordCorpseConsumed(combat, combatant, corpse, abilitySlug, abilityName) -> Promise<{ gmNote? }>` marks the corpse consumed (`markConsumed` + token `setFlag`, as the three current call sites do) and, only when `corpse.record.pc` and the setting is on, posts a public chat line "`<eater>` feeds on `<name>`'s remains" and a GM-only whisper "`<name>`'s body has been fed on; consider whether it affects resurrection." (escaped HTML). Failure to write the flag keeps the existing behavior (a returned `gmNote`).
- **Resurrection stays RAW:** the module never blocks or modifies a resurrection.
- A PC revived while a monster is mid-ability: the existing target re-check at execution aborts unspent (covered by a test that the revived record is gone).
- **Out of scope:** blocking resurrection, allied NPC/summon corpses, cosmetic visuals.
- **Architecture impact:** one new module `scripts/pc-corpses.mjs` imported by `module.mjs` and `dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; a new world setting appears after reload; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.18 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- With the setting off, a dead PC leaves no record and an existing PC record is skipped by every corpse ability; turning it back on restores it (Task 1 test).
- Two death signals for the same PC (seam + `createActiveEffect` + `updateActor`) write exactly one record and never overwrite `consumedBy` (Task 2 test).
- A revived PC loses its record, and a monster whose chosen corpse was just revived aborts without spending the action (Task 2/3 tests).
- A PC with tokens on two scenes gets a record on each; a PC with no token gets none and nothing throws (Task 2 test).
- Feeding on a monster corpse posts no PC lines; feeding on a PC corpse posts exactly one public line and one GM-only whisper (Task 3 test).

---

### Task 1: Setting, record shape and the `corpsesNear` gate

**Files:**
- Modify: `scripts/corpses.mjs` (`buildCorpseRecord`, `corpsesNear`, new `corpseCreatureType`, `corpseDisplayName`, `pcCorpsesEnabled`), `scripts/module.mjs` (setting registration in the init settings block near line ~171), `lang/en.json`
- Test: `tests/corpses.test.mjs` (extend; `ls tests | grep corpses`), `tests/pc-corpse-setting.test.mjs` (new)

**Interfaces:**
- `pcCorpsesEnabled() -> boolean`: `game.settings.get(MODULE_ID, "deadPcCorpses")`, `true` when the setting or `game` is unavailable (tests and early load).
- `buildCorpseRecord(combatant, { now, round })` adds `pc: actor.type === "character"` and `creatureType` (`corpseCreatureType(traits)`); existing fields unchanged (existing tests untouched).
- `corpsesNear(tokens, from, { ..., includePcs = pcCorpsesEnabled() })`: skips a record with `pc: true` when `includePcs` is false.
- `corpseDisplayName(corpse) -> string` per Global Constraints.

- [x] **Step 1: Write failing tests**: `buildCorpseRecord` for a character combatant has `pc: true` and `creatureType: "humanoid"` (traits `["human","humanoid"]`), for an NPC `pc: false`; `corpsesNear` with `includePcs: false` skips a PC record and keeps a monster one, with `true` includes both; default follows a stubbed `game.settings.get`; the setting registers with default `true`, world scope, boolean; `corpseDisplayName` for PC and monster.
- [x] **Step 2: Run** `npx vitest run tests/corpses.test.mjs tests/pc-corpse-setting.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; add the lang keys.
- [x] **Step 4: Run** `npx vitest run tests/corpses*.test.mjs tests/npc-corpse*.test.mjs tests/dungeon-combat-npc-*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/corpses.mjs scripts/module.mjs lang/en.json tests
git commit -m "#1065: deadPcCorpses setting and PC-aware corpse records and queries"
```

---

### Task 2: Death detection, record writing and revival clearing

**Files:**
- Create: `scripts/pc-corpses.mjs`
- Modify: `scripts/module.mjs` (hooks), `scripts/dungeon-combat.mjs` (the defeat seam `applyDefeatIfReducedToZero` character branch ~line 7985: after the dying increase, if `isPcDead(actor)` call `writePcCorpseRecords`; the `updateActor` fallback at ~line 1510 currently skips characters: let characters through to `writePcCorpseRecords` only)
- Test: `tests/pc-corpses.test.mjs` (new)

**Interfaces:**
- `isPcDead(actor) -> boolean` per Global Constraints (pure over `actor.statuses`, `actor.system.attributes.hp`, `actor.conditions`/`actor.getCondition?.("dying")`, `doomed`).
- `writePcCorpseRecords(actor, { now = game.time.worldTime, round = game.combat?.round ?? null } = {}) -> Promise<number>`: setting off -> 0; for each token of the actor without an existing record, `token.setFlag(MODULE_ID, "corpse", buildCorpseRecord({ actor, token }, { now, round }))`; returns the number written; per-token try/catch.
- `clearPcCorpseRecords(actor) -> Promise<number>`: `token.unsetFlag` on every token carrying a `pc: true` record; returns the number cleared.
- Hooks in `module.mjs` (GM client only): `createActiveEffect` (status `dead` on a character actor) -> write; `deleteActiveEffect` (status `dead`) -> clear; `updateCombatant` (`changes.defeated === true`, character) -> write (`defeated` false and not dead -> clear); `updateActor` (HP change on a character) -> write when `isPcDead`, clear when HP > 0 and not dead.

- [ ] **Step 1: Discovery**: determine the dead signal (Global Constraints) and note the finding in a comment above `isPcDead`; if the real signal differs from the expected `dead` status, adjust the hook list accordingly (the hook set stays: seam + effect create/delete + combatant + actor).
- [ ] **Step 2: Write failing tests** (fake actors/tokens): `isPcDead` for a `dead` status, for dying 4 with doomed 0, dying 3 with doomed 1, alive at 0 HP with dying 2 (false); `writePcCorpseRecords` writes once for two signals, keeps an existing record's `consumedBy`, writes to both scene tokens, none for a tokenless actor, nothing with the setting off; `clearPcCorpseRecords` removes only PC records; each hook handler (exported as pure-ish functions `onPcDeadSignal`, `onPcReviveSignal`) ignores NPC actors and non-GM clients; handler errors are swallowed and logged.
- [ ] **Step 3: Run** `npx vitest run tests/pc-corpses.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces; register the hooks next to the existing `updateCombatant` hooks (~line 907) and wire the seam/fallback edits.
- [ ] **Step 5: Run** `npx vitest run tests/pc-corpses.test.mjs tests/dungeon-combat*.test.mjs tests/corpses*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts/pc-corpses.mjs scripts/module.mjs scripts/dungeon-combat.mjs tests/pc-corpses.test.mjs
git commit -m "#1065: record dead party characters as corpses and clear them on revival"
```

---

### Task 3: Ability integration: display name and feeding announcements

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the corpse summary builders -- `corpseInfo` at ~line 6125, the #1062 brain entries, any #1063 builders already merged -- use `corpseDisplayName`; replace the `markConsumed` + `setFlag` sites at ~lines 15570 and 15656 and the #982 executor's equivalent with `recordCorpseConsumed`)
- Test: `tests/dungeon-combat-pc-corpse-abilities.test.mjs` (new), update the existing #982/#1062 tests only if their mocks need the new helper

**Interfaces:**
- `recordCorpseConsumed(combat, combatant, corpse, abilitySlug, abilityName) -> Promise<{ gmNote?: string }>` exported from `scripts/pc-corpses.mjs` (pure of `dungeon-combat.mjs`; the combat module passes the corpse, the eater uuid is derived inside as `combatant.token?.uuid ?? combatant.actor?.uuid`). The three call sites keep their own result handling (they return `gmNote` upward exactly as now).

- [ ] **Step 1: Write failing tests**: a Consume Flesh / Feed / Collect Brain entry against a PC corpse (setting on) is offered with "(a fallen party member)" in the summary and is not offered with the setting off; the executor against a PC corpse calls `recordCorpseConsumed`, posting one public line and one GM whisper and the consumed marker; against a monster corpse no PC lines; a flag-write failure returns `gmNote` and still posts the lines; a corpse revived before execution (record gone) -> `performed: false`, nothing spent.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-pc-corpse-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-corpse*.test.mjs tests/npc-brain*.test.mjs tests/pc-corpses.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1065: corpse abilities treat party-member corpses with announcements"
```

---

### Task 4: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`, `README.md` (settings list, if the README documents module settings: `grep -n "setting" README.md`)

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new module `pc-corpses.mjs`; new import edges from `module.mjs` and `dungeon-combat.mjs`); add one sentence on PC corpses and the setting.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json README.md
git commit -m "#1065: docs and version for party-character corpses"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With the setting on: a PC dies in combat (dying reaching its limit); a ghoul adjacent offers Consume Flesh against the body with "(a fallen party member)"; feeding posts the public line and the GM whisper; reviving the PC (raise dead or removing the dead status) removes the corpse (no further offers). With the setting off in module settings: the same death leaves nothing to feed on, and turning it back on (before revival) makes the body feedable again.

## Self-review

- Spec coverage: setting and opt-out semantics (Task 1); detection via seam + effect/combatant/actor fallbacks, idempotence, multi-token, no-token (Task 2); revival clearing (Task 2); ability treatment, summary marking, public line and GM whisper, consumed marker (Task 3); queries honoring the setting (Task 1); docs (Task 4).
- Deviations (planning-time): the setting gate lives inside `corpsesNear` (one place) instead of a new `includePcs` parameter at each call site (the option exists for tests and explicit callers, defaulting to the setting); the exact dead signal is discovered first and the hook set adjusted if it differs; announcements are centralized in `recordCorpseConsumed`, replacing three duplicated `markConsumed`+`setFlag` blocks.
- Names consistent: `deadPcCorpses`, `pcCorpsesEnabled`, `corpseCreatureType`, `corpseDisplayName`, `isPcDead`, `writePcCorpseRecords`, `clearPcCorpseRecords`, `recordCorpseConsumed`, `onPcDeadSignal`, `onPcReviveSignal`.
