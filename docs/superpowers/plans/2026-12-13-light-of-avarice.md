# Light of Avarice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Nalfeshnee's Light of Avarice (2 actions, once per hour) makes up to four items within 60 ft glow for 1 minute; a non-demon holding or wearing a glowing item is Sickened 2 and Slowed 1 until it drops the item, the glow ends, or it retches the sickness away with a Will DC 29 save.

**Architecture:** One hash-pinned entry replaces the report-only audit row, with a new op `lightOfAvarice`. A new module `scripts/light-of-avarice.mjs` holds the pure rules (item choice, holder test, the retch arithmetic) and the Foundry writes; it sets the `lightOfAvarice { sourceTokenId, expiresAtWorldTime }` item flag that `scripts/stolen-items.mjs` (#1979) already reads. The Sickened and Slowed come from one module-created effect per (creature, item) built with the `GrantItem` + `badge-value` alteration pattern (`scripts/combat-leaves.mjs` ~4250), reconciled from `updateItem`/`createItem`/`deleteItem` and expired on the three clocks of #2334.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-light-of-avarice-design.md` (#2353); builds on `docs/superpowers/plans/2026-12-12-claim-wealth.md` (#1979) and #2334 (`docs/superpowers/plans/2026-12-13-arcane-consumption-item.md`).

## Global Constraints

- Entry: Nalfeshnee `Light of Avarice`, source `pathfinder-bestiary-2` (`pathfinder-bestiary-2/nalfeshnee.json`, level 14), cost 2, `descriptionHash` `185da1ff8a8ae6`, frequency `{ max: 1, per: "PT1H" }`; a changed text disables the entry. The hourly refill is #2289's (`scripts/frequency-refill.mjs` handles `PT1H`); no new frequency code. The row `Light of Avarice` in `tests/fixtures/npc-save-ability-audit.json` (two places: the shape list and the `Nalfeshnee` reportOnly row) moves to offered.
- Targets: up to four items within 60 ft of the demon, from three places: carried or worn by creatures (items on a creature actor with `system.equipped.carryType` `"held"` or `"worn"`), in loot-token actors, on the ground (dropped-weapon and other loot tokens, scanned like `collectFlaggedItems`). Physical items only (`LOOTABLE_ITEM_TYPES`). An item already glowing from this demon is not chosen again. Preference: items held or worn by non-demon opponents first, then unattended items; ties by item level, then name.
- Save: a creature holding or wearing a targeted item rolls Reflex DC 34 through `rollSaveWithReactions(combat, demonCombatant, holderCombatant, "reflex", 34, { ... })`; a success (or critical success) keeps that item unaffected; a demon holder (`actor.traits.has("demon")`) is unaffected but its item still glows.
- Glow: `flags.pf2e-dungeon-crawl.lightOfAvarice = { sourceTokenId: demon token id, expiresAtWorldTime: worldTime + 60, combatId, expiresAtRound: round + 10 }` on the item (`stolen-items.mjs` reads only the first two; the extras are for the clocks). Expires on the first of: world time reaching `expiresAtWorldTime`, the combat's round reaching `expiresAtRound`, the combat being deleted. On expiry the flag is removed and every tagged effect is deleted with no immunity.
- Conditions: one effect per (creature, glowing item), `flags.pf2e-dungeon-crawl.lightOfAvariceEffect = { itemId, sourceTokenId, sickenedValue: 2, retchDc: 29 }`, rules `GrantItem` Sickened (badge value `sickenedValue`) and Slowed (badge value 1), `inMemoryOnly: true`. A non-demon creature that does not carry an immunity effect (`flags.pf2e-dungeon-crawl.lightOfAvariceImmune`) has it while it holds or wears a glowing item, or has just had one moved onto its actor ("touches"; beyond that a GM note). Reconciled when an item's `equipped` state changes, a physical item is created on or removed from an actor, and on expiry; dropping or removing the item deletes the effect with no immunity.
- Retch (AI only): a 1-action candidate `{ type: "retch", id: "retch:lightOfAvarice", cost: 1 }` for a sickened AI creature with the effect, `rollSaveWithReactions(combat, creature, creature, "will", effect.retchDc)`. The Sickened rule (conditions pack: "reduce your sickened value by 1 (or by 2 on a critical success)"): success -1, critical success -2, failure and critical failure 0. When `sickenedValue` reaches 0 the effect is deleted (Slowed ends too) and a 24-hour immunity effect is created (`duration { value: 24, unit: "hours" }`, flag `lightOfAvariceImmune`). Below 0 it clamps at 0. Players retch by hand: the card says so and the GM resolves it.
- Foundry 14 only. `scripts/` and `data/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2353, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| item equipped state | `system.equipped { carryType: "worn" \| "held" \| "stowed" \| "dropped" \| "implanted", handsHeld: 0-2, inSlot?, invested? }` | the same object on the prepared item (the module already reads `item.system.equipped.carryType === "held"`, `combat-primitives.mjs` ~1281); a hand-set string, not a Set; Task 1 Step 1 prints a held, a worn and a stowed item |
| item glow flag | n/a | `item.getFlag(MODULE_ID, "lightOfAvarice")` plain object, `item.flags[MODULE_ID]` as the fallback (`readFlag`, `stolen-items.mjs` ~21) |
| creature traits | actor `system.traits.value` Array | `actor.traits` a `Set` (`pf2e.mjs` ~33410); demon test `actor.traits.has("demon")`, Array fallback |
| loot actor items | `actor.items` | a Foundry Collection (`Array.from`), physical types in `LOOTABLE_ITEM_TYPES`; `system.containerId` for contents |
| Sickened/Slowed | pack conditions `sickened`, `slowed` | granted by `GrantItem` of `conditionItemUuid("sickened")`/`("slowed")` with `alterations: [{ mode: "override", property: "badge-value", value }]`; the prepared condition's `value` is the badge (Task 2 Step 1 confirms editing the alteration changes it live) |
| frequency | `system.frequency { max: 1, per: "PT1H", value }` | `frequencyAvailable` / #2289 refill stamp (`frequencyRefillAt` flag) |
| saves | n/a | `actor.saves.reflex`/`will` statistics, read by `rollSaveWithReactions` (returns a result with `degree`; `null` when the save is missing) |

Type branches: held vs worn vs stowed vs dropped; demon vs non-demon holder; PC vs AI holder; loot token vs ground vs carried; both `degree` outcomes of both saves; effect present vs absent; immunity present; expiry by each clock.

## Review Focus

- A stowed or dropped glowing item gives no condition; moving it into hands or onto the body does, and moving it away ends both at once with no immunity (Task 2).
- A demon (including the caster) is never sickened or slowed, but its item still glows (Task 1, Task 2).
- One success on Sickened 2 leaves Sickened 1 and the Slow in place; the effect and the Slow end only at 0 (Task 3).
- An immune creature is not affected again within 24 hours, and expiry grants no immunity (Task 2, Task 3).
- Fewer than four eligible items affects fewer; none in range never offers the ability; a second use inside the hour is not offered (Task 1).
- Claim Wealth (#1979) still claims only unattended glowing items, now flagged by this ability (Task 1).

## Planner findings

- **Retch rule text confirmed** from the system's `sickened.json`: "you can spend a single action retching ... a Fortitude save against the DC of the effect that made you sickened. On a success, you reduce your sickened value by 1 (or by 2 on a critical success)". The pack ability swaps Fortitude for Will DC 29 and says "ending the sickness this way ends the slowed condition" and grants the 24-hour immunity; the plan reads "ending" as reaching Sickened 0 (the spec's call).
- **Item equipped state** is `system.equipped.carryType` (a string) plus `handsHeld`, already read this way by the module; "held or worn" is `carryType` `"held"` or `"worn"`.
- **No module code lowers a granted Sickened.** The value lives in the effect's `badge-value` alteration, so Retch rewrites that alteration (`effect.update({ "system.rules": [...] })`) and records `sickenedValue` in the flag; Task 2 Step 1 is a live check that the rewrite changes the prepared condition (the owner confirms any Foundry write).
- **The glow flag is read by #1979 today** (`scripts/stolen-items.mjs` `readLightOfAvarice`, which needs `sourceTokenId` equal to the demon's token and a future `expiresAtWorldTime`), so this ability only has to write the same shape; the extra `combatId` and `expiresAtRound` keys are ignored there.
- **No new frequency code:** #2289 already refills a `PT1H` frequency (the Nalfeshnee's is `{ max: 1, per: "PT1H" }`).
- **Spec drift, none material.** One addition: the three-clock expiry for a 1-minute glow uses `expiresAtRound = round + 10` (1 minute = 10 rounds) rather than #2334's 1 round.

---

### Task 1: The entry, the item choice, the saves and the glow

**Files:**
- Create: `scripts/light-of-avarice.mjs` (pure: `isHolding(item)`, `isDemon(actor)`, `eligibleItems(combat, demonCombatant, { rangeFeet: 60 })`, `chooseItems(rows, { max: 4 })`, `glowFlag(demonToken, now, round, combatId)`; Foundry-facing: `castLightOfAvarice(combat, demonCombatant, deps)`)
- Modify: `scripts/npc-prose-table.mjs` (op `lightOfAvarice`, validated), `scripts/npc-prose-execute.mjs` (`runStep` case), `scripts/npc-prose-abilities.mjs` (offer gate), `data/npc-prose-abilities.json` (the entry), `tests/fixtures/npc-save-ability-audit.json` (the row moves to offered)
- Test: `tests/light-of-avarice.test.mjs` (new), `tests/npc-prose-table.test.mjs`, `tests/npc-prose-abilities.test.mjs`, the audit test that reads the fixture (`grep -ln "npc-save-ability-audit" tests/*.test.mjs`)

**Interfaces:**
- Produces: `eligibleItems(...) => [{ item, holderCombatantId | null, lootTokenId | null, kind: "held" | "unattended" }]`; `chooseItems(rows, { max }) => rows` (non-demon opponents' held or worn first, then unattended; ties level then name; at most `max`); `glowFlag(...)` the flag object above; `castLightOfAvarice(...) => { affected: [{ itemName, holderName | null, saved: boolean }], text }` (writes the flag on every affected item through `item.setFlag`, never throws, a failed write is a GM note). Step `{ op: "lightOfAvarice", rangeFeet: 60, maxItems: 4, glowSeconds: 60, saveDc: 34 }`.

- [x] **Step 1 (live gate, worker, read-only):** on a scratch scene print `item.system.equipped` for a held, a worn and a stowed item, the demon test `actor.traits.has("demon")`, and a loot token's `actor.items` length; record on the ticket.
- [x] **Step 2: Write the failing tests.** The entry pins `185da1ff8a8ae6` against the real item and a changed text disables it; offered with an eligible item in 60 ft and the frequency available, not with none in range, not with `frequency.value` 0; `chooseItems` takes at most four, prefers a non-demon opponent's held or worn item over an unattended one, never an item already glowing, and breaks ties by level then name; execution: a holder's Reflex success keeps that item unflagged, a failure flags it, a demon holder's item is flagged and the demon unaffected, an unattended item is flagged without a save; every flag has `sourceTokenId`, `expiresAtWorldTime = now + 60`, `expiresAtRound = round + 10`; `readLightOfAvarice` (from `stolen-items.mjs`) returns true for each flagged item (the Claim Wealth compatibility test); the audit fixture row is offered. Fixtures carry the live `equipped` object and Collection `items` beside plain ones. Run `npx vitest run tests/light-of-avarice.test.mjs`: FAIL.
- [x] **Step 3: Implement** the pure module, the op, the offer gate and the entry (copy the `reviewer`, `limitations`, `fixture {name, cost: 2, descriptionHash}` fields as the neighbouring entries do; `limitations` say contact beyond picking an item up is a GM note).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/light-of-avarice.test.mjs tests/npc-prose-table.test.mjs tests/npc-prose-abilities.test.mjs tests/stolen-items.test.mjs tests/dungeon-combat.claim-wealth-wiring.test.mjs` plus the audit test. PASS.
- [x] **Step 5: Commit** `feat(#2353): Light of Avarice entry, item choice, saves and glow`.

---

### Task 2: The conditions, reconciliation and expiry

**Files:**
- Modify: `scripts/light-of-avarice.mjs` (`reconcileActor(actor, now)`, `sweepGlows(scenes, newTime, { round, combatId, force })`, `registerLightOfAvariceHooks(Hooks, isActiveGM)`), `scripts/module.mjs` (register beside `registerHazardBuffHooks` ~1476)
- Test: `tests/light-of-avarice-conditions.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 (`isHolding`, `isDemon`, the flag).
- Produces: `reconcileActor(actor, now) => Promise<{ applied, removed }>` (idempotent: creates the effect for a non-demon, non-immune holder or wearer of a live glowing item that has none, deletes the effect of an item no longer held, worn, or on the actor, or no longer glowing; never throws); `sweepGlows(...)` removes flags and effects at expiry, returns the count; hooks: `updateItem` (when `changes.system.equipped` is present), `createItem` and `deleteItem` of a physical item (reconcile the parent actor; a glowing item created on an actor counts as touched), `updateWorldTime`, `updateCombat` on `changes.round`, `deleteCombat` (force). Active GM only.

- [ ] **Step 1 (live gate, worker, owner-confirmed for any Foundry write):** create the effect on a scratch non-demon actor and confirm the prepared actor shows Sickened 2 and Slowed 1 and that rewriting the alteration to 1 shows Sickened 1; record on the ticket. If the granted value cannot be rewritten, switch to deleting and recreating the effect with the new value (the tests below are written against `sickenedValue`, not the mechanism). (SKIPPED: live Foundry write; the GrantItem badge-value rewrite is unverified, so the effect is deleted and recreated instead)
- [x] **Step 2: Write the failing tests.** A non-demon holding or wearing a live glowing item gets one effect with Sickened 2 and Slowed 1 tagged with the item and source; a demon does not; an immune creature does not; a stowed or dropped item does not; unequipping or deleting the item deletes the effect with no immunity effect; an item moved onto an actor (`createItem`) counts as touched; two glowing items give two effects; a second reconcile creates nothing; expiry by world time, by the round, and by `force` (deleteCombat) removes flags and effects and creates no immunity; a deleted item or actor does not throw the sweep; a non-active-GM client does nothing. Fixtures carry the live `equipped` and Collection shapes. Run: FAIL.
- [x] **Step 3: Implement** the reconciler, the sweep and the hooks as `registerHazardBuffHooks` does.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/light-of-avarice-conditions.test.mjs tests/light-of-avarice.test.mjs` PASS; then the hazard-buff neighbours (`ls tests | grep -i "hazard-buff"`).
- [x] **Step 5: Commit** `feat(#2353): sickened and slowed while holding a glowing item`.

---

### Task 3: Retch, the immunity, architecture and the live check

**Files:**
- Modify: `scripts/light-of-avarice.mjs` (`retchOutcome(degree, value)`, `withRetchCandidates(list, combat, combatant, actionsRemaining)`, `executeRetch(combat, combatant)`), `scripts/dungeon-combat.mjs` (one call at the candidate list ~7965 and one dispatch branch for `type: "retch"` beside `sustain` ~16180, nothing more), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/light-of-avarice-retch.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces: `retchOutcome(degree, sickenedValue) => { newValue: number }` (critical success -2, success -1, else unchanged, clamped at 0); `withRetchCandidates(...) => list` (adds the candidate before `endTurn` for an AI creature with the effect and an action to spend; never for a player-controlled creature); `executeRetch(combat, combatant) => { performed, text, tone }` (rolls the Will save at the effect's `retchDc`, rewrites the value, and at 0 deletes the effect and creates the 24-hour immunity; never throws).

- [x] **Step 1: Write the failing tests.** `retchOutcome` for each degree at values 1 and 2 (success on 2 leaves 1, critical success on 2 leaves 0, a critical success on 1 clamps at 0, failures unchanged); the candidate is offered to an AI creature with the effect and 1+ actions, not to a player-controlled one, not without the effect, not with 0 actions; executing a success on Sickened 2 leaves the effect at 1 with the Slow still present; reaching 0 deletes the effect (the Slow ends) and creates the 24-hour immunity flagged `lightOfAvariceImmune`; an immune creature is not affected by a later cast (Task 1); a failed save spends the action and changes nothing; the card says players retch by hand. Run: FAIL.
- [x] **Step 2: Implement** and wire the two one-line call sites.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/light-of-avarice-retch.test.mjs tests/light-of-avarice-conditions.test.mjs tests/light-of-avarice.test.mjs` plus the neighbours the touched seams own (`ls tests | grep -i "sustain\|candidate"`). PASS; one run of every touched file before the PR.
- [x] **Step 4: Refresh `docs/architecture.md`** (new `scripts/light-of-avarice.mjs` and its imports) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Nalfeshnee uses Light of Avarice next to a party member holding a weapon and a dropped item: the holder rolls Reflex; the glowing items show, a failed holder is Sickened 2 and Slowed 1, dropping the item ends both, Claim Wealth claims the dropped one; an AI-controlled victim retches; record on the ticket. (SKIPPED: live Foundry write, owner to verify)
- [x] **Step 6: Commit** `feat(#2353): retch away Light of Avarice with Will DC 29`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2353, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/light-of-avarice.mjs` with imports from `stolen-items.mjs`, `condition-uuid.mjs`, `dungeon-combat.mjs` (one call each way) and `module.mjs`; Task 3 Step 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Nalfeshnee casts Light of Avarice: up to four items glow, a holder's Reflex save keeps one, a failed holder is Sickened 2 and Slowed 1, a demon is not; dropping the item ends both with no immunity; an AI creature retches (one success takes Sickened to 1, reaching 0 ends the Slow and grants 24-hour immunity); Claim Wealth claims an unattended glowing item; after 1 minute, 10 rounds or the combat ending the glow and conditions are gone.
- **Owner-review points:** (1) the item preference (non-demon opponents' items first, then unattended); (2) one success reduces Sickened by 1 (so one success on Sickened 2 does not yet end the Slow), reading "ending the sickness" as reaching 0; (3) "touches" is limited to an item just moved onto an actor, otherwise a GM note.
