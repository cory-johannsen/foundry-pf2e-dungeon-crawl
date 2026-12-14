# Arcane Consumption on an Unattended Magic Item Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Hexmoth and Hexworm's Arcane Consumption can also target a magical item lying unattended next to them: a successful counteract strips the item's `magical` trait for 1 round and heals the creature 2d8.

**Architecture:** A pure module `scripts/arcane-consumption-item.mjs` finds the adjacent loot tokens' magical items, picks the highest-level one, computes the counteract numbers and the trait strip/restore patches. The existing `consumeMagic` step (`scripts/npc-prose-execute.mjs` `runConsumeMagic`, offered by `scripts/npc-prose-abilities.mjs` ~262) gains a second candidate kind (`mode: "item"`); the restore runs from a hook set modelled on `registerHazardBuffHooks` (`scripts/hazard-buffs.mjs`). No new reviewed entry: both #1956 entries keep their `descriptionHash` pins.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-arcane-consumption-item-design.md` (#2334); builds on `docs/superpowers/plans/2026-12-12-counteracting-abilities.md` (#1956).

## Global Constraints

- Description-hash pins unchanged: Hexmoth `0b960b3276c0e1` (`arcane-consumption|hexmoth`, +16), Hexworm `1d8aaefa754361` (`arcane-consumption|hexworm`, +11); a changed text still disables the entry. Only each entry's `limitations`/`summary` strings change.
- Check: `rollCounteract({ modifier: step.modifier, dc, counteractorRank: npcCounteractRank(combatant.actor), targetRank, rng })` via `rollRecorded` (`scripts/npc-counteract-targets.mjs`). `targetRank = counteractRank({ level: item.level })` (level halved, rounded up). `dc = simpleDcForLevel(item.level)` (`scripts/skill-challenge-mechanics.mjs` ~77; the spec's "standard DC for the item's level", GM Core's DC-by-level table).
- On a counteract success: the item's `system.traits.value` loses `"magical"` for 1 round and the creature heals `step.heal` (2d8, capped at max HP, `healSelf`). On a failure nothing changes and the action is spent. Only the trait changes; runes and effects are untouched.
- Restore: flag `flags.pf2e-dungeon-crawl.mundaneItem = { originalTraits: [...], restoreAtWorldTime: <worldTime + 6> }` on the item. Restored by the first of: `updateWorldTime` reaching `restoreAtWorldTime`, the combat's round changing (`updateCombat` with `changes.round`), or `deleteCombat`. Active GM only. Restoring writes `originalTraits` back and unsets the flag. A second use on an item already mundane is not offered.
- Offered only when: the creature has taken damage (`hp.value < hp.max`), no recorded effect is in range (`adjacentRecordedEffects` empty), and a magical item lies on an adjacent loot token (Chebyshev distance ≤ 1 square, as `nearbyDroppedTokens`). One candidate (the highest-level magical item; ties by name), never one per item.
- Foundry 14 only. `scripts/` and `data/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2334, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| item traits | `system.traits.value` Array of strings | `item.system.traits.value` is the same Array on the prepared item; `item.traits` is a `Set` built from it (`pf2e.mjs` ~33410: `new Set(this.system.traits?.value)`). Read by `item.traits.has("magical")`, written only through `system.traits.value` (an Array) |
| item level | `system.level.value` | `item.level` (physical items: `system.level.value`); Task 1 Step 1 prints it live |
| loot token actor | n/a | `token.actor.type === "loot"`; `token.actor.items` is a Foundry Collection (`Array.from(...)`, the `listOf` pattern); corpse loot, room props (`room-feature-tokens.mjs`) and dropped weapons (`dropped-weapon.mjs`) are all `type: "loot"` actors |
| creature HP | n/a | `actor.system.attributes.hp.{value,max}` finite numbers (the `healSelf` read) |
| world time | n/a | `game.time.worldTime` number of seconds; `updateWorldTime(newTime)` as `hazard-buffs.mjs` handles it |
| combat round | n/a | `combat.round`; `updateCombat` `changes.round` |

Type branches: Set vs Array traits (both fixtures); a loot actor with no items, only mundane items, an item already mundane (flag present); an item with no `level` (treated as level 0); a token on another scene or beyond adjacency; both pack entries (+16, +11).

## Corrections found while implementing (#2334, PR)

- The candidate is `mode: "on"` plus two new fields `lootTokenId` and `itemRefId`, not `mode: "item"`: `executeNpcProseCandidate` treats any mode other than `"on"` as a toggle-off. `runConsumeMagic` branches on `candidate.itemRefId`.
- A fifth file: `scripts/agent-candidates.mjs` (`NPC_SELF_TARGET_FIELDS` gains `lootTokenId` and `itemRefId`, and the candidate id gains an `:item:<token>:<item>` suffix), or `buildNpcSelfCandidates` drops the candidate.
- The finder `adjacentMagicalItem` and the offer gate `consumableItemRow` live in the new `scripts/arcane-consumption-item.mjs`, not `combat-leaves-2.mjs`; `nearbyDroppedTokens` handles only dropped weapons, so adjacency uses `footprintGapSquares` and `REACH_EPSILON` from `combat-primitives.mjs`.
- Dispatcher rulings (RAW): the 2d8 heal applies on every counteract outcome for both halves (the text's heal sentence has no "on a success"), the effect removal and the item strip stay success-only; the item DC is GM-adjudicated in RAW, so the level-based reading is stated in the entries' `limitations`; "for 1 round" = 6 seconds of world time (a round is 6 seconds), the round change or the combat ending, whichever comes first.

## Review Focus

- A magical item whose counteract rank exceeds the creature's rank by too much fails on a success degree (rank rules from `counteractOutcome`), and a critical failure never strips (Task 1).
- The trait comes back exactly once: on world time, on the round change or when the combat ends, and never twice or after a GM already restored it by hand (Task 2).
- An item stripped and then picked up, looted or deleted before the restore does not throw the sweep (Task 2).
- The item half is never offered at full HP, with an effect in range or on an already-mundane item (Task 1).
- Two Hexmoths targeting one item: the second sees it mundane and is not offered it (Task 1).

## Planner findings

- **Spec drift, none material.** Everything the spec names exists: `rollCounteract`, `counteractRank`, `simpleDcForLevel`, `nearbyDroppedTokens`'s adjacency test, and the sweep hook pattern of `registerHazardBuffHooks` (module.mjs ~1476).
- **"1 round" has two clocks.** The AI's combat advances rounds, and the world clock may not move 6 seconds per round on every table, so the restore triggers on world time OR the round change OR the combat's deletion (the first to fire), as Catchy Slogan's buff does. That is the owner-review point below.
- **Loot tokens are type `loot` actors** across corpses, props and dropped weapons, so one finder covers all three; `isLootableCorpseActor` is not needed (a prop or dropped weapon is also a valid target).
- **No code reads the `magical` trait of an owned item today**, so nothing downstream changes while an item is mundane, as the spec says.

---

### Task 1: The item target and the check

**Files:**
- Create: `scripts/arcane-consumption-item.mjs` (pure: `magicalItemsOn(lootActor)`, `pickMagicalItem(rows)`, `itemCounteractNumbers(item)`, `stripPatch(item, worldTime)`, `restorePatch(item)`, `isMundaneNow(item)`)
- Modify: `scripts/combat-leaves-2.mjs` (beside `adjacentRecordedEffects` ~3124: `adjacentMagicalItem(combat, combatant)`), `scripts/npc-prose-abilities.mjs` (~262: the item candidate), `scripts/npc-prose-execute.mjs` (`runConsumeMagic`: the item branch), `data/npc-prose-abilities.json` (both entries' `limitations` and `summary`; hashes untouched)
- Test: `tests/arcane-consumption-item.test.mjs` (new), `tests/npc-prose-abilities.test.mjs` and `tests/npc-prose-execute.test.mjs` (extend), plus the #1956 neighbours (`ls tests | grep -i "consume\|counteract"`)

**Interfaces:**
- Produces: `magicalItemsOn(lootActor) => item[]` (items with `item.traits.has("magical")` and no active `mundaneItem` flag, from an Array or Collection); `pickMagicalItem(rows: [{ token, item }]) => { token, item } | null` (highest `item.level`, ties by name); `itemCounteractNumbers(item) => { dc: number, rank: number }`; `stripPatch(item, worldTime) => { "system.traits.value": string[], [flag path]: { originalTraits, restoreAtWorldTime } }`; `restorePatch(item) => { "system.traits.value": string[], "flags.pf2e-dungeon-crawl.-=mundaneItem": null }`; `adjacentMagicalItem(combat, combatant) => { token, item, holderName } | null`. Candidate: `{ type: "npcSelf", family: "prose", mode: "item", tokenId, itemRefId, ... }` with the same `entryKey`.
- Consumes: `rollRecorded`, `npcCounteractRank` (`npc-counteract-targets.mjs`), `counteractRank`, `simpleDcForLevel`, `healSelf`.

- [x] **Step 1 (live gate, worker, read-only; PARTIAL: the world has no loot token holding items, so the loot actor type and its `items` Collection are unverified live; a magical item on a world character actor was read: `item.traits` is a Set, `system.traits.value` an Array, `item.level` 2):** on a scratch world with a loot token holding a magical item, print `item.system.traits.value` (Array?), `item.traits` (Set?), `item.level`, `token.actor.type` and `Array.from(token.actor.items).length`; record on the ticket.
- [x] **Step 2: Write the failing tests.** `magicalItemsOn` returns magical items only, from both an Array and a Collection-shaped `items`, skipping one with the flag; `pickMagicalItem` takes the highest level and breaks ties by name, `null` when empty; `itemCounteractNumbers` for level 0, 1, 7, 8 gives rank 0, 1, 4, 4 and DC 14, 15, 23, 24; `stripPatch` removes only `"magical"`, keeps the other traits in order and records the originals and `restoreAtWorldTime = worldTime + 6`; the candidate is offered only at `hp.value < hp.max`, with no effect in range and a magical item adjacent (no offer at full HP, with an effect in range, on an already-mundane item, beyond 1 square); `runConsumeMagic` item branch: success (forced rng) strips the trait, writes the flag and heals `2d8` capped at max HP; failure and critical failure change nothing and still report the roll; a stale candidate (item gone, trait already gone) throws "that item is gone" with no write. Fixtures: the live Array/Set shape, the Collection `items`, a hand-written plain shape. Run `npx vitest run tests/arcane-consumption-item.test.mjs`: FAIL.
- [x] **Step 3: Implement** the pure module and the finder (reusing `squaresBetween`/the adjacency test of `nearbyDroppedTokens`; export it if it is private), the `mode: "item"` candidate in `npc-prose-abilities.mjs` (after the effect rows, only when `rows` is empty), and the item branch in `runConsumeMagic` (re-read live, `deps.stripMagicalItem(item, patch)` as the one write; the card names the item, the roll and HP gained, and "mundane until round N").
- [x] **Step 4: Update the two entries' `limitations`/`summary`** (drop "not modeled (#2334)" and add the item clause); confirm both `descriptionHash` pins and the audit test still pass.
- [x] **Step 5: Run to verify they pass:** `npx vitest run tests/arcane-consumption-item.test.mjs tests/npc-prose-abilities.test.mjs tests/npc-prose-execute.test.mjs` and the #1956 neighbours. PASS.
- [x] **Step 6: Commit** `feat(#2334): Arcane Consumption on an unattended magic item (check and strip)`.

---

### Task 2: The restore, architecture and the live check

**Files:**
- Create: `scripts/mundane-item-restore.mjs` (`sweepMundaneItems(scenes, now, { force })`, `registerMundaneItemHooks(Hooks, isActiveGM, { scenes })`)
- Modify: `scripts/module.mjs` (register beside `registerHazardBuffHooks` ~1476), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/mundane-item-restore.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 (`restorePatch`, the `mundaneItem` flag).
- Produces: `sweepMundaneItems(scenes, newTime, { force = false })` walks every loot-token actor's items on the given scenes, restores each whose `restoreAtWorldTime <= newTime` (or all when `force`) and returns the restored count; never throws (a deleted item or token is skipped, a failed write is warned).

- [x] **Step 1: Write the failing tests:** an item whose time has come gets `originalTraits` back and the flag removed; one not yet due is left; `force` restores all (the `deleteCombat` path); the `updateCombat` round change restores; a second sweep restores nothing (no double write); a missing item or actor does not throw; a non-active-GM client does nothing; the restore writes `originalTraits` exactly as recorded. Run: FAIL.
- [x] **Step 2: Implement** the sweep and the hook registration as `registerHazardBuffHooks` does (`updateWorldTime`, `updateCombat` on `changes.round`, `deleteCombat` with `force`), and register it in `module.mjs`.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/mundane-item-restore.test.mjs tests/arcane-consumption-item.test.mjs` PASS; then one full targeted batch with the neighbours (`ls tests | grep -i "hazard-buff\|prose"`).
- [x] **Step 4 (done): Refresh `docs/architecture.md`** (two new `scripts/` files and the imports) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [x] **Step 5: Commit** `feat(#2334): restore a stripped item's magical trait after 1 round`. (PR NOT opened by this worker: dispatcher) Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2334, stays open").

---

## Gate

- **Architecture impact:** two new `scripts/` files (`arcane-consumption-item.mjs`, `mundane-item-restore.mjs`) and one new import in `module.mjs`; Task 2 Step 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** put a magical item on a loot token next to a hurt Hexmoth with no effect in range; its Arcane Consumption offers the item half; on a success the item loses `magical` and the Hexmoth heals; after one round (or the combat ending) the trait is back; at full HP, or with an effect in range, the item half is not offered.
- **Owner-review points:** (1) the DC is the standard DC for the item's level (the spec's call); (2) "1 round" restores on world time, the round change or the combat ending, whichever comes first; (3) the AI prefers the effect half (the spec's call).
