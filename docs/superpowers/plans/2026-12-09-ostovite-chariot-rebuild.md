# Ostovite Bone Chariot Rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only "Rebuild bone chariot" Token HUD action that reverses `applyChariotDestroyed` after the GM attests a Small-or-larger skeleton is present.

**Architecture:** `rebuildChariot(args, deps)` is added to `scripts/ostovite-chariot.mjs` beside `applyChariotDestroyed`, with the same per-step try/log pattern and injected `deps`. The Foundry glue (HUD button, confirm dialog, clock advance) lives in `scripts/dungeon-combat.mjs` next to `handleOstoviteActorUpdate`, and `scripts/module.mjs` registers one `renderTokenHUD` hook, as it already does for `updateActor`. No new file and no import rewiring.

**Tech Stack:** Foundry VTT 14 (ApplicationV2, `DialogV2`), PF2e system 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-ostovite-chariot-rebuild-design.md` (#1247; builds on #1156)

## Global Constraints

- GM-only: the HUD button never renders for players.
- Offered only when `chariotState(actor, table) === "destroyed"` and the actor is not in a started combat.
- Reversal order: roll option back on; delete the `chariotEffect` item; clear `chariotOnly` on Bone Spike; restore token width, height and art from the `chariotToken` flag and clear that flag; clear `chariotDestroyed` LAST.
- A failed step is logged and reported to the GM; the destroyed marker stays so the action can be re-run.
- Clock checkbox default on; advances `game.time.advance(600)`; a failure there never blocks the rebuild.
- Public chat: "X rebuilds its bone chariot (10 minutes)"; GM whisper records the skeleton attestation.
- No Crafting check, no automatic AI rebuild, no changes to destruction triggers or Scuttle Away.
- Foundry 14 only: no v13 fallbacks.
- Deployment impact: none. Architecture impact: none (no `scripts/` file added or rewired; Task 3 runs `update-architecture-docs` only to confirm the graph is unchanged).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Review Focus

- Rebuilding an intact ostovite (or a non-ostovite): no-op, no chat, no writes.
- A destroyed actor with no saved `chariotToken` flag, or one with `linkToActorSize` true: token left alone (the actor size override ends with the effect).
- The `chariotEffect` item already gone: skipped, rebuild still completes.
- A step throws (for example the effect delete): marker stays `destroyed`, GM sees a failure notice, a second run finishes only what is left.
- A GM clicks Rebuild twice quickly: the second call is a no-op (in-flight guard like `markerInFlight`).
- The ostovite is in a started combat: no button.
- Clock advance on and off, and `game.time.advance` throwing.

---

### Task 1: `rebuildChariot` (pure-ish reversal)

**Files:**
- Modify: `scripts/ostovite-chariot.mjs` (new export after `applyChariotDestroyed`; update the file header comment to mention #1247)
- Test: `tests/ostovite-rebuild.test.mjs` (new; reuse the `makeActor`/`makeToken`/`makeItem` helpers' shape from `tests/ostovite-transition.test.mjs`, extended with `deleteEmbeddedDocuments`, `unsetFlag`, and an `Item` carrying `system.slug` of the effect)

**Interfaces:**
- Consumes: `ostoviteDefinition`, `CHARIOT_DESTROYED_FLAG`, `CHARIOT_ONLY_FLAG`, `EFFECT_SLUG`, `chariotEffectSource` (all in the same file).
- Produces: `rebuildChariot({ actor, token = null }, deps = {}): Promise<{ applied: boolean, steps: Record<string, "ok"|"skipped"|"failed"> }>`; `deps`: `table`, `postChat(html)`, `whisperGM(html)`. Steps keys: `immunities`, `effect`, `strike`, `token`, `chat`, `marker`. Also exports `CHARIOT_TOKEN_FLAG = "chariotToken"` (replace the literal in `applyChariotDestroyed`).

- [ ] **Step 1: Write the failing tests** in `tests/ostovite-rebuild.test.mjs`:
  - After `applyChariotDestroyed` on the fake actor and token, `rebuildChariot` calls `toggleRollOption("all","bone-chariot", chariotItemId, true)`, deletes the effect item, clears `chariotOnly` on Bone Spike, restores `width`, `height` and `texture.src` from the saved flag, unsets `chariotToken`, and unsets `chariotDestroyed` last (assert call order, marker is the final write). Returns `applied: true`.
  - Roll option fallback: when `toggleRollOption` returns null, the item's `RollOption` rule is written with `value: true`.
  - Token with `linkToActorSize: true` is not updated; token with no saved flag is not updated; `token = null` skips the token step.
  - Effect already missing: `steps.effect === "skipped"`, `applied: true`.
  - Intact actor and a non-ostovite actor: `{applied:false, steps:{}}`, zero writes, zero chat.
  - Partial failure: `deleteEmbeddedDocuments` throws once, so `steps.effect === "failed"`, `chariotDestroyed` flag still set and `applied: false`; a second run (deletion now succeeding) re-runs only the effect step and then clears the marker, returning `applied: true`.
  - Double call concurrently: the second resolves `{applied:false}` while the first is in flight.
  - Chat: `postChat` gets one line containing the actor name and "10 minutes"; `whisperGM` gets one line naming the skeleton attestation; neither is called when the rebuild did not complete.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/ostovite-rebuild.test.mjs`
Expected: FAIL (`rebuildChariot` is not exported).

- [ ] **Step 3: Implement `rebuildChariot`.** Guard like `applyChariotDestroyed`: `ostoviteDefinition` must match, the destroyed flag must be set, and an `actor.id` in a new `rebuildInFlight` Set must be absent. Run each step through the same local `step()` helper pattern (copy its shape; do not extract a shared helper). Per step idempotence: `immunities` toggles on (same toggle-then-direct-rule-write fallback as destruction, with `true`); `effect` deletes every item whose `system.slug === EFFECT_SLUG` via `actor.deleteEmbeddedDocuments("Item", ids)`, "skipped" when none; `strike` unsets `CHARIOT_ONLY_FLAG` on each `def.chariotOnlyStrikes` item that has it, "skipped" when none; `token` reads `actor.getFlag(MODULE_ID, CHARIOT_TOKEN_FLAG)`, skips without a token or flag, updates `width`/`height` unless `token.linkToActorSize` and `texture.src` when it differs, then `actor.unsetFlag`. If any of those four steps is "failed", return `{applied:false, steps}` before touching the marker or chat. Otherwise `actor.unsetFlag(MODULE_ID, CHARIOT_DESTROYED_FLAG)` (a failure returns `applied:false`), then `chat` posts the public line via `deps.postChat` and the whisper via `deps.whisperGM` (each failure logged, never fatal). Chat text uses `game.i18n.format` keys from Task 2 with English fallbacks like destruction does, and `esc()` on the name.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/ostovite-rebuild.test.mjs tests/ostovite-transition.test.mjs tests/ostovite-chariot.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/ostovite-chariot.mjs tests/ostovite-rebuild.test.mjs
git commit -m "feat: rebuildChariot reverses a destroyed bone chariot (Refs #1247)"
```

### Task 2: HUD entry point, confirmation and clock advance

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new exports after `handleOstoviteActorUpdate`)
- Modify: `scripts/module.mjs` (one `Hooks.on("renderTokenHUD", ...)` beside the `preUpdateActor` line, plus the import)
- Modify: `lang/en.json` (keys below, kept alphabetical among `PF2EDC.Ostovite.*`)
- Test: `tests/ostovite-rebuild-hud.test.mjs` (new)

**Interfaces:**
- Consumes: `rebuildChariot`, `chariotState`, `cachedOstoviteTables`, `loadOstoviteTables`, `postPublicChat`.
- Produces: `chariotRebuildAvailable({ actor, isGM, table }): boolean` (pure: GM, state `destroyed`, and `actor.combatant?.combat?.started` is not true); `runChariotRebuild({ actor, token, confirm, advanceClock, deps }): Promise<{ rebuilt: boolean, advanced: boolean }>` where `confirm()` resolves `{ ok: boolean, advance: boolean }`; `handleChariotRebuildHud(app, element): void` (the `renderTokenHUD` handler).
- Lang keys (all `PF2EDC.Ostovite.*`): `RebuildButton` "Rebuild bone chariot", `RebuildTitle`, `RebuildPrompt` "Rebuilding takes 10 minutes and the skeleton of a Small or larger creature. Is one present?", `RebuildAdvance` "Advance the world clock 10 minutes", `ChariotRebuilt` "{name} rebuilds its bone chariot (10 minutes).", `ChariotRebuiltGm` "GM confirmed a Small or larger skeleton was present for {name}'s rebuild.", `RebuildFailed` "Rebuilding {name}'s bone chariot did not finish; run it again."

- [ ] **Step 1: Write the failing tests:**
  - `chariotRebuildAvailable`: true for a destroyed ostovite and a GM; false for intact, for a non-ostovite, for a player, and when `actor.combatant.combat.started` is true; true when the combatant's combat has not started.
  - `runChariotRebuild`: confirm `{ok:false}` makes no writes and returns `{rebuilt:false, advanced:false}`; `{ok:true, advance:true}` calls `advanceClock(600)` exactly once after a completed rebuild; `advance:false` never calls it; `advanceClock` throwing still returns `rebuilt:true` and logs; an incomplete rebuild (a step failed) does not advance the clock and notifies via `deps.notifyWarn` with `RebuildFailed`.
  - `handleChariotRebuildHud`: with a fake HUD element, appends one `button[data-action="pf2edc-rebuild-chariot"]` for an available actor, removes a stale one on re-render, adds none for a player or an intact actor, and a click calls `runChariotRebuild`. Tables not yet cached: the handler does nothing (and warms `loadOstoviteTables()`); the next HUD render shows the button.
  - Lang check: each key above exists in `lang/en.json`.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/ostovite-rebuild-hud.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement.** `handleChariotRebuildHud` follows the `renderTokenHUD` handler shape in `scripts/ui/ai-action-detail.mjs:313` (unwrap `element` with `querySelector`/`[0]`, wrap in try/catch logging `#1247`). It resolves the actor from `app.object.document.actor`, reads tables with `cachedOstoviteTables()` only (synchronous, never blocks the HUD), and appends the button to the HUD's right column `.col.right` (fall back to the HUD root). The click handler builds `confirm` with `foundry.applications.api.DialogV2.confirm`-style content: the prompt plus a `<label><input type="checkbox" name="advance" checked> ...</label>`, returning the checkbox state from the dialog's form on "yes". `advanceClock` is `(s) => game.time.advance(s)`. Pass `postChat: postPublicChat` and a `whisperGM` that creates a `ChatMessage` with `whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id)` (same pattern as the candidate-failure whisper near `scripts/dungeon-combat.mjs:1900`). In `module.mjs` add `Hooks.on("renderTokenHUD", (app, element) => handleChariotRebuildHud(app, element));` with a `#1247` comment.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/ostovite-rebuild-hud.test.mjs tests/ostovite-rebuild.test.mjs tests/ostovite-transition.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/dungeon-combat.mjs scripts/module.mjs lang/en.json tests/ostovite-rebuild-hud.test.mjs
git commit -m "feat: GM token HUD action to rebuild the bone chariot (Refs #1247)"
```

### Task 3: Docs check, version bump, verification

**Files:**
- Modify: `module.json`

- [ ] **Step 1: Architecture check.** Run the `update-architecture-docs` skill; expect no edit (no `scripts/` file added or rewired). If `module.mjs` now shows a new edge, update `docs/architecture.md` in the same PR.

- [ ] **Step 2: Full suite**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 3: Bump `module.json`.** `git fetch origin`, read `origin/main`'s version, add one patch, never reuse.

- [ ] **Step 4: PR.** Body says "Refs #1247" (no closing keyword). This needs a live playtest (HUD placement, dialog checkbox, token resize in an unlinked token), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open. Live check: destroy an ostovite's chariot, right-click the token, Rebuild, confirm; the immunities, Small size, Bone Spike and art return and the world clock moves 10 minutes.

```bash
git add module.json
git commit -m "chore: bump module version for #1247"
```
