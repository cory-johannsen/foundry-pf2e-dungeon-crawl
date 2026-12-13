# Walk Through the Conflagration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI-controlled kineticist character can use Walk Through the Conflagration: teleport to a free square within 120 ft in sight adjacent to an open flame or to a creature taking persistent fire damage, with a 5-ft fire whorl either before departing or after arriving (two candidates, the model choosing).

**Architecture:** Follow the Elemental Transformation (#1857) character-feat pattern: a reviewed allowlist entry (`kineticist` set plus `FEAT_STATE_META["walk-through-the-conflagration"]` with a `conflagration` shape pinned by description hash), a pure module `scripts/conflagration-walk.mjs` (destination choice, dice, whorl timing), vocabulary entries `computeConflagrationEntries` (one per whorl timing, each carrying the chosen destination cell), and an executor `executeConflagrationFeat` that moves the token with `token.move({ action: "displace" })` as the NPC teleport does and deals the whorl through the existing basic-save damage helpers.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-walk-through-conflagration-design.md`; builds on #1743 (teleport), `scripts/fire-sources.mjs` (`fireSourcesOnScene`, `fireSquaresNear`), #1857 and the Erosion Aura precedent (`applyErosionAuraTurnStart`).

## Global Constraints

- Pinned feat (`descriptionHash` of the 8.7.2 text): Walk Through the Conflagration **`1f535871cc4696`** (kineticist level 14, traits fire/impulse/kineticist/overflow/primal/teleportation). A changed text disables the entry. **The pack item is a 2-action impulse (`actions.value: 2`), not the 1 action the spec states; the plan reads the item's own cost** (a spec correction and owner-review point).
- Scope: AI-controlled characters (`actor.type === "character"`). No NPC has it in the 8.7.2 packs, so it goes through the character feat path, not the NPC teleport table; the spec's "reviewed teleport entry" reduces to the allowlist entry plus the pinned hash.
- Destination: a free cell (not occupied, not a forbidden zone, on the scene, footprint-aware) within 120 ft (`Math.floor(120 / gridDistanceFt)` squares, Chebyshev) of the kineticist, in line of sight from the kineticist (`hasLineOfSight`), and adjacent (within 1 square) to a lit fire source (`fireSourcesOnScene(scene)` entries with `lit !== false`; `fireSquaresNear`) or to a creature taking persistent fire damage (an actor with a condition item `slug === "persistent-damage"` whose `system.persistent.damageType === "fire"`). The chosen cell is the one nearest the kineticist's current position per candidate (ties: lowest row, then column), computed once at vocabulary time and re-validated at execution. None found: not offered.
- Candidates: two per use, `whorl: "depart"` and `whorl: "arrive"`, ids `feat:<itemId>:depart` and `:arrive`; the model chooses.
- The whorl: a 5-ft emanation centred on the kineticist where it stands when the whorl happens (departure square, or arrival square). Damage `(floor((level - 14) / 3) + 4)d6` fire with `level = actor.level`; each +3 levels adds 1d6 (the formula is the heightening). Each living creature in the emanation (allies included, not the kineticist) rolls a basic Reflex save against the kineticist's class DC; damage via the existing `rollNpcAbilitySave`/`applyBasicSaveDamage` path (the Erosion Aura precedent), one `DamageRoll` per target.
- No movement reactions fire (a teleport); "fails if it would bring another creature" is a note on the action card only.
- The effigy of flame is flavour and is left out, as is a player-character version.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2168, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (the feat JSON); `fire-sources.mjs` and the Volcanic Purge handler (`dungeon-combat.mjs` ~27561) show the live persistent-damage condition shape. Task 2 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 2`, `selfEffect: null`, `rules: []` | prepared `FeatPF2e` on `actor.itemTypes.feat`, `slug` `walk-through-the-conflagration`; cost `item.system.actions.value` |
| fire sources | n/a | `fireSourcesOnScene(scene)` returns plain objects `{ id, kind, position: { x, y }, width, height, lit, magical, ... }` (a token source also has `tokenId`) |
| persistent fire damage | condition `persistent-damage` | a **condition item** in `actor.itemTypes.condition` with `slug: "persistent-damage"` and `system.persistent.damageType === "fire"` (not a status Set) |
| class DC | n/a | for a kineticist character `actor.system.attributes.classDC.value` (a derived Number); if absent, `actor.system.proficiencies.classDCs.kineticist.dc`; Task 2 Step 1 confirms which exists |
| level | n/a | `actor.level` Number |
| token move | n/a | `combatant.token.move({ x, y }, { action: "displace" })` as the NPC teleport at `dungeon-combat.mjs` ~20165 |

Type branches: lit vs unlit fire; token-light vs tagged vs spell-fire sources; persistent fire vs persistent other damage; cell in sight vs not; level 14, 17, 20; two whorl timings. Each is in the tests.

## Review Focus

- An unlit fire, a non-fire persistent damage, a cell out of sight or beyond 120 ft is not a destination (Task 1).
- The whorl dice at levels 14, 17 and 20 are 4d6, 5d6 and 6d6 (Task 1).
- Depart hits the creatures around the origin; arrive hits those around the destination (Task 3).
- A failed move deals no whorl and spends nothing (Task 3).
- A changed text offers nothing; an NPC is never offered it (Task 2).

## Planner findings

- **The feat costs 2 actions** in 8.7.2 (the spec says 1); the plan reads the item's cost.
- **It is a class feat, not an NPC ability**, so the spec's "reviewed teleport entry through the existing teleport plan" does not apply; the character feat path does. Only the destination search is similar to `planNpcTeleport`, which targets a creature and cannot be reused (its anchor is a combatant), so the plan has its own small search.
- **Open flame** uses the module's own `fireSourcesOnScene`, which already covers tagged tokens, fire-lit tokens and spell fires; an unlit or hand-tagged torch is not a destination (the spec's owner-review point).
- **Class DC** has two possible live homes; the gate step settles it.

---

### Task 1: The pure module

**Files:**
- Create: `scripts/conflagration-walk.mjs`
- Test: `tests/conflagration-walk.test.mjs` (new)

**Interfaces:**
- Produces: `CONFLAGRATION_SLUG = "walk-through-the-conflagration"`, `CONFLAGRATION_HASH = "1f535871cc4696"`, `WHORL_FEET = 5`, `RANGE_FEET = 120`; `whorlDice(level) => number` (`floor((level-14)/3)+4`); `whorlFormula(level) => string` (`"<n>d6"`); `hasPersistentFire(actor) => boolean`; `pickDestination({ start, cells, sources, burning, rangeSquares, free, visible }) => { gx, gy } | null` (pure over injected predicates); `conflagrationNote() => string`.

- [ ] **Step 1: Write the failing tests:** `whorlDice` 14 gives 4, 16 gives 4, 17 gives 5, 20 gives 6; `hasPersistentFire` true for a live-shaped condition item with `system.persistent.damageType: "fire"`, false for acid persistent and for none; `pickDestination` picks the nearest free visible cell adjacent to a lit source, ignores an unlit source, a cell beyond range, an occupied cell and a non-visible cell, uses a burning creature's cell as an anchor, returns null with no anchor, breaks ties by row then column.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/conflagration-walk.test.mjs` FAIL.
- [ ] **Step 3: Implement.** Pure, no Foundry globals.
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2168): conflagration walk rules`.

---

### Task 2: The reviewed entry, vocabulary and audit fixture

**Files:**
- Modify: `scripts/feat-action-allowlist.mjs` (`kineticist` set; `FEAT_STATE_META` entry `{ conflagration: { hash } }` and its validation), `scripts/dungeon-combat.mjs` (`computeConflagrationEntries`), `scripts/agent-candidates.mjs` (`buildFeatVocabulary` entry kind `conflagration`, one candidate per whorl), `scripts/kinetic-state.mjs` (remove the `walk-through-the-conflagration` reason), `tests/fixtures/kineticist-feat-audit.json` (regenerated)
- Test: `tests/dungeon-combat-conflagration.test.mjs` (new), `tests/feat-action-allowlist.test.mjs`, `tests/audit-kinetic-spellshape.test.mjs`

**Interfaces:**
- Produces: `computeConflagrationEntries(combat, combatant, turnState) => entry[]` (two entries `{ kind: "conflagration", whorl, cell, itemId, slug, name, cost, traits, effectSummary }` or none); candidate ids as above.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a kineticist character's class DC properties (`system.attributes.classDC`, `system.proficiencies.classDCs`), the feat's `system.actions.value`, and `fireSourcesOnScene(canvas.scene)` on a scene with a torch token; record on the ticket.
- [ ] **Step 2: Write the failing tests:** both entries are offered with a lit torch token two squares from a free in-sight cell and enough actions; none without a lit source or burning creature, with only 1 action remaining, for an NPC, with a drifted description; the destination cell is the nearest valid one; the audit fixture row leaves `impulse-state` (the count drops by one) and the allowlist test passes. Fixtures carry the live shapes in the table above as well as the compendium shape.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement,** regenerating the fixture with `PF2E_SYSTEM_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-archetype-feats.mjs kineticist` (diff touches only the row, the counts and date lines).
- [ ] **Step 5: Run to verify they pass,** plus `tests/agent-candidates.test.mjs` and the Elemental Transformation tests. PASS.
- [ ] **Step 6: Commit** `feat(#2168): conflagration walk offered`.

---

### Task 3: The executor and the whorl

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeConflagrationFeat`, the `executeFeatCandidate` branch `candidate.kind === "conflagration"`)
- Test: `tests/dungeon-combat-conflagration.test.mjs`

**Interfaces:**
- Produces: `executeConflagrationFeat(combat, combatant, candidate) => { performed, attacks: 0, text, tone }`: re-validates the feat (hash), the cell (still free, in sight and in range) and the anchor; for `depart` runs the whorl at the origin, moves the token, for `arrive` moves first and runs the whorl at the destination; spends no reactions; posts the card with the note.
- Consumes: Tasks 1 and 2; `resolveAreaHealRecipients`-style distance helpers (`pf2eDistanceFeet`), `rollNpcAbilitySave`, `applyBasicSaveDamage`.

- [ ] **Step 1: Write the failing tests:** `depart` damages a creature next to the origin (not one next to the destination) then moves; `arrive` moves then damages one next to the destination; a creature outside 5 ft is untouched; the kineticist itself is never hit; basic Reflex outcomes (success halves, critical success none, failure full, critical failure double) through injected save and damage deps; a cell that became occupied makes the use not performed with no move and no damage; a failed `token.move` deals no whorl; no reaction hooks run; a throwing save for one creature is logged and the others still resolve.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2168): conflagration whorl`.

---

### Task 4: Architecture docs and version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Run `update-architecture-docs`** (the new `scripts/conflagration-walk.mjs` imported by `dungeon-combat.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/conflagration-walk.test.mjs tests/dungeon-combat-conflagration.test.mjs tests/feat-action-allowlist.test.mjs tests/audit-kinetic-spellshape.test.mjs`; PASS; one full suite on the branch before the PR.
- [ ] **Step 3: Commit** `feat(#2168): Walk Through the Conflagration (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2168, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new script and a dungeon-combat import; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/` (the regenerated fixture is a test file): world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI kineticist at level 14+ next to a lit torch token uses the impulse, appears adjacent to the flame, and a creature within 5 ft of the whorl's centre takes the fire damage with a basic Reflex save; with no flame nothing is offered.
- **Owner-review points:** (1) the impulse costs 2 actions in 8.7.2, not 1; (2) a fire-lit token counts as an open flame through the module's fire table, so an unlit or hand-tagged torch is not a destination; (3) the plan has its own destination search because `planNpcTeleport` anchors on a combatant.
