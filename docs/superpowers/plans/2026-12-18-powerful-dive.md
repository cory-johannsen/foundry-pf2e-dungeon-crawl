# Powerful Dive and Punishing Momentum's Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Powerful Dive (4 texts) is offered to the AI and resolves as a Fly-then-claw-Strike with a free Grab or Prone on a hit; it writes a `move` event named "Powerful Dive" carrying the grabbed creature's id, so Punishing Momentum (#1864, which requires "a creature this turn using Powerful Dive") is offered live and only for the creature the dive Grabbed.

**Architecture:** Same shape as the #2380 / #2271 table-backed move descriptors (`shieldWallDescriptor`, `combat-leaves.mjs` ~2748; `npcMoveDescriptorFor`, `combat-leaves-4.mjs` ~3226): a small reviewed table (`data/npc-powerful-dive.json`) matched by `descriptionHash`, a pure module (`scripts/npc-powerful-dive.mjs`: validator, loader, matcher, `diveDescriptor(entry, item)` that returns a parse-shaped move descriptor, `divePathLegal(path, token)`, `diveFreeAction(candidate)`), a call-through in `npcMoveDescriptorFor`, and a tightened `usedAbilityRecently` predicate (`creature-events.mjs` ~208). The existing parser reads "descending at least 10 feet" only as a note (`elevationNote`), so the forward-20/descend-10 rule and the claw Strike with its size filter are carried by the table entry, not the grammar. `dungeon-combat.mjs` gets only call-through lines (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-powerful-dive-design.md`. Refs #2397, #1864.

## Global Constraints

- **Entries (4 texts; hashes computed from the real pf2e 8.7.2 items with `descriptionHash`):**

| Carried by | Hash | Wording |
|---|---|---|
| Wyvern (level 6) | `0c86ab759e77be` | "The wyvern Flies up to their fly Speed and must both move forward at least 20 feet and descend at least 10 feet. If they end the movement within melee reach of at least one enemy their size or smaller, they can make a claw Strike against that enemy. If the claw hits, as a free action, the wyvern can either automatically Grab the target or knock it Prone." |
| Bloom Wyvern (level 8) | `177199a5b84cff` | the same with "its" / "the wyvern can either" |
| Bloodwing (level 9) | `1c84e8a893ca3f` | the same for "her" / Bloodwing |
| Minognos-Ushad (level 19) | `1f2113a9186e57` | the same for "her" / she |

  All four: 2 actions, trait `move`. Left out: mounted riders and variants not in the carry table (`data/npc-carry-abilities.json`).
- **The Punishing Momentum entries** (four, in `npc-carry-abilities.json`, hashes `0ab927f5e45acf` Bloodwing, `0c15e130ba0843` Bloom Wyvern, `15401a9adaf080` Wyvern, `1acc4ace4652bc` Minognos-Ushad) each carry `requires: [{ type: "usedAbilityRecently", name: "Powerful Dive", window: "turn", kind: "any" }]`. Their pack requirement: "<creature> Grabbed a creature this turn using Powerful Dive". The gate gains an optional `target: "held"` field: the dive event's recorded grabbed id must be a creature the carrier still holds; with no recorded id the predicate **fails closed**.
- **The dive's rules** (checked on the planned path before offering): the path goes forward at least 20 feet and descends at least 10 feet (an owner-review point: checked on the planned path); the claw Strike goes only at an enemy "their size or smaller" within melee reach at the end of the movement; on a hit the free action is Grab or Prone, chosen by the AI: Grab is the default (it enables Punishing Momentum), Prone when the carrier has no Punishing Momentum item or the target is already Grabbed by it. The grabbed creature is recorded in the event.
- **The event:** `buildEvent` writes `kind: "move"`, `name: "Powerful Dive"`, `targetIds` and a new optional field `grabbedIds: [<id>]`; the existing `kind: any`, window `turn` predicate then finds it (`usedAbilityRecently`'s kind `any` was added for exactly this in #1864).
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2397, stays open" (#1864 stays at verification until this lands and is playtested); after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item description HTML | hash per row; `system.actions.value` 2; traits `move`; read in Task 1 Step 1 |
| event log | `CreatureLog { current: Event[], previous: Event[] }`, events `{ round, index, worldTime, kind, name, targetIds, ... }` | `getCreatureLog(actor)` live; Task 3 Step 1 prints a real log after a Strike and a move |
| held creatures | the grab record | the live grab record (`snapshotHeld`, `heldCreaturesOf(combat, combatantId)`, `combat-leaves-3.mjs` ~1008): ids of creatures the carrier still holds; Task 3 Step 1 prints them after a Grab |
| size | `actor.system.traits.size.value` string (`"med"`, `"lg"`, ...) | the prepared `actor.size` / `actor.system.traits.size` (a size object with `.value` and an ordering); Task 1 Step 1 prints both for a wyvern and a Large target; compare by the system's own size order, not by string |
| path | n/a | the planned path from the move planner: a list of grid points with elevation; Task 2 Step 1 prints one for a fly move |
| speeds | n/a | `moverSpeedsOf(actor).fly` (number); the entry is not offered with no fly Speed |

Type branches: Grab versus Prone; a hit versus a miss; a target Larger than the carrier; a path that descends less than 10 feet or moves forward less than 20; a held creature released before Punishing Momentum; a carrier with and without Punishing Momentum.

## Review Focus

- A dive that ends out of reach, descends under 10 feet or moves forward under 20 feet is not offered (Task 2).
- The Strike goes only at an enemy the carrier's size or smaller; a Larger enemy is not a legal dive target (Task 2).
- Punishing Momentum is offered after a Grab and not after Prone, after a Grab of a different creature, or once the creature is released; a dive event with no grabbed id never offers it (Task 3).
- The four Punishing Momentum entries still match their texts and their existing tests stay green (Task 3).
- A missed claw writes no `grabbedIds` and no free action is spent (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test drives the real vocabulary builder, dispatch, executor and event writer with a Wyvern and a Medium target; it must **fail** while the table, the descriptor or the event field is absent, and it asserts Punishing Momentum is offered after the dive.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** dropping the 10-foot descent check (Task 2); allowing a Larger target (Task 2); recording no grabbed id (Task 3, fails closed); letting the predicate ignore `target` (Task 3); choosing Prone as the default (Task 2, default test).

---

### Task 1: The table, matcher and descriptor

**Files:**
- Create: `data/npc-powerful-dive.json` (4 rows: `key: "powerful-dive|<creature>-<hash4>"`, `name`, `descriptionHash`, `move { mode: "fly", forwardFeet: 20, descendFeet: 10 }`, `strike { limb: "claw", sizeAtMostCarrier: true }`, `onHit { default: "grab", alternative: "prone" }`, `reviewer`, `fixture { name, descriptionHash }`), `data/schema/npc-powerful-dive.schema.json`, `scripts/npc-powerful-dive.mjs` (`validateDiveTable`, `loadDiveTable`, `getDiveTable`, `setDiveTable`, `diveEntryFor(item)`, `diveDescriptor(entry, item) -> parse-shaped descriptor`, `divePathLegal(points, { forwardFeet, descendFeet }) -> boolean`, `diveTargetLegal(carrierSize, targetSize) -> boolean`)
- Modify: `scripts/combat-leaves-4.mjs` (`npcMoveDescriptorFor`: one added call to `diveDescriptor` after the existing table descriptors; **a call-through line only**)
- Test: `tests/npc-powerful-dive.test.mjs` (new)

**Interfaces:**
- Produces: the row shape above; `diveDescriptor` returns the same shape `shieldWallDescriptor` does, with a `plan { kind: "move", modes: ["fly"], speedFactor: 1, strike: { limbs: ["claw"], timing: "end" }, dive: { forwardFeet, descendFeet, sizeAtMostCarrier }, grabOnHit: { free: true, default, alternative } }` (the worker adds the `dive` and the `free` fields to the plan's allowed keys, and reads them in Task 2).

- [ ] **Step 1 (live gate, worker, read-only):** read a Wyvern, Bloom Wyvern, Bloodwing and Minognos-Ushad Powerful Dive from the world: print hash, `system.actions.value`, traits; read a Medium and a Large actor's size objects; run the existing move parser on the four texts to record why it rejects them (the `parseMovementAbility` result). Record on the ticket.
- [ ] **Step 2: Write the failing tests:** each row loads without problems and its fixture equals its entry; a changed text drops only its row; `divePathLegal` is true only for a path moving forward at least 20 feet and descending at least 10 feet (exactly 20 and exactly 10 pass, 19.9 and 9.9 fail); `diveTargetLegal` passes Medium and smaller against a Medium carrier and rejects Large; `diveDescriptor` returns the plan with the claw strike. Run `npx vitest run tests/npc-powerful-dive.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass**, plus the existing carry and move-parse tests (`ls tests | grep -i "carry\|move-parse"`). PASS.
- [ ] **Step 5: Commit** `feat(#2397): the Powerful Dive table and descriptor`.

---

### Task 2: Offer and execute

**Files:**
- Modify: `scripts/npc-move-parse.mjs` and the move executor path in `scripts/dungeon-combat.mjs` (**minimal call-through lines only**): the planner reads `plan.dive` (the legal-path check on the planned path, the size filter on the Strike's target), the free Grab or Prone after a claw hit through the existing Grab and Prone helpers (`plan.grabOnHit.free`), and the AI default (Grab unless the carrier has no Punishing Momentum item or the target is already held); all logic lives in `scripts/npc-powerful-dive.mjs` (`chooseDiveFreeAction(carrier, target) -> "grab" | "prone"`)
- Test: `tests/npc-powerful-dive-execute.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** read a fly move's planned path (points with elevation) from the move planner and record its shape; read the existing Grab and Prone helpers' entry points. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (compendium-shaped and live-shaped fixtures): a legal dive ending in reach of a same-size enemy is offered, the claw Strike is rolled, a hit spends no action for the Grab and records the grabbed id; a miss records none; a dive that descends under 10 feet or moves forward under 20 is not offered; a Larger enemy is not a legal target; Prone is the choice when the carrier has no Punishing Momentum. Run `npx vitest run tests/npc-powerful-dive-execute.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2397): Powerful Dive`.

---

### Task 3: The event and the tightened gate

**Files:**
- Modify: `scripts/creature-events.mjs` (`buildEvent`: a move event may carry `grabbedIds`; `usedAbilityRecently(log, predicate, opts)`: an optional `predicate.target === "held"` with `opts.heldIds` requires that some matching event's `grabbedIds` intersect `heldIds`, failing closed when the event has no `grabbedIds`; `PREDICATE_TYPES` unchanged), `scripts/combat-leaves-3.mjs` (`npcSelfRequirementHolds`: pass `heldIds: heldCreaturesOf(...)` for `usedAbilityRecently`; a one-line change), `data/npc-carry-abilities.json` (the four Punishing Momentum entries add `"target": "held"` to the `usedAbilityRecently` requirement), `scripts/npc-carry.mjs` (the validator allows `target: "held"`)
- Test: `tests/creature-events.test.mjs` (existing, extend), `tests/npc-punishing-momentum-gate.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** read a real creature log and held-ids list after a Grab. Record on the ticket.
- [ ] **Step 2: Write the failing tests:** the dive event carries `grabbedIds`; `usedAbilityRecently` with `target: "held"` is true only when a grabbed id is still held, false after release, false for another creature, and false when the event has no id; a predicate without `target` behaves exactly as before; Punishing Momentum is offered after a Grab and not after Prone. Run `npx vitest run tests/creature-events.test.mjs tests/npc-punishing-momentum-gate.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass**, plus the existing Punishing Momentum tests (`ls tests | grep -i "punishing\|npc-carry"`). PASS.
- [ ] **Step 5: Commit** `feat(#2397): Powerful Dive event and Punishing Momentum gate`.

---

### Task 4: Wiring check, audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs` if Punishing Momentum's rows move to offered, `tools/npc-self-audit.mjs` (ticket notes), `docs/architecture.md` (via `update-architecture-docs`: the new `npc-powerful-dive.mjs` and its importer)
- Test: `tests/npc-powerful-dive-wiring.test.mjs` (new)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement). Run: FAIL before Tasks 1 to 3, PASS after.
- [ ] **Step 2: Update the fixture and count**; run the coverage tests; refresh the architecture docs; run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Wyvern dives onto a Medium PC: forward and descent checked, claw rolled, Grab on a hit, then Punishing Momentum is offered the same turn and carries or Strikes the held creature; with Prone chosen it is not. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2397): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2397, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`npc-powerful-dive.mjs`) imported by `combat-leaves-4.mjs`; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 3.
- **Owner-review points:** (1) the owner approves each of the four rows at plan time (umbrella rule); (2) Grab as the AI default; (3) the forward-20 and descend-10 rule is checked on the planned path.
- **Ordering:** edits `combat-leaves-3.mjs`, `combat-leaves-4.mjs`, `creature-events.mjs` and the `dungeon-combat.mjs` seams shared with the #2833-#2835 chain and the other open plans: run one at a time.

---

## Changes at execution (#2397)

- **One PR for all four tasks** (one table module, one planner gate, one executor line, one event field and gate).
- **Plan changed: the path has no elevations.** `planNpcMove` returns grid cells only, and the module has one fly height (`FLY_ELEVATION_FT`, 10 ft). The dispatcher approved this reading (RAW: "must both move forward at least 20 feet and descend at least 10 feet"), recorded as named limits in each row's `reviewer`: (a) forward 20 is net distance: the planned walk is at least 20 ft AND its end square is at least 20 ft from the start square; (b) descend 10 is the carrier's token `elevation` at the start minus the landing elevation (the target's token `elevation`), so a grounded carrier cannot dive and a target at the carrier's own height does not qualify; (c) the carrier lands at the target's elevation once the movement ends (`landDiver`).
- **Consequence, stated for the owner:** the AI's plain Stride is a land move and no generic Fly action is offered, so a carrier on the ground is offered no dive and nothing flies it up. A dive is offered only to a carrier already airborne (a GM-placed elevated token, or one that a Fly-mode move of its own raised to the fly height). After a dive it lands, so it dives once per descent.
- **The dive logs as a Strike, not a move:** a move-plus-Strike candidate is `kind: "strike"` (`kindOf`), so `buildEvent`'s Strike branch (and the move branch) carry the new `grabbedIds`. Punishing Momentum's `kind: any` predicate reads either.
- **Free Grab is `untilNextTurn`:** it reuses `applyGrabOnHit` with the grabber's-next-turn expiry, like the other move-plus-Strike grabs; the Escape DC is left to the existing escape handling.
- Task 4's audit fixture needed no change: the four Punishing Momentum rows were already offered; their requirement gained `target: "held"` only.
