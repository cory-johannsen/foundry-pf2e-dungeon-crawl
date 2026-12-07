# Always-Visible Token Auras Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Every client draws a persistent, always-visible overlay for each active pf2e aura (Champion's Aura etc.) on every token the viewer can see, using the aura's radius and appearance, behind a world setting and a per-aura opt-out.

**Architecture:** New `scripts/aura-overlay.mjs` in the `flanking-indicator.mjs` shape: pure helpers (feet to pixels, aura list, opt-out filter, shape), a deps-injected manager (`createAuraOverlay(deps)`) that owns one PIXI child per token and diffs on refresh, and a thin Foundry glue `registerAuraOverlay()` called from `scripts/module.mjs` through `safeRegister`. Nothing is written to any document; each client draws its own overlay.

**Tech Stack:** Foundry v14 / PIXI, pf2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-always-visible-auras-design.md`

## Global Constraints

- Setting: world setting key `alwaysShowAuras`, boolean, default `true`; when off nothing is drawn and any existing overlay is cleared; pf2e's hover behavior is never changed.
- Never wrap `AuraRenderers.draw` or any pf2e internal; never write scene/token/actor documents; no Regions.
- Radius is measured from the token's edge (emanation): pixels = `(radiusFeet / canvas.scene.grid.distance) * canvas.grid.size`, added to the token's half-extent from its centre. A radius of zero or non-finite draws nothing. Must be correct at 50 ft per square.
- Overlay is a child of the token placeable (so it follows animation, hides with the token and is destroyed with it), added at the lowest z so it sits under the token art; a viewer who cannot see the token (`!placeable.visible`) sees no aura.
- Opt-out: module flag `flags.pf2e-dungeon-crawl.hideAura = true` on the aura's source item (`aura.origin`) hides that aura for everyone; the control is a checkbox added to the item sheet is NOT required: the flag may be set by macro/console and is documented in the README. (Planner decision: the spec leaves the control to the builder; a flag-only opt-out keeps the PR small.)
- Missing/unreadable `actor.auras` draws nothing and logs one warning per session; no appearance data falls back to colour `0x4488ff`, fill alpha `0.12`, border alpha `0.6`.
- Several auras on one token each draw, in their own colour.
- Localize strings under `PF2EDC.Auras.*` in `lang/en.json`.
- Builder MUST first confirm in the live pf2e 8.7.2 data (foundry-rest or a console snippet recorded in the PR) the `actor.auras` shape: a Map slug -> `{ slug, radius, traits, effects, appearance: { border, highlight, ... }, origin }`, and that an aura whose rule-element predicate fails is absent from the Map. If the predicate is not already applied, apply `aura.predicate` against `actor.getRollOptions()`. Record the confirmed field names in a comment atop `aura-overlay.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: new file `scripts/aura-overlay.mjs` imported by `scripts/module.mjs` (Task 3 refreshes the docs). Deployment impact: none (nothing under `tools/agent-service/`).

## Review Focus

- A scene with 50 ft per grid square draws a 15 ft aura at its true, small size (Task 1 test).
- An aura whose source item carries the opt-out flag disappears while the token's other auras remain (Task 2 test).
- Toggling the setting off clears existing overlays without a reload (Task 2 test).
- A token that is deleted, hidden or loses the aura has its overlay destroyed, and redraw after a token redraw replaces a detached overlay (Task 2 tests).
- A thrown error while reading one token's auras does not stop the overlay for other tokens (Task 2 test).

---

### Task 1: Pure helpers

**Files:**
- Create: `scripts/aura-overlay.mjs` (helpers section), `tests/aura-overlay.test.mjs`

**Interfaces:**
- Produces: `auraRadiusPx({ radiusFeet, gridDistance, gridSize, tokenHalfExtentPx }): number` (0 when radius or gridDistance is not a positive finite number); `visibleAuras(actor, { isHidden }): Array<{ slug, radiusFeet, colors: { fill, fillAlpha, border, borderAlpha }, shape: "circle" | "square" }>` (reads `actor.auras` Map or object values, drops opt-out-flagged and zero-radius auras, defaults colours as in Global Constraints; shape `"square"` only when the aura's appearance/traits say so as confirmed by the builder, else `"circle"`); `isAuraHidden(aura): boolean` (reads the opt-out flag from `aura.origin`).

- [x] **Step 1: Write failing tests** in `tests/aura-overlay.test.mjs`: `auraRadiusPx({radiusFeet:15,gridDistance:5,gridSize:100,tokenHalfExtentPx:50})` is 350; at `gridDistance: 50` it is 80; zero/NaN/negative radius and zero `gridDistance` give 0; `visibleAuras` drops a flagged aura but keeps its sibling, applies the default colours, returns `[]` for an actor with no `auras`, and accepts both a Map and a plain object.
- [x] **Step 2: Run** `npx vitest run tests/aura-overlay.test.mjs` — Expected: FAIL (module missing).
- [x] **Step 3: Implement** the three exports in `scripts/aura-overlay.mjs`; colours convert pf2e's colour values (Color number or hex string) to a PIXI number with a small local `toPixiColor` that falls back to the default.
- [x] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/aura-overlay.mjs tests/aura-overlay.test.mjs && git commit -m "#1709: aura overlay helpers"`

### Task 2: Overlay manager

**Files:**
- Modify: `scripts/aura-overlay.mjs`, `tests/aura-overlay.test.mjs`

**Interfaces:**
- Consumes: Task 1's `visibleAuras`, `auraRadiusPx`.
- Produces: `createAuraOverlay(deps): { refresh(), schedule(), clear(), overlayCount(): number }` where `deps` = `{ isEnabled(): boolean, getPlaceables(): placeable[], gridDistance(): number, gridSize(): number, createOverlay(placeable, auras, radiusPx[]): { destroy(), isAttached(placeable): boolean }, defer(fn), onError(err), warnOnce(msg) }`. `refresh` diffs per placeable id: destroys overlays for tokens that are gone, not visible, or have no visible auras, or when `isEnabled()` is false; re-creates a detached overlay; recreates when the aura signature (slug, radius, colours) changes; a per-token try/catch calls `onError` and continues.

- [ ] **Step 1: Write failing tests** with stub placeables/deps: overlay created for a visible token with an aura; not created when `isEnabled()` false (and existing ones cleared on the next refresh); not created for `placeable.visible === false`; destroyed when the aura is removed; recreated when radius changes; a detached overlay is replaced; the opt-out flagged aura is skipped while its sibling draws (`createOverlay` called with one aura); one throwing placeable does not stop another; `schedule()` coalesces two calls into one deferred refresh.
- [ ] **Step 2: Run** `npx vitest run tests/aura-overlay.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** `createAuraOverlay`, modelled on `createFlankedIndicator` in `scripts/flanking-indicator.mjs` (same map/diff/schedule shape).
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/aura-overlay.mjs tests/aura-overlay.test.mjs && git commit -m "#1709: aura overlay manager"`

### Task 3: Foundry glue, setting, lang, README, architecture docs

**Files:**
- Modify: `scripts/aura-overlay.mjs` (`createPixiAuraOverlay`, `registerAuraOverlay`), `scripts/module.mjs` (import + `safeRegister("registerAuraOverlay", () => registerAuraOverlay())`, next to `registerFlankedIndicator`), `lang/en.json` (`PF2EDC.Auras.SettingName`, `PF2EDC.Auras.SettingHint`), `README.md` (the opt-out flag), `docs/architecture.md` (via the `update-architecture-docs` skill), `module.json`
- Test: `tests/aura-overlay.test.mjs` (registration test with stubbed `Hooks`/`game`/`canvas`)

**Interfaces:**
- Consumes: Task 2's `createAuraOverlay`.
- Produces: `createPixiAuraOverlay(placeable, auras, radiusPx[])` drawing one `PIXI.Graphics` per aura (circle or square of `radiusPx` about the token centre, low-alpha fill plus border, `eventMode = "none"`, name `pf2edc-aura`, `zIndex = -1`, added with `placeable.addChild`, `sortableChildren` enabled on the placeable if needed so it sits under the art); `registerAuraOverlay(): void` registering the `alwaysShowAuras` client-visible world setting (`onChange` -> `refresh`, scope `world`, `config: true`) in a `ready`-safe way, and hooks `refreshToken` (redraw / refreshVisibility / refreshPosition / refreshSize), `updateActor` and `createItem`/`updateItem`/`deleteItem` (aura/predicate changes; schedule), `updateToken` (hidden/size), `canvasReady` (refresh all) and `sightRefresh` (refresh).

- [ ] **Step 1: Write failing test**: `registerAuraOverlay()` with stubbed globals registers the setting with default `true` and the expected hooks, and the `onChange` handler calls refresh.
- [ ] **Step 2: Run** `npx vitest run tests/aura-overlay.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the glue, wire it into `module.mjs`, add the lang keys and README note.
- [ ] **Step 4: Run** `npx vitest run tests/aura-overlay.test.mjs tests/module-register.test.mjs` (the existing module-registration test, if present; otherwise the full `npx vitest run`) — Expected: PASS.
- [ ] **Step 5: Run the `update-architecture-docs` skill**, commit the refreshed `docs/architecture.md` (new node `aura-overlay.mjs` with edge from `module.mjs`), bump `module.json` (patch) after re-reading `origin/main`'s, then commit `git add -A scripts tests lang README.md docs module.json && git commit -m "#1709: always-visible token auras"`

### Planner decisions (spec was silent)

- Opt-out is a flag only (README-documented), not an item-sheet control.
- Opt-out flag path: `flags.pf2e-dungeon-crawl.hideAura` on the aura's source item.
- Live playtest applies: after merge the worker moves #1709 to `verification` (remove `in progress`/`claimed`, keep open, merge with explicit `--subject/--body` and "Refs #1709" only), asking the owner to confirm a Champion's Aura is visible to a player client at the true size. Foundry module redeploy follows the usual module update (no container).
