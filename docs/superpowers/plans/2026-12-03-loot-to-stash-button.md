# Loot to Stash Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A **Loot to Stash** button on a defeated-hostile corpse's native PF2e loot sheet moves all its items and coins to the party stash in one press, via the GM client, leaving per-item taking untouched.

**Architecture:** A GM-side function `lootCorpseToStash(actorUuid)` in a new `scripts/loot-to-stash.mjs` reads the live corpse actor, calls the existing `moveLootToParty` (`scripts/dungeon-combat.mjs`) with `[{ actor }]` and `game.actors.party`, removes what moved, and posts the existing chat card. It is registered as a `WIDENED_ACTIONS` dungeon action so non-owners of the party actor reach it through the existing GM relay (`requestDungeonAction` / `DUNGEON_ACTIONS` in `scripts/dungeon-remote.mjs`, authorization in `scripts/dungeon-permissions.mjs`). A render hook adds the button.

**Tech Stack:** Node ESM, vitest, Foundry v14 / PF2e 8.5 loot sheet.

**Spec:** `docs/superpowers/specs/2026-12-03-loot-to-stash-button-design.md`

## Global Constraints

- Button only when the sheet's actor is a defeated-hostile corpse: an actor of `type === "loot"` with a scene token whose `readCorpseRecord(token)` is non-null and not `record.pc` (so chests/#611 props and dead party characters get none). Hidden when the corpse holds no lootable item and no coin.
- Transfer reuses `moveLootToParty(defeatedCombatants, party)` unchanged; items to move = `LOOTABLE_ITEM_TYPES` plus coins, as that function reads them. After a successful move remove exactly what moved (delete the moved items and the coin treasure items, zero the coins via `actor.inventory`); the token's corpse record is not touched.
- Chat card `PF2EDC.Encounter.LootToParty` posted only when `moved.items || moved.coins`; a success notification (new lang key) shown on the pressing client; failure shows `PF2EDC.Encounter.LootFailed` and leaves the corpse intact (remove only after the party write succeeded).
- GM re-reads the corpse live, so a second concurrent press finds it empty and does nothing; a missing party actor is a safe no-op.
- Only the GM client performs writes (via relay for non-GMs). The new action name `lootToStash` is added to `WIDENED_ACTIONS`; its payload is `{ sceneId, actorUuid }`. The GM handler re-validates that the actor is a corpse (loot actor with a token carrying a corpse record on `sceneId`) and ignores anything else.
- Localization: new strings in `lang/en.json` under `PF2EDC.Encounter.` (`LootToStashButton`, `LootToStashDone`).
- #902 interaction: emptying the corpse fires `deleteItem` hooks that #902's cleanup already listens for; nothing here calls cleanup directly.
- Patch bump `module.json` above the highest on `origin/main`. Adds `scripts/loot-to-stash.mjs` and import edges: run `update-architecture-docs` in the same PR. Deployment impact: none.

## Review Focus

- Pressing on a partly looted corpse moves only what remains (Task 1 test).
- Two presses at once: second is a no-op, no duplicate items on the party (Task 1 test).
- A chest/prop or party-character sheet never shows the button and the GM handler refuses their uuids (Task 1/2 tests).
- Party write throws: corpse untouched, warning shown (Task 1 test).
- A non-owner of the party actor is authorized through the relay only during an active run (Task 2 test).

---

### Task 1: GM-side transfer

**Files:**
- Create: `scripts/loot-to-stash.mjs`
- Test: `tests/loot-to-stash.test.mjs`

**Interfaces:**
- Consumes: `moveLootToParty` (`scripts/dungeon-combat.mjs`), `readCorpseRecord` (`scripts/corpses.mjs`), `LOOTABLE_ITEM_TYPES` (`scripts/treasure.mjs`).
- Produces:
  - `isLootableCorpseActor(actor): boolean` — `type === "loot"`, has a scene token with a non-PC corpse record.
  - `corpseHasLoot(actor): boolean` — any lootable item or positive coin.
  - `lootCorpseToStash(actorUuid, { party = game.actors?.party, postChatCard = defaultPost } = {}): Promise<{ items: number, coins: boolean, coinText: string } | null>` — `null` when the actor is not a lootable corpse or is empty.

- [x] **Step 1: Write failing tests** (use the actor/token stubs from `tests/dungeon-combat-encounter-scene.test.mjs`, `npc()` style, plus `fromUuid` stub): moves all items and coins and posts the card with the counts; removes the moved items and zeroes coins; partly looted moves only the rest; second call returns `null` and creates no party items; a chest actor (no record) and a PC-record corpse return `null`; party `createEmbeddedDocuments` throwing leaves the corpse's items and coins intact, shows `LootFailed`, and does not post the card; no party returns a zero result without removing anything.
- [x] **Step 2: Run** `npx vitest run tests/loot-to-stash.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the three exports. `lootCorpseToStash` resolves the actor with `fromUuid`, checks `isLootableCorpseActor` and `corpseHasLoot`, calls `moveLootToParty([{ actor }], party)`, and only on success deletes the moved items via `actor.deleteEmbeddedDocuments("Item", ids)` and zeroes coins through the actor's inventory API (confirm the coin-removal call in pf2e 8.5; fall back to deleting coin treasure items); notification and card as in Global Constraints.
- [x] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts/loot-to-stash.mjs tests/loot-to-stash.test.mjs && git commit -m "#1067: GM-side loot-to-stash transfer"`

### Task 2: Relay action and permissions

**Files:**
- Modify: `scripts/dungeon-remote.mjs` (`DUNGEON_ACTIONS`: add `lootToStash: (args) => lootCorpseToStash(args.actorUuid)`), `scripts/dungeon-permissions.mjs` (`WIDENED_ACTIONS` add `"lootToStash"` with a comment citing #1067)
- Test: `tests/dungeon-permissions.test.mjs`

**Interfaces:**
- Consumes: `lootCorpseToStash` (Task 1); `requestDungeonAction(actionName, args)` (the client sender at `dungeon-remote.mjs` ~line 108; read its exact signature before use).
- Produces: relay action `lootToStash` with args `{ sceneId, actorUuid }`.

- [x] **Step 1: Write failing tests**: `isAuthorizedRequest("lootToStash", userId, activeRun, { ownsPartyCharacter: true })` is true; false with no run, a completed run, or `ownsPartyCharacter: false` for a non-host; `canUserSendWidenedAction("lootToStash", ...)` follows the same rule; `WIDENED_ACTIONS.has("lootToStash")`.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-permissions.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the two one-line additions and the import.
- [x] **Step 4: Run** the same test plus `npx vitest run tests/loot-to-stash.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git commit -am "#1067: relay the loot-to-stash action"`

### Task 3: Button on the loot sheet

**Files:**
- Modify: `scripts/loot-to-stash.mjs` (add `renderLootStashButton`), `scripts/module.mjs` (hook registration), `lang/en.json`
- Test: `tests/loot-to-stash.test.mjs`

**Interfaces:**
- Consumes: `isLootableCorpseActor`, `corpseHasLoot`, `requestDungeonAction`.
- Produces: `renderLootStashButton(sheet, html): void` — inserts a `<button type="button" data-action="loot-to-stash">` with `game.i18n.localize("PF2EDC.Encounter.LootToStashButton")` into the sheet header/content when `sheet.actor` qualifies and `corpseHasLoot`; on click: GM calls `lootCorpseToStash(actor.uuid)` directly, a non-GM calls `requestDungeonAction("lootToStash", { sceneId, actorUuid })`; the button is disabled while the request is in flight.

- [ ] **Step 1: Write failing tests** with a jsdom-free DOM stub as used by other render-hook tests (look at how `tests/` tests `bindAiActionLogCardLink` for the idiom): button added for a qualifying corpse sheet; not added for a chest, a character, or an empty corpse; a click as GM calls `lootCorpseToStash` once; a click as non-GM sends `requestDungeonAction("lootToStash", ...)` and not the direct call.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Find the loot sheet's render hook for the installed pf2e 8.5 in `<pf2e install>/pf2e.mjs` or by `console.log(Hooks.events)` style lookup in a test world (the spec leaves the hook name to the builder; typical: `renderLootActorSheetPF2e` / `renderActorSheetPF2e`, filter on `sheet.actor.type === "loot"`) and register it in `module.mjs` beside other `Hooks.on("render...")` calls. Add the two lang strings.
- [ ] **Step 4: Run** `npx vitest run tests/loot-to-stash.test.mjs tests/dungeon-permissions.test.mjs` then `npm test` — Expected: PASS.
- [ ] **Step 5: Docs and version.** Run `update-architecture-docs`; bump `module.json` (patch).
- [ ] **Step 6: Commit** `git add -A scripts tests lang docs module.json && git commit -m "#1067: Loot to Stash button on corpse loot sheets"`, open the PR, automerge with explicit `--subject/--body` (no closing keyword) and move #1067 to `verification` (needs a live playtest as a non-GM player on a dungeon-run corpse; confirm the button, the stash, the chat card, and #902's cleanup if it has merged).

## Self-review notes

Spec coverage: button gating (T1 predicates, T3), action and card and notification (T1), per-item taking untouched (no sheet changes beyond a button), GM relay for non-owners (T2), empty hidden (T3), errors and double press (T1). Chose to reuse the existing widened dungeon-action relay instead of a new socket message, so authorization (active run, party-character owner) comes for free.
