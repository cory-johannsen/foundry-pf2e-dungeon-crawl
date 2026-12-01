# Per-Force Token Ring Instead of Token Tint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Encounter force tokens keep their art colors; each force's color instead drives a Dynamic Token Ring on its tokens, restored when the combat ends.

**Architecture:** The palette and spawn option are renamed `tint` -> `ringColor`. A pure helper `applyForceRing(tokenData, ringColor)` writes `ring.enabled` / `ring.colors.ring` and records the prototype's prior ring state in `flags[MODULE_ID].ringBefore`; `spawnCreatures` calls it instead of writing `texture.tint`. `clearForceDecorations` restores the ring from `ringBefore` (disabling when absent) and also clears any legacy `texture.tint`.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest (node environment, stubs).

**Spec:** `docs/superpowers/specs/2026-12-01-force-token-ring-design.md` (issue #1328).

## Global Constraints

- The spawn path never writes `texture.tint`. (spec Anti-goals)
- The palette values and order are unchanged; `FORCE_TINTS` -> `FORCE_RING_COLORS`, `forceTint` -> `forceRingColor`, same wrap. (spec Palette)
- Ring applies only to encounter force tokens (those spawned with `ringColor`, which carry `forceId`). The Friend placement deletes `ringColor` as it deletes `tint` today; party, legacy non-force and dungeon-room tokens are untouched. (spec What gets a ring)
- `applyForceRing` merges into the prototype's `ring` (keep subject/effects/other colors); it never turns a ring off. (spec Spawn)
- `ringBefore` = `{ enabled: obj.ring?.enabled, ring: obj.ring?.colors?.ring }` taken before overwriting, stored under `flags[MODULE_ID]`. (spec Spawn)
- `clearForceDecorations` keeps its scope: GM-only, `forceId` tokens only, skip tokens missing from the scene, log-and-continue. It restores `name`, restores the ring (`ring.enabled = ringBefore.enabled ?? false`, `ring.colors.ring = ringBefore.ring ?? null`; flag absent -> `ring.enabled = false` only), and sets `texture.tint: null` ONLY when the token still carries a tint. (spec Cleanup)
- No `scripts/` imports change; `module.mjs` only gets a comment edit. (spec Architecture impact)
- Bump `module.json` `version` (patch) from the current `origin/main` value at merge time, never reuse a number. (CLAUDE.md)
- Work in a git worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- A single-force encounter (the default) no longer tints tokens red: no `texture.tint` anywhere on the spawn path. (Tasks 1, 2)
- The Friend gets no `ringColor` and no ring. (Task 1)
- A prototype that already has a ring enabled keeps it after the combat ends. (Tasks 2, 3)
- A token spawned before this change (carrying `texture.tint`) is cleaned when its combat ends; a tint-free token gets no tint write. (Task 3)

---

### Task 1: Rename palette and spawn option

**Files:**
- Modify: `scripts/encounter-generator.mjs` (L49-58, L127-157, L408)
- Test: `tests/encounter-generator-forces.test.mjs`

**Interfaces:**
- Produces: exports `FORCE_RING_COLORS` and `forceRingColor(index)` (replacing `FORCE_TINTS`/`forceTint`); `spawnEncounterTokens` option `ringColor` (replacing `tint`) forwarded to `api.spawnCreatures` for foes only.

- [x] **Step 1: Update/write failing tests** in `tests/encounter-generator-forces.test.mjs`: import `FORCE_RING_COLORS`, `forceRingColor`; the "tints" describe becomes "ring colors" (six colors, `forceRingColor(0)` is `FORCE_RING_COLORS[0]`, wraps at `length`); the Friend test asserts `friendCall` has no `ringColor` and no `tint` while `foeCalls[0].ringColor` is truthy; the two-force test asserts `calls[0].ringColor` differs from `calls[1].ringColor` and no call has a `tint` property; the legacy test (L326) asserts `o` has neither `tint` nor `ringColor`; a single-force encounter passes `FORCE_RING_COLORS[0]` as `ringColor`.
- [x] **Step 2: Run** `npx vitest run tests/encounter-generator-forces.test.mjs` — expect FAIL.
- [x] **Step 3: Implement** the renames (update the docstring to say ring colors), `ringColor = null` option, `...(ringColor ? { ringColor } : {})` in `place`, `delete placement.ringColor` for the Friend, and `ringColor: forceRingColor(index)` at the call site. Grep `scripts/` and `tests/` for any other `FORCE_TINTS`/`forceTint` use and rename.
- [x] **Step 4: Run** the file and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1328: force palette becomes ring colors`.

### Task 2: `applyForceRing` and spawn write

**Files:**
- Modify: `scripts/foundry-api.mjs` (option at ~L843, write at ~L986; add the exported pure helper next to the other pure exports at the top of the file)
- Test: `tests/foundry-api-force-ring.test.mjs` (new)

**Interfaces:**
- Produces: `applyForceRing(tokenData, ringColor, moduleId = MODULE_ID): object` — returns a new token-data object (does not mutate the input) with `ring: { ...existing, enabled: true, colors: { ...existing.colors, ring: ringColor } }` and `flags[moduleId].ringBefore = { enabled: existing.enabled, ring: existing.colors?.ring }`, merged into any existing flags; never touches `texture`.
- `spawnCreatures` option `tint` -> `ringColor`; the write becomes `Object.assign(obj, applyForceRing(obj, ringColor))` when `ringColor` is set.

- [x] **Step 1: Write failing tests** (new file): sets `ring.enabled === true` and `ring.colors.ring === color`; keeps other ring fields (`subject`, `effects`, `colors.background`) intact; `texture.tint` stays unset/unchanged (input `texture: { src }` has no `tint` key afterward); records `ringBefore` from a prototype with no ring (`{enabled: undefined, ring: undefined}`) and from a prototype with `ring: { enabled: true, colors: { ring: "#123456" } }` (`ringBefore` = `{ enabled: true, ring: "#123456" }`); preserves existing flags (`originalName`, other namespaces); does not mutate its input.
- [x] **Step 2: Run** `npx vitest run tests/foundry-api-force-ring.test.mjs` — expect FAIL.
- [x] **Step 3: Implement** the helper and replace the `tint` option and `obj.texture` write in `spawnCreatures`; update the comment at ~L841 ("tint its tokens" -> "ring its tokens"). Keep the `nameSuffix`/`originalName` block after it unchanged (it merges `flags` too; order must not drop `ringBefore` — merge with `foundry.utils.mergeObject` as today).
- [x] **Step 4: Run** the file and the full suite — expect PASS (also covers `tests/foundry-api-spawn-choice-set.test.mjs`).
- [x] **Step 5: Commit** `#1328: spawn force tokens with a Dynamic Token Ring`.

### Task 3: Cleanup restores the ring

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`clearForceDecorations`, ~L484-505)
- Modify: `scripts/module.mjs` (comment at ~L938: "names/tints" -> "names/rings")
- Test: `tests/dungeon-combat-force-cleanup.test.mjs`

**Interfaces:**
- Produces: `clearForceDecorations` builds one `token.update` payload per force token: `{ name }` plus ring fields plus `"texture.tint": null` only if `token.texture?.tint` is truthy. Ring fields: with `flags.ringBefore` -> `{ "ring.enabled": ringBefore.enabled ?? false, "ring.colors.ring": ringBefore.ring ?? null }`; without it -> `{ "ring.enabled": false }`.

- [x] **Step 1: Update/write failing tests:** extend the `tok` helper to accept a `texture` field. Cases: `ringBefore: { enabled: true, ring: "#123456" }` restores `ring.enabled: true` and `ring.colors.ring: "#123456"`; `ringBefore: { enabled: undefined, ring: undefined }` disables with `ring.colors.ring: null`; flag absent -> `{ name, "ring.enabled": false }` with no ring-colour key; a token with `texture: { tint: "#ff6b6b" }` also gets `"texture.tint": null`; a token with no tint gets no `texture.tint` key (assert with `not.toHaveProperty`); the existing "falls back to the current name", "no-op for legacy tokens", missing-scene-token and error-continues cases keep passing (update their expected payloads).
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-force-cleanup.test.mjs` — expect FAIL.
- [x] **Step 3: Implement**, update the docstring ("tint" -> "ring and any legacy tint") and the module.mjs comment.
- [x] **Step 4: Run** the file and the full suite — expect PASS.
- [x] **Step 5: Commit** `#1328: restore token ring when a combat ends`.

### Task 4: Version bump, ship and verification

**Files:**
- Modify: `module.json`

- [x] **Step 1: Bump** `module.json` `version` by one patch from the value on current `origin/main`. Run `update-architecture-docs`; expected: no change (if `applyForceRing` was moved to a new module with new imports, refresh `docs/architecture.md` in the same PR).
- [x] **Step 2: Run** `npx vitest run` — expect PASS.
- [x] **Step 3: PR** with an explicit `gh pr merge --squash --subject/--body` and no closing keyword. After merge: apply `verification`, remove `in progress` and `claimed`, keep #1328 open.
- [ ] **Step 4: Live check:** spawn a single-force and a three-force encounter; art colors unchanged, each force has its own ring color, the Friend has no ring; end the combat and confirm the rings are removed and a prototype that had its own ring keeps it. Close #1328 only after this passes.
