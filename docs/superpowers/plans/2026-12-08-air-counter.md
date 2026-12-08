# Remaining-Air Counter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Show the rounds of air a breath-holding creature has left as a small number beside its token (per client), and post a short chat line when the count drops, both controlled by one world setting.

**Architecture:** One new file `scripts/air-counter.mjs`: pure functions (`airLabel`, `shouldAnnounceDrop`, the chat coalescer), an injectable overlay owner shaped like `createAuraOverlay` in `scripts/aura-overlay.mjs`, a PIXI text drawer, and `registerAirCounter()` (setting, lang strings, hooks). It reads the effect by its module flag (`flags.pf2e-dungeon-crawl.saveOutcome.kind` of `remainingAir` / `suffocating`) and its `system.badge`; it writes nothing except the chat line. `module.mjs` registers it with `safeRegister`.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), PIXI, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-air-counter-design.md` (#1202)

## Global Constraints

- Label: `"<value>"` (the badge value; the max is not shown beside the token but is used for the chat decision) in normal text; amber at value <= 2; a red `"0"` while the actor has a `suffocating` effect and no air effect (running out deletes the air effect, #1095).
- Visible to the token's owner and the GM always; to others only while the token placeable is visible to them. A token with no air or suffocating effect draws nothing; a missing, non-numeric or negative badge draws nothing and posts nothing.
- Chat line, public, from the active GM client only: `"<name> has N rounds of air left"` (singular `"1 round"`), posted on any drop to N >= 1; never on creation, a reset to full, an increase, or a drop to 0 (#1095's suffocation messages cover that). Drops for one actor within 400 ms are coalesced into a single line with the last value.
- World setting `showAirCounters` (Boolean, default true, `config: true`) turns off both the overlay and the chat line; turning it off clears existing overlays.
- No change to #1095's air rules; no polling; the overlay redraws on effect create/update/delete.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code only; no `tools/agent-service/` change, no `ops` ticket. Needs a live playtest, so the worker moves #1202 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1202".

## Architecture impact

New file `scripts/air-counter.mjs` (imports `placement.mjs` for `isPositionChange`; imported by `module.mjs`). Task 4 refreshes `docs/architecture.md` via the `update-architecture-docs` skill.

## Planner decisions

- **File and names:** `scripts/air-counter.mjs`, setting key `showAirCounters`, lang keys `PF2EDC.AirCounter.SettingName` / `SettingHint` next to the existing `PF2EDC.Auras.*` keys in `lang/en.json`.
- **Placement:** the number sits at the token's lower-right corner inside the token bounds (`x = w - 4`, `y = h - 4`, anchor `(1, 1)`), bold 14 px, white fill with a dark stroke for normal, `0xffb000` amber, `0xff3030` red; a named PIXI.Text child (`pf2edc-air`) of the placeable, zIndex 5, destroyed with it.
- **Previous value for the drop test:** `updateItem` supplies only the new value, so the module keeps a `Map<itemId, lastValue>` seeded from `createItem` and from a scan of `canvas.tokens.placeables` on `canvasReady`; an `updateItem` whose id is not in the map records the value and posts nothing (never guesses a drop). `deleteItem` removes the entry.
- **Pure/glue split** as in `aura-overlay.mjs`: `createAirOverlay(deps)` and `createAirChat(deps)` take every Foundry touch as a dep so the tests need no PIXI or Hooks.

## Review Focus

- A badge of `0`, `-1`, `"3"`, `null` or missing: nothing drawn, nothing posted (Task 1 test).
- Creation at full air, a reset to full and an increase post nothing (Task 2 test).
- Two drops in 400 ms (3 then 2) produce one line saying 2 (Task 2 test).
- Setting off after overlays exist clears them and posts nothing (Task 3 test).
- A player's non-owned token that is hidden from them draws no number; the owner's and the GM's always do (Task 3 test).

### Task 1: Pure label and reader

**Files:**
- Create: `scripts/air-counter.mjs`
- Test: `tests/air-counter.test.mjs`

**Interfaces:**
- Produces:
  - `readAir(actor): { value: number, max: number | null } | null` — the first item of the actor whose `flags["pf2e-dungeon-crawl"].saveOutcome.kind === "remainingAir"`; `value` must be a finite number >= 1 else null (a value of 0 or garbage is "nothing"); `max` is the badge max when a finite number, else null.
  - `isSuffocating(actor): boolean` — an item with the `suffocating` kind.
  - `airLabel(actor): { text: string, style: "normal" | "low" | "zero" } | null` — `"zero"` (text `"0"`) when suffocating with no readable air; `"low"` for value <= 2; else `"normal"`; null otherwise.

- [x] **Step 1: Write the failing tests** with fake actors (`items` array of `{ flags, system: { badge } }`): value 7 → `{ text: "7", style: "normal" }`; 2 → low; 1 → low; badge value 0/-1/`"3"`/null/missing badge → null; suffocating effect only → `{ text: "0", style: "zero" }`; both effects present (should not happen) → the air label; no effect → null; `readAir` max handling; an actor with `items` as a Foundry-style `{ contents }` collection works.
- [x] **Step 2: Run** `npx vitest run tests/air-counter.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [x] **Step 5: Commit** `git add -A && git commit -m "#1202: air counter label and reader"`

### Task 2: Chat decision and coalescing

**Files:**
- Modify: `scripts/air-counter.mjs`
- Test: `tests/air-counter.test.mjs`

**Interfaces:**
- Produces:
  - `shouldAnnounceDrop(previous: number | undefined, next: number): boolean` — true only when `previous` is a finite number, `next` is a finite number >= 1 and `next < previous`.
  - `airChatLine(name: string, rounds: number): string` — HTML-escaped `<p><strong>name</strong> has N round(s) of air left.</p>`.
  - `createAirChat({ isActiveGm(), isEnabled(), announce(html), setTimer, clearTimer, windowMs = 400 })` → `{ onValue(itemId, actorKey, name, next, { created = false } = {}), forget(itemId) }`: keeps the last-seen map; `created: true` records and posts nothing; an unknown id records and posts nothing; a qualifying drop schedules one `announce` per `actorKey` after `windowMs` with the latest value, replacing a pending timer; nothing when not the active GM or disabled.

- [x] **Step 1: Write the failing tests** (manual timers): creation at 7 → no post; 7 → 5 → one post "5 rounds"; 5 → 6 (increase) → none; reset 2 → 7 → none; 3 → 0 → none (the 0 case is `onValue(.., 0)`); 3 → 2 → "1 round" wording check with 1; two drops 5 → 4 → 3 inside the window → one post saying 3; a drop for a different actor in the same window posts separately; unknown item id → none; not active GM → none; disabled → none; `forget` then a value → treated as unknown.
- [x] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1202: air chat line decision and coalescing"`

### Task 3: Overlay, setting and hooks

**Files:**
- Modify: `scripts/air-counter.mjs`, `scripts/module.mjs` (import `registerAirCounter` beside `registerAuraOverlay`, line ~196, and add `safeRegister("registerAirCounter", () => registerAirCounter());` after line ~1306), `lang/en.json`
- Test: `tests/air-counter.test.mjs`

**Interfaces:**
- Produces:
  - `createAirOverlay(deps)` → `{ refresh(), schedule(), clear(), overlayCount() }`; deps `isEnabled()`, `getPlaceables()`, `canSee(placeable): boolean` (owner or GM or `placeable.visible`), `createLabel(placeable, label) -> { update(label), destroy(), isAttached(placeable) }`, `defer(fn)`, `onError(err)`. Refresh drops overlays for tokens that left, are not visible to this client, or have no label; updates an existing label in place only when text/style changed.
  - `createPixiAirLabel(placeable, label)`; `registerAirCounter()` registers the setting at `init` (onChange refreshes/clears), refreshes on `updateItem`/`createItem`/`deleteItem` of air/suffocating kind items, on `refreshToken` (redraw/visibility/size flags), `canvasReady`, `sightRefresh`; clears on `canvasTearDown`; feeds `createAirChat` from `createItem` (created: true), `updateItem` (only when `changes.system?.badge?.value` is defined and the item's flag is `remainingAir`) and `deleteItem` (`forget`), with `isActiveGm: () => game.users?.activeGM?.isSelf === true`, `announce: (html) => ChatMessage.create({ content: html })`, and a `canvasReady` seed scan.

- [ ] **Step 1: Write the failing tests:** overlay draws for an owner-visible token, a GM, and a visible non-owned token; not for a non-owned hidden token; a label change updates in place (no recreate); the effect going away drops the overlay; `isEnabled` false clears all and draws none; a throwing `createLabel` is reported to `onError` and other tokens still draw; `registerAirCounter` against a fake `Hooks`/`game`/`canvas` registers the setting (default true, world scope) and the expected hook names, and an `updateItem` with a badge drop on an air item reaches `announce` after the timer.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (mirror `aura-overlay.mjs` structure: `setTimeout(fn, 50)` defer, `warnOnce` not needed). **Step 4: Run** `npx vitest run tests/air-counter.test.mjs tests/aura-overlay.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1202: air counter overlay, setting and hooks"`

### Task 4: Architecture docs, version, gate

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `air-counter.mjs` to the graph and a one-sentence subsystem note (a per-client overlay on `refreshToken` reading the `Effect: Remaining Air` badge, plus a coalesced GM chat line, like `aura-overlay.mjs`).
- [ ] **Step 2:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.158 when planned).
- [ ] **Step 3: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 4: Commit** `git add -A && git commit -m "#1202: architecture docs and version bump"`; open the PR "Refs #1202"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
