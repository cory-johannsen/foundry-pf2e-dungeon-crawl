# Curse Suppression, Removal and Unmodeled Curse Traits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish #987's curses: a cursed creature can suppress a `suppressible` curse for a round (All Becomes Flame); curses record a counteract level/DC and are removed when the PF2e system's counteract result beats them (or by a GM "Counteract curse" action); and Curse of Darkness (Owb, Owb Prophet) becomes automatic -- Light Blindness granted, grayscale token, unlimited duration, 1-minute immunity, and an unremovable-except-by-Wish variant on caligni.

**Architecture:** A new `scripts/curse.mjs` (pure helpers: curse flag record, `counteractBeatsCurse`, suppression state, plus the Foundry I/O for suppress/restore/remove and the token filter), extensions to the #987 grammar (`npc-save-outcome-parse.mjs`: `grantsItem`, `tokenFilter`, `immuneSeconds`, reviewed override) and effect builder (`save-outcome-effects.mjs`: curse flags, granted item, filter), an AI `suppressCurse` candidate in the `restrictCandidates` neighbourhood of `save-outcome-hooks.mjs`/`dungeon-combat.mjs`, and a `createChatMessage` listener for counteract results.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-curse-suppression-and-removal-design.md`

## Global Constraints

- **Existing facts (verified):** `damageTypeCurse` is built in `buildRuleElementOutcome` (`save-outcome-effects.mjs`, a `DamageAlteration` rule, `flags.saveOutcome = { kind: "damageTypeCurse", suppressible }`, description says "(not automated)" -- remove that phrase when suppression ships); effects are created by `createTimedEffectFromRules(combatant, item, target, rules, durationSeconds, { name, description, flags })` and tagged `agentSelfEffect` (#914) via `hasAgentFlags`; the combat-end cleanup removes `agentSelfEffect` items (grep `agentSelfEffect` in `dungeon-combat.mjs` for the cleanup function); the audit fixture `tests/fixtures/npc-save-ability-slice.json` has the two Curse of Darkness rows (`pathfinder-monster-core-2`, `Owb`, `Owb Prophet`) with `"expected": null`; the hooks pattern (`restrictionFor`, `restrictCandidates`, `buildEscapeSaveCandidate`, `executeEscapeSave`) in `save-outcome-hooks.mjs` is the model for the `suppressCurse` candidate; `rollCounteract({ modifier, dc, counteractorRank, targetRank, rng })` and `counteractRank(effect)` are in `scripts/counteract.mjs` (#1021).
- **Curse flags (spec):** `flags.pf2e-dungeon-crawl.curse = { sourceAbility, counteractLevel, counteractDC, suppressible, suppressedUntil, removableOnlyBy }`; `counteractLevel` = the originating actor's level (`ctx.combatant.actor.level`) unless the item text states a rank, `counteractDC` = the ability's save DC (`ctx.dc`); `removableOnlyBy` is `null` or `"wish"`; unlimited duration = `durationSeconds: null` (the existing `timedEffectDuration` -> `unit: "unlimited"`); an unlimited curse is **excluded from the combat-end agent-effect cleanup** (extend the cleanup's filter: skip items whose `flags...curse` exists and whose `system.duration.unit` is `unlimited`; timed curses are cleaned as before).
- **Suppression:** `suppressCurse(actor, effect, { round })`: sets `curse.suppressedUntil` to a marker for "the start of the creature's next turn" and disables the rule elements. **Discover the least invasive disable** (planning-time options: set the effect's `system.unidentified`/disabled-style flag; a `system.rules` swap that stashes the original rules in `flags...curse.stashedRules` and restores them; or the system's `ToggleProperty`/predicate -- choose the one that works on PF2e 8.5 effects and record it in a comment; the rules-swap is the fallback because it needs no system feature). Restore happens at that creature's next turn start (extend `onCombatantTurnStart` in `save-outcome-hooks.mjs`: for every curse on the combatant whose `suppressedUntil` is set, restore the rules and clear it) and at combat end. If disabling fails: the curse stays active, the GM is told why, the action is **not** spent.
- **AI candidate:** `{ id: "suppressCurse", type: "suppressCurse", cost: 1, effectId, name: "Suppress curse", summary }` offered when the actor has a `suppressible`, not-suppressed curse **and** `shouldSuppressCurse(actor, curse, bestAttack)` is true: harmful = the cursed damage type is one the creature is vulnerable to (weakness to it), or the creature's chosen best Strike/spell damage type differs from the cursed type (the curse would override it), else not offered (a neutral curse is left on). Planning-time heuristic; keep it a pure function with tests. A suppressed AI creature's candidate list is otherwise unchanged. Execution: `executeSuppressCurse(combatant, candidate, deps)` spends the action through the normal candidate path and announces.
- **Human suppression:** "Suppress curse (1 action)" -- **discover** the v14 mechanism for a button on an effect item (same discovery #1095 does for its air actions; reuse its result if #1095 has merged, else a GM/owner chat card button posted when the curse is applied, `flags.pf2e-dungeon-crawl.curseCard`). Clicking applies `suppressCurse` and, **if #1094's `appendWastedActions`-style tracker adapter exists** (`scripts/action-tracker-log.mjs`), logs a 1-cost system log entry labelled `Suppress curse`; if it does not exist yet, the action is only announced (note this in the PR, no dependency is added). Only the effect's owner/GM can click.
- **Removal (auto-detect):** a `createChatMessage` listener (GM client only) recognises the system's counteract result. **Discover** the exact shape in PF2e 8.5 (a `flags.pf2e.context.type` of `counteract-check` or the Counteract roll option on a spell/skill check; target from `context.target`/the message's `targets`; the rank/level from the origin item or the message `flags.pf2e.origin`; record real fixtures in `tests/fixtures/counteract-message-shapes.json`). `counteractBeatsCurse({ degree, counteractorRank, curseLevel, curseRank?, dc, total })` applies the PF2e rule through `counteractOutcome` (#1021) -- compare the check against `counteractDC` and ranks via `counteractRank({ level })`; on success remove the curse effect **and the items it granted** (`flags...curse.grantedItemIds`) and restore the token filter, announce. An unreadable message is ignored and logged (GM action remains the fallback).
- **GM action:** "Counteract curse" on the curse (same effect-action mechanism): prompts for the counteract modifier and rank, calls `rollCounteract({ modifier, dc: counteractDC, counteractorRank, targetRank: counteractRank({ level: counteractLevel }) })` and applies the same removal on `counteracted`. "Remove (Wish)" removes any curse unconditionally (GM only).
- **Wish variant:** `removableOnlyBy: "wish"`: ordinary counteract results (auto-detected or GM-rolled) are ignored with a note; a counteract message whose origin item slug is `wish` (the Wish ritual/spell item; **discover** its slug in the pf2e spells pack) or the GM "Remove (Wish)" removes it.
- **Curse of Darkness grammar (spec):** the failure-degree outcome gains `grantsItem: { uuid: "Compendium.pf2e.bestiary-ability-glossary-srd.Item.Light Blindness" }` (**verify the uuid** against the pack: `pf2e.bestiary-ability-glossary-srd`), `tokenFilter: "grayscale"`, `durationSeconds: null` and `immuneSeconds: 60` (temporary immunity applies regardless of the save result; reuse #935's immunity-window helper -- grep `immun` in `save-outcome-effects.mjs`/`dungeon-combat.mjs`). Add the new kinds to the parser's JSON grammar docs and `describeOutcomeEffect`. The two Owb rows in the audit fixture move from `expected: null` to `"auto"` (update the audit test's expectations and any ratchet counts). The caligni override: when the target actor's traits include `caligni`, the curse record gets `removableOnlyBy: "wish"` (a reviewed override keyed on the Owb text, living beside the other #987 overrides -- grep `override` in `npc-save-outcome-parse.mjs`; if none exists, a small `CURSE_OVERRIDES` table in `curse.mjs` with the reviewer noted).
- **Granted item and filter:** the Light Blindness item is created on the target from the compendium (id recorded in `grantedItemIds`); if it cannot be resolved the curse still applies and the GM is told. The grayscale filter is applied by a token-appearance helper in `curse.mjs` (**discover** the least invasive mechanism: a PIXI `ColorMatrixFilter` desaturate on the token mesh re-applied on `refreshToken`, driven by the curse flag so it survives reloads; fallback `texture.tint` to a gray); removed when the curse ends; failures are logged and never block the curse. Equipment coloration stays in the description only.
- **Never throw into combat:** all hooks wrapped, errors logged.
- **Out of scope:** #1208 (equipment coloration), #1209 (curse panel), #1210 (immunity display), #1211 (portrait recolor), non-curse counteracting, Wish ritual automation beyond recognising its item.
- **Architecture impact:** new module `scripts/curse.mjs` imported by `save-outcome-effects.mjs`, `save-outcome-hooks.mjs`, `dungeon-combat.mjs`, `module.mjs`; run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.25 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- An unlimited curse (Curse of Darkness) survives combat end, while a timed curse is still cleaned up exactly as before (Task 1 test).
- A curse suppressed this round comes back at the creature's next turn start with its original rules intact, and a failed disable leaves the curse active and the action unspent (Task 2 tests).
- A counteract roll that fails, targets a creature **without** a curse, or comes from an unreadable message removes nothing; a critical success against a higher-level curse removes it, a plain success against a higher-level curse does not (Task 3 tests).
- A caligni target ignores an ordinary counteract success but loses the curse to Remove (Wish) (Task 3 test); a non-caligni owb victim does not get the wish flag (Task 4 test).
- A Light Blindness item that cannot be resolved, or a filter that throws, still leaves the curse applied and tells the GM (Task 4 test); ending the curse removes the item and the filter (Tasks 3-4).

---

### Task 1: Curse flags, unlimited-duration survival and shared helpers

**Files:**
- Create: `scripts/curse.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (`damageTypeCurse` builder writes `flags.curse`; drop the "(not automated)" wording), `scripts/dungeon-combat.mjs` (combat-end agent-effect cleanup skips unlimited curses)
- Test: `tests/curse.test.mjs` (new), `tests/save-outcome-effects.test.mjs` (extend), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (extend for the cleanup)

**Interfaces:**
- `buildCurseRecord({ sourceAbility, actor, dc, rankHint, suppressible, removableOnlyBy = null }) -> { sourceAbility, counteractLevel, counteractDC, suppressible, suppressedUntil: null, removableOnlyBy, grantedItemIds: [] }`, `findCurses(actor) -> effect[]` (effects with `flags...curse`), `isUnlimitedCurse(effect) -> boolean`.

- [x] **Step 1: Write failing tests**: record built from a level-11 actor and DC 32 (level from the actor, DC from the context); `damageTypeCurse` application writes the record and keeps `suppressible`; `findCurses`/`isUnlimitedCurse`; combat-end cleanup removes a timed curse and keeps an unlimited one; **regression**: existing damage-type curse tests unchanged except the description wording.
- [x] **Step 2: Run** `npx vitest run tests/curse.test.mjs tests/save-outcome-effects.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1096: curse flags with counteract level/DC, unlimited curses survive combat end"
```

---

### Task 2: Suppression (AI candidate and human action)

**Files:**
- Modify: `scripts/curse.mjs` (`suppressCurse`, `restoreCurse`, `shouldSuppressCurse`), `scripts/save-outcome-hooks.mjs` (`onCombatantTurnStart` restores suppressed curses; `suppressCurseCandidates(actor, ctx)`, `executeSuppressCurse`), `scripts/dungeon-combat.mjs` (add the candidate beside `restrictCandidates`; execute branch beside `saveOutcomeEscape`), `scripts/module.mjs` (register the human action per Global Constraints)
- Test: `tests/curse-suppression.test.mjs` (new)

**Interfaces:**
- `suppressCurse(effect, { combat, combatant }) -> Promise<{ ok: boolean, reason?: string }>`, `restoreCurse(effect) -> Promise<boolean>`, `shouldSuppressCurse({ actor, curse, bestDamageType }) -> boolean` (pure), `suppressCurseCandidates(actor, ctx) -> candidate[]`, `executeSuppressCurse(combatant, candidate, deps) -> Promise<{ performed, text }>`.

- [x] **Step 1: Discovery**: pick the rule-disable mechanism (Global Constraints) by reading how the system treats an effect with an emptied `system.rules`/disabled flag; record the choice in a comment.
- [x] **Step 2: Write failing tests**: candidate offered only for a suppressible, not-suppressed curse and only when `shouldSuppressCurse`; cost 1; suppression stashes and empties the rules and sets `suppressedUntil`; restore at that combatant's next turn start puts the original rules back and clears the marker (and a second restore is a no-op); a throwing update leaves the curse untouched and returns `{ ok: false }` with the action not spent; human action path applies the same call and, with the tracker adapter module present, logs a 1-cost entry (mock the adapter import); All Becomes Flame text end to end through the existing parser keeps `suppressible`.
- [x] **Step 3: Run** `npx vitest run tests/curse-suppression.test.mjs tests/save-outcome*.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces.
- [x] **Step 5: Run** `npx vitest run tests/curse*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1096: suppress a suppressible curse for a round (AI candidate and player action)"
```

---

### Task 3: Counteract-based removal, GM actions and the Wish variant

**Files:**
- Create: `tests/fixtures/counteract-message-shapes.json`
- Modify: `scripts/curse.mjs` (`classifyCounteractMessage`, `counteractBeatsCurse`, `removeCurse`), `scripts/module.mjs` (register the `createChatMessage` listener and the GM actions)
- Test: `tests/curse-removal.test.mjs` (new)

**Interfaces:**
- `classifyCounteractMessage(message) -> { targetActorId, degree, total, counteractorRank, originSlug } | null` (pure, never throws), `counteractBeatsCurse({ result, curse }) -> boolean` using `counteractOutcome` from `counteract.mjs`, `removeCurse(effect, { reason }) -> Promise` (deletes the effect, its `grantedItemIds`, clears the token filter, announces), `handleCounteractMessage(message, deps)` (GM client only), `gmCounteractCurse(effect, { modifier, rank }, deps)`, `gmRemoveWish(effect)`.

- [x] **Step 1: Discovery**: capture a real counteract card from PF2e 8.5 (a Dispel/Remove Curse-style spell cast or the system's counteract button; `foundry-rest` skill if live) into the fixture file and note the flag paths in a comment.
- [x] **Step 2: Write failing tests**: success removes the curse and its granted items and announces; failure leaves it; no curse on the target does nothing; rank/level edges (equal rank success, one rank higher success vs critical success, three higher critical, failure only vs lower); unreadable message ignored with a logged error; `removableOnlyBy: "wish"` ignores an ordinary success with a note but a message whose origin slug is `wish` removes it; GM counteract action calls `rollCounteract` with the chosen modifier (injected rng) and applies the same rule; "Remove (Wish)" removes unconditionally; non-GM clients ignore everything.
- [x] **Step 3: Run** `npx vitest run tests/curse-removal.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces.
- [x] **Step 5: Run** `npx vitest run tests/curse*.test.mjs tests/counteract*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1096: remove curses through counteract results and GM actions, with a Wish-only variant"
```

---

### Task 4: Curse of Darkness (grammar, granted item, grayscale, immunity, caligni override)

**Files:**
- Modify: `scripts/npc-save-outcome-parse.mjs` (grammar: `grantsItem`, `tokenFilter`, `immuneSeconds`; `describeOutcomeEffect`; the Owb rule), `scripts/save-outcome-effects.mjs` (apply granted item, filter, immunity window; record `grantedItemIds`), `scripts/curse.mjs` (token filter helper, `CURSE_OVERRIDES`), `tests/fixtures/npc-save-ability-slice.json` (two rows `expected: "auto"`)
- Test: `tests/npc-save-outcome-parse.test.mjs` (extend), `tests/save-outcome-effects.test.mjs` (extend), `tests/curse-darkness.test.mjs` (new)

**Interfaces:**
- Parser: the Curse of Darkness text yields a failure-degree effect `{ kind: "curseOfDarkness"?` -- **use the existing `damageTypeCurse`-style shape** or a new kind named `traitCurse` (choose the smaller change; name it in the grammar comment) with `{ grantsItem, tokenFilter: "grayscale", durationSeconds: null, immuneSeconds: 60, removableOnly?: "caliniOverride" }`; `applyTokenFilter(token, "grayscale")`/`clearTokenFilter(token)`.

- [x] **Step 1: Write failing tests**: both Owb texts parse to the effect with all four fields and the fixture expectation is `auto`; applying it creates the curse effect (unlimited), the Light Blindness item (id recorded in `grantedItemIds`), the filter, and the 60-second immunity window **even on a successful save**; caligni target -> `removableOnlyBy: "wish"`, other target -> `null`; unresolved compendium item or a throwing filter -> curse still applies, GM told; ending the curse (Task 3's `removeCurse`) removes the item and filter; near-miss text stays `reportOnly`; all other fixture rows unchanged (audit ratchet).
- [x] **Step 2: Run** `npx vitest run tests/npc-save-outcome-parse.test.mjs tests/save-outcome-effects.test.mjs tests/curse-darkness.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (verify the Light Blindness uuid against the pack first).
- [x] **Step 4: Run** `npx vitest run tests/curse*.test.mjs tests/npc-save-outcome-parse.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1096: Curse of Darkness grants Light Blindness and a grayscale token, unremovable on caligni"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [x] **Step 1:** Run the `update-architecture-docs` skill (new `curse.mjs` and its importers); add one sentence on curse suppression/removal to the save-outcome paragraph.
- [x] **Step 2:** (SKIPPED by instruction: worker-2 bumps `module.json` at merge) Bump `module.json` `version` (patch).
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1096: docs and version for curse suppression and removal"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). All Becomes Flame: an AI creature suppresses it for a round when harmful and it returns at its next turn; a player's suppress button works. A counteract result from a spell removes an "until removed" curse; a failed one does not. A Curse of Darkness failure grants Light Blindness and a grayscale token that clear when counteracted; a caligni target ignores an ordinary successful counteract but loses it to Remove (Wish); the curse persists past combat end.

## Self-review

- Spec coverage: curse flags and unlimited survival (Task 1); AI/human suppression, expiry, failure handling (Task 2); auto-detected counteract, GM action, Wish variant (Task 3); Curse of Darkness grammar, granted item, filter, immunity, caligni override and audit-fixture move to `auto` (Task 4); error handling (unreadable messages, unresolved item, filter failure, failed disable, hooks never throw) across tasks; docs (Task 5).
- Deviations (planning-time): the rule-disable mechanism and the counteract message shape are discovered, with a rules-swap fallback for suppression; the human button reuses #1095's effect-action mechanism or a chat-card button; the tracker log is optional (used only if #1094's adapter has merged) so the plans have no hard ordering; the AI suppress heuristic is a pure function (vulnerable to the cursed type, or the curse overrides a better damage type).
- Names consistent: `curse.mjs`, `buildCurseRecord`, `findCurses`, `isUnlimitedCurse`, `suppressCurse`, `restoreCurse`, `shouldSuppressCurse`, `suppressCurseCandidates`, `executeSuppressCurse`, `classifyCounteractMessage`, `counteractBeatsCurse`, `removeCurse`, `handleCounteractMessage`, `gmCounteractCurse`, `gmRemoveWish`, `applyTokenFilter`, `clearTokenFilter`, `CURSE_OVERRIDES`, `grantedItemIds`, `removableOnlyBy`.
