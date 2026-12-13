# Aura Own Save Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automate three auras' own "ends its turn in the aura" saves (Solar Flare, Death-Stealing Gaze, Paralyzing Gaze) from a reviewed, hash-pinned table, flag every condition they apply with `sourceFamily` and `sourceActorId` (#1784), and remove #1784's unflagged-Drained-1 guess so Focused Gaze and #1795's Blinded branch read flagged conditions only.

**Architecture:** A new `data/npc-aura-save-table.json` and `scripts/npc-aura-save.mjs` (loader, hash match, pure gates, the executor). The executor runs from the same `updateCombat` turn-change handler that already runs `runProximityTurnReactions` (which resolves the previous combatant's end of turn), reuses #979's Erosion Aura sequence (`rollNpcAbilitySave`, `applyBasicSaveDamage`) and applies conditions through `applyConditionWithReactions`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-aura-own-save-design.md`; builds on #979 (`applyErosionAuraTurnStart`), #1784/#1607/#1785 (`scripts/aura-linked-save.mjs`, `scripts/npc-aura-linked-abilities.mjs`), #1078 (`auraCenterOf`, `scripts/aura-source.mjs`). #1795 and PR #2085 stay parked until this merges.

## Global Constraints

- Rows (matched by item name and `descriptionHash` of the 8.7.2 text; computed with `descriptionHash`):
  - **Solar Flare** `01d3b9052e1f21` (Anguished Flame): radius 30, Fortitude DC 33 basic, damage `2d6` fire; failure and critical failure: Dazzled until the end of its next turn; toggle roll option `solar-flare` (the item's own `RollOption`, `toggleable`, value true); no creature filter.
  - **Death-Stealing Gaze** `0480112c188577` (Vrolikai, Ziberae): radius 30, Fortitude DC 38, not basic; failure and critical failure: Drained 1; creature filter: not a demon; flag family `deathStealingGaze`.
  - **Paralyzing Gaze** `0776a3cc9f95ce` (Hatched Shemhazian): radius 30, Fortitude DC 31, not basic; failure: Slowed 1 for 1 round; critical failure: Slowed 1 for 1 round and Paralyzed for 1 round (the text: it fails, and if it critically fails it is also Paralyzed); creature filter: not a demon; flag family `paralyzingGaze`.
  - Left out (same shape, other texts or DCs; addable later by a reviewed row, never by guessing): Solar Flare of Anguished Hellfire (`01dc2588ce718d`, 4d6, DC 38), Death-Stealing Gaze of Nabasu (`1d4cf52725aeeb`, DC 23), Paralyzing Gaze of Shemhazian (`0f009a7fc82108`, DC 35) and of The Inkmaster (`096c5d01f1ca9c`, non-evil filter).
- Families are the constants already used by Focused Gaze and the gaze entries (`DEATH_GAZE_FAMILY = "deathStealingGaze"`, `PARALYZING_GAZE_FAMILY = "paralyzingGaze"` in `scripts/npc-aura-linked-abilities.mjs`); Solar Flare's Dazzled needs no family read, so its row flags `solarFlare`.
- Timing: when a creature ends its turn (the previous combatant of a turn change) inside a living bearer's aura. In the aura: PF2e distance from `auraCenterOf(bearer)` (the bearer's token, or the #1078 displaced halo point) to the creature's token is at most the radius; no line of sight needed. The bearer itself is never affected; a defeated bearer has no aura; a bearer whose toggle roll option is off has none; a defeated or tokenless creature does not roll; GM client only, module combats only.
- Once per bearer, creature and turn end: a combat flag `flags.pf2e-dungeon-crawl.auraOwnSaveLast` holding the stamps `${round}:${turn}:${creatureId}:${bearerId}` of the current round only (older rounds dropped on write).
- Result: the save runs through `rollNpcAbilitySave(bearer, creature, item, { save, dc, traits: item traits, rollOptions: [] })`; damage (basic rows) is rolled and applied with `applyBasicSaveDamage`; conditions are applied through `applyConditionWithReactions(combat, creature, { slug, value, durationSeconds | until, sourceFamily }, { source: bearer })`, which adds `sourceActorId` (#1784). One chat line names the bearer, the aura, the creature and the degree; a missing save result is a GM whisper "no save result, apply by hand", never a throw.
- Removed: the unflagged-condition fallback in `isOwnRaisable` (`return value === raise.failure`): an unflagged condition is no longer treated as the gaze's; #1785's recorded limitation text goes with it. A hand-applied condition stays unflagged.
- Left out: auras that apply on entering, every other aura with a save, the aura's `visual` trait versus a Blinded creature.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2145, stays open"; the ticket goes to `verification`, then #1795 and PR #2085 can ship.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (the seven distinct aura texts above, all `traits` aura/divine/visual with the `Aura` rule element radius 30; Solar Flare of Anguished Flame also a toggleable `RollOption` `solar-flare` with the `Aura` predicated on it); Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| the aura item | `type: action`, `system.traits.value` Array, description as above | the same on the prepared item; found with `actor.itemTypes.action` (like `erosionAuraBearers`), matched by name and hash |
| the toggle | `rules: [{ key: "RollOption", option: "solar-flare", toggleable: true, value: true }]` | `actor.rollOptions.all["solar-flare"] === true` (the rule has no `domain`, so the default domain `all`; `rollOptionIsOn` reads `rollOptions[domain][option]`), and `actor.rules` holds the live rule with `.value`; confirmed live in Task 1 Step 1 |
| creature traits | `system.traits.value` Array | `creature.actor.traits` is a **Set** of strings (`has("demon")`) on the prepared actor and `system.traits.value` an Array; read both (Set first) |
| tokens | n/a | `combatant.token` a TokenDocument (`x`, `y`, `width`, `height` in grid squares; `auraCenterOf(combatant)` returns it or `{ x, y, width: 1, height: 1 }`) |
| conditions | n/a | `applyConditionWithReactions` returns `"negated"` or a boolean; the created item carries `flags.pf2e-dungeon-crawl.sourceFamily` and `.sourceActorId` (`sourceFamilyOf`, `sourceActorOf`) |
| the previous combatant | n/a | `combat.previous?.combatantId` (or the module's `lastTurnCombatantId`), as `runProximityTurnReactions` reads it |

Type branches: creature traits as a Set and as an Array; toggle rule present or absent (Death-Stealing and Paralyzing have none); basic and non-basic save; the bearer displaced (a Direct Halo point) or on its token; a creature just inside and just outside the radius. Each is in the tests.

## Review Focus

- A creature outside the radius, the bearer itself, a defeated bearer and a toggled-off Solar Flare roll nothing (Task 2).
- A demon skips the two gazes and not Solar Flare (Tasks 1, 2).
- A second pass over the same turn end rolls nothing (Task 2).
- Each degree applies its own damage and conditions with both flags (Tasks 1, 2).
- An unflagged Drained 1 is no longer raised by Focused Gaze, and a flagged Slowed from the aura is read (Task 3).
- A failure in one bearer or creature never stops the rest or the turn change (Task 2).

## Planner findings

- **The three named texts are three of seven aura variants** (DC 23 to 38, a "non-evil" filter on The Inkmaster); the table keys on the 8.7.2 text hash so a variant is never matched by name alone, and the other four are listed above for the reporter if the owner wants them.
- **Death-Stealing Gaze has no basic save and no damage**; Paralyzing Gaze's critical failure also keeps its Slowed (the text says it fails and critically fails; The Inkmaster's variant says "instead", the Hatched Shemhazian's does not).
- **End of turn** is the previous combatant of a turn change, the same event `runProximityTurnReactions` already resolves; the new call sits beside it in the `updateCombat` handler in `scripts/module.mjs`, so a creature that ends its turn by being removed from combat never rolls (acceptable: it is not in the aura at a turn change).
- **The flag family for Solar Flare** is new (`solarFlare`): nothing reads it yet, it exists so every condition the module applies is attributed.
- **#1784 and #1785:** the only code that guessed is `isOwnRaisable`'s last line; `evaluatePriorState` already requires the flag for `taggedBy` conditions, so its change is a comment and test update.

---

### Task 1: The table and the pure rules

**Files:**
- Create: `data/npc-aura-save-table.json`, `scripts/npc-aura-save.mjs`
- Test: `tests/npc-aura-save.test.mjs` (new)

**Interfaces:**
- Produces: the table (`{ version, note, entries: [{ key, name, descriptionHash, timing: "endTurn", radiusFeet, save: { stat, dc, basic }, toggle: { domain, option } | null, creatureFilter: { excludeTrait } | null, damage: { formula, type } | null, degrees: { failure: [cond], criticalFailure: [cond] }, reviewer, fixture }] }`, a `cond` is `{ slug, value, durationSeconds | until: "endOfNextTurn", sourceFamily }`); `loadAuraSaveTable()`; `matchAuraSaveEntry(entries, item)`; `creatureAllowed(entry, actor)` (Set and Array traits); `auraOn(entry, bearerActor)` (the toggle, absent = on); `inAura(distanceFeet, entry)`; `shouldRun({ stamps, round, turn, creatureId, bearerId })` and `recordStamp(...)` (current-round stamps only).

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print, for an Anguished Flame and a Vrolikai (or Shemhazian) token: the aura item's `system.description.value` hash, `actor.rollOptions.all["solar-flare"]`, the rule's `.value` and an affected creature's `actor.traits` constructor and contents. Record differences on the ticket.
- [ ] **Step 2: Write the failing tests:** each row loads and matches only its own hash (a changed text, and each left-out variant, do not match); `creatureAllowed` for a demon with `traits` a Set and a plain-object fixture with only `system.traits.value`; `auraOn` true with the option on, false off, true for a row with no toggle; `inAura` at the radius (30 ft) and one square beyond; stamps: the same stamp blocks, a new turn or bearer does not, an older round's stamps are dropped; every `sourceFamily` in the table equals `DEATH_GAZE_FAMILY` or `PARALYZING_GAZE_FAMILY` from `npc-aura-linked-abilities.mjs` (or `solarFlare`).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-aura-save.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2145): aura save table`.

---

### Task 2: The executor

**Files:**
- Modify: `scripts/npc-aura-save.mjs` (`runAuraEndTurnSaves`), `scripts/module.mjs` (one call beside `runProximityTurnReactions` in the `updateCombat` handler), `scripts/dungeon-combat.mjs` (export what the executor needs through a deps bag, as `ownEventDeps()` does: `rollNpcAbilitySave`, `applyBasicSaveDamage`, `applyConditionWithReactions`, `auraCenterOf`, `pf2eDistanceFeet`, `whisperGmContent`), `lang/en.json` (the chat line)
- Test: `tests/npc-aura-save.test.mjs`, `tests/dungeon-combat-aura-own-save.test.mjs` (new)

**Interfaces:**
- Produces: `runAuraEndTurnSaves(combat, previousCombatant, deps) => Promise<void>` (never throws): for every living, tokened bearer that is not the creature, finds its matching action item, checks `auraOn`, `inAura`, `creatureAllowed` and `shouldRun`, then rolls, damages and applies per the Global Constraints, recording the stamp before the roll.

- [ ] **Step 1: Write the failing tests** (fakes for the deps): Solar Flare: a creature 30 ft away fails the save: 2d6 fire damage applied basic, Dazzled applied with `sourceFamily: "solarFlare"` and `sourceActorId` of the bearer and the end-of-next-turn expiry; a success applies half damage and no condition; 35 ft away rolls nothing. Death-Stealing Gaze: failure and critical failure both apply Drained 1 flagged `deathStealingGaze`; success none; a demon is skipped. Paralyzing Gaze: failure Slowed 1 for one round; critical failure Slowed 1 and Paralyzed for one round, each flagged `paralyzingGaze`. The bearer itself, a defeated bearer, a toggled-off Solar Flare (`rollOptions.all["solar-flare"] = false`) and a tokenless creature roll nothing. A displaced halo bearer measures from the halo point. A second call for the same turn end rolls nothing (stamp). A missing save result whispers the GM and applies nothing. A throw in one bearer does not stop the next. A non-GM client and a non-module combat do nothing.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus the neighbours (`grep -ln "applyErosionAuraTurnStart\|runProximityTurnReactions" tests`, name them). PASS.
- [ ] **Step 5: Commit** `feat(#2145): aura own saves at end of turn`.

---

### Task 3: Remove the guess

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`isOwnRaisable`, the comments naming the limitation), `scripts/npc-aura-linked-abilities.mjs` (the comments at the gaze entries that describe hand-applied conditions)
- Test: `tests/aura-linked-save.test.mjs` (the file that tests `isOwnRaisable`; `grep -ln isOwnRaisable tests`, name it)

**Interfaces:**
- Consumes: Task 2's flagged conditions.
- Produces: `isOwnRaisable(existing, { sourceActorId, family, raise })` true only for a condition flagged by this creature and family; an unflagged condition, whatever its value, is false.

- [ ] **Step 1: Write the failing tests:** an unflagged Drained 1 is not raisable (`raisedValue` returns the fresh value, not the raised one); flagged by this creature and family it rises to the max; flagged by another creature or family does not; `evaluatePriorState` with `taggedBy` and `sameSource` is affected by a flagged Slowed from the same actor and not by an unflagged one (the #1785 reading of the aura's own Slowed).
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement** the one-line change and delete the "recorded limitation" wording.
- [ ] **Step 4: Run to verify they pass,** plus `tests/dungeon-combat-*aura-linked*` (name them). PASS.
- [ ] **Step 5: Commit** `fix(#2145): drop the unflagged Drained guess`.

---

### Task 4: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Run `update-architecture-docs`** (the new file and its imports and the new import in `module.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-aura-save.test.mjs tests/dungeon-combat-aura-own-save.test.mjs` plus the neighbours named above; PASS; one full suite on the branch before the PR.
- [ ] **Step 3: Commit** `feat(#2145): aura own saves (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2145, stays open"); the ticket moves to `verification`; tell the dispatcher #1795 and PR #2085 are unblocked.

---

## Gate

- **Architecture impact:** a new file and one new import from `module.mjs`; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an Anguished Flame ends a creature's turn inside its aura: the Fortitude save, damage and Dazzled are applied once; a Vrolikai's gaze gives Drained 1 flagged with its actor id; a Hatched Shemhazian's gaze gives Slowed 1 (Paralyzed on a critical failure); a demon is skipped; Focused Gaze reads the flagged Slowed.
- **Owner-review points:** (1) the "non-demon" filter reads creature traits; (2) combat only, and only a creature whose turn ends in the aura (not a creature that stays or enters); (3) Paralyzing Gaze's critical failure also keeps Slowed; (4) four same-shape variants are left to reviewed rows.
