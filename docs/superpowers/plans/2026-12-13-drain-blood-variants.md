# Drain Blood Variants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Sabosan, Drainberry Bush, Strangleroot, Fulthrethu and Anophilex each use their own Drain Blood as the text says, instead of being left out.

**Architecture:** The five texts are entries in #2023's grab-save table (`data/npc-grab-save-abilities.json`), so the existing offer wiring (`grabSaveCandidates`, the vocabulary entry, the executor seam) carries four of them; a new pure module `scripts/npc-drain-variants.mjs` validates and matches them and a new `scripts/npc-drain-variants-apply.mjs` resolves them (`applyGrabSave` delegates with one line). The Anophilex's passive rider has no candidate: a new `scripts/drain-blood-rider.mjs` runs after its jaws Strike hits, called from the two existing rider call sites.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-drain-blood-variants-design.md` (#2369); builds on `docs/superpowers/plans/2026-12-12-grab-save-drain.md` (#2023) and #1684's `drainStep`. None of the five texts says "until healed", so #2367's code is not needed, but #2367 and #2368 edit the same grab-save files: run them one at a time (see the gate).

## Global Constraints

- Entries (pf2e 8.7.2, one per distinct text, pinned by `descriptionHash` computed from the real items; the matcher also checks the item's own `@Check` DC and `@Damage`). The abilities are named `Drain Blood` on all five.

| Carried by | Hash | Cost | Requirement | Resolution |
|---|---|---|---|---|
| Sabosan (L5) | `17edea0b78f75a` | 1 | the user holds a Grabbed or Restrained creature | Fortitude DC 22, **not basic**: failure or critical failure: Drained 1 (never lowering a higher value); the sabosan gains temp HP equal to the HP the creature actually lost to the Drained, read from its HP before and after the condition is applied |
| Drainberry Bush (L7) | `1d1da8f4c97465` | 1 | the user holds at least one living creature Grabbed | every creature it holds rolls Fortitude DC 25: failure `(2d8+10)` piercing and Drained 1; critical failure double damage and Drained 2; success none; GM note: a cluster of blood berries grows per creature damaged |
| Strangleroot (L7) | `025b9ec18a45ea` | 2 | the user holds a Restrained creature | no save: `3d10` bleed; a creature not yet Drained becomes Drained 1 and the strangleroot regains HP equal to the bleed damage dealt; an already-drained creature's Drained rises by 1, no healing, and it dies at Drained 5 (`drainStep`, kill at 5); GM notes: "blood engorged" (no rule given) and "drained decreases by 1 per hour" (#2746) |
| Fulthrethu (L5) | `1e297d16a0cbb3` | 1 | an adjacent Restrained or Unconscious creature (held or not) | no save: Drained 1 as a floor (no change at 1 or more); the fulthrethu gains `4d4` temp HP; the 1-minute duration is not tracked (entry limitation) |
| Anophilex (L11) | `051f09d7bd1bcf` | passive | its Strike whose attack effects include `drain-blood` (the Jaws) hits a creature taking persistent bleed damage | the creature rolls Fortitude DC 30 (not basic): failure Enfeebled 1, critical failure Enfeebled 2; the anophilex gains Quickened on the following round, its extra action only for Strike or Stride (#1772's `restrictedQuickenedSource`, `round: combat.round + 1`) |

- Targets are opponents only (a willing or allied creature is never drained, as in #1684 and #2023).
- Held means the live grab record plus a still-present Grabbed or Restrained condition (`currentGrabTargets`, as #2023's `heldGrabbedOrRestrained`); an unreadable holder is never offered.
- The AI offers the four candidate abilities when the requirement holds; the Anophilex rider has no candidate. Reach for the candidates is the user's melee reach, except the Fulthrethu's adjacency (5 ft, footprint-aware, `pf2eDistanceFeet <= 5`).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2369, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| HP | `system.attributes.hp { value, max, temp }` | numbers on the prepared actor. Whether Drained lowers `hp.value` synchronously after `applyCondition` resolves is unconfirmed: Task 2 Step 1 reads it live (before, after, and after a short wait) and the Sabosan reads HP only after that settled point; if the live read shows no change the temp HP is 0 with a GM note |
| Drained | n/a | `actor.getCondition("drained")?.value` (a number); `applyConditionWithReactions` raises to a value and never lowers (`"negated"` possible) |
| persistent bleed | `system.persistent` | a condition item: `slug === "persistent-damage"` and `system.persistent.damageType === "bleed"` on `actor.conditions` (the `drainCandidates` read, `combat-leaves-3.mjs` ~2064); Task 3 Step 1 prints it on a bleeding PC |
| strike rider | `system.attackEffects.value` Array on the melee item (`["drain-blood"]`) | the Strike action's `item.system.attackEffects.value` (`dungeon-strike-riders.mjs` header: a real Array); `extractRiderEffects(strike, actor.items)` finds the Drain Blood item |
| held creatures | grab record | `currentGrabTargets(combat, combatant)` (`[{ target }]`, `combat-leaves-3.mjs` ~2108) |
| restricted extra action | n/a | effect flag `restrictedQuickened { restrictTo: ["strike","stride"], round }`, seeded by `seedRestrictedExtraActions` (`combat-leaves.mjs` ~2022) on the combatant's turn in that round; `restrictTo` values are candidate types (`extraActionPermits`, `agent-candidates.mjs` ~145) |
| table entry | `data/npc-grab-save-abilities.json` | entries `{ key: "grab-save|<slug>", ability, name, descriptionHash, requires, ... }`; this plan adds five abilities with their own field sets (below) |

Type branches: each requirement (Grabbed or Restrained, Grabbed only, Restrained only, adjacent Restrained or Unconscious, a jaws hit on a bleeding target); basic vs not; each save degree; already drained vs not; Drained at 4 (kill at 5); Drained already above the floor; zero HP lost; several grabbed creatures; a Strike that misses or has another attack effect.

## Review Focus

- A successful save changes nothing for the Sabosan and the Drainberry (the Drainberry's success deals no damage: its save is not basic) (Task 2).
- The Sabosan's temp HP follow the actual HP drop, 0 when none (Task 2).
- The Drainberry rolls once per held creature, not once for the first target, and a creature that is not held is untouched (Task 2).
- The Strangleroot heals only on a first drain and kills at Drained 5; the Fulthrethu never lowers a higher Drained (Task 2).
- The Anophilex rider runs on a hit only, only against persistent bleed and only on its jaws; a miss or another Strike never grants Quickened (Task 3).
- The old GM reminder for the `drain-blood` rider no longer posts once the rider is automated (Task 3).

## Planner findings

- **One table, a separate pure and apply module.** Reusing the grab-save table means no new loader or wiring in `dungeon-combat.mjs` (CLAUDE.md: new code goes in new modules); `entryProblems`, `grabSaveEntryFor`, `grabSaveTargets` and `applyGrabSave` each get a one-line delegation, with the variant logic in the two new files.
- **The Anophilex has no candidate and sits in the same table.** Its entry has `requires: "strikeRider"`; `grabSaveCandidates` returns `[]` for it, and `drain-blood-rider.mjs` reads the entry by name and hash. Its Strike already carries `attackEffects: ["drain-blood"]`; today the GM gets only the rider reminder.
- **Restricted Quickened already exists** (#1772, used by Extract Bones, `applyNpcExtractBones`); the Anophilex reuses `restrictedQuickenedSource`, so no new expiry code. "On the following round" is read as `round + 1`, as Extract Bones does.
- **AI preference for the jaws Strike against a bleeding target** (spec design 7): a search of `agent-*.mjs` finds no Strike-target scoring seam that reads conditions. Task 3 Step 5 looks for one; if there is no small seam the preference is deferred and recorded on the ticket rather than inventing a scoring layer (the rider still runs whenever the AI Strikes a bleeding target).
- **Drainberry candidates:** the offer returns one candidate (the first held creature); the executor expands to every held creature at resolution (`entry.scope: "allHeld"`), as the text says "all creatures it has grabbed".
- **Shared files:** #2367 adds `bloodDrain` and the `heldGrabbed` requirement and #2368 adds `lastStrike` in the same files. If #2367 has merged, reuse its `heldGrabbed` and `grantTempHp` dep instead of adding them; otherwise add them identically.

---

### Task 1: The entries, the validator and the offer

**Files:**
- Create: `scripts/npc-drain-variants.mjs` (`VARIANT_ABILITIES`, `variantProblems(entry)`, `variantMatches(item, entry)`, `variantTargets({ combatant, entry, pool, deps })`, `describeVariantOffer(entry, targetName)`)
- Modify: `scripts/npc-grab-save.mjs` (`ABILITIES`, `REQUIRES`, and one delegation each in `entryProblems`, `grabSaveEntryFor`, `grabSaveTargets`, `describeGrabSaveOffer`), `scripts/combat-leaves-3.mjs` (`grabSaveCandidates` ~2085: skip `requires: "strikeRider"` entries, pass `adjacent` and `heldIds` deps), `data/npc-grab-save-abilities.json` (five entries)
- Test: `tests/npc-drain-variants-table.test.mjs` (new), `tests/npc-grab-save-offer.test.mjs` (extend)

**Interfaces:**
- Produces: abilities `sabosanDrain`, `drainberryDrain`, `strangleDrain`, `fulthrethuDrain`, `anophilexDrain`; field sets: Sabosan `{ requires: "heldGrabbedOrRestrained", save: "fortitude", dc: 22, onFail: { conditionSlug: "drained", value: 1 }, tempHpFromHpLost: true }`; Drainberry `{ requires: "heldGrabbed", scope: "allHeld", save: "fortitude", dc: 25, damage: { formula: "2d8+10", type: "piercing" }, onFail: { conditionSlug: "drained", value: 1 }, onCritFail: { conditionSlug: "drained", value: 2, damageMultiplier: 2 } }`; Strangleroot `{ requires: "heldRestrained", damage: { formula: "3d10", type: "bleed" }, firstDrain: { conditionSlug: "drained", start: 1, killAt: 5, healDealt: true } }`; Fulthrethu `{ requires: "adjacentRestrainedOrUnconscious", floor: { conditionSlug: "drained", value: 1 }, tempHpRoll: "4d4" }`; Anophilex `{ requires: "strikeRider", attackEffect: "drain-blood", targetHasPersistent: "bleed", save: "fortitude", dc: 30, onFail: { conditionSlug: "enfeebled", value: 1 }, onCritFail: { conditionSlug: "enfeebled", value: 2 }, quickened: { restrictTo: ["strike", "stride"], round: "next" } }`. `variantTargets` returns the offered targets; for `heldGrabbed`/`heldRestrained` it uses `deps.heldIds`/`deps.hasCondition`, for the Fulthrethu `deps.adjacent(combatant, target)` and the Restrained or Unconscious conditions.

- [ ] **Step 1 (live gate, worker, read-only) -- NOT DONE LIVE (the five items, hashes, DCs and damage were verified against the pinned pf2e 8.7.2 pack data by tests/npc-drain-variants-table.test.mjs; the live world was not read):** read the five real items from the world and confirm each `descriptionHash`, `@Check` DC and `@Damage` formula equals the table's; record on the ticket.
- [x] **Step 2: Write the failing tests.** The table loads the five entries with no problems; each matches its real item and a changed text, DC or damage drops it; an entry with a missing or unknown field is rejected with a problem and the rest still load; the Sabosan is offered against a held Grabbed or Restrained creature only (not one held by another, not a free Grabbed one), the Drainberry against a held Grabbed creature only (a Restrained-only one is excluded), the Strangleroot against a held Restrained one only, the Fulthrethu against an adjacent Restrained or Unconscious opponent held or not and not one 10 ft away, and never an ally; the Anophilex entry is never a candidate; `describeVariantOffer` reads for each. Run `npx vitest run tests/npc-drain-variants-table.test.mjs`: FAIL.
- [x] **Step 3: Implement** the pure module, the delegations and the five entries (copy `reviewer` and `fixture {name, descriptionHash}` as the Take Root entries do; limitations: the Sabosan's and Fulthrethu's temp HP are not timed, the Strangleroot's engorged state and hourly decrease and the Drainberry's berries are GM notes).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/npc-drain-variants-table.test.mjs tests/npc-grab-save-table.test.mjs tests/npc-grab-save-offer.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2369): Drain Blood variant entries and offer`.

---

### Task 2: The four candidate resolutions

**Files:**
- Create: `scripts/npc-drain-variants-apply.mjs` (`applyDrainVariant(ctx, deps)`)
- Modify: `scripts/npc-grab-save-apply.mjs` (delegate when `VARIANT_ABILITIES.includes(entry.ability)`), `scripts/dungeon-combat.mjs` (`applyNpcGrabSave` ~13190: add the deps `heldTargets`, `hpOf`, `rollTotal` and `grantTempHp: writeLargerTempHp` if #2367 has not added it; one line each)
- Test: `tests/npc-drain-variants-apply.test.mjs` (new), `tests/npc-grab-save-apply.test.mjs`, `tests/npc-grab-save-execute.test.mjs` (neighbours)

**Interfaces:**
- Consumes: Task 1; `drainStep` (`npc-drain.mjs`); `basicSaveMultiplier`.
- Produces: `applyDrainVariant({ combatant, item, entry, target }, deps) -> { performed, text?, tone?, target?, healed?, died?, gmNote? }` (never throws; `performed: false` only when a save could not be rolled). `deps`: those of `applyGrabSave` plus `heldTargets() -> combatant[]`, `hpOf(actor) -> { value, temp }`, `rollTotal(formula) -> Promise<number>`, `grantTempHp(actor, amount)`.

- [ ] **Step 1 (live gate, worker, read-only first) -- SKIPPED (needs Foundry writes; read from the installed system source instead: the Drained condition's `LoseHitPoints` rule element sets the actor's HP in the same transaction as the condition's creation (`onCreate`) and `preUpdate` on a raise, so hp.value is already lowered when applyCondition resolves; the executor still falls back to 0 temp HP and a GM note when no drop is read; not run live):** on a scratch actor, apply Drained 1 through the module's `applyConditionWithReactions` and print `system.attributes.hp.value` before, immediately after, and after a short wait; record on the ticket. The Sabosan's code reads HP at the settled point found here.
- [x] **Step 2: Write the failing tests.** Sabosan: success changes nothing; failure and critical failure apply Drained 1 and give temp HP equal to HP before minus after (0 and a GM note when it cannot be read or did not change); a creature already at Drained 2 stays 2. Drainberry: three held creatures each roll; failure `2d8+10` piercing and Drained 1; critical failure double damage and Drained 2; success nothing; the card names the berry GM note with the damaged count. Strangleroot: first drain: bleed damage, Drained 1, heals the damage dealt (capped at missing HP); already Drained 1: Drained 2, no heal; at Drained 4: Drained 5 kills (`kill` called); the GM notes for engorged and the hourly decrease. Fulthrethu: Drained 1 on a clean target, unchanged at Drained 2, `4d4` roll granted as temp HP (the larger of existing and new). Each failing step is a GM note and the earlier steps stand. Fixtures use the live HP object with `temp`. Run: FAIL.
- [x] **Step 3: Implement** the four branches (a few lines each over `drainStep`, `deps.rollSave`, `deps.rollDamage`, `deps.applyDamage`, `deps.applyCondition`, `deps.heal`, `deps.grantTempHp`) and the delegation and deps lines.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/npc-drain-variants-apply.test.mjs tests/npc-drain-variants-table.test.mjs tests/npc-grab-save-apply.test.mjs tests/npc-grab-save-execute.test.mjs tests/npc-grab-save-offer.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2369): Sabosan, Drainberry, Strangleroot and Fulthrethu Drain Blood`.

---

### Task 3: The Anophilex rider, the audit and the live check

**Files:**
- Create: `scripts/drain-blood-rider.mjs` (`resolveDrainBloodRider(combat, combatant, target, strike, outcome, deps)`)
- Modify: `scripts/dungeon-combat.mjs` (one call after `resolveKnockdownRider` at the two rider call sites ~6824 and ~10326), `scripts/dungeon-strike-riders.mjs` (`DRAIN_BLOOD_RIDER_SLUGS` excluded from `postStrikeRiderReminder` for a creature whose Drain Blood has a table entry), `tests/fixtures/npc-self-ability-audit.json` and `tests/npc-self-parse-coverage.test.mjs` (the Drain Blood rows and counts move to offered; the left-out `Drain Blood` row in `LEFT_OUT`, `scripts/npc-drain.mjs` ~33, loses the five actors), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/drain-blood-rider.test.mjs` (new), `tests/dungeon-strike-riders.test.mjs` (neighbour; `ls tests | grep strike-rider`)

**Interfaces:**
- Consumes: Tasks 1-2 (`variantMatches`, the entry), `extractRiderEffects`, `rollSaveWithReactions` (as a dep), `restrictedQuickenedSource` (`hear-and-understand.mjs`).
- Produces: `resolveDrainBloodRider(...) -> null | { applied: boolean }`: only for a hit (`success`/`criticalSuccess`), a strike whose rider list has `drain-blood`, a Drain Blood item matching the Anophilex entry and a target taking persistent bleed; rolls Fortitude DC 30 (not basic) through `deps.rollSave`, applies Enfeebled 1 or 2 through `deps.applyCondition` (raising only), then creates the restricted Quickened effect on the user's actor with `round: combat.round + 1`; a failing step is a GM whisper and the earlier steps stand.

- [ ] **Step 1 (live gate, worker, read-only) -- SKIPPED (no bleeding actor and no Anophilex in the live world; the persistent-damage shape `slug` / `system.persistent.damageType` and `actor.conditions` being an iterable ActorConditions collection were confirmed in the installed system source; the strike's `attackEffects.value` Array is the compendium shape the rider call sites already read):** on a bleeding PC print the persistent-damage condition (`slug`, `system.persistent.damageType`), and on an Anophilex print the jaws Strike's `item.system.attackEffects.value`; record on the ticket.
- [x] **Step 2: Write the failing tests.** A hit on a bleeding target with the rider rolls DC 30 (the Enfeebled values by degree, success none) and creates one restricted-Quickened effect for `round + 1` with `restrictTo: ["strike","stride"]` regardless of the save outcome; a miss, a target without persistent bleed, a persistent poison, a Strike without the `drain-blood` effect, and a changed Drain Blood text do nothing and create nothing; the reminder no longer posts for the matched Anophilex rider and still posts for another creature's. Run: FAIL.
- [x] **Step 3: Implement** the rider module, the two one-line calls and the reminder exclusion.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/drain-blood-rider.test.mjs tests/npc-drain-variants-apply.test.mjs tests/npc-self-parse-coverage.test.mjs` plus the strike-rider neighbour. PASS; one run of every touched file before the PR.
- [x] **Step 5: AI preference (spec design 7).** Look for the Strike-target ranking the AI uses (`grep -n "score\|rank" scripts/agent-*.mjs scripts/combat-leaves-2.mjs`). If a small seam already ranks targets by a condition, add "a creature taking persistent bleed" for a creature whose jaws carry the `drain-blood` effect with a test; otherwise record on the ticket that the preference is deferred (no target-scoring seam) and add nothing.
- [x] **Step 6: Refresh the audit and architecture.** Update the audit rows and counts (the five Drain Blood abilities move to offered; the ranked "Drain Blood" ownership may stay with #1684 for the creatures still left out) and `docs/architecture.md` (`scripts/npc-drain-variants.mjs`, `npc-drain-variants-apply.mjs`, `drain-blood-rider.mjs` and their importers) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 7 (live gate, worker, owner-confirmed for any Foundry write) -- SKIPPED (needs Foundry writes; left for the owner):** a Sabosan, a Drainberry Bush with two held PCs, a Strangleroot, a Fulthrethu each use Drain Blood on a held or restrained PC and the Anophilex's jaws hit a bleeding PC: each card matches its row of the table, the Sabosan's temp HP equal the HP the PC lost, the Strangleroot kills at Drained 5, the Anophilex is Quickened for Strike or Stride only on its next round; record on the ticket.
- [x] **Step 8: Commit** `feat(#2369): Anophilex Drain Blood rider and audit`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2369, stays open").

---

## Gate

- **Architecture impact:** three new small `scripts/` modules (`npc-drain-variants.mjs`, `npc-drain-variants-apply.mjs`, `drain-blood-rider.mjs`); Task 3 Step 6 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 7.
- **Owner-review points:** (1) the Sabosan's temp HP read from the actual HP change and the Fulthrethu's Drained 1 as a floor (the spec's readings); (2) the Anophilex's "following round" read as `round + 1`; (3) the AI preference for the jaws Strike may be deferred if no ranking seam exists; (4) the Drainberry's berries, the Strangleroot's engorged state and its hourly decrease (#2746) stay GM notes.
- **Ordering:** edits `npc-grab-save.mjs`, `npc-grab-save-apply.mjs`, `data/npc-grab-save-abilities.json` and `applyNpcGrabSave` like #2367 and #2368; run the three one at a time. Both rider call sites in `dungeon-combat.mjs` are shared with any other rider work.
