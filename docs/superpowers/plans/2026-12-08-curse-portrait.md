# Curse of Darkness Portrait Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw the cursed creature's actor portrait in grayscale (display only) on the actor sheet header, chat message avatars and the combat tracker thumbnail, driven by the same helper and class as #1208's item icons.

**Architecture:** Builds on #1208's code in `scripts/curse.mjs` (`isDesaturated`, `markSheet`, `markChatCard`, `registerCurseItemIcons`, the re-render on curse changes). This ticket adds `markChatAvatar` and `markCombatTrackerThumbnails` beside them, registers two more render hooks in the same registrar, and adds one CSS rule next to #1208's. No new file, no data change.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), CSS, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-curse-portrait-design.md` (#1211)

## Depends on: #1208

Do not start until #1208's PR has merged (its plan is `docs/superpowers/plans/2026-12-08-curse-item-icons.md`). This plan consumes, from `scripts/curse.mjs`: `isDesaturated(actor): boolean`; `markSheet(app, element): boolean` (adds/removes the class `pf2edc-desaturated` on the sheet root); `registerCurseItemIcons(hooks, deps)` (its hook list and the curse-item `rerender` deps); and, in `styles/dungeon.css`, the #1208 rule (which excludes `.portrait` and `.actor-image` from the item-icon grayscale). If #1208 merged with different names, adjust this plan's names and say so on the issue.

## Global Constraints

- Desaturated = `isDesaturated(actor)` only (a suppressed curse stays gray; only removal clears it; the token filter flag is the same source). Unreadable actor, or no actor, means no class.
- Surfaces: the actor sheet header portrait, the chat message speaker avatar, the combat tracker combatant thumbnail. NOT the Actors directory, compendium thumbnails, token HUD or tooltips.
- Class `pf2edc-desaturated` on the surface element (avatar `img`, tracker thumbnail `img`) or inherited from the sheet root (portrait); filter `grayscale(1)`.
- Never write the actor's `img`; no stored state.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code and CSS only; no `tools/agent-service/` change, no `ops` ticket. The CSS selectors cannot be proven without a live PF2e 8.7.2 sheet, chat log and combat tracker, so the worker moves #1211 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1211".

## Architecture impact

None: no file added and no import changes.

## Planner decisions

- **Selectors** (the builder verifies each against the live system and edits only this one CSS rule): sheet portrait `.pf2edc-desaturated :is(.portrait, .actor-image, header img.actor-image, .sheet-header .portrait img)`; chat avatar `img.pf2edc-desaturated` inside `.message-sender`; tracker thumbnail `img.pf2edc-desaturated` inside `.combatant .token-image, .combat-tracker .combatant img.token-image`. The rule uses `filter: grayscale(1)` only.
- **Chat avatar:** `markChatAvatar(message, html, { resolveActor })` reuses the actor resolution of #1208's `markChatCard` (speaker actor, then speaker token's actor); marks `.message-sender img` (avatar) only, adds or removes the class.
- **Tracker:** `markCombatTrackerThumbnails(app, html, { combat })` marks each combatant row whose `combatant.actor` is desaturated: rows found by `[data-combatant-id]`, thumbnail `img` inside; combatants with no actor are skipped.
- **Refresh:** #1208's curse-item hooks already re-render the actor's open sheets; this ticket extends that handler to also call `ui.combat?.render()` and, for open chat, nothing (existing messages re-render only when the chat log is re-rendered; accepted, a curse landing is announced in chat anyway).
- **One helper:** both tickets call the same `isDesaturated`; a test pins this by asserting the three new marks and #1208's `markSheet` agree for a fixed set of actor states.

## Review Focus

- Active, suppressed and removed curse across all three surfaces (Task 1 and 2 tests).
- A chat message with no speaker actor, or an unreadable one: untouched (Task 1 test).
- A combatant with no actor in the tracker: skipped, others still marked (Task 1 test).
- The Actors directory and the item icons rule are not touched by the portrait rule (Task 3 stylesheet test).
- `isDesaturated` agreement between #1208 and #1211 (Task 1 test).

### Task 1: Chat avatar and tracker marks

**Files:**
- Modify: `scripts/curse.mjs`
- Test: `tests/curse-portrait.test.mjs`

**Interfaces:**
- Consumes: `isDesaturated`, #1208's speaker-actor resolver (reuse its helper; if it is private, export it as `resolveMessageActor(message)` in the same commit).
- Produces: `markChatAvatar(message, html, { resolveActor = resolveMessageActor } = {}): boolean`; `markCombatTrackerThumbnails(app, html, { combat = app?.viewed ?? game.combat } = {}): number` (returns how many thumbnails are now marked); both never throw and both remove the class when the actor is no longer desaturated.

- [ ] **Step 1: Write the failing tests** (fake `classList`, `querySelector`, `querySelectorAll`): avatar gets the class for a desaturated speaker, loses it when the curse is gone, is untouched with no speaker or a throwing resolver; tracker marks only desaturated combatants' thumbnails (3 combatants, 1 cursed, 1 with no actor) and returns 1; the agreement test from Review Focus.
- [ ] **Step 2: Run** `npx vitest run tests/curse-portrait.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1211: chat avatar and tracker thumbnail marks"`

### Task 2: Hooks and refresh

**Files:**
- Modify: `scripts/curse.mjs` (`registerCurseItemIcons`: add `renderChatMessageHTML` → `markChatAvatar` and `renderCombatTracker` → `markCombatTrackerThumbnails`; extend the curse-item `rerender` to call `ui.combat?.render()` through an injectable `deps.rerenderTracker`)
- Test: `tests/curse-portrait.test.mjs`

- [ ] **Step 1: Write the failing tests** (fake `Hooks`): the registrar now registers `renderCombatTracker` and a second `renderChatMessageHTML` handler; the tracker handler marks thumbnails; a curse effect create/delete triggers `rerenderTracker` once for a curse-record item and not for another item; a throwing handler is caught and logged.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run tests/curse-portrait.test.mjs tests/curse-item-icons.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1211: render hooks and tracker refresh for the cursed portrait"`

### Task 3: Stylesheet, version, gate

**Files:**
- Modify: `styles/dungeon.css`, `module.json`
- Test: `tests/curse-portrait.test.mjs`

- [ ] **Step 1: Write the failing test:** read `styles/dungeon.css`; assert a rule under a `/* #1211 */` comment whose body is `filter: grayscale(1)` and whose selectors cover the three surfaces; that none of its selectors match the directory (`.directory`, `.actor-directory`) or `.item`; that #1208's `:not(.portrait)` exclusion is still present.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the rule from Planner decisions, then verify the selectors against a live PF2e sheet, chat log and combat tracker as under Deployment impact and adjust that one rule (record the verified selectors in the PR body).
- [ ] **Step 4:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.169 when planned).
- [ ] **Step 5: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 6: Commit** `git add -A && git commit -m "#1211: grayscale portrait stylesheet and version bump"`; open the PR "Refs #1211"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
