# Strategic Assessment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an investigator with the *Strategic Assessment* feat hits with a Strike that used the Devise a Stratagem substitution, reveal one piece of enemy information (highest weakness, highest resistance, lowest save, or one immunity): a deterministic pick whispered to the GM (with swap buttons), the owning player for a human investigator, and the AI agent's decision context for an AI investigator -- tracked per investigator per target for the dungeon run and recorded in the AI action history.

**Architecture:** A new `scripts/strategic-assessment.mjs` (pure `listAssessments`/`chooseAssessment`/`recordReveal`, plus thin Foundry glue: `detectQualifyingHit`, delivery, a `createChatMessage` listener); reveals persist on the dungeon run state (`state.assessmentReveals`, via a new `setAssessmentReveals` in `dungeon-runner.mjs`, the `ensureAiHistoryId` pattern); the AI decision-context builder (`dungeon-combat.mjs` opponents map, ~line 9708) gets a `knownInfo` line per opponent; the #953 Strike record gains an optional `assessment`.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-strategic-assessment-design.md`

## Global Constraints

- **Existing facts (verified):** Devise a Stratagem is one effect with a `TokenMark` (slug `devise-a-stratagem`; `targeted-feat-actions.mjs` ~line 66 defines `markSlug`/`suboptionOption`), a toggleable `RollOption` with suboptions `attack`/`skill`/`defensive` and a Strike `SubstituteRoll` predicated on the attack choice (#990); `findActiveMarkEffects(ownEffects, targetTokenUuid)` returns marks (`m.slug`, `m.stratagem` = the current selection; used in the opponents map in `dungeon-combat.mjs` ~line 9708); `actorHasFeatSlug(actor, slug)` exists in `dungeon-combat.mjs`; `buildDecisionContext({ self, opponents, allies, candidates, roundNumber })` (`agent-candidates.mjs` ~line 1841) passes opponents through unchanged, so an added `knownInfo` field on an opponent reaches the provider; run state: `getRunState(sceneId)` / `persist` (world setting `dungeonRuns`, GM-writable) and `ensureAiHistoryId` in `dungeon-runner.mjs`; AI history records are built where `dungeon-combat.mjs` archives combats (~line 1075-1127, `ai-history-journals.mjs`/`ai-history-pages.mjs`); `whisperGmContent` (`dungeon-combat.mjs`) whispers the GM; chat attack cards are handled on `createChatMessage` (e.g. `handleAttackRollForReactions`, `module.mjs` ~line 1059; strikes are `flags.pf2e.context.type === "attack-roll"`, `action === "strike"`, `outcome`, `target.token`).
- **Pure core (spec):** `listAssessments({ target }) -> Assessment[]` where each is `{ kind: "weakness"|"resistance"|"save"|"immunity", key, label, text }`: highest weakness (type and value; **read** `target.system.attributes.weaknesses` entries `{ type, value }`), highest resistance (`resistances`), **lowest** save (`system.saves.{fortitude,reflex,will}.mod`; ties broken Fortitude, Reflex, Will), one immunity (the first by sorted type name, `system.attributes.immunities` entries `{ type }`); categories the target lacks are omitted; unreadable blocks count as empty. `chooseAssessment({ target, revealed }) -> Assessment | null`: priority `weakness`, `resistance`, `save`, `immunity`; skips items whose `kind:key` is in `revealed`; when all are revealed returns the highest-priority one again; `null` when nothing is available (the glue posts "nothing to learn"). `recordReveal(runState, investigatorUuid, targetUuid, assessment, at) -> runState` (immutable; `assessmentReveals[investigatorUuid][targetUuid] = [{ kind, key, text, at }]`, capped at the number of distinct items plus repeats collapsed -- do not append an identical consecutive entry).
- **Qualifying hit (spec):** (1) the attacker's actor has feat slug `strategic-assessment`; (2) the attack message outcome is `success` or `criticalSuccess`; (3) the Strike used the Devise substitution. **Detection of (3):** discover the PF2e 8.5 record that a `SubstituteRoll` applied (inspect a real attack message's `flags.pf2e.context` -- e.g. `substitutions`, `options` containing the effect's `origin:effect:`/`devise-a-stratagem` roll option, or the fortune trait -- capture fixtures in `tests/fixtures/strike-message-shapes.json`); **fallback** when no reliable field exists: an active `Effect: Devise a Stratagem` with `attack` selected existed on the attacker, marked this target, immediately before the roll and was consumed by it -- implement by snapshotting `findActiveMarkEffects` for the attacker/target in a `preCreateChatMessage` listener (the message is not yet created, the effect is still live or just consumed) into a short-lived `Map` keyed by message id/timestamp, and treating "marked + `attack` selected + effect gone or d20 replaced" as confirmed. If neither confirms the substitution, **nothing is revealed** and a debug line records why (a false reveal is worse than a missed one).
- **Delivery:** GM whisper: "`<Investigator>` learns about `<Target>` (Strategic Assessment): `<text>`" with one button per **other** available item; clicking replaces the pick and the reveal record (GM client handles the click via the chat-card button pattern used elsewhere in the module -- **discover** the existing button-card handler, e.g. grep `data-action` in `scripts/ui` and `renderChatMessage` registrations). Human-driven investigator: whisper to the owning users (`actor.testUserPermission(user, "OWNER")` non-GMs) with the same text; send the module's pick immediately and a short correction note after a GM override (planning decision: do not wait). AI-controlled investigator: store the reveal; the opponents map adds `knownInfo: ["<text>", ...]` for that target (read from run state by investigator uuid + target actor uuid); `buildDecisionContext` passes it through untouched (add a pass-through test). Hidden-identity targets: the GM whisper uses the real name; the investigator-facing line uses the token's displayed name.
- **Persistence:** `setAssessmentReveals(sceneId, reveals)`/`getAssessmentReveals(sceneId)` in `dungeon-runner.mjs` (`state.assessmentReveals`, GM-client write via `persist`; a non-GM client posts the request over the module socket `module.pf2e-dungeon-crawl` with a typed message `{ type: "assessment-reveal", ... }` handled on the active GM -- follow the pattern at `module.mjs` ~line 826 for the socket emit and find its receiver); dropped when the run ends (it lives on the run state, which `clearRun`/abandon already deletes -- verify with a test); the key is the **target actor UUID** so a recurring unique NPC persists across encounters.
- **AI history:** the Strike's #953 record gains optional `assessment: { kind, text }`; the formatter (`ai-action-log-view.mjs`/`ai-history-pages.mjs`) appends "learned `<text>` (Strategic Assessment)" and the GM journal page shows the full text (**discover** the record builder and formatter files).
- **Errors:** a hook failure is logged and never blocks the roll, damage or turn; a failed GM override leaves the module's pick and says so; only the GM client writes reveals; a missing or unreadable block is empty.
- **Out of scope:** the stratagem itself for players, other Investigator feats, per-round or per-target limits.
- **Architecture impact:** new module `scripts/strategic-assessment.mjs` imported by `module.mjs`/`dungeon-combat.mjs`, plus a `dungeon-runner.mjs` export; run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.31 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A miss, a normal (non-substituted) Strike, a non-attack roll, and an attacker without the feat reveal nothing; an unconfirmable substitution reveals nothing and logs why (Task 2 tests).
- A target with no weaknesses, resistances or immunities and unreadable saves gives "nothing to learn" instead of a blank reveal; a target missing only some categories still reveals from the others (Task 1 test).
- The second hit on the same target reveals a **different** item, and repeats the best one only once everything is known (Task 1/3 tests).
- A GM swap replaces the record (no double-counting) and a failed swap leaves the original pick (Task 3 test).
- Reveals survive a second encounter in the same run and disappear when the run ends; a player client never writes them directly (Task 4 test).

---

### Task 1: The pure assessment core

**Files:**
- Create: `scripts/strategic-assessment.mjs`
- Test: `tests/strategic-assessment.test.mjs` (new)

**Interfaces:**
- `listAssessments`, `chooseAssessment`, `recordReveal`, `revealedKeys(runState, investigatorUuid, targetUuid) -> string[]` (as `kind:key`).

- [ ] **Step 1: Write failing tests**: highest weakness/resistance across several entries and ties (stable by type name); lowest save with the Fortitude/Reflex/Will tie-break; immunity stability (first by sorted type); categories missing omitted; unreadable blocks empty; `chooseAssessment` priority order, skipping revealed, repeating the top one when all are known, `null` when empty; `recordReveal` immutability and no consecutive duplicates.
- [ ] **Step 2: Run** `npx vitest run tests/strategic-assessment.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/strategic-assessment.mjs tests/strategic-assessment.test.mjs
git commit -m "#1109: pure Strategic Assessment picker and reveal record"
```

---

### Task 2: Detecting a qualifying hit

**Files:**
- Modify: `scripts/strategic-assessment.mjs` (`detectQualifyingHit`, the pre-roll snapshot helpers), `scripts/module.mjs` (register the `preCreateChatMessage` snapshot if the fallback path is needed and the `createChatMessage` listener)
- Create: `tests/fixtures/strike-message-shapes.json`
- Test: `tests/strategic-assessment-detect.test.mjs` (new)

**Interfaces:**
- `detectQualifyingHit(message, deps) -> { investigator, target, reason } | { skip: reason }` (pure over the message and injected lookups), `snapshotStratagem(message, deps)` (the fallback path).

- [ ] **Step 1: Discovery**: capture a real Devise-substituted Strike message and a normal Strike message (fixtures; `foundry-rest` skill for a live capture) and decide the detection field versus the fallback; record the decision in a comment.
- [ ] **Step 2: Write failing tests**: a substituted hit with the feat qualifies; a miss, a normal Strike, a non-attack roll, no feat, a non-`attack` suboption (`skill`/`defensive`) do not; the fallback path (field absent) qualifies only when the snapshot confirms; an unconfirmable case returns `skip` with a reason; non-GM-owned messages still evaluate on the GM client only.
- [ ] **Step 3: Run** `npx vitest run tests/strategic-assessment-detect.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** `npx vitest run tests/strategic-assessment*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1109: detect a hit that used the Devise a Stratagem substitution"
```

---

### Task 3: Delivery (GM whisper with swaps, player whisper, AI context)

**Files:**
- Modify: `scripts/strategic-assessment.mjs` (`deliverAssessment`, `buildGmCard`, `onSwapClick`), `scripts/dungeon-combat.mjs` (opponents map adds `knownInfo`), `scripts/module.mjs` (register the card-button handler)
- Test: `tests/strategic-assessment-deliver.test.mjs` (new), `tests/agent-candidates*.test.mjs` (extend: `buildDecisionContext` passes `knownInfo` through)

**Interfaces:**
- `deliverAssessment({ investigator, target, assessment, humanOwners, isAi }, deps) -> Promise`, `buildGmCard({ investigatorName, targetName, assessment, alternatives }) -> html`, `onSwapClick({ message, kind, key }, deps) -> Promise<"swapped" | "failed" | "stale">`, `knownInfoFor(runState, investigatorUuid, targetUuid) -> string[]`.

- [ ] **Step 1: Write failing tests**: GM whisper text and one button per other available item; clicking a swap replaces the recorded reveal and sends a correction note to a human investigator; a failed swap keeps the pick and says so; a human investigator gets the player whisper immediately; an AI investigator gets no whisper but its opponent entry carries `knownInfo` on the next context build; a "nothing to learn" whisper for an empty target; hidden-identity names; a stale card click does nothing.
- [ ] **Step 2: Run** `npx vitest run tests/strategic-assessment-deliver.test.mjs tests/agent-candidates*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/strategic-assessment*.test.mjs tests/agent-candidates*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1109: deliver the assessment to the GM, the player and the AI's decision context"
```

---

### Task 4: Run-scoped persistence and the socket path

**Files:**
- Modify: `scripts/dungeon-runner.mjs` (`getAssessmentReveals`, `setAssessmentReveals`), `scripts/strategic-assessment.mjs` (`persistReveal`, the socket request/receiver), `scripts/module.mjs` (socket receiver registration beside the existing one)
- Test: `tests/strategic-assessment-persist.test.mjs` (new), `tests/dungeon-runner*.test.mjs` (extend)

**Interfaces:**
- `getAssessmentReveals(sceneId, { settingsRef }) -> object`, `setAssessmentReveals(sceneId, reveals, { settingsRef }) -> Promise`, `persistReveal(...)` (GM writes directly; a non-GM emits `{ type: "assessment-reveal", sceneId, investigatorUuid, targetUuid, assessment }` for the active GM to apply).

- [ ] **Step 1: Write failing tests**: a reveal recorded in one encounter is read in the next (same run, same target actor uuid); the run ending (clear/abandon) drops it; a non-GM client emits the socket message and does not write; the GM receiver validates and applies the message and ignores a malformed one; **regression**: `ensureAiHistoryId` and other run-state fields untouched by a write.
- [ ] **Step 2: Run** `npx vitest run tests/strategic-assessment-persist.test.mjs tests/dungeon-runner*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/strategic-assessment*.test.mjs tests/dungeon-runner*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1109: persist reveals on the dungeon run state"
```

---

### Task 5: AI history, docs and version

**Files:**
- Modify: the AI history record builder and formatters (`scripts/ai-history-pages.mjs`, `scripts/ui/ai-action-log-view.mjs`, and the Strike record site in `dungeon-combat.mjs`), `docs/architecture.md`, `module.json`
- Test: `tests/ai-history-pages*.test.mjs` / `tests/ai-action-log-view*.test.mjs` (extend)

- [ ] **Step 1: Write failing tests**: the Strike record carries `assessment { kind, text }` when set; the public line is unchanged and the formatted line gains "learned `<text>` (Strategic Assessment)" where the GM sees it; the GM journal page shows the full text; records without it are unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/ai-history*.test.mjs tests/ai-action-log-view*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the record field and formatter changes (the public page must not leak the GM-only text -- test it).
- [ ] **Step 4:** Run the `update-architecture-docs` skill; add one sentence on Strategic Assessment to the investigator/stratagem paragraph; bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests docs/architecture.md module.json
git commit -m "#1109: record assessments in the AI history; docs and version"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). An AI investigator with Strategic Assessment devises an attack stratagem and hits the marked target: the GM sees the whisper with swap buttons; a second hit reveals a different item; the AI's next decision context shows the "known" line; the same flow for a player-driven investigator (player whisper, correction after a GM swap).

## Self-review

- Spec coverage: pure picker and reveal record (Task 1); detection incl. fallback and "no false reveal" (Task 2); GM/player/AI delivery with swaps and overrides (Task 3); persistence per investigator per target across the run with a GM-only writer and socket (Task 4); AI history field (Task 5); error handling in every task.
- Deviations (planning-time): reveals live on the dungeon run state (`assessmentReveals`) written through the same `persist` seam as `aiHistoryId`; the player whisper is sent immediately with a correction note after a GM swap (spec left waiting open); the substitution field is discovered, with the snapshot fallback the spec describes.
- Names consistent: `strategic-assessment.mjs`, `listAssessments`, `chooseAssessment`, `recordReveal`, `revealedKeys`, `detectQualifyingHit`, `snapshotStratagem`, `deliverAssessment`, `buildGmCard`, `onSwapClick`, `knownInfoFor`, `persistReveal`, `getAssessmentReveals`, `setAssessmentReveals`, `assessmentReveals`, `knownInfo`.
