# Counteracting Abilities Implementation Plan (Arcane Consumption, Inhale Light, Drain Light)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Four hash-pinned prose-table entries let the AI use Arcane Consumption (Hexmoth +16, Hexworm +11), Inhale Light (Torcheater) and Drain Light (Shimmerthief) against targets whose counteract rank and DC the module has recorded; an unresolvable target is never offered.

**Architecture:** One shared reader (`scripts/npc-counteract-targets.mjs`) returns the recorded counteract targets (lit fire sources from #1078's registry, and effects carrying #1105's recorded rank and DC) with the numbers `rollCounteract` needs. Three new prose ops (`counteractLight`, `drainLight`, `consumeMagic`) run through `npc-prose-execute.mjs` and are offered by `npc-prose-abilities.mjs` per resolvable target, the way Drench's per-square candidates are. Inhale Light's success rider is the system's own bestiary effect `Effect: Inhale Light`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-counteracting-abilities-design.md`; builds on #1078 (`fire-sources.mjs`, `extinguishFires`), #1105 (recorded counteract data), #1021 (`counteract.mjs`), #1047 (`npc-dispel.mjs` side rule).

## Global Constraints

- Hashes (pf2e 8.7.2 packs, `descriptionHash` of `scripts/npc-prose-table.mjs`): Arcane Consumption Hexmoth `0b960b3276c0e1` (+16), Hexworm `1d8aaefa754361` (+11); Inhale Light (Torcheater) `12f5beb7831f5e`; Drain Light (Shimmerthief) `08bd99c393692e`. A changed text drops the entry.
- Inhale Light: 1 action for a source within the Torcheater's reach, 2 actions for a source within 30 ft it can perceive; a non-magical flame is extinguished automatically; a magical fire or light is counteracted at rank 2 with +8. On a successful counteract only: reach 10 ft, +5 status Speed, fast healing 2 until the end of its next turn plus rounds equal to the counteracted effect's rank, physical resistance 2 while solid (the pack effect `ANZPiu3eb3byDRUk`, `Effect: Inhale Light`).
- Drain Light: 2 actions; a light source within 30 ft; its spell attack is the counteract check; counteracted heals 2d8+10, critical success 4d8+20.
- Arcane Consumption: 1 action; an adjacent creature's magical effect; the stated modifier; success ends the effect and heals 2d8. The unattended magic item clause is not modelled (#2334).
- The counteract rank of an NPC without a stated one is half its level rounded up (Player Core), as `counteractFireSource` does today.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1956, stays open".

## Live shape of the fields read

Checked from the module's source and the system's pack data (no live query by the planner; Task 1 Step 1 is a read-only live check the worker runs, with the owner's confirmation if it needs a Foundry REST call).

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| fire source | n/a (registry builds plain objects) | `{ id, kind, magical, spellRank?, casterDc?, lit, position, width, height, tokenId? }`: numbers or absent, from `fireSourcesOnScene(scene)` |
| fire flag on a token | `doc.flags[MODULE_ID].fireSource` plain object | read both `doc.flags?.[MODULE_ID]?.fireSource` and `doc.getFlag(...)` (the registry already does) |
| recorded effect (#1105 marker) | n/a | an effect Item on `actor.itemTypes.effect` (an Array); recorded numbers in `flags[MODULE_ID].saveOutcome` = `{ kind, spell, rank, counteractDC, counteractRank, counteractLevel, sourceActorUuid, sourceTokenId }`; read with `outcomeOf(effect)` |
| recorded curse | n/a | the curse flag read by `curseOf(effect)` has `counteractLevel` and `counteractDC` (no rank): rank is `counteractRank({ level })` |
| NPC spell DC | `system.attributes.spellDC.value` | derived number (`creatureSpellDc` reads it, else the first spellcasting statistic) |
| NPC reach | n/a | `actor.system.attributes.reach.base` derived number (Task 2 Step 1 verifies) |
| `combatant.token` | n/a | a TokenDocument in `combat.combatants`, a Token object elsewhere: the existing `combatant.token?.document ?? combatant.token` idiom |

Type branches: a recorded effect has `counteractRank` (a marker) or only `counteractLevel` (a curse); a fire source has both `casterDc` and `spellRank` finite (resolvable) or one missing (not). Every test below includes both.

## Review Focus

- A fire or effect with no recorded DC or rank is never offered and never rolled; the GM gets "counteract by hand" only where the entry is offered for another target (Task 1, 2, 3, 4).
- A non-magical flame put out by Inhale Light gives no rider (nothing was counteracted); a failed counteract gives none (Task 2).
- The Arcane Consumption AI never frees its own side's victim: it never targets an effect its own side applied (Task 4).
- Inhale Light's cost follows distance (1 action in reach, 2 beyond up to 30 ft) and a source beyond 30 ft is never offered (Task 2).
- A critical success on Drain Light heals 4d8+20, a success 2d8+10, a failure nothing (Task 3).
- A text change disables each entry (Task 5).

## Planner findings

- **Only fires are counteractable lights.** `fire-sources.mjs` records `casterDc` and `spellRank` for fires only. Ambient and token lights in `light-adapter.mjs` carry a `magical` flag and a `rank` but no DC, and a token light (a carried torch, the Light cantrip) is read as non-magical. So "a magical light" is resolvable only when a GM tags it as a registry fire (`flags[MODULE_ID].fireSource { magical, spellRank, casterDc }`); everything else stays "counteract by hand". Drain Light, which always rolls against a recorded DC, is therefore offered only against magical registry sources with both numbers.
- **The rider is not automatic on a flame.** The text grants it "if the torcheater successfully counteracts an effect"; the automatic extinguish of a non-magical flame is not a counteract.
- **The pack already has the rider as an effect** (`effect-inhale-light.json`, `ANZPiu3eb3byDRUk`: `Resistance` physical 2 with a bronze exception, `AdjustStrike` reach-10, +5 `land-speed` status, `FastHealing` 2, 6 rounds). `applyBestiaryEffect` (dungeon-combat.mjs ~20083) cannot override the duration, so Task 2 gives it an option `durationRounds` (value, unit rounds, expiry turn-end); the duration is `1 + rank` rounds.
- **Own-side rule.** Recorded effects today are applied by NPC spells and curses onto player characters, so on the AI's side nearly every recorded effect is its own side's. Arcane Consumption follows #1047's rule (never consume an effect the NPC's own side applied), so it is offered only for effects whose recorded source is on the opposing side, which today means few or none until player-side effects are recorded. This is the one finding that may make the Arcane Consumption entries rarely offered; it is the spec's own condition and not widened here (owner-review point).
- **Spec drift.** The spec's "reads #1105's recorded counteract rank/DC on the effects it applies" matches the markers; curses carry a level, not a rank (Task 1 handles both).

---

### Task 1: The shared counteract targets and roll

**Files:**
- Create: `scripts/npc-counteract-targets.mjs`
- Modify: `scripts/npc-prose-execute.mjs` (`counteractFireSource` becomes a thin caller of the shared roll)
- Test: `tests/npc-counteract-targets.test.mjs` (new), `tests/npc-prose-execute-fires.test.mjs` (the existing Drench tests: `grep -ln counteractFireSource tests/`)

**Interfaces:**
- Produces: `resolvableFire(source) => boolean` (lit, finite `casterDc` and `spellRank`, magical); `recordedEffectsOn(actor, { sideIds = [] } = {}) => [{ effect, dc, rank, sourceActorUuid }]` for effects on `actor.itemTypes.effect` whose `saveOutcome` has a finite `counteractDC` and a finite `counteractRank` (or, for a curse, `counteractDC` and `counteractLevel` giving `counteractRank({ level })`), excluding any whose `sourceActorUuid` is in `sideIds`; `rollRecorded({ modifier, counteractorRank, dc, targetRank, rng }) => { total, degree, counteracted }` (`rollCounteract` plus the roll's degree); `npcCounteractRank(actor, statedRank) => number` (the stated rank, else `counteractRank({ level })`).
- Unchanged: `counteractFireSource(combatant, item, source, rng)` returns what it returns today (Drench's tests pin it).

- [x] **Step 1 (live check, worker):** read-only: on a live actor with a recorded Charm marker and a curse, print the effect's `flags` and the item type collection class, and `actor.system.attributes.reach.base` for a Torcheater; record on the ticket. Differences from the table above go into this task's fixtures.
- [x] **Step 2: Write the failing tests.** `resolvableFire`: lit magical with both numbers true; missing `casterDc`, missing `spellRank`, unlit, non-magical false. `recordedEffectsOn`: a Charm marker (`counteractDC`, `counteractRank`) is returned with those numbers; a curse effect with only `counteractLevel` 5 returns rank 3; an effect with no record, a non-finite DC, or a `sourceActorUuid` in `sideIds` is not returned; the actor's `itemTypes.effect` as an Array and as a collection with `.contents` both work. `rollRecorded` with a stubbed `rng` returns `counteracted` per `counteractOutcome` for each degree; `npcCounteractRank(actor, 2)` is 2 and `(actor)` is half level up.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-counteract-targets.test.mjs` FAIL.
- [x] **Step 4: Implement** the module and point `counteractFireSource` at `rollRecorded`/`npcCounteractRank`.
- [x] **Step 5: Run to verify they pass,** plus the Drench tests. PASS.
- [x] **Step 6: Commit** `feat(#1956): shared recorded-counteract targets and roll`.

---

### Task 2: Inhale Light

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_OPS`, validation of `counteractLight`), `scripts/npc-prose-execute.mjs` (`runStep` case), `scripts/npc-prose-abilities.mjs` (candidates), `scripts/dungeon-combat.mjs` (`proseDeps`: `fireSourcesWithin(combatant, feet)`, and `applyBestiaryEffect` option `durationRounds`), `data/npc-prose-abilities.json` (entry `inhale-light|torcheater`)
- Test: `tests/npc-prose-inhale-light.test.mjs` (new), `tests/npc-prose-table.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: step `{ op: "counteractLight", modifier: 8, rank: 2, reachFeet: <creature reach>, farFeet: 30, farCost: 2, riderEffect: "Compendium.pf2e.bestiary-effects.Item.ANZPiu3eb3byDRUk" }`; entry `{ key: "inhale-light|torcheater", name: "Inhale Light", cost: 1, requirements: [], steps: [that step], limitations, summary, reviewer, fixture: { name: "Inhale Light", cost: 1, descriptionHash: "12f5beb7831f5e" } }`; candidates one per lit registry fire the creature can reach: `cost` 1 when within its reach, 2 when within 30 ft and not in reach, `point` the source's position, only for a non-magical fire or a `resolvableFire` one; `applyBestiaryEffect(..., { durationRounds })` sets `system.duration = { value: durationRounds, unit: "rounds", expiry: "turn-end", sustained: false }`.
- Execution: a non-magical flame is put out through `deps.extinguishFire`, no rider; a magical one rolls `rollRecorded({ modifier: 8, counteractorRank: 2, dc: source.casterDc, targetRank: source.spellRank })`, extinguishes on success and then grants the rider with `durationRounds = 1 + source.spellRank`; a failure reports the roll and spends the action; a source that is no longer lit or resolvable aborts the action unspent.

- [x] **Step 1: Write the failing tests.** Offered: a lit non-magical torch in reach (1 action), a magical fire with both numbers 20 ft away (2 actions); not offered: a magical fire without `casterDc`, a fire 40 ft away, an unlit fire, an oversized non-magical fire (`isOversizedFire`). Executed: a torch is extinguished and no effect is created; a magical fire with a stubbed counteract success is extinguished and the rider is created with `durationRounds` 1 + rank (rank 3 gives 4); a failed counteract extinguishes nothing and creates no rider; a text change (hash drift) drops the entry. Live-shape cases: the fire as a registry object and a creature reach read from `system.attributes.reach.base`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-prose-inhale-light.test.mjs tests/npc-prose-table.test.mjs` FAIL.
- [x] **Step 3: Implement** the op, candidates, deps and the entry. The rider uses `selfEffect`-style creation through `deps.createLinkedEffect` with the duration option.
- [x] **Step 4: Run to verify they pass.** PASS, plus `npx vitest run tests/npc-prose-abilities.test.mjs` (`ls tests | grep npc-prose-abilities`).
- [x] **Step 5: Commit** `feat(#1956): Inhale Light`.

---

### Task 3: Drain Light

**Files:**
- Modify: `scripts/npc-prose-table.mjs`, `scripts/npc-prose-execute.mjs`, `scripts/npc-prose-abilities.mjs`, `data/npc-prose-abilities.json` (`drain-light|shimmerthief`)
- Test: `tests/npc-prose-drain-light.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; the fire-in-range dep from Task 2 (`fireSourcesWithin`).
- Produces: step `{ op: "drainLight", rangeFeet: 30, heal: "2d8+10", critHeal: "4d8+20" }`; entry `drain-light|shimmerthief` (cost 2, fixture hash `08bd99c393692e`); candidates one per magical, lit, `resolvableFire` registry source within 30 ft; execution rolls `rollRecorded` with `modifier = creatureSpellDc(actor) - 10` (an NPC's spell attack modifier is its spell DC minus 10, as `counteractFireSource` already assumes), `counteractorRank` `npcCounteractRank(actor)`; a counteracted source is extinguished and the creature heals `heal` (`critHeal` on a critical success) through the `heal` op's dep path (`rollTotal`, `healActor`, capped at max HP); a miss does nothing.

- [x] **Step 1: Write the failing tests.** Offered for a magical fire with both numbers in 30 ft; not offered for a non-magical flame, a missing DC or rank, or 31 ft; success heals the rolled `2d8+10` (stub `rollTotal`) and extinguishes; critical success rolls `4d8+20`; failure and critical failure change nothing; healing is capped at maximum HP; a text change drops the entry.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-prose-drain-light.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1956): Drain Light`.

---

### Task 4: Arcane Consumption

**Files:**
- Modify: `scripts/npc-prose-table.mjs`, `scripts/npc-prose-execute.mjs`, `scripts/npc-prose-abilities.mjs`, `scripts/dungeon-combat.mjs` (`proseDeps`: `adjacentRecordedEffects(combat, combatant)` and `endRecordedEffect`), `data/npc-prose-abilities.json` (`arcane-consumption|hexmoth`, `arcane-consumption|hexworm`)
- Test: `tests/npc-prose-arcane-consumption.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 (`recordedEffectsOn`, `rollRecorded`).
- Produces: step `{ op: "consumeMagic", modifier: 16 | 11, heal: "2d8" }`; entries `arcane-consumption|hexmoth` (hash `0b960b3276c0e1`, +16) and `arcane-consumption|hexworm` (hash `1d8aaefa754361`, +11), cost 1, `limitations` naming the unattended magic item clause; `deps.adjacentRecordedEffects(combat, combatant)` returns `{ effect, holderCombatantId, dc, rank }` for each creature within 5 ft (any side) via `recordedEffectsOn(actor, { sideIds })` with `sideIds` the actor uuids of the consumer's own side (the helper at dungeon-combat.mjs ~21179); candidates one per resolvable effect (the highest rank first, at most three); execution rolls at the entry's modifier with `npcCounteractRank(actor)`, on success deletes the effect (the dep reports a failed delete as a note, never throws) and heals through the `heal` dep path.

- [x] **Step 1: Write the failing tests.** Offered for a Charm marker an opposing-side source applied to an adjacent creature; not offered for an effect with no record, one its own side applied (#1047's rule), a non-adjacent holder, or an effect already gone; a success deletes the effect and heals (stubbed `rollTotal`); a failure keeps it and heals nothing; hexmoth uses +16 and hexworm +11; a curse (level only) resolves to the right rank; a text change drops either entry.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-prose-arcane-consumption.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1956): Arcane Consumption`.

---

### Task 5: The audit and the version bump

**Files:**
- Modify: `tests/fixtures/npc-prose-audit.json` and any other audit listing these abilities (`grep -ln "Arcane Consumption\|Inhale Light\|Drain Light" tests/fixtures/*.json`), with their count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the Hexmoth, Hexworm, Torcheater and Shimmerthief rows (four entries) to offered, with the unattended magic item clause and the own-side rule in their notes, and changes nothing else.
- [x] **Step 2: Update the count constants.**
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/npc-counteract-targets.test.mjs tests/npc-prose-inhale-light.test.mjs tests/npc-prose-drain-light.test.mjs tests/npc-prose-arcane-consumption.test.mjs tests/npc-prose-table.test.mjs tests/module-manifests.test.mjs` plus the Drench and prose-abilities tests PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1956): counteracting abilities audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1956, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file, `scripts/npc-counteract-targets.mjs`, imported by `npc-prose-execute.mjs` and `npc-prose-abilities.mjs`: run `update-architecture-docs` in the same PR (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a Torcheater puts out a torch and then counteracts a GM-tagged magical light and gains the rider; a Hexmoth ends a recorded effect an opposing-side source applied; a Shimmerthief drains a magical fire.
- **Owner review points:** (1) magical lights other than registry fires have no recorded DC, so they stay "counteract by hand" and are not offered; (2) the own-side rule leaves Arcane Consumption few targets until player-side effects are recorded; (3) no rider when Inhale Light only extinguishes a non-magical flame; (4) the rider's duration is `1 + rank` rounds ending at turn end; (5) the unattended magic item clause stays out (#2334).
