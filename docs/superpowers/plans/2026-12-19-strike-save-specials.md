# Strikes With a Save on a Hit: Isolating Lash, Shadow Chain, Hat Toss Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses Isolating Lash (Soul Skelm, Transformed Bremix), Shadow Chain (Shadow Giant, Gruasha) and Hat Toss (Millindemalion), each as a reviewed ability pinned by text: a Strike or ranged attack, then the target's Will save on a hit with the effect the text names.

**Architecture:** Isolating Lash and Shadow Chain extend #2379's strike-then-save table (`data/npc-strike-save-abilities.json`, `scripts/npc-strike-save.mjs`, `npc-strike-save-execute.mjs`) with three optional entry fields, each read only by the executor: `selfConditions` (Off-Guard on the user), `extraDamageDie` (one more damage die on a hit) and `reachFeet` (reach for that Strike only), plus two executor hooks run through the existing `core` bag: `isolate` (Invisible, imperceptible to allies, through the detection matrix) and `teleportAdjacent` (Shadow Chain's teleport). Hat Toss is its own ranged attack with a choice of five hats and gets a new module `scripts/hat-toss.mjs` and table `data/npc-hat-toss.json`. `dungeon-combat.mjs` gets deps-bag and call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-strike-save-specials-design.md`. Refs #2758, #2379, #1613, #1574. Spectral Corruption is left out (#2965).

## Global Constraints

- **Pack texts (8.7.2), quoted, with the plain-text `descriptionHash` of each (printed by the planner; the worker re-prints them in Task 1 Step 1):**
  - **Isolating Lash** `09fc30201c5eb7` (2 actions; Soul Skelm, Transformed Bremix (9-10); Will DC 29): "The soul skelm makes a melee Strike trailing a wave of shadowy illusions. The skelm is Off-Guard until the start of his next turn. If the Strike is successful, the skelm increases the number of damage dice by one, and the target must attempt a Will save (DC 29). On a failure, the target becomes Invisible, inaudible, and otherwise imperceptible to its allies for 4 rounds, and it likewise can't see, hear, or otherwise perceive those allies. Regardless of the outcome, the creature is temporarily immune to Isolating Lash for 24 hours."
  - **Shadow Chain** Shadow Giant `01b7d160c39afe` (Will DC 33) and Gruasha `1e3e6fd7406f55` (Will DC 30), 2 actions: "Shadows extend the giant's chain as they make a spiked chain Strike, increasing their reach to 60 feet for that Strike. If this hits, the target must succeed at a Will save or be teleported to an empty space within the shadow giant's normal reach." The text has no incapacitation trait and no degree table (a failure and a critical failure both teleport, a success and a critical success do not).
  - **Hat Toss** `08b03ce9f554e8` (1 action; Millindemalion; Will DC 33): "The millindemalion chooses one of the effects below and makes a ranged attack roll with a +27 modifier and a range increment of 20 feet. On a hit, the target must succeed at a Will saving throw (DC 33) or experience the listed effect for 1d4+1 rounds. If the millindemalion critically succeeds at the ranged Strike, the target takes a -4 circumstance penalty on the save. A target can only wear one millindemalion hat at a time; a new hat replaces any previous hat. The hat can't be removed before the condition ends, but when the condition ends (or on a successful save), the hat falls to pieces. Befuddling Bowler: Stupefied 2. Bewitching Beret: Fascinated by the millindemalion and the beret. Dazzling Deerstalker: Dazzled. Fettering Fedora: a -10-foot circumstance penalty to Speeds. Tiring Tricorne: Slowed 1."
- **Table fields (Tasks 1 and 2):** `validateStrikeSaveTable` (`npc-strike-save.mjs` ~60 `noExtra` list) accepts, only on a `family: "strike"` entry: `selfConditions: [{ slug, durationSeconds: "untilNextTurn" }]` (the existing `degreeProblems` duration vocabulary), `extraDamageDie: true`, `reachFeet: <positive integer>`, `isolate: { seconds: 24 }` (4 rounds) and `teleportAdjacent: true` (each at most once and only with the shape the two texts use: `isolate` only with `save.type` `will`, `teleportAdjacent` only with `reachFeet`). Entries: Isolating Lash `{ key: "strike-save|isolating-lash-09fc30", ... selfConditions: [{ slug: "off-guard", durationSeconds: "untilNextTurn" }], extraDamageDie: true, save: { type: "will", dc: 29, traits: ["illusion","occult"] }, isolate: { seconds: 24 }, degrees: { criticalSuccess: { none: true, conditions: [], immuneSeconds: 86400 }, success: same, failure: { conditions: [{ slug: "invisible", durationSeconds: 24 }], immuneSeconds: 86400 }, criticalFailure: same as failure } }` (immunity "regardless of the outcome"; `applyDegree` records `immuneSeconds` itself, `npc-strike-save-execute.mjs` ~92); Shadow Chain two entries `{ ..., limb: "chain", reachFeet: 60, teleportAdjacent: true, save: { type: "will", dc: 33 | 30, traits: ["divine","shadow","teleportation"] }, degrees: { criticalSuccess: { none: true }, success: { none: true }, failure: { conditions: [] }, criticalFailure: { conditions: [] } } }`. The Strike's `limb` is the creature's own spiked-chain melee item slug (the worker reads it from the live item in Task 2 Step 1).
- **Isolating Lash (spec 1):** (a) the Off-Guard on the user is applied **before** the Strike and whether or not it hits, until the start of the user's next turn (`selfConditions`); (b) on a hit the executor rolls **one extra die of the Strike's own damage die size and type**, doubled on a critical hit (`core.doubleOnCrit`, the existing `bonusDamage` path generalised: the formula is `1d<sides>` and the type read from the Strike's first damage roll; Task 1 Step 1 prints the live damage shape); (c) a failed save gives Invisible for 4 rounds (24 seconds, the existing flagged condition path) and **the isolation**: for 24 seconds the target and each of its allies (the target's side, alive, with a token, other than the target) are `unnoticed` to each other in **both directions** in the detection matrix (`combat.flags[MODULE_ID].detection`, `{ [observerOrSneakerId]: { [otherId]: "unnoticed" } }`, `stealth-detection.mjs` shape; writes through the existing combat-leaves-2 matrix helper ~179-193), recorded in a new combat flag `isolation` `{ [targetId]: { allyIds, untilWorldTime } }` so it can be removed; removed on expiry (the world-time sweep beside the existing expiry sweeps), when the target is defeated, and at combat end, restoring only pairs this record wrote (a pair that was already in the matrix before is restored to its previous state, which the record keeps); (d) the 24-hour immunity is recorded for all outcomes (a creature already immune gets no save and no isolation: the executor's existing immunity branch).
- **Shadow Chain (spec 2):** the Strike is made with reach `reachFeet` (60 ft = 12 squares) for **that Strike only**: `strikeThenSaveTargets` and `executeStrikeThenSave` pass `entry.reachFeet` to `core.inStrikeReach` in place of the Strike's own `reachSquares` (no stored reach change on the actor). On a hit and a failed or critically failed Will save (`teleportAdjacent`), the target is teleported (`token.update(cell, { teleport: true })`, #141) to an **empty square within the giant's normal reach** (its own melee reach, `npcMeleeReachFeet`, 10 ft for a Large giant at the Strike's origin: "within the shadow giant's normal reach"), chosen by the module: the free square in that reach giving the giant's side the most flanking positions on the target (squares opposite an ally of the giant first, a count of allies that would then flank), tie-broken by the nearest to the giant, falling back to any free square; none free: the target stays and the card says so. No incapacitation. (An owner-review point: the rules let the giant choose.)
- **Hat Toss (spec 3):** a **reviewed ranged attack**, not a Strike item: new `data/npc-hat-toss.json` entry `{ key: "hat-toss|08b03c", name: "Hat Toss", descriptionHash: "08b03ce9f554e8", cost: 1, attackModifier: 27, rangeIncrementFeet: 20, save: { type: "will", dc: 33 }, criticalSavePenalty: 4, durationFormula: "1d4+1", hats: [ { name: "Befuddling Bowler", conditions: [{ slug: "stupefied", value: 2 }] }, { name: "Bewitching Beret", conditions: [{ slug: "fascinated" }], fascinatedBy: "self" }, { name: "Dazzling Deerstalker", conditions: [{ slug: "dazzled" }] }, { name: "Fettering Fedora", effect: "Compendium.pf2e.bestiary-effects.Item.<id of Effect: Fettering Fedora>" }, { name: "Tiring Tricorne", conditions: [{ slug: "slowed", value: 1 }] } ], reviewer, fixture }` (validator, loader and matcher after `npc-strike-save.mjs`; the Fedora id is read from the pack in Task 3 Step 1). Execution (`scripts/hat-toss.mjs`): the attack is one roll against the target's AC with the entry's modifier and the multiple attack penalty (this is an attack: `attacks: 1`, `mapIncrement` read and spent as a Strike does), range increments applied (-2 per increment after the first, as ranged Strikes) within 6 increments, a ranged attack provokes nothing new; on a hit the Will save is rolled (a **critical hit** gives the target a -4 circumstance penalty on the save); a failed (or critically failed) save applies the hat's effect for `1d4+1` rounds **rolled then** (durationSeconds = rounds x 6), a successful save applies nothing (the hat falls to pieces); one hat at a time: any existing module hat effect (flag `hatToss`) on the target is deleted first, and the new effect carries `flags[MODULE_ID].hatToss = { sourceActorId }`; Bewitching Beret's Fascinated names the millindemalion as its source; Fettering Fedora uses the pack effect. A miss does nothing. **The hat is chosen by the module:** each candidate `hat-toss:<hat slug>:<targetId>` is offered per hat and per legal target, scored by the target (a spellcaster or a creature with a poor Will save prefers Befuddling Bowler or Tiring Tricorne; a high-Speed target Fettering Fedora; a ranged attacker Dazzling Deerstalker; a weak Will target with allies Bewitching Beret) through a small pure `scoreHat(hat, target)`; the AI picks among them like any candidates (an owner-review point: the rules let the creature choose).
- **Display (spec 5):** each card names the Strike or attack, the save and degree, the effect and its end (Hat Toss names the hat).
- **Left out (spec 4):** Spectral Corruption (#2965); any text with another hash.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). New code outside `dungeon-combat.mjs` (#2388). Refs #2758, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| NPC ability item | `type: "action"`, `actions.value` 2 or 1, `system.description.value` HTML | the same on live creatures; Step 1 of Tasks 1-3 print `descriptionHash(renderPlain(html))` |
| the Strike | `melee` item, `system.damageRolls` `{ [id]: { damage: "2d8+10", damageType } }` | the module reads it through `core.npcStrikeActions`; Task 1 Step 1 prints a live Soul Skelm's strike action and its first damage roll to read the die size |
| detection matrix | n/a | `combat.getFlag(MODULE_ID, "detection")` `{ [sneakerId]: { [hostileId]: "unnoticed" | "undetected" | "hidden" } }`; absent pair means observed; Task 1 Step 1 confirms the AI's target choice and attack code read it for non-sneaker creatures too (`hostileAwareness`, `canTargetState`) |
| immunity window | n/a | `core.getImmunityUntil(combat, item.id, target.id)` world-time seconds (#1817), written by `applyDegree`'s `immuneSeconds` |
| token placement | n/a | `token.update({ x, y }, { teleport: true })` pixel coordinates from grid cells (`gx * gridSize`), as `combat-leaves-3.mjs` ~2311 does |
| hat effect | n/a | embedded `effect` with `flags[MODULE_ID].hatToss`; conditions through `core.applyDegree` with `durationSeconds` |

Type branches: Strike hit, critical hit, miss; each save degree; already immune; a full ring of occupied squares; each of the five hats; hat replacement; ranged increments; a target with no allies.

## Review Focus

- Off-Guard on the user lands on a miss too; the extra die and the save happen only on a hit (Task 1).
- Isolation is two-way, lasts 4 rounds, is fully undone on expiry, defeat and combat end, and never removes a pair that was in the matrix before (Task 1).
- Shadow Chain's 60 ft reach applies to that Strike only and the teleport target square is empty and within the giant's normal reach; a full ring leaves the target in place (Task 2).
- Hat Toss: one hat at a time, the rolled duration, the -4 on a critical hit, nothing on a miss or a saved Will (Task 3).
- A changed text disables its entry (Tasks 1-3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test loads the real tables, builds live-shaped Soul Skelm, Shadow Giant and Millindemalion with their targets, and runs the real candidate builders and executors (stubbed dice and saves); it must **fail** while any table entry, field handling or dispatch line is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** skipping Off-Guard on a miss (Task 1); one-way isolation (Task 1); leaving the matrix pairs after expiry (Task 1); applying the reach change to later Strikes (Task 2); teleporting on a success (Task 2); keeping two hats (Task 3); dropping the -4 on a critical hit (Task 3); changing a pinned hash (Tasks 1-3).

---

### Task 1: Isolating Lash

**Files:**
- Modify: `scripts/npc-strike-save.mjs` (`entryProblems`: `selfConditions`, `extraDamageDie`, `isolate` and their fences), `scripts/npc-strike-save-execute.mjs` (apply `selfConditions` before the Strike, `extraDamageDie` on a hit, `isolate` on a failed save through `core.isolate`), `data/npc-strike-save-abilities.json` (the Isolating Lash entry), `scripts/dungeon-combat.mjs` (**core bag line only:** `isolate`, plus the sweep call-through for expiry beside the existing expiry sweeps)
- Create: `scripts/isolating-lash.mjs` (`isolate(combat, target, allies, seconds, deps)`, `releaseIsolation(combat, targetId, deps)`, `sweepIsolations(combat, worldTime, deps)`)
- Test: `tests/npc-isolating-lash.test.mjs`, `tests/isolating-lash.test.mjs`; regression `tests/npc-strike-save-table.test.mjs`, `tests/npc-strike-save-execute.test.mjs` (`ls tests | grep strike-save`) unchanged

**Interfaces:**
- Produces: `isolate(combat, target, allies, seconds, deps) -> Promise<{ pairs: number }>` writes the two-way `unnoticed` pairs, remembering each pair's previous state in `isolation[targetId]`; `releaseIsolation(combat, targetId, deps)` restores them; `sweepIsolations(combat, worldTime, deps)` releases those past `untilWorldTime` or whose target is defeated; never throw.

- [ ] **Step 1 (live gate, worker, read-only):** on a live Soul Skelm print Isolating Lash's hash (expect `09fc30201c5eb7`; otherwise stop and tell the dispatcher), its strike action slug and first damage roll (die size and type), and confirm that a `unnoticed` pair between two NPC creatures in the detection matrix stops the AI choosing the other as a target (read `canTargetState`/`hostileAwareness` use in the candidate builders; no live write); paste on #2758.
- [ ] **Step 2: Write the failing tests:** table: the entry validates; the three new fields are rejected on a `trigger` entry and with another shape; a changed text drops the entry; executor: Off-Guard on the user is applied before the Strike, on a miss too; the extra die is rolled only on a hit with the Strike's die size and type and doubled on a critical hit; a failed or critically failed save applies Invisible for 24 seconds and `isolate` with the target's allies; a success and a critical success apply none but record the 24-hour immunity; an already immune target gets no save; `isolate` writes both directions for each ally, remembers prior pair states, and `releaseIsolation`/`sweepIsolations` restore exactly those; a target defeated or a combat end releases; a failing matrix write leaves the Invisible and adds a GM line. FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run:** `npx vitest run tests/npc-isolating-lash.test.mjs tests/isolating-lash.test.mjs tests/npc-strike-save-table.test.mjs tests/npc-strike-save-execute.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2758: Isolating Lash`).

### Task 2: Shadow Chain

**Files:**
- Modify: `scripts/npc-strike-save.mjs` (`reachFeet`, `teleportAdjacent` and their fences), `scripts/npc-strike-save-execute.mjs` (`strikeThenSaveTargets` and `executeStrikeThenSave` use `entry.reachFeet`; on a failure `core.teleportAdjacent`), `data/npc-strike-save-abilities.json` (two entries), `scripts/dungeon-combat.mjs` (**core bag line only:** `teleportAdjacent`)
- Create: `scripts/shadow-chain.mjs` (`teleportSquare(combat, giant, target, deps)`, `teleportAdjacent(combat, giant, target, deps)`)
- Test: `tests/npc-shadow-chain.test.mjs`, `tests/shadow-chain.test.mjs`

**Interfaces:**
- Produces: `teleportSquare(combat, giant, target, deps) -> cell | null` (pure over `deps.freeCells(giant, reachFeet)`, `deps.alliesOf(giant)`, `deps.flankCount(cell, target, allies)`); `teleportAdjacent(...) -> Promise<{ moved: boolean, note: string }>` (never throws).

- [ ] **Step 1 (live gate, worker, read-only):** on a live Shadow Giant print the hash (expect `01b7d160c39afe`; Gruasha `1e3e6fd7406f55`), its chain Strike's slug and reach, and the helper that lists free squares around a token (`fallbackLanding`'s neighbours, `combat-leaves.mjs` ~2320, or the occupancy reader); paste on #2758.
- [ ] **Step 2: Write the failing tests:** table: both entries validate, `reachFeet` and `teleportAdjacent` rejected elsewhere, `teleportAdjacent` without `reachFeet` rejected; targets: a foe at 55 feet is reachable for this Strike, 65 is not, and the actor's own reach is unchanged afterwards; on a hit and a failed or critically failed save the target is teleported with `{ teleport: true }` to an empty square within the giant's normal reach, preferring the square giving the giant's side most flanking, tie by nearest, any free square otherwise; a full ring leaves the target in place with the note; a success and a critical success do not move it; a miss makes no save. FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run:** `npx vitest run tests/npc-shadow-chain.test.mjs tests/shadow-chain.test.mjs tests/npc-strike-save-execute.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2758: Shadow Chain`).

### Task 3: Hat Toss

**Files:**
- Create: `scripts/hat-toss.mjs` (`validateHatTossTable`, `loadHatTossTable`, `getHatTossTable`, `setHatTossTable`, `hatTossEntryFor`, `hatTossCandidates`, `scoreHat`, `executeHatToss`), `data/npc-hat-toss.json` (one entry)
- Modify: `scripts/dungeon-combat.mjs` (**call-through only:** the candidates beside the other reviewed-ability entries, the `executeHatToss` dispatch branch, and the four places any new candidate family registers: `buildFeatVocabulary`, the entries line, the dispatch line, `form-state.mjs`)
- Test: `tests/npc-hat-toss-table.test.mjs`, `tests/hat-toss.test.mjs`

**Interfaces:**
- Consumes: the existing attack-roll helpers a ranged NPC attack uses (the worker finds the one `npcStrikeSeries` calls for a ranged `melee` item, Step 1) and `core.rollSave`, `core.applyDegree`, `core.getAgentTurnState`.
- Produces: `hatTossCandidates(combat, combatant, item, deps) -> candidate[]` (one per hat and legal target within 6 range increments, with a line of sight; `[]` when the text drifted); `executeHatToss(combat, combatant, candidate, deps) -> Promise<{ performed, attacks: 1, text, tone, gmNote? }>` (`performed: false` spends nothing: the target gone, out of range or the text drifted).

- [ ] **Step 1 (live gate, worker, read-only):** on a live Millindemalion print Hat Toss's hash (expect `08b03ce9f554e8`), whether a ranged attack roll with a custom modifier can be rolled through the system (read the strike-roll path for a ranged NPC item and the `Check` enricher `millindemalion-hat-toss`), and the pack id of `Effect: Fettering Fedora`; paste on #2758.
- [ ] **Step 2: Write the failing tests:** table: the entry validates, five hats exactly, a changed text or a hat missing is rejected; candidates: one per (hat, target) in range, none beyond 6 range increments or without sight, scored order from `scoreHat`; execution: one attack roll (MAP applied and spent), a miss does nothing; a hit rolls the Will save and a critical hit applies the -4 circumstance penalty to it; a failure applies the hat's conditions for `1d4+1` rounds rolled now (stubbed dice 2 and 5 give 12 s and 30 s... as rounds x 6), a success applies nothing; Bewitching Beret's Fascinated names the millindemalion; Fettering Fedora creates the pack effect; a second hat deletes the first (flag `hatToss`) before applying; a throwing step leaves the earlier ones and adds a GM line. FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run:** `npx vitest run tests/npc-hat-toss-table.test.mjs tests/hat-toss.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2758: Hat Toss`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/strike-save-specials-wiring.test.mjs`

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red): FAIL while any wiring is absent.
- [ ] **Step 2: Fix any wiring gap the test finds.**
- [ ] **Step 3: Run:** `npx vitest run tests/strike-save-specials-wiring.test.mjs tests/npc-isolating-lash.test.mjs tests/npc-shadow-chain.test.mjs tests/hat-toss.test.mjs`, the whole-scripts scan guards (the dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [ ] **Step 5: Architecture:** `update-architecture-docs` (three new `scripts/` files, a new reviewed table and imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Soul Skelm Lashes a PC: Off-Guard on the skelm, one extra die on a hit, a failed Will makes the PC Invisible and unnoticed to and from its allies for 4 rounds (the allies' tokens no longer selectable as targets for it), a second Lash is refused for 24 hours; a Shadow Giant Chains a PC at 50 feet and teleports it beside the giant on a failed Will; a Millindemalion tosses a hat at a PC and the effect lasts the rolled rounds, a second hat replaces it. Note results on the ticket.
- [ ] **Step 7: Commit** (`#2758: wire the strike-save specials`).

---

## Gate

- **Architecture impact:** three new `scripts/` files, a new reviewed table and new executor fields; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) the module chooses the Shadow Chain teleport square and the Hat Toss hat (the rules let the creature choose); (2) Isolating Lash's imperceptibility is modeled through the detection matrix (the spec), recorded in its own `isolation` flag so only the pairs it wrote are undone; (3) "increases the number of damage dice by one" is read as one more die of the Strike's own size and type, doubled on a critical hit; (4) Hat Toss is a ranged attack that spends and takes the multiple attack penalty as a Strike does (the text calls it a "ranged Strike" in its critical-success line); (5) Shadow Chain teleports on a failure and a critical failure alike (the text has no degree split).
- **Ordering:** Tasks 1 and 2 share `npc-strike-save.mjs` and `npc-strike-save-execute.mjs`: do 1, then 2; Task 3 is independent. The `dungeon-combat.mjs` seams overlap other open plans: run one at a time.
