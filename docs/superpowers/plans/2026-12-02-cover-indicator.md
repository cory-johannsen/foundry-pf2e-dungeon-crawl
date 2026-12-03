# Cover Indicator Badges and a Shared Cover Calculator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw a corner badge on tokens that have cover against an attacker (lesser +1 / standard +2 amber, greater +4 red, and a distinct no-line-of-effect badge), driven by **one shared pure calculator** that the attack-roll cover bonus (`withCoverBonus`) also uses, so the canvas and the AC never disagree. The calculator adds **lesser cover from creatures in the line**, standard cover from #96 cover items and large creatures, and greater cover from a Take Cover effect; rolls apply the PF2e "Effect: Cover" item at the computed level.

**Architecture:** New pure `scripts/cover-calc.mjs` (`coverBetween`, size helpers, `coverInputFor`-style builders kept pure over injected data); new `scripts/cover-indicator.mjs` (pure badge selection `selectCoverBadges` + a manager/PIXI badge modeled on `scripts/flanking-indicator.mjs`'s `createFlankedIndicator`/`registerFlankedIndicator`), registered from `module.mjs` next to `registerFlankedIndicator()`; `withCoverBonus` in `dungeon-combat.mjs` builds the calculator input and applies the system effect at the computed level instead of the flat +2 `COVER_EFFECT_DATA`.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 canvas (PIXI), PF2e system 8.5.0, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-cover-indicator-design.md`

## Global Constraints

- **Existing facts (verified):** `scripts/cover-items.mjs` exports `lineCells(a, b)` (supercover, endpoints included), `coverBlocksLineOfFire(attacker, target, coverCells)` (a cover cell strictly between), `COVER_EFFECT_DATA` (flat +2 circumstance `FlatModifier` on `ac`, `name: "Cover"`), `COVER_ITEM_TYPES`; in `dungeon-combat.mjs`: `withCoverBonus(combat, attacker, target, roll)` (~line 9519; creates the effect, `try { return await roll() } finally { effect.delete() }`), called at three sites (~lines 9697, 13018, 13548: Strike variants, a Strike executor, and a marked-toggle strike), `activeCoverCells(combat)`, `livingCoverTokens(combat)` (tokens flagged `coverItem` with HP > 0), local `tokenCell(token, gridSize)` (~line 7232; `scripts/dungeon-follow-mechanics.mjs` exports another), `areHostile(combat, a, b)` imported from `force-hostility.mjs`, `hasLineOfSight(combat, tokenA, tokenB)` exported; `SIZE_ORDER = ["tiny","sm","med","lg","huge","grg"]` exists in `foundry-api.mjs` and `npc-trample.mjs`; the flanked badge pattern (`createFlankedIndicator(deps)` with `schedule()`/`refresh()`/`clear()`, 50 ms `setTimeout` defer, `createPixiBadge(placeable)` as a named child of the token placeable, hooks `updateToken`/`refreshToken`/`updateCombat`/`updateCombatant`/`createCombatant`/`deleteCombatant`/`canvasReady`/`deleteCombat`/`canvasTearDown`, registered at `module.mjs` line 1047) is the template; flanked pill is bottom-left, so the cover badge goes **top-right**. Existing tests: `tests/cover-items.test.mjs`, `tests/flanking-indicator.test.mjs`, `tests/dungeon-combat-cover-blocks-movement.test.mjs`.
- **`coverBetween({ attacker, target, creatures, coverCells, targetEffectLevel, lineBlocked }) -> { level, bonus, source }` (pure; spec rules):** `attacker`/`target` = `{ id, gx, gy, size }`; `creatures` = other tokens `{ id, gx, gy, size }` excluding attacker, target and anything removed from play (the caller filters defeated/dead/removed -- allies **count**); `lineBlocked` true -> `{ level: "noLineOfEffect", bonus: 0, source: "wall" }` and wins over everything; sources on `lineCells(attacker, target)` strictly between the endpoints: a creature on the line -> `lesser`; a creature on the line at least **two sizes larger than both** attacker and target (by `SIZE_ORDER` index) -> `standard`; a `coverCells` cell on the line -> `standard`; `targetEffectLevel` (an existing cover effect on the target's actor, Take Cover): `none -> standard`, `lesser -> standard`, `standard -> greater`, `greater -> greater` (**verify the Take Cover wording against Player Core** and pin it in a comment/test; the spec gives none->standard and standard->greater, the lesser case follows "improves cover by one step to at least standard"); the result is the **highest** (none < lesser < standard < greater) with `source` naming the decider (`"creature" | "largeCreature" | "coverItem" | "takeCover" | "none"`); same cell or adjacent (no cell strictly between) -> `none` (a Take Cover effect still applies per its rule: **compute the effect step first, then merge** so an adjacent attacker still faces the target's Take Cover cover -- test it). Bonus table `{ none: 0, lesser: 1, standard: 2, greater: 4 }`. Any missing/non-finite input -> `none` (never throws).
- **Rolls (`withCoverBonus`):** builds the input from the combat (creature tokens of the scene -- `combat.scene.tokens` with a creature actor type, not `coverItem` hazards, not defeated combatants, not the attacker/target; sizes from `token.actor.system.traits.size.value` or `actor.size`, **discover**; `activeCoverCells(combat)`; the target actor's existing cover effect level read from its `effect` items whose slug/sourceId matches the "Effect: Cover" item and its chosen `cover-level`; the wall test), calls `coverBetween`, and for lesser/standard/greater creates the **PF2e "Effect: Cover" item** at that level on the target for the single roll, deleted in a `finally` as today. **Create only when the computed bonus exceeds the target's existing effect's bonus** (a Take Cover effect already at that level needs no second copy; circumstance bonuses do not stack). `noLineOfEffect`/`none` create nothing and leave the existing line-of-effect handling untouched. A calculator/lookup failure falls back to **no cover bonus** and never blocks the attack (logged). **Discovery (Task 2, first step):** locate the "Effect: Cover" item (compendium uuid -- expected in `pf2e.other-effects`; search by name/slug `effect-cover`) and how its `cover-level` choice is set at creation (`ChoiceSet` rule-element `flag`/`rollOption` => `flags.pf2e.rulesSelections.<flag> = "lesser"|"standard"|"greater"` on the created item data); record both in the module comment and pin the created-item shape in a stub test. **If the item cannot be resolved at runtime**, fall back to `coverFlatEffectData(level)` (the old flat `FlatModifier` effect generated per level with value 1/2/4 -- replaces `COVER_EFFECT_DATA`) so cover items never silently lose their bonus; log the fallback once per session.
- **Gameplay change (spec; flag in the PR and on the issue):** an attack whose line crosses another creature now gives the target +1 AC, for human-driven roll flows that call `withCoverBonus` and for AI attacks alike; the three call sites keep their signatures. Do not add cover to Reflex saves or Stealth (#1452).
- **Walls:** the `lineBlocked` boolean comes from the canvas collision test (**discover** the v14 call, expected `foundry.canvas.geometry.ClockwiseSweepPolygon.testCollision(originPoint, destPoint, { type: "move" | "sight" | "light", mode: "any" })`; line of effect is blocked by walls that block movement or sight -- choose the type that matches what `hasLineOfSight` already uses and **reuse its underlying call**, do not add a second geometry convention). Token centers are the endpoints (the spec's "center of the attacker's space to the center of the target's space"). Walls give their own badge (no bonus), never a cover bonus.
- **Badge (`scripts/cover-indicator.mjs`):** top-right corner of the token placeable, named child `pf2edc-cover` (destroyed with the token, follows animation, hidden with the token): lesser/standard = half-filled amber shield glyph with "+1"/"+2"; greater = solid red shield with "+4"; no line of effect = an "⊘" glyph, no number (colorblind-safe: number/glyph carry the meaning); draw with `PIXI.Graphics` + `PreciseText` as `createPixiBadge` does (font size `Math.max(14, round(grid.size / 6))`); tooltip text (localized, e.g. "Standard cover, +2 AC") stored on the container as `.pf2edcTooltip` and shown through the placeable's existing hover tooltip **only if** a cheap hook exists -- otherwise drop the tooltip (the number is the meaning) and say so in the PR. Localization keys in `lang/en.json`: `PF2EDC.Cover.Lesser`, `.Standard`, `.Greater`, `.NoLineOfEffect`, `.BadgeTooltip` ("{level} cover, +{bonus} AC").
- **Badge selection (`selectCoverBadges({ mode, combat, attackerToken, tokens, hoveredIds, targetedIds, canSee, compute, cap }) -> Map<tokenId, { level, bonus }>`, pure):** **in combat** the current combatant's token is the attacker for everyone; every token **hostile** to it (`areHostile`) that the user `canSee` gets its computed badge (levels `none` show nothing); allies of the attacker show nothing; **outside combat** only the hovered or targeted tokens (`hoveredIds`/`targetedIds`), measured from the user's **selected** token (no selection -> no badges), clear when hover/target ends; tokens the user cannot see get no badge (no information leak); cap `COVER_BADGE_CAP = 40` badges per refresh (nearest to the attacker first, deterministic tie-break by id); refresh throttled through the 50 ms `schedule()` defer like the flanked indicator. A calculator/wall-test failure for one token skips that token (logged once per refresh).
- **Refresh triggers (client-side only; writes nothing):** `updateToken` (position/size/hidden/elevation change), `refreshToken` (redraw/visibility), `updateCombat` (turn change), `updateCombatant`/`createCombatant`/`deleteCombatant`, `createItem`/`deleteItem`/`updateItem` for a cover **effect** item on an actor, a cover item's HP reaching 0 (`updateActor` on a `coverItem` token's actor -- use the existing `livingCoverTokens` rule), `hoverToken`, `targetToken`, `controlToken`, `canvasReady`; `deleteCombat`/`canvasTearDown` clear every badge; badges for deleted/moved tokens are cleared on the next refresh; the badges are removed when the combat ends.
- **Out of scope:** #1452 (Reflex/Stealth), wall cover as a bonus, Take Cover action automation, rays/rings, the dungeon-room cover-item layout.
- **Live-playtest flag:** the lesser-cover change alters attack-roll AC in real combat; the issue stays open at `verification` after merge until an in-game test confirms (merge with explicit `--subject/--body`, no closing keyword).
- **Architecture impact:** new `scripts/cover-calc.mjs` and `scripts/cover-indicator.mjs` imported by `dungeon-combat.mjs`/`module.mjs` (and `cover-calc` importing `cover-items.mjs`'s `lineCells`) -- run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none -- module code only (`scripts/`, `lang/`); no `tools/agent-service/` change; no `ops` ticket.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.42 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A line crossing only the **attacker's own ally** or the **target's ally** still gives lesser cover (allies count), but the attacker, the target and defeated/removed tokens never do (Task 1 test).
- An adjacent attacker (no cell strictly between) with the target under Take Cover still faces standard cover from the effect; open ground with no effect is `none` (Task 1 test).
- A wall on the line is `noLineOfEffect` and **beats** a cover item or creature on the same line; a wall never produces a +AC bonus (Task 1 + 2 tests).
- A target that already has Take Cover at the computed level gets **no second** effect created, and the temporary effect is deleted even when the roll throws (Task 2 test).
- The badge never shows on tokens the user cannot see, never on allies of the current combatant, never more than the cap, and out of combat only for hovered/targeted tokens from the selected one (Task 3 test).

---

### Task 1: The pure calculator

**Files:**
- Create: `scripts/cover-calc.mjs` (`coverBetween`, `COVER_BONUS`, `sizeIndex`, `COVER_LEVELS`, `higherCover`)
- Test: `tests/cover-calc.test.mjs` (new)

**Interfaces:**
- `coverBetween(input) -> { level, bonus, source }`, `COVER_BONUS`, `sizeIndex(size) -> number`, `higherCover(a, b) -> level`.

- [x] **Step 1: Write failing tests** (spec table): open ground; one creature in line (lesser); several creatures (still lesser); a creature two sizes larger than both (standard) vs only one size larger (lesser); a cover item (standard); creature + cover item (standard); Take Cover on the target (none->standard, lesser->standard, standard->greater, greater stays greater); the highest source wins and `source` names it; attacker/target excluded from `creatures`; allies counted; adjacent and same-cell; adjacent + Take Cover; `lineBlocked` -> `noLineOfEffect` over everything; diagonal and shallow-diagonal lines through creature cells (supercover); non-finite/missing input -> `none`.
- [x] **Step 2: Run** `npx vitest run tests/cover-calc.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (verify and pin the Take Cover wording).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1441: shared cover calculator"
```

---

### Task 2: Rolls use the calculator and the system effect

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`withCoverBonus`, `coverInputFor`, effect lookup/creation), `scripts/cover-items.mjs` (`COVER_EFFECT_DATA` -> `coverFlatEffectData(level)` fallback; update its doc comment), `lang/en.json`
- Test: `tests/dungeon-combat-cover-bonus.test.mjs` (new), `tests/cover-items.test.mjs` (update for the fallback builder)

**Interfaces:**
- `coverInputFor(combat, attacker, target) -> input` (impure helper building the calculator input), `coverFlatEffectData(level) -> effectData`, `withCoverBonus(combat, attacker, target, roll)` (unchanged signature).

- [x] **Step 1: Discovery**: resolve the "Effect: Cover" item and its `cover-level` selection mechanism; resolve the wall-collision call matching `hasLineOfSight`; record both in comments.
- [x] **Step 2: Write failing tests** (stubbed combat/actors): the right effect level is created per result (lesser/standard/greater) with the pinned selection shape; `none` and `noLineOfEffect` create nothing; an existing equal-or-higher effect on the target prevents a second copy and a lower one still gets the higher temp effect; the effect is deleted when the roll throws and when it resolves; a calculator failure (stub throws) falls back to no cover and the roll still runs; an unresolvable system item falls back to `coverFlatEffectData` with the right value (1/2/4); the three call sites still pass through (`withCoverBonus` signature unchanged); **regression**: a cover item between attacker and target still yields +2 (standard), an unobstructed attack is unchanged, `dungeon-combat-cover-blocks-movement` tests pass.
- [x] **Step 3: Run** `npx vitest run tests/dungeon-combat-cover-bonus.test.mjs tests/cover-items.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Global Constraints.
- [x] **Step 5: Run** `npx vitest run tests/cover*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts lang tests
git commit -m "#1441: attack rolls use the shared cover calculator and the system cover effect"
```

---

### Task 3: Badge selection and the indicator

**Files:**
- Create: `scripts/cover-indicator.mjs` (`selectCoverBadges`, `createCoverIndicator(deps)`, `createCoverPixiBadge`, `registerCoverIndicator()`, `COVER_BADGE_CAP`)
- Modify: `scripts/module.mjs` (import and call `registerCoverIndicator()` next to `registerFlankedIndicator()`), `lang/en.json`
- Test: `tests/cover-indicator.test.mjs` (new; model on `tests/flanking-indicator.test.mjs`)

**Interfaces:**
- `selectCoverBadges(args) -> Map<tokenId, { level, bonus }>`, `createCoverIndicator(deps) -> { refresh, schedule, clear, badgeCount }` (deps as the flanked indicator's plus `getMode`, `getAttacker`, `getHovered`, `getTargeted`, `canSee`, `compute`), `registerCoverIndicator() -> indicator`.

- [x] **Step 1: Write failing tests**: combat mode (current combatant is the attacker for every user; hostile tokens only; allies excluded; defeated excluded), out-of-combat mode (hovered/targeted from the selected token; no selection -> none; clears when hover/target ends), invisible tokens excluded, `none` shows nothing, cap and deterministic ordering, one token's compute failure skipped, manager creates/replaces/destroys badges as the selection changes (stub `createBadge`), `schedule()` coalesces and swallows errors through `onError`, `clear()` on combat end, a detached badge is recreated, wall result renders the no-line-of-effect badge, badge kinds map to distinct glyph/color/number (pure `badgeSpec(level)` returns `{ glyph, color, label }`).
- [x] **Step 2: Run** `npx vitest run tests/cover-indicator.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (hook list above; localized strings).
- [x] **Step 4: Run** `npx vitest run tests/cover*.test.mjs tests/flanking-indicator.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1441: cover badges on the canvas"
```

---

### Task 4: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new modules and edges); add one sentence on the shared cover calculator.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1441: docs and version for the cover indicator"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Badges appear and refresh on turn change and token movement; an attack across another creature gives the target +1 AC (the roll's AC shows it, including for an AI attacker); a cover item still gives +2; Take Cover raises the badge to greater (+4) and an adjacent attacker still sees it; a wall on the line shows the no-line-of-effect badge and no bonus; a player does not see badges on tokens they cannot see; out of combat only the hovered/targeted token shows a badge from the selected token.

## Self-review

- Spec coverage: shared pure calculator with lesser/standard/greater/noLineOfEffect, creatures incl. allies, large-creature standard, cover items, Take Cover, walls (Task 1); rolls apply the system effect at the computed level with `finally` cleanup and safe fallbacks (Task 2); corner badge styles, in-combat vs out-of-combat perspective, visibility, throttle/cap, refresh triggers, localization (Task 3); docs/version (Task 4); gameplay-change and playtest flags (Global Constraints).
- Deviations (planning-time): `COVER_EFFECT_DATA` becomes a per-level fallback builder instead of being deleted outright, so an unresolvable system item cannot silently remove cover-item bonuses; an existing equal-or-higher cover effect on the target suppresses a duplicate temp effect; the Take Cover step is computed before the adjacent-case early exit; the tooltip is optional if no cheap hover hook exists.
- Names consistent: `cover-calc.mjs`, `coverBetween`, `COVER_BONUS`, `sizeIndex`, `higherCover`, `coverInputFor`, `coverFlatEffectData`, `cover-indicator.mjs`, `selectCoverBadges`, `createCoverIndicator`, `createCoverPixiBadge`, `registerCoverIndicator`, `badgeSpec`, `COVER_BADGE_CAP`, container name `pf2edc-cover`, keys `PF2EDC.Cover.*`.
