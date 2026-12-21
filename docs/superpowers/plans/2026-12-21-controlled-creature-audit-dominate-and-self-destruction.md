# Controlled Creatures: Side Audit, Dominate and Lash, Self-Destruction Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every side question goes through the four side helpers so a controlled creature fights for its controller everywhere (#3289); Dominate and Censorious Lash become reviewed controlled-creature entries (#3290); a thrall refuses every obviously self-destructive candidate and the turn ends when nothing is left (#3291).

**Architecture:** Task 1 routes the audited sites through `sameSideAs`, `combatantOpponents`, `areHostile` and `sideCombatant` and adds a whole-`scripts/` scan guard with an allow-list. Task 2 widens `thrallCandidateFilter` (`controlled-creature.mjs:203`) and its adapter `controlled-creature-turn.mjs`. Task 3 adds the record kind `firstActionNextTurn` and two reviewed rows.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM, vitest, JSON schema.

**Spec:** `docs/superpowers/specs/2026-12-21-controlled-creature-audit-dominate-and-self-destruction-design.md` (Refs #3289, #3290, #3291, #2965; builds on `2026-12-19-controlled-creature-design.md`)

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): its sites here (`:2207`, `:13807`, `:13867`) are one-line call-site swaps only. Source-pin tests `readFileSync` it: run `grep -l "dungeon-combat.mjs" tests/*.test.mjs` and the files it names after any edit.
- `controlled-creature.mjs` stays a leaf: it imports nothing from the combat core (#2388, #2965); new facts arrive through `deps`.
- RAW (pack text): Dominate, "If you issue an obviously self-destructive order, the target doesn't act until you issue a new order"; Censorious Lash (Exscinder, Will DC 30, `incapacitation`): "On a failure, it's controlled by the exscinder for its first action on its next turn (or controlled for its entire next turn on a critical failure)".
- "Obviously" stays limited to the clear cases below (as in #2965), not a general judgment.
- Out of scope, reasons recorded in the PR: possession-style abilities (Possession, Control Comatose, Body Thief, Control Body, Puppetmaster, Ride Corpse), Corrupting Spite, Whispering Scythe, PC feats granting Controlled.
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the whole-`scripts/` scan guards (`grep -l readdirSync tests/*.test.mjs`, about 31 files).
- Live checks belong to the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`).

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| controlled record | combatant flag `flags["pf2e-dungeon-crawl"].controlled = { controllerId, key, label, kind, startRound, startTurn, resave, conditionAdded, armed }`; a v14 `unsetFlag` in an update diff is a ForcedDeletion object with no `controllerId` | n/a | `controlledOf` (`controlled-creature.mjs:22`) |
| `token.disposition` | integer `-1` hostile, `0` neutral, `1` friendly; pf2e overwrites it in `prepareBaseData` (`force-allied.mjs` header) | scene token source | `force-hostility.mjs` |
| thrall token | an UNLINKED token with a synthetic NPC actor | pack NPC | existing controlled fixtures (`tests/helpers/controlled-fixture.mjs`) |
| `combat.combatants` | Foundry Collection (`.get`, `.contents`) | n/a | `combatantById` in `controlled-creature.mjs` |
| spell-equivalent entry | `{ slug, textHash, failure: { effects: [{ kind }] } }`, effect kinds `hostileActionBlock`, `noteMarker`, `linkedEffect` (`SPELL_EQUIVALENT_EFFECT_KINDS`, `npc-spell-outcome.mjs:23`) | on-disk `data/npc-spell-equivalents.json` | read in planning |
| strike-save row `control` | `{ kind: "untilEndOfNextTurn" \| "unlimited", resave?: { save: "will", dc } }` per degree | on-disk `data/npc-strike-save-abilities.json` | schema `npc-strike-save-abilities.schema.json:31` |
| candidate | `{ type, targetId, targetIds?, posture?, shape?... }` as built by the candidate chain | n/a | `thrallCandidateFilter` reads `type`, `targetId`, `targetIds` |

Test fixtures use the live shapes (unlinked synthetic-actor thrall, record flag object, Collection-like combatants) beside a plain-Array case.

## Review Focus

- A controlled creature whose controller is defeated mid-round: every re-routed site must see the creature's own side again (`sideCombatant` already returns itself).
- A chain (A controls B controls C), and a cycle: the helpers' `MAX_CHAIN` behaviour must reach every re-routed site.
- A site with no `combat` in scope: the worker threads it from the caller, never reads `game.combat` as a shortcut inside a pure helper.
- A thrall whose every candidate is dropped: the turn ENDS with a card naming the refusal; it never falls back to a harmful action.
- A Burrow, Climb, Swim, Fly or Leap candidate into hazard terrain; a burst, cone, line or emanation candidate whose area covers the thrall's own cell.
- Dominate critical failure: the automatic re-save is OFF; a success at the end of a turn on a failure ends it; a Heightened (10th) cast is unlimited.
- Censorious Lash: control ends after the thrall's FIRST action on a failure, after the full turn on a critical failure; both end with Stupefied as the other kinds do.

---

### Task 1: Route side questions through the helpers and add the scan guard (#3289)

**Files:**
- Modify (re-run `grep -rnE "\.disposition\b|forceIdOf" scripts --include=*.mjs` first; the spec's line numbers were read 2026-12-21): `technology-control.mjs:45`, `icy-protection.mjs:28`, `dispelling-spellstrike.mjs:26`, `combat-leaves-2.mjs` (~1212-1219, ~2424, ~3417), `combat-leaves-4.mjs` (~212-220), `combat-primitives.mjs` (~1617, ~2226-2227), `aura-linked-save.mjs:299`, `module.mjs` (~1668 prose-zone `dispositionOf`), `dungeon-combat.mjs:2208`, and the `disposition` payload fields (`combat-leaves.mjs` ~2199, ~2227; `dungeon-combat.mjs` ~13808, ~13868)
- Create: `tests/side-comparison-guard.test.mjs`, `tests/helpers/side-comparison-allowlist.mjs`
- Test: `tests/controlled-creature-sides.test.mjs`

**Interfaces:**
- Produces: `SIDE_ALLOWLIST: Array<{ file: string, includes: string, reason: string }>` in the helper file (a matched line is exempt when it is in `file` and contains `includes`).
- Consumes: `sameSideAs(combat, a, b)` (`combat-primitives.mjs:2224`), `combatantOpponents(combat, combatant, opts)` (`combat-leaves.mjs:655`), `areHostile(combat, a, b)` (`force-hostility.mjs:130`), `sideCombatant(combat, combatant)` (`controlled-creature.mjs:49`).

- [x] **Step 1: Write the failing guard** (`tests/side-comparison-guard.test.mjs`, the shape of `tests/strike-damage-guard.test.mjs`): scan every `scripts/**/*.mjs` line for `/\.disposition\b|\bforceIdOf\s*\(/`, drop a line when an allow-list entry matches its file and substring, expect no leftovers (message names `file:line` and says to use the side helpers). Add the vacuity check (the pattern matches `a.token?.disposition === b.token?.disposition` and `forceIdOf(a) === forceIdOf(b)`, not `sideCombatant(combat, a)`). Seed the allow-list with the spec's not-a-side-question entries, each with a reason: `foundry-api.mjs` (sets a disposition when a token is created), `force-allied.mjs` (edits the allied flag itself), `force-hostility.mjs` (the force model's own bodies), `force-loot.mjs` `forceIdOf(c) === id` (groups loot by force), the helper bodies already on `sideCombatant` (`combat-primitives.mjs` ~423-429, `combat-leaves.mjs` ~667-674), and `combat-leaves.mjs:339` only if reading it shows display grouping (otherwise route it).
- [x] **Step 2: Write the failing behaviour tests** (`tests/controlled-creature-sides.test.mjs`): for each routed site, a thrall controlled by a hostile creature gives the CONTROLLER's side (an ally of the controller is "same side", a party member is an opponent) and a creature with no record is unchanged; where a site needs a combatant from a token id (`module.mjs` prose-zone `dispositionOf`), assert the lookup through `combatantForToken`-style resolution on a Collection-like and an Array-like combatants list.
- [x] **Step 3: Run** `npx vitest run tests/side-comparison-guard.test.mjs tests/controlled-creature-sides.test.mjs`. Expected: FAIL (guard lists the unrouted sites).
- [x] **Step 4: Route each site** through the matching helper, threading `combat` from the caller where the site lacks it. Payload `disposition` fields carry `sideCombatant(combat, c).token?.disposition`. Record in the PR description the final site list with a verdict per line (routed, or allow-listed with its reason).
- [x] **Step 5: Run** both files, `tests/controlled-creature*.test.mjs`, `tests/spectral-corruption.test.mjs`, the existing tests of each touched module (`grep -l <module name> tests/*.test.mjs`), every `dungeon-combat.mjs` source-pin test and the whole-`scripts/` scan guards. Expected: PASS.
- [x] **Step 6: Commit** `fix(#3289): every side question goes through the side helpers, with a scan guard`.

### Task 2: The thrall's self-destruction check (#3291)

**Files:**
- Modify: `scripts/controlled-creature.mjs` (`thrallCandidateFilter`, ~203), `scripts/controlled-creature-turn.mjs` (`thrallOrdersDeps`, `withThrallOrders`), the caller in `dungeon-combat.mjs` only if the empty-list end-turn needs a one-line call (read how `withThrallOrders` is called first)
- Test: `tests/controlled-creature-orders.test.mjs`

**Interfaces:**
- Produces: `thrallCandidateFilter` now also drops (a) any MOVEMENT candidate (`type` in `stride`, `step`, `leap`, `fly`, `burrow`, `climb`, `swim`; read the candidate chain for the real type names) whose destination is hazard terrain, via the existing `deps.destinationOf` / `deps.isHazardCell`; (b) a DAMAGING area candidate (`shape` burst, cone, line or emanation) whose area covers the thrall's own cell, via a new dep `deps.areaCoversCell(candidate, cell) -> boolean` built from the module's existing area-cell helpers (`creaturesInEmanation` / `creaturesInShapeAt` in `combat-leaves-2.mjs`: read them). `withThrallOrders` returns `{ list, refused: boolean }`-compatible behaviour: when the controlled list becomes empty the turn ends with a card naming the refusal ("<thrall> refuses an obviously self-destructive order and does not act"), through the same end-turn path an AI with no candidates uses.
- Consumes: `controllerOf`, `controlledOf` (existing); `planPostureWalk`, `moverSpeedsOf`, `SCUTTLE_HAZARD_KINDS`, `makeTerrainContext` (already imported by the adapter).

- [ ] **Step 1: Write the failing tests** (live-shaped thrall, `deps` faked): (a) per movement type (stride, step, leap, fly, burrow, climb, swim) a candidate ending in lava is dropped and one ending on plain floor is kept; (b) a burst, cone, line and emanation damaging candidate covering the thrall's cell is dropped; a non-damaging area (a buff) covering it is kept; an area not covering it is kept; (c) Seek (no movement, no area) is never dropped; if the module's Seek candidate carries a move, the move test applies (assert both); (d) a dep that throws keeps the candidate; a non-thrall's list is returned unchanged (same array); (e) every candidate dropped: the filter returns `[]` and the turn-ending path posts the refusal card once and does not pick a fallback.
- [ ] **Step 2: Run** `npx vitest run tests/controlled-creature-orders.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the widened filter, the `areaCoversCell` dep in `thrallOrdersDeps`, and the empty-list end-turn with the card. Keep `controlled-creature.mjs` import-free of the combat core.
- [ ] **Step 4: Run** the file, `tests/controlled-creature*.test.mjs`, every `dungeon-combat.mjs` source-pin test (if the caller changed) and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3291): a thrall refuses every obviously self-destructive candidate`.

### Task 3: Dominate and Censorious Lash as reviewed entries (#3290)

**Files:**
- Modify: `scripts/controlled-creature.mjs` (`KINDS` gains `"firstActionNextTurn"`, `startControl`, `onTurnEnd` and a new action-spent hook `onActionSpent`), `scripts/npc-strike-save.mjs` (`CONTROL_KINDS`), `data/schema/npc-strike-save-abilities.schema.json` (the `kind` enum), `data/npc-strike-save-abilities.json` (the Censorious Lash row), `data/npc-spell-equivalents.json` and `scripts/npc-spell-outcome.mjs` (a Dominate entry; `SPELL_EQUIVALENT_EFFECT_KINDS` gains `"control"`) with `data/schema/npc-spell-equivalents.schema.json`
- Test: `tests/controlled-creature-kinds.test.mjs`, `tests/controlled-dominate.test.mjs`, `tests/controlled-censorious-lash.test.mjs`

**Interfaces:**
- Produces: record kind `"firstActionNextTurn"` (the thrall is controlled for its first action of its next turn, then released with Stupefied 2 for 1 hour like `untilEndOfNextTurn`; implementation: the record is `armed` at the thrall's next turn start and `onActionSpent(combat, combatant)` ends control after the first action is spent); a `control` effect on a spell-equivalent entry carrying `{ kind: "unlimited", resave?: { save: "will", dc }, resaveOnCritFail: false }`; a Dominate entry whose degrees are: critical success nothing; success Stunned 1; failure `unlimited` with the Will re-save at the end of each of its turns (success ends the spell); critical failure as failure but `resave` omitted and a GM prompt "re-save only if the controller gives an order against its nature" posted on a new order; Heightened (10th) the duration is unlimited in every case. A Censorious Lash row: Will DC 30, traits `divine`, `incapacitation`, `mental`, trigger "a binding chains Strike hits", failure `firstActionNextTurn`, critical failure `untilEndOfNextTurn` (the entire next turn).
- Consumes: `startControl`, `applyControlOutcome` (existing), the reviewed-row hash pin (`descriptionHash` / `spellReviewHash`).

- [ ] **Step 1: Read the texts.** Read `~/pf2e-data/packs/pf2e/spells/spells/rank-6/dominate.json` and `~/pf2e-data/packs/pf2e/pathfinder-monster-core-2/exscinder.json` (the Censorious Lash item), copy the real text into each row's `reviewer` field, and compute the pins. Then list every bestiary ability that mentions "Controlled" (`grep -rl "Controlled" ~/pf2e-data/packs/pf2e/*/` outside `spells`) and record in the PR description, per ability, in or out with the reason (Apex Dominance, Mindbound, Command Zombie and the like get the same reading; the spec's out-list stands).
- [ ] **Step 2: Write the failing tests.** `tests/controlled-creature-kinds.test.mjs`: `KINDS` holds the three kinds; a `firstActionNextTurn` record is not released at the end of the turn it was made in; at the thrall's next turn it is armed; `onActionSpent` after the first action releases it with Stupefied 2 for 1 hour and posts one card; a second call does nothing. `tests/controlled-dominate.test.mjs`: the five degrees (critical success none, success Stunned 1, failure controlled with the re-save, critical failure controlled with NO automatic re-save and the GM prompt, a heightened 10th-rank cast unlimited) and a changed spell text disables the entry. `tests/controlled-censorious-lash.test.mjs`: a failure gives `firstActionNextTurn`, a critical failure `untilEndOfNextTurn`, a success nothing, an incapacitation-shifted degree for a higher-level target, and the row is offered only while its hash pin matches.
- [ ] **Step 3: Run** the three files. Expected: FAIL.
- [ ] **Step 4: Implement** the kind (validators in `npc-strike-save.mjs`, schema enum, `startControl`'s `KINDS` check, the `onTurnEnd` branch is NOT used for this kind), `onActionSpent` (called once from the module's existing per-action hook; find the seam the "actions spent" counter already has, and call it from a hook registered in `registerControlledHooks`, not from the frozen file), the two reviewed entries and the `control` effect kind.
- [ ] **Step 5: Run** the three files, `tests/npc-strike-save*.test.mjs`, `tests/npc-spell-*.test.mjs`, `tests/controlled-creature*.test.mjs`, `tests/spectral-corruption.test.mjs`, the schema and table validator tests (`grep -l "npc-spell-equivalents\|npc-strike-save-abilities" tests/*.test.mjs`), every `dungeon-combat.mjs` source-pin test and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3290): Dominate and Censorious Lash as controlled-creature entries`.

## Gate

- Tests: the six new test files, the controlled-creature suites, the schema and table tests, every `dungeon-combat.mjs` source-pin test and every whole-`scripts/` scan guard pass locally; CI `test` is green.
- Architecture: none (the scan guard is a test; the new kind and rows live in `controlled-creature.mjs` and `data/`). Confirm `tests/architecture*` still pass.
- Deployment impact: world reload.
- Live check (ops-verifier, zz scratch scope, `noRewards` + `holdAi`): a creature controlled by an enemy is not offered a target on its own side and is offered one on the controller's opposing side; a Dominate failure on a scratch thrall controls it until a Will save succeeds at a turn end; an Exscinder Lash failure controls the thrall for its first action only; a thrall with only lava-bound movement and a burst on itself ends its turn with the refusal card.

## Self-review

- Spec coverage: site list, routing and scan guard with allow-list (Task 1); movement types, area-on-self, Seek, empty list ends the turn (Task 2); Dominate, Censorious Lash, new kind, in/out record (Task 3).
- Unresolved by design, left to the worker's reading with the PR as the record: the final site list and per-site verdicts (Task 1), the real candidate `type` names for movement (Task 2), and the seam for the first-action hook (Task 3).
- Types: `SIDE_ALLOWLIST`, `thrallCandidateFilter`, `areaCoversCell`, `firstActionNextTurn`, `onActionSpent`, the `control` effect kind are named the same in every task.
