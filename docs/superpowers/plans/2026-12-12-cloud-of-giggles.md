# Cloud of Giggles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Ancient Delight Dragon (Will DC 41) and the Delight Archdragon (Will DC 45) can use Cloud of Giggles: a 10-minute Huge gas form with physical resistance 20 and precision immunity, no spells, items, Strikes or attack/manipulate actions, fly Speed only, free passage through other creatures' squares, an end-of-turn Will save against everyone sharing its space (Off-Guard until the end of the dragon's next turn on a failure), and a Dismiss that needs room for its original size.

**Architecture:** Two hash-pinned `assumeForm` entries in `data/npc-prose-abilities.json` carrying three new step fields (`onlyFly`, `shareSpaces`, `giggles`). The form record (`form-state.mjs`) gains the flags and the original footprint. The movement planner, the two occupancy helpers and the Dismiss gate read the record; a `pf2e.endTurn` handler runs the giggles save. Everything else is #1554's existing form (resistance, immunity, restrictions).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-cloud-of-giggles-design.md`; builds on #1554, #1077, #1931 (`assumeForm`), #1030 (condition timers).

## Global Constraints

- Entries (pf2e 8.7.2 `descriptionHash`): Ancient Delight Dragon (and Spellcaster) `082ba146585e84`, Will DC 41; Delight Archdragon (and Spellcaster) `05345cebe6bdff`, Will DC 45. Name `Cloud of Giggles`, cost 2, once per day (the item's own `system.frequency`). A changed text drops the entry.
- Form: `durationSeconds: 600`, `dismissCost: 1` (Dismiss is the item's own wording "can Dismiss this action"; the existing Dismiss path spends the cost the entry gives; the text names no cost, so the plan uses 1 as #1554's forms do), rules `Resistance physical 20`, `Immunity precision`, `CreatureSize huge`, `restricts: ["cast-spell", "activate-item", "manipulate-action"]` (as Sand Form: it drops every Strike and ability carrying the attack or manipulate trait).
- The dragon is Large (`system.traits.size.value` `lg`); the cloud is Huge (3 by 3 squares). Dismiss needs its Large footprint (2 by 2) free of walls and other creatures at its position.
- Giggles: every creature whose footprint overlaps the dragon's at the end of the dragon's turn makes a Will save at the entry's DC; a failure is Off-Guard until the end of the dragon's next turn; once per creature per turn; nothing rolled when none share the space.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1972, stays open".

## Live shape of the fields read

Checked from the module's source and the pack data; Task 1 Step 1 is the worker's live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| form record | n/a | `actor.flags["pf2e-dungeon-crawl"].form` plain object (`getFlag` or `flags`), now with `onlyFly`, `shareSpaces`, `giggles { dc }`, `originalFootprint { gw, gh }` |
| actor size | `system.traits.size.value` `"lg"` | `actor.size` is the prepared size slug and changes under the form's `CreatureSize` rule; the token's `width` and `height` (squares) are the footprint source (`footprint(token, gridSize)`) |
| speeds | `system.attributes.speed.otherSpeeds[].type/value` | `actor.system.movement.speeds.fly.value` (number) as `strideByPosture` reads it |
| token | n/a | `combatant.token` is a TokenDocument in `combat.combatants`; `footprint(token, gridSize)` returns `{ gx, gy, gw, gh }` |
| combatants | n/a | `combat.combatants` a collection; read `Array.from(combat.combatants)` |

Type branches: a form record with and without the new flags (an older record reads as no flags); a creature with a fly Speed or none; a footprint blocked by a wall edge, by another creature or by neither. Each appears in the tests.

## Review Focus

- While the form lasts, no land, swim, burrow or climb move is planned or offered, and a dragon with no fly Speed in the form plans none (Task 2).
- The dragon's path may end in a square holding another creature; every other creature's path still may not, and walls still block the dragon (Task 3).
- The giggles save runs once per overlapping creature per dragon turn, never for the dragon itself, never when nobody shares the space, and uses the entry's DC (Task 4).
- Off-Guard ends at the end of the dragon's next turn, not the victim's (Task 4).
- Dismiss is refused when a wall or another creature blocks the original footprint, and works once the others move (Task 5).
- A changed text drops either entry (Task 1).

## Planner findings

- **Two seams carry nearly all occupancy.** `hostileFootprints` (dungeon-combat.mjs ~11772, edge-blocking in `findPath` through `isBlocked`) and `otherCombatantFootprints` (~11792, landing choice; "a Stride may never end sharing a square with anyone" #27). The `cellOccupied` call sites that read their results are: the walk landing (12122, 12172), approach/retreat planning (17831, 18058, 18108), the carry and swallow variants (13187, 18385, 18461), spawn and return spots (17018, 17683, 19834, 28158) and the burrow surfacing (4363). Task 3 inventories all of them by grep, passes the mover's `shareSpaces` into the two helpers (they already take the mover) and lists, per site, whether it is the dragon's own movement (skips creatures, keeps cover items and walls) or another creature's (unchanged).
- **`CreatureSize huge` may not resize the token.** The form's rule changes the prepared size, but whether the token's `width` and `height` follow (and so the footprint the planner reads) is unverified; Task 1 Step 1 checks it live. If the token does not resize, the module resizes it (form-state records the original and restores it on leaving the form); the owner-review point of the spec stands.
- **The form record has no original size.** Dismiss "reads the original size from the form record" but the record has none today; Task 1 adds `originalFootprint` at entry and the Dismiss restore.
- **`onlyFly` is not a restriction.** `restricts` filters actions; mode choice lives in the movement-candidate builder (`strideByPosture(..., { mode })` and the candidate modes around dungeon-combat.mjs ~17458). Task 2 makes the mode list a function of the record.
- **Off-Guard on the dragon's clock.** `scheduleConditionRemoval` keys expiry to the victim's own next turn; the giggles need the dragon's. Task 4 records the `npcAbilityExpiry` entry directly with `endOfTargetsNextTurn(combat, dragon.id)`.
- **Spec drift:** the item's text gives no Dismiss action cost; #1554's forms use 1, which Task 1 keeps and flags.

---

### Task 1: The form step, the record and the entries

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`assumeForm` validation: `onlyFly`, `shareSpaces` booleans and `giggles: { dc }`), `scripts/npc-prose-execute.mjs` (the `assumeForm` case passes them into `enterForm` and stores `originalFootprint`), `scripts/form-state.mjs` (record fields, `formOnlyFly(actor)`, `formSharesSpaces(actor)`, `formGiggles(actor)`), `data/npc-prose-abilities.json` (two entries)
- Test: `tests/npc-prose-table.test.mjs`, `tests/form-state.test.mjs` (`ls tests | grep form-state`), `tests/npc-prose-cloud-of-giggles.test.mjs` (new)

**Interfaces:**
- Produces: step fields `onlyFly?: true`, `shareSpaces?: true`, `giggles?: { dc: number }` on `assumeForm` (only valid together with a `durationSeconds`); record fields of the same names plus `originalFootprint: { gw, gh }` (the token's footprint just before the form); readers `formOnlyFly(actor) => boolean`, `formSharesSpaces(actor) => boolean`, `formGiggles(actor) => { dc } | null`; entries `cloud-of-giggles|ancient-delight-dragon` (hash `082ba146585e84`, `giggles.dc` 41) and `cloud-of-giggles|delight-archdragon` (hash `05345cebe6bdff`, `giggles.dc` 45): step `{ op: "assumeForm", slug: "cloud-of-giggles", name: "Cloud of Giggles", rules: [Resistance physical 20, Immunity ["precision"], CreatureSize "huge"], durationSeconds: 600, dismissCost: 1, restricts: ["cast-spell", "activate-item", "manipulate-action"], onlyFly: true, shareSpaces: true, giggles: { dc } }`, cost 2, fixture `{ name: "Cloud of Giggles", cost: 2, descriptionHash }`.

- [x] **Step 1 (live check, worker; done from the pf2e 8.7.2 source, no live query was made, and the resize is implemented defensively):** read-only: on a live actor in a `CreatureSize` form (a Crystalline Dust Form creature or any tiny/huge form) print the token's `width`, `height` and `actor.size` before and after; record on the ticket. If the token does not follow the size, add the resize and its restore to this task (tests below cover both).
- [x] **Step 2: Write the failing tests.** Table: the new fields validate; a non-boolean or a `giggles` without a numeric `dc` is rejected; an old entry without them is unchanged. Record: after `assumeForm` with the fields the record carries them and `originalFootprint` from the token (a 2 by 2 Large token), and the three readers return them; an older record without them reads false/null. Entries: each hash matches the real item (from a fixture slice of the pack items), each carries its own DC (41, 45), the cost is 2 and `dismissCost` is 1; a drifted text drops the entry; the existing Sand Form entry still validates.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-prose-table.test.mjs tests/form-state.test.mjs tests/npc-prose-cloud-of-giggles.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1972): Cloud of Giggles entries and form flags`.

---

### Task 2: Fly only

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (movement-candidate modes and `strideByPosture`'s mode argument; the NPC move modes `NPC_MOVE_MODES` ~18122)
- Test: `tests/dungeon-combat-form-only-fly.test.mjs` (new; model it on `tests/dungeon-combat-terrain-forbidden.test.mjs`'s setup)

**Interfaces:**
- Consumes: Task 1's `formOnlyFly(actor)`.
- Produces: `effectiveMoveModes(actor, modes) => string[]`: `modes` unchanged unless `formOnlyFly(actor)`, then `modes.filter((m) => m === "fly")`; every place that enumerates a creature's movement modes (the movement-candidate builder, `NPC_MOVE_MODES` consumers, the carry-mode list, the "stride by posture" default) passes through it; a creature with no fly Speed in the form gets no mode and plans no move (`"no-speed"`).

- [x] **Step 1: Write the failing tests.** A dragon with land 60 and fly 160 in the form: `strideByPosture` plans in fly mode only and the candidates list holds no land/swim/burrow/climb move; out of the form: unchanged (land and fly both). A form-record without `onlyFly` is unchanged. A dragon with fly 0 gets `"no-speed"`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-form-only-fly.test.mjs` FAIL.
- [x] **Step 3: Implement** by grepping every use of `speeds?.[mode]` and the mode lists (`grep -n "NPC_MOVE_MODES\|mode = \"land\"" scripts/dungeon-combat.mjs`) and routing each through `effectiveMoveModes`; list the sites touched in the commit message.
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/dungeon-combat-terrain-forbidden.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#1972): a form that only flies plans only fly moves`.

---

### Task 3: Sharing spaces

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`hostileFootprints`, `otherCombatantFootprints`, and each `cellOccupied` site the inventory lists)
- Test: `tests/dungeon-combat-form-share-spaces.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `formSharesSpaces(actor)`.
- Produces: `hostileFootprints` and `otherCombatantFootprints` return only the living cover footprints (`livingCoverFootprints`) when `formSharesSpaces(combatant.actor)`; no other helper changes; walls are untouched (`wallBlocked` is separate).

- [x] **Step 1: The inventory.** Run `grep -n "cellOccupied(\|hostileFootprints(\|otherCombatantFootprints(" scripts/dungeon-combat.mjs` and write the table into the commit message: each site, whether the mover is the dragon's own (skip creatures) or another creature (unchanged), and whether it reads the two helpers or builds its own list. A site that builds its own list (the spawn, return and surfacing sites) is changed only when the mover is the dragon; the others are left.
- [x] **Step 2: Write the failing tests.** The dragon's Stride ends on a square holding an ally, and on one holding an enemy; the same Stride for a goblin refuses both; a wall between still blocks the dragon; a living cover item still blocks the dragon; the dragon out of the form is blocked by creatures as before; another creature's path through the dragon's cloud squares is unchanged (the dragon still blocks them).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-form-share-spaces.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus the movement tests (`ls tests | grep -i "stride\|dungeon-combat-move"`, name them). PASS.
- [x] **Step 6: Commit** `feat(#1972): a gas form shares other creatures' squares`.

---

### Task 4: The end-of-turn giggles

**Files:**
- Create: `scripts/form-giggles.mjs`
- Modify: `scripts/module.mjs` (the `pf2e.endTurn` handler, GM only), `scripts/dungeon-combat.mjs` (a `giggleDeps` builder next to `proseDeps`)
- Test: `tests/form-giggles.test.mjs` (new)

**Interfaces:**
- Produces: `runGiggles(combat, combatant, deps) => Promise<{ saved: string[], giggling: string[] }>`: a no-op unless `formGiggles(combatant.actor)`; for each other combatant (not defeated) whose token footprint overlaps the dragon's, not already in `giggledThisTurn`, it rolls `deps.rollWill(victim, dc)`; a failure (or critical failure) calls `deps.applyOffGuard(victim, { until: dragonNextTurnEnd })`; marks the victim in the turn's list; never throws, one failing victim never stops the others. `deps.rollWill` is the module's save helper (the `rollSaveAgainstDc` family the other saves use); `deps.applyOffGuard` adds `off-guard` through `applyNpcAbilityCondition` and records `{ targetId: victim.id, conditionSlug: "off-guard", expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, dragon.id) }, source: "Cloud of Giggles" }` with `recordNpcAbilityExpiry`.

- [x] **Step 1: Write the failing tests.** Two creatures overlapping, one fails (stubbed roll): only that one gets Off-Guard with an expiry at the end of the dragon's next turn (the round and turn of the dragon's slot, not the victim's); the saver gets nothing; none overlapping: no roll at all; the dragon is never its own target; a defeated creature is skipped; the same creature is not rolled twice in one turn (call twice); the DC used is the record's; a form without `giggles` does nothing; a throwing roll for one creature does not stop the next.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/form-giggles.test.mjs` FAIL.
- [x] **Step 3: Implement** and register in the existing `pf2e.endTurn` GM hook beside `decayFrightenedAtEndOfTurn`.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1972): the cloud's end-of-turn giggles save`.

---

### Task 5: Dismiss needs room

**Files:**
- Modify: `scripts/npc-prose-abilities.mjs` (the Dismiss offer ~104), `scripts/npc-prose-execute.mjs` (the `dismiss` path ~393), `scripts/dungeon-combat.mjs` (`proseDeps.originalFootprintFree(combat, combatant)`)
- Test: `tests/npc-prose-cloud-of-giggles.test.mjs`

**Interfaces:**
- Produces: `deps.originalFootprintFree(combat, combatant) => boolean`: true when the record's `originalFootprint` anchored at the dragon's current top-left square has no wall edge crossing it and overlaps no other creature or living cover item; the Dismiss candidate is offered only when it is true for a form whose record has `shareSpaces`; executing Dismiss re-checks it and returns `{ performed: false }` if it no longer holds.

- [x] **Step 1: Write the failing tests.** With the cloud's square free (2 by 2 inside the 3 by 3): Dismiss is offered and works; with another creature in the 2 by 2: not offered; with a wall edge across the 2 by 2: not offered; the creature leaves: offered again; a form without `shareSpaces` (Sand Form) is unchanged.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/npc-prose-abilities.test.mjs` (the real name: `ls tests | grep npc-prose-abilities`). PASS.
- [x] **Step 5: Commit** `feat(#1972): Dismiss only with room for the original size`.

---

### Task 6: The audit and the version bump

**Files:**
- Modify: the audit fixture that lists the four Cloud of Giggles rows (`grep -ln "Cloud of Giggles" tests/fixtures/*.json`) and its count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the four rows (two entries) to offered and changes nothing else.
- [x] **Step 2: Update the count constants.**
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/npc-prose-table.test.mjs tests/form-state.test.mjs tests/npc-prose-cloud-of-giggles.test.mjs tests/dungeon-combat-form-only-fly.test.mjs tests/dungeon-combat-form-share-spaces.test.mjs tests/form-giggles.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1972): Cloud of Giggles audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1972, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file, `scripts/form-giggles.mjs`, imported by `module.mjs` and `dungeon-combat.mjs`: run `update-architecture-docs` in the same PR (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Ancient Delight Dragon becomes a cloud, flies through the party's squares, and at the end of its turn the overlapping creatures roll the Will save (Off-Guard on a failure); Dismiss is refused while a creature shares the space.
- **Owner review points:** (1) no shared-space model exists, so the plan overrides occupancy only for the dragon's own movement at the two helper seams; a site not in the inventory may still reject a shared square; (2) the token may not resize with `CreatureSize`; Task 1 Step 1 decides; (3) the item's text gives Dismiss no cost, so 1 action as #1554's forms; (4) Off-Guard lasts until the end of the dragon's next turn (the item's wording), even if the victim acts first.
