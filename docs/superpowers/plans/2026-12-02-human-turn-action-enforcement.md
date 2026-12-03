# Enforce Wasted / Restricted Actions on Human-Driven Turns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** #987's "waste N actions" and "only action: X" outcomes become real for player characters: wasted actions are written into the PF2E Automated Action Tracker's log so the pips show them spent, restricted characters have disallowed action-spending rolls blocked with an explanation (GM can allow one), and the affected player gets a turn-start whisper. AI-controlled enforcement is unchanged.

**Architecture:** A pure adapter `scripts/action-tracker-log.mjs` (entry shape, capacity clamp, shape-drift check, idempotence) plus a GM-client write; a pure gate `scripts/action-restriction.mjs` (`classifyRoll`, `decideRoll`) wired into a `preCreateChatMessage` hook (the same hook family as `reaction-intercept.mjs`) in a new thin installer; the existing `scripts/save-outcome-hooks.mjs` turn-start hook (`onCombatantTurnStart`) calls the adapter and posts the prompt; `module.json` declares the tracker as a required module with a degrade-to-reminder path when it is inactive.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, the third-party `pf2e-auto-action-tracker` v0.19.1 (flags only; no API), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-human-turn-action-enforcement-design.md`

## Global Constraints

- **Tracker facts (spec + existing precedent in `scripts/defensive-advance-logic.mjs` and `scripts/combatant-write-relay.mjs`):** per-combatant flags `flags.pf2e-auto-action-tracker`: `log` (array of entries), `actionsSpent`, `reactionsSpent`, `sustainData`; its own forced-loss entries (Slowed/Stunned/Paralyzed at turn start) are `{ type: "system", cost, msgId: "System", label, isQuickenedEligible: true, category: "system", linkedMessages: [] }`; the tracker has no public API (only flags and socketlib calls); a wasted action uses the same entry with `isQuickenedEligible: false` (spec) and `label: "Wasted: <ability>"`.
- **Write path:** a single GM-client `combatant.update({ "flags.pf2e-auto-action-tracker.log": [...log, entry], "flags.pf2e-auto-action-tracker.actionsSpent": spent + cost })` -- **discover first** (Task 1 step 1) against the installed tracker (its `main.js`; find the Foundry data dir via `ls ~/.local/share/FoundryVTT/Data/modules` or the `foundry-rest` skill) whether `actionsSpent` is stored as a number or derived from the log, and whether its own turn-start writer updates both in one `combatant.update`; the adapter writes exactly what the tracker's own writer writes. The combatant flag guard (`scripts/combatant-flag-guard.mjs`, #1212) and the write relay (#1254) already govern player-client writes: this write runs on the **GM client only** (`game.users.activeGM?.isSelf`).
- **Capacity clamp:** `min(n, remaining)` where `remaining = capacity - actionsSpent`; capacity is read from the tracker's slot data when the log/flags expose it, else computed from PF2e's own state (`3 + quickened bonus - slowed - stunned` from the actor's conditions; `0` when Paralyzed) -- the same numbers the pips show; if neither is readable the adapter clamps to 3 and warns once.
- **Idempotence:** an entry with the same `label` already in `log` is never added twice (turn-change hooks repeat). The `wasteActions` marker is consumed (deleted) only after the entry is written.
- **Shape drift / tracker absent:** `trackerShapeOk(flags)` (log is an array, `actionsSpent` is a finite number or absent); on failure, tracker inactive (`game.modules.get("pf2e-auto-action-tracker")?.active !== true`) or a failed write: fall back to #987's public reminder card for that effect, warn once per session naming the tracker version read (`game.modules.get(...).version`), and tell the GM on write failure. AI-controlled enforcement is untouched.
- **Restriction gate:** applies to a human-driven character with a `restrictActions` marker, on that character's own turn for actions; for reactions/free actions for the effect's whole duration when `restricts` includes them. Marker state gains `restricts` (default `["action"]`; the parser has no ability that names reactions today, so only the default is emitted -- `save-outcome-effects.mjs` writes it into the marker state, the gate reads `state.restricts ?? ["action"]`).
- **Classifying a roll (sync, from the pending `ChatMessage`, as `reaction-intercept.mjs` does):** `flags.pf2e.context.type` `attack-roll` (Strike) or `spell-attack-roll` -> action; `flags.pf2e.origin.type === "spell"` with context `spell-cast` (or none) -> action; `skill-check` is an action only when its context `options` contain an `action:<slug>` option or `context.action` is set; `origin.type` `feat`/`action`/`equipment` item cards -> by the item's cost read from `message.item` (`system.actionType.value`: `action` -> action, `reaction` -> reaction, `free` -> free); `saving-throw` of the permitted save -> **permitted**; damage rolls, flat checks, initiative, plain saves/skill checks that are not actions, and chat messages with no roll -> never blocked. **Discover** the exact flag shapes against real messages (record them in the classifier's tests). Any unclassifiable message is allowed.
- **Permitted escape save:** a `saving-throw` roll whose `context.statistic`/save matches `state.save` is allowed; after it posts, on `success`/`criticalSuccess` (read at `createChatMessage`) the marker is deleted and the player is told; on failure the restriction stays.
- **Never block by accident:** the hook is wrapped in try/catch that allows the message and logs; it returns `false` (cancel) only for a definite block.
- **Override:** a blocked roll posts (from the player client; players may whisper the GM) a GM-whispered card "`<name>` tried `<action>` while restricted by `<ability>`. [Allow once] [Keep blocked]"; "Allow once" (GM click handled in `renderChatMessage`/chat-card button listener on the GM client) sets `flags.pf2e-dungeon-crawl.saveOutcome.allowOnce = { kind }` on the marker effect; the next roll of that kind passes and consumes it (the player's client updates the effect they own); a second identical block re-prompts. The player is whispered why the roll was blocked.
- **Turn-start prompt:** for a character with at least one non-GM owner (`game.users.filter((u) => !u.isGM && actor.testUserPermission(u, "OWNER"))`), whisper those users "`<ability>` -- you must waste N action(s)" / "`<ability>` -- the only action you can take is a `<save>` save"; this **replaces** #987's public reminder card for such characters; characters without a player owner keep the card.
- **Dependency:** `module.json` `relationships.requires` gains `{ id: "pf2e-auto-action-tracker", type: "module" }` (spec decision; its `lib-wrapper`/`socketlib` come with it); a one-time GM warning at world ready when it is inactive.
- **Out of scope:** warn-only/strict setting (#1198), GM-chat enforcement log (#1199), editing the tracker or its pip UI, drowning rules for PCs (#1095).
- **Architecture impact:** new modules `scripts/action-tracker-log.mjs`, `scripts/action-restriction.mjs` and `scripts/action-restriction-install.mjs` (hook registration), imported by `save-outcome-hooks.mjs`/`module.mjs`; run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload and the new required module being installed in the world (a manifest change: existing installs are prompted by Foundry); no `tools/agent-service/` change; no `ops` ticket.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.23 when this plan was written; recheck). A new required module is a notable change: the worker bumps minor if the owner prefers (note in the PR). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Turn-change hooks fire twice: the wasted-action entry is written once and the marker consumed once (Task 2 test).
- A Quickened or Slowed character is clamped by its **real** capacity, never below 0 and never above what remains (Task 1/2 tests).
- The restricted character's damage roll, plain saves, initiative and chat messages are never blocked; the permitted escape save always is allowed (Task 3 test).
- A hook exception, an unknown message shape, a non-combat scene or a restricted character on **someone else's turn** (for actions) blocks nothing (Task 3 test).
- With the tracker inactive or its flags in an unexpected shape, the public reminder card is still posted and there is exactly one warning per session (Task 2/5 tests).

---

### Task 1: The tracker log adapter (pure) and write-path discovery

**Files:**
- Create: `scripts/action-tracker-log.mjs`
- Test: `tests/action-tracker-log.test.mjs` (new)

**Interfaces:**
- `TRACKER_ID = "pf2e-auto-action-tracker"`; `trackerShapeOk(flags) -> boolean`; `buildWastedEntry({ cost, label }) -> entry`; `remainingCapacity({ flags, actor }) -> number | null` (null when unreadable); `planWastedWrite({ flags, n, label, actor }) -> { skip: "duplicate" | "no-capacity" | "shape" } | { update: { "flags.pf2e-auto-action-tracker.log": [...], "flags.pf2e-auto-action-tracker.actionsSpent": number }, cost }`.
- `appendWastedActions(combatant, { n, label }, { isGM, warn }) -> Promise<{ written: boolean, cost?: number, reason?: string }>`: GM-only; `planWastedWrite`, then one `combatant.update`; errors -> `{ written: false, reason: "write-failed" }`.

- [ ] **Step 1: Discovery**: read the installed tracker's system-entry writer and slot/capacity code (Global Constraints), and note in a comment above the module the exact flag fields it uses and the tracker version verified.
- [ ] **Step 2: Write failing tests**: entry shape equals the tracker's system-entry shape plus `isQuickenedEligible: false`; clamp under capacity 3, Quickened 4 and Slowed 1 (capacity read from fixtures of real flags), 0 remaining -> `no-capacity`; duplicate label skip; shape-drift cases (log not an array, `actionsSpent` a string); `appendWastedActions` calls `update` once with both keys, refuses on a non-GM, returns `write-failed` on a rejected update.
- [ ] **Step 3: Run** `npx vitest run tests/action-tracker-log.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts/action-tracker-log.mjs tests/action-tracker-log.test.mjs
git commit -m "#1094: adapter that records wasted actions in the action tracker's log"
```

---

### Task 2: Wasted actions at turn start and the player prompt

**Files:**
- Modify: `scripts/save-outcome-hooks.mjs` (`onCombatantTurnStart`: the human branch), `scripts/dungeon-combat.mjs` (the `saveOutcomeTurnStart` call site: new deps `appendWastedActions`, `playerOwnersOf(actor)`, `whisperUsers(userIds, html)`, `trackerActive()`)
- Test: `tests/save-outcome-hooks-human.test.mjs` (new; model on the existing #987 hook tests, `grep -ln onCombatantTurnStart tests`)

**Interfaces:**
- For a human-driven combatant with `wasteActions`: if `deps.trackerActive()` then `appendWastedActions(...)` (label `Wasted: <ability names joined>`), on `written` delete the markers and whisper the owners (when any) "`<ability>` -- you must waste N action(s)"; on skip `duplicate` delete markers silently; on any other failure/absence post the public reminder card exactly as today and warn once (`warnOnce(key, message)` module-level `Set`). With no player owner, the card is posted even if the write succeeded (GM-run characters keep the card as spec says) -- the tracker write still happens.
- `restrictActions` human branch: whisper the owners "`<ability>` -- the only action you can take is a `<save>` save (DC n)"; owners present -> no public card; none -> the existing card.

- [ ] **Step 1: Write failing tests**: tracker active and write ok -> entry written once, marker deleted, owner whisper, no public card; repeated call -> no second entry; tracker inactive -> public card, one warning across two calls; write fails -> card + GM whisper; shape drift -> card + warning names the tracker version; AI-controlled path unchanged (regression); GM-run character (no owners) keeps the card; restrict prompt text.
- [ ] **Step 2: Run** `npx vitest run tests/save-outcome-hooks-human.test.mjs tests/save-outcome*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/save-outcome*.test.mjs tests/action-tracker-log.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1094: waste actions in the tracker for human-driven turns, with a player prompt"
```

---

### Task 3: The restriction gate

**Files:**
- Create: `scripts/action-restriction.mjs`, `scripts/action-restriction-install.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (`restrictActions` marker state gets `restricts: ["action"]`), `scripts/module.mjs` (call `registerActionRestriction()` from the same place the other interceptors register)
- Test: `tests/action-restriction.test.mjs` (new), `tests/action-restriction-install.test.mjs` (new)

**Interfaces:**
- `classifyRoll(message) -> { kind: "action" | "reaction" | "free" | "escapeSave" | "other", save?: string, label: string }` (sync, never throws, unknown -> `other`).
- `decideRoll({ restriction, kind, label, save, isOwnTurn, allowOnce }) -> { block: boolean, reason?: string, consumeAllowOnce?: boolean }` pure: `other` -> allow; `escapeSave` matching `restriction.save` -> allow; `action` -> block only when `restricts` includes `"action"` and `isOwnTurn`; `reaction`/`free` -> block when `restricts` includes them (whole duration); `allowOnce.kind === kind` -> allow and consume.
- `installActionRestriction()`: `Hooks.on("preCreateChatMessage", ...)` on every client: finds the module combat for the speaker's scene, the human-driven combatant (`isExcludedFromAutoPlay(...)` as `reaction-intercept.mjs`), its marker via `restrictionFor`, builds the decision, and on block: `return false`, posts the player whisper and the GM override card; `Hooks.on("createChatMessage", ...)` for the escape-save success (delete marker, whisper the player) on the GM client; the override button handler on the GM client sets `allowOnce`. Entire body in try/catch -> allow.

- [ ] **Step 1: Discovery**: capture real pending-message shapes for a Strike, a spell cast, an action card (feat), a skill action, a plain skill check, a damage roll, a saving throw (from the existing tests' fixtures in `tests/reaction-intercept*.test.mjs` and, if available, live via the `foundry-rest` skill) and commit them as `tests/fixtures/chat-message-shapes.json`.
- [ ] **Step 2: Write failing tests**: each fixture classifies as stated in Global Constraints; `decideRoll` matrix (action/reaction/free x restricts x own turn x allowOnce x escape save); install: blocks a restricted human's Strike on their turn (returns `false`, posts both whispers), allows their damage roll, allows the escape save and a success clears the marker, ignores AI combatants and non-combat scenes, exceptions allow, `allowOnce` lets exactly one through and re-prompts the next.
- [ ] **Step 3: Run** `npx vitest run tests/action-restriction.test.mjs tests/action-restriction-install.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** `npx vitest run tests/action-restriction*.test.mjs tests/reaction-intercept*.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1094: block disallowed rolls for restricted characters with a GM override"
```

---

### Task 4: Dependency declaration and degradation

**Files:**
- Modify: `module.json` (`relationships.requires`), `scripts/module.mjs` (ready-time one-time GM warning when the tracker is inactive), `README.md` (a Requirements line), `lang/en.json` (warning text key `PF2EDC.ActionTracker.Inactive`)
- Test: `tests/action-tracker-dependency.test.mjs` (new)

**Interfaces:**
- `module.json` `relationships.requires: [{ "id": "pf2e-auto-action-tracker", "type": "module", "manifest": "<the tracker's manifest URL as published in its README>", "compatibility": { "minimum": "0.19.1" } }]`; `checkActionTracker({ game, notify }) -> { active, version }` warns once per session when inactive.

- [ ] **Step 1: Write failing tests**: `module.json` parses and lists the requirement with a minimum version; `checkActionTracker` warns once when inactive, never when active; the warning key exists in `lang/en.json`.
- [ ] **Step 2: Run** `npx vitest run tests/action-tracker-dependency.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (look up the tracker's real manifest URL from its installed `module.json` and the README; do not guess a URL).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/module-manifest*.test.mjs` if such a test exists (`ls tests | grep manifest`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add module.json scripts/module.mjs lang/en.json README.md tests
git commit -m "#1094: require the action tracker module and warn when it is inactive"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new modules and the `save-outcome-hooks.mjs` imports); add one sentence on human-turn enforcement and its tracker dependency.
- [ ] **Step 2:** Bump `module.json` `version` (patch; minor if the owner asks) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1094: docs and version for human-turn action enforcement"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With the tracker active: a Do a Jig! (waste actions) failure on a player's character: at its next turn start the tracker shows the wasted pips spent with the label "Wasted: ...", the owning player gets a whisper, no public card; a Drown (restrict) failure: a Strike attempt is blocked with an explanation to the player and an override card to the GM; "Allow once" lets exactly one Strike through; the permitted Fortitude save is allowed and a success ends the restriction. With the tracker disabled: the public reminder card appears and one warning is shown.

## Self-review

- Spec coverage: tracker dependency and degradation (Tasks 1, 4); wasted-action log entries, clamp, idempotence, marker consumption (Tasks 1-2); restriction gate for actions/reactions/free with the escape save and success clearing (Task 3); per-roll GM override (Task 3); turn-start prompt replacing the reminder card for owned characters (Task 2); error handling (write failure, shape drift, hook exception never blocking, non-current-turn) (Tasks 1-3); regression of AI enforcement (Task 2 test); docs (Task 5).
- Deviations (planning-time): the intercept point is `preCreateChatMessage` (the existing precedent in `reaction-intercept.mjs`, sync, covers Strike/spell/feat/skill cards) rather than a libWrapper or pre-roll hook; reaction/free-action classification relies on the item cost read synchronously from `message.item` and is best-effort for cards without an item; the override uses an `allowOnce` field on the marker effect (consumable by the player's client, set by the GM client) rather than a socket.
- Names consistent: `action-tracker-log.mjs`, `trackerShapeOk`, `buildWastedEntry`, `remainingCapacity`, `planWastedWrite`, `appendWastedActions`, `action-restriction.mjs`, `classifyRoll`, `decideRoll`, `installActionRestriction`, `allowOnce`, `restricts`, `checkActionTracker`.
