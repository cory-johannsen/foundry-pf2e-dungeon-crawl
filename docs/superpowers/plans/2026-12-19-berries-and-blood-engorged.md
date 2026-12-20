# Drainberry Berries and Strangleroot Blood Engorged Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (A) The Drainberry Bush's Drain Blood grows one blood-berry cluster per creature it actually damages (the GM note goes). (B) The Strangleroot's Drain Blood makes it blood engorged for 1 hour (it loses its bleed immunity), Blood Spray is offered only while engorged and always ends the state, and the Drained the Strangleroot gives falls by 1 per hour.

**Architecture:** Most of the berry machinery already exists (#2151: `liveClusters`, `ensureCounter`, `spendCounter`, `growBerries` in `scripts/npc-heal-records.mjs`; Consume Berries uses the oldest live cluster), so Task 1 only wires `growBerries` into the Drainberry variant. New `scripts/blood-engorged.mjs` holds the engorged effect, the derived bleed-immunity adjustment (a small generic addition to `iwr-adjustments.mjs`: effects may carry IWR adjustments, derived at damage time so nothing goes stale), Blood Spray (reviewed table `data/npc-blood-spray.json`) and the hourly Drained decay with its `updateWorldTime` hook. `dungeon-combat.mjs` gets deps-bag and call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-berries-and-blood-engorged-design.md`. Refs #2746, #2369, #2023, #2151, #1935, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted; plain-text `descriptionHash` of each (printed by the planner; the worker re-prints them in Task 1 Step 1):**
  - Blood Berries `0e5e20e4e55b97` (Drainberry Bush, passive): "Each cluster of berries lasts for 1 day, and a drainberry bush typically has 1d6+3 clusters when encountered. When consumed, a cluster restores (2d8+10) Hit Points." Consume Berries `0e99237bb65c5c`: "The bush draws nourishment from one cluster of blood berries ... That berry cluster wrinkles and dies." Drainberry Drain Blood `1d1da8f4c97465` (1 action): "... Each creature must succeed at a Fortitude save (DC 25) or take (2d8+10) piercing damage and become Drained 1 (double damage and Drained 2 on a critical failure). For every creature damaged this way, a cluster of blood berries immediately grows along the bush's branches."
  - Strangleroot Drain Blood `025b9ec18a45ea` (2 actions): "Requirements The strangleroot has a creature Restrained. Effect The restrained creature takes 3d10 bleed damage and becomes Drained 1. The strangleroot regains HP equal to the bleed damage dealt and becomes blood engorged. The strangleroot doesn't gain Hit Points from draining a creature that's already drained, but the creature's drained value increases by 1, killing them when they reach Drained 5. A creature's drained condition decreases by 1 per hour." Blood Spray `19bed7a1ebc43b` (2 actions, poison): "Requirements The strangleroot is blood engorged. Effect The strangleroot sprays sap-poisoned blood in a 20-foot emanation. Each creature in the emanation takes 6d10 poison damage (area-damage) with a basic Reflex save (DC 25, area-effect). Afterward, the strangleroot is no longer blood engorged." The blood-engorged definition lives in the Strangleroot's passive text, which the spec quotes as "When the strangleroot uses Drain Blood, it becomes blood engorged for 1 hour or until it uses Blood Spray, whichever comes first. While blood engorged, the strangleroot turns red and loses its immunity to bleed damage" (the worker re-prints that item's name and hash in Task 2 Step 1 and records it; the plan pins only the abilities it executes).
- **Berries (spec 1, 2) are mostly done:** `growBerries(actor, count, { spec, roll, itemText, now })` (`npc-heal-records.mjs` ~172) adds `count` clusters expiring one day on, rolling the initial 1d6+3 first when the counter was never read; Consume Berries already spends the soonest-expiring live cluster (#2151). Task 1 only calls it: in the Drainberry variant (`npc-drain-variants-apply.mjs` `drainberry` ~74) the count of creatures with `dealt > 0` (`damaged`, ~108; a creature that saved and took no damage adds none, a creature whose damage is fully resisted adds none) goes to `deps.growBerries(damaged)`, the GM note at ~116 is replaced by a card line `Blood berries: +N (now M live clusters)`, and a failing grow is a GM note with the damage standing. `spec` is the own-state table's `spendsCounter` of Consume Berries (key `blood-berries`, `rollFormula` `1d6+3`, `lifetimeSeconds` 86400, source item hash `0e5e20e4e55b97`), read through the existing own-state table loader; the bush's own Blood Berries item text is the `itemText` (the existing hash pin, so a drifted text rolls nothing).
- **Blood Engorged (spec 3):** after the Strangleroot's Drain Blood (landed or not: the text says it "becomes blood engorged" whatever the damage), the user gets one module effect `Blood Engorged` (`flags[MODULE_ID].bloodEngorged = { expiresAtWorldTime: now + 3600 }`, `system.duration = { value: 1, unit: "hours", expiry: null, sustained: false }`, `agentSelfEffect: true`, `endsWithCombat: true`, the red tint is out of scope). A second Drain Blood renews it (one effect: the old one is deleted first). It carries `flags[MODULE_ID].iwrAdjustments = [{ source: "Blood Engorged", stackKey: "blood-engorged", kind: "immunityIgnore", types: ["bleed"], appliesTo: "creatures" }]`. `adjustmentsFor` (`iwr-adjustments.mjs` ~93) additionally reads, for the damage target's own actor, the `iwrAdjustments` of its effects whose `bloodEngorged.expiresAtWorldTime` (when present) is above the world time; no stored copy to go stale, so deleting the effect removes the effect on damage. The engorged GM note in `strangleroot` (~176) is replaced by the card line.
- **Blood Spray (spec 4):** one reviewed entry in new `data/npc-blood-spray.json` pinned by `descriptionHash` `19bed7a1ebc43b` and cost 2 (validator and loader after `npc-cost-scaled-area-save.mjs`; entry `{ key, name: "Blood Spray", descriptionHash, cost: 2, emanationFeet: 20, save: "reflex", dc: 25, damage: { formula: "6d10", type: "poison" }, heldBy: ["Strangleroot"], reviewer, fixture }`). Offered only while the user's `Blood Engorged` effect exists and is unexpired and at least one enemy is in the 20-foot emanation measured edge to edge (the `enemiesInEmanation` rule of `mandible-frenzy.mjs` ~29: footprint-aware gap in squares, clear line, allies and defeated creatures out). Executed through the existing area-save deps (`costScaledDeps()`, `dungeon-combat.mjs` ~8209: `opponents`, `lineOfSight`, `rollSave: rollNpcAbilitySave`, `applyBasicSaveDamage`, `areaOriginFor`): the damage is rolled once, each enemy rolls its own Reflex save against DC 25 and takes the basic-save share (the existing `applyBasicSaveDamage`). **It always ends the engorged state afterwards** (the effect is deleted), including when no creature is caught or every save succeeds (the spec). If the effect is gone at execution (expired, combat ended) nothing is spent.
- **Hourly Drained decrease (spec 5), owner/dispatcher reading adopted:** the text is "A creature's drained condition decreases by 1 per hour", about the Drained **condition** of a creature this ability drained; Drained has a single value (no per-source stacks), so the plan lowers the creature's actual `drained` condition by 1 per world-time hour **whatever else raised that value**. The Strangleroot's Drain Blood keeps applying the plain Drained condition as today (`raise`, `drainStep`, kill at 5 unchanged) and additionally puts a **marker effect** `Drained decays hourly` on the victim (no condition granted): `flags[MODULE_ID].drainDecay = { nextDecayAt: now + 3600, sourceActorId }`; a victim that already has the marker keeps its schedule (no restart). On `updateWorldTime` (active GM) every actor carrying the marker whose `nextDecayAt <= worldTime` has its `drained` value lowered by `floor((worldTime - nextDecayAt) / 3600) + 1` (`actor.decreaseCondition("drained", { forceRemove })` through the existing condition helper, never below 0), `nextDecayAt` advances by that many hours, and at Drained 0 (or no drained condition left, for any reason: rest, healing magic) the marker is deleted. Scope scanned: the actors of the current scene's tokens plus world actors that carry the marker (Task 3 Step 1 confirms the cheapest live source).
- **Display (spec 6):** the cards name the new cluster count, the engorged state and its end, and the decay.
- **Left out (spec 7):** players plucking and consuming berries stay with the GM.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). New code outside `dungeon-combat.mjs` (#2388). Refs #2746, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| berry counter | n/a | `actor.flags[MODULE_ID]` counter object `{ "blood-berries": number[] }` of world-time expiries (an old integer migrates on first read), as `readCounter`/`ensureCounter` read it (`npc-heal-records.mjs`); Task 1 Step 1 prints a live bush's counter |
| effect flags | n/a | `effect.flags[MODULE_ID]` plain objects on embedded `effect` items (`actor.itemTypes.effect`); `adjustmentsFor` reads them synchronously at damage time |
| IWR view | `system.attributes.immunities` | `actor.attributes.immunities` Array of `{ type }`; the adjustment layer already duck-reads it (`iwr-adjustments.mjs` ~182); the Strangleroot's bleed immunity is listed there (Task 2 Step 1 confirms from the live actor) |
| world time | n/a | `game.time.worldTime` seconds; `updateWorldTime(worldTime, delta)` hook |
| drained | n/a | `actor.conditions` slug `drained` with value; `conditionValue(actor, "drained")` is the module's reader (it counts the in-memory grant) |

Type branches: creature damaged versus resisted to 0 versus saved; first drain versus already drained; engorged effect present, expired, deleted; spray with and without enemies in the emanation; a one-hour versus a multi-hour time jump.

## Review Focus

- A creature that saves or takes no damage adds no cluster; a crowd of damaged creatures adds one each (Task 1).
- While engorged, bleed damage to the Strangleroot is not blocked by immunity; the effect's deletion, expiry or combat end restores it (Task 2).
- Blood Spray is never offered unengorged, and always ends the state, caught creatures or not (Task 2).
- The Drained condition falls by 1 per elapsed hour (catch-up included) whatever raised it, and the marker ends at 0; Drained 5 still kills (Task 3).
- A changed text disables its entry (Tasks 2 and 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test runs the real Drainberry and Strangleroot variants through the real dispatch with a stubbed save, then the real Blood Spray candidate builder and executor, then `updateWorldTime`; it must **fail** while the grow call, the engorged effect, the Blood Spray entry or the hook registration is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** growing a cluster for a creature that took no damage (Task 1); leaving the engorged effect after Blood Spray (Task 2); offering Blood Spray without the effect (Task 2); leaving a decay marker without lowering the condition (Task 3); skipping the catch-up hours (Task 3); changing a pinned hash (Task 2).

---

### Task 1: Berries grow

**Files:**
- Modify: `scripts/npc-drain-variants-apply.mjs` (`drainberry`: `deps.growBerries`, the card line, remove the GM note ~116), `scripts/dungeon-combat.mjs` (**deps-bag line only:** `growBerries: (count) => growBerries(combatant.actor, count, { spec: berrySpec(), roll: rollTotal, itemText: bushItemText(combatant.actor), now: game.time.worldTime })` in the variant deps (~13392-13470), with `berrySpec()` reading the own-state entry's `spendsCounter`)
- Test: `tests/npc-drainberry-berries.test.mjs`; regression `tests/npc-drain-variants-apply.test.mjs`, `tests/npc-drain-variants-wiring.test.mjs`, `tests/npc-heal-records*.test.mjs` unchanged

**Interfaces:**
- Produces: the `drainberry` result text carries `Blood berries: +N (M live)`; `deps.growBerries(count) -> Promise<number>` (clusters added, 0 on failure).

- [x] **Step 1 (live gate, worker, read-only):** on a live Drainberry Bush print the hashes of Blood Berries, Consume Berries and Drain Blood (expect `0e5e20e4e55b97`, `0e99237bb65c5c`, `1d1da8f4c97465`; otherwise stop and tell the dispatcher) and its berry counter flag; paste on #2746. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (live-shaped actor flags and the compendium shape): three held creatures, two damaged and one that saved, grow 2 clusters, each expiring one day on; one resisted to 0 adds none; the first grow rolls the 1d6+3 first when the counter was never read (stub roll); an expired cluster is dropped; the GM note is gone and the card line names the count; a throwing `growBerries` leaves the damage and adds a GM note; no damaged creature calls nothing. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/npc-drainberry-berries.test.mjs tests/npc-drain-variants-apply.test.mjs tests/npc-drain-variants-wiring.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2746: berry clusters grow on Drain Blood`).

### Task 2: Blood Engorged and Blood Spray

**Files:**
- Create: `scripts/blood-engorged.mjs` (`bloodEngorgedEffect`, `isEngorged`, `endEngorged`, `bloodSprayEntries`, `executeBloodSpray`, `validateBloodSprayTable`, `loadBloodSprayTable`, `getBloodSprayTable`, `setBloodSprayTable`), `data/npc-blood-spray.json` (one entry)
- Modify: `scripts/iwr-adjustments.mjs` (`adjustmentsFor`: effect-carried adjustments of the target's own actor), `scripts/npc-drain-variants-apply.mjs` (`strangleroot`: `deps.createEngorged(user)` replaces the GM note ~176), `scripts/dungeon-combat.mjs` (**call-through only:** `createEngorged` and the spray deps in the variant deps; the Blood Spray vocabulary entries beside the `costScaledAreaSaveEntries` call (the worker finds it; Step 1) and its `executeBloodSpray` dispatch branch, the same four places any new candidate family needs: `buildFeatVocabulary`, the entries line, the dispatch line, `form-state.mjs`)
- Test: `tests/blood-engorged.test.mjs`, `tests/blood-spray-table.test.mjs`, `tests/iwr-effect-adjustments.test.mjs`; regression `tests/iwr-adjustments*.test.mjs`, `tests/npc-cost-scaled-area-save*.test.mjs` unchanged

**Interfaces:**
- Produces: `bloodEngorgedEffect({ name, now }) -> effect source` (flags above); `isEngorged(actor, now) -> boolean`; `endEngorged(actor) -> Promise<number>` (deletes the flagged effects, returns the count); `bloodSprayEntries(combat, combatant, item, actionsRemaining, deps) -> Promise<entry[] | null>` (null: not a reviewed Blood Spray; `[]`: reviewed but not offered now); `executeBloodSpray(combat, combatant, candidate, deps) -> Promise<{ performed, attacks: 0, text, tone, gmNote? }>` (`performed: false` spends nothing).

- [x] **Step 1 (live gate, worker, read-only):** on a live Strangleroot print Blood Spray's hash (expect `19bed7a1ebc43b`), the name and hash of its passive engorged item, its `attributes.immunities` (confirm bleed is listed and `type` is the string `bleed`), and where `costScaledAreaSaveEntries` is called and dispatched (file and line) so the new family is registered beside it; paste on #2746. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** table: the entry validates; a changed text, a wrong cost or save, or a missing `heldBy` is rejected; effect: the source has the 1-hour duration, the flags and the adjustment; `isEngorged` false when absent, expired (`expiresAtWorldTime <= now`) or deleted; IWR: with the effect, bleed immunity is ignored for damage to that actor (the adjustment layer's `immunityIgnore`), without it (deleted or expired) it is not, and another actor is unaffected; Drain Blood creates one effect (a second use renews, not duplicates), landed or not; Blood Spray: not offered without the effect, offered with it and an enemy in 20 feet, not with none, not out of reach or without line; execution rolls 6d10 once, each enemy rolls its own save (a throwing save does not stop the others), applies the basic share, deletes the effect after, also when nobody is caught; with the effect gone at execution nothing is spent. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/blood-engorged.test.mjs tests/blood-spray-table.test.mjs tests/iwr-effect-adjustments.test.mjs tests/iwr-adjustments.test.mjs tests/npc-drain-variants-apply.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2746: Blood Engorged and Blood Spray`).

### Task 3: The hourly Drained decrease

**Files:**
- Create: `scripts/drain-decay.mjs` (`drainDecayMarker`, `decayDue`, `runDrainDecay`, `registerDrainDecayHooks`)
- Modify: `scripts/npc-drain-variants-apply.mjs` (`strangleroot`: after the existing Drained step, `deps.markDrainDecay(target)` creates the marker (kept if present); the "not modeled" GM note ~176 goes), `scripts/dungeon-combat.mjs` (**deps-bag line:** `markDrainDecay`), `scripts/module.mjs` (`registerDrainDecayHooks` through `safeRegister` beside `registerUntilHealedHooks`)
- Test: `tests/drain-decay.test.mjs`

**Interfaces:**
- Produces: `drainDecayMarker({ sourceActorId, now }) -> effect source` (flags `drainDecay`, no condition granted); `decayDue(flag, worldTime) -> hours` (0 when not due; the catch-up count otherwise); `runDrainDecay(actors, worldTime, deps) -> Promise<{ lowered: number, removed: number }>` (never throws; a failing write is logged and skipped).

- [x] **Step 1 (live gate, worker, read-only):** read how to enumerate actors carrying the effect cheaply on `updateWorldTime` (the scene's token actors, `game.actors` and unlinked token actors) and print one live `updateWorldTime` payload on a time advance; paste on #2746. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** Drain Blood still applies the plain Drained step (1 first, +1 on an already drained creature, kill at 5) and creates one marker (a second drain keeps the existing `nextDecayAt`); at `nextDecayAt` the creature's `drained` condition value falls by 1 **whatever raised it** (another source's Drained included) and the next decay is an hour on; 3.5 hours late lowers by 3 and keeps the half hour pending; the marker is deleted when `drained` reaches 0 or is gone for another reason; a creature never drained by this ability is untouched; before the hour nothing changes; a non-GM client does nothing; a throwing update is skipped without stopping the rest. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/drain-decay.test.mjs tests/npc-drain-variants-apply.test.mjs tests/until-healed.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2746: Drained decays hourly`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/berries-engorged-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see Wiring-red): FAIL while any wiring is absent.
- [x] **Step 2: Fix any wiring gap the test finds.**
- [x] **Step 3: Run:** `npx vitest run tests/berries-engorged-wiring.test.mjs tests/npc-drainberry-berries.test.mjs tests/blood-engorged.test.mjs tests/drain-decay.test.mjs`, the whole-scripts scan guards (the dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [x] **Step 5: Architecture:** `update-architecture-docs` (two new `scripts/` files, a new reviewed table, a new hook and an IWR addition); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** a Drainberry Bush drains two grabbed PCs (one saves): one new cluster, Consume Berries uses the oldest; a Strangleroot drains a restrained PC: Drained 1, the engorged effect appears, bleed damage to the Strangleroot is no longer ignored by its immunity; Blood Spray is offered, hits an enemy in 20 feet with a basic Reflex DC 25 and removes the effect; after an hour of world time the PC's Drained falls to 0. Note results on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** (`#2746: wire berries, engorged and decay`).

---

## Gate

- **Architecture impact:** two new `scripts/` files, a new reviewed table, a world-time hook and an IWR addition; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) the spec's berry-expiry part was already built by #2151; this plan only wires growth (recorded on the ticket); (2) the hourly decrease lowers the drained creature's whole `drained` condition value (the dispatcher's reading of the pack text, the narrower per-source reading was withdrawn); (3) the engorged state is a 1-hour world-time effect, derived as an IWR adjustment so deleting it restores the immunity at once; (4) the Drained stays the plain system condition (its max-HP effect and rest recovery are the system's); a marker effect only schedules the decay; (5) engorging happens whether or not the drain dealt damage, as the text says "uses Drain Blood".
- **Ordering:** Task 1 is independent; Tasks 2 and 3 are independent of each other; Task 4 last. `npc-drain-variants-apply.mjs`, `module.mjs` and `dungeon-combat.mjs` seams overlap #2730, #2738 and #2739: run one at a time.
