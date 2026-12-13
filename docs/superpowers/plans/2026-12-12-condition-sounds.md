# Condition Sounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One sound slot per pf2e condition (`condition.<slug>`, unassigned and silent by default) that plays when a condition is first applied to an actor with a token on the viewed scene, on the active GM client only, assignable in the sound preview's own "Conditions" group.

**Architecture:** A static `CONDITION_SLUGS` list and slot keys in `scripts/sound-slots.mjs` (empty default pool, no bundled fallback); a new leaf `scripts/condition-sounds.mjs` (slot lookup, guards, half-second dedupe, the `createItem` handler); one `Hooks.on("createItem", ...)` line in `scripts/module.mjs`; a Conditions group in `scripts/ui/sound-preview-app.mjs` and `templates/sound-preview.hbs`; an audit test against the pf2e conditions pack.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-condition-sounds-design.md`; builds on #2120 (slots, preview), #2200/#2326 (shortlist layout), and #2236's no-bundled-fallback slots.

## Global Constraints

- Slot keys `condition.<slug>` for every condition in the pf2e 8.7.2 `conditions` pack; `SLOT_DEFAULTS[key] = []`; absent from `BUNDLED_FALLBACK`; no fallback slot. Resolution returns nothing and logs nothing for an unassigned one; the GM override and the preview's use-this and add-to-pool work as for any slot.
- Shortlist folders only (PSFX licence: no redistribution, no AI/ML use): `modules/psfx/library/conditions/boon` and `modules/psfx/library/conditions/generic-layers`, offered only on the conditions listed in Task 1; every other condition slot has an empty shortlist.
- The hook: `createItem` for items of type `condition`, active GM client only (`game.users.activeGM?.isSelf`), first creation only (a value change is an update, removal is silent), only for an actor with a token on the viewed scene, never before `game.ready`, at most one sound per condition per 500 ms; a failing sound is logged and never blocks the condition. `playSound` broadcasts, so everyone hears it once.
- Runtime change (`scripts/`, `templates/`, `lang/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only. "Refs #2235, stays open".

## Live shape of the fields read

Checked against the pf2e 8.7.2 pack data on this host (2026-12-12).

| Field | Compendium shape | Live shape |
|---|---|---|
| condition slug | **every** pack condition has `system.slug` null/absent (checked: 43 of 43); the slug is the file name and `sluggify(name)` (`off-guard`, `persistent-damage`) | the prepared item's `item.slug` (and `item.system.slug`) is set; the plan reads `item.slug ?? item.system?.slug ?? sluggify(item.name)` and tests with a null `system.slug` fixture as well as a set one |
| item type | `type: "condition"` | the same, `item.type === "condition"`; `item.parent` is the Actor (or null for a world item) |
| tokens | n/a | `actor.getActiveTokens()` an **Array** of Token objects (each with `scene.id`); an unlinked token's synthetic actor has `actor.token` (a TokenDocument whose `parent.id` is the scene); viewed scene `game.scenes.viewed?.id` |
| conditions pack size | the spec says 44 | **43** conditions in `packs/pf2e/conditions` (checked by file and `type`); the plan derives the list from the pack and does not hard-code a count in tests |

Type branches: system-applied versus module-applied condition (same `createItem`); linked versus unlinked token actor; GM versus player client; slug null versus set. Each is in the tests.

## Review Focus

- A value change (frightened 1 to 2) and a removal play nothing (Task 2).
- An area spell applying one condition to six tokens plays one sound, not six (Task 2).
- A condition on an actor with no token on the viewed scene (sidebar import or duplicate) is silent (Task 2).
- An unassigned condition is silent and logs nothing, including when a pack folder is missing (Task 1).
- The preview renders 43 rows with no Play button for an empty default and does not break the other rows (Task 3).
- A new pack condition without a slot fails the audit (Task 1).

## Planner findings

- **43, not 44.** The pack has 43 conditions; the audit compares the slot list with the pack so the count follows the pack.
- **Pack `system.slug` is empty**, so the audit derives each slug from the item name (`sluggify`) and the hook must read `item.slug` live with a name fallback: a live-versus-compendium difference the fixtures cover.
- **Slots with no bundled file are shared with #2236.** Whichever of the two merges first creates an exported `SLOTS_WITHOUT_BUNDLED` (a Set of slot keys) in `sound-slots.mjs` and the "BUNDLED_FALLBACK keys equal SLOT_DEFAULTS keys minus `SLOTS_WITHOUT_BUNDLED`" assertion; the other extends it (condition keys here, `reactionShieldBlock` and `reactionReactiveStrike` there). The slot-count test is shared with #2233, #2234, #2236: compute the count from the table and serialize all four.
- **`resolveSlot`'s log text** ("playing the bundled fallback") is wrong for a slot with no bundled file; for those it logs nothing when the pool is empty and says "nothing plays" otherwise.
- **Dotted slot keys** (`condition.persistent-damage`) are stored as keys of the world setting object `soundOverrides` (a whole-value JSON write, not a document path update), so no path expansion occurs; Task 3 adds a round-trip test through `validateOverrides` and notes the live check.
- **The preview template** renders `sounds` with `data-sound-path="{{this.path}}"`; an empty default pool has no path, so Task 3 hides Play for such rows. `humanizeSoundKey` splits capitals, which would mangle `condition.off-guard`, so condition rows take their label from the system's condition name (`CONFIG.PF2E.conditionTypes[slug]` localized) with the humanized slug as fallback.
- **Import and duplicate guards:** the sidebar actor (no token) is excluded by the token-on-viewed-scene rule and the world load by `game.ready`; Task 2 Step 1 is a read-only live check of what a duplicated or imported actor with conditions fires.

---

### Task 1: The slots, the list, the shortlist and the audit

**Files:**
- Modify: `scripts/sound-slots.mjs` (`CONDITION_SLUGS`, `conditionSlotKey`, `SLOT_DEFAULTS`, `SLOTS_WITHOUT_BUNDLED`, `SHORTLIST`, the `resolveSlot` log text)
- Test: `tests/sound-slots.test.mjs`, `tests/sound-shortlist-layout.test.mjs`, `tests/condition-slot-audit.test.mjs` (new)

**Interfaces:**
- Produces: `CONDITION_SLUGS` (frozen sorted array of the pack's slugs); `conditionSlotKey(slug) => "condition.<slug>"`; every key in `SLOT_DEFAULTS` with `[]`; `SLOTS_WITHOUT_BUNDLED` (extends or creates, see findings). `SHORTLIST`: `boon` on `quickened`, `invisible`, `helpful`, `friendly`, `concealed`; `generic-layers` on `blinded`, `deafened`, `dazzled`, `confused`, `slowed`, `stunned`, `stupefied`, `sickened`, `fatigued`, `enfeebled`, `clumsy`, `drained`, `frightened` (planner's guess at "plausibly fits", owner-review point 1).

- [x] **Step 1: Write the failing tests:** the audit (skipped without `~/pf2e-data`, via `resolvePf2eDataDir`) reads every `conditions` pack JSON of `type: "condition"`, slugs it with `sluggify(name)` and expects exactly those slugs in `CONDITION_SLUGS` and a slot for each (a pack condition without a slot fails, a slot with no pack condition fails); each condition slot has an empty default pool, no bundled fallback, no fallback slot; `resolveSlot("condition.prone", { overrides: {}, exists, log })` returns null/undefined and never calls `log`, even with `exists` false; an override path plays; an override of missing pack paths logs nothing about a bundled fallback; the shortlist lists exactly the two folders above for the named conditions and is empty (absent or `[]`) for the rest; every shortlist folder passes `isAllowedSoundFolder`; the layout audit's distinct-PSFX-folder count is computed, not a literal; the `BUNDLED_FALLBACK`-versus-`SLOT_DEFAULTS` assertion subtracts `SLOTS_WITHOUT_BUNDLED`; the total slot count is computed from the table.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/condition-slot-audit.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2235): condition sound slots`.

---

### Task 2: The createItem hook

**Files:**
- Create: `scripts/condition-sounds.mjs`
- Modify: `scripts/module.mjs` (one `Hooks.on("createItem", ...)` next to the existing condition `createItem` hooks, ~1238), `scripts/dungeon-sound.mjs` (`playConditionSound(slotKey)`)
- Test: `tests/condition-sounds.test.mjs` (new)

**Interfaces:**
- Produces: `conditionSlotFor(item) => string | null` (type `condition`, slug read as in the live table, null when the slot does not exist); `shouldPlayConditionSound({ item, isActiveGM, ready, viewedSceneId, now, last }) => boolean` (pure: active GM, ready, an actor parent with a token on `viewedSceneId` through `getActiveTokens()` or `actor.token`, and the 500 ms per-slot dedupe against `last`); `handleConditionCreatedSound(item, deps = {}) => void` (reads `game.users.activeGM?.isSelf`, `game.ready`, `game.scenes.viewed?.id`, `performance.now()`; never throws; a throwing sound is logged once); `playConditionSound(slotKey)` in `dungeon-sound.mjs` plays the slot (`playSlot`).

- [x] (skipped: live write, left to the ops-verifier) **Step 1 (live gate, worker):** read-only on a live world: duplicate or import an actor that has conditions and record whether `createItem` fires for its conditions and with what `options`. The plan relies on the token-on-viewed-scene and `game.ready` guards, so a firing there is harmless; record it on the ticket. This is a Foundry write (it creates an actor): do it only with the owner's explicit confirmation.
- [x] **Step 2: Write the failing tests:** a first application plays the slot once; a second `createItem` of the same slug within 500 ms plays nothing, after 500 ms plays again; six tokens' conditions in one tick play once; different slugs in the same tick each play; a non-condition item is ignored; a condition with `system.slug` null and the name `Off-Guard` resolves `condition.off-guard`; an item with no parent or no token on the viewed scene is silent; an unlinked token's synthetic actor (`actor.token`) counts; a non-GM client and a non-active GM client are silent; `ready` false is silent; a throwing sound is logged and the handler returns; the module registers exactly one new `createItem` listener in `module.mjs` (source-shape test like `tests/module-door-sound-hook.test.mjs`).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/condition-sounds.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus the condition hooks' neighbours (`ls tests | grep -i "condition-created\|fold-form\|combat-auto-resolve"`, name them). PASS.
- [x] **Step 6: Commit** `feat(#2235): play a sound when a condition is applied`.

---

### Task 3: The preview's Conditions group, audit and version bump

**Files:**
- Modify: `scripts/dungeon-sound.mjs` (`soundPreviewEntries`: a `group` field and condition labels), `scripts/ui/sound-preview-app.mjs` (`_prepareContext`), `templates/sound-preview.hbs`, `lang/en.json` (`PF2EDC.SoundPreview.ConditionsGroup`), `module.json` (`version`, `download`)
- Test: `tests/sound-preview-app.test.mjs`, `tests/dungeon-sound.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `soundPreviewEntries()` entries carry `group` (`"conditions"` for the condition slots, absent otherwise) and, for conditions, `label` from the localized system condition name with the humanized slug as fallback and `path: undefined`; `_prepareContext` returns `groups: [{ label: "", rows }, { label: <ConditionsGroup>, rows }]`; the template renders each group (the row `../isGM` depth moves one level), shows Play only when a row has a path, and keeps every existing control (use this, add to pool, remove, reset, candidates) working for condition rows.

- [x] **Step 1: Write the failing tests:** the preview context has two groups, the second holding one row per condition slot (count computed from `CONDITION_SLUGS`); a condition row has no Play button for its empty default and has candidates only for the shortlisted ones; `useThis` and `addToPool` on `condition.prone` store the override and a validated round trip through `validateOverrides` keeps the dotted key; labels come from the localized name and fall back to the humanized slug; the non-condition rows are unchanged.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-preview-app.test.mjs tests/dungeon-sound.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] (not done here: owner instruction, no version bump or full suite on this branch; the targeted files were run instead) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/sound-slots.test.mjs tests/condition-slot-audit.test.mjs tests/condition-sounds.test.mjs tests/sound-preview-app.test.mjs tests/sound-shortlist-layout.test.mjs tests/dungeon-sound.test.mjs`; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2235): condition sounds and the preview group (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2235, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file (`condition-sounds.mjs`) imported by `module.mjs`, so Task 3's PR also runs `update-architecture-docs` and commits `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/`, `templates/`, `lang/`: world reload after the update, no restart, no `ops` ticket. The packs must be present on the live Foundry for the pack sounds.
- **Verification (live, ticket to `verification`):** assign a sound to a few conditions in the preview, apply them to a party member and a monster, confirm a value change is silent and an area spell plays once.
- **Owner-review points:** (1) which conditions get the `boon` and `generic-layers` shortlist folders (the planner's guess above); (2) the pack has 43 conditions, not the spec's 44; (3) condition rows have no Play button until a sound is assigned or auditioned from a candidate.
