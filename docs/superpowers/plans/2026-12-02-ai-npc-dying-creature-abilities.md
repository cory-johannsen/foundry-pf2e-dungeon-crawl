# Dying-Creature Abilities (Drain Soul, Trap Soul) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The soul eater's **Drain Soul** (adjacent Dying creature: Will DC 25, Doomed by degree, unrestorable death, soul returns if the soul eater is slain nearby) and the demilich's **Trap Soul** (visible Dying creature up to level 17: Fortitude save, Drained 2 or the soul is trapped and the body turns to dust) become AI-usable, including against dying player characters as the owner decided (RAW, stakes announced).

**Architecture:** Same `npcSelf` pipeline and #982 corpse records. New pure recognizer `scripts/npc-dying-abilities.mjs` (families `dyingDrain`, `dyingTrap`), one vocabulary entry per eligible dying target, executors `applyNpcDrainSoul` / `applyNpcTrapSoul` in `dungeon-combat.mjs`, a soul-return hook at the defeat seam (`applyDefeatIfReducedToZero`), and flags on the target / soul eater / demilich for the consequences.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT + PF2e conditions (`dying`, `doomed`, `drained`, `unconscious`), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-dying-creature-abilities-design.md`

## Global Constraints

- **Texts (fixture `tests/fixtures/npc-corpse-audit.json`: Drain Soul line ~90, Trap Soul lines ~186-187):**
  - Drain Soul (3 actions, `death divine manipulate`): Requirements "The soul eater is adjacent to a @UUID[...Dying] creature"; Effect: the creature attempts `@Check[will|dc:25]`; a creature that dies as a result "can't be restored to life except by a spell or ritual of 8th rank or higher"; soul return when the soul eater is slain within **100 feet** of the corpse and the creature has been dead **no longer than 1 minute** (restored to life, Unconscious and dying 1, no longer Doomed); degrees: Critical Success unaffected; Success Doomed 1 (or +1 if already doomed); Failure "as success, but Doomed 2"; Critical Failure "as success, but Doomed 3" -> Doomed raised by 1/2/3 (spec).
  - Trap Soul (1 action, frequency once per day **per gem**, ten gems, DC 38 / 43 per creature): the dying creature attempts `@Check[fortitude|dc:N]`; success -> it doesn't die and is **Drained 2**; critical success -> unaffected; failure/critical failure -> its soul is trapped, it dies and the body turns to dust (gems hold creatures up to **level 17**).
  - The recognizer reads **numbers from the text** (DC, save, window, feet, drained value, level cap, gem count -> `ten`), closed structure, all-or-nothing; any other sentence -> `null`; a changed compendium text disables the definition (edited-row tests).
- **Frequency:** Trap Soul's item frequency is `{ max: 1, per: "day" }`, which would block the whole ability after one use; for `dyingTrap` the generic frequency gate must be bypassed (the recognized descriptor reports `frequency: null`) and gems are tracked on the demilich actor in `flags.pf2e-dungeon-crawl.trapSoulGems = { used: n, max: 10 }` (reset by the existing daily-reset path if one exists for flags; otherwise `used` is stored with `resetAt = worldTime + 86400` and treated as 0 once past it). Offered only while `used < max`.
- **Owner decision (recorded on #1064):** dying player characters are legal targets for both abilities, in GM and GM-less runs. The module's existing rule that the AI skips downed PCs (#410, `isDownedCharacter` / `combatantOpponents` minus downed) must **not** apply to these two abilities: targets are enumerated directly from `combat.combatants` (non-defeated, token present, `dying` value > 0, any side -- the spec makes no side preference; the summary tags `(ally)` / `(enemy)` / `(party member)`), excluding the actor itself. Requirement "adjacent" (Drain Soul) = within one square (Chebyshev, edge to edge); Trap Soul = detectable/visible (`hasLineOfSight`) and `level <= 17`. An optional GM confirmation is #1188 (not built).
- **Stakes text (deterministic, in the summary and the public announcement):** Drain Soul: "raises Doomed (death risk) and may cause an unrestorable death"; Trap Soul: "traps the soul; body turns to dust (Fort DC 38)". Ranking: higher `dying` value first, a present `doomed` condition breaks ties, no preference by side; cap 3 entries per ability.
- **Drain Soul execution:** re-check the target is still dying (healed -> `{ performed: false }`, nothing spent); `rollNpcAbilitySave(bearer, target, item, { save: "will", dc, traits: [...], rollOptions: [] })`; raise Doomed by degree through `target.actor.increaseCondition("doomed")` called N times (cap at the system's maximum 4; stacking = repeated increase); detect death-by-doomed (PF2e kills a dying creature whose dying value reaches `4 - doomed`; **discover** in the installed system whether raising Doomed itself converts to death or only the next dying increase does, and by which hook/condition `dead` appears -- record the finding in a code comment and read the actor's dead state after the increases, waiting for the system's own update via the existing defeat seam for NPCs); if the target died, write `flags.pf2e-dungeon-crawl.soulDrained = { by: <soul eater combatant id>, byUuid, atWorldTime, restrictRank: 8 }` on the target's token and actor (and into the corpse record for NPCs), announce publicly (names the creature and the 8th-rank restriction) and whisper the GM the same. Doomed application failure: GM told, save still reported.
- **Soul return:** at the soul eater's defeat seam (`applyDefeatIfReducedToZero` after the NPC is defeated, same place as `clearHeldBrain`): for every token/actor on the scene whose `soulDrained.by` matches that combatant, with `now - diedAtWorldTime <= 60` and within 100 ft of the soul eater's position (distance measured to the **creature's body position**, the token's), restore it: remove the dead state (**discover** the correct PF2e operation for a dead PC: remove the `dead` status effect/defeated flag and set HP to 0 -> dying 1; for an NPC `toggleDefeated`), set `unconscious` and `dying 1`, remove `doomed`, clear the flag, announce. A looted/moved/removed token is skipped. Evaluated once per defeat (guard flag on the soul eater).
- **Trap Soul execution:** re-check target; consume a gem (`used + 1`) before rolling; `rollNpcAbilitySave(..., { save: "fortitude", dc })`; critical success none; success `increaseCondition("drained")` twice (Drained 2); failure/critical failure: the creature dies (for a PC apply the system's death: set `dying` to its max / mark dead per the same discovery as Drain Soul; for an NPC defeat via `applyDefeatIfReducedToZero` after setting HP 0), write `flags.pf2e-dungeon-crawl.soulTrapped = [{ name, level, uuid, atWorldTime }]` on the demilich (appended; for the future Devour a Soul), remove the token ("the body swiftly turns to dust": delete the token document, after posting the announcement), public announcement + GM whisper.
- **Reporting:** result `{ performed, text, tone, ability, target, degree, doomed|drained|trapped }` through the existing npcSelf result path.
- **Out of scope:** GM confirmation (#1188), Devour a Soul, Seize Soul as a general spell, raising a drained creature.
- **Architecture impact:** one new module `scripts/npc-dying-abilities.mjs` (imported by `npc-self-parse.mjs`); run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.17 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A dying **player character** adjacent to the soul eater is offered Drain Soul (the #410 downed-PC filter must not hide it), while a conscious creature, a defeated one and a non-adjacent dying one are not (Task 2 test).
- A target healed (no longer dying) between choice and execution aborts with nothing spent, no gem used and no save rolled (Task 3/5 test).
- Doomed stacking: success on a creature already Doomed 1 ends at Doomed 2; critical failure never exceeds the system maximum (Task 3 test).
- A soul return must not fire for a creature dead 61 seconds, farther than 100 ft, drained by a different soul eater, or with a removed token (Task 4 test).
- The tenth gem works and the eleventh is not offered; the daily reset restores them (Task 5 test).

---

### Task 1: Recognition and the frequency bypass

**Files:**
- Create: `scripts/npc-dying-abilities.mjs`, `tests/fixtures/npc-dying-abilities-slice.json`
- Modify: `scripts/npc-self-parse.mjs` (call site before the corpse-word screens ~lines 109/188/311; report `frequency: null` for `dyingTrap`), `tests/npc-corpse-coverage.test.mjs` (remove `Drain Soul`, `Trap Soul` from the "never offered" list at line ~31 and add them to the ratchet)
- Test: `tests/npc-dying-abilities.test.mjs` (new)

**Interfaces:**
- `recognizeDyingAbility(item, helpers) -> { family: "dyingDrain", params: { save: "will", dc, adjacentFeet: 5, doomedByDegree: { criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 }, restrictRank: 8, soulReturn: { feet: 100, seconds: 60 } } } | { family: "dyingTrap", params: { save: "fortitude", dc, drained: 2, levelCap: 17, gems: 10 } } | null`, helpers injected (no import cycle). Requirements for Drain Soul are modeled by the family itself (adjacent dying creature), not by the #934 requirement grammar; `parseSelfAbility` returns `requirements: []` for these families.
- `describeNpcSelfAbility` for both families (with `targetName`, `side`, `stakes`).
- Fixture: the Drain Soul row and the Trap Soul rows (DC 38 and DC 43) copied from the audit file.

- [x] **Step 1: Write failing tests**: each fixture row parses with its own DC; edited rows (extra sentence, `Doomed 4` degree, a different window, level cap 18 text, a missing "turns to dust" sentence) -> `null`; Trap Soul reports `frequency: null`; the coverage test updated.
- [x] **Step 2: Run** `npx vitest run tests/npc-dying-abilities.test.mjs tests/npc-corpse-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the recognizer and wiring.
- [x] **Step 4: Run** `npx vitest run tests/npc-dying-abilities.test.mjs tests/npc-corpse*.test.mjs tests/npc-self-parse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-dying-abilities.mjs scripts/npc-self-parse.mjs tests
git commit -m "#1064: recognize Drain Soul and Trap Soul"
```

---

### Task 2: Vocabulary: dying targets, stakes, gems

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (npcSelf builder: new branch for the two families; exported `resolveDyingTargets`), `scripts/agent-candidates.mjs` (rank by dying/doomed; carry `stakes`)
- Test: `tests/dungeon-combat-npc-dying-vocabulary.test.mjs` (new; model on #982's corpse vocabulary tests)

**Interfaces:**
- `resolveDyingTargets(combat, combatant, descriptor) -> [{ combatant, dying, doomed, side }]` per Global Constraints (adjacent for `dyingDrain`, visible and `level <= levelCap` for `dyingTrap`), ranked and capped at 3.
- Entry: `{ family, targetId, affectedIds: [targetId], summary, stakes }`; `buildNpcSelfVocabulary` passes `stakes` through.
- Trap Soul requires `readTrapSoulGems(actor).used < max` (helper in `npc-dying-abilities.mjs`, with the daily reset).

- [x] **Step 1: Write failing tests**: the Review Focus visibility cases (PC dying adjacent offered; conscious, defeated, non-adjacent not; the actor itself not); Trap Soul level 17 ok / 18 not, no LOS not, tenth gem ok / eleventh not, reset after 86400 s; ranking by dying value then doomed; side tags in summaries; stakes strings exact.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-dying-vocabulary.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat-npc-*.test.mjs tests/agent-candidates*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1064: offer Drain Soul and Trap Soul against dying creatures"
```

---

### Task 3: Drain Soul executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcSelfCandidate` dispatch ~line 15167; `applyNpcDrainSoul`; the doomed helper `raiseDoomed(actor, by)`)
- Test: `tests/dungeon-combat-npc-drain-soul.test.mjs` (new)

**Interfaces:**
- `raiseDoomed(actor, by, { max = 4 } = {}) -> Promise<number>` returns the new doomed value (repeated `increaseCondition("doomed")`, stops at `max`; errors propagate to the caller's GM note).
- `applyNpcDrainSoul(combat, combatant, item, descriptor, candidate)`: per Global Constraints; result includes `degree`, `doomed`, `died`, and a public announcement naming the creature, the degree and the stakes.

- [ ] **Step 1: Write failing tests** (mocked Foundry): each degree raises Doomed by 0/1/2/3; stacking from Doomed 1; cap at 4; stale target -> `performed: false` with no save; death detected -> `soulDrained` flags written (token and actor) with `restrictRank: 8`, public line and GM whisper; no death -> no flags; `increaseCondition` rejection -> GM note and the save still reported.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-drain-soul.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (including the death-detection discovery from Global Constraints).
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1064: Drain Soul executor with Doomed by degree and the death flag"
```

---

### Task 4: Soul return at the soul eater's defeat

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyDefeatIfReducedToZero` NPC branch next to `clearHeldBrain`; new `returnDrainedSouls(combat, soulEater)`), `scripts/npc-dying-abilities.mjs` (pure `soulReturnCandidates(records, soulEaterId, soulEaterPos, now, params) -> record[]`)
- Test: `tests/npc-dying-abilities.test.mjs` (pure part), `tests/dungeon-combat-npc-soul-return.test.mjs` (new)

**Interfaces:**
- `returnDrainedSouls(combat, soulEater)`: guard flag `soulReturnDone` on the soul eater's actor; for each candidate token restore per Global Constraints; each restoration is try/catch isolated; announcement per creature.

- [ ] **Step 1: Write failing tests**: pure filter (60 s ok, 61 s not, 100 ft ok, 101 ft not, other soul eater's victim not, no flag not); executor: PC restored to unconscious + dying 1 with Doomed removed and the flag cleared; NPC restored via `toggleDefeated`; removed/looted token skipped without failing the others; the guard prevents a second pass.
- [ ] **Step 2: Run** `npx vitest run tests/npc-dying-abilities.test.mjs tests/dungeon-combat-npc-soul-return.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (restore operation per the discovery).
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1064: souls return when the soul eater is slain nearby"
```

---

### Task 5: Trap Soul executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcTrapSoul`, dispatch), `scripts/npc-dying-abilities.mjs` (`readTrapSoulGems`, `useTrapSoulGem`)
- Test: `tests/dungeon-combat-npc-trap-soul.test.mjs` (new)

**Interfaces:**
- `applyNpcTrapSoul(combat, combatant, item, descriptor, candidate)`: per Global Constraints; the token is deleted only after the announcement posts; `soulTrapped` appended on the demilich; the gem is consumed before the save.

- [ ] **Step 1: Write failing tests**: critical success (no effect, gem still consumed), success (Drained 2, creature alive, token kept), failure and critical failure (dies, token deleted, `soulTrapped` entry written, announcement + GM whisper); stale target aborts with no gem used; gem arithmetic and reset; a thrown token delete is reported and the entry is still written.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-trap-soul.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1064: Trap Soul executor with gems, Drained 2 and the soul record"
```

---

### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new module `npc-dying-abilities.mjs`); add one sentence on the dying-creature abilities and the owner decision on PCs.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1064: docs and version for dying-creature abilities"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). **This feature can permanently kill a player character: test with a disposable PC or a copy of the world.** A soul eater next to a dying PC offers Drain Soul with the stakes text; the Will save is rolled and Doomed rises on the sheet by degree; if the PC dies, the chat and GM whisper name the 8th-rank restriction; slaying the soul eater within 100 ft and a minute restores the PC to Unconscious and dying 1 without Doomed. A demilich with a dying NPC in view traps its soul: Fortitude save, Drained 2 on a success, token removed on a failure, gem count advances.

## Self-review

- Spec coverage: dying-state targeting for PCs and NPCs with stakes and ranking (Task 2); Drain Soul degrees, stacking, death flag, announcements (Task 3); soul return rules (Task 4); Trap Soul save outcomes, Drained 2, soul record, token removal, gems (Task 5); error handling (stale target, application failure, looted token) in Tasks 3-5; fixtures and changed-text disabling (Task 1).
- Deviations (planning-time): Trap Soul's frequency gate is bypassed and gems are tracked on a flag (the generic gate would allow only one use); the downed-PC filter (#410) is explicitly bypassed for these abilities; the death/restore operations for PCs depend on what the installed system does and are discovered in Tasks 3-4 (findings recorded in code comments and on the issue).
- Names consistent: `dyingDrain`, `dyingTrap`, `resolveDyingTargets`, `raiseDoomed`, `applyNpcDrainSoul`, `applyNpcTrapSoul`, `returnDrainedSouls`, `soulReturnCandidates`, `soulDrained`, `soulTrapped`, `trapSoulGems`, `readTrapSoulGems`, `useTrapSoulGem`.
