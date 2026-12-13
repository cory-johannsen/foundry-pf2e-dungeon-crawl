# Claim Wealth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Nalfeshnee can use Claim Wealth (1 action): every unattended item within its reach that carries an unexpired `lightOfAvarice` flag from this demon moves off its loot actor into a `stolenItems` record on the nalfeshnee; when the nalfeshnee dies or is teleported, a handler drops every stored item, unchanged, as a loot token on its square.

**Architecture:** One hash-pinned entry in `data/npc-prose-abilities.json` with a new op `claimWealth`. A new leaf module `scripts/stolen-items.mjs` holds the flag reading, the claim and the vomit; `module.mjs` registers the death hook and the teleport call sites call the same release function.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-claim-wealth-design.md`; builds on #1051 (`collectUnattendedMetalItems`, loot-token scan), #172 (corpse loot actors), #1421 (`handleSwallowCombatantGone`, the defeat-hook precedent).

## Global Constraints

- Entry `claim-wealth|nalfeshnee`: name `Claim Wealth`, `descriptionHash` `0ecc70724abe1b` (pf2e 8.7.2 Nalfeshnee), cost 1; the item's traits are `divine`, `extradimensional`, `teleportation` (no `attack`/`manipulate`). A changed text drops the entry.
- The glow flag, set by a GM by hand (Light of Avarice's own spec #2353 sets it later): `item.flags["pf2e-dungeon-crawl"].lightOfAvarice = { sourceTokenId, expiresAtWorldTime }`. Honoured only when `sourceTokenId` is the claiming nalfeshnee's token id and `expiresAtWorldTime` is greater than `game.time.worldTime`; an expired or another demon's flag is ignored.
- Claimable: physical items on a `loot`-type actor whose token is on the scene within the demon's reach (15 ft: its Jaws and Claw carry `reach-15`; the plan reads the greatest `reach-N` trait of its strikes, default 5), never an item a creature holds or wears.
- Release: death, or a teleportation effect; an unseen teleport is a GM note (owner-review). Left out and filed by the reporter: #2353 Light of Avarice, #2354 regurgitate by Interact, #2355 vomit on consuming an extradimensional space.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1979, stays open".

## Live shape of the fields read

Checked from `scripts/strike-equipment-riders.mjs`, `scripts/dungeon-combat.mjs` (#172) and the pack; Task 1 Step 1 is the worker's live confirmation.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| loot actor items | `items` array in the pack JSON | `actor.items` an embedded Collection: read `Array.from(actor.items)`; physical types via the module's `PHYSICAL_TYPES`; `item.toObject()` gives the data to store |
| item flag | n/a | `item.flags["pf2e-dungeon-crawl"].lightOfAvarice` a plain object (`item.getFlag` returns the same); `expiresAtWorldTime` a number compared with `game.time.worldTime` |
| held / worn | `system.equipped { carryType, handsHeld, inSlot }` | a loot actor's items have `system.equipped.carryType` `"stowed"` or `"dropped"`; an item on a creature token's actor is attended (only `type: "loot"` actors are scanned, as #1051) |
| containers | `system.containerId` string or null | an item inside a container carries the container's id; the container moves with its contents (stored together, restored together) |
| scene tokens | n/a | `scene.tokens` a collection of TokenDocuments: `Array.from(scene.tokens)`; `token.actor.type` is `"loot"` for corpse and loot tokens; the module's room-feature props are loot actors too and are excluded by their `roomFeatureKind` and `webFeature` flags |
| stolen record | n/a | `actor.flags["pf2e-dungeon-crawl"].stolenItems` an Array of `{ item (the toObject data), from { actorId, tokenId, name }, claimedAt }` |
| reach | `system.traits.value` of each melee item contains `reach-15` | read `Array.from(actor.itemTypes.melee)` (an Array on a live actor), parse the `reach-N` traits (a Set-like `traits` on the item: use `item.system.traits.value`, an Array) |

Type branches: a flag present, expired, from another token, or absent; an item inside a container or loose; a loot actor with room-feature flags or without; a defeated or teleported creature with an empty or full `stolenItems`. Each appears in the tests.

## Review Focus

- A flag that is expired, set by another demon's token, or missing is never claimed (Task 1).
- An item held or worn (an item on a creature's actor) is never claimed; only loot actors on the scene are scanned (Task 1).
- A container is claimed with its contents and restored with them (Task 1, Task 3).
- The claim is all-or-nothing per item: a failed removal leaves the item on the loot actor and out of the record (Task 1).
- Nothing is offered with no flagged item in reach; nothing is offered twice for an item already claimed (Task 2).
- The release drops every stored item with its data unchanged, once; a second call with an empty record does nothing (Task 3).
- A death in an encounter scene and one in a dungeon room both drop the items (Task 3).

## Planner findings

- **The scan exists for metal items only.** `collectUnattendedMetalItems` filters on `isMetal`; Task 1 adds a sibling `collectFlaggedItems` in the new file that reuses the same token scan and reach measure rather than widening #1051's function.
- **A corpse is a loot actor** (#172): the dropped items become a second loot token on the nalfeshnee's square, stacked with its own corpse token. Players open either.
- **Death seam:** `Hooks.on("updateCombatant")` with `changes.defeated === true`, GM only, the #983 and #1421 precedent (`module.mjs:1371`). A deleted token or combatant is not a death and releases nothing (the items stay recorded; a GM note says so).
- **Teleport seam is narrow.** Normal AI moves use `token.move({ action: "displace" })`, so a generic "teleport:true" update hook would fire on every stride. The module has no general teleportation-effect model; the sites that move a creature by an effect are `placeReturningToken` (dungeon-combat.mjs ~28166) and the module's other scripted placements. Task 3 inventories every `{ teleport: true }` and `displace` site by grep, lists which are a teleportation effect on a creature (a return from banishment, a forced move) and calls `releaseStolenItems` from those only; an unseen teleport is a GM note on the claim card (owner-review).
- **Reach.** The spec says "within reach"; the nalfeshnee's strikes have reach 15 ft, so claim range is 3 squares, read from the actor.
- **Spec drift:** none; the extradimensional space is the module's `stolenItems` record, with no new actor.

---

### Task 1: Flagged items and the claim

**Files:**
- Create: `scripts/stolen-items.mjs`
- Test: `tests/stolen-items.test.mjs` (new)

**Interfaces:**
- Produces: `readLightOfAvarice(item, { sourceTokenId, now }) => boolean` (true only for an object flag whose `sourceTokenId` matches and `expiresAtWorldTime > now`); `collectFlaggedItems(combat, combatant, { reachSquares, now, gridSize }) => Array<{ lootActor, tokenId, item }>` (scans `loot`-type tokens on `combat.scene` within `reachSquares` as `collectUnattendedMetalItems` does, skipping room-feature and web props, returning flagged physical items; a container is returned once with its `contents`); `readReachFeet(actor) => number` (greatest `reach-N` on its melee items, default 5); `claimItems(actor, entries) => Promise<{ claimed: string[], failed: string[] }>` (for each entry: append `{ item: item.toObject(), contents?, from: { actorId, tokenId, name }, claimedAt }` to `stolenItems`, then delete the item and its contents from the loot actor; on a deletion error remove that record again and report it in `failed`; never throws).

- [x] **Step 1 (live check, worker):** read-only: on a live corpse token print `token.actor.type`, `Array.from(actor.items).map((i) => [i.type, i.system.equipped?.carryType, i.system.containerId])` and a nalfeshnee's melee `system.traits.value`; record on the ticket.
- [x] **Step 2: Write the failing tests.** Flag: unexpired and matching passes; expired, another token, missing and a non-object fail. Collect: a flagged item on a loot token 2 squares away is returned with `reachSquares` 3 and not with 1; an item on a creature token's actor, a room-feature loot prop and a web prop are skipped; a flagged container returns once with its contents. Reach: `reach-15` melee gives 15; none gives 5. Claim: the item data lands in the record with its source and the loot actor loses it (and a container's contents); a deletion that throws leaves the loot actor intact, adds nothing to the record and reports `failed`; a second claim appends rather than replaces. Fixtures: the compendium shape (`items` array of plain objects) and the live shape (a Collection-like `items`, flags on `item.flags`).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/stolen-items.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1979): flagged items and the claim`.

---

### Task 2: The op and the entry

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_OPS`: `claimWealth`), `scripts/npc-prose-execute.mjs` (`runStep` case), `scripts/npc-prose-abilities.mjs` (candidate), `scripts/dungeon-combat.mjs` (`proseDeps`: `flaggedItemsInReach(combat, combatant)`, `claimItems`), `data/npc-prose-abilities.json` (entry)
- Test: `tests/npc-prose-claim-wealth.test.mjs` (new), `tests/npc-prose-table.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: step `{ op: "claimWealth" }`; entry `{ key: "claim-wealth|nalfeshnee", name: "Claim Wealth", source, cost: 1, requirements: [], steps: [{ op: "claimWealth" }], limitations: ["the glow is a GM-set item flag until #2353; regurgitating by Interact and vomiting on consuming an extradimensional space are not modelled (#2354, #2355)"], summary, reviewer, fixture: { name: "Claim Wealth", cost: 1, descriptionHash: "0ecc70724abe1b" } }`; the candidate is offered only when `deps.flaggedItemsInReach(...)` is non-empty and carries the count; the executor re-reads the items live, claims them, and the card reads "claims N items: <names>" plus a GM whisper naming the loot actors they came from; zero items found at execution returns `{ performed: false }` before any spend.

- [x] **Step 1: Write the failing tests.** Offered with one flagged item in reach; not offered with none, with an expired flag, another demon's flag, an item on a creature's actor, or beyond reach; executing claims all flagged items in reach and the loot actors lose them; a failed item is named in the card and left in place; an item vanished between offer and execution is skipped, and if none remain `{ performed: false }`; a drifted text drops the entry; the entry validates against the table.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-prose-claim-wealth.test.mjs tests/npc-prose-table.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/npc-prose-abilities.test.mjs` (the real name via `ls tests | grep npc-prose-abilities`). PASS.
- [x] **Step 5: Commit** `feat(#1979): Claim Wealth`.

---

### Task 3: Vomiting the items up

**Files:**
- Modify: `scripts/stolen-items.mjs` (`releaseStolenItems`), `scripts/module.mjs` (defeat hook), `scripts/dungeon-combat.mjs` (`handleStolenItemsOnDefeat`; the teleport call sites the inventory lists, at least `placeReturningToken`)
- Test: `tests/stolen-items.test.mjs`, `tests/stolen-items-release.test.mjs` (new)

**Interfaces:**
- Produces: `releaseStolenItems(actor, token, { reason }) => Promise<{ dropped: number, tokenId: string | null }>`: reads `stolenItems`; with none, returns `{ dropped: 0 }`; otherwise creates one `loot`-type actor `"<name>'s vomit"` (items restored from the stored `item` data unchanged, containers with their contents, ownership default Owner as #172) and a token for it at `token`'s square, then clears the record; a failure creating the actor or token leaves the record intact and returns the error in a field; one chat line and a GM whisper name the items and the reason (`"death"` or `"teleport"`); `handleStolenItemsOnDefeat(combatant, changes)`: GM-only (`game.users.activeGM.isSelf`), runs only for `changes.defeated === true` and calls `releaseStolenItems` with reason `death`, never throws.

- [ ] **Step 1: The inventory.** Run `grep -n "teleport: true\|action: \"displace\"" scripts/dungeon-combat.mjs scripts/dungeon-follow.mjs scripts/mount.mjs` and write the table into the commit message: each site, whether it moves a creature by a teleportation effect (a return from banishment, a forced displacement) or is an ordinary stride, placement or re-snap. Add the `releaseStolenItems(..., { reason: "teleport" })` call only at the teleportation-effect sites (at least `placeReturningToken`); every other site is left unchanged. Everything else is the GM note (owner-review).
- [ ] **Step 2: Write the failing tests.** Release: three stored items (one a container with contents) become a loot actor with the same item data (names, quantities, flags including `lightOfAvarice`) and a token on the nalfeshnee's square, the record is cleared, a second call drops 0; a failed actor creation leaves the record; the chat line names the reason. Defeat: `defeated: true` on the nalfeshnee drops; `defeated: false`, an unrelated change, and a creature with no record do nothing; a non-GM client does nothing; a throwing release does not escape the hook. Teleport: `placeReturningToken` for a creature with stolen items drops them at the new square once; one without drops nothing and its behaviour is unchanged (existing tests).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/stolen-items.test.mjs tests/stolen-items-release.test.mjs` FAIL.
- [ ] **Step 4: Implement** and register `Hooks.on("updateCombatant", (combatant, changes) => handleStolenItemsOnDefeat(combatant, changes ?? {}))` next to the #1421 hook.
- [ ] **Step 5: Run to verify they pass,** plus the tests for the files touched (name them: `ls tests | grep -i "return\|placeReturning"`). PASS.
- [ ] **Step 6: Commit** `feat(#1979): stolen items drop on death or teleport`.

---

### Task 4: The audit, architecture docs and the version bump

**Files:**
- Modify: the audit fixtures that list the Nalfeshnee row (`grep -ln "Claim Wealth" tests/fixtures/*.json`) and their count constants; `docs/architecture.md` (the new `stolen-items.mjs` and its importers); `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [ ] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the Nalfeshnee's Claim Wealth row to offered (Light of Avarice stays report-only) and changes nothing else; update the count constants.
- [ ] **Step 2: Run `update-architecture-docs`** (a new file under `scripts/` with new imports) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 4: Run the neighbours.** `npx vitest run tests/stolen-items.test.mjs tests/stolen-items-release.test.mjs tests/npc-prose-claim-wealth.test.mjs tests/npc-prose-table.test.mjs tests/module-manifests.test.mjs` plus the audit tests; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#1979): Claim Wealth audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1979, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file, `scripts/stolen-items.mjs`, imported by `dungeon-combat.mjs` and `module.mjs`: Task 4 refreshes `docs/architecture.md` (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Nalfeshnee claims hand-flagged items off a loot token, then dies and drops them as a loot token on its square with the item data unchanged.
- **Owner review points:** (1) an unseen teleport (one the module does not perform) is a GM note, not detected; the plan hooks only the module's own teleportation-effect placements; (2) the nalfeshnee's own space is the "extradimensional space": a flag record, no actor, so a GM reading the actor sees it only in flags; (3) the glow flag is hand-set until #2353; (4) the drop token stacks with the nalfeshnee's corpse token.
