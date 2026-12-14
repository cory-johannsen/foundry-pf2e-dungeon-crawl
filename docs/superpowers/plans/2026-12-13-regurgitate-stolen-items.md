# Regurgitate Stolen Items by Interact Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can make a Nalfeshnee regurgitate chosen items from its Claim Wealth store, each into its hand or onto the ground, from a token HUD button; in combat it costs the demon 1 action.

**Architecture:** `scripts/stolen-items.mjs` (#1979) gains `releaseSelected(actor, token, selections, deps)`, a partial sibling of `releaseStolenItems` that removes only the chosen entries from the `stolenItems` record; the death and teleport paths are untouched. A GM-only `renderTokenHUD` button, built on `handleSwallowCorpseHud` (`scripts/combat-leaves-4.mjs` ~3123), opens a `DialogV2` list; the in-combat action cost goes through `getAgentTurnState`/`setAgentTurnState` (`scripts/combat-leaves-2.mjs` ~1427, ~1464).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-regurgitate-stolen-items-design.md` (#2354); builds on `docs/superpowers/plans/2026-12-12-claim-wealth.md` (#1979).

## Global Constraints

- Selection: `selections = [{ itemId: <record entry's item._id>, to: "hand" | "ground" }]`. The record entry is `{ item, contents, from, claimedAt }` (`claimItems`); an `itemId` that is not in the record is skipped with a note. Chosen entries are removed from `stolenItems`, the rest stay (the flag is rewritten to the remaining entries, or unset when none remain).
- Ground: one `loot` actor "<name>'s vomit" holding the chosen ground entries' item data and contents unchanged (the same builder `releaseStolenItems` uses; ownership default 3) with a token on the demon's square. The actor and token are made before the record is touched, so a failed creation leaves the record intact (`releaseStolenItems`'s all-or-nothing rule).
- Hand: the item and its contents are created on the demon's actor (`actor.createEmbeddedDocuments("Item", data, { keepId: true })`, so a container keeps its contents' `containerId`); an item that can be held (a weapon, shield or held equipment) gets `system.equipped = { carryType: "held", handsHeld: handsOf(item) }` when `handFree(actor)` is true and enough hands remain (a two-handed item needs both free), else it goes to the ground with a note in the card; an item that cannot be held is added as carried (its stored `equipped`).
- Cost: in combat (`isModuleCombat(combat)` with the demon as the current combatant) it spends 1 action from `getAgentTurnState(combat, combatant.id).actionsRemaining` through `setAgentTurnState`, and is refused with a notice (nothing released, nothing spent) when `actionsRemaining < 1`. Out of combat, or on another creature's turn in combat, it is free (the text's Interact is the demon's own action only on its turn). One Interact releases any number of items.
- Shown only to the GM (`game.user.isGM`) and only when the token's actor has a non-empty `stolenItems` record. "Regurgitate all" ticks every row.
- The AI never regurgitates (no candidate is added); death and teleport still release everything through `releaseStolenItems`, unchanged.
- Card: one chat line names the demon, each item released and where it went (ground, hand, or ground because no hand was free); a GM whisper repeats the sources, as `announceRelease` does.
- Foundry 14 only. `scripts/` and `lang/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2354, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| stolen record | n/a | `actor.getFlag(MODULE_ID, "stolenItems")` an Array of `{ item: <toObject() data>, contents: [data], from: { actorId, tokenId, name }, claimedAt }` (`readRecord`, `stolen-items.mjs` ~131); item data keeps `_id`, `system.containerId` |
| held state | `system.equipped { carryType, handsHeld, inSlot, invested }` | the same object on the prepared item; `handFree(actor)` (`dropped-weapon.mjs` ~188) sums `handsHeld` of items with `carryType === "held"` and is true under 2; `handsOf(weapon)` (`firearm-state.mjs` ~86) reads `system.usage.value` |
| hands needed | n/a | weapon `system.usage.value` `"held-in-one-hand"` or `"held-in-two-hands"` (`handsOf`); equipment `usage` likewise |
| turn state | n/a | `getAgentTurnState(combat, combatantId)` `{ actionsRemaining, mapIncrement, ... }` for the current turn, `setAgentTurnState(combat, combatantId, turnState)` writes it |
| token HUD | n/a | `Hooks.on("renderTokenHUD", (app, element))`, `app.object.document` the token document, `element` an HTMLElement or jQuery (`handleSwallowCorpseHud`'s `element?.[0]` fallback) |
| ground loot | n/a | `Actor.createDocuments([{ type: "loot", items, ownership: { default: 3 }, prototypeToken: { actorLink: true } }])` then `scene.createEmbeddedDocuments("Token", ...)`, as `releaseStolenItems` does |

Type branches: hand vs ground per row; a holdable vs non-holdable item; one hand free vs two vs none; a container with contents; one vs several selected; in combat on the demon's turn with and without actions, on another turn, and out of combat; a record entry whose id is gone.

## Review Focus

- A container regurgitated into hand or onto the ground keeps all its contents with their `containerId`s (Task 1).
- Unchosen entries stay in `stolenItems` after a partial release, and a failed ground creation leaves the whole record intact (Task 1).
- Into-hand with no free hand goes to the ground with a note, not lost (Task 1).
- In combat with no action left nothing is released and nothing is spent; out of combat it is free (Task 2).
- A player user and a demon with no stolen items never see the button (Task 2).
- Death and teleport still release everything exactly as before (Task 1).

## Planner findings

- **Both helpers the spec needs already exist.** `handFree(actor)` and the token HUD pattern (`handleSwallowCorpseHud`) are in the module; the plan reuses both and does not wait for #2321's HUD (its button uses a different `data-action`, so the two buttons coexist; no ordering dependency, only a note for the dispatcher not to run them in one worker batch because both register a `renderTokenHUD` handler near `module.mjs` ~1241).
- **The record has no ids of its own.** Entries are keyed by the stored item's `_id` (preserved by `toObject()`); `releaseSelected` matches on it.
- **`releaseStolenItems` stays whole.** Rather than add a mode flag to it, the plan factors its actor-and-token builder into a private helper both functions call, so the death and teleport behaviour is not touched (Task 1 keeps its tests green).
- **The 1-action cost.** The text says the demon can "Interact to regurgitate", which is the demon's own action on its own turn; the plan charges it only then. A GM triggering it on another creature's turn, or out of combat, is free (the spec's "outside combat it is free"; the other-turn case is the plan's reading, flagged below).
- **The dialog** uses `DialogV2.prompt` as `promptCurseCounteract` does (`combat-primitives.mjs` ~2819); no new UI framework.

---

### Task 1: The partial release

**Files:**
- Modify: `scripts/stolen-items.mjs` (private `buildVomitToken(actor, token, items, at)` factored out of `releaseStolenItems`; new `releaseSelected`, `handsNeeded(itemData)`, `canHold(itemData)`)
- Test: `tests/stolen-items-regurgitate.test.mjs` (new), `tests/stolen-items-release.test.mjs` (neighbour, must stay green), `tests/stolen-items.test.mjs`

**Interfaces:**
- Produces: `releaseSelected(actor, token, selections, { handFreeFn = handFree, createOnActor, now } = {}) => Promise<{ ground: string[], hand: string[], fellToGround: string[], skipped: string[], tokenId: string | null, error?: string }>` (names; never throws); `canHold(itemData)` true for a weapon or shield or equipment whose `system.usage.value` starts with `"held"`; `handsNeeded(itemData)` 1 or 2.

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch Nalfeshnee with a `stolenItems` record print one entry's `item._id`, a container's `contents[].system.containerId`, and `handFree(actor)`; record on the ticket. _Unverified (2026-12-13): the live world has no Nalfeshnee and no `stolenItems` record. Read-only substitute: live weapon/shield/equipment `system.equipped` (`{ carryType, invested?, handsHeld? }`; the stored source has no `handsHeld` unless held) and `system.usage` (`{ type, hands, value }` prepared; shields derive `held-in-one-hand`, the stored shield has no `usage`) were read from real actors._
- [x] **Step 2: Write the failing tests.** Releasing two of three entries leaves exactly the third in the flag; releasing the last unsets the flag; ground entries become one loot actor with the stored data unchanged (ids, `containerId`s) and a token on the demon's square; hand entries are created on the actor with `keepId`, a holdable one with a free hand gets `carryType: "held"` and the right `handsHeld`, one with no free hand (or a two-hander with one hand free) falls to the ground and is named in `fellToGround`; a non-holdable item is added carried; a container keeps its contents; an unknown id is `skipped`; a failed loot-actor creation leaves the record intact and returns `error`; a failed hand creation leaves that entry in the record; death and teleport (`releaseStolenItems`) behave as before. Fixtures carry the live `equipped` object and an Array record beside plain shapes. Run `npx vitest run tests/stolen-items-regurgitate.test.mjs`: FAIL.
- [x] **Step 3: Implement** the helper extraction and `releaseSelected` (ground first, then hand, then the one flag rewrite; every step best-effort and reported).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/stolen-items-regurgitate.test.mjs tests/stolen-items-release.test.mjs tests/stolen-items.test.mjs tests/dungeon-combat.claim-wealth-wiring.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2354): release chosen stolen items by Interact`.

---

### Task 2: The HUD button, the cost, the card and the version

**Files:**
- Create: `scripts/regurgitate-hud.mjs` (`handleRegurgitateHud(app, element, overrides)`, `runRegurgitate(combat, combatant | token, deps)`, `spendInteract(combat, combatant)`)
- Modify: `scripts/module.mjs` (register `renderTokenHUD` beside the existing HUD hooks ~1241), `lang/en.json` (button, dialog and notice text), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/regurgitate-hud.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `handleRegurgitateHud(app, element, overrides = {})` (GM only; removes any earlier button with `data-action="pf2edc-regurgitate"`; adds one `control-icon` button only when the token's actor has a non-empty `stolenItems` record; `overrides.run` is the test seam); `runRegurgitate(...) => Promise<{ performed, reason? }>` (opens the `DialogV2.prompt` list: a checkbox and a hand/ground choice per row and a "Regurgitate all" shortcut; applies `releaseSelected`; posts the card); `spendInteract(combat, combatant) => Promise<boolean>` (false when the current combatant is the demon and `actionsRemaining < 1`; true with the state written when it had one; true with no write when it is not the demon's turn or there is no combat).

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch scene confirm `renderTokenHUD` passes `(app, element)` with `app.object.document` the token and that a button appended to `.col.right` shows beside the others; record on the ticket. _Unverified (2026-12-13): no scratch token HUD was opened; the handler follows the current `handleSwallowCorpseHud` / `handleAiControlHud` registration (`element` HTMLElement, `element?.[0]` jQuery fallback, `.col.right`)._
- [x] **Step 2: Write the failing tests.** The button appears for the GM on a token whose actor has stolen items and not for a player user, not with an empty record, not without the flag; re-render does not duplicate it; `spendInteract` in combat on the demon's turn with 2 actions leaves 1, with 0 refuses (nothing released, nothing spent, a notice), on another creature's turn or out of combat spends nothing; "regurgitate all" selects every row; the card names the demon, each item and where it went; two items with one free hand put the second on the ground with the note. Fixtures use the live shapes. Run: FAIL.
- [x] **Step 3: Implement** the module, the hook registration and the lang strings.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/regurgitate-hud.test.mjs tests/stolen-items-regurgitate.test.mjs tests/module-manifests.test.mjs` plus the HUD neighbour (`ls tests | grep -i "swallow.*hud\|hud"`). PASS; one run of every touched file before the PR.
- [x] **Step 5: Refresh `docs/architecture.md`** (new `scripts/regurgitate-hud.mjs` and its imports) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 6 (live gate, worker, owner-confirmed for any Foundry write):** a Nalfeshnee holding stolen items: regurgitate one onto the ground and one into hand from the HUD; the loot token and the held item appear, the record keeps the rest, the action is spent on its turn; record on the ticket. _Skipped: a live Foundry write; not run._
- [x] **Step 7: Commit** `feat(#2354): regurgitate stolen items from the token HUD`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2354, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/regurgitate-hud.mjs` importing `stolen-items.mjs`, `combat-leaves-2.mjs` (turn state) and `module.mjs`; Task 2 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `lang/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Nalfeshnee with stolen items shows the button to the GM only; regurgitating chosen items puts them on the ground (a loot token with unchanged data) or in hand (equipped when a hand is free), a container keeps its contents, unchosen items stay stored, the demon spends 1 action on its turn and the control refuses with none left; death still vomits everything.
- **Owner-review points:** (1) the AI never regurgitates (the spec's call); (2) the 1-action cost applies only on the demon's own turn, and is free out of combat or on another turn (the plan's reading of the spec); (3) an item that cannot be held, or has no free hand, goes to the ground or is carried with a note.
