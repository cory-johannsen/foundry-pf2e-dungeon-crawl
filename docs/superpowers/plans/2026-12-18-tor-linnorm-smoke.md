# Tor Linnorm Pyroclastic Breath Smoke Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After the Tor Linnorm's Pyroclastic Breath resolves, its cone stays covered in smoke: at the start of the linnorm's next turn every creature inside takes 10d6 fire (basic Reflex DC 46) once, and a creature that ends a full round inside makes a Fortitude DC 44 save or is Blinded for 1 minute; the smoke ends after 1 minute or with the combat.

**Architecture:** One reviewed entry pinned by `descriptionHash`; a pure module (`scripts/smoke-cone.mjs`: validator, loader, matcher, the record builder, cone-membership and the per-turn rules) plus an executor that runs at the linnorm's turn start and at each creature's turn end. **Finding that changes the spec's wording:** the spell-region machinery (`scripts/spell-region.mjs`) cannot place a cone today: `spellRegionShape` handles only a burst, cylinder or emanation ("a cone, line or square has no facing or origin on the candidate"), and `placeSpellRegion` needs a spell item (the breath is an action item). So the plan reuses what is reusable (the module flag `spellRegion` with `castKey`, `expiresAtWorldTime`, `endsWithCombat`, and the existing `sweepExpiredSpellRegions` and `removeCombatSpellRegions`, which delete by that flag) and adds a small `buildConeRegionData` that makes a cone Region from the breath's own placement (origin, direction, 90-degree angle, 60 feet, the same numbers `computeConePlacements` uses). The first blast is unchanged. `dungeon-combat.mjs` gets only call-through lines (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-tor-linnorm-smoke-design.md`. Refs #2418, #2096.

## Global Constraints

- **Entry (one):** Pyroclastic Breath, Tor Linnorm (level 21), hash `0059b72a807bc0`, 2 actions, traits fire and primal. Pack text, verbatim for the smoke: "At the start of the tor linnorm's next turn, the area of the Pyroclastic Breath is covered in thick, scorching smoke that burns both the lungs and eyes, dealing an additional 10d6 fire damage to all creatures in the area (basic Reflex DC 46). A creature that spends an entire round in the smoke with open eyes must succeed at a Fortitude DC 44 save or be Blinded for 1 minute. The smoke dissipates after 1 minute; in strong winds, the smoke dissipates in 5 rounds, and in more powerful winds, it may clear even faster." The breath itself: 60-foot cone, 20d6 fire, basic Reflex DC 46, recharge 1d4 rounds (#2096, unchanged). The other Pyroclastic Breath text in the pack (`06efa6d89929a8`) is a different creature's and is not part of this entry.
- **The smoke record** (a Region flag, `flags.pf2e-dungeon-crawl.spellRegion` plus a new sibling `smoke`): `{ castKey, expiresAtWorldTime: now + 60, endsWithCombat: true, smoke: { sourceCombatantId, itemName, dcReflex: 46, dcFortitude: 44, damage: "10d6", type: "fire", blastDone: false, insideSince: { <combatantId>: <round> } } }`. The shape is the breath's own cone (origin at the linnorm's token centre, direction toward the aimed creature, 90 degrees, 60 feet).
- **The extra blast:** at the start of the linnorm's next turn (its own turn start, once; `blastDone` set before it rolls), every creature whose token centre is inside the cone rolls a basic Reflex DC 46 save and takes 10d6 fire scaled as the breath's own damage is (`DamageRoll` formula `(10d6)[fire]`, `.alter(0.5, 0)` on a success, `.alter(2, 0)` on a critical failure, nothing on a critical success), so resistances and weaknesses apply as the system computes. The linnorm and its allies in the cone are affected too (the text says "all creatures").
- **Blinded** (the spec's call, an owner-review point): "spends an entire round in the smoke" is read as a creature that **ends its own turn inside the smoke having been inside since the start of its previous turn** (`insideSince` holds the round it first stood inside; checked at its turn end). It makes a Fortitude DC 44 save, Blinded for 1 minute on a failure; the save is rolled for every creature that qualifies by position, because the module cannot see open eyes (a GM note on the card: "open eyes not checked").
- **Wind:** the strong-wind shortening is a GM note. **Left out:** open or closed eyes, wind, and the smoke blocking line of sight (the text does not say it does).
- **Display:** the card names the smoke, its DCs and its remaining time.
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2418, stays open"; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item description HTML | hash `0059b72a807bc0` on the Tor Linnorm; `system.actions.value` 2; traits fire, primal; Task 1 Step 1 prints them |
| cone placement | n/a | `computeConePlacements(combat, token, opponents, 60)` entries (origin in pixels, direction in degrees, `angle: 90`, `contained` lists); Task 1 Step 1 prints one and the `shape.contains` test it uses |
| Region | n/a | `scene.regions` documents with `flags["pf2e-dungeon-crawl"].spellRegion`; Task 1 Step 1 creates (owner-confirmed) a polygon and a cone Region on a test scene and records which shape types Foundry 14 accepts |
| world time | n/a | `game.time.worldTime` (seconds) |
| combat clock | n/a | `combat.round`, `combat.turn`, `combat.combatant` (the linnorm's turn start is the existing turn-start hook; its stamp is the one `emitTurnStart` uses) |
| creature position | n/a | token centre in pixels (`tokenCenter(token, gridSize)`, `combat-leaves.mjs` ~1448) |

Type branches: a creature inside versus outside the cone; first blast versus a repeat; a creature that entered the smoke after it began; the four save degrees; a combat that ends first.

## Review Focus

- The breath stores exactly one smoke record per cast, with the cone and the 1-minute end (Task 1).
- The extra blast happens once, at the linnorm's next turn start, only to creatures inside the cone, with the basic-save scaling (Task 2).
- A creature that stayed inside through a full round gets the Fortitude DC 44 save; one that left, or that just arrived this round, does not (Task 3).
- The smoke is removed at 1 minute and at the end of combat; an expired record rolls nothing (Task 3).
- A changed description drops the entry and the smoke is never recorded (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test drives the real breath executor, the turn-start hook and the turn-end hook with a Tor Linnorm and two creatures (one inside, one outside); it must **fail** while the entry, the record or the hooks are absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** blasting twice (Task 2); blasting a creature outside the cone (Task 2); rolling the Blinded save for a creature that just arrived (Task 3); never removing the record at combat end (Task 3); changing the hash (Task 1, pin test).

---

### Task 1: The entry, the record and the cone Region

**Files:**
- Create: `data/npc-smoke-cones.json` (one row: `key: "smoke-cone|pyroclastic-breath-tor-linnorm-0059"`, `name`, `descriptionHash`, `cone { distanceFeet: 60, angle: 90 }`, `smoke { damage: "10d6", type: "fire", reflexDc: 46, fortitudeDc: 44, blindSeconds: 60, durationSeconds: 60 }`, `reviewer`, `fixture { name, descriptionHash }`), `data/schema/npc-smoke-cones.schema.json`, `scripts/smoke-cone.mjs` (`validateSmokeTable`, `loadSmokeTable`, `getSmokeTable`, `setSmokeTable`, `smokeEntryFor(item)`, `buildSmokeRecord(entry, combatant, cone, worldTime) -> record`, `buildConeRegionData({ cone, record, castKey }) -> region data`, `coneContains(cone, point) -> boolean`)
- Modify: `scripts/dungeon-combat.mjs` (**one** call-through line after the breath resolves in `castBreathWeaponAndApplyDamage`'s caller: `await recordSmoke(...)` when `smokeEntryFor(item)` matches; no logic here), `scripts/spell-region.mjs` (export the flag name and the removal helpers' predicate so `smoke-cone.mjs` writes the same flag; no behaviour change)
- Test: `tests/smoke-cone.test.mjs` (new), `tests/spell-region.test.mjs` (neighbour; `ls tests | grep -i spell-region`)

**Interfaces:**
- Produces: the row shape; `buildSmokeRecord` returns the record in Global Constraints; `coneContains(cone, { x, y })` is the same containment `computeConePlacements`'s `shape.contains` computes, as pure geometry (origin, direction, 90-degree angle, distance in pixels).

- [x] **Step 1 (live gate, worker, read-only except the test-scene Region, which is owner-confirmed):** read the Tor Linnorm's Pyroclastic Breath from the world: hash, `system.actions.value`, traits; print one `computeConePlacements` result; create a Region from a polygon approximating the cone and, if Foundry 14 accepts one, a native cone shape on a test scene, and record which to use. Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** the row loads without problems and matches the real item; a changed text drops it; `coneContains` is true inside and false outside, on a fixture with the origin, direction and a point at the edge; `buildSmokeRecord` carries the 60-second end and `endsWithCombat: true`; `buildConeRegionData` carries the module flag with the same `castKey` form as `spell-region.mjs`; a second record for the same cast is not created. Run `npx vitest run tests/smoke-cone.test.mjs tests/spell-region.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2418): the smoke record and cone Region`.

---

### Task 2: The extra blast at the linnorm's next turn start

**Files:**
- Create: `scripts/smoke-cone-execute.mjs` (`runSmokeBlast(combat, combatant, deps)`: finds the linnorm's smoke records, skips ones with `blastDone`, sets `blastDone` first, rolls each inside creature's Reflex DC 46 through `deps.rollSave` and the `(10d6)[fire]` `DamageRoll` with the breath's own scaling, applies through `deps.applyDamage`, one card naming the smoke, its DCs and remaining time)
- Modify: `scripts/turn-start-feat-trigger.mjs` or the existing turn-start call-through in `scripts/dungeon-combat.mjs` (**one** call-through line; the module's turn-start stamp already fires once per turn)
- Test: `tests/smoke-cone-execute.test.mjs` (new)

- [x] **Step 1: Write the failing tests** (compendium-shaped and live-shaped fixtures): a creature inside takes the blast scaled by each degree; one outside takes nothing; the blast happens once even if the hook fires again; an expired record is skipped; the linnorm's own turn start only (not another creature's). Run `npx vitest run tests/smoke-cone-execute.test.mjs`: FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** `feat(#2418): the smoke blast`.

---

### Task 3: Blinded, expiry and cleanup

**Files:**
- Modify: `scripts/smoke-cone-execute.mjs` (`runSmokeTurnEnd(combat, combatant, deps)`: for the creature whose turn is ending, records `insideSince` when it first stands inside, rolls the Fortitude DC 44 save when it has been inside since its previous turn started, applies Blinded for 60 seconds through the module's condition path on a failure; the GM note "open eyes not checked"), `scripts/dungeon-combat.mjs` (**one** call-through line at turn end), `scripts/spell-region.mjs` consumers (the sweep and the combat-end removal already delete by the flag; Task 3 only asserts them)
- Test: `tests/smoke-cone-blind.test.mjs` (new)

- [x] **Step 1: Write the failing tests:** a creature inside at its turn end that was also inside at its previous turn start rolls the save and is Blinded for 60 seconds on a failure; one that just arrived rolls none; one that left rolls none; the smoke record is removed at 60 seconds (`sweepExpiredSpellRegions`) and at combat end (`removeCombatSpellRegions`), after which nothing rolls. Run `npx vitest run tests/smoke-cone-blind.test.mjs`: FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** `feat(#2418): smoke Blinded save and cleanup`.

---

### Task 4: Wiring check, audit rows and architecture

**Files:**
- Modify: `tools/npc-self-audit.mjs` and `tests/fixtures/npc-self-ability-audit.json` only if the ability is listed there (`grep -n "Pyroclastic Breath" tools/npc-self-audit.mjs tests/fixtures/*.json`), `docs/architecture.md` (via `update-architecture-docs`: the two new `scripts/` files and their importers)
- Test: `tests/smoke-cone-wiring.test.mjs` (new)

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement). Run: FAIL before Tasks 1 to 3, PASS after.
- [x] **Step 2: Refresh the audit rows if any, and the architecture docs**; run each mutation once by hand and note on the ticket.
- [x] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Tor Linnorm breathes on a test party: a cone Region appears; at its next turn start each creature inside takes the second blast once; a creature that stays in a full round makes a Fortitude save; the Region is gone after a minute. Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 4: Commit** `feat(#2418): wiring and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2418, stays open"). Do not hand-bump `module.json`. (commit done as one commit; PR and push left to the dispatcher)

---

## Gate

- **Architecture impact:** two new `scripts/` files (`smoke-cone.mjs`, `smoke-cone-execute.mjs`) imported by `dungeon-combat.mjs`; `spell-region.mjs` exports two more names. Task 4 refreshes `docs/architecture.md` (the spec said "none expected": the cone Region needs its own builder).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 3.
- **Owner-review points:** (1) the owner approves the one row at plan time (umbrella rule); (2) "a round in the smoke" is ending a turn inside having been inside since the previous turn's start; (3) the Blinded save is rolled by position regardless of open eyes; (4) the spec's "reuse the spell-region machinery" is narrowed to its flag and sweeps, because that machinery cannot place a cone.
- **Ordering:** edits `dungeon-combat.mjs` seams and `spell-region.mjs`, shared with the other open plans: run one at a time.
