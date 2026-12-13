# Mountain Stance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add what the system's `Stance: Mountain Stance` effect lacks: the "unarmored and touching the ground" requirement, the +2 circumstance bonus against Reposition and the module's own forced movement while the stance is on, Flurry of Blows and Stunning Blows finding the falling-stone Strike, and one stance at a time.

**Architecture:** The system's effect stays untouched (falling-stone Strike, +4 item AC, Dexterity cap 0, -5 Speed, +2 vs Shove and Trip). A new `scripts/mountain-stance.mjs` holds the pure requirement read and the companion effect; two small edits wire it: the self-effect vocabulary (`computeSelfEffectVocabularyEntries`, `dungeon-combat.mjs` ~8536) for the AI requirement and the player card note, and `rollNpcAbilitySaveDetailed` (~31354) plus `executeAreaMove` (`area-move.mjs`) for the forced-movement option.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-mountain-stance-design.md` (#2587, from the #2569 audit; the audit row moved from Gap to System in PR #2598); builds on #910 (`stanceUsed`), #1718 (`scripts/flurry-of-blows.mjs`) and `scripts/stunning-blows.mjs`.

## Global Constraints

- Pins: feat `Mountain Stance` (`feats/class/monk/level-1/mountain-stance.json`, traits monk and stance, 1 action) `descriptionHash` `09970e6f61cc2f`; effect `Stance: Mountain Stance` (`feat-effects/stance-mountain-stance.json`, slug `stance-mountain-stance`). Planner values, computed with `descriptionHash` on the 8.7.2 pack; the worker re-prints them in Task 1 Step 1. A changed feat text disables the module's additions (the system effect still works) and whispers the GM once.
- The module never edits or copies the system's effect rules. The extra +2 is a **separate** module effect `Effect: Mountain Stance (Reposition and forced movement)` (slug `effect-mountain-stance-forced-movement`, flag `flags.pf2e-dungeon-crawl.mountainStanceCompanion = { stanceEffectId }`, `duration` unlimited, rule elements `FlatModifier` circumstance +2 on `fortitude`, `reflex` and `will` with predicate `["action:reposition"]` for the Reposition DC and `["forced-movement"]` for the module's push/pull saves). It is added when the stance effect appears on the Monk and removed when it goes (`createItem`/`deleteItem` on an effect with the stance slug).
- Requirement: "unarmored and touching the ground". Unarmored: no equipped armor, where explorer's clothing, mystic armor (mage armor) and bands of force count as unarmored (they are the three `AdjustModifier` rows in the system effect, read from its slugs `explorers-clothing`, `mage-armor`, `bands-of-force`). Ground: token elevation 0 and no active fly or swim movement. The AI is offered the stance only when both hold; a player's feat card gets a note when either fails (never a block); where a value cannot be read, the AI offers it with a card note.
- One stance at a time: the system may already end the old stance for a human (Task 3 Step 1 checks); the module removes the previous stance effect (item trait `stance`) only if it does not. The AI's #910 `stanceUsed` rule stays.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2587, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| armor | equipment `type: "armor"`, `system.category` (`unarmored`, `light`, ...), `system.equipped { carryType: "worn", inSlot }` | `actor.itemTypes.armor`, `actor.wornArmor` (the prepared equipped armor, null when none); printed live in Task 1 Step 1 |
| mage armor / explorer's clothing | armor with `system.category: "unarmored"`, or a spell effect | counted as unarmored by `category === "unarmored"` and the effect slugs; live-checked in Step 1 |
| elevation / movement | n/a | `tokenDoc.elevation` (number), the token's `movementAction` (`walk`, `fly`, `swim`, ...) on Foundry 14; printed live in Step 1 (the owner-review point) |
| stance effect | `system.slug: "stance-mountain-stance"`, `rules` as above | `actor.itemTypes.effect`; the stance trait read from the **origin item** (`effect.system.context?.origin?.item`), as `dungeon-combat.mjs` ~8510 does |
| Strike | rule `Strike` with `category: "unarmed"`, `replaceAll: true` | `actor.system.actions` (Array of prepared strikes) with `item.system.category === "unarmed"` and `item.isMelee`; live-checked in Task 3 Step 1 |

Type branches: armored vs unarmored (three exceptions); flying, swimming, elevated vs on the ground; an unreadable value; stance on vs off; a second stance; a Strike list holding the falling stone vs a fist. Each is in the tests, with live-shaped actors beside the pack shape.

## Review Focus

- The AI is offered the stance only when unarmored and on the ground; the player gets a note, never a block (Task 1).
- The +2 applies to a Reposition DC and a module forced-movement save only while the stance effect is on, and goes with it (Task 2).
- Flurry of Blows and Stunning Blows find the falling-stone Strike under the stance (Task 3).
- A second stance replaces the first; the AI still takes at most one stance per round (Task 3).
- A drifted feat text turns the additions off, not the system effect (Task 1).

## Planner findings

- The system effect already gives Shove (Fortitude) and Trip (Reflex) +2; Reposition and other forced movement are the gap. A Reposition is an Athletics check against the Monk's **Fortitude DC**, so the bonus is a DC modifier, not a roll the Monk makes; Task 2 Step 1 confirms which roll option pf2e gives a DC (`origin:action:slug:reposition` expected) and the predicate follows it.
- The module's push/pull saves go through `rollNpcAbilitySaveDetailed`, which already passes `extraRollOptions`; `executeAreaMove` adds `forced-movement` there, so no new roll plumbing is needed.
- Flurry's picker (`pickUnarmedStrike`) matches `item.system.category === "unarmed"`, which the falling-stone `Strike` rule sets, so it very likely already works; Task 3 pins it with a live-shape test and fixes only if Step 1 finds otherwise.

---

### Task 1: The requirement

**Files:**
- Create: `scripts/mountain-stance.mjs` (`isMountainStance(item)`, `isUnarmoredForStance(actor)`, `touchingGround(tokenDoc)`, `mountainStanceRequirement(actor, tokenDoc) => { ok: boolean | null, unarmored, grounded }`)
- Modify: `scripts/dungeon-combat.mjs` (`computeSelfEffectVocabularyEntries` ~8536: skip the stance when `ok === false`, add a card note when `ok === null`), `scripts/module.mjs` (the player card note hook, registered with the other feat-card hooks), `lang/en.json`
- Test: `tests/mountain-stance.test.mjs` (new)

**Interfaces:**
- Produces: `mountainStanceRequirement` returns `ok: true` (both hold), `false` (either fails) or `null` (a value cannot be read); the AI entry skips `false` and notes `null`; the player card posts a note for `false` or `null` and never blocks.

- [ ] **Step 1 (live gate, worker, read-only):** re-print the two hashes; on the live world print Badoink Kizzler's `wornArmor`, his token's `elevation` and `movementAction`, and a flying token's values; record on the ticket (the owner-review point on how reliable "touching the ground" is).
- [ ] **Step 2: Write the failing tests:** `isMountainStance` true for the real text, false for a one-word change; unarmored for no armor, `category: "unarmored"` armor, explorer's clothing, mage armor and bands of force; armored for light, medium or heavy armor; grounded at elevation 0 walking, not grounded when flying, swimming or elevated; `ok` null when elevation or armor is unreadable; the AI vocabulary omits the stance for armored or flying and keeps it for unarmored and grounded; the player note appears for `false` and `null` and the stance is never blocked. Fixtures carry live shapes beside the pack shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/mountain-stance.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2587): Mountain Stance requirement check`.

---

### Task 2: Reposition and forced movement

**Files:**
- Modify: `scripts/mountain-stance.mjs` (`companionEffectSource(stanceEffect)`, `syncCompanionEffect(actor, deps?)`, `registerMountainStanceHooks`), `scripts/area-move.mjs` (`executeAreaMove`: add the `forced-movement` roll option to the descriptor's `rollOptions` for a push/pull), `scripts/module.mjs` (register the hooks), `lang/en.json`
- Test: `tests/mountain-stance-bonus.test.mjs` (new), `tests/area-move.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `companionEffectSource(stanceEffect) => effectSource` (the three-save +2 as above, flagged with the stance effect id); `syncCompanionEffect(actor)` (adds the companion when the stance effect is present and the companion is not, removes it when the stance is gone; idempotent, never throws into a hook); the push/pull descriptor carries `forced-movement` in `rollOptions`.

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch scene confirm which roll option pf2e puts on the **defender's DC** for a Reposition (`origin:action:slug:reposition` expected) and that a `FlatModifier` with that predicate on `fortitude` changes the displayed Fortitude DC; record on the ticket.
- [ ] **Step 2: Write the failing tests:** `companionEffectSource` has the three +2 circumstance rows with the predicates and the stance-effect flag; `syncCompanionEffect` adds it once when the stance effect is on, removes it when the stance effect is deleted, leaves an unrelated actor alone and never doubles; a module push/pull save carries `forced-movement` (area-move test); with the companion present the save modifier includes +2 and without it does not (pf2e's own modifier resolution is stubbed with the live-shaped effect list). Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/mountain-stance-bonus.test.mjs tests/area-move.test.mjs` FAIL.
- [ ] **Step 4: Implement** and register `createItem`/`deleteItem` hooks (GM client only) for effects with the stance slug.
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2587): +2 against Reposition and forced movement in Mountain Stance`.

---

### Task 3: Strikes, one stance, architecture and version

**Files:**
- Modify: `scripts/mountain-stance.mjs` (`endPreviousStance(actor, newStanceEffect)` only if Step 1 finds the system does not), `scripts/flurry-of-blows-logic.mjs` and `scripts/stunning-blows.mjs` (only if Step 1 finds the picker misses the falling stone), `docs/architecture.md` (via `update-architecture-docs`, new `scripts/mountain-stance.mjs` imports), `module.json` (`version`, `download`)
- Test: `tests/flurry-of-blows-logic.test.mjs` (add a falling-stone case), `tests/stunning-blows.test.mjs`, `tests/mountain-stance-stance.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: no new public names unless Step 1 requires `endPreviousStance`; the Flurry and Stunning Blows pickers return the falling-stone Strike when it is the actor's only melee Strike.

- [ ] **Step 1 (live gate, worker, read-only):** with the stance on, print `actor.system.actions` (does the falling stone appear with `item.system.category`, `isMelee`, `ready`?), run the Flurry picker's filter over it, and check whether adding a second stance effect removes the first (system behaviour); record on the ticket and keep or drop `endPreviousStance` and the picker fixes accordingly.
- [ ] **Step 2: Write the failing tests:** `pickUnarmedStrike` returns a live-shaped falling-stone Strike (`category: "unarmed"`, replaces the fist); Stunning Blows finds it; the combined Flurry damage is unchanged; a second stance effect replaces the first (only if the module owns it); the AI cannot take two stances in a round (`stanceUsed`, existing test kept).
- [ ] **Step 3: Run to verify they fail** (or, if the picker already works, to confirm the new cases pass at once and the work is only the pin). `npx vitest run tests/flurry-of-blows-logic.test.mjs tests/stunning-blows.test.mjs tests/mountain-stance-stance.test.mjs`.
- [ ] **Step 4: Implement** only what Step 1 found missing.
- [ ] **Step 5: Run to verify they pass,** then `npx vitest run tests/mountain-stance.test.mjs tests/mountain-stance-bonus.test.mjs tests/mountain-stance-stance.test.mjs tests/area-move.test.mjs tests/module-manifests.test.mjs`; PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`.
- [ ] **Step 7: Commit** `feat(#2587): Mountain Stance strikes and single stance (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2587, stays open").

---

## Gate

- **Architecture impact:** yes, small: a new `scripts/mountain-stance.mjs` (imports from `dungeon-combat.mjs` consumers); Task 3 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** on Badoink Kizzler: the stance with armor on gives a note (a player) and is not offered to the AI; unarmored and grounded it is offered; with the stance on, a Reposition against his Fortitude DC and a module push/pull save show +2 and lose it when the stance ends; Flurry of Blows and Stunning Blows strike with the falling stone; entering a second stance drops the first.
- **Owner-review points:** (1) the "touching the ground" read depends on token elevation and `movementAction` being reliable (Task 1 Step 1 reports it); (2) the Reposition bonus is a companion effect, not a change to the system's.
