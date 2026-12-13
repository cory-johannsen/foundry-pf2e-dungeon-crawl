# Desmohund Flying Leap and Glide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Desmohund's Glide (1 action: up to 30 ft forward, 5 ft lower) and Flying Leap (2 actions: Leap 10 ft up, then Glide) move its token through the air, it stays aloft only while it glides each turn, and its falls are 20 ft shorter.

**Architecture:** A small reviewed table `data/npc-glide-abilities.json` read by a new `scripts/npc-glide.mjs` (entries pinned by name and `descriptionHash`; pure `planGlide`, `glideElevation`, `mustFall`), AI candidates for the two actions built from it, and an end-of-turn fall in the existing `pf2e.endTurn` hook (`module.mjs` ~1630). The fall goes through `fallDamage` and #2592's `deps.fallReduction(target)` seam, with the Glide text's 20 ft as a second source.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-desmohund-flying-leap-design.md` (#2316, left out of #1898); **depends on #2592** (`docs/superpowers/plans/2026-12-13-cat-fall.md`: `fallDamage(feet, { reduction, landsOnFeet })`, `catFallReduction`, `deps.fallReduction`). Serialize after #2592.

## Global Constraints

- Pins (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints them in Task 1 Step 1), Desmohund (Shades of Blood bestiary book 1, level 1, speed 30 with detail "Glide"): **Flying Leap** (action item, 2 actions) `0e3d82b123f24a`; **Glide** (action item, 1 action, traits include move) `196c8f5db5a065`. Costs read from `system.actions.value`. The Wereant Disciple's Flying Leap has a different text and hash, matches neither entry and is untouched; a changed text disables the entry.
- Glide: horizontal movement up to 30 ft forward (toward the nearest enemy, stopping short of anything blocking, the same plan as other move candidates, `planMove`-style cell choice) and elevation `max(0, elevation - 5)`. Flying Leap: elevation `+10` through the Leap movement (`planLeapMove` / `walkLeapMove`, `dungeon-combat.mjs` ~13914/13956), then the Glide step; the leap's peak is 10 ft and the Glide lowers it by 5, so the token ends 5 ft lower than the peak.
- Elevation is the token document's `elevation` (feet), written with the move; a token at elevation 0 stays at 0.
- Staying aloft: a per-turn actor flag `flags.pf2e-dungeon-crawl.glidedTurn = { round, turn }` is written whenever the creature Glides (alone or inside Flying Leap). At the end of its turn (`pf2e.endTurn`): if elevation > 0 and `glidedTurn` is not this round and turn, it falls to elevation 0.
- The fall: `fallDamage(elevation, { reduction })` with `reduction` the sum of #2592's Cat Fall reduction and **20 ft** from the Glide entry (read from the creature's own Glide item through the table, so only a Desmohund gets it); a 5 or 10 ft elevation deals no damage and applies no Prone. The token is placed at elevation 0 with `{ teleport: true }`.
- AI use: Flying Leap to cross difficult terrain or to close with an enemy beyond a Stride; Glide as the one-action way to stay aloft and close; neither while Immobilized, restrained or otherwise unable to move, nor when there is no forward cell.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2316, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability items | `type: "action"`, `system.actions.value` (2, 1), traits | `actor.itemTypes.action`; `featActionCost(item)`; printed live from a Desmohund in Task 1 Step 1 |
| token elevation | n/a | `tokenDoc.elevation` (number of feet, 0 default); written with `tokenDoc.update({ elevation, x, y }, { teleport: true })`; checked live in Step 1 |
| speed | `system.attributes.speed { value: 30, details: "Glide" }` | `actor.system.attributes.speed.value`; the Leap reach from `leapReachFeet` |
| turn flag | n/a | actor flag, plain `{ round, turn }`; `combat.round` and `combat.turn` at `pf2e.endTurn` |
| end-of-turn hook | n/a | `Hooks.on("pf2e.endTurn", (combatant, encounter) => ...)`, active GM only (`module.mjs` ~1630) |
| fall deps | n/a | `deps.fallReduction(target)` from #2592; `resolveForcedMoveHazards` for a drop onto a hazard cell |

Type branches: a flier with and without a glide this turn; elevation 0, 5, 10, 15; Flying Leap vs Glide alone; a blocked forward cell; Immobilized; the Wereant Disciple's Flying Leap; a creature with Cat Fall stacking its reduction; an unchanged text. Each is in the tests, with live-shaped tokens and actors beside the pack shape.

## Review Focus

- Glide moves up to 30 ft and lowers elevation by 5, never below 0; Flying Leap ends 5 ft below its peak (Task 1).
- A Desmohund above ground that did not glide this turn falls at the end of its turn; one that glided keeps its elevation (Task 2).
- A 5 to 10 ft elevation deals no damage and no Prone; a higher elevation uses the 20 ft reduction (Task 2).
- The Wereant Disciple's Flying Leap is unaffected, and neither ability is offered while Immobilized or with no forward cell (Task 1).
- A drifted text disables its entry (Task 1).

## Planner findings

- The `pf2e.endTurn` hook fires with the combatant at the end of its own turn, so the per-turn flag compares against the combat's current `round` and `turn` at that moment; Task 2 Step 1 confirms the hook sees the turn that just ended.
- No code writes token elevation for AI moves today (the Leap helper moves cells only), so Task 1 adds the elevation write beside the cell write and a test pins that a token at elevation 0 is never written negative.
- The 20 ft reduction is read from the creature's own reviewed Glide item, not hard-coded per creature, so any future creature with the identical Glide text gets it.

---

### Task 1: The table, Glide and Flying Leap

**Files:**
- Create: `data/npc-glide-abilities.json` (entries `glide`, `flying-leap-desmohund` with `name`, `descriptionHash`, `cost`, `glideFeet: 30`, `descendFeet: 5`, `leapUpFeet: 10`, `fallReductionFeet: 20`, `reviewer`), `scripts/npc-glide.mjs` (`validateGlideTable`, `glideEntryFor(item)`, `glideElevation(elevation, descendFeet)`, `planGlide(...)`), `tests/npc-glide.test.mjs`
- Modify: `scripts/dungeon-combat.mjs` (the two AI candidates beside the other reviewed move candidates and `executeGlide`, `executeFlyingLeap`; the elevation write), `scripts/agent-candidates.mjs` (offer rule: not Immobilized or restrained, a forward cell exists)
- Test: `tests/npc-glide.test.mjs`, `tests/dungeon-combat-glide.test.mjs` (new)

**Interfaces:**
- Produces: `glideEntryFor(item) => entry | null` (name plus hash); `glideElevation(elevation, descend = 5) => number` (never below 0); `executeGlide(combat, combatant, candidate)` moves up to 30 ft forward toward the nearest enemy, lowers elevation, writes `glidedTurn`; `executeFlyingLeap` raises 10 ft then runs the same Glide step.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** re-print both hashes from the live Desmohund; print its token `elevation`; confirm a token update with `elevation` and `{ teleport: true }` works and that line of sight and cover read the new elevation as expected (the owner-review points); record on the ticket.
- [x] **Step 2: Write the failing tests:** the table validates and each live item matches by name and hash; the Wereant Disciple's item matches neither; `glideElevation` from 10, 5, 3 and 0; `executeGlide` moves up to 30 ft toward the nearest enemy and stops short of a blocked cell, lowers elevation by 5, writes the flag; `executeFlyingLeap` ends at peak 10 minus 5 = 5; neither is offered while Immobilized or with no forward cell; each costs what `system.actions.value` says. Fixtures carry live shapes beside the pack shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-glide.test.mjs tests/dungeon-combat-glide.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2316): Desmohund Glide and Flying Leap`.

---

### Task 2: Staying aloft, the fall, architecture and version

**Files:**
- Modify: `scripts/npc-glide.mjs` (`mustFall(actor, { round, turn }) => boolean`, `glideFallReduction(actor) => number`), `scripts/module.mjs` (call `runGlideFallAtEndOfTurn(combatant)` in the `pf2e.endTurn` hook ~1630), `scripts/dungeon-combat.mjs` (`runGlideFallAtEndOfTurn`: compute the fall with `fallDamage`, `deps.fallReduction`, apply through `applyFallToCombatant`, place the token at elevation 0, post the note), `docs/architecture.md` (via `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/npc-glide-fall.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1 and #2592's `fallDamage(feet, { reduction, landsOnFeet })` and `catFallReduction`.
- Produces: `mustFall` true when elevation is above 0 and `glidedTurn` is not the turn that just ended; `glideFallReduction(actor)` returns 20 for a creature holding a matched Glide item, else 0 (added to Cat Fall's); `runGlideFallAtEndOfTurn` never throws.

- [x] (skipped: live gate, left to the ops-verifier; source-checked, see the report) **Step 1 (live gate, worker, read-only):** confirm `pf2e.endTurn` reports the combatant whose turn just ended and `combat.round`/`combat.turn` there equal the values `executeGlide` wrote; confirm #2592 has merged (else stop and tell the dispatcher); record on the ticket.
- [x] **Step 2: Write the failing tests:** a creature at elevation 5 that did not glide falls to 0 with no damage and no Prone (20 ft reduction); at 10 likewise; at 40 ft it takes `floor((40 - 20) / 2)` = 10 damage and Prone; one that glided this turn keeps its elevation; a ground creature does nothing; a creature with Cat Fall stacks both reductions; the Wereant Disciple (no Glide item) gets no 20 ft; the note names the elevation and the reduction. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-glide-fall.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** then `npx vitest run tests/npc-glide.test.mjs tests/dungeon-combat-glide.test.mjs tests/npc-glide-fall.test.mjs tests/cat-fall.test.mjs tests/module-manifests.test.mjs` plus the end-of-turn neighbours (`ls tests | grep -i "end-of-turn\|frightened-decay"`). PASS; one full suite on the branch before the PR.
- [x] (skipped: versions are assigned at merge, CLAUDE.md Versioning, #2386; the architecture refresh was done) **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`.
- [x] **Step 7: Commit** `feat(#2316): Desmohund stays aloft and falls (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2316, stays open").

---

## Gate

- **Architecture impact:** a new `scripts/npc-glide.mjs` and `data/npc-glide-abilities.json`; Task 2 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Desmohund Glides toward a PC: it moves up to 30 ft and sinks 5 ft; Flying Leap rises 10 ft then glides; ending its turn aloft without gliding drops it to the ground with no damage from 10 ft; it takes the 20 ft reduction from a higher fall; the Wereant Disciple's Flying Leap is unchanged.
- **Owner-review points:** (1) the end-of-turn fall uses the `pf2e.endTurn` hook, which Task 2 Step 1 confirms sees the turn that just ended; (2) the AI choice rule (Flying Leap to cross terrain or close, Glide to stay aloft) is the spec's call; (3) ordering: this plan serializes after #2592.
