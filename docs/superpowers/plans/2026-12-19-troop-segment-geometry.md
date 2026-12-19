# Troop Segment Geometry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A troop's geometry reads every segment: an area from a troop reaches from every segment, an area against a troop catches each segment inside it separately (own save, own damage result), and cover for an attack by or against a troop is measured from the most favourable segment centre. A non-troop behaves exactly as before.

**Architecture:** Three seams, no wholesale replacement of `combatant.token` reads. (1) `troopTokens(combatant)` and `segmentViews(combatant)` in `scripts/troop-segments.mjs` (pure, no Foundry globals). A segment view is a `Proxy` over the combatant that answers `token`, `actor` and `segmentTokenId` for one segment and forwards everything else (functions bound to the real combatant), so the existing area executors, which take a combatant, work unchanged. (2) `creaturesInEmanation` and `creaturesInShapeAt` (`combat-leaves-2.mjs` ~2419, ~2439) measure from every segment of the user and return one segment view per caught segment of a troop target. (3) `coverInputFor` (`combat-leaves-3.mjs` ~1946) picks the segment pair through a new `scripts/troop-cover.mjs`. `dungeon-combat.mjs` is not edited (#2388): the area executors there (~9389, ~10029) already loop over the returned creatures and use `creature.id`, `.name`, `.token`, `.actor`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-troop-segment-geometry-design.md`. Refs #2530, #1574, #2231.

## Global Constraints

- **Pack text (Troop Defenses, `PF2E.NPC.Abilities.Glossary.TroopDefenses`, 8.7.2), quoted:** "You can measure flanking, cover, and the like using the center of any segment." "An ability that affects all creatures in a certain range affects all segments in range (make any checks or saves separately for each segment)." "If an ability both deals damage and has a non-damaging effect, apply the damage then the rest of the effect." Troop Movement and segment removal stay with the GM (spec non-goals).
- **Live segment shape (read from the installed `pf2e.mjs`):** `CombatantPF2e#tokens` returns `[super.token, ...scene tokens whose flags.pf2e.troop.id equals the combatant's flags.pf2e.troop]`: **the combatant's own token appears twice** (it is also in the filter), so `troopTokens` de-duplicates by token id. `TokenDocumentPF2e#segments`/`otherSegments` give the other segment tokens/actors; `actor.otherSegments` is an Array of NPC actors or `null`. A non-troop combatant's `tokens` is `[token]`. A pseudo attacker `{ token }` (cover from a point, `dungeon-combat.mjs` ~6838) has no `tokens`: the helper falls back to `[token]`.
- **`troopTokens(combatant) -> Token[]`:** `combatant.tokens` de-duplicated by `id` when `isTroop(combatant.actor)` and the list has more than one entry, else `[combatant.token]` (`[]` when it has none). Never throws.
- **Segment view:** `segmentViews(combatant) -> Array<combatantLike>`: for a troop with more than one segment token, one Proxy per token: `token` = the segment token, `actor` = that token's own actor (`token.actor`), `segmentTokenId` = the token id, everything else read from the real combatant (`Reflect.get(target, prop, target)`, functions bound to the real combatant, so Foundry getters run on the real instance); for anything else, `[combatant]` itself (identity). The view's `id` stays the combatant's id: the callers key results and enemy checks by `id`, so a troop caught by three segments yields three entries with one `id`, each with its own save and damage result.
- **Implementation note (dispatcher ruling, Q1):** a troop SEGMENT is caught by a distance-based range only when it is FULLY within it (its far edge in range; the glossary example "Demoralizes all creatures within 30 feet ... all segments that are fully within that range"). Distance-based: `creaturesInEmanation`, and `creaturesInShapeAt` with `shape: "emanation"`. Template areas (burst, no shape; Puppeteer `burstCounts`/scoring) keep any part in the area: a named reading, the text gives no template rule. Plain creatures and single-segment troops always keep any-part. `farEdgeSquares` in `combat-leaves-2.mjs`.
- **Area from a troop:** a creature is caught when within range of **any** segment of the user, with a clear line from **that** segment (`hasLineOfSight(combat, segmentToken, c.token)`); each creature (or segment view) appears once. The user never catches itself or its own segments.
- **Area against a troop:** for a troop target, each segment token is tested on its own (distance from the area origin, line of sight to that segment token) and each caught segment gives one view. A non-damaging effect follows #2231's immunity rule (`troopImmune`, unchanged: the immunity check already runs on the actor).
- **Damage and the single HP pool:** each caught segment's damage is applied through its view's actor. **Live gate (Task 1 Step 1, the spec's owner-review point):** the system is expected to keep HP in step across segment actors (`pf2e.mjs` ~3793, ~29000 reset segment actors on update). If applying damage to segment B's actor does not change segment A's actor HP, the view's `actor` for damage is the combatant's own actor (the single pool) while the save still rolls through the segment actor; Task 1 Step 1 decides and Task 3 writes the chosen branch behind one function `damageActorOf(view)`.
- **Cover (planner's reading of the RAW, spec owner-review point):** the text lets the measuring creature use the centre of **any** segment, so the choice is the attacker's: against a troop the attacker picks the target segment giving the **least** cover, and a troop attacker picks its own segment giving the least cover; both together choose the pair with the least cover (ties keep the first pair). The spec says "best cover" for an attack against a troop; that wording reads as the target's benefit and contradicts "any segment" as written, so the dispatcher confirms with the owner. The choice sits in one constant, `COVER_PICK = "leastCover"`, in `troop-cover.mjs` (`"mostCover"` is the spec's literal reading); a test pins the default and one flips the constant.
- **Cover input:** the cover calculator receives the chosen segment tokens as `attacker`/`target`; the creatures list excludes **all** segment tokens of both sides (a troop's other segments are not cover to itself).
- **Flanking:** decided by the system's `Token#isFlanking` per token (`flanking-indicator.mjs` header; the module reimplements none of it), and every segment is its own token on the canvas, so the flanked badge already reads any segment. **Live gate (Task 1 Step 1):** does an attack roll by a troop segment count flankers against a target using that segment's own token, and does an attack against a troop count a flanker next to any segment? If the system already does both, flanking needs no code and the ticket says so; if not, the finding goes to the dispatcher as a follow-up (the roll's flanking is the system's, not module code), not patched here.
- **Everything else** keeps reading `combatant.token` (spec 6). The display line (Task 4) lists each caught segment with its save.
- New code goes outside `scripts/dungeon-combat.mjs` (#2388). Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2530, stays open; after the last task merges the ticket goes to `verification`. #1574 stays open as the tracker.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| `combatant.tokens` | n/a | Array of `TokenDocumentPF2e`; own token duplicated for a troop (read from `pf2e.mjs` ~27356; Step 1 prints it from a live troop combatant) |
| `token.flags.pf2e.troop` | `{ id, linked }` on the prototype token | `{ id: string, linked: boolean }` on the placed token; `combatant.flags.pf2e.troop` is the id string |
| `actor.otherSegments` | n/a | Array of NPC actors, or `null` before preparation (`pf2e.mjs` ~37847) |
| `actor.system.attributes.hp` | `{ value, max, thresholds }` | `thresholds` Array of `{ hp, segments }` (existing `troopThresholds`); segment actors share HP only if the live gate says so |
| `actor.system.traits.value` | Array incl. `troop` | Array (`isTroop` already reads it) |
| `token.id`, `token.actor` | n/a | string; the token's own (synthetic, for an unlinked troop) actor |
| cover input tokens | n/a | `{ id, gx, gy, size }` cells via `tokenCell`; footprints via `footprintCells` |

Type branches: troop versus non-troop; a 4-segment versus a 2-segment troop; one versus several segments caught; a pseudo attacker without `tokens`; own segments excluded from the creature list.

## Review Focus

- A non-troop combatant gets exactly the old results from `creaturesInEmanation`, `creaturesInShapeAt` and `coverInputFor` (Tasks 2 and 3).
- An emanation from a troop catches an enemy that is near only its last segment, once (Task 2).
- An area catching three segments of one troop rolls three saves and applies three damage results; one segment outside the area is untouched (Task 2).
- A troop's own other segments never cover it, and never count as caught by its own emanation (Tasks 2 and 3).
- A pseudo attacker (`{ token }`) and a combatant with a missing `tokens` do not throw (Tasks 1 and 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test drives the real `executePointAreaSave` and the emanation executor path (`dungeon-combat.mjs` ~9389, ~10029) with a live-shaped troop (three segment tokens, one outside the area) through the real `creaturesInShapeAt`/`creaturesInEmanation`; it must **fail** while the segment views are not returned.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** not de-duplicating the combatant's own token (Task 1); returning one entry per troop instead of per segment (Task 2); measuring only from the first segment of the user (Task 2); picking the first segment pair for cover (Task 3); not excluding a troop's own segments from the creature list (Task 3).

---

### Task 1: The helpers and the live gates

**Files:**
- Modify: `scripts/troop-segments.mjs` (add `troopTokens`, `segmentViews`)
- Test: `tests/troop-segments-geometry.test.mjs` (new)

**Interfaces:**
- Consumes: the existing `isTroop(actor)` in the same file.
- Produces: `troopTokens(combatant) -> Array<token>`; `segmentViews(combatant) -> Array<combatantLike>` (identity `[combatant]` for a non-troop or single-segment troop); `damageActorOf(view) -> actor` (the Step 1 outcome: `view.actor` when the system syncs HP, else the real combatant's actor).

- [x] **Step 1 (live gate, worker, read-only except one damage probe on a throwaway troop in a scratch scene: that probe is a live-world write, so the worker asks the owner for explicit confirmation first, naming the action and the scratch troop; without it, skip the probe and take the safe branch, `damageActorOf` returning the combatant's own actor):** on a live troop combatant print `combatant.tokens` ids (confirm the duplicate), `actor.otherSegments`, each segment token's `actor` HP. Apply 1 damage to segment B's actor on the scratch troop and read segment A's HP: record "synced" or "not synced" (decides `damageActorOf`). Check whether the system's flanking test (`Token#isFlanking`) for an attacking troop segment and against a troop already treats each segment token as its own flanker/target; record the answer. Paste all on #2530. (skipped: live gate, left to the ops-verifier; static reading of pf2e.mjs ~38099 says HP is copied to otherSegments, shipped the fallback unverified)
- [x] **Step 2: Write the failing tests** (live-shaped fixture with the duplicated own token and a compendium-shaped plain token): `troopTokens` returns three distinct tokens for a three-segment troop (the duplicate removed), `[token]` for a non-troop, `[]` for none, `[token]` for `{ token }` without `tokens`, and never throws on a getter that throws; `segmentViews` returns one view per segment with `view.token`, `view.actor` and `view.segmentTokenId` of that segment, `view.id` the combatant's, `view.isDefeated` read from the real combatant, a bound method call (`view.getFlag(...)`) runs on the real combatant, and `[combatant]` unchanged (the same object) for a non-troop; `damageActorOf` follows the Step 1 outcome. `npx vitest run tests/troop-segments-geometry.test.mjs`: FAIL.
- [x] **Step 3: Implement** the three functions (`Proxy` with a `get` trap; `has`/`ownKeys` forward to the target).
- [x] **Step 4: Run to verify they pass,** with the neighbours `tests/troop-segments.test.mjs tests/troop-segments-wiring.test.mjs` unchanged: PASS.
- [x] **Step 5: Commit** (`#2530: troop segment helpers`).

### Task 2: Areas from and against a troop

**Files:**
- Modify: `scripts/combat-leaves-2.mjs` (`creaturesInEmanation` ~2419 and `creaturesInShapeAt` ~2439: measure from every segment of the user, return `segmentViews` of each caught creature, one per caught segment)
- Test: `tests/troop-area-segments.test.mjs` (new); neighbours: `ls tests | grep -i "creatures-in\|emanation\|area"`, run unchanged

**Interfaces:**
- Consumes: Task 1's `troopTokens`, `segmentViews`.
- Produces: the same two function signatures, each returning an Array of combatants or segment views (a view for a troop segment, the combatant itself otherwise).

- [x] **Step 1: Write the failing tests:** (a) non-troop user and targets: results identical to today (same objects, same order); (b) an emanation from a three-segment troop user catches an enemy within range of only the third segment, once; the enemy that is within range of two segments appears once; the user's own segments never appear; a segment whose line to the enemy is blocked does not count but another segment's clear line does; (c) an area (`creaturesInShapeAt`) against a troop with three segments inside and one outside returns three views, each `view.token` a distinct segment, `view.id` the combatant's; all four inside gives four; none inside gives none; (d) a defeated troop combatant is not returned; (e) a troop target whose `tokens` throws falls back to its first token. FAIL.
- [x] **Step 2: Implement.** `creaturesInEmanation`: `const sources = troopTokens(combatant)`; for each candidate combatant keep the combatant's segment tokens where `sources.some((s) => chebyshevSquares(s, segToken, gridSize) <= squares + REACH_EPSILON && hasLineOfSight(combat, s, segToken))`; map each kept segment token through the matching `segmentViews` entry. `creaturesInShapeAt`: the same test per segment token with `center` as the origin. The subject filter (`npcAbilityExcludesTarget`) is applied once per combatant, as before.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/troop-area-segments.test.mjs` plus the neighbours found above. PASS.
- [x] **Step 4: Commit** (`#2530: areas read every troop segment`).

### Task 3: Cover from the most favourable segment

**Files:**
- Create: `scripts/troop-cover.mjs` (`COVER_PICK`, `pickCoverSegments`)
- Modify: `scripts/combat-leaves-3.mjs` (`coverInputFor` ~1946: build the input for the chosen pair and exclude every segment token of both sides from `creatures`)
- Test: `tests/troop-cover.test.mjs` (new), `tests/cover-calc.test.mjs` (neighbour, unchanged; `ls tests | grep -i cover`)

**Interfaces:**
- Consumes: Task 1's `troopTokens`; `coverBetween` (`cover-calc.mjs`, pure).
- Produces: `COVER_PICK` (`"leastCover"`); `pickCoverSegments(attackerTokens, targetTokens, inputFor, coverOf) -> { attacker, target }` where `inputFor(a, t)` builds the cover input for a token pair and `coverOf(input)` returns the bonus number; the pair with the lowest bonus wins, first on ties (`"mostCover"` takes the highest); with one token each it returns that pair without calling `coverOf`.

- [x] **Step 1: Write the failing tests:** `pickCoverSegments` picks the least-cover pair among 3 x 1, 1 x 3 and 2 x 2 fixtures; ties keep the first; one-by-one returns the pair without calling `coverOf`; with `COVER_PICK` flipped to `"mostCover"` (injected) it picks the highest. `coverInputFor` for a non-troop pair returns the same object shape as today (compare with a stored fixture); against a troop it uses the chosen segment's cell as `target`; the `creatures` list contains none of the troop's segment tokens and none of the attacker troop's; a pseudo attacker `{ token }` works. FAIL.
- [x] **Step 2: Implement** `troop-cover.mjs` (no Foundry globals) and the `coverInputFor` seam: when neither side has more than one segment token it takes today's path unchanged (a cheap early exit, so non-troops pay nothing).
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/troop-cover.test.mjs tests/cover-calc.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#2530: cover from the best segment`).

### Task 4: Display, wiring and live check

**Files:**
- Modify: the area executors only through their results: in `executePointAreaSave` and the emanation loop, a caught segment's result `text` already carries its save; the card line lists the segment (`Troop (segment 2 of 3): <save text>`): add `segmentLabel(view)` to `troop-segments.mjs` and use it where the executors build `results` (**one-line changes in `dungeon-combat.mjs`, #2388**: they read `creature.name`; the label is applied by wrapping the name in the view, so the executor lines need no change if the view's `name` is `"<name> (segment i of n)"`; the worker confirms and edits `dungeon-combat.mjs` only if a result still reads the combatant's bare name)
- Test: `tests/troop-segments-area-wiring.test.mjs` (new)

- [x] **Step 1: Write the failing wiring test** (see the Wiring-red section): a live-shaped three-segment troop in a combat, the real `executePointAreaSave` with a stubbed save roller and damage applier: expect three save calls (one per segment actor), three damage applications, three result lines each naming its segment, and no call for a fourth segment outside the area. A second case: the emanation executor (~10029) for a troop user whose third segment is the only one near an enemy: one save for that enemy. FAIL.
- [x] **Step 2: Add `segmentLabel`/the view `name`** and fix any bare-name read the test finds.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/troop-segments-area-wiring.test.mjs tests/troop-area-segments.test.mjs tests/troop-cover.test.mjs tests/troop-segments-geometry.test.mjs`. PASS.
- [x] **Step 4: Mutations,** run once by hand and noted on the ticket (list above). (mutation table in the report; 25 mutations, all killed after adding the shape-LOS wall test)
- [x] **Step 5: Segment-loss/Troop Movement note:** read `onUpdateTroop` (`troop-segments.mjs` ~213); if #2231 does not already post a GM line when a troop loses a segment ("Troop Movement and the segment to remove are the GM's call"), add one through the existing `troopDispersalNote` pattern; if it does, record that on the ticket. (#2231 posted only the 0 HP dispersal note; added troopSegmentLostNote at a threshold crossing)
- [x] **Step 6 (live, verification):** a Giant Ant Army in combat: Mandible Frenzy's emanation hits a character standing beside only its far segment; a 20-foot burst over three segments rolls three saves and the troop's HP drops by three results; a ranged attack by a character at the troop with one segment behind a pillar and another in the open gets no cover; note results on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** (`#2530: segment display and wiring`).

---

## Gate

- **Architecture impact:** one new `scripts/` file (`troop-cover.mjs`) and imports from `combat-leaves-3.mjs`; none expected from the spec, but the worker runs the `update-architecture-docs` skill in Task 4 (a new file with imports) and commits the refresh if it changes.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) once-per-segment damage application (the spec's), and which actor takes it, settled by Task 1 Step 1; (2) **cover choice:** the spec says "best cover" for an attack against a troop; the RAW text lets the measuring creature use any segment, which reads as the attacker's pick (least cover), and the plan implements that with a one-line constant for the spec's literal reading; the dispatcher confirms with the owner before Task 3 merges; (3) flanking is the system's per-token test and may already cover every segment (Task 1 Step 1); (4) the segment view keeps the combatant's `id`, so a troop caught three times counts three times in enemy/ally tallies such as `burstCounts` (more segments caught is more value, as the rule intends). No table rows, so no row approval.
- **Ordering:** Task 1 first; Tasks 2 and 3 are independent of each other after it and touch different files; Task 4 last. `combat-leaves-2.mjs` and `combat-leaves-3.mjs` overlap other open plans: run one at a time. Blood Soak waits on this ticket (#2530).
