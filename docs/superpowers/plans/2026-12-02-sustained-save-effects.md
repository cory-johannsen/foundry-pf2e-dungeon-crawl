# Sustained Save-Ability Effects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "lasts until the end of the source's next turn unless it Sustains" save abilities run automatically -- Nosoi *Haunting Melody*, Irnakurse *Soul Scream*, Lunar Naga *Hypnosis*, Venator *Mark Target*: source-turn expiry on the target effects, a cost-1 AI **Sustain** candidate, targeting exceptions, a round cap, escalating condition values, compelled movement for fascinated targets, and Dismiss / trusted-ally riders for Mark Target.

**Architecture:** A reviewed table `scripts/npc-sustained-abilities.mjs` (the #935 override-table pattern: matched by name + `verifiedText`) supplies the `sustain` / `targeting` / `escalation` / `compulsion` descriptor fields; a pure module `scripts/sustained-effects.mjs` holds targeting filters, escalation arithmetic, the `sustaining` source-flag record and the Sustain candidate/refresh logic; `executeNpcAbilityCandidate` (`dungeon-combat.mjs`) records live uses and the turn hooks drive compulsion, lapse and cleanup.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-sustained-save-effects-design.md`

## Global Constraints

- **Existing facts (verified):** `targetEffectDuration(durationSeconds)` in `dungeon-combat.mjs` (~line 16553) already maps `"actorNextTurnEnd"` -> `{ value: 1, unit: "rounds", expiry: "turn-end", sustained: false }` (and `"actorNextTurnStart"`); `timedEffectDuration` in `save-outcome-effects.mjs` handles numeric durations (unlimited when `null`); `applyOutcomeEffects`, `createTimedEffectFromRules` and `hasAgentFlags` (`agentSelfEffect` tagging for #914 cleanup) are in `save-outcome-effects.mjs`; `executeForcedMoveOutcome(combat, combatant, target, effect)` (#987, ~line 7924) and `stepToward(combat, combatant, target, distanceSquares)` (~7688) move creatures; the override-table pattern is `scripts/npc-ability-overrides.mjs` (`findNpcAbilityOverride(item, plainText, saveType)`, consumed in `npc-ability-parse.mjs` ~line 1042; text drift disables an entry and fails `tests/npc-ability-overrides.test.mjs`); fixture rows in `tests/fixtures/npc-save-ability-slice.json` (Soul Scream ~1380, Haunting Melody ~1912, Mark Target ~5983, Hypnosis ~8305); `restrictActions`/escape-save candidate pattern (`save-outcome-hooks.mjs`) is the model for an AI-only extra candidate.
- **Descriptor additions (spec):** `sustain: { expiry: "actorNextTurnEnd", maxRounds?, repeatsWithoutSave, actionName: "Sustain" | "Sustain a Spell", dismissible?, allyDesignation?: { max: 5 } }`, `targeting: { includeTypes?, excludeTypes?, excludeTraits?, affectsMindless?, immuneSeconds? }`, `escalation?: { condition: "stupefied", perFail: 1, perCritFail: 2, max: 4 }`, `compulsion?: { kind: "moveToward", stayWithin?: 30, criticalFailureOnly?: boolean, endsOnAttack: boolean }`. The table entries: Haunting Melody (Will DC 18; 60-ft emanation; living or undead; `affectsMindless: true`; `excludeTraits: ["psychopomp"]`; `immuneSeconds: 86400` on **success**; failure Fascinated; critical failure also `compulsion` (`criticalFailureOnly`, `endsOnAttack`); `repeatsWithoutSave: true`), Soul Scream (10-ft emanation; `excludeTypes: ["aberration"]`; `maxRounds: 6`; `repeatsWithoutSave: true`; critical success unaffected + 24 h immunity; success Stupefied 1 for 1 round; failure stupefied 1 with `escalation`), Hypnosis (30-ft emanation; Will DC 21; Fascinated; critical failure drops carried items -- **discover** the existing drop-item outcome (`grep -n "drop" scripts/save-outcome-*.mjs`; if there is none, a `gmNote` for the item drop, as #1097's table does); `compulsion: { kind: "moveToward", stayWithin: 30, endsOnAttack: true }`; `actionName: "Sustain a Spell"`), Mark Target (Reflex DC 30; `-1` status penalty to attacks against the venator **and other aeons** and to saves against their effects; `dismissible: true`; `allyDesignation: { max: 5 }`; 1-day duration, not subject to turn-end lapse). **Read each real text** from the fixture and encode exactly what it says; each entry's `verifiedText` is a distinctive sentence per degree; a `reviewer` comment names the book.
- **Application (spec steps 1-5):** executor path after the area is resolved: filter targets with `targeting` (psychopomp dropped; mindless undead kept; non-aberration filter; temporary-immune targets skipped); roll saves; apply each degree's outcome through `applyOutcomeEffects` with `durationSeconds: "actorNextTurnEnd"` and effect flags `{ sustainable: true, sourceTokenId, abilitySlug, roundsSustained: 0, maxRounds }` (via `hasAgentFlags`); escalation: when the target already carries this ability's condition effect, **raise** its value (failure +`perFail`, critical failure +`perCritFail`, cap `max`) instead of adding a second one; success -> the degree's own (1-round) form; critical success -> `immuneSeconds` window (#935 helper). Then record `flags.pf2e-dungeon-crawl.sustaining[abilitySlug] = { abilityName, actionName, targetIds: [..], roundsSustained: 0, maxRounds, repeatsWithoutSave }` on the source **actor** (planning decision: actor flag so it survives combatant re-creation; cleared at combat end by the #914 cleanup path, and when emptied).
- **Sustain candidate/execution:** `buildSustainCandidates(actor, combat) -> candidate[]` returns `{ id: "sustain:<slug>", type: "sustain", cost: 1, abilitySlug, name: "Sustain <ability>", score }` for each live `sustaining` entry with `roundsSustained < maxRounds` (or no cap) and at least one **affected, alive enemy** (`score` = count of still-affected enemies, minus a penalty at `maxRounds - 1`; the existing candidate scoring weighs it -- **discover** how scores/priorities are expressed in the candidate list used by the AI decision loop, grep `buildCandidateList`, and follow it). `executeSustain(combatant, candidate, deps)`: spends the action, for each still-affected living target refreshes the effect expiry (a new `duration` round window ending at the source's *next* turn end -- **discover** how to extend a system effect's expiry: re-create via `createTimedEffectFromRules` with the same flags and delete the old one is the fallback), increments `roundsSustained` (on entry and effects), `repeatsWithoutSave` re-applies the degree outcome **without a roll** (Soul Scream restores its Stupefied 1 for the round, escalation value kept), drops targets that died, left the area (for emanations only: still within the radius), or lost the effect; a failure on one target is logged and the rest continue. At the cap the entry stops being offered. If the source dies/is unconscious at its turn end or its token is deleted, delete all effects whose `flags...sourceTokenId` matches (also a `deleteToken` listener + the combat turn-end hook; an effect whose source token is gone lapses at the next turn change).
- **Human-driven sources are unaffected:** only AI-controlled sources get the Sustain candidate (players sustain themselves); the effects still carry the expiry.
- **Compelled movement:** for a target with a live compulsion effect (Haunting Melody crit-fail Fascinated, Hypnosis): on the target's turn an **AI-controlled** target spends its actions on Stride candidates toward the source via `stepToward` (existing path-finding; blocked path -> report "can't reach" and take no action); adjacent -> takes no actions and stays; for Hypnosis, if the source moved and the target cannot end its turn within `stayWithin` feet, the effect ends for that creature. Implementation: a `compelledCandidates(combatant, combat)` that, when a compulsion effect is present, **replaces** the candidate list with the single Stride-toward candidate (or `endTurn`) -- the same narrowing pattern as `restrictCandidates` (`save-outcome-hooks.mjs`). Compulsion ends when the creature is attacked: **discover** the damage/attack hook (the `applyDamage` wrapper in `reaction-intercept.mjs`, or `createChatMessage` attack-roll cards targeting the creature, as #1095 reads them) and delete the compulsion effect; a human-driven target gets a turn-start whisper reminder (and #1094's enforcement is not relied on).
- **Mark Target riders:** `Dismiss` is an AI candidate (cost 1, only when the marked creature is no longer a threat or the mark would otherwise block -- default: offered only when no marked enemy remains hostile, i.e. rarely; keep `shouldDismissMark` pure) and a GM context action on the effect (reuse the effect-action mechanism #1095 discovers, or a chat-card button); ally designation: **Sustain** of a Mark Target use designates up to 5 trusted allies (AI picks allies in view, nearest first, excluding the source): the mark effect gains `trustedAllies: [tokenIds]` and its penalty rules are extended (rebuild the effect with FlatModifier rules predicated on `origin:signature` -- **discover** how the system keys "attacks against X" (`target:effect:` / `target:mark` roll options); fall back to a `gmNote` for the extension if it cannot be expressed, and say so); the GM can edit the list from the effect. Duration 1 day, excluded from the turn-end lapse.
- **Errors:** a malformed table entry is disabled by the fixture-hash rule and reported by the audit; hooks and executors never throw into the combat turn; every per-target failure is logged and the rest continue.
- **Audit/ratchet:** the four abilities become `auto` in the slice fixture; counts and the ratchet constants in the audit tests move up (monotonic).
- **Out of scope:** afflictions (#1103), area forced movement / zone-plus-save abilities (#1104), random spell-casting outcomes (#1105), sustained spells handled elsewhere.
- **Architecture impact:** new modules `scripts/npc-sustained-abilities.mjs` and `scripts/sustained-effects.mjs`, imported by `npc-ability-parse.mjs`/`dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.27 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A psychopomp in the Haunting Melody area is never affected, a mindless undead is, and a creature that succeeded is skipped for 24 hours (Task 2 tests).
- Soul Scream escalation is per target: a second failure raises that creature to Stupefied 2, a critical failure by 2, never above 4, and another creature's value is unaffected (Task 2 test).
- Sustaining with no affected enemies left, after the 6-round cap, or after the source died is not offered or does nothing (Task 3 tests); not Sustaining lets the effects lapse at the source's turn end.
- A compelled creature with no path to the source takes no action instead of stalling the turn, and an attack on it ends the compulsion (Task 4 tests).
- Mark Target outlasts the turn-end lapse (1 day), Dismiss removes it, and more than 5 trusted allies are refused (Task 5 tests).

---

### Task 1: The reviewed table and descriptor loader

**Files:**
- Create: `scripts/npc-sustained-abilities.mjs`
- Modify: `scripts/npc-ability-parse.mjs` (consult `findSustainedAbility(item, plainText, saveType)` next to the #935 override lookup ~line 1042; the descriptor passes `sustain`/`targeting`/`escalation`/`compulsion` through; **if #1097's `findAuraLinkedAbility` has merged, call both through one small `findReviewedDescriptor` helper rather than two copies**)
- Test: `tests/npc-sustained-abilities.test.mjs` (new), `tests/npc-ability-parse*.test.mjs` (extend), the slice-fixture audit test (`grep -ln npc-save-ability-slice tests`)

**Interfaces:**
- `SUSTAINED_ABILITIES` (frozen), `findSustainedAbility(item, plainText, saveType) -> descriptor | null` (fresh clone; same contract as `findNpcAbilityOverride`).

- [x] **Step 1: Write failing tests**: each of the four entries matches its real fixture item and returns the descriptor fields from Global Constraints; a changed `verifiedText` disables it (back to `reportOnly`); callers cannot mutate the table; a near-miss item stays `reportOnly`; the four fixture rows' expectation becomes `auto`.
- [x] **Step 2: Run** `npx vitest run tests/npc-sustained-abilities.test.mjs tests/npc-ability-parse*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (hand-write the entries against the fixture texts).
- [x] **Step 4: Run** `npx vitest run tests/npc-sustained-abilities.test.mjs tests/npc-ability*.test.mjs tests/npc-save*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1102: reviewed table of sustained save abilities"
```

---

### Task 2: Targeting, application and escalation

**Files:**
- Create: `scripts/sustained-effects.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcAbilityCandidate`: targeting filter, `actorNextTurnEnd` duration, effect flags, escalation, the `sustaining` source flag)
- Test: `tests/sustained-effects.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (extend)

**Interfaces:**
- `filterTargets(creatures, targeting, { hasImmunity }) -> creatures` (pure: include/exclude types and traits, `affectsMindless`), `escalate({ current, degree, escalation }) -> number | null` (null when the degree adds nothing), `recordSustaining(actor, abilitySlug, entry) -> Promise`, `sustainFlags({ sourceTokenId, abilitySlug, maxRounds }) -> object`.

- [x] **Step 1: Write failing tests**: targeting matrix (psychopomp dropped, mindless undead kept, aberration dropped for Soul Scream, immune target skipped); escalation (none -> 1, 1 -> 2 on failure, +2 on critical failure, cap 4, success -> 1-round form not escalated, independent per target); executor with stubbed degrees: effect created with `actorNextTurnEnd` expiry, source/target flags and the `sustaining` entry written; critical success applies the 24 h immunity window; **regression**: abilities without `sustain` unchanged.
- [x] **Step 2: Run** `npx vitest run tests/sustained-effects.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/sustained-effects.test.mjs tests/dungeon-combat*.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1102: sustainable save effects with targeting rules and escalation"
```

---

### Task 3: The Sustain candidate, refresh, cap and lapse

**Files:**
- Modify: `scripts/sustained-effects.mjs` (`buildSustainCandidates`, `executeSustain`, `lapseForSource`), `scripts/dungeon-combat.mjs` (candidate list, execute branch, source-death/turn-end/`deleteToken` lapse wiring, combat-end clearing of the `sustaining` flag)
- Test: `tests/sustained-sustain.test.mjs` (new)

**Interfaces:**
- `buildSustainCandidates(actor, combat) -> candidate[]`, `executeSustain(combatant, candidate, deps) -> Promise<{ performed, text, refreshed, dropped }>`, `lapseForSource(sourceTokenId, scene) -> Promise<number>` (removes the effects, returns the count).

- [x] **Step 1: Write failing tests**: candidate offered with a live entry and an affected enemy, not offered with no entry, no affected enemy (all allies or dead), cap reached; scoring rises with more affected enemies; execute refreshes every live target (expiry moves to the source's next turn end), increments `roundsSustained`, re-applies `repeatsWithoutSave` effects with no roll (Soul Scream stays at its escalated value), drops dead/out-of-area targets and survives one failing refresh; at the cap the entry is gone; source death/unconscious/deleted token removes every effect; not sustaining leaves the effects to expire naturally; combat end clears the flag.
- [x] **Step 2: Run** `npx vitest run tests/sustained-sustain.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/sustained*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1102: Sustain candidate with refresh, round cap and lapse on source loss"
```

---

### Task 4: Compelled movement

**Files:**
- Modify: `scripts/sustained-effects.mjs` (`compulsionOf(actor)`, `compelledCandidates`, `endCompulsionOnAttack`, `compulsionRangeEnds`), `scripts/dungeon-combat.mjs` (candidate narrowing beside `restrictCandidates`; the attack hook; human reminder at turn start), `scripts/save-outcome-hooks.mjs` (turn-start reminder for human targets)
- Test: `tests/sustained-compulsion.test.mjs` (new)

**Interfaces:**
- `compulsionOf(actor) -> { sourceTokenId, kind, stayWithin } | null`, `compelledCandidates(candidates, combatant, combat, deps) -> candidate[]` (replaces the list with one Stride-toward candidate or `endTurn`), `endCompulsionOnAttack(message|event, deps)`, `compulsionRangeEnds({ distanceFeet, stayWithin }) -> boolean`.

- [x] **Step 1: Write failing tests**: an AI target strides toward the source (stubbed `stepToward`), stands still when adjacent, reports "can't reach" with no path and takes no action; an attack on the creature deletes the compulsion effect (and an attack on someone else does not); Hypnosis range-end rule ends it for a creature that cannot end its turn within 30 ft; only critical-failure Haunting Melody victims are compelled (a plain failure is just Fascinated); a human-driven target gets a whisper and no narrowing; **regression**: the #987 escape-save narrowing still wins when both apply.
- [x] **Step 2: Run** `npx vitest run tests/sustained-compulsion.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (run the attack-hook discovery from Global Constraints).
- [x] **Step 4: Run** `npx vitest run tests/sustained*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1102: compelled movement for fascinated targets"
```

---

### Task 5: Mark Target riders (Dismiss, trusted allies, 1-day duration)

**Files:**
- Modify: `scripts/sustained-effects.mjs` (`designateAllies`, `shouldDismissMark`, `executeDismissMark`), `scripts/dungeon-combat.mjs` (the Mark Target effect build: 1-day, no turn-end lapse; Dismiss candidate; Sustain-time ally designation), `scripts/module.mjs` (GM action)
- Test: `tests/sustained-mark-target.test.mjs` (new)

**Interfaces:**
- `designateAllies({ source, combat, max = 5, existing }) -> tokenId[]` (allies in view, nearest first, excluding the source, deduplicated, capped), `shouldDismissMark(source, effect, combat) -> boolean`, `executeDismissMark(combatant, candidate, deps)`, `extendMarkEffect(effect, trustedAllies) -> Promise` (rebuilds the penalty rules per Global Constraints, or adds a `gmNote` if inexpressible).

- [x] **Step 1: Write failing tests**: Mark Target effect has a 1-day duration and is not removed by the turn-end lapse or by `lapseForSource` unless the source dies; Sustain designates up to 5 allies nearest first and refuses a sixth; the penalty rules extend to the designated allies' attacks/effects; Dismiss removes the mark (AI candidate when `shouldDismissMark`, GM action always); GM can edit `trustedAllies`.
- [x] **Step 2: Run** `npx vitest run tests/sustained-mark-target.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/sustained*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1102: Mark Target dismissal, trusted allies and day-long duration"
```

---

### Task 6: Audit counts, docs and version

**Files:**
- Modify: the save-ability audit test/ratchet constants, `docs/architecture.md`, `module.json`

- [x] **Step 1:** Raise the audit counts/ratchet constants for the four new `auto` abilities.
- [x] **Step 2:** Run the `update-architecture-docs` skill (new modules and the `npc-ability-parse.mjs` import); add one sentence on sustained save abilities to the save-ability paragraph.
- [x] **Step 3:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s. (Not done by the worker: the dispatcher bumps at merge time, per the worker brief.)
- [x] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add docs/architecture.md module.json tests
git commit -m "#1102: audit counts, docs and version for sustained save effects"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A nosoi's Haunting Melody fascinates the affected creatures, a Sustain keeps them another round and skipping it lets them go; an irnakurse's Soul Scream escalates Stupefied across Sustains to the cap of 6 rounds; a lunar naga's Hypnosis compels an AI creature toward it and an attack ends it; a venator's mark is extended to allies and then dismissed.

## Self-review

- Spec coverage: target effects with source-turn expiry and flags (Task 2); targeting exceptions (Task 2); AI Sustain candidate with scoring, cap and lapse (Task 3); escalation (Task 2); compelled movement incl. Hypnosis range rule (Task 4); Dismiss and ally designation (Task 5); table/parser and ratchet (Tasks 1, 6); error handling in every task.
- Deviations (planning-time): the `sustaining` record lives on the source **actor** flags; expiry refresh may re-create the effect if the system does not allow extending it in place; Hypnosis's item drop falls back to a `gmNote` if no drop-item outcome exists; the Mark Target penalty extension to allies falls back to a `gmNote` if the system's target-keyed roll options cannot express it.
- Names consistent: `npc-sustained-abilities.mjs`, `SUSTAINED_ABILITIES`, `findSustainedAbility`, `sustained-effects.mjs`, `filterTargets`, `escalate`, `recordSustaining`, `sustainFlags`, `buildSustainCandidates`, `executeSustain`, `lapseForSource`, `compulsionOf`, `compelledCandidates`, `endCompulsionOnAttack`, `compulsionRangeEnds`, `designateAllies`, `shouldDismissMark`, `executeDismissMark`, `extendMarkEffect`, `sustaining`.
