# Pleroma Spheres of Creation and Oblivion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Pleroma (level 20) uses Generate Sphere (a one-square Region of creation or oblivion) and Propel Sphere (the sphere flies 10 feet and damages or slays what it enters), with a vanishing sphere of creation exploding into a 30-foot permanent-blinding burst.

**Architecture:** New module `scripts/pleroma-spheres.mjs` owns the sphere: it places a one-square Region flagged `pleromaSphere` (following `spell-region.mjs`'s `placeSpellRegion`/`moduleFlagOf`/`removeSpellRegions` pattern, but with its own flag so the spell sweep never touches it), runs its own lifetime sweep from the same hooks (`updateCombat`, `updateWorldTime`, `deleteCombat`, registered through `module.mjs` `safeRegister`), the creation explosion, and Propel Sphere's move-and-hit. Two reviewed entries in new `data/npc-pleroma-spheres.json` (validator/loader/getter/setter, hash-pinned, `reviewer`, `fixture`; the `npc-prose-table.mjs` `descriptionHash` pattern) give the AI its two Generate Sphere candidates (one per kind) and Propel Sphere. Saves go through the existing save roller (`rollNpcAbilitySave`) so #915's incapacitation handling applies. `dungeon-combat.mjs` gets call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-pleroma-spheres-design.md`. Refs #2981, #2766, #2115, #1613, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Generate Sphere** `095ac9a37ed074` (Pleroma, L20; 2 actions; concentrate, divine): "The pleroma manifests a 2-foot-diameter sphere of energy: either a white sphere of creation that hovers above their left hand or a black sphere of oblivion above their right. A sphere vanishes after 1 minute, when it is more than 300 feet from the pleroma, or when the pleroma Generates a Sphere of that type again. A sphere of oblivion winks out of existence when it vanishes, but a sphere of creation explodes in blinding light: each creature in a 30-foot emanation must succeed at a Fortitude save (DC 43) or be permanently Blinded. This is a light effect."
  - **Propel Sphere** `079dc1ce9067ea` (1 action; concentrate, divine): "Requirements: the pleroma has a sphere active. The pleroma makes one of its spheres fly 10 feet in any direction, ignoring difficult terrain and greater difficult terrain. A sphere of creation creates new matter in its path ... A sphere of oblivion destroys unattended objects it touches, though larger objects are destroyed at a rate of one 10-foot cube per round of contact. The sphere can enter the space of a creature; when it does, the creature takes 20d6 damage with a Fortitude save (DC 43). This is an incapacitation effect. Success: no damage, and the creature is pushed out of the sphere to the nearest open space of the GM's choice. Failure: full damage (vitality for creation, void for oblivion, damaging any type of creature regardless of its normal immunities), then pushed out. Critical failure: as failure, but double damage. A creature reduced to 0 HP is slain instead of being pushed out, merged with new matter or completely destroyed; it can be restored only through a Wish ritual or similarly powerful effect. This is a death effect." (The worker's Step 1 pastes the full pack text; "..." above only shortens this plan's quote.)
- **The sphere (spec 1, Task 1):** a one-square Region flagged `flags[MODULE_ID].pleromaSphere = { ownerCombatantId, kind: "creation" | "oblivion", createdWorldTime, expiresAtWorldTime (= created + 60), endsWithCombat: true }`, labelled and coloured white (creation) or black (oblivion). One per kind per pleroma. Not flagged `spellRegion`, so `sweepExpiredSpellRegions` and `removeCombatSpellRegions` never see it; the module's own sweep does.
- **Generate Sphere (spec 2, Task 1):** two candidates, one per kind, each offered only when none of that kind is active (the AI never regenerates, so it never explodes one that way); the sphere is placed in an open square adjacent to the pleroma, toward the nearest enemy (deterministic: the nearest open adjacent square by distance to that enemy, row-major tiebreak). Cost 2 actions.
- **Lifetime (spec 3, Task 2):** a sphere vanishes after 1 minute of world time, when more than 300 feet from the pleroma (checked whenever the sphere or the pleroma moves, `updateToken` for the owner's token and after Propel Sphere), when a sphere of that type is generated again (the old one vanishes by the rule), and when the combat ends (**without exploding**, owner-review point: the text's "vanishes" conditions do not include combat ending, so this is the module's lifetime rule, as for spell regions). A vanishing sphere of **oblivion** disappears with no effect. A vanishing sphere of **creation** explodes: each creature within 30 feet of the sphere's square with line of effect (the pleroma and its allies included, as the text says) rolls Fortitude DC 43; a failure or critical failure makes it **permanently Blinded** (native Blinded condition, flagged `flags[MODULE_ID].permanentBlind` so it is never swept; a light effect: a creature immune to light effects is spared, read from the actor's `traits`/immunities for `light`, Task 2 Step 1 reads the live shape). The 30-foot emanation reads the sphere's square, not the pleroma.
- **Propel Sphere (spec 4, Task 3):** offered when a sphere is active. The sphere moves up to 10 feet (2 squares) in a straight line toward the chosen enemy, ignoring terrain; the Region moves to the new square. Each creature whose space the sphere enters, **the end square included**, rolls Fortitude DC 43 (incapacitation: a creature of higher level than the pleroma, 20, improves its result by one degree through the engine's handling, confirmed in Task 3 Step 1). **Critical success is treated as success** (owner-review point: the text lists success, failure and critical failure only): no damage, pushed to the nearest open square, chosen deterministically (nearest by distance, then row-major). Failure: **20d6** vitality (creation) or void (oblivion) damage **ignoring the creature's immunities** (the damage is applied as untyped-immunity-bypassing: Task 3 Step 1 reads how `applyDamageWithProtection` handles an immunity bypass and uses the system's own way, not a reimplementation), then pushed out. Critical failure: double damage, then pushed out. A creature reduced to **0 HP is slain**, not pushed, through the module's instant-death path; the card notes "only a Wish ritual or similarly powerful effect restores it". Task 3 Step 1 finds that path (the module has no single exported helper today: candidates are the Dead status toggle at `combat-leaves.mjs` ~3809 and the damage seam's defeat handler); if none exists, `slayCreature(actor)` is added in the new module (reduce to 0 through the damage seam, then the Dead status) and named in the PR. A sphere ending more than 300 feet from the pleroma vanishes by the lifetime rule.
- **Not modelled (spec 5):** matter created by a sphere of creation (a GM note on the card; the AI never manifests terrain), the destruction of unattended objects by a sphere of oblivion (GM note; the module does not track objects), and Reality Twist.
- **AI (spec 6):** Propel Sphere prefers the destination crossing the most enemies and no allies, and oblivion's path over creation's when both are active; Generate Sphere is preferred early in the fight when no sphere is active. **Display (spec 7):** cards name the sphere kind, the save, the damage and the push; the explosion lists each creature blinded.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2981, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Region | n/a | `scene.regions` documents with `shapes` (a rectangle one grid square), `flags[MODULE_ID]`; read with `moduleFlagOf`-style helper; Task 1 Step 1 prints a live spell Region's shape data |
| sphere flag | n/a | `region.flags[MODULE_ID].pleromaSphere` plain object |
| world time | n/a | `game.time.worldTime` number |
| positions | n/a | `token.x/y` top-left pixels, `width/height` squares; the sphere's square from the Region's rectangle; distances in feet by `pf2eDistanceFeet` |
| saves/immunities | `system.saves`, `system.attributes.immunities` array | prepared actor: `actor.saves.fortitude`, `actor.attributes.immunities` (array of `{type}`); Task 2 Step 1 prints a live creature's; fixtures carry both |
| level | `system.details.level.value` | `actor.level` |

Type branches: creation versus oblivion; sphere kinds both active versus one; creature in path versus end square versus none; save degrees; creature at 0 HP versus above; immune to light versus not; PC versus NPC target; sphere within versus beyond 300 feet.

## Review Focus

- Generate Sphere places a Region of each kind; a kind already active is not offered (Task 1).
- A sphere ends after 1 minute, beyond 300 feet, on regeneration, and at combat end without exploding; a creation sphere explodes and blinds those who fail or critically fail within 30 feet and spares those who succeed; oblivion vanishes without effect (Task 2).
- Propel Sphere moves the Region at most 10 feet; each creature in the path or end square rolls; each degree gives its result; damage ignores immunities, doubles on a critical failure; 0 HP is slain; a saved creature is pushed to an open square (Task 3).
- The incapacitation shift applies; a changed text disables its entry (Tasks 1, 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real table, candidate builder, executor and sweep on a live-shaped Pleroma, Regions and targets (stubbed saves and region API); it must **fail** while the table, candidates or hooks are absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** exploding at combat end (Task 2); not ignoring immunities (Task 3); single damage on a critical failure (Task 3); pushing a creature reduced to 0 HP instead of slaying it (Task 3); changed hash (Task 1).

---

### Task 1: The table and Generate Sphere

**Files:** Create `scripts/pleroma-spheres.mjs` (`validatePleromaTable`, `loadPleromaTable`, `getPleromaTable`, `setPleromaTable`, `pleromaEntry`, `placeSphere`, `spheresOf`), `data/npc-pleroma-spheres.json`; modify the candidate seam (`agent-candidates.mjs` or the NPC-ability candidate assembly Step 1 names) and `scripts/dungeon-combat.mjs` (**call-through lines only**). Test: `tests/pleroma-spheres.test.mjs`, `tests/pleroma-spheres-table.test.mjs`.

**Interfaces:** `placeSphere(scene, combatant, kind, deps) -> Promise<{ placed, regionId?, replaced?, reason? }>` (never throws; generating a kind again removes the older sphere of that kind and, if creation, explodes it per Task 2: the AI does not do this, but the rule holds for a GM).

- [ ] **Step 1 (live gate, read-only):** print both hashes and the full texts on a live Pleroma, a live spell Region's shape data and flags, and how an NPC ability candidate with a kind parameter is assembled for an existing reviewed entry (e.g. a two-option ability); paste on #2981 (a hash mismatch stops the task).
- [ ] **Step 2: Write the failing tests:** Review Focus lines 1 and 4 (live-shaped Region beside the compendium shape); one sphere per kind; adjacent open square toward the nearest enemy; a changed text drops its entry. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/pleroma-spheres.test.mjs tests/pleroma-spheres-table.test.mjs tests/spell-region*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2981: Generate Sphere`).

### Task 2: Lifetime and the creation explosion

**Files:** Modify `scripts/pleroma-spheres.mjs` (`sweepSpheres`, `explodeCreation`, `vanishSphere`, `registerPleromaHooks`), `scripts/module.mjs` (registration through `safeRegister`, call-through only). Test: `tests/pleroma-spheres-lifetime.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** print a live creature's `attributes.immunities` (how a light-effect immunity appears), a Blinded condition item, and the live `updateWorldTime`/`updateCombat` firing; paste on #2981.
- [ ] **Step 2: Write the failing tests:** Review Focus line 2 (1 minute, 300 feet via owner and sphere movement, regeneration, combat end without explosion; the creation burst blinds failures and critical failures within 30 feet with line of effect, the pleroma and allies included, spares successes; a light-immune creature is spared; oblivion vanishes silently; the sweep never touches spell Regions). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/pleroma-spheres-lifetime.test.mjs tests/spell-region*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2981: spheres vanish and creation explodes`).

### Task 3: Propel Sphere

**Files:** Modify `scripts/pleroma-spheres.mjs` (`propelSphere`, `pushOutCell`, `slayCreature` only if Step 1 finds no existing path), `data/npc-pleroma-spheres.json` (the second entry), the candidate seam from Task 1. Test: `tests/pleroma-spheres-propel.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** confirm the strike-save/save-override roller passes `incapacitation` for this item, how `applyDamageWithProtection` bypasses immunities, and the module's kill path; paste on #2981 and name the helper used.
- [ ] **Step 2: Write the failing tests:** Review Focus lines 3 and 4 (at most 10 feet, a creature in the path or end square rolls once; success and critical success push without damage; failure 20d6 and push; critical failure double; immunities bypassed; 0 HP slain with the Wish note; deterministic push; a level 21 target shifts one degree; the AI prefers the path crossing the most enemies and no allies, oblivion first). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/pleroma-spheres-propel.test.mjs tests/pleroma-spheres.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2981: Propel Sphere`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/pleroma-spheres-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, a table, hooks); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Pleroma and PCs: Generate Sphere places white and black one-square Regions; Propel Sphere moves one and a PC in its path rolls (a failure takes damage and is pushed; a PC at 0 HP is slain); a creation sphere vanishing blinds failures within 30 feet. Note results on the ticket. **Step 7: Commit** (`#2981: wire the pleroma spheres`).

---

## Gate

- **Architecture impact:** one new `scripts/` file, a table and hooks; Task 4 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points (spec):** (1) critical success on Propel Sphere is treated as success; (2) a sphere is removed when the combat ends without exploding; (3) a creature at 0 HP is slain and the card notes only a Wish ritual restores it.
- **Design points (review notes):** the sphere uses its own flag so the spell-region sweep never touches it; the instant-death helper is found or added at Task 3 Step 1; a light-immune creature is spared the blinding.
- **Ordering:** Tasks 1-4 in order. `module.mjs` and candidate-seam edits overlap other open plans: run one at a time.
