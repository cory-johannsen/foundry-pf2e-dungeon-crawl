# Manipulate Flames (Red Dragon) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Ancient Red Dragon (both variants) can use Manipulate Flames (1 action) on a magical fire source or fire-spell Region within 100 ft whose DC and rank the module recorded: a counteract check (rank 10, +32, read from the item's own text) that, on success, either ends the spell or records the dragon as its controller with a GM note.

**Architecture:** One hash-pinned entry in `data/npc-prose-abilities.json` with a new op `counteractFire`, built on the existing `counteractFireSource` roll and #1078's registry. The registry's sources gain an optional recorded caster, and a scene flag records controllers. The choice of outcome is deterministic: end an enemy's fire, take control of a fire nobody on the field owns, never offer an ally's.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-manipulate-flames-design.md`; builds on #1078 (`fire-sources.mjs`, `extinguish`), #1956 (the counteract design; **depends on #1956 Task 1**, `scripts/npc-counteract-targets.mjs`'s `resolvableFire`).

## Global Constraints

- Entry `manipulate-flames|red-dragon-ancient`: name `Manipulate Flames`, `descriptionHash` `1ab8752a6e971f` (the Red Dragon (Ancient) and (Ancient, Spellcaster) items), cost 1. The Ravener's `Manipulate Flames` (hash `10f62a0360895e`, in `data/npc-fire-abilities.json` as `foeAreaDamage`) must not match this entry; the prose table matches on name and hash, so it does not.
- Counteract: rank 10 and modifier +32 come from `parseCounteractStats(item.system.description.value)` (the text says "counteract rank 10, counteract modifier +32"), never typed into the entry. A failure changes nothing.
- Range 100 ft from the dragon, a magical fire source (`resolvableFire`: lit, magical, finite `casterDc` and `spellRank`); a source without them is "counteract by hand" and not offered.
- Outcomes: end the spell through `extinguish`; or record the dragon as controller (scene flag) plus a GM note, with no per-turn behaviour.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1978, stays open". #2346 (a model of active spells and controllers) is out.

## Live shape of the fields read

Checked from `scripts/fire-sources.mjs` and `scripts/magical-darkness.mjs`; Task 1 Step 1 is the worker's live confirmation.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| fire source | n/a | plain object from `fireSourcesOnScene(scene)`: `{ id, kind, magical, spellRank?, casterDc?, lit, position, width, height, cells?, regionId?, tokenId? }`, ids `token:`, `tile:`, `spell:`, `region:` |
| fire-spell Region origin | n/a | `region.flags.pf2e.origin = { type: "spell", traits: [...], actor: <actor uuid string>, uuid: <item uuid>, name, castRank? }` (plain flags object); read `origin.actor` for the caster |
| registered spell fire | n/a | an element of the scene flag `spellFires` (Array of `{ id, regionId, position, magical, spellRank, casterDc }`), read with `scene.getFlag(MODULE_ID, "spellFires")` |
| dragon's side | n/a | `combatantAllies(combat, combatant)` returns combatants (a collection filtered to an Array); their `actor.uuid` strings |
| scene flag | n/a | `scene.getFlag(MODULE_ID, "fireControllers")` an object keyed by source id (new) |

Type branches: a source with a recorded `casterActorUuid` (an enemy's, an ally's) or none; a Region source (caster in `origin.actor`) or a token/tile/spell-fire source (tag field); a controller record for the source or none. Each appears in the tests.

## Review Focus

- A source with no recorded DC or rank is never offered or rolled (Task 2).
- An ally's fire is never offered; a fire already controlled by this dragon is not offered again (Task 2).
- The roll uses rank 10 and +32 from the text; a different text value changes the roll (Task 2).
- A failure changes nothing and spends the action; a success on an enemy's fire extinguishes it and clears any controller record (Task 2).
- The Ravener's Manipulate Flames still classifies as before and is not matched by this entry (Task 2).
- Control records the controller and whispers the GM, once (Task 2).

## Planner findings

- **Sources have no owner or controller today.** The spec says the AI "ends an enemy's fire", but nothing records whose fire a source is. Task 1 adds an optional `casterActorUuid` to the sources the registry builds: for a detected fire-spell Region from `flags.pf2e.origin.actor`; for a hand-registered spell fire and a tagged token or tile from an optional field in the existing record (`registerSpellFire`, the `fireSource` tag). Without it the entry would have to treat every fire as unowned.
- **Outcome rule (so both outcomes are reachable):** a fire whose recorded caster is an enemy of the dragon is ended; a fire with no recorded caster (a scene feature or a hand-tagged brazier) is taken under control; a fire whose caster is an ally is not offered. The spec says "the AI chooses"; this is the plan's deterministic reading (owner-review point).
- **Controller store.** A scene flag `fireControllers` keyed by source id (`token:...`, `spell:...`, `region:...`). A controlled source's record is dropped when it is extinguished.
- **The roll helper exists.** `counteractFireSource(combatant, item, source, rng)` (npc-prose-execute.mjs:142) already parses the item's own numbers and rolls against the source's `casterDc` and `spellRank`; this plan reuses it.
- **Prose-table seat.** The Ravener's text lives in `data/npc-fire-abilities.json`; the prose table is the seat for this one (Drench is there), by name and hash.

---

### Task 1: Recorded casters and controllers

**Files:**
- Modify: `scripts/fire-sources.mjs` (`taggedSource`, `fireSourcesOnScene`, `spellFireRegionSources`, `registerSpellFire`; new `fireControllerOf`, `setFireController`, `clearFireController`)
- Test: `tests/fire-sources.test.mjs` (`ls tests | grep fire-sources`)

**Interfaces:**
- Produces: sources carry optional `casterActorUuid: string` (Region: `region.flags.pf2e.origin.actor`; registered spell fire: the record's `casterActorUuid`; tagged token or tile: the tag's `casterActorUuid`); `registerSpellFire(scene, { ..., casterActorUuid? })` stores it; `fireControllerOf(scene, sourceId) => { controllerTokenId, controllerActorUuid, since } | null`; `setFireController(scene, sourceId, record) => Promise<void>` and `clearFireController(scene, sourceId)` over the scene flag `fireControllers`; `extinguish` calls `clearFireController` for the source it puts out (never throws on the clear).

- [x] **Step 1 (live check, worker; NOT run: no live Foundry reads this session, the shape is checked from repo fixtures and the pf2e source, see the report):** read-only: on a live scene with a placed fire spell area print `region.flags.pf2e.origin` and confirm `origin.actor` is an actor uuid string; record on the ticket.
- [x] **Step 2: Write the failing tests.** A Region source carries `casterActorUuid` from `origin.actor`; a tagged token source carries the tag's value; a registered spell fire round-trips it; a source with none has no field; `setFireController` then `fireControllerOf` returns the record and a second source is unaffected; `clearFireController` removes it; `extinguish` of a controlled source clears its record; existing registry tests unchanged.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/fire-sources.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1978): fire sources record their caster and controller`.

---

### Task 2: The op, the entry and the execution

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_OPS`, validation of `counteractFire`), `scripts/npc-prose-execute.mjs` (`runStep` case), `scripts/npc-prose-abilities.mjs` (candidates), `scripts/dungeon-combat.mjs` (`proseDeps`: `fireSourcesWithin(combatant, feet)`, `alliesOf`, `setFireController`, `whisperGm`), `data/npc-prose-abilities.json` (entry)
- Test: `tests/npc-prose-manipulate-flames.test.mjs` (new), `tests/npc-prose-table.test.mjs`

**Interfaces:**
- Consumes: Task 1; #1956 Task 1's `resolvableFire(source)`.
- Produces: step `{ op: "counteractFire", radiusFeet: 100 }` (rank and modifier are read from the item's text at execution); entry `{ key: "manipulate-flames|red-dragon-ancient", name: "Manipulate Flames", source: "pathfinder-monster-core", cost: 1, requirements: [], steps: [that step], limitations: ["a controlled fire has no per-turn behaviour: nothing models what the dragon does with it (#2346)", "an enemy's fire is ended; a fire with no recorded caster is taken under control"], summary, reviewer, fixture: { name: "Manipulate Flames", cost: 1, descriptionHash: "1ab8752a6e971f" } }` (the worker reads the real source slug from the item); candidates one per source within 100 ft that is `resolvableFire`, has no controller record for this dragon, and is not an ally's (`casterActorUuid` among `deps.alliesOf(...)` actor uuids), with `outcome: "end"` when the caster is a known enemy and `"control"` when none is recorded; execution: roll `counteractFireSource(combatant, item, source, deps.rng)`; a source that has become unresolvable, unlit or controlled aborts the action unspent; `counteracted` false leaves everything unchanged (the card reports the roll); on success `end` calls `deps.extinguishFire(source)`, `control` calls `deps.setFireController(scene, source.id, { controllerTokenId, controllerActorUuid, since })` and whispers `"<dragon> now controls <source kind> (it counts as Sustaining the spell; nothing models what that does each turn)"` to the GM.

- [x] **Step 1: Write the failing tests.** Offered: a magical fire 80 ft away with both numbers and an enemy caster (`end`); the same with no caster (`control`); not offered: no `casterDc`, no `spellRank`, 110 ft, unlit, non-magical, an ally's fire, a fire already controlled by this dragon. Rolling: with a stubbed `rng` forcing a success the entry extinguishes (enemy) or records the controller and whispers once (unowned); a stubbed failure changes nothing, extinguishes nothing, records nothing; the roll's modifier is 32 and rank 10 from a fixture of the real item text, and a fixture with different numbers changes them (proves it is parsed); the Ravener's item (hash `10f62a0360895e`) is not matched by this entry and still classifies as `foeAreaDamage`; a drifted text drops the entry. Live-shape cases: a Region source whose caster is read from `flags.pf2e.origin.actor`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-prose-manipulate-flames.test.mjs tests/npc-prose-table.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/npc-fire-abilities.test.mjs tests/npc-prose-abilities.test.mjs` (the real names via `ls tests | grep -i "npc-fire\|npc-prose-abilities"`). PASS.
- [x] **Step 5: Commit** `feat(#1978): Manipulate Flames`.

---

### Task 3: The audit and the version bump

**Files:**
- Modify: the audit fixtures that list the Red Dragon rows (`grep -ln "Manipulate Flames" tests/fixtures/*.json`: `npc-prose-audit.json`, `npc-prose-long-tail-audit.json`) and their count constants (`tests/audit-prose-long-tail.test.mjs`); `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the two Red Dragon rows to offered (the Ravener's row unchanged), with the no-per-turn-control limit in the note, and changes nothing else.
- [x] **Step 2: Update the count constants.**
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/fire-sources.test.mjs tests/npc-prose-manipulate-flames.test.mjs tests/npc-prose-table.test.mjs tests/npc-fire-abilities.test.mjs tests/audit-prose-long-tail.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1978): Manipulate Flames audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1978, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files); #1956 adds `npc-counteract-targets.mjs`, which this plan imports: run `update-architecture-docs` and record the result in the PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Ancient Red Dragon counteracts a magical fire (an enemy's, with a recorded caster) and puts it out; with an unowned magical brazier it takes control and the GM sees the note.
- **Owner review points:** (1) the outcome rule: end an enemy's fire, take control of an unowned one, never an ally's (the spec leaves the choice to "the AI"); (2) control has no per-turn behaviour (#2346); (3) sources record a caster only where PF2e or the GM recorded it, so a fire with an unrecorded owner reads as unowned.
