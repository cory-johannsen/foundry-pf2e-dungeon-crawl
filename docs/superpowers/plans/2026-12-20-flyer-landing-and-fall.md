# AI Flyers: Landing, Hovering and Falling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3256) An airborne flyer that did not Fly this round falls at the end of its turn (5 bludgeoning and Prone from the module's 10 ft fly height), the AI can Hover (Fly 0 feet) or Land (Fly to the ground, no damage), take-off is offered only with at least 2 actions, and an airborne player-controlled flyer gets a GM whisper instead of an automatic fall.

**Architecture:** A per-turn `flew` actor flag (same shape as Glide's `glidedTurn`) set by every executed fly-mode move and cleared at the end-of-turn check. A new `scripts/flyer-fall.mjs` holds `flyerFallAtEndOfTurn(combatant, combat, core)` (generalising `combat-glide.mjs`'s `glideFallAtEndOfTurn`, reusing `fallDamage`, `applyFallToCombatant` and `carry-landing.mjs`) and the Hover and Land candidates. The Desmohund keeps its own Glide rule (Glide is not Fly).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-flyer-landing-and-fall-design.md` (Refs #3256 and #2917, both stay open as trackers).

## Global Constraints

- Refs #3256, #2917, stay open: no closing keyword anywhere.
- PF2e rule (pf2e 8.7.2 `actions/basic/fly`, Player Core Falling): airborne at the end of your turn without a Fly action this round means you fall; Fly 0 feet hovers; Fly to the ground takes no falling damage; a fall of more than 5 feet deals bludgeoning equal to half the distance and lands prone; landing on a creature uses the DC 15 Reflex save of `carry-landing.mjs` (#2220). The module's one fly height is `FLY_ELEVATION_FT` (10): no real altitude is tracked.
- A creature with the reviewed Glide entry keeps `glideFallAtEndOfTurn` and is skipped by `flyerFallAtEndOfTurn` (no double fall); Cat Fall's reduction (`catFallReduction`) applies to the flyer fall exactly as in Glide.
- Hover and Land are one-action AI candidates offered only to an airborne flyer that has not flown this round. Policy: a flyer with a reviewed Powerful Dive entry (a reason to stay up, #2397) hovers; any other flyer lands. A creature with no action left falls: that is the rule.
- The take-off candidate (`flyer-takeoff.mjs`, `takeoffOffered`) is offered only with at least 2 actions remaining, so a take-off never forces a fall the same turn.
- Player-controlled flyers: the module does not see a player's Fly actions, so nothing falls automatically; an airborne player character at the end of its turn gets one GM whisper naming the rule. No whisper for NPCs.
- Some NPCs say they hover or stay aloft by their own text: the Task 3 audit lists them as reviewed exceptions in a fixture, never guessed; an exception is skipped by the fall.
- `scripts/dungeon-combat.mjs` is frozen (#2388): only one-line call sites there (an import and an entries push), the rest in `flyer-fall.mjs`. After any edit there, run every test that `readFileSync`s it, keeping pinned lines verbatim.
- Agents never bump `module.json`.
- Architecture impact: new `scripts/flyer-fall.mjs` imported by `module.mjs` and the candidate builder path; refresh `docs/architecture.md` prose and GROUPS with the `update-architecture-docs` skill in the same PR (never the generated Mermaid block); run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Token elevation | `tokenDoc.elevation`, a number of feet on the token document | n/a | `elevationOf` in `combat-glide.mjs` |
| Fly speed | `actor.system.attributes.speed.otherSpeeds` entries `{ type: "fly", value }` (live) and `system.movement.speeds.fly` (derived) | the pack's `speed.otherSpeeds` | Task 1 Step 1 read-only live query |
| `flew` flag | actor flag `flags.pf2e-dungeon-crawl.flewTurn` = `{ round, turn }` (mirrors `glidedTurn`) | n/a | `combat-glide.mjs` |
| Player-controlled | `actor.hasPlayerOwner` / a non-AI-controlled combatant (use the helper the AI loop uses to decide a combatant is AI-driven) | n/a | Task 1 Step 1 |

Fixtures give a live flyer token at elevation 10 with and without the flag, a fall that takes damage and one that lands on an occupant, a Desmohund that keeps its Glide rule, and a player-character whisper, alongside the pack shape.

## Review Focus

- A flyer that Flew, Hovered or took off this turn does not fall; one that did none of them falls once, takes 5 bludgeoning and is Prone; a creature already at elevation 0 is untouched.
- A flyer with only 1 action left is never offered take-off (it would fall the same turn); with 2 it is.
- A Powerful Dive flyer hovers rather than lands, and still lands when it has no foe to dive on.
- A flyer that falls onto another token uses the occupant save and damage of `carry-landing.mjs`, not a second implementation.
- A Desmohund (Glide) falls exactly once; an NPC whose text says it hovers or stays aloft is an audited exception and never falls; an airborne player character is whispered, never auto-damaged.

---

### Task 1: The `flew` flag and the end-of-turn fall

**Files:**
- Create: `scripts/flyer-fall.mjs`
- Modify: `scripts/module.mjs` (one line in the existing `pf2e.endTurn` hook beside `runGlideFallAtEndOfTurn`, ~1936-1937), the place a fly-mode move executes (search `mode === "fly"` in `combat-leaves.mjs` ~2847 and `flyer-takeoff.mjs` `takeOff`: set the flag after a successful fly move; use the narrowest existing seam, no edit to the frozen file beyond a one-line call), `docs/architecture.md` (prose and GROUPS)
- Test: `tests/flyer-fall.test.mjs` (create), `tests/combat-glide.test.mjs`, `tests/npc-glide-fall.test.mjs`, `tests/flyer-takeoff-execution.test.mjs`

**Interfaces:**
- Consumes: `fallDamage(feet, { reduction, landsOnFeet })` (`area-move.mjs`), `applyFallToCombatant(combat, target, fall)` and the Cat Fall helpers via the core bag, `landingOccupant` / `landOnCreature` (`carry-landing.mjs`), `glideItemOf` (`combat-glide.mjs`).
- Produces: `FLEW_FLAG = "flewTurn"`; `markFlew(actor, combat) -> Promise<void>` (sets `{ round, turn }`, never throws); `flyerFallAtEndOfTurn(combatant, combat, core) -> Promise<void>` (active GM only, never throws): skips a Glide creature, an audited exception and a creature at elevation 0; if the flag matches this round and turn it clears it and returns; otherwise falls to 0 via `fallDamage` (onto an occupant through `carry-landing` when one stands below) with a posted note, Prone through `applyFallToCombatant`; for a player-controlled combatant it only whispers the GM (once) and clears the flag.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** Report for a zz flyer NPC: `tokenDoc.elevation` after an AI fly move, where `system.attributes.speed.otherSpeeds` and `system.movement.speeds.fly` read, and how the module decides a combatant is player-controlled. Record in the test header.
- [ ] **Step 2: Write the failing tests.** Flag set (this round and turn) means no fall and the flag is cleared; no flag at elevation 10 means one fall: 5 bludgeoning and Prone through `applyFallToCombatant`, elevation written 0; elevation 0 is a no-op; a Glide creature is skipped (the Glide fall still runs once, `tests/npc-glide-fall.test.mjs` unchanged); an occupant below uses `landOnCreature` (save outcome damage); Cat Fall reduces as in Glide; a player-controlled combatant gets one whisper and no damage; a throwing dep never escapes; a stale flag from an earlier round does not protect.
- [ ] **Step 3: Run** `npx vitest run tests/flyer-fall.test.mjs tests/combat-glide.test.mjs tests/npc-glide-fall.test.mjs tests/flyer-takeoff-execution.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** `markFlew` and `flyerFallAtEndOfTurn`, reusing the structure of `glideFallAtEndOfTurn` (read it first; share its helpers by import rather than copying where it exports them), wire the hook line and the flag-set call, and refresh the architecture docs with the `update-architecture-docs` skill.
- [ ] **Step 5: Run** the four files, every test that `readFileSync`s `dungeon-combat.mjs` if it was touched, the cycle and export-pin guards and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3256): an airborne flyer that did not fly falls at the end of its turn` (Refs #3256, #2917, stay open).

### Task 2: Hover and Land candidates, and the 2-action take-off

**Files:**
- Modify: `scripts/flyer-fall.mjs` (`hoverLandEntries(combat, combatant, actionsRemaining, core)`, `executeHoverOrLand(...)`), `scripts/flyer-takeoff.mjs` (`takeoffOffered` requires `actionsRemaining >= 2`), `scripts/dungeon-combat.mjs` (one entries-push line beside the `glideEntries` push ~5203 and one dispatch line beside `executeGlide`, then the source-pin tests)
- Test: `tests/flyer-fall.test.mjs`, `tests/flyer-takeoff.test.mjs`, `tests/flyer-takeoff-wiring.test.mjs`

**Interfaces:**
- Consumes: Task 1's `markFlew`, `FLEW_FLAG`; the Powerful Dive entry lookup (`npc-powerful-dive.mjs`); the candidate shape of `glideEntries` (`itemId`, `slug`, `name`, `family`, `cost`, `traits`, `tier`, `summary` ...).
- Produces: `hoverLandEntries(...) -> candidate[]`: for an airborne NPC flyer (elevation above 0, a fly Speed) that has not flown this round and has at least 1 action, exactly one candidate of cost 1: `family: "flyerHover"` when a reviewed Powerful Dive entry is on the actor and a legal dive target exists, otherwise `family: "flyerLand"`; `executeHoverOrLand(combat, combatant, candidate, core) -> { performed, attacks: 0, text, tone }`: Hover calls `markFlew` only; Land writes elevation 0 with no damage and calls `markFlew` (so the end-of-turn check does nothing). Everything is re-read at execution: a state that no longer holds returns `{ performed: false }` and changes nothing.

- [ ] **Step 1: Write the failing tests:** the candidate is offered only to an airborne, not-yet-flown flyer (not grounded, not after flying, not a non-flyer, not at 0 actions); Powerful Dive actors get the hover family and others the land family; Hover sets the flag and leaves elevation; Land writes elevation 0, no damage, flag set; both re-read and refuse a changed state; `takeoffOffered` is false with 1 action and true with 2 (existing take-off tests updated for the new floor, none loosened otherwise); the wiring test sees the one push and dispatch line.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement** the two functions and the one-line call sites; the reasoning model sees the one-line `summary` ("Hover in place (Fly 0 feet)" / "Land (Fly to the ground, no fall damage)").
- [ ] **Step 4: Run** the three files, every test that `readFileSync`s `dungeon-combat.mjs`, the cycle and export-pin guards and the scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3256): flyers can hover or land, take-off needs two actions` (Refs #3256, #2917, stay open).

### Task 3: The stays-aloft exceptions audit and the land-move check

**Files:**
- Create: `tests/fixtures/flyer-stays-aloft-audit.json`, `tests/flyer-stays-aloft-audit.test.mjs`
- Modify: `scripts/flyer-fall.mjs` (the exceptions set read by `flyerFallAtEndOfTurn`)

**Interfaces:**
- Consumes: the pf2e 8.7.2 NPC pack under `~/pf2e-data/packs/pf2e`.
- Produces: the fixture `{ note, exceptions: [{ name, descriptionHash, reason }], checked: <count> }` (every NPC with a fly Speed whose ability text says it hovers, stays aloft, or does not fall, each with the quoted phrase as `reason`; `checked` the number of flyers scanned), consumed by a `STAYS_ALOFT` lookup in `flyer-fall.mjs`.

- [ ] **Step 1: Audit (read-only).** Scan every NPC in the pack with a `speed.otherSpeeds` fly entry, search its item text for hover/aloft/"can't fall"/"doesn't fall"/"remain flying" phrasing, and record each hit with the phrase. Also confirm no other candidate builder assumes altitude persists after a non-fly move (`grep -rn "elevation" scripts/*.mjs`, read each use): list any that do in the PR.
- [ ] **Step 2: Write the failing test:** the fixture's hits are all skipped by `flyerFallAtEndOfTurn` (live-shaped fixture actors by name and hash); the scan count in the fixture equals the live count from the pack (offline, `~/pf2e-data` tag `pf2e-8.7.2`); an unlisted flyer still falls.
- [ ] **Step 3: Run** the new test. Expected: FAIL.
- [ ] **Step 4: Implement** the fixture and the `STAYS_ALOFT` lookup (name plus description hash, as other reviewed tables pin).
- [ ] **Step 5: Run** the new test, `tests/flyer-fall.test.mjs` and the scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3256): flyers that stay aloft by their own text are audited exceptions` (Refs #3256, #2917, stay open).

### Gate

World reload needed (Deployment impact). The architecture-doc check from Task 1 passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set: lets a zz AI flyer take off and not act again and confirms it falls (5 bludgeoning, Prone) at turn end; confirms one that Hovers stays up; one that Lands takes nothing; a Desmohund falls once; and an airborne zz player character is only whispered. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3256, #2917, stay open".

## Self-review

- Spec coverage: the `flew` flag and generalised fall (Task 1), Hover, Land, the 2-action take-off and the player whisper (Tasks 1-2), occupant landing reuse (Task 1), the exceptions audit and the land-move check (Task 3), architecture refresh (Task 1).
- Frozen-file edits are limited to Task 2's two one-line call sites.
- Types: `FLEW_FLAG`, `markFlew`, `flyerFallAtEndOfTurn`, `hoverLandEntries`, `executeHoverOrLand`, `STAYS_ALOFT` are each defined in the task that produces them.
