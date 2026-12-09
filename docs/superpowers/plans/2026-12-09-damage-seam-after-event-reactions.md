# After-the-Event Damage-Seam NPC Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer seven currently-recognized-but-never-run NPC reactions: five Strike-backs (Retaliating Strike, Vengeful Throw, Wrappings Lash, Tail Lash, Quill Thrust) and two crit-triggered save-damage reactions (Boiling Blood, Hell's Sting).

**Architecture:** Reviewed, text-pinned override entries in `scripts/npc-reaction-overrides.mjs` carry the trigger and a `riders` object. Five run through the existing `executeCounterStrikeReaction`, extended to read riders. A new `saveDamage` shape runs through a new `executeSaveDamageReaction` on the wired `reactorHit` trigger (critical melee). A new `reactorDamaged` trigger is emitted from an `updateActor` handler modelled on the #1422 Crumble handler (`handleCrumbleActorUpdate`) and reuses the #1156 HP-before stash and `ostovite-chariot.mjs`'s message-targeting helper to read the damager. No new `scripts/` file.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-damage-seam-after-event-reactions-design.md` (#1402; builds on #961, #1344, #1646, #1156)

## Global Constraints

- Every entry is pinned by `verifiedAgainstSubstring` to the item text (the existing `findReactionOverride` rule); changed text disables that entry. The worker takes the exact texts from the pf2e 8.5 packs (the audit fixture `tests/fixtures/npc-other-reaction-audit.json` holds the real HTML for all seven).
- Gates for every reaction: agent-controlled reactor, item present, reaction unused this round (`getReactionUsed`), legal Strike or save target, line of sight. The reaction is spent only when it runs.
- One HP drop or one attack emits at most once per reactor (idempotent emission key; no double fire when two handlers see the same event).
- `reactorDamaged` with no readable damage source: Retaliating Strike targets any adjacent creature; Vengeful Throw is not offered (its 20-foot condition needs the source).
- Boiling Blood: 8d6 fire, basic Reflex DC 34. Hell's Sting: 8d6 mental, basic Will DC 36, and a creature with the `holy` trait uses an outcome one degree worse. DC and dice are read from the item's inline `@Check`/`@Damage`, the holy rule from the target's traits. Trigger `reactorHit`, critical melee only (the existing `crit: true, melee: true` params).
- Quill Thrust's Strike is outside the multiple attack penalty in both directions (it neither counts toward nor takes the MAP). Vengeful Throw takes no range-increment penalty within the second increment. Tail Lash: a hit gives -2 circumstance to the triggering roll through the existing retroactive rider (`onHitRetroactivePenalty`). Wrappings Lash: a critical hit disrupts the triggering action.
- Out of scope: #1887 (act-before-resolution), #1888 (Trip Up, Slink), #1403 (reactorGrabs). Do not edit the proximity shapes.
- Foundry 14 only. Deployment impact: none. Architecture impact: none (no new file; `docs/architecture.md` unchanged; confirm no import edge was added).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Tail Lash is already offered** for the black dragon (the grammar parses its text). The override here covers only the river drake's wording ("through the item's linked effect"); the worker confirms against the fixture which rows are still `offered: false` (17 rows across the seven abilities today) and pins one entry per distinct text.
- **Riders** are a plain object on the counterStrike params: `{ disruptOnCrit, shiftFirst, noMap, noRangePenalty, requireSourceMinFeet, targetSource: "damager" | "attacker" }`. `buildDerivedReactionDefs` copies `effect.params.riders` onto the def as `def.riders`.
- **`reactorDamaged` emitter** is its own `updateActor` handler (added in `module.mjs` beside the Crumble call), not an edit to the chariot detector. It reads the HP baseline with the existing `options.pf2edcHpBefore` and the damager from the newest chat message targeting the actor (export `messageTargets` from `ostovite-chariot.mjs`).
- **Quill Thrust's Step** uses the existing movement pipeline's one-square step toward the nearest legal square adjacent to the attacker (the worker picks the helper, as `executeEscapeMove` uses `strideByPosture`); a failed Step still allows the Strike from the current square.

## Review Focus

- The same hit seen by the Strike seam and the player-roll chat handler: the reaction fires once.
- A creature hit while the reactor has no reaction left, is not agent-controlled, or has the item text changed: nothing.
- Damage with no readable source: Retaliating Strike on any adjacent creature; Vengeful Throw not offered; no throw.
- Damager at exactly 19 ft and 20 ft for Vengeful Throw (20 offered, 19 not), and a melee-adjacent damager for Retaliating Strike chosen over other adjacent creatures.
- Boiling Blood and Hell's Sting on a non-critical hit, a ranged crit, and a critical hit by a non-melee attack: not triggered.
- Hell's Sting on a holy target at each save degree (success becomes failure, etc.) and a non-holy target; critical failure stays critical failure.
- Quill Thrust when the Step is blocked: the Strike still happens, and its MAP is neither added nor applied.

---

### Task 1: Override entries and rider-aware derivation

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs`, `scripts/npc-reaction-triggers.mjs` (`WIRED_TRIGGERS` gains `"reactorDamaged"`; `EXECUTABLE_SHAPES` gains `"saveDamage"`; `buildDerivedReactionDefs` copies `riders` and, for `saveDamage`, `saveDamage: effect.params` and `shape`)
- Test: `tests/npc-reaction-triggers.test.mjs` (add), `tests/npc-reaction-other-coverage.test.mjs` and `tests/fixtures/npc-other-reaction-audit.json` (regenerate `offered`, `effect` and counts for the affected rows)

**Interfaces:**
- Produces: override entries for Retaliating Strike (`reactorDamaged`, `riders.targetSource: "damager"`), Vengeful Throw (`reactorDamaged` with `minDistanceFeet: 20`, `noRangePenalty`), Wrappings Lash (`attackedInReach`, limb "web wrappings", `disruptOnCrit`), Tail Lash (river drake text, `onHitRetroactivePenalty: { type: "circumstance", value: -2, target: "triggeringRoll" }` and the -2 penalty), Quill Thrust (`attackedInReach`, melee within 10 ft, `shiftFirst`, `noMap`), Boiling Blood and Hell's Sting (`reactorHit`, `{ crit: true, melee: true, seen: false }`, shape `saveDamage` with `params: { save, damageType, holyWorse }`). Defs carry `def.riders` and `def.saveDamage`.

- [ ] **Step 1: Write failing tests** per ability: `findReactionOverride` returns the entry for the fixture HTML and null for a one-word change; `classifyReactionItem(item).executable === true`; `buildDerivedReactionDefs` copies `riders`/`saveDamage`; the golden audit shows the affected rows `offered: true`.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-reaction-triggers.test.mjs tests/npc-reaction-other-coverage.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the entries (array per distinct text, `glanceEntry` style) and the two list changes; regenerate the audit fixture rows the same way the fixture was generated (see the test header).
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS (offered ratchet `MIN_OFFERED` raised to the new count).
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-reaction-overrides.mjs scripts/npc-reaction-triggers.mjs tests
git commit -m "feat: reviewed overrides for seven after-the-event NPC reactions (Refs #1402)"
```

### Task 2: Riders in the counter-Strike executor and attack-triggered collection

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeCounterStrikeReaction` near line 4813; `collectOtherTriggeredOptions` near line 4750; `strikeReactionAt` limb match for web wrappings)
- Test: `tests/dungeon-combat-npc-other-reactions.test.mjs` (add)

**Interfaces:**
- Consumes: `def.riders` from Task 1.
- Produces: `executeCounterStrikeReaction` honours `riders.shiftFirst` (a Step toward the nearest legal square next to the attacker before the Strike, failure tolerated), `riders.noMap` (the Strike's modifiers and MAP bookkeeping untouched: it neither reads nor advances the reactor's attack count), `riders.disruptOnCrit` (a critical hit returns `{ disrupted: true }` and the caller treats the triggering attack/skill action as disrupted, via the same path as the existing `turnedToMiss` result), and `riders.noRangePenalty`. `collectOtherTriggeredOptions` allows the ranged Vengeful Throw Strike (`strikeReactionAt` currently filters ranged) only for `reactorDamaged` defs (Task 3 calls a sibling collector; keep this function melee-only).

- [ ] **Step 1: Write failing tests:** Wrappings Lash on a critical hit returns `disrupted: true` and on a plain hit does not; Quill Thrust steps first then Strikes, still Strikes when the Step is blocked, and the reactor's MAP counter is unchanged before and after; Tail Lash (river drake text) applies the -2 retroactive penalty exactly as the black dragon's does (`turnedToMiss` case included); a reactor without a reaction left or with changed text is not offered.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-npc-other-reactions.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the riders in `executeCounterStrikeReaction`; reuse the movement helper `executeEscapeMove` uses for the Step.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-other-reactions.test.mjs
git commit -m "feat: counter-Strike riders for Wrappings Lash, Tail Lash and Quill Thrust (Refs #1402)"
```

### Task 3: The `reactorDamaged` emitter and its Strikes

**Files:**
- Modify: `scripts/ostovite-chariot.mjs` (export `messageTargets`), `scripts/dungeon-combat.mjs` (new exported `handleReactorDamagedActorUpdate(actor, changes, options, deps)`, `collectDamagedOptions`, and a per-combat emission-dedupe map pruned like `crumbleEmitted`), `scripts/module.mjs` (one call in the `updateActor` hook beside `handleCrumbleActorUpdate`)
- Test: `tests/dungeon-combat-reactor-damaged.test.mjs` (new)

**Interfaces:**
- Consumes: `hpBeforeUpdate` / `options.pf2edcHpBefore`, `messageTargets`, `getReactionUsed`, `markReactionUsed`, `rollAndApplyStrikeAtVariant`.
- Produces: `handleReactorDamagedActorUpdate` (active GM only, HP strictly decreased, actor a combatant in a module combat). It finds the damager token from the newest unconsumed chat message targeting the actor (`speaker.token`), computes its distance, then for each `reactorDamaged` def: `minDistanceFeet` unmet or no readable source means Vengeful Throw is skipped; `targetSource: "damager"` targets the damager when adjacent else any adjacent opponent; the Strike is the def's limb (ranged allowed for Vengeful Throw within its second increment, with `noRangePenalty`). Emission key `combatantId:round:hpAfter` guards against a second delivery. Never throws.

- [ ] **Step 1: Write failing tests:** Retaliating Strike with the damager adjacent targets it, with another creature adjacent and the damager far targets the adjacent one, with no source targets any adjacent creature, and with no adjacent creature does not run; Vengeful Throw at 20 ft runs, at 15 ft and with no source does not, and takes no range penalty at the second increment; HP unchanged or increased, non-GM client, reaction already used, and a second delivery of the same update: nothing / once.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-reactor-damaged.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** and add the hook call.
- [ ] **Step 4: Run to verify pass:** same command plus `tests/ostovite-chariot*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests/dungeon-combat-reactor-damaged.test.mjs
git commit -m "feat: reactorDamaged event and Retaliating Strike, Vengeful Throw (Refs #1402)"
```

### Task 4: The save-damage shape (Boiling Blood, Hell's Sting)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new exported `executeSaveDamageReaction(combat, chosen, attacker, decision, deps)` modelled on `executeSaveConditionReaction`; dispatch at both places `executeSaveConditionReaction` is chosen by `def.shape` (near lines 4073 and the attack-triggered `resolveReactions` calls near 5033 and 5071); `reactorHit` collection already supports `crit`)
- Test: `tests/dungeon-combat-save-damage-reaction.test.mjs` (new)

**Interfaces:**
- Produces: `executeSaveDamageReaction(...)` reads DC and the dice formula from the item's inline `@Check`/`@Damage`, rolls the save with `rollNpcAbilitySaveDetailed`, applies basic-save damage (full on failure, double on critical failure, half on success, none on critical success) on the attacker through the module's damage funnel so resistances apply, and for Hell's Sting shifts the degree one step worse when the attacker has the `holy` trait. Returns `{ performed, outcome }`; unreadable DC or dice runs nothing and does not spend the reaction; never throws. `reactorHit` filtering to critical melee uses the existing params.

- [ ] **Step 1: Write failing tests:** Boiling Blood fire 8d6 at each degree (failure full, critical failure double, success half, critical success none); Hell's Sting on non-holy and holy targets (holy success -> failure, holy critical success -> success, critical failure stays); not triggered by a non-critical hit, a ranged critical, or when the reaction is spent; unreadable DC runs nothing and leaves the reaction available; the same attack seen by both handlers fires once.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-save-damage-reaction.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** and the dispatch.
- [ ] **Step 4: Run to verify pass:** same command plus `tests/dungeon-combat-npc-other-reactions.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-save-damage-reaction.test.mjs
git commit -m "feat: saveDamage reaction shape for Boiling Blood and Hell's Sting (Refs #1402)"
```

### Task 5: Full suite, docs check, version bump, PR

- [ ] **Step 1:** `npx vitest run` Expected: PASS.
- [ ] **Step 2:** Confirm no new `scripts/` file or import edge was added (so `docs/architecture.md` needs no refresh); if one was, run the `update-architecture-docs` skill and commit it.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1402" (no closing keyword). It needs a live check (a carnivorous blob struck back; a cinder dragon crit-hit by melee; a peluda attacked in melee), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open.
```bash
git add module.json
git commit -m "chore: bump module version for #1402"
```
