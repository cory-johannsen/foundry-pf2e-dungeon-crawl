# Live countdown on timed player dialogs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every timed player dialog (reaction prompt card, physical-dice request, player choice, item destruction) shows a live `m:ss` countdown driven by the same deadline that arms its timeout, survives a re-render, and names the outcome at zero.

**Architecture:** A new import-free leaf `scripts/dialog-deadline.mjs` makes one epoch-ms deadline per dialog, renders a `data-pf2edc-deadline` element, and runs one shared ticker that rewrites every such element from `deadline - Date.now()`. Each of the four dialog modules arms its timer from that deadline, never from a second duration. The physical-dice prompt is Foundry's own roll resolver (no module markup), so the player's client shows a small module-owned countdown banner instead.

**Tech Stack:** Foundry VTT 14, ESM `scripts/*.mjs`, vitest with a fake clock, `lang/en.json`.

**Spec:** `docs/superpowers/specs/2026-12-30-timed-dialog-countdown-design.md` (issue #4376; refs #4376, stays open as the tracker).

## Global Constraints

- No timeout length or setting changes. Reaction timeout stays min 5 s, default 30 s (`playerReactionTimeoutMs`); choice 120 s; destruction 5 min; physical dice its own setting.
- The figure never goes below `0:00`; the last 10 s get an urgent style (class `pf2edc-countdown-urgent`).
- Clock skew is an accepted limit: each client uses its own `Date.now()` against the GM's epoch deadline; the GM's registry decides the outcome.
- The leaf imports nothing. Hook lines in `module.mjs` register through `safeRegister` at `ready`, with no `game` read at load.
- Lang: `PF2EDC.Dungeon.Combat.ReactionPromptTimeoutNote` is removed and replaced by `PF2EDC.Countdown.Label` ("Time left") and one zero label per dialog: `ZeroReaction` "Time's up: counts as Decline", `ZeroPhysicalDice` "Time's up: rolled digitally", `ZeroChoice` "Time's up: the GM decides", `ZeroDestruction` "Time's up: nothing is destroyed".
- Out of scope: the save-reroll hold, NPC reaction decisions, the GM-side unveil-secret hold. `deck-of-many-more-things` owns the registration of `registerChoiceSocket`/`askPlayer` (#2644): this module must not register them; the new `deadline` field on `choice-request` is optional and ignored by an older receiver.
- Deployment impact: none (module code only). Architecture impact: new leaf in `docs/architecture.md` and `GROUPS` (Task 6).

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| registry record | `{ promptId, combatId, reactorId, ownerIds, optionIds, resolve, timer }`; after Task 2 also `deadline` | `player-reactions.mjs:50` | records opened with an injected `now` |
| reaction card | a whispered `ChatMessage` whose `content` is `reactionPromptHtml(...)` and whose flag `reactionPrompt` is `{ combatId, promptId, reactorId, ownerIds, resolved? }`; a settled card is rewritten to a bare `<p><em>…` with `resolved: true` (`closePromptCard`, `combat-leaves.mjs:1179`) | read | the live content string, and a settled one |
| socket messages | `choice-request` `{ type, id, userId, cardName, rulesText, kind, prompt, options, delta, count }`; `physicalDice-request` and `statisticRollRequest` built by `relayToPlayer`'s `spec.request(id, user, sent)` | `player-choice.mjs:46`, `roll-for-actor.mjs:196` | a message with and without `deadline` |
| Foundry `Date.now()` | `game.time.serverTime` is not an epoch time (read live), so it is not used | spec | fake clock only |

## Review Focus

1. A card re-rendered or scrolled back after most of its time passed shows the true remaining time, not the full duration (Task 2 test).
2. A card at or past its deadline on a late-joining client shows the zero text and disabled buttons at once, never a negative figure (Task 1 and 2 tests).
3. When a prompt settles the card is rewritten without `data-pf2edc-deadline` and the ticker stops (Task 2 test).
4. A deadline attribute that is missing, empty or not a number is ignored: no throw, no `NaN` text (Task 1 test).
5. A request from an older GM client has no `deadline`: the player's dialog or banner shows no countdown and nothing breaks (Task 4, 5 tests).

## File Structure

- Create `scripts/dialog-deadline.mjs` (leaf) and `tests/dialog-deadline.test.mjs`.
- Modify `scripts/player-reactions.mjs` (registry deadline; `reactionPromptHtml`), `scripts/combat-leaves-2.mjs` (~712) and `scripts/combat-leaves.mjs` (~1223) call sites, `scripts/item-destruction-dialog.mjs`, `scripts/player-choice.mjs`, `scripts/choice-prompts.mjs`, `scripts/roll-for-actor.mjs` (`relayToPlayer`, `handlePlayerRequest`), `scripts/roll-statistic-for-actor.mjs` (`handleStatisticRequest`), `scripts/module.mjs` (ticker start), `styles/` (countdown and urgent styles), `lang/en.json`.
- Update existing tests that name the removed pieces: `tests/player-reactions.test.mjs`, `tests/player-reactions-bind.test.mjs`, `tests/roll-for-actor.test.mjs`, `tests/roll-for-actor-ui.test.mjs`, `tests/roll-statistic-for-actor.test.mjs`, `tests/agent-candidates-stage-info.test.mjs` (they reference `timeoutNote`/`timeoutSeconds`).

---

### Task 1: The leaf `dialog-deadline.mjs`

**Files:** Create `scripts/dialog-deadline.mjs`, `tests/dialog-deadline.test.mjs`.

**Interfaces:**
- Produces: `makeDeadline(timeoutMs, now = Date.now()): number`; `remainingMs(deadline, now = Date.now()): number` (`>= 0`, `0` for a non-number); `formatCountdown(ms): string` (`m:ss`, rounded UP to whole seconds so `0:00` appears only at zero: `29500 → "0:30"`, `90000 → "1:30"`, `0`/negative/NaN → `"0:00"`); `countdownHtml({ deadline, label, zeroLabel, esc = String }): string` giving `<span class="pf2edc-countdown-line" data-pf2edc-deadline="…" data-pf2edc-zero="…"><span class="pf2edc-countdown-label">label</span> <span class="pf2edc-countdown">m:ss</span></span>`; `tickDeadlines(root, now = Date.now()): number` (rewrites every element under `root` with `data-pf2edc-deadline` that is not `data-pf2edc-expired`: the `.pf2edc-countdown` text, the urgent class at 10 s or less; at zero it writes the zero text into the line, sets `data-pf2edc-expired="1"`, and disables every `button[data-pf2edc-prompt-choice]` inside the closest `.pf2edc-reaction-prompt`; returns how many unexpired elements remain); `startDeadlineTicker({ root = document, now = () => Date.now(), setInterval, clearInterval } = {}): () => void` (idempotent; ticks about every 250 ms; stops itself once a tick leaves none); `showCountdownBanner({ deadline, label, zeroLabel, document, now }): () => void` (a fixed-position element holding `countdownHtml`, starts the ticker, returns a remover).

- [ ] **Step 1: Write the failing tests** with a fake clock and a minimal DOM (jsdom if the repo already uses it in tests, else small element stubs as `tests/player-reactions-bind.test.mjs` does): `formatCountdown` at `0`, `-5`, `1`, `999`, `1000`, `29500`, `90000`, `NaN`; `makeDeadline(30000, 1000) === 31000`; `tickDeadlines` writes `0:30` then `0:05` with the urgent class, then at the deadline writes the zero text, sets expired and disables the reaction card's buttons, and a later tick returns `0`; a missing, empty or non-numeric attribute is skipped without throwing; `startDeadlineTicker` called twice arms one interval, and clears it after the last element expires or is removed.
- [ ] **Step 2: Run** `npx vitest run tests/dialog-deadline.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the leaf per the signatures above.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4376): dialog-deadline leaf`.

### Task 2: Reaction prompt cards

**Files:** Modify `scripts/player-reactions.mjs`, `scripts/combat-leaves-2.mjs`, `scripts/combat-leaves.mjs`, `scripts/module.mjs`, `lang/en.json`, `styles/`; update the listed reaction tests.

**Interfaces:**
- Consumes: Task 1.
- Produces: `createPromptRegistry({ ..., now = () => Date.now() })`; `open({ ..., timeoutMs })` computes `deadline = makeDeadline(timeoutMs, now())`, arms the timer with `deadline - now()`, stores `rec.deadline`, and returns `{ promptId, promise, deadline }`. `reactionPromptHtml({ ..., deadline, labels: { ..., countdown, zero } })` replaces `timeoutSeconds` and `labels.timeoutNote`: the card ends with `countdownHtml({ deadline, label: labels.countdown, zeroLabel: labels.zero, esc })`.

- [ ] **Step 1: Write the failing tests.** The registry: `open` returns the `deadline` equal to `now() + timeoutMs`, and the timer is armed with `deadline - now()` (assert through the injected `setTimeout`); `reactionPromptHtml` carries `data-pf2edc-deadline` equal to the deadline; no `{seconds}` text remains; rendering the same html later and calling `tickDeadlines` at `deadline - 12000` shows `0:12` (not the full duration); `closePromptCard`'s rewritten content contains no `data-pf2edc-deadline`; the old lang key is gone from `lang/en.json` and from `scripts/`; the new keys exist.
- [ ] **Step 2: Run** the reaction test files. Expected: FAIL.
- [ ] **Step 3: Implement.** Registry and html as above. `requestPlayerReactionDecision` and `requestEnemyChoiceCard` pass `deadline: prompt.deadline` and the labels (`PF2EDC.Countdown.Label`, `PF2EDC.Countdown.ZeroReaction`) instead of `timeoutSeconds`/`timeoutNote`. In `module.mjs` next to the existing `bindReactionPromptCard` render hook line (~1469), call `startDeadlineTicker()` when the rendered message carries an unresolved `reactionPrompt` flag. Add `.pf2edc-countdown-urgent` (warning colour) and `.pf2edc-countdown-line` to the module stylesheet.
- [ ] **Step 4: Run** the reaction test files and `tests/dialog-deadline.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4376): countdown on reaction prompt cards`.

### Task 3: Item destruction dialog

**Files:** Modify `scripts/item-destruction-dialog.mjs`; Test its existing test file (`grep -l destructionFormHtml tests/*.test.mjs`).

**Interfaces:**
- Consumes: Task 1. Produces: `destructionFormHtml({ entries, labels, deadline })` puts `countdownHtml` first in the form when `deadline` is given; `confirmDestruction` computes `deadline = makeDeadline(timeoutMs)`, arms `setTimeout(..., deadline - Date.now())`, passes the deadline to the form and calls `startDeadlineTicker()` after the dialog opens.

- [ ] **Step 1: Write the failing tests:** the form carries the deadline and the zero label "Time's up: nothing is destroyed"; with an injected `deps.timeoutMs` the timer is armed from the same deadline (assert the `setTimeout` delay equals the countdown's remaining time within one tick); no `deadline` renders no countdown (the existing tests stay green).
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4376): countdown on the item destruction dialog`.

### Task 4: Player choice dialogs

**Files:** Modify `scripts/player-choice.mjs`, `scripts/choice-prompts.mjs`; Test `tests/player-choice*.test.mjs`, `tests/choice-prompts*.test.mjs` (find with `ls tests | grep choice`).

**Interfaces:**
- Consumes: Task 1. Produces: `askPlayer` computes `deadline = makeDeadline(timeoutMs)`, arms its timer from it, stores it in the pending entry and sends it as `deadline` on `choice-request`; `promptChooseAbility(card, delta, { deadline } = {})`, `promptChooseOption(card, prompt, options, { deadline } = {})`, `promptChooseMany(card, prompt, options, count, { deadline } = {})`, `promptKeepOne(card, prompt, options, { deadline } = {})` each put `countdownHtml` (zero label `ZeroChoice`) at the top of the dialog content when a finite `deadline` is given and call `startDeadlineTicker()` once the dialog is open; `registerChoiceSocket` passes `msg.deadline` through. The trailing parameter is optional so `deck-of-many-more-things`' own calls are unaffected.

- [ ] **Step 1: Write the failing tests:** the request carries `deadline` and the timer delay equals `deadline - now`; each of the four builders' content has the countdown with a deadline and none without; a request with no `deadline` field (an older GM) opens the dialog unchanged.
- [ ] **Step 2: Run** the files. Expected: FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** the files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4376): countdown on player choice dialogs`.

### Task 5: Physical-dice and statistic-roll requests

**Files:** Modify `scripts/roll-for-actor.mjs`, `scripts/roll-statistic-for-actor.mjs`; Test `tests/roll-for-actor.test.mjs`, `tests/roll-statistic-for-actor.test.mjs`.

**Interfaces:**
- Consumes: Task 1. Produces: in `relayToPlayer` (the one place both relays arm their timeout) `const deadline = makeDeadline(seconds * 1000)`; `deps.setTimeout` is armed with `deadline - Date.now()`; the `PENDING` entry stores `deadline`; the emitted request is `{ ...spec.request(id, user, sent), deadline }`. `handlePlayerRequest` and `handleStatisticRequest` show `showCountdownBanner({ deadline: msg.deadline, label: PF2EDC.Countdown.Label, zeroLabel: PF2EDC.Countdown.ZeroPhysicalDice })` when `msg.deadline` is finite, and call the returned remover when the roll finishes, errors, is cancelled (`physicalDice-cancel`) or the reply is sent.

- [ ] **Step 1: Write the failing tests** (fake `deps`): the emitted request has a `deadline` equal to `now + seconds * 1000` for both a `physicalDice-request` and a `statisticRollRequest`; the armed timeout delay matches; the pending entry has the deadline; the player handlers call `showCountdownBanner` with it and remove it after the reply, after a cancel and after a thrown roll; a request with no `deadline` shows no banner. The existing tests that assert the exact emitted message are updated to `expect.objectContaining` or to include `deadline`.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement** as above. The GM's own "waiting for <player>'s dice" tracker line is not changed.
- [ ] **Step 4: Run** both files and `tests/roll-for-actor-ui.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4376): countdown banner for hand-rolled dice requests`.

### Task 6: The source scan, architecture docs, the live gate

**Files:** Create `tests/dialog-deadline-scan.test.mjs`; Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (`GROUPS`, "GM-less relay & permissions" next to `player-choice.mjs`).

- [ ] **Step 1: Write the scan test.** For each of `player-reactions.mjs`, `roll-for-actor.mjs`, `player-choice.mjs`, `item-destruction-dialog.mjs`: every line with a `setTimeout(` call (not a dependency default) has `deadline` within the previous six lines or in the same function. A new timed prompt without a deadline fails with the file and line. A second assertion: `dialog-deadline.mjs` has no `import` lines.
- [ ] **Step 2: Run** it with the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) and the touched modules' tests through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 3: Docs.** Add `dialog-deadline.mjs` and its four importers to the relay/permissions prose of `docs/architecture.md` and to the `GROUPS` entry; the Mermaid block and `docs/dungeon-combat-clusters.md` are generated and never edited.
- [ ] **Step 4: Commit** `test(#4376): deadline scan and architecture docs`.

## Gate

- Targeted tests, scan guards and module-load test pass; CI `test` green; PR auto-merged with "Refs #4376, stays open".
- Deployment impact: none. Architecture impact: done in Task 6.
- **Live (ops-verifier, second client as a player, "zz scratch scope")**: a reaction card on the player's client counts down from the setting's value, reload the player's client mid-wait and the figure continues, at zero the buttons disable and the text reads "Time's up: counts as Decline"; a player-choice dialog shows its countdown; a hand-rolled dice request (Manual d20) shows the banner and removes it after the player enters a value; the item destruction dialog on the GM client counts down. Record the clock offset between the two clients if the figures differ by more than a second (the accepted skew limit).

## Self-review

- Spec coverage: one deadline per dialog (Tasks 2-5), ticker and re-render behaviour (Tasks 1-2), zero text and disabled buttons (Task 1), static note replaced (Task 2), skew noted (Global Constraints), scan test and live gate (Task 6, Gate). The two reaction call sites in the spec (`combat-leaves-2.mjs` ~712, `combat-leaves.mjs` ~1223) are Task 2.
- Decisions the spec left open: the physical-dice prompt is Foundry's own roll resolver with no module markup, so the player sees a module-owned banner (Task 5); the GM's waiting line is unchanged. A statistic-roll relay (#2863 slice) shares the same arming point, so it gets the banner without a second change.
- Types: `makeDeadline` returns epoch ms everywhere; `countdownHtml` takes the same `{ deadline, label, zeroLabel }` in Tasks 2-5; the optional trailing `{ deadline }` parameter is the same on all four choice builders.
