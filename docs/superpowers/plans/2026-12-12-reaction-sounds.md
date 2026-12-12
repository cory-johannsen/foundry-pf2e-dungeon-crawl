# Reaction Sounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every reaction the module records plays a sound: a generic `reactionUsed` slot (bundled fallback) from `markReactionUsed`, with named slots `reactionShieldBlock` and `reactionReactiveStrike` (no bundled file; unassigned falls back to the generic one, never silence) replacing the generic sound for those two reactions.

**Architecture:** Three slots in `scripts/sound-slots.mjs` plus a named-slot fallback rule; `playReactionSound(slotKey)` and a pure `reactionSoundSlot(def)` in `scripts/dungeon-sound.mjs`; `markReactionUsed(combat, combatantId, round, sound)` in `scripts/dungeon-combat.mjs` plays after the flag is written; `executeShieldBlock` and `executeStrikeReaction` pass the slot, every other caller passes nothing; an audit test lists every caller.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-reaction-sounds-design.md`; builds on #2120 (slots, shortlist, preview), #2200 (shortlist layout).

## Global Constraints

- Slots: `reactionUsed` (default pool = a bundled file, fallback the same), `reactionShieldBlock` and `reactionReactiveStrike` (empty default pool, **no** bundled fallback). A named slot with no override pool, or whose pool has no existing member, plays `reactionUsed`; a named slot never plays together with the generic one.
- Shortlists (folder names only; nothing copied; PSFX licence: no redistribution, no AI/ML use): `reactionUsed`: `modules/psfx/library/weapon-swooshes/light`, `modules/gAudioBundle-1/src/Airy Whooshes`; `reactionShieldBlock`: `modules/psfx/library/impacts/bludgeoning`; `reactionReactiveStrike`: `modules/psfx/library/weapon-attacks/sword`.
- The sound plays from `markReactionUsed` after the combat flag is written, on the GM client (it writes a combat flag); `playSound` broadcasts, so everyone hears it once. A failing sound is logged and never blocks the reaction.
- Not covered: ambush reactions (`npc-ambush.mjs` bypasses `markReactionUsed`; stays silent), a player's own system reaction outside the module's paths, per-NPC-reaction slots, a declined reaction.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only. "Refs #2236, stays open".

## Live shape of the fields read

No actor, item or spell fields are read. The reaction registry entry `chosen.def` is a module constant (`REACTION_DEFS`, frozen objects `{ id, label, kind, ... }`), the same in tests and live; `combat.round` is a number; the `reactionUsed` combat flag is an object `{ [combatantId]: round }`. Checked in the source.

| Item | Shape |
|---|---|
| Shield Block def | `id: "shield-block"`, `kind: "damageReduction"` (`npc-reactions.mjs` ~195) |
| Reactive Strike def | `id: "reactive-strike"`, `kind: "strike"`, matches `Reactive Strike` and `Attack of Opportunity` items (~159); shares `executeStrikeReaction` with `twisting-tail` and `wing-rebuff` |
| slot tables | `SLOT_DEFAULTS` and `BUNDLED_FALLBACK` plain objects; today `tests/sound-slots.test.mjs` pins their keys equal and the count `14 + 2 + 20 + 1` |

## Review Focus

- A Twisting Tail or Wing Rebuff reaction (same executor as Reactive Strike) plays the generic sound, not the Reactive Strike one (Task 2).
- A named slot overridden by the GM plays the override and not the generic sound (Task 1, Task 2).
- A named slot whose pack folders are absent plays the generic sound, not silence (Task 1).
- A conditional caller (`result === null || result?.performed`) plays only when it marks (Task 3).
- A new `markReactionUsed` caller anywhere in `scripts/` fails the audit until it is listed (Task 3).
- A sound that throws does not stop the flag write or the reaction (Task 2).

## Planner findings

- **Reactive Strike's call site is `executeStrikeReaction`**, which also serves Twisting Tail and Wing Rebuff, so the key is chosen from `def.id` by a pure `reactionSoundSlot(def)`, not hard-coded at the call site.
- **Named slots need a fallback rule that does not exist**: `resolveSlot` returns the bundled path (or undefined) and `playSlot` plays nothing for an unknown pool. The plan adds `SLOT_FALLBACK = { reactionShieldBlock: "reactionUsed", reactionReactiveStrike: "reactionUsed" }` and makes `playReactionSound` try the named slot, then the fallback slot.
- **`BUNDLED_FALLBACK` equals `SLOT_DEFAULTS` keys today** (`tests/sound-slots.test.mjs`); the two named slots break that on purpose (spec: no bundled fallback), so that assertion becomes "every slot except the named reaction slots". The slot count moves by three; #2233 and #2234 add slots to the same table and test, so compute the expected count from the table and serialize the three tickets.
- **Caller list.** 22 direct calls in `dungeon-combat.mjs` (listed in Task 3) plus `check-roll-install.mjs` (direct) and `spell-intercept.mjs` (two, through `deps.markReactionUsed`, wired at `spellInterceptDeps` in `dungeon-combat.mjs`). The deps pass-through keeps the optional fourth argument.
- **The sound preview** lists slots from the tables; the two named slots have empty default pools, so Task 1 checks the preview renders an empty pool.

---

### Task 1: The slots, the named-slot fallback and the shortlist

**Files:**
- Modify: `scripts/sound-slots.mjs` (`BUNDLED_FILES`, `SLOT_DEFAULTS`, `SHORTLIST`, new `SLOT_FALLBACK`, `fallbackSlotFor`)
- Test: `tests/sound-slots.test.mjs`, `tests/sound-shortlist-layout.test.mjs`, `tests/sound-preview-app.test.mjs`

**Interfaces:**
- Produces: slot `reactionUsed` (default `[<bundled path>]`; bundled fallback: the existing `strike-miss.ogg`, a light whoosh; no new binary asset); slots `reactionShieldBlock` and `reactionReactiveStrike` in `SLOT_DEFAULTS` with `[]` and absent from `BUNDLED_FALLBACK`; `SLOT_FALLBACK` (frozen map as above); `fallbackSlotFor(slotKey) => string | null`; `SHORTLIST` entries as in Global Constraints; `validateOverrides` accepts overrides for the new slot keys (they are in `SLOT_DEFAULTS`).

- [x] **Step 1: Write the failing tests:** the three slots exist; `reactionUsed` has a bundled fallback and the two named ones have none and an empty default pool; `BUNDLED_FALLBACK` keys are `SLOT_DEFAULTS` keys minus exactly the two named slots; the count assertion matches the table size (computed, not a hard-coded number); `fallbackSlotFor` returns `reactionUsed` for both named slots and null for others; each shortlist is exactly the folders above, every folder passes `isAllowedSoundFolder`, none under PSFX `creature/`; `validateOverrides` accepts a path for `reactionShieldBlock`; `resolveSlot("reactionShieldBlock", { overrides: {}, exists })` returns undefined/null (no pool, no bundled), `resolveSlot("reactionUsed")` returns the bundled path; the preview lists the three slots and renders an empty pool without throwing.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/sound-preview-app.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2236): reaction sound slots`.

---

### Task 2: Playing it from markReactionUsed, and the two named reactions

**Files:**
- Modify: `scripts/dungeon-sound.mjs` (`playReactionSound`, `reactionSoundSlot`), `scripts/dungeon-combat.mjs` (`markReactionUsed` ~3672, `executeShieldBlock` ~5846, `executeStrikeReaction` ~5061, `spellInterceptDeps` ~13781)
- Test: `tests/dungeon-sound-slots.test.mjs`, `tests/dungeon-combat-reaction-sound.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `reactionSoundSlot(def) => "reactionShieldBlock" | "reactionReactiveStrike" | undefined` (by `def.id`: `shield-block`, `reactive-strike`; anything else, including `twisting-tail` and `wing-rebuff`, undefined); `playReactionSound(slotKey = "reactionUsed")` plays the named slot and, when it resolves to nothing, `fallbackSlotFor(slotKey)`; never throws; `markReactionUsed(combat, combatantId, round, sound)` writes the flag exactly as today, then calls `playReactionSound(sound)` inside a try so a failure is logged and ignored. `executeShieldBlock` passes `"reactionShieldBlock"`; `executeStrikeReaction` passes `reactionSoundSlot(def)`; every other caller is unchanged (and gets the generic slot); the deps object in `spellInterceptDeps` keeps passing `markReactionUsed` itself.

- [x] **Step 1: Write the failing tests:** `markReactionUsed(combat, id, 2)` writes the flag and plays `reactionUsed` once; with `"reactionShieldBlock"` it plays that slot and not `reactionUsed` (spy on the sound hook); a named slot with no pool plays `reactionUsed` instead (never silence); a GM override for the named slot plays the override only; `reactionSoundSlot` for each def id (`reactive-strike`, `shield-block`, `twisting-tail`, `wing-rebuff`, `nimble-dodge`); `executeStrikeReaction` for a Reactive Strike def plays the Reactive Strike slot and for Twisting Tail plays the generic one; `executeShieldBlock` plays the Shield Block slot; a throwing sound hook does not stop the flag write or the reaction result; `setFlag` rejecting plays nothing (the sound follows the write).
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-sound-slots.test.mjs tests/dungeon-combat-reaction-sound.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus the existing reaction tests (`ls tests | grep -i "reaction"`, name them: `tests/dungeon-combat-npc-reactions.test.mjs`, `tests/dungeon-combat-character-reactions.test.mjs`, `tests/dungeon-combat-choose-one-reactions.test.mjs`, `tests/dungeon-combat-npc-other-reactions.test.mjs`). PASS.
- [x] **Step 5: Commit** `feat(#2236): reaction sounds from markReactionUsed`.

---

### Task 3: The caller audit and the version bump

**Files:**
- Create: `tests/mark-reaction-used-callers.test.mjs`
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: an audit test that scans `scripts/**/*.mjs` source for `markReactionUsed(` and `markReactionUsed,` and compares against a table `{ file, enclosingFunction, sound }`; a caller missing from the table, or a table row with no caller, fails with the file and function name. The table (key passed, `none` = generic):
  - `dungeon-combat.mjs`: `executeStrikeReaction` (`reactionSoundSlot(def)`), `executeAcBonusReaction`, `executeCounterStrikeReaction`, `executeSaveConditionReaction`, `executeSaveDamageReaction`, `executeEscapeMove`, `executeCrumble`, `executeOverwhelmingLight`, `executeShieldBlock` (`reactionShieldBlock`), `executeIronCommand`, `executeLiberatingStep`, `executeFastSwallowReaction`, `executeAllyProtectionBody`, `executeElectricReflexesReaction`, `executeDeathReaction`, `executeOtherDeathReaction`, `commitSaveRerollReaction`, `commitUnveilSecretReveal`, `executeSaveReaction`, `executeConditionReaction`, `executeCoordinatedChargeReaction` (all `none`), and `spellInterceptDeps` (the function passed through `deps`, `none`);
  - `check-roll-install.mjs`: `commitAcBonusReaction` (`none`);
  - `spell-intercept.mjs`: `executeSpellCastReaction` twice via `deps.markReactionUsed` (`none`);
  - `npc-ambush.mjs` is listed as a deliberate non-caller (its header says it bypasses it) and must stay one.

- [x] **Step 1: Write the failing audit test** (it fails first because the table is empty or the sound argument of the two named call sites is missing). **Step 2: Run to verify it fails.** `npx vitest run tests/mark-reaction-used-callers.test.mjs` FAIL.
- [x] **Step 3: Fill the table and make the two named call sites pass their keys (Task 2 already did).** **Step 4: Run to verify it passes.** PASS.
- [x] **Step 5: Bump the version (NOT done in this pass: dispatcher instruction; the targeted run below passed)** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/mark-reaction-used-callers.test.mjs tests/dungeon-combat-reaction-sound.test.mjs tests/sound-slots.test.mjs tests/dungeon-sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/sound-preview-app.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit (local commit only; no push or PR in this pass)** `feat(#2236): reaction sound caller audit (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2236, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files; `dungeon-combat.mjs` already imports `dungeon-sound.mjs`); no `docs/architecture.md` refresh.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket. The packs must be present on the live Foundry for the pack sounds to play.
- **Verification (live, ticket to `verification`):** the owner picks the sounds by ear in the sound preview first; a live NPC reaction plays the generic sound, a Shield Block and a Reactive Strike each play their own (or the generic one while unassigned).
- **Owner-review points:** (1) the generic bundled fallback reuses `strike-miss.ogg` (a light whoosh) rather than a new asset; (2) Twisting Tail and Wing Rebuff stay on the generic sound; (3) the slot count and the "BUNDLED_FALLBACK equals SLOT_DEFAULTS" assertions change on purpose.
