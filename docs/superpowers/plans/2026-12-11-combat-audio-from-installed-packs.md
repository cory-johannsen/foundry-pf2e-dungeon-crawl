# Combat Audio From the Installed Packs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Combat sounds come from slot pools that can point at the installed PSFX and Game Audio Bundle packs by path, with the bundled sounds as the fallback and a GM-editable override setting, plus new per-damage-type spell and heal slots and a preview window that auditions candidates and builds pools.

**Architecture:** A new pure module `scripts/sound-slots.mjs` holds the slot table, pool resolution, override validation and the shortlist (names only). `scripts/dungeon-sound.mjs` keeps its existing pure path functions and routes every `play*Sound` through the slot resolver (async, fire-and-forget). A world setting `soundOverrides` stores overrides. The #600 preview window gains candidates, "use this", "add to pool" and resets.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-combat-audio-from-installed-packs-design.md` (#2120; builds on #600 and #1992)

## Global Constraints

- **Licences.** No PSFX or pack audio is copied, committed, bundled or fixtured anywhere in the repo, and nobody (worker or tests) analyses, decodes, transcribes or classifies the audio files: the shortlist is built from folder and file NAMES only, and the preview lists names returned by `FilePicker.browse`. Auditioning happens by ear by the owner in the preview window.
- Packs are referenced in place by path under allowed prefixes only: `modules/psfx/`, `modules/gAudioBundle-1/` through `modules/gAudioBundle-4/`, and the module's own `modules/pf2e-dungeon-crawl/assets/sounds/`. Allowed extensions: `.ogg`, `.mp3`, `.wav`, `.flac`, `.webm`, `.m4a`.
- Slots: today's `DUNGEON_SOUND_FILES` keys (14: doorOpen, doorLock, doorUnlock, strikeHitBludgeoning, strikeHitPiercing, strikeHitSlashing, strikeHitBow, strikeHitCrossbow, strikeHitThrown, strikeMiss, strikeCriticalMiss, strikeCriticalHit, strikeBlocked, creatureDeath; the spec says 15, the worker uses the keys the file actually has) plus `spellHit`, `spellMiss`, per-damage-type `spellHit<Type>` and `spellMiss<Type>` for fire, cold, electricity, acid, force, sonic, mental, poison, void, vitality, and `heal`. Spell slots default to the current card sounds (`card-arcane.ogg` hit, `card-query.ogg` miss); `heal` defaults to `card-restore.ogg`.
- Defaults are the current bundled sounds until the owner chooses (spec: "slots not chosen keep today's sounds"); the shortlisted pack paths are candidates only, and become defaults in a later edit after the owner's by-ear choice.
- Resolution: a random member of the slot's resolved pool (override if valid, else the default pool); a path failing `foundry.utils.srcExists` is skipped (result cached per path for the session); if every pool member is missing the bundled fallback plays and the slot is logged once per session. An invalid override entry is ignored with a log line. Playback never throws or stalls (`audio.mjs` stays fire-and-forget).
- World setting `soundOverrides` (`scope: "world"`, `config: false`, `type: Object`): `{ "<slot>": "<path>" | ["<path>", ...] }`, a pool at most 40 paths, unknown slot names ignored. GM-editable through the preview window only.
- `module.json`: the packs go under `relationships.recommends` (never `requires`): ids `psfx` and `gAudioBundle-1` .. `gAudioBundle-4`, `type: "module"`.
- Foundry 14 only. Deployment impact: `scripts/`, `module.json`, `lang/`, `templates/` and a new world setting: world reload on every client after the update, no restart; the packs must be present on the live Foundry for pack sounds to play. Architecture impact: one new `scripts/sound-slots.mjs` leaf imported by `dungeon-sound.mjs` and the preview app, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL; this ticket edits the manifest too, so rebase carefully).
- Left out (ticketed by the specifier): sneak attack, trap triggers, sounds for conditions and reactions.

## Review Focus

- A missing pack (not installed on a table): every slot still plays the bundled sound, with one log line per slot per session, never one per play.
- Two sounds at once (a door and a hit) and a rapid burst of strikes: resolution is per call and stateless apart from the cached existence map and the logged-once set.
- A corrupt `soundOverrides` (string, array, wrong slot, path outside the allowed prefixes, a `..` segment, a non-audio extension): ignored with a log line, defaults play.
- `srcExists` rejecting or throwing: treated as missing for that call and not cached as a permanent miss (cache only definite answers).
- The heal sound plays only when healing actually lands (amount greater than 0), once per heal, for the whole table; a heal of 0 or a failed heal is silent.
- The damage type of a multi-type or typeless spell: first damage entry's type decides; none or unmapped uses the generic `spellHit`/`spellMiss`.

## Planner findings

- **Callers.** Strike sounds go through `playStrikeSound` (`dungeon-combat.mjs:14586`, `:20886`); save-spell sounds through `playSpellSaveSound(outcome)` at seven sites (`:21107`, `:21226`, `:21301`, `:21785`, `:21875`, `:21968`, plus the attack ones); attack spells through `playAttackSpellSound(outcome)` (`:21448`, `:28027`); death through `playCreatureDeathSound`; doors through `playDoorSound` (`module.mjs`). All have the `spell` in scope at the spell sites, so the plan adds an optional second argument `{ damageType }` computed by a pure `spellDamageType(spell)`, with the old one-argument call still valid (generic slot).
- **Heal sites.** Spell heals roll at `dungeon-combat.mjs:21620` and `:21719` (`healRoll.total`); NPC self-heals go through `applyNpcSelfHeal` (`:24064`, which returns `{ performed, healed }`); area heals apply through the NPC ally area path (`scripts/npc-ally-area-apply.mjs`). `playHealSound()` goes at each place the heal lands, guarded by a positive amount; the worker confirms the area-heal site by reading `applyNpcAllyArea*` and keeps one call per heal event, not per target.
- **Existing pure exports stay.** `soundPath`, `strikeSoundPath`, `spellSaveSoundPath`, `spellAttackSoundPath` and `soundPreviewEntries` keep their behavior (their tests, `tests/dungeon-sound.test.mjs` and `tests/sound-preview-app.test.mjs`, stay green); the new slot keys come from new sibling functions (`strikeSlotKey`, `spellSaveSlotKey`, `spellAttackSlotKey`). The play wrappers switch to slot keys.
- **Preview candidates are browsed, not hardcoded files.** The shortlist is folder names; the preview calls `foundry.applications.apps.FilePicker.implementation.browse("data", folder)` (or the v14 equivalent the worker finds in `scripts/` already using FilePicker) and lists the returned file names. Browsing returns names only, which the licence allows; the worker does not open the files.
- **The owner's by-ear step is a verification step.** After merge the ticket moves to `verification` (merge with no closing keyword): the owner auditions in the preview window, chooses, and a follow-up edit turns the choices into defaults.

---

### Task 1: The slot table and resolver (pure)

**Files:**
- Create: `scripts/sound-slots.mjs`
- Test: `tests/sound-slots.test.mjs`

**Interfaces:**
- Produces:
  - `SLOT_DEFAULTS: Record<slotKey, string[]>` — default pools (bundled `modules/pf2e-dungeon-crawl/assets/sounds/<file>` paths), every slot above.
  - `BUNDLED_FALLBACK: Record<slotKey, string>` — the one bundled file per slot (equal to the single default today).
  - `SHORTLIST: Record<slotKey, string[]>` — candidate FOLDERS (names only, from the spec's shortlist), each under an allowed prefix.
  - `isAllowedSoundPath(path: string): boolean` — allowed prefix, allowed extension, no `..`, no `//`.
  - `validateOverrides(raw): { overrides: Record<slotKey, string[]>, problems: string[] }` — drops unknown slots, non-string or disallowed paths, pools over 40, non-object input.
  - `resolveSlot(slotKey, { overrides, exists, rng = Math.random, loggedMissing = new Set(), log = console.warn }): Promise<string | null>` — picks a random member of the (override or default) pool among those `exists(path)` confirms (a rejecting or throwing `exists` counts as missing for the call), tries the remaining members if the pick is missing, falls back to `BUNDLED_FALLBACK[slotKey]` and logs once per slot when no member exists; `null` for an unknown slot.
  - `makeExistsCache(srcExists): (path) => Promise<boolean>` — caches only definite true or false answers.
  - `spellDamageType(spell): string | null` and `spellSlotKey(outcomeKind: "hit" | "miss", damageType): string` — `"spellHit"`/`"spellMiss"` for unknown or null types; `"spellHitFire"` etc. for the ten listed types.

- [ ] **Step 1: Write failing tests:** every `SLOT_DEFAULTS` and `SHORTLIST` path is a string passing `isAllowedSoundPath`; defaults for pre-existing slots equal today's `soundPath(key)`; `isAllowedSoundPath` rejects `../`, `http://`, `modules/other/x.ogg`, `modules/psfx/x.txt`; `validateOverrides` accepts a path and a pool, drops unknown slots and bad paths with a problem each, rejects a 41-member pool, handles `null`, a string and an array; `resolveSlot` returns a pool member (seeded rng), skips a missing member, falls back to the bundled file when all are missing and logs exactly once across three calls, uses an override over the default, ignores an invalid override, treats a throwing `exists` as missing, returns null for an unknown slot; `makeExistsCache` calls `srcExists` once per path for definite answers and retries after a throw; `spellSlotKey("hit","fire")` is `spellHitFire`, `("miss","bogus")` is `spellMiss`; `spellDamageType` reads `system.damage` first entry's `damageType` (object keyed or array form) and null for a spell with none.
- [ ] **Step 2: Run** `npx vitest run tests/sound-slots.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the exports in `scripts/sound-slots.mjs` (no Foundry globals; `srcExists` and `rng` injected; fill `SHORTLIST` from the spec's shortlist list, one entry per slot named there, e.g. `strikeHitSlashing: ["modules/psfx/impacts/slashing", "modules/psfx/weapon-attacks/sword"]`; folder names exactly as the spec writes them, the worker verifies by browsing the installed pack, never by opening a file).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2120: sound slot table and resolver`.

### Task 2: Route the play functions through the slots

**Files:**
- Modify: `scripts/dungeon-sound.mjs` (new `strikeSlotKey`, `spellSaveSlotKey`, `spellAttackSlotKey`, `playHealSound`, `getSoundOverrides`, a module-level exists cache and logged set; `playStrikeSound`, `playSpellSaveSound(outcome, { damageType } = {})`, `playAttackSpellSound(outcome, { damageType } = {})`, `playCreatureDeathSound`, `playDoorSound` now resolve a slot then `playSound`), `scripts/module.mjs` (register the `soundOverrides` setting in the existing settings block), `scripts/dungeon-combat.mjs` (pass `{ damageType: spellDamageType(spell) }` at the spell sound sites listed in Planner findings; `playHealSound()` at each heal site)
- Test: `tests/dungeon-sound-slots.test.mjs` (new); `tests/dungeon-sound.test.mjs` and `tests/module-door-sound-hook.test.mjs` stay green

**Interfaces:**
- Consumes: Task 1.
- Produces: `playHealSound(): void`; `getSoundOverrides(): Record<slotKey, string[]>` (reads `game.settings.get(MODULE_ID, "soundOverrides")` through `validateOverrides`, `{}` on any error).

- [ ] **Step 1: Write failing tests** (mock `../scripts/audio.mjs` `playSound`, inject `srcExists` through a test setter exported for tests): a hit plays the resolved pack path when it exists and the bundled path when it does not; a slashing strike key maps to `strikeHitSlashing`; a fire save spell failure plays `spellHitFire`'s resolved sound, an unmapped type plays `spellHit`; the old one-argument `playSpellSaveSound(outcome)` still works; `playHealSound` plays once; a corrupt setting value yields no override and no throw; a broadcast door sound keeps `broadcast` true by default and `{ broadcast:false }` is honored; a rejected `playSound` never throws out of a play function.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-sound-slots.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** as listed; heal call sites: after `healRoll.total` is applied (`:21620`, `:21719`), after `applyNpcSelfHeal` returns `performed && healed > 0` (inside the helper so every caller benefits, once), and once per area-heal event in the ally area apply path.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-sound-slots.test.mjs tests/dungeon-sound.test.mjs tests/module-door-sound-hook.test.mjs tests/dungeon-sound-wall-transition.test.mjs`, then the heal and spell tests found by `grep -l "playSpellSaveSound\|applyNpcSelfHeal" tests`. Expected: PASS.
- [ ] **Step 5: Commit** `#2120: play sounds from slot pools; spell damage types and heal`.

### Task 3: `recommends` and the manifest test

**Files:**
- Modify: `module.json` (`relationships.recommends`), `tests/module-manifests.test.mjs`

- [ ] **Step 1: Write failing test:** `relationships.recommends` lists modules `psfx`, `gAudioBundle-1`, `gAudioBundle-2`, `gAudioBundle-3`, `gAudioBundle-4` (all `type: "module"`), none of them appears in `requires`, and every shortlist and default path starts with a prefix whose module id is in `recommends` or is this module.
- [ ] **Step 2: Run** `npx vitest run tests/module-manifests.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Edit** `module.json` (the version bump waits for Task 5).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2120: recommend the sound packs`.

### Task 4: Preview window: candidates, pools, resets

**Files:**
- Modify: `scripts/ui/sound-preview-app.mjs`, `templates/sound-preview.hbs`, `lang/en.json`, `scripts/dungeon-sound.mjs` (`soundPreviewEntries` adds the new slots, keeping its old shape)
- Test: `tests/sound-preview-app.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 1 (`SHORTLIST`, `validateOverrides`, `isAllowedSoundPath`) and Task 2 (`getSoundOverrides`).
- Produces: actions `play` (unchanged: local only, `broadcast:false`), `useThis(slot, path)` (sets a single-file override), `addToPool(slot, path)` (appends, de-duplicated, max 40), `removeFromPool(slot, path)`, `resetSlot(slot)`, `clearAll()`. Each action validates, writes the `soundOverrides` setting (GM only; a non-GM no-ops), and re-renders.

- [ ] **Step 1: Write failing tests:** `useThis` stores `[path]`; `addToPool` builds a pool and ignores a duplicate and a disallowed path; `resetSlot` removes only that slot; `clearAll` empties the setting; a non-GM user changes nothing; `play` still never broadcasts; the context lists, per slot, its current pool, its default, and its candidate files (from an injected `browse` returning names, capped at 60 per folder; a failing `browse` yields an empty list and a "pack not installed" label, never an exception).
- [ ] **Step 2: Run** `npx vitest run tests/sound-preview-app.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the actions and context; candidates come from `browse` of each `SHORTLIST` folder, names only; add the template rows (play, use this, add to pool, reset) and `PF2EDC.SoundPreview.*` lang keys.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2120: preview window audition and pools`.

### Task 5: Architecture, full run, release

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`), `module.json` (version)

- [ ] **Step 1:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 2:** Run `update-architecture-docs` (new `sound-slots.mjs`).
- [ ] **Step 3:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#2120: combat audio from the installed packs (vX.Y.Z)`; merge with `Refs #2120`, no closing keyword; move the ticket to `verification`.

### Gate

- `npx vitest run` green; `tests/module-manifests.test.mjs` green. World reload on every client after the update; no restart.
- Verifier and owner (by ear, in the live preview window): with the packs installed, each shortlisted slot lists its candidates and plays them; choosing one and adding several builds a pool whose strikes vary between plays; resetting returns today's sound; with a pack disabled, the slot falls back to the bundled sound and logs once; casting a fire spell and a heal plays the new slots. The owner's choices are then written as defaults in a follow-up edit.
