# Blood Drain Family: Drained Until Healed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Giant Leech, Giant Mosquito, Mandragora family, Manananggal, Bloodsiphon and Wraithvine Offshoot use their Blood Drain (Vitality Drain) on a creature they hold: damage (a basic Fortitude save where the text has one), the temporary Hit Points the text gives, and Drained that lasts until the target receives any healing.

**Architecture:** The abilities join #2023's reviewed grab-save table and offer wiring (`data/npc-grab-save-abilities.json`, `scripts/npc-grab-save.mjs`, `scripts/npc-grab-save-apply.mjs`, `grabSaveCandidates`/`grabSaveDeps` in `scripts/dungeon-combat.mjs` ~13190) as a new ability `bloodDrain`, with an optional save, a temp-HP rider and an until-healed rider. A new module `scripts/until-healed.mjs` owns the module-managed effect and the `preUpdateActor`/`updateActor` pair (the stashed-HP pattern of `scripts/fated-duel-guards.mjs`) that removes it on any rise in HP.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-blood-drain-until-healed-design.md` (#2367); builds on `docs/superpowers/plans/2026-12-12-grab-save-drain.md` (#2023) and `docs/superpowers/plans/2026-12-10-npc-drain-family.md` (#1684).

## Global Constraints

- Entries (pf2e 8.7.2, one per distinct text, pinned by `descriptionHash`; the matcher also checks the item's own `@Damage` and, where there is one, `@Check[fortitude|dc:N|basic]` against the entry, as #2023 does; a changed text or number drops the entry). Requirement for all: the user holds the target Grabbed (or Grabbed or Restrained where the text says so); cost 1 action.

| Name | Carried by | `descriptionHash` | Damage | Fort. save | Requires | Temp HP | Drained |
|---|---|---|---|---|---|---|---|
| Blood Drain | Giant Leech (Monster Core 2) | `1dd623ddc2fec2` | `2d4` piercing | basic DC 18 | Grabbed or Restrained (a living creature) | none | 1 if damaged |
| Blood Drain | Giant Leech (Sky King's Tomb), Alchemy-Gorged Giant Leech | `0c7412e02151e8` | `2d4` untyped | none | Grabbed or Restrained | none | 1 |
| Blood Drain | Mandragora | `1877bc6ece5cc3` | `2d6` piercing | basic DC 21 | Grabbed or Restrained | equal to damage vs a demon, fey or sorcerer (1 minute) | 1 if damaged |
| Blood Drain | Giant Mosquito | `0bc685dbba5c54` | `3d6` piercing | basic DC 24 | Grabbed or Restrained | equal to damage, always (1 minute) | 1 if damaged |
| Blood Drain | Bruorsivi Mandragora | `05e2c30562b895` | `2d6` untyped | none | Grabbed | vs demon, fey, sorcerer | 1 |
| Blood Drain | Lesser Bruorsivi Mandragora | `1b5f717ba5ee71` | `1d6` untyped | none | Grabbed | vs demon, fey, sorcerer | 1 |
| Blood Drain | Germinated Mandragora | `14fe03a5c84e45` | `1d6` untyped | none | Grabbed | vs demon, fey, sorcerer | 1 |
| Blood Drain | Immense Mandragora | `0299c683e19fa6` | `12d6` untyped | none | Grabbed | vs demon, fey, sorcerer | **2** |
| Blood Drain | Manananggal | `091fb38bad88fd` | `4d6` untyped | none | Grabbed | equal to damage, always | 1 |
| Blood Drain | Bloodsiphon | `120886e229f00b` | `4d4` untyped | none | Grabbed or Restrained | regains 8 HP, the excess as temp HP for 1 minute | 1 |
| Vitality Drain | Wraithvine Offshoot | `0568a3885374a9` | `2d6` untyped | none | Grabbed | equal to damage vs a creature with the plant trait | 1 |

- Left out, each with its reason in a new `BLOOD_DRAIN_LEFT_OUT` list (`scripts/npc-grab-save.mjs`) and the audit note: the **attached** texts (Glass River Midge and Elite, Bloodseeker, Barbed Bloodseeker, Shrouded and Enraged Shrouded Bloodseeker, Giant Tick, Hyacinth Lamprey's Drain Water, Bee Borer's Drain Fat): the module has no "attached" model (the Attach action is text-only; the Strike's attack effect is `attach`), so the requirement cannot be read; the **last-action** texts (Busoborn Void Zombie, Void Zombie Adventurer and Explorer Blood Drain, Void Zombie Feed on Blood): #2368; **Mandragora Swarm** (a trigger on its own Swarming Bites, Drained 2) and **Young Bloodseeker Swarm** (an area Swarming Bites); **Chupacabra, Amphibious, Winged and False Devil** (Suck Blood / Chupar: a Quickened rider restricted to Strike and Stride that the module does not model); Gnaw and the Unshadowed creatures: #2730.
- Resolution: with a save, the target's basic Fortitude save at the entry's DC (`rollNpcAbilitySaveDetailed` as #2023); without one, the damage is always dealt in full. The damage goes through the damage pipeline (`applyDamage`) and `dealt` is the actual HP lost. The target gets Drained only if `dealt > 0`.
- Until-healed Drained: a module-managed effect `Effect: Drained until healed (<source name>)` on the target with rule `GrantItem` of the Drained condition (`conditionItemUuid("drained")`, `inMemoryOnly: true`, `alterations: [{ mode: "override", property: "badge-value", value }]`), no duration, flagged `flags.pf2e-dungeon-crawl.untilHealed = { sourceActorId, sourceTokenId, conditionSlug: "drained", value }`. A target already carrying an `untilHealed` effect from the same source (same `sourceActorId`) gets nothing more ("sets a value and does not raise it") and the AI is not offered the drain against it; another source's Drained is untouched.
- Removal: the `preUpdateActor` half stashes `system.attributes.hp.value` in `options`; the `updateActor` half (active GM) deletes every `untilHealed` effect on the actor when `hp.value` after is greater than before (or `options.damageTaken < 0`). Temporary HP changes do not count; the actor's own update options marking a module damage write are ignored. The pf2e Drained rules (reduced by rest) are untouched.
- Temp HP: through `writeLargerTempHp(actor, amount)` (`scripts/combat-leaves-3.mjs`; the larger of the current and new, as the rules say); the 1-minute duration is not tracked (a `limitations` string says so, as #1684's temp HP). A "vs demon, fey or sorcerer" test is `actor.traits.has("demon" | "fey" | "sorcerer")` or a character whose `actor.class?.slug === "sorcerer"`; "plant" is `actor.traits.has("plant")`.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2367, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| held grab | item text `@UUID[...Grabbed]` | a Grabbed or Restrained condition on the target actor plus the module's own "held by this user" read (`heldIds`, `grabSaveTargets`, `scripts/npc-grab-save.mjs` ~173); fails closed when the holder is unreadable |
| creature traits | actor `system.traits.value` Array | `actor.traits` a `Set` (`pf2e.mjs` ~33410); `has("demon")` etc. A PC's class: `actor.class` the class item (`slug`); Task 2 Step 1 prints a sorcerer PC |
| HP | `system.attributes.hp { value, max, temp }` | numbers on the prepared actor; `updateActor` options carry `damageTaken` (positive damage, negative healing, `pf2e.mjs` ~33929) |
| effect | n/a | a Foundry `effect` item with `flags[MODULE_ID].untilHealed`; created with `createEmbeddedDocuments("Item", ...)`, deleted with `deleteEmbeddedDocuments` |
| Drained | n/a | `actor.getCondition("drained")?.value`; a granted condition's value follows the `badge-value` alteration (the `combat-leaves.mjs` ~4250 pattern) |
| table entry | `data/npc-grab-save-abilities.json` entries `{ key, ability, name, descriptionHash, requires, save, dc, damage, ... }` | validated by `validateGrabSaveTable`; this plan adds `ability: "bloodDrain"`, `requires` `"heldGrabbed"`, an optional `save`/`dc` (both absent together), `tempHp`, `untilHealed` |

Type branches: save vs no save; Grabbed-only vs Grabbed-or-Restrained; temp HP always, conditional on target type, from a heal's excess, or none; Drained 1 vs 2; each save degree; a target with and without an existing `untilHealed` effect from the same source; HP rising by healing vs by temp HP vs falling.

## Review Focus

- A target that takes no damage (a successful save at 0 after resistances, or a full-resistance target) gets no Drained (Task 3).
- Temporary HP do not end the effect; any real HP rise does, including a heal of 1 (Task 1).
- A second hit does not raise the value or add a second effect, and the AI is not offered the drain against that target (Task 3).
- The Mandragora's temp HP go only to a demon, fey or sorcerer target, the Mosquito's always, the Leech none, the Wraithvine's only to a plant (Task 3).
- Another creature's Drained (a Drink Blood or a pf2e condition) is untouched and survives the healing (Task 1).
- The attached, last-action, swarm and Chupacabra items never match (Task 2).

## Planner findings

- **Extend #2023's table, not a new one.** Its offer wiring (`grabSaveCandidates`, `grabSaveVocabularyEntry`, the executor deps) already does "held target, save, damage, rider"; the Blood Drain family differs only in an optional save, a temp-HP rider and the until-healed rider, so this plan adds `bloodDrain` to `ABILITIES` and a `heldGrabbed` requirement and keeps new logic in `until-healed.mjs` and the apply file (CLAUDE.md: nothing new in `dungeon-combat.mjs` beyond the existing deps).
- **Eleven entries, not the ticket's full list.** The real 8.7.2 texts are 30 distinct (name, text) pairs; eleven fit the machinery now. The nine **attached** abilities (Midge, Bloodseeker family, Tick, Lamprey, Bee Borer) are the largest group left out: the module has no attach model, so the specifier's "attached where the text says so" cannot be read. They need a small ticket (an attach record) before entries; the reporter files it.
- **Wording variants** (checked against the real items): "any kind or amount of healing" (Giant Leech both, Mandragora, Mosquito), "healing (of any kind or amount)" (Manananggal and the attached group), "healing of any kind or amount" (Bruorsivi, Lesser Bruorsivi, Germinated, Immense, Void Zombie, Wraithvine), "any type of healing" (Bloodsiphon); all are read as "any rise in HP".
- **Two Giant Leech texts, one name.** The Monster Core 2 leech has a basic Fortitude DC 18 and `2d4` piercing; the older Sky King's Tomb text and the Alchemy-Gorged leech have no save and untyped damage; different hashes, two entries.
- **The Bloodsiphon heals and gains the excess as temp HP:** it reuses #1684's split (`npc-drain.mjs` ~194, `Math.max(existingTemp, excess)`).
- **`dealt`, not the roll,** decides Drained: the existing `grabSaveDeps.applyDamage` already returns the HP actually lost.
- Spec drift: the spec lists the Chupacabra and the attached creatures as covered; the plan leaves them out with the reasons above, which the specifier agreed in principle ("a creature whose text you cannot match stays out with its reason").

---

### Task 1: The until-healed effect and its removal

**Files:**
- Create: `scripts/until-healed.mjs` (`untilHealedEffect({ source, value })`, `untilHealedOn(actor)`, `applyUntilHealed(target, { source, value }, deps)`, `stashHp(actor, changes, options)`, `handleHpRise({ actor, changes, options, deps })`, `registerUntilHealedHooks(hooks, deps)`)
- Modify: `scripts/module.mjs` (one `safeRegister`, after the fated-duel pair at ~1255)
- Test: `tests/until-healed.test.mjs` (new)

**Interfaces:**
- Produces: `untilHealedEffect(...)` the effect source above; `untilHealedOn(actor, sourceActorId?) => effect[]`; `applyUntilHealed(target, { source, value }, deps) => Promise<"applied" | "present" | "failed">` ("present" when the same source's effect exists; the value is not raised); `handleHpRise(...) => Promise<{ removed: number }>` (never throws; active GM only).

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch actor print `system.attributes.hp` before and after a heal and after a temp-HP-only change, with `options.damageTaken`; record on the ticket. (Skipped by the worker: read-only compendium checks stood in; any Foundry write is for the owner.)
- [x] **Step 2: Write the failing tests.** The effect source has the flag, no duration and a Drained `GrantItem` with the value; `applyUntilHealed` applies once, returns "present" for the same source and applies a separate effect for another source; `handleHpRise` deletes every `untilHealed` effect on a rise of 1 HP, none on a temp-HP-only change, none on a drop, none on a non-GM client, and leaves a non-flagged Drained effect alone; the pf2e Drained from another source survives; a stash plus a rise via `damageTaken < 0` works without the stash. Fixtures carry the live HP object with `temp`. Run `npx vitest run tests/until-healed.test.mjs`: FAIL.
- [x] **Step 3: Implement** the module and the registration.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/until-healed.test.mjs tests/fated-duel-guards.test.mjs` (the two actor-hook pairs must not interfere). PASS.
- [x] **Step 5: Commit** `feat(#2367): Drained until healed, ended by any HP rise`.

---

### Task 2: The table, the matcher and the left-out list

**Files:**
- Modify: `scripts/npc-grab-save.mjs` (`ABILITIES` + `"bloodDrain"`, `REQUIRES` + `"heldGrabbed"`, `entryProblems` for the optional save/dc pair, `tempHp`, `untilHealed`, `grabSaveEntryFor` for an entry without a save, `grabSaveTargets` for `heldGrabbed`, `describeGrabSaveOffer` for `bloodDrain`, `BLOOD_DRAIN_LEFT_OUT`), `data/npc-grab-save-abilities.json` (the eleven entries), `tests/fixtures/npc-save-ability-audit.json` (the matching Blood Drain rows move to offered; the left-out ones carry their reason; `grep -n "Blood Drain\|Vitality Drain" tests/fixtures/npc-save-ability-audit.json`)
- Test: `tests/npc-grab-save.test.mjs` (extend), `tests/npc-blood-drain-table.test.mjs` (new)

**Interfaces:**
- Produces: entry shape additions `{ ability: "bloodDrain", requires: "heldGrabbed" | "heldGrabbedOrRestrained", save?: "fortitude", dc?: number, tempHp?: { when: "always" } | { when: "targetTraits", traits: [string] } | { when: "healExcess", heal: 8 }, untilHealed: { conditionSlug: "drained", value: 1 | 2 } }`; the validator rejects a `save` without `dc` and a `dc` without `save`, a `tempHp` with an unknown `when`, and `untilHealed` on any other ability.

- [ ] **Step 1 (live gate, worker, read-only):** read the eleven real items from the world and confirm each `descriptionHash` equals the table's and the `@Damage`/`@Check` numbers match; record on the ticket. (Skipped by the worker: read-only compendium checks stood in; any Foundry write is for the owner.)
- [x] **Step 2: Write the failing tests.** The table loads the eleven entries with no problems; every row of the table above matches its real item (hash, damage formula and type, DC where present) and a changed text, damage or DC drops it; `heldGrabbed` offers only a creature the user holds Grabbed (a Restrained-only target is excluded for those texts); the left-out names never match (an attached Bloodseeker, a Void Zombie, the Swarm, a Chupacabra, Bergworm Gnaw); `describeGrabSaveOffer` reads for a save and a no-save entry; the audit rows move. Run `npx vitest run tests/npc-blood-drain-table.test.mjs`: FAIL.
- [x] **Step 3: Implement** the validator, matcher and offer changes and add the entries (copy each `reviewer` and `fixture {name, descriptionHash}` as the Take Root entries do; `limitations` say the temp HP are not timed and the drain is read as "any rise in HP").
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/npc-blood-drain-table.test.mjs tests/npc-grab-save.test.mjs tests/npc-grab-save-apply.test.mjs` plus the audit test (`grep -ln "npc-save-ability-audit" tests/*.test.mjs`). PASS.
- [x] **Step 5: Commit** `feat(#2367): Blood Drain entries`.

---

### Task 3: The executor, the offer filter and the live check

**Files:**
- Modify: `scripts/npc-grab-save-apply.mjs` (the no-save path, the temp-HP rider, the until-healed rider), `scripts/dungeon-combat.mjs` (the `grabSaveDeps` object ~13190 gains `grantTempHp` and `applyUntilHealed`, and the offer filter: a target already carrying this source's `untilHealed` is not offered; one line each), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/npc-blood-drain-apply.test.mjs` (new), `tests/npc-grab-save-apply.test.mjs` (neighbour)

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces: `applyGrabSave` handles `entry.ability === "bloodDrain"`: rolls the save only when `entry.save` is set, deals the damage (full without a save), then, when `dealt > 0`, `deps.applyUntilHealed(target, { source: combatant, value: entry.untilHealed.value })`, then the temp HP per `entry.tempHp` (`always`, `targetTraits` against `deps.targetHasTrait(target.actor, trait)`, `healExcess`: `deps.heal` then the excess through `deps.grantTempHp`); every failing step is a GM note and the earlier steps stand; the result text names the damage, the Drained value, the temp HP and "until the target is healed".

- [x] **Step 1: Write the failing tests.** A save entry: critical success deals nothing and no Drained, success halves and drains if any damage landed, failure and critical failure drain; a no-save entry always damages and drains; `dealt` 0 (full resistance) gives no Drained; the Immense Mandragora gives Drained 2; a second hit from the same source returns "present" and adds nothing; the Mandragora's temp HP only for a demon, fey or sorcerer target (and a PC sorcerer by class), the Mosquito's always, the Leech none, the Wraithvine's only for a plant; the Bloodsiphon regains 8 and the excess becomes temp HP; a failed Drained write is a GM note and the temp HP still applies; the offer filter excludes a target already carrying this source's effect. Fixtures carry live HP and trait shapes. Run: FAIL.
- [x] **Step 2: Implement** the executor changes and the two deps lines.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-blood-drain-apply.test.mjs tests/npc-grab-save-apply.test.mjs tests/until-healed.test.mjs tests/npc-blood-drain-table.test.mjs` plus the grab-save wiring neighbours (`ls tests | grep -i "grab-save"`). PASS; one run of every touched file before the PR.
- [x] **Step 4: Refresh `docs/architecture.md`** (new `scripts/until-healed.mjs` and its imports) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Giant Mosquito grabs a PC: Blood Drain deals damage, the PC is Drained 1 and the Mosquito gains temp HP; heal the PC for 1 HP: the Drained ends; temp HP alone does not; a second Blood Drain adds nothing; record on the ticket. (Skipped by the worker: read-only compendium checks stood in; any Foundry write is for the owner.)
- [x] **Step 6: Commit** `feat(#2367): Blood Drain deals damage and Drained until healed`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2367, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/until-healed.mjs` (imported by `module.mjs` and `dungeon-combat.mjs`); Task 3 Step 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Giant Mosquito, a Mandragora and a Bloodsiphon each use Blood Drain on a grabbed PC: damage follows the entry (a basic save where the text has one), the PC is Drained 1 (2 for the Immense Mandragora), the temp HP follow the target type, a second hit adds nothing, any healing ends the Drained and temp HP do not.
- **Owner-review points:** (1) one entry per distinct wording and "any HP rise but not temp HP" as the healing test (the spec's calls); (2) nine attached abilities, the last-action, swarm and Chupacabra texts are left out with reasons (the attached group needs an attach-record ticket); (3) the temp HP's 1-minute duration is not tracked.
