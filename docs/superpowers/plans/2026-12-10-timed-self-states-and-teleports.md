# Timed Self-States and Teleports With Extras Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors use Ectoplasmic Form, Death Gasp (9 rows), Shed Armor (Group B: timed coupled self-states) and Ride the Moonbeams, Forest Step, Shadow Step (Group A: teleports with extras).

**Architecture:** A reviewed table `data/npc-timed-self-states.json` (pinned per item by `descriptionHash`) and a new `scripts/npc-timed-self-state.mjs` (pure: validation, matching, duration rules, lockout math, teleport preconditions). A new self-ability family `timedSelfState` in `scripts/npc-self-parse.mjs` (the `checkHeal` pattern) is executed by `applyNpcTimedSelfState` in `scripts/dungeon-combat.mjs`. Group A extends the existing `teleport` move plan with an `extras` block run after the teleport. No other new files.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-timed-self-states-and-teleports-design.md` (#1743; Group C is #1931 and Death Gasp suspension is #1932, both out of scope)

## Global Constraints

- Entries and rules (from the spec, verbatim):
  - **Ectoplasmic Form** (Wyrmwraith, Elder Wyrmwraith): sets actor flags `ectoplasmicFormAC` and `ectoplasmicFormTempHP` from the creature's own values (43 and 100; 52 and 125), applies `Effect: Ectoplasmic Form (Physical)` for 1d4 rounds; a free-action early end; a 1d4-round recharge that starts when it ends.
  - **Death Gasp** (9 rows): `Effect: Death Gasp`, or `Effect: Death Gasp (Etioling)` for that creature; duration is the stated cap, or `maxAirRounds` (`scripts/breath-math.mjs`: 5 + Con modifier) when none is stated; no early-end action; ends if the creature is dropped or reduced to 0. Suspension of existing conditions is #1932 and is not done here.
  - **Shed Armor** (Troll Warleader): a module-authored effect setting AC to 26 and granting all-around vision, a 60 HP heal and a 1-hour lockout; putting the armor back on is not modeled.
  - **Ride the Moonbeams**: the existing teleport plan, 30 ft (60 ft in moonlight), then a module-authored fly Speed 25 until the end of its next turn; airborne at the end it floats down with no fall damage.
  - **Forest Step** (Zomok): a Translocate-style teleport starting and ending in forest terrain, 10d10 heal, recharge 1d6+1; swallowed creatures are left behind.
  - **Shadow Step** (Avathrael): Translocate-style teleport from dim light or darkness to dim light or darkness; offered at 1 action, and at 2 actions with an 8d10 heal; recharge 1d4. The other Shadow Step variants (Shadow Yai, Svartalfar Killer, Betobeto-San) have different text and stay unmatched.
- A changed description disables its entry (`descriptionHash`). An unreadable terrain or light condition means the entry is not offered.
- The combat-end sweep must not remove these effects early (the #1249 lesson): effects created here are NOT tagged `agentSelfEffect`; they carry `flags.pf2e-dungeon-crawl.timedSelfState = { entryKey, endsAtRound? }` instead, and expire through their own duration plus an explicit end-of-duration hook.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-timed-self-state.mjs`, so Task 6 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Recharge versus lockout:** `abilityRecharge` (`dungeon-combat.mjs:3430`) is a per-combat round store, right for the 1d4 and 1d6+1 recharges. Shed Armor's 1-hour lockout outlives the combat, so it is stored on the actor as flag `timedLockouts.<entryKey> = worldTimeSeconds` (`game.time.worldTime + 3600`) and checked against `game.time.worldTime`.
- **Early end** (Ectoplasmic Form) is a second candidate of type `endTimedSelfState`, modeled on `dismissBeauty` (`aura-linked-save.mjs:255`, dispatched where `dismissBeauty` is, `dungeon-combat.mjs` near line 25900), cost 0 (free action), offered only while the effect is on the actor; ending it starts the recharge.
- **Duration:** where the compendium effect carries its own duration (Death Gasp (Etioling), 8 rounds), the table's duration overrides only when it differs; effects are created with `system.duration` set so PF2e expires them natively, and the hook below only handles flags and the recharge.
- **End hooks:** an `updateCombat` round tick and a `deleteItem` handler for the effect clear the `ectoplasmicFormAC/TempHP` flags and start the recharge; dropped or 0 HP ends a Death Gasp effect through the existing defeat seam (the worker finds the same place the chariot clears on defeat, `applyDefeatIfReducedToZero`).
- **Module-authored effects** (Shed Armor, Ride the Moonbeams' fly Speed) are built as plain effect item data in `scripts/npc-timed-self-state.mjs` (rule elements `FlatModifier` for AC, a `BaseSpeed` fly 25, `Sense` all-around vision), following `buildQuickenedRestrictionEffect` in `scripts/npc-ambush.mjs`.
- **Fall damage** for Ride the Moonbeams: the module's existing fall handling is not touched; the effect's expiry lands the token at ground elevation with `setMoverElevation`-style placement and no fall damage.
- **Teleport extras** are an optional `extras` object on the parsed teleport plan: `{ requireTerrain?: "forest", requireLight?: ["dim","dark"], heal?: formula, grantEffect?: entryKey, leaveSwallowed?: true }`. They apply only to the table's teleport entries (matched by hash), so every other teleport is unchanged.

## Review Focus

- A changed item description: no entry, no offer, no error.
- Death Gasp with and without a stated cap; a creature with a Constitution modifier of 0 and a negative one.
- Ectoplasmic Form flags are set before the effect is applied and cleared when it ends, whichever way it ends (early end, expiry, dropped, combat deleted).
- Shed Armor used twice inside an hour: refused; after `worldTime` passes the stamp: available.
- A teleport whose start or end light or terrain cannot be read: not offered.
- Shadow Step at 1 action (no heal) versus 2 actions (8d10 heal): two distinct candidates; the heal never exceeds max HP.
- Forest Step with a swallowed creature (#1421): the swallowed are left behind, not teleported.
- Effects survive the combat-end sweep until their own duration (other than the explicit Ectoplasmic and Death Gasp end rules).

---

### Task 1: Table, pure module and audit fixture

**Files:**
- Create: `scripts/npc-timed-self-state.mjs`, `data/npc-timed-self-states.json`, `data/schema/npc-timed-self-states.schema.json`, `tests/fixtures/npc-timed-self-state-slice.json` (the real items), `tests/fixtures/npc-timed-self-state-audit.json`
- Test: `tests/npc-timed-self-state.test.mjs`, `tests/npc-timed-self-state-audit.test.mjs`

**Interfaces:**
- Produces: `validateTimedTable(raw): { entries, problems }`, `loadTimedTable()`, `getTimedTable()`, `setTimedTable(entries)`; `timedEntryFor(actor, item, table): entry | null`; `durationRounds(entry, actor, roll): number | null`; `lockedOut(actor, entryKey, worldTime): boolean`, `lockoutStamp(entryKey, worldTime, seconds)`; `teleportPreconditionHolds(entry, { terrainKinds, lightLevel }): boolean`; `buildShedArmorEffect()`, `buildMoonbeamFlyEffect()`.
- Entry shape: `{ key, name, descriptionHash, effect: { uuid } | { module: "shedArmor" | "moonbeamFly" }, duration: { kind: "dice" | "fixed" | "statedCap" | "breath", value? }, earlyEnd?: { cost: 0 }, recharge?: { formula }, lockoutSeconds?, setup?: { flags: {...} }, teleport?: { feet, moonlightFeet?, extras }, heldBy: [] }`.

- [x] **Step 1: Write failing tests:** every real item in the slice validates and matches its entry; a one-word text change does not; `durationRounds` for a dice duration, a stated cap, the breath rule (Con 0, +3, -1); `lockedOut` before and after the stamp; precondition cases for forest and for dim/dark; the audit test fails for a slice item with no entry and no recorded exclusion.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-timed-self-state.test.mjs tests/npc-timed-self-state-audit.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Build the slice from the pf2e packs (the pinned 8.7.2 data; see #1909) and the table from it; Wyrmwraith's two flag values come from the actors' own stats.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-timed-self-state.mjs data tests
git commit -m "feat: reviewed timed self-state table and rules (Refs #1743)"
```

### Task 2: The timedSelfState family and executor (Ectoplasmic Form, Death Gasp)

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (family `timedSelfState` recognized through `timedEntryFor`), `scripts/dungeon-combat.mjs` (`applyNpcTimedSelfState` at the family dispatch near line 21959; the lockout and recharge reads; the end hooks; `endTimedSelfState` candidate and dispatch), `scripts/module.mjs` (hook registration for the end handlers)
- Test: `tests/dungeon-combat-timed-self-state.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1. Produces: `applyNpcTimedSelfState(combat, combatant, item, descriptor, candidate)`, `endTimedSelfState(combat, combatant, { reason })`, `timedSelfStateCandidates(combat, combatant)` (the early-end candidate).

- [x] **Step 1: Write failing tests:** Ectoplasmic Form sets both flags, applies the effect, rolls 1d4 rounds; the early end clears the flags, removes the effect and starts the 1d4 recharge; natural expiry does the same; Death Gasp applies the right variant per creature with the duration rule, no early-end candidate, and ends on defeat; the effect is untouched by `cleanupAgentSelfEffects`; a second use while active or recharging is not a candidate.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-timed-self-state.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: AI actors use Ectoplasmic Form and Death Gasp (Refs #1743)"
```

### Task 3: Shed Armor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (heal and lockout branches of `applyNpcTimedSelfState`), `scripts/npc-timed-self-state.mjs` (`buildShedArmorEffect`)
- Test: `tests/dungeon-combat-shed-armor.test.mjs` (new)

- [x] **Step 1: Write failing tests:** the module effect sets AC 26 and grants all-around vision (assert the rule elements), 60 HP are healed (never above max), the lockout stamp is stored on the actor and blocks a second use within 3600 seconds of world time and allows it after; the effect is not tagged `agentSelfEffect`.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-shed-armor.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus Task 2's. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Shed Armor heal, effect and lockout (Refs #1743)"
```

### Task 4: Teleports with extras (Ride the Moonbeams, Forest Step, Shadow Step)

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (teleport plan gains `extras` for hash-matched table entries, through a lookup the executor passes in rather than a parser import of the table), `scripts/dungeon-combat.mjs` (the teleport execution near line 16437: post-teleport extras; precondition checks in `planNpcTeleport`; the 1- and 2-action Shadow Step candidates; the swallowed-left-behind rule), `scripts/npc-timed-self-state.mjs`
- Test: `tests/dungeon-combat-teleport-extras.test.mjs` (new)

- [x] **Step 1: Write failing tests:** Moonbeams teleports 30 ft (60 ft with the moonlight flag the worker reads from scene lighting), then the fly effect applies and expires at the end of its next turn, landing without fall damage; Forest Step needs forest at both ends and heals 10d10 capped at max, starts the 1d6+1 recharge; Shadow Step is offered at 1 action without heal and at 2 with an 8d10 heal, needs dim or dark at both ends, starts 1d4; unreadable light or terrain means not offered; a swallowed creature stays behind; an unmatched teleport behaves exactly as before.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-teleport-extras.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Light level and terrain come from the scene's light sources or darkness level and `makeTerrainContext`; the worker confirms the sources and records them in the PR.
- [x] **Step 4: Run to verify pass:** same command plus the existing teleport tests (`tests/npc-move*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: teleports with heals, preconditions and granted Speed (Refs #1743)"
```

### Task 5: Vocabulary and the audit

**Files:**
- Modify: the model-facing description for each entry (duration, early-end option; the `describeNpcSelfAbility` path in `scripts/npc-self-parse.mjs`), `tests/fixtures/` audit rows (the rows leave `multiStep` and `selfEffectOutsideGrammar`; regenerate with the audit tools and review the diff)
- Test: `tests/npc-timed-self-state-vocabulary.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** each entry's description names its duration and early end; the self-ability audit fixture shows the rows modeled and a new unreviewed variant fails the audit test.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-timed-self-state-vocabulary.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: timed self-state vocabulary and audit rows (Refs #1743)"
```

### Task 6: Architecture docs, full suite, version bump, PR

- [ ] **Step 1:** Run `update-architecture-docs` (new `scripts/npc-timed-self-state.mjs`, imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`) and commit.
- [ ] **Step 2:** `npx vitest run` Expected: PASS.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1743" (no closing keyword) and lists the light and terrain sources used. It needs a live check (a Wyrmwraith's Ectoplasmic Form and early end; a Troll Warleader's Shed Armor; a Zomok's Forest Step in a forest Region), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs module.json
git commit -m "chore: architecture docs and version bump for #1743"
```
