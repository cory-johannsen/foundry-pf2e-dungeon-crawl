# Unveil Secret Reveal Reaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unveil Secret (the four Whisper Dragon rows) becomes `auto`: a failed Will save gives Frightened 1 that cannot be reduced for 1 minute or until the dragon reveals the secret, plus a module "Unveil Secret" effect; while it lives, the dragon can spend its reaction when the affected creature attempts a check to make that creature roll twice and take the lower result (misfortune), which ends the effect.

**Architecture:** A #935 override entry using a new reviewed outcome effect `unveilSecret` (applies Frightened 1 via the normal condition path and creates the marker effect). A new `scripts/unveil-secret.mjs` holds the pure rules (lock decision, reveal policy) and the Foundry-facing handlers (`preUpdateItem`/`preDeleteItem` lock, marker bookkeeping). The reveal rides the existing `Check.roll` wrapper: `rerollDeciderFor` (`scripts/check-roll-intercept.mjs` ~line 296) gains an optional `unveilSecret` collaborator (the way `rewriteFate` was added in #1117), wired in `scripts/check-roll-install.mjs` `liveRerollDecider`. The held-roll machinery (`rollWithReaction`, `pick`, `describe`, `flags`) already rolls twice and keeps one; the reveal supplies `pick = lower`.

**Tech Stack:** Node ESM, vitest, Foundry v14 / pf2e 8.5.

**Spec:** `docs/superpowers/specs/2026-12-04-unveil-secret-reveal-reaction-design.md`

## Global Constraints

- Entry: `name: "Unveil Secret"`, `save: "will"`; DC from each item (30 or 37). **Read the real item text of all four rows** (`tests/fixtures/npc-save-ability-slice.json` ~line 6123+) and copy `verifiedText` verbatim ("learning something the creature would find embarrassing or shameful unless they succeed", "can't reduce their frightened condition for 1 minute or until the dragon reveals the secret", the reaction sentence incl. "misfortune effect"). One entry if the texts share the strings. Two actions, within 60 ft: the parser yields the shape; if the reviewed shape is needed (`rangeFeet: 60`), supply it.
- Degrees: critical success and success `none`; failure and critical failure (a critical failure is a failure) `effects: [{ kind: "unveilSecret", durationSeconds: 60 }]` plus `conditions: [{ slug: "frightened", value: 1, durationSeconds: 60 }]`. Add the kind to the grammar header comment and `describeOutcomeEffect`.
- Marker effect "Unveil Secret" on the target (created with `createTimedEffectFromRules`, `scripts/save-outcome-effects.mjs` ~line 46): 60 s, `description` explains the lock and the dragon's reveal, flags `flags.pf2e-dungeon-crawl.unveilSecret = { sourceTokenId, sourceActorUuid, sourceCombatantId, lockedCondition: "frightened" }`. Agent-tagged (`hasAgentFlags`) so combat end cleans it. A second Unveil Secret from the same dragon on the same target replaces the first (delete the old marker first).
- Lock (`shouldBlockFrightenedChange({ item, changes, markerExists }) -> boolean`, pure): a `preUpdateItem` handler on the target actor's `frightened` condition item returns `false` (cancels the update) when a live marker names `frightened` on that actor and the update lowers `system.value.value` (new < old). Raising is allowed. A `preDeleteItem` for the `frightened` condition is the other way PF2e reduces it to zero: **discover how pf2e 8.5.0's end-of-turn reduction and `decreaseCondition` actually modify/delete the item** and block exactly those paths while the lock is live; if a plain deletion (a counteract or a GM removing the condition) cannot be told apart from the end-of-turn reduction, block the deletion only when it is NOT done by a GM user and say so in the PR (planner decision; the spec only promises that other removal means like counteract are not blocked, so record any collateral and the GM's escape hatch: deleting the marker effect lifts the lock). Handlers run on every client (they only read replicated data) and register once in `scripts/module.mjs`.
- Reveal reaction: `unveilSecret` collaborator = `{ isAi(combatant), policy(rollContext) -> boolean, prompt(dragon, target, rollContext) -> Promise<boolean>, spend(combat, dragonCombatant) -> Promise<void>, reactionAvailable(combat, dragonCombatant) -> boolean, end(marker) -> Promise<void> }`. Applicability: the roller is a combatant whose actor carries a live marker; the dragon combatant exists, is not defeated and `reactionAvailable` (uses `getReactionUsed`/`markReactionUsed`, `scripts/dungeon-combat.mjs` ~3194, #931). Any check type qualifies (`context.type`: attack-roll, saving-throw, skill-check, perception-check, ...). The dragon may not reveal on a roll that is itself a module quiet roll (`createMessage: false`, the wrapper already skips).
- AI policy (`scripts/unveil-secret.mjs` `aiRevealPolicy(rollContext) -> boolean`, pure): reveal on the creature's first attack roll or saving throw (`type` attack-roll or saving-throw) after the marker was created; hold on every other check type (skill, Perception, flat). "First" = the marker has not yet been revealed or held on such a roll; track `flags.pf2e-dungeon-crawl.unveilSecret.held = number` or simply reveal on the first qualifying roll since a hold on a non-qualifying roll does not consume it. A human-controlled (non-agent) dragon gets a Reveal/Hold prompt through `prompt` (a small dialog on the GM client; when the check rolls on a player client, relay the question to the active GM over the module's existing socket/relay pattern used by #1035's commit; **discover** it). The prompt is bounded by the wrapper's hold timeout (`saveRerollHoldMs()`, the decider promise is wrapped in `withTimeout`): a timeout counts as Hold. If a longer prompt window is needed, raise the hold for this decision only through the existing hold setting; do not add a new interception mechanism.
- Reveal result: `pick = lower of the two rolls` (ties keep the first); `describe` notes "Unveil Secret: the secret is revealed, rolled twice, the lower result applies (a / b -> c)"; `onReroll` spends the dragon's reaction via `markReactionUsed` (authoritative write relayed to the GM like #1035's `saveRerollReaction` flag: add a `flags.pf2e-dungeon-crawl.unveilSecretReveal` commit record and a GM-side commit handler next to `commitSaveReroll` in `scripts/reaction-intercept.mjs`, idempotent by `commitId`), and ends the marker effect (lifting the lock). Hold or timeout: one normal roll, nothing spent, effect unchanged. A roll that already has another reroll decision (Cat's Luck, Shift Fate, Distracting Frolic, Rewrite Fate) does not also reveal (one held decision per roll; planner decision, the existing choice wins).
- Where the wrapper is not installed (unverified PF2e version): the ability still applies Frightened 1 and the marker; the controller gets a chat note "reveal by hand (roll twice, take the lower)" (spec item 7).
- Expiry: the marker's 60 s duration ends the lock; the lock handler must tolerate an expired or deleted marker.
- Non-goals: a new check-interception mechanism; blocking non-reduction removal of Frightened beyond the lock paths above. Existing #1034/#1035/#1117 tests pass unchanged.
- #935 audit: the four Unveil Secret rows (`unparsedInline` -> `auto`/`override`) and the summary entry move; **regenerate** `tests/fixtures/npc-save-ability-audit.json` the way #1097/#1607 did (find the generator in the audit test), review that only these rows and counters move, and move the ratchet constants.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: new file `scripts/unveil-secret.mjs` imported from `module.mjs`, `check-roll-install.mjs` and `reaction-intercept.mjs`: run `update-architecture-docs` in the same PR (Task 3). Deployment impact: none (`scripts/`, `lang/`, tests only).

## Review Focus

- A reduction of Frightened is blocked while the marker lives, raising is allowed, and reductions work again after the marker ends (Task 1 tests).
- Reveal rolls twice and keeps the LOWER, spends exactly one dragon reaction, and ends the marker; a dragon with no reaction cannot reveal (Task 2 tests).
- Hold, timeout and "another reroll decision already chosen" all leave one normal roll and the marker intact (Task 2 tests).
- The AI dragon reveals on the first attack roll or save and holds on Perception/skill checks (Task 1 test).
- A roll made on a player client commits the reaction through the GM relay and never double-spends it (Task 2 test).

---

### Task 1: Pure rules, marker and lock

**Files:**
- Create: `scripts/unveil-secret.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (`unveilSecret` kind, header comment, `describeOutcomeEffect`), `scripts/module.mjs` (register the lock hooks)
- Test: `tests/unveil-secret.test.mjs` (new), `tests/save-outcome-unveil-secret.test.mjs` (new)

**Interfaces:**
- Produces: `shouldBlockFrightenedChange({ item, changes, markerLive, isGm }) -> boolean`; `aiRevealPolicy(rollContext) -> boolean`; `markerOf(actor) -> marker | null`; `applyUnveilSecret(ctx, effect) -> Promise<string>` (creates/replaces the marker); `handlePreUpdateItem(item, changes)` / `handlePreDeleteItem(item, options, userId)` returning `false` to cancel.

- [x] **Step 1: Write failing tests**: lowering a Frightened value with a live marker is blocked, raising is allowed, other conditions are untouched, no marker -> allowed, expired/deleted marker -> allowed; the deletion path behaves as decided in Global Constraints; `aiRevealPolicy` true for attack-roll and saving-throw, false for skill/perception/flat/unknown; `applyUnveilSecret` creates the 60 s marker with the source flags and replaces an earlier one from the same dragon; success/critical success create nothing; `describeOutcomeEffect` text.
- [x] **Step 2: Run** `npx vitest run tests/unveil-secret.test.mjs tests/save-outcome-unveil-secret.test.mjs tests/save-outcome*.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (run the pf2e end-of-turn-reduction discovery first and record the finding in the PR).
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1612: Unveil Secret marker, Frightened lock and AI reveal policy"`

### Task 2: The reveal through the Check.roll wrapper

**Files:**
- Modify: `scripts/check-roll-intercept.mjs` (`rerollDeciderFor` gains the optional `unveilSecret` collaborator and a `unveilSecretDecision` helper), `scripts/check-roll-install.mjs` (`liveUnveilSecret()` and pass-through in `liveRerollDecider`), `scripts/reaction-intercept.mjs` (GM-side commit for the reveal, idempotent), `scripts/unveil-secret.mjs` (the prompt and relay helpers)
- Test: `tests/check-roll-intercept.test.mjs` (extend), `tests/unveil-secret-reveal.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 helpers and `getReactionUsed`/`markReactionUsed`.
- Produces: `unveilSecretDecision(combat, roller, check, context, collab, randomId) -> decision | null` returning `{ reroll: true, pick: lower, onReroll, flags, describe }` per the wrapper contract; the `rerollDeciderFor` option `unveilSecret`.

- [x] **Step 1: Write failing tests**: a check by an affected creature with the AI dragon policy true returns a decision whose `pick` returns the lower roll (second lower -> second, first lower or tie -> first); `onReroll` spends the dragon's reaction and the marker is ended after posting; policy false (Perception) -> null; no reaction available -> null; no marker -> null; human dragon with the prompt answering Hold or timing out -> null and nothing spent; Reveal -> decision; another reroll option already chosen -> reveal not offered; player-client roll: the decision carries the commit flag and the GM-side commit handler spends the reaction once (idempotent on repeat); wrapper not installed path: the chat note is posted on application (Task 1 integration); existing #1034/#1035/#1117 tests unchanged.
- [x] **Step 2: Run** `npx vitest run tests/check-roll-intercept.test.mjs tests/unveil-secret-reveal.test.mjs tests/reaction-intercept*.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (discover the GM relay used by #1035's `commitSaveReroll` and reuse it).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/check-roll*.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1612: reveal reaction through the Check.roll wrapper"`

### Task 3: The entry, docs and audit

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs` (entry), `lang/en.json` (prompt and notes), `tests/fixtures/npc-save-ability-audit.json` (regenerated), `tests/fixtures/npc-save-ability-slice.json`, `docs/architecture.md`, `module.json`
- Test: `tests/npc-ability-overrides.test.mjs`, `tests/dungeon-combat-npc-save-outcomes.test.mjs`, the audit test

**Interfaces:** Consumes Tasks 1 and 2.

- [ ] **Step 1: Write failing tests**: all four rows (real texts) resolve to `mode: "auto"`, `family: "override"`, each with its own DC and `save: "will"`; a changed `verifiedText` does not match; end to end through the executor: a failed Will save applies Frightened 1 (60 s) and the marker, success applies neither; the audit fixture changes only for these rows and the summary entry, ratchet constants updated.
- [ ] **Step 2: Run** `npx vitest run tests/npc-ability-overrides.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs` plus the audit test — Expected: FAIL.
- [ ] **Step 3: Implement** the entry (reviewer comment: DCs, critical failure = failure, the lock paths and their collateral, AI policy, one-reroll-per-roll precedence) and lang keys; regenerate the audit fixture; run the `update-architecture-docs` skill (new file, new edges) and add one sentence on the Unveil Secret reveal to the reaction-interception paragraph; bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** `npx vitest run tests/unveil-secret*.test.mjs tests/check-roll*.test.mjs tests/reaction-intercept*.test.mjs tests/npc-ability*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat-npc*.test.mjs` and the audit test, then the full `npx vitest run` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts lang tests docs module.json && git commit -m "#1612: Unveil Secret override"`

### Planner decisions (spec was silent)

- Lock covers value reductions and the deletion that PF2e performs when a reduction reaches zero; if a counteract-style deletion is indistinguishable it is blocked for non-GM users only, and the GM can always end the lock by deleting the marker effect. This is the one place the spec's "only reductions are blocked" could not be honored exactly; the worker records the real finding in the PR.
- One held decision per roll: an existing reroll reaction wins over the reveal.
- The prompt is awaited inside the decider (before the first roll), bounded by the existing hold timeout; a timeout is Hold.
- The worker sends the ticket to `verification` after merge: a live check needs a Whisper Dragon (AI) failing a PC's Will save, then the PC attacking (reveal, lower roll, reaction spent, lock lifted), a PC making a Perception check (held), the end-of-turn Frightened reduction being blocked, and the 1-minute expiry. Serialize with #1607/#1608/#1609/#1610/#1611/#1103 (audit fixture) and with anything editing the check-roll wrapper files.
