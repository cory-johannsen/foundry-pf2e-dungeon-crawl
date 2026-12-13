# Meteoric Spellstrike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus with a ranged or thrown weapon (or a ranged unarmed attack) can use Meteoric Spellstrike: a ranged Spellstrike at a target inside the weapon's first range increment, with a non-cantrip non-focus spell, after which every creature on the straight line between them (both excluded, allies included) takes damage equal to double the spell's rank, with no save, in force by default or the type Arcane Cascade carries.

**Architecture:** One new `MAGUS_FEATS` entry (`kind: "meteoric"`, text-pinned like every entry in `scripts/spellstrike.mjs`), a ranged branch of the vocabulary builder and of `resolveSpellstrikePick` used only for that kind, a pure `meteoricLineDamage(rank)` and a line walker built on `lineCells` (`scripts/cover-items.mjs`), an `applyMeteoricTrail` beside `applyDevastatingEmanation`, and a small `createItem` hook that records the Arcane Cascade damage type when the stance is entered after a cast the same turn.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-meteoric-spellstrike-design.md`; builds on #1389 (Spellstrike) and #1871 (`arcaneCascadeBonus`, `applyDevastatingEmanation`).

## Global Constraints

- The pin is the table's own mechanism: `verifiedText` strings that must occur in the item's plain text (not a description hash; the spec's "hash-pinned" is the same drift rule as every other `MAGUS_FEATS` entry). Slug `meteoric-spellstrike`, kind `meteoric`, four real 8.7.2 sentences: "You're wielding a ranged or thrown weapon, or have a ranged unarmed attack.", "against a target within the ranged weapon or unarmed attack's first range increment.", "The spell you cast for the Spellstrike can't be a cantrip or focus spell.", "Each creature in a line between you and the target, excluding you and the target, takes damage equal to double the spell's rank." (the worker copies them verbatim from the pack JSON; the planner read them in `feats/class/magus/level-10/meteoric-spellstrike.json`: type `feat`, `actionType` action, **`actions.value` 2**, traits arcane and magus). The cost is read through `featActionCost(item)` (`system.actions.value`), never hard-coded.
- Requirements: a charged Spellstrike; a wielded ranged or thrown weapon, or a ranged unarmed attack (a ready strike for which `isMeleeStrikeAction` is false and `rangeIncrementFeet(weapon)` is finite); a spell that is neither a cantrip nor a focus spell (the Lunging filter on `traits` containing `"cantrip"`/`"focus"`, same strings); a target in line of sight whose distance is at most the weapon's first range increment (`rangeIncrementFeet(weapon.item)`, from `scripts/firearm-state.mjs`). Melee Strikes are never offered for this kind; the melee-only checks (`readyMeleeStrikeActions` at vocabulary and in `resolveSpellstrikePick`) are widened for `kind === "meteoric"` only, and every other kind keeps its melee behaviour exactly.
- The Strike itself is the existing executor (charge consumed, MAP via `mapIncrement`, slot, spell cast, outcome), unchanged; the trail resolves once the Spellstrike was made, as the Devastating emanation does (`if (kind === "meteoric")` beside `if (kind === "devastating")`), whatever the Strike's result (the text says the creatures on the line take the damage; it does not depend on a hit).
- The line: the grid cells `lineCells(attackerCell, targetCell)` between the two tokens' centre cells (both endpoints dropped); each other combatant (alive, not the Magus, not the target; allies, enemies and neutrals alike) whose token footprint covers one of those cells is on the line, once each; a creature whose footprint is partly on the line counts. Line of effect: the same `hasLineOfSight(combat, magusToken, victimToken)` the Devastating emanation uses decides whether the trail reaches a creature (blocked by a wall: not hit).
- Damage: `2 * spellRank` of the spell as cast (`effectiveSpellRank` / `candidate.spellRank`), as one flat number per creature, applied through the system's own path as the emanation does (a `DamageRoll` of `${n}[${type}]`, `victim.actor.applyDamage`, `applyDefeatIfReducedToZero`); resistances and immunities apply, no attack roll, no save.
- Damage type: force by default. If the Magus entered Arcane Cascade after casting a spell the same turn, the type recorded when the stance was entered (see Task 3); an unreadable or missing record is force with a GM line saying so ("Meteoric Spellstrike: Arcane Cascade type unreadable, force used").
- Display: the card names the spell and each creature on the line with its damage; no creature on the line says so.
- Left out: thrown weapons that need retrieval, ranged versions of the other Spellstrike feats, and any retroactive type for a stance entered before this change (defaults to force).
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2225, stays open"; the ticket goes to `verification` after merge. The audit fixture of archetype feats is unaffected (this is a Magus class feat); `magusAuditRows` picks the new entry up automatically and its test (`tests/spellstrike*.test.mjs`) is updated if it counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's own readers. Task 1 Step 1 and Task 3 Step 1 are the worker's read-only live confirmations (the specifier asked for the stance effect and the weapon range fields in particular).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actions.value: 2`, `actionType.value: "action"`, traits `arcane`, `magus` | prepared feat item; `findMagusFeat(item)` matches slug and `verifiedText` against its plain text |
| weapon range | weapon item `system.range` a bare Number (e.g. 30) or null for melee; unarmed attack range in `system.range` | `rangeIncrementFeet` reads `system.range` as a Number, or an object `{ increment }`, or a `thrown-N` trait; `strike.item` is the prepared weapon/melee item in `actor.system.actions`; `isMeleeStrikeAction` is the existing melee test |
| ranged strike action | n/a | an element of `actor.system.actions` (an Array of StrikeData with `.item`, `.label`, `.slug`), filtered by `strikeUsable` |
| Arcane Cascade stance | effect "Stance: Arcane Cascade" (`feat-effects/stance-arcane-cascade.json`) | an effect item with **no `system.slug`**: its derived slug is `stance-arcane-cascade` (item `slug` getter), `actor.itemTypes.effect` an Array; `arcaneCascadeBonus` matches the same two ways |
| spell damage | `system.damage` keyed object of `{ formula, type }` | `spellFirstDamageType(spell)` returns `{ type, all }` (first type and every type) |
| spell rank | `system.level.value` | `spellstrikeSpellRank(spell)` (heightened/effective rank via `effectiveSpellRank`) |
| the recorded stance type | n/a | a new combatant flag `pf2e-dungeon-crawl.arcaneCascadeType` (String damage type) written by the Task 3 hook |
| creatures on the line | n/a | `combat.combatants` documents with `token` (x, y, width, height in grid units) and `isDefeated` |

Type branches: melee vs ranged vs thrown vs ranged unarmed strike; cantrip, focus and ordinary spell; target inside vs outside the first increment; stance not entered / entered before a cast / entered after a cast; a spell with one vs several damage types; an ally vs enemy vs the target vs the Magus on the line; a wall blocking line of effect. Each is in the tests, with a live-shape fixture beside the compendium one.

## Review Focus

- A melee-only Magus is never offered the feat and every other Spellstrike feat is unchanged (Task 1).
- A target beyond the first range increment, a cantrip and a focus spell are not offered (Task 1).
- The damage is exactly double the cast rank, allies on the line are hit, the Magus and the target are not (Task 2).
- A creature behind a wall on the line takes nothing (Task 2).
- A stance entered before a cast, or one with no record, deals force with the GM line; one entered after a cast takes the recorded type (Task 3).

## Planner findings

- **The table is text-pinned, not hash-pinned** (`verifiedText`), so the entry follows that mechanism; "a changed text disables the entry" is the table's existing behaviour.
- **The cost is 2 actions** (`system.actions.value` is 2 in the pack), read from the item; Spellstrike's own cost is the executor's `SPELLSTRIKE_ACTIONS`, so the vocabulary check uses `featActionCost(item)` for this kind as it does for the others.
- **The vocabulary and the executor both iterate melee Strikes** (`readyMeleeStrikeActions` at ~11450 and in `resolveSpellstrikePick` ~30075); widening both for one kind means a shared `spellstrikeStrikesFor(actor, kind)` helper, not an `||` in each caller.
- **The stance record needs a hook:** the module does not observe the stance being entered (it only reads the effect, `arcaneCascadeBonus`). A `createItem` hook for the effect, run by the active GM for module combats, writes the flag when the actor cast a spell earlier the same turn; Task 3 Step 1 decides how "cast a spell this turn" is read (the turn's chat messages for a spell-cast by that actor since the turn began, or the agent turn state for NPC-controlled Magi).
- **Chosen type:** "any one damage type the spell could deal" is the cast spell's damage types; the hook records the first (`spellFirstDamageType`) and the trail's GM line lists the others, mirroring the Devastating emanation's several-types line.

---

### Task 1: The entry and the ranged branch

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` entry, `meteoricLineDamage`), `scripts/dungeon-combat.mjs` (`spellstrikeStrikesFor`, the vocabulary at ~11440, `resolveSpellstrikePick` ~30075, the kind lists at ~11494 and ~30132), `scripts/firearm-state.mjs` (import only)
- Test: `tests/spellstrike.test.mjs` and the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `meteoricLineDamage(rank) => 2 * rank` (non-finite or below 1 gives 0); `spellstrikeStrikesFor(actor, kind)` returning `readyMeleeStrikeActions(actor)` for every kind except `"meteoric"`, and for `"meteoric"` the ready strikes with `!isMeleeStrikeAction` and a finite `rangeIncrementFeet`; the vocabulary offers `spellstrike:meteoric-spellstrike` entries only for a target within that increment.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print, for a Magus with a ranged weapon, a thrown weapon and a ranged unarmed attack, `actor.system.actions[i].item.system.range`, `isMeleeStrikeAction(action)` and `rangeIncrementFeet(action.item)`; record on the ticket. If a thrown weapon's increment sits elsewhere (a `thrown-N` trait), note it.
- [ ] **Step 2: Write the failing tests:** the table has the entry with the four pinned sentences and a drifted text disables it (`findMagusFeat` returns null); `meteoricLineDamage(3)` is 6, `(0)` and `(NaN)` are 0; a Magus with only a melee weapon gets no `spellstrike:meteoric-spellstrike` entry; with a 30 ft ranged weapon the entry appears for a target at 30 ft and not at 35 ft; a cantrip and a focus spell are skipped; an uncharged Spellstrike offers none; cost 2 comes from the item; `resolveSpellstrikePick` for kind `meteoric` resolves a ranged strike and rejects a melee one; every other kind's picks are unchanged (an existing Lunging/Devastating test still passes). Fixtures include the live-shaped strike (a StrikeData-like object with `item.system.range` a Number and one with `{ increment }`) as well as the compendium shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2225): Meteoric Spellstrike entry and ranged Spellstrike`.

---

### Task 2: The trail

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`creaturesOnLine`, `applyMeteoricTrail`, the `if (kind === "meteoric")` branch beside the Devastating one at ~30221, the executor kind list at ~30132 and `executeFeatCandidate`'s dispatch if the kind list lives there)
- Test: `tests/dungeon-combat-meteoric-spellstrike.test.mjs` (new)

**Interfaces:**
- Produces: `creaturesOnLine(combat, magus, target) => combatant[]` (the cells of `lineCells` between the centre cells, endpoints dropped, each creature once, defeated skipped); `applyMeteoricTrail(combat, combatant, target, { spell, rank, damageType, typeNote }) => Promise<{ hits: [{ targetId, damage }], gmLines: string[] }>` (never throws; a failed victim is a GM line).

- [ ] **Step 1: Write the failing tests:** a 3rd-rank spell deals 6 to each creature on the line; allies, enemies and neutrals are all hit; the Magus and the target are not; a creature off the line is not; a creature partly on a line cell is hit once; a wall between the Magus and a creature (`hasLineOfSight` false) spares it; a defeated creature is skipped; no creature gives the "no creature on the line" card line; damage goes through `applyDamage` (resistance applies; stub asserts the roll formula `6[force]`); a failing `applyDamage` becomes a GM line and the others still resolve; the trail runs after the Strike whether it hit or missed; the Spellstrike's own damage and charge are untouched. Fixtures use TokenDocument-like `x`, `y`, `width`, `height` in grid units and a `hasLineOfSight` stub.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement** beside `applyDevastatingEmanation`; damage type from `readMeteoricType(combatant)` (Task 3) defaulting to force.
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2225): Meteoric Spellstrike line damage`.

---

### Task 3: The stance type record, architecture and version

**Files:**
- Modify: `scripts/spellstrike.mjs` (`readMeteoricType`), `scripts/dungeon-combat.mjs` or a new `scripts/arcane-cascade-type.mjs` (the `createItem` hook and its registration with the module's other hooks), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/arcane-cascade-type.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `recordArcaneCascadeType(combat, combatant, spell)` writing flag `arcaneCascadeType` (a damage-type string from `spellFirstDamageType`); `readMeteoricType(combatant) => { type: string, note: string | null }` (`{ type: "force", note: null }` with no record; the recorded type otherwise; `{ type: "force", note: "..." }` when the flag is unreadable); the `createItem` handler for the effect `stance-arcane-cascade` (matched by slug or by the name fallback `arcaneCascadeBonus` uses) that records the type when the actor cast a spell earlier the same turn and clears any older record otherwise.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world confirm the stance effect's `slug` (expected `stance-arcane-cascade`) and `name`, that `createItem` fires for it when a Magus enters the stance, and how to read "this actor cast a spell earlier this turn" (the last `spell` chat message of the actor since the turn began; print its `flags.pf2e.origin`/`context` and the spell's damage). Record on the ticket; if neither source is readable, the hook records nothing and the default (force plus the GM line) stands.
- [ ] **Step 2: Write the failing tests:** entering the stance after a fire-damage cast records `fire`; entering it before any cast records nothing and clears a stale record; a spell with two damage types records the first; a second turn does not inherit the record; `readMeteoricType` returns force with no flag, the type with one, and force with the note when the flag is malformed; the hook ignores other effects and non-GM clients; stance leaving clears the record. Fixtures use the effect's live shape (no `system.slug`, derived slug) and the compendium shape.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement,** then run `update-architecture-docs` (a new file or import edge is likely; record it in `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spellstrike.test.mjs tests/dungeon-combat-meteoric-spellstrike.test.mjs tests/arcane-cascade-type.test.mjs` plus the existing Devastating and Overwhelming Spellstrike tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2225): Meteoric Spellstrike (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2225, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected for Tasks 1 and 2; Task 3 runs `update-architecture-docs` and updates `docs/architecture.md` if the hook adds a file or import edge.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Magus with a bow uses Meteoric Spellstrike on a target inside the first increment with creatures (one an ally) between; each takes double the rank in force; after Casting a Spell then entering Arcane Cascade the same turn the trail uses the spell's type; a melee-only Magus is not offered it.
- **Owner-review points:** (1) allies on the line take the damage; (2) a stance entered before this change defaults to force; (3) the trail damages even when the Strike misses, which is how the text reads.
