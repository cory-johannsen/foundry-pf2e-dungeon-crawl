# Curse of Darkness Item Icons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw item icons in grayscale (display only) in the sheets and chat cards of a creature under Curse of Darkness, driven by the same curse record as the #1096 token filter.

**Architecture:** Pure helpers `isDesaturated(actor)` and `desaturationTargets(...)` plus a small hook registrar are added to the existing `scripts/curse.mjs` (no new file). Render hooks add the class `pf2edc-desaturated` to an actor sheet root and to chat-card item images; one CSS rule in `styles/dungeon.css` applies `filter: grayscale(1)`. Applying or removing a curse re-renders the actor's open sheets. No item data is changed.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), CSS, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-curse-item-icons-design.md` (#1208)

## Global Constraints

- "Desaturated" = the actor carries a curse effect (`findCurses(actor)`) whose record has `tokenFilter === "grayscale"` (set by `buildCurseRecord`'s `record.tokenFilter`, `save-outcome-effects.mjs:294`). Unreadable actor or missing record means not desaturated.
- Suppression: `suppressCurse` empties the effect's rules but never touches the token's `tokenFilter` flag, so the token stays gray while a curse is suppressed. The icons mirror that: a suppressed curse is still desaturated; only removal (`removeCurse` deletes the effect) clears it.
- Never rewrite an item's `img`; never touch the portrait or token art.
- Class name `pf2edc-desaturated`; filter `grayscale(1)`.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code and CSS only; no `tools/agent-service/` change, no `ops` ticket. The CSS selectors cannot be proven without a live PF2e sheet, so the worker moves #1208 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1208"; the live check is a token cursed by an owb, its sheet inventory and a chat card.

## Architecture impact

None: no file is added and no import changes (`curse.mjs` gains no new imports; `module.mjs` already imports from it).

## Planner decisions

- **Hooks live in `curse.mjs`** as `registerCurseItemIcons(hooks = globalThis.Hooks)`, called from `module.mjs` with `safeRegister("registerCurseItemIcons", () => registerCurseItemIcons())` next to the other `safeRegister` calls.
- **Sheet hook:** register on both `renderActorSheet` and `renderApplicationV2` (PF2e's sheet generation varies), handling a jQuery or `HTMLElement` second argument; act only when `app.actor` exists. The root is `element` itself (or `element[0]`).
- **Selectors are one constant** `DESATURATED_ICON_SELECTORS` in `styles/dungeon.css` terms: the CSS rule is `.pf2edc-desaturated :is(.item-image, .item-img, img.item-icon, .item-name img, .action-icon, .strikes img.item-img):not(.portrait):not(.actor-image)`; the builder VERIFIES each selector against a live PF2e 8.7.2 character and NPC sheet (and the system's chat card item image `.chat-card .item-card img, .item-card .header img`) and edits this one rule to match what is actually there; the plan fixes the contract (class on the sheet root, rule excludes portrait), not the system's markup.
- **Chat card actor:** from `message.speaker.actor` (`game.actors.get`) falling back to `message.speaker.token` → `canvas.tokens`; the card's own item image gets the class `pf2edc-desaturated` on the `img` elements matching `.item-card img, .chat-card .header img`.
- **Re-render on change:** `createItem` / `deleteItem` / `updateItem` where the item has the curse record (`curseOf(item)` truthy) re-render `actor.sheet` if `actor.sheet?.rendered`; also each `Object.values(actor.apps ?? {})` entry that is rendered.

## Review Focus

- Active, suppressed and removed curse: desaturated, desaturated, not (Task 1 test).
- A non-curse effect with a similar name, or a curse whose record has `tokenFilter: null`: not desaturated (Task 1 test).
- The portrait/actor image never gets the class and the CSS excludes it (Task 3 test over the stylesheet text).
- A chat card for an uncursed actor, or a card with no readable speaker: untouched (Task 2 test).
- Removing the curse removes the class on the next render and triggers a re-render of an open sheet (Task 2 test).

### Task 1: Pure predicate

**Files:**
- Modify: `scripts/curse.mjs`
- Test: `tests/curse-item-icons.test.mjs`

**Interfaces:**
- Produces: `isDesaturated(actor): boolean` — `findCurses(actor).some((e) => curseOf(e)?.tokenFilter === "grayscale")`, false on any throw or a null actor.

- [ ] **Step 1: Write the failing tests** with fake actors (effect items carrying `flags["pf2e-dungeon-crawl"].curse`): active grayscale curse → true; suppressed (`suppressedUntil` set) → true; `tokenFilter: null` → false; no curse → false; effect without the record → false; `null` actor → false; an actor whose `items` getter throws → false.
- [ ] **Step 2: Run** `npx vitest run tests/curse-item-icons.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1208: isDesaturated predicate"`

### Task 2: Hooks

**Files:**
- Modify: `scripts/curse.mjs`, `scripts/module.mjs`
- Test: `tests/curse-item-icons.test.mjs`

**Interfaces:**
- Produces in `curse.mjs`:
  - `markSheet(app, element): boolean` — resolves the root (`element?.[0] ?? element`); adds or removes `pf2edc-desaturated` on `root.classList` per `isDesaturated(app?.actor)`; returns whether the class is now set; never throws; a missing actor or root is a no-op returning false.
  - `markChatCard(message, html, { resolveActor }): boolean` — `resolveActor(message)` defaults to speaker actor → token actor lookup; when desaturated, adds the class to every `img` under `.item-card, .chat-card` in `html`; otherwise removes it there; never throws.
  - `registerCurseItemIcons(hooks = globalThis.Hooks, deps = {})` — registers `renderActorSheet`, `renderApplicationV2` (→ `markSheet`), `renderChatMessageHTML` (→ `markChatCard`), and `createItem`/`updateItem`/`deleteItem` (curse-record items only → re-render the actor's rendered sheet(s) via `deps.rerender(actor)`, default `actor.sheet.render(false)` guarded by `rendered`); each handler catches and logs.

- [ ] **Step 1: Write the failing tests** (fake `classList`/`querySelectorAll`, fake `Hooks`): sheet gets/loses the class as the actor's curse state changes; jQuery-like `[root]` argument works; a non-actor app (no `actor`) is untouched; chat card images are marked only for a desaturated speaker; unreadable speaker leaves the card untouched; curse create/delete/update (record items only) calls `rerender` once for the owner actor, a non-curse item does not; a throwing handler is caught.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** and add the `safeRegister` line in `module.mjs`. **Step 4: Run** `npx vitest run tests/curse-item-icons.test.mjs tests/curse.test.mjs` (the existing curse test file; `ls tests | grep curse`) → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1208: desaturation class hooks for sheets and chat cards"`

### Task 3: Stylesheet, version, gate

**Files:**
- Modify: `styles/dungeon.css`, `module.json`
- Test: `tests/curse-item-icons.test.mjs`

- [ ] **Step 1: Write the failing test:** read `styles/dungeon.css` and assert it contains a rule whose selector list starts with `.pf2edc-desaturated`, whose body has `filter: grayscale(1)`, and whose selector excludes the portrait (`:not(.portrait)` and `:not(.actor-image)`); and that no rule applies the filter to a bare `.pf2edc-desaturated` (the whole sheet).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the rule from Planner decisions at the end of `styles/dungeon.css` under a `/* #1208 */` comment, then verify the selectors against a live sheet as recorded under Deployment impact and adjust that one rule (note the verified selectors in the PR body).
- [ ] **Step 4:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.162 when planned).
- [ ] **Step 5: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 6: Commit** `git add -A && git commit -m "#1208: grayscale item icons stylesheet and version bump"`; open the PR "Refs #1208"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
