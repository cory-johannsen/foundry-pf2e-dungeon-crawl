# Skill-Check-Trigger NPC Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Savage (five creatures, four texts) and Tear Flesh strike a creature they hold that critically fails an Escape; the eight luck, reroll and boost entries (Halfling Luck x2, Fate's Threads, Rewind Fate, Indispensable Savvy, Nanite Surge, Guidance Through Tales, Quick Lesson) are offered only where the check can really be changed before the table sees it, and each entry that cannot is off with its reason in the audit.

**Architecture:** The escape pair is two hash-pinned `counterStrike` overrides with a new `escapeCritFail` trigger, emitted from a chat-card handler for a critically failed Escape skill check (beside `handleSkillCheckForReactions`). The luck family is a new reviewed table (`data/npc-skill-reactions.json`, `scripts/npc-skill-reactions.mjs`) whose rows are pinned by hash and carry a gate verdict (`on` or `off` with a reason); the `on` rows run on the existing `Check.roll` wrapper (#1034/#1035): rerolls through its `rerollDecider`, pre-roll boosts through its GM `intercept` modifiers. Per-day limits spend the item's own `system.frequency`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-skill-check-trigger-reactions-design.md`; read with `docs/superpowers/plans/2026-12-12-reaction-interception-followups.md` (#1392) and `docs/superpowers/plans/2026-12-12-reactions-before-the-hit.md` (#1887).

## Global Constraints

- Hashes verified against the pf2e 8.7.2 packs (`descriptionHash`, `scripts/npc-prose-table.mjs`). Escape: Savage `16d859475a3952` (Barbtongued Wyvern, Bloom Wyvern; stinger), `1898de4b39047a` (Minognos-Ushad; stinger), `180ba67c3b8ed1` (Wyvern; "Grabbed or Restrained"; stinger), `049e55f869d466` (Bloodwing; stinger); Tear Flesh `198c6539078429` (Barnacle Ghoul; claw). Luck family: Halfling Luck `1bb5fb130c8e20` (Thiarvo the Quick) and `05fa03a20c3850` (Paga Nikohian), Fate's Threads `0b659166a16ea6` (Anadi Fateweaver, 3 per day), Rewind Fate `0b259ebc20f4d2` (Chained Norn), Indispensable Savvy `13a60f3572150a` (Gylou, 1 per day), Nanite Surge `03c5c97d523e06` (Android Infiltrator), Guidance Through Tales `1fd850772059d1` (Halfling Yarnspinner), Quick Lesson `1615d24ada464d` (Takulu Ot). Halfling Luck is 1 per day (Paga's text puts Frequency after the trigger and rerolls "the saving throw").
- No partial offers: an entry is `on` only if every roll kind its text names is reachable for the roller kinds the reactor can have; otherwise it is `off` for all and the reason is in the audit.
- A hash that does not match disables its entry. Both Savage and Tear Flesh are offered only when the failing creature is grabbed by the reactor itself.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1893, stays open"; no closing keyword even negated.

## Review Focus

- A critical failure on Escape offers the Strike only to a reactor that holds the failing creature; a plain failure, a success, a creature held by someone else and a reactor with its reaction spent do not (Task 1).
- The Wyvern's text also covers Restrained; the other three Savage texts and Tear Flesh cover Grabbed only (Task 1).
- Each reroll takes the new result (Rewind Fate takes the worse), is offered once per roll, spends one reaction and one use, and never fires on a roll it does not apply to: a success for Halfling Luck, a failure for Rewind Fate (Task 3).
- Uses never go below zero, survive a reload (they live on the item) and a spent entry is not offered (Tasks 2, 3).
- A boost applies only where its text gives it: Nanite Surge to the reactor's own check, Quick Lesson to an ally that can hear and be seen, never to an enemy (Task 4).
- The kill switch off (`reactionInterception`): nothing in this plan changes a roll (Tasks 3, 4).

## Planner findings

- **#1817's record is an expiry window, not a counter.** `npc-ability-immunity-record.mjs` stores a world-time expiry per source and slug; it cannot count "three per day". The spec's "per-day limits on #1817's counter" is replaced by the item's own `system.frequency` (`value` and `max`), which the vocabulary builders already read (`value > 0`) and `spell-intercept.mjs:200` already spends (`item.update({ "system.frequency.value": value - 1 })`). It persists on the item, so it survives a reload. The module does not reset it; the system's daily rest does.
- **The interception seams already exist; no new interception is built.** The `Check.roll` wrapper (`check-roll-install.mjs`, `check-roll-intercept.mjs`) runs on every client and offers two places: `rerollDecider` (all clients, held before the roll, judges the real first roll through `shouldReroll`, rolls twice and keeps `pick`; today for saves by the Cat's Luck family and for skill checks by Rewrite Fate) and the GM-only `intercept` (pre-roll `options`, `CHECK_ROLL_MODIFIERS`, cancel). Quiet rolls (`createMessage: false`) are never held. #1392 Task 2 decides whether a card the system already created can have its outcome edited; this plan does not depend on that being possible, and treats an entry that needs it (Guidance Through Tales) as off unless #1392 shipped a card-edit path for skill checks.
- **Roller kinds.** Every reactor here is an NPC, so its own and its allies' rolls are NPC rolls made on the GM client (AI-driven or hand-rolled by the GM). Only Rewind Fate ("a creature within 120 feet") can also fire on a player's roll, made on that player's client, where the `rerollDecider` runs but the GM-only `intercept` does not.
- **Expected gate verdicts** (the worker confirms each in Task 2 Step 1 and writes the verdict into the table; the plan's tests assert whatever the gate finds, and each `off` carries its reason): Halfling Luck x2, Fate's Threads: `on` (own or ally NPC roll, reroll decider). Rewind Fate: `on` only if the decider can also hold an attack roll (`context.type === "attack-roll"`), otherwise `off`. Nanite Surge, Quick Lesson: `on` if the GM-intercept modifier is honoured for the roll types named (skill check; skill check and attack roll). Indispensable Savvy: `off` unless the swap to the Deception modifier can be computed exactly at roll time for every later check of the skill. Guidance Through Tales: `off` unless a card-edit path exists (see above).
- **Overlap with #1888.** Task 1 needs the override table to pin by `descriptionHash`, which #1888's plan (Task 1) adds. Serialize: #1888 first; if it has not merged, Task 1 adds the identical optional `descriptionHash` field and #1888 reuses it.
- **Overlap with #1392 and #1887.** Task 3 and 4 add rows to the reroll decider and the GM intercept, which #1392 Task 2 also edits (`handleSaveRollForReactions` and the save hold). Serialize after #1392.
- **Left out** (reporter): the hazard reactions and the bison's Toss, as the spec says.

---

### Task 1: The Escape pair

**Files:**
- Modify: `scripts/npc-reaction-triggers.mjs` (`WIRED_TRIGGERS`), `scripts/npc-reaction-overrides.mjs` (five elements), `scripts/dungeon-combat.mjs` (new `collectEscapeCritFailOptions`, `handleEscapeCritFail`; `collectOtherTriggeredOptions` untouched), `scripts/module.mjs` (register the hook beside line 1477), `tests/fixtures/npc-other-reaction-audit.json` (regenerated in Task 5)
- Test: `tests/npc-reaction-triggers.test.mjs`, `tests/dungeon-combat-escape-crit-fail.test.mjs` (new)

**Interfaces:**
- Produces: `"escapeCritFail"` in `WIRED_TRIGGERS`; override elements (names `savage` as an array of four, `tear flesh` as one) each `{ descriptionHash, trigger: { kind: "escapeCritFail", params: { limb: "stinger" | "claw", conditions: ["grabbed"] | ["grabbed", "restrained"] } }, effect: { shape: "counterStrike", params: { limb, penalty: null, onHitRetroactivePenalty: null } } }`; `collectEscapeCritFailOptions(combat, roller, { outcome, action })` returning `[{ reactor, def, ctx }]` for each opposing, agent-controlled, not-defeated reactor with an unused reaction, line of sight, a derived `escapeCritFail` def, the roller among `currentGrabTargets(combat, reactor)` carrying one of the def's conditions, and a ready Strike with that limb in reach (`strikeReactionAt`); `handleEscapeCritFail(message)`, an active-GM `createChatMessage` handler for a `skill-check` card with `context.action === "escape"` and outcome `criticalFailure` that resolves the options through `resolveReactions` with `executeCounterStrikeReaction`; a hash pin for each override element (shared with #1888's `findReactionOverride` change).

- [x] **Step 1: Write the failing tests.** Triggers: each of the five texts classifies as executable `counterStrike` with `escapeCritFail` and its limb; a one-word-changed text does not. Collector: a critical failure on Escape by a creature the reactor holds offers the Strike; a failure, a success, a creature held by another grabber, a reactor with a spent reaction or with no ready limb Strike offer nothing; the Wyvern also offers for a Restrained creature and the other three Savage items do not. Handler: a non-escape skill check and a non-critical outcome are ignored; the reaction is spent once per round.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-reaction-triggers.test.mjs tests/dungeon-combat-escape-crit-fail.test.mjs` FAIL.
- [x] **Step 3: Implement** the trigger, the overrides, the collector and the handler, and register the hook.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1893): Savage and Tear Flesh on a critically failed Escape`.

---

### Task 2: The luck table and the gate verdicts

**Files:**
- Create: `data/npc-skill-reactions.json`, `data/schema/npc-skill-reactions.schema.json`, `scripts/npc-skill-reactions.mjs`
- Modify: `scripts/module.mjs` (load the table where `loadAllyAreaTable` and its siblings load)
- Test: `tests/npc-skill-reactions.test.mjs` (new)

**Interfaces:**
- Produces: table rows `{ key: "skill-reaction|<slug>", name, descriptionHash, kind: "ownReroll" | "allyReroll" | "worseReroll" | "ownBoost" | "allyBoost" | "skillSwap", rollTypes: string[], range: { feet, requires?: "sees" | "hears" } | null, perDay: number | null, status: "on" | "off", reason: string | null, reviewer, fixture: { name, descriptionHash } }` (an `off` row needs a `reason`; an `on` row has `reason: null`); `loadSkillReactionTable()`, `getSkillReactionTable()`, `setSkillReactionTable(rows)`, `skillReactionFor(item)` (name and hash match, returns null for a drifted text), `usesLeft(item): number` (the item's `system.frequency.value`, or Infinity with none), `spendUse(item): Promise<void>` (`item.update({ "system.frequency.value": Math.max(0, value - 1) })`).

- [x] **Step 1 (gate, one per row): decide `on` or `off`.** For each row, read the code path that would apply it and record the verdict and reason in the row and in this test file's header, citing line numbers: (a) Halfling Luck x2, Fate's Threads: confirm `existingRerollDecider` can be given a row for a skill check and a save rolled by an NPC through `Check.roll` on the GM client, including a module-rolled save (`isModuleRollingSave`, which today sets `collectOptions: () => []`: find what that path does for Cat's Luck and mirror it, or record the module-rolled path as the reason for `off`); (b) Rewind Fate: confirm an attack roll (`context.type === "attack-roll"`) and a player-client roll both reach `rerollDecider` and hold; (c) Nanite Surge and Quick Lesson: confirm `pushPreRollModifiers` applies to `skill-check` and `attack-roll` contexts and that a roll made on a player's client is not needed (reactors' rollers are NPCs); (d) Indispensable Savvy: confirm whether the swap can be an exact modifier at roll time; (e) Guidance Through Tales: confirm whether #1392 shipped a card-edit path for skill checks. Any row the gate cannot confirm is `off`.
- [x] **Step 2: Write the failing tests.** The table validates against the schema; every row's `fixture.descriptionHash` equals its item's real hash (from the real texts in a new fixture `tests/fixtures/npc-skill-reactions-slice.json`: one real item per distinct text, built by the scratchpad scan); `skillReactionFor` returns each row for its own item and null for a drifted text and for a Halfling Luck item of the other text; `on` rows have no reason and `off` rows have one; `usesLeft`/`spendUse` honour `max`, never go below zero and leave an item with no frequency alone.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-skill-reactions.test.mjs` FAIL.
- [x] **Step 4: Implement** the loader, the validator, the lookups and the two use helpers; write the eight rows with the Step 1 verdicts.
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1893): the luck-reaction table with per-row gate verdicts`.

---

### Task 3: Rerolls (Halfling Luck, Fate's Threads, Rewind Fate)

**Files:**
- Modify: `scripts/check-roll-intercept.mjs` (`existingRerollDecider`), `scripts/check-roll-install.mjs` (the live collector passed to `rerollDeciderFor`), `scripts/dungeon-combat.mjs` (a `collectSkillRerollOptions(combat, roller, event)`; the commit write on the GM client)
- Test: `tests/check-roll-intercept-skill-reroll.test.mjs` (new), `tests/dungeon-combat-skill-reroll.test.mjs` (new)

**Interfaces:**
- Consumes: Task 2's table, `usesLeft`, `spendUse`.
- Produces: `collectSkillRerollOptions(combat, roller, { type, slug, dc, options })` returning `[{ reactor, row, item }]` for each opposing or allied, agent-controlled, not-defeated reactor (by the row's `kind`) with an unused reaction, an `on` row, `usesLeft(item) > 0`, the range and line-of-sight the text names (Fate's Threads: an ally it can see within 30 feet; Rewind Fate: within 120 feet; Halfling Luck: the roller is the reactor); a decider row in `existingRerollDecider` that returns `{ reroll: true, pick, shouldReroll, onReroll, flags, describe }` with `pick` = the new result (Halfling Luck, Fate's Threads) or the worse of the two (Rewind Fate), `shouldReroll` = the real first roll failed (Halfling Luck), any (Fate's Threads) or would succeed (Rewind Fate), `onReroll` spending the reaction and one use, and a `flags.<module>.skillReroll` commit the active GM executes once (idempotent on `commitId`, as `saveRerollReaction` is).

- [x] **Step 1: Write the failing tests.** For each `on` row: the right reactor is chosen; the first roll judged by `shouldReroll` (a success does not reroll for Halfling Luck, a failure does not for Rewind Fate); the pick is the new result or the worse; one reaction and one use are spent; a spent entry, a defeated reactor, an out-of-range or unseen roller and a reactor without the item offer nothing; the commit is idempotent; a quiet roll is never held; the kill switch off changes nothing. For each `off` row a test asserts nothing is offered.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/check-roll-intercept-skill-reroll.test.mjs tests/dungeon-combat-skill-reroll.test.mjs` FAIL.
- [x] **Step 3: Implement** the collector, the decider rows and the commit.
- [x] **Step 4: Run to verify they pass,** then `npx vitest run tests/check-roll-intercept.test.mjs tests/check-roll-install.test.mjs` (`ls tests | grep check-roll`) PASS.
- [x] **Step 5: Commit** `feat(#1893): luck rerolls on skill checks and saves`.

---

### Task 4: Pre-roll boosts (Nanite Surge, Quick Lesson, and any other `on` row)

**Files:**
- Modify: `scripts/check-roll-install.mjs` (`gmIntercept`), `scripts/dungeon-combat.mjs` (`collectSkillBoostOptions`, `commitSkillBoost`)
- Test: `tests/dungeon-combat-skill-boost.test.mjs` (new)

**Interfaces:**
- Consumes: Task 2.
- Produces: `collectSkillBoostOptions(combat, roller, rollContext)` returning `[{ reactor, row, item }]`; `commitSkillBoost(combat, chosen, roller, check, context)` returning `{ penalty }` where `penalty` is the modifier descriptor `{ slug, label, modifier: 2, type: "status" | "circumstance" }` (the existing shape `commitSkillCheckReaction` returns, applied by `pushPreRollModifiers`), after spending the reaction and, for a row with a frequency, one use; Nanite Surge's linked glow effect (`Effect: Nanite Surge (Glow)`) is applied to the reactor through the self-effect path when the row's gate verdict says it can be applied exactly, otherwise the row is `off`; `gmIntercept` runs the boost collector after the AC-bonus and action-skill collectors for a roll those do not handle.

- [x] **Step 1: Write the failing tests.** Nanite Surge: the reactor's own skill check gets +2 status, once, only when its own check is about to be rolled; an ally's check does not. Quick Lesson: an ally the reactor can see and who can hear it gets +2 circumstance on a skill check or attack roll; an enemy, a deaf ally and an ally out of sight do not; one reaction per roll; a spent reaction offers nothing. `off` rows offer nothing.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-skill-boost.test.mjs` FAIL.
- [x] **Step 3: Implement** the collector, the commit and the intercept wiring.
- [x] **Step 4: Run to verify they pass,** then the neighbours (`tests/check-roll-intercept.test.mjs`, `tests/dungeon-combat-action-in-reach*.test.mjs`). PASS.
- [x] **Step 5: Commit** `feat(#1893): luck boosts before a skill check or attack roll`.

---

### Task 5: The audit, the ratchet and the version bump

**Files:**
- Modify: `tests/fixtures/npc-other-reaction-audit.json` (regenerated), `tests/npc-reaction-other-coverage.test.mjs` (count constants), `module.json` (`version`, `download`)
- Test: `tests/npc-reaction-other-coverage.test.mjs`, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixture** with the command named in that test's header. Confirm the diff moves the five Savage rows (four texts, five creatures) and Tear Flesh to offered, the `on` luck rows to offered, and leaves every `off` row not offered with its table reason in the row's note.
- [x] **Step 2: Update the count constants** to the regenerated values; add one assertion that every `off` row's reason is non-empty and appears in the audit.
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/npc-reaction-other-coverage.test.mjs tests/npc-reaction-triggers.test.mjs tests/dungeon-combat-escape-crit-fail.test.mjs tests/npc-skill-reactions.test.mjs tests/check-roll-intercept-skill-reroll.test.mjs tests/dungeon-combat-skill-reroll.test.mjs tests/dungeon-combat-skill-boost.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1893): skill-check-trigger reactions, audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1893, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** a new `scripts/npc-skill-reactions.mjs` imported by `dungeon-combat.mjs` and `module.mjs`: run `update-architecture-docs` in the same PR (the spec says "none expected"; the new file changes that).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a wyvern Strikes a held player that critically fails Escape; a Halfling Yarnspinner's or other `on` entry fires on a live roll; each `off` entry shows its reason in the audit.
- **Owner review points:** (1) the per-day limits use the item's own `system.frequency`, not #1817's record, which is an expiry window; (2) each `off` entry and its reason (the expected ones are Indispensable Savvy and Guidance Through Tales, and Rewind Fate if an attack roll cannot be held); (3) no entry is offered for only some of its roll kinds; (4) Nanite Surge's glow is applied only if it can be applied exactly; (5) the plan depends on #1888 (hash pin) and #1392 (serialize).
