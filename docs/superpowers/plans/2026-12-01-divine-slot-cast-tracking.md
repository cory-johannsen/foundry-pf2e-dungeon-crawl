# Divine-Slot Cast Tracking and Divine Weapon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record, per AI combatant per turn, that a cast resolved using a divine spell slot, and offer the Divine Weapon free action only after such a cast, once per turn.

**Architecture:** A new `divineSlotCastThisTurn` field rides the existing turn-scoped `agentTurnState` flag (round/turn tagging resets it). A pure classifier `isDivineSlotCast(entry, spell)` decides what counts. The one candidate-execution tail in `dungeon-combat.mjs` sets the field after a resolved cast. `divine-weapon` joins `CHOICE_EFFECT_ALLOWLIST` with a `requiresDivineSlotCast` gate that `buildFeatVocabulary` enforces. Because the model's feat picks are fetched once per turn, the tail also invalidates `maneuverPicks` when the cast newly makes Divine Weapon available, so the next decision sees it.

**Tech Stack:** Foundry VTT v13 module, ES modules, Vitest (node environment, stubs).

**Spec:** `docs/superpowers/specs/2026-12-01-divine-slot-cast-tracking-design.md` (issue #1343). This plan adds one thing the spec does not address: the once-per-turn picks invalidation (Task 4), recorded below under Review Focus.

## Global Constraints

- AI-run casts only: no `createChatMessage` hook, no player-cast tracking. (spec Non-goals, Resolved decision 2)
- `isDivineSlotCast` is true only for: entry tradition `divine`, entry type prepared or spontaneous (not focus, innate, charges, ritual), spell not a cantrip. Plain data in, boolean out. (spec The classifier)
- Record only after a cast that actually resolved; an unperformed/skipped candidate returns early and never records. The field is never set back to false within the turn. (spec Anti-goals, Recording)
- Divine Weapon is offered only while `turnState.divineSlotCastThisTurn` is true, as a free action, once per turn. Once-per-turn comes from the existing "already has the effect" gate (`actorAlreadyHasEffectFrom`) plus the feat's own frequency check; do not invent a new mechanism. (spec Offering)
- The existing Divine Weapon `ownedItems` ChoiceSet resolver is reused unchanged; no equipped non-unarmed weapon means not offered. (spec Offering)
- `getAgentTurnState`/`setAgentTurnState` round-trip the field with default `false`; no extra reset code. (spec State)
- No `scripts/` imports change. Bump `module.json` `version` (patch) from the current `origin/main` value at merge time, never reuse a number. (CLAUDE.md)
- Work in a git worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Run `npx vitest run` before each commit. (CLAUDE.md)

## Review Focus

- **Picks invalidation (plan addition):** `maneuverPicks` is fetched once per turn (before any cast), so without Task 4 the model could never pick Divine Weapon. Task 4 sets `maneuverPicks: null` only when this cast flipped `divineSlotCastThisTurn` false -> true AND the actor owns an offerable `divine-weapon` feat, costing at most one extra model call on that turn; casters without the feat behave exactly as today.
- Cantrip, focus, innate, non-divine casts never set the field. (Task 1)
- A new turn reads `false` (stored round/turn mismatch). (Task 2)
- Divine Weapon absent without the cast, present after it, absent again once its effect is active. (Tasks 3, 4)
- The #991 coverage fixtures flip `divine-weapon` from deferred to supported. (Task 3)

---

### Task 1: `isDivineSlotCast` classifier

**Files:**
- Modify: `scripts/agent-candidates.mjs`
- Test: `tests/divine-slot-cast.test.mjs` (new)

**Interfaces:**
- Produces: `isDivineSlotCast(entry, spell): boolean`. `entry` exposes `system.tradition.value` and `system.prepared.value` (the PF2e spellcasting-entry type: `prepared`, `spontaneous`, `focus`, `innate`, `charges`, `ritual`); `spell` exposes `system.traits.value` (includes `cantrip`) and/or `isCantrip`. Missing/unknown data returns `false` (never default to counting).

- [ ] **Step 1: Write failing tests:** divine prepared and divine spontaneous slot spell -> true; cantrip (via the `cantrip` trait or `isCantrip`) -> false; focus, innate, charges, ritual entries -> false; arcane, occult and primal slot casts -> false; `null`/`undefined` entry or spell, or an entry with no tradition -> false. Confirm the real field names against an existing test fixture or `tests/` stub for spellcasting entries before fixing them (grep `prepared` / `tradition` in `scripts/dungeon-combat.mjs` spell code).
- [ ] **Step 2: Run** `npx vitest run tests/divine-slot-cast.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** the pure helper.
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1343: divine slot cast classifier`.

### Task 2: Turn-state field

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`initAgentTurnState`, L32)
- Modify: `scripts/dungeon-combat.mjs` (`getAgentTurnState` ~L5034, `setAgentTurnState` ~L5059)
- Test: `tests/divine-slot-cast.test.mjs`

**Interfaces:**
- Produces: `divineSlotCastThisTurn` on the turn state object: `initAgentTurnState()` returns it `false`; `getAgentTurnState` reads `stored.divineSlotCastThisTurn ?? false`; `setAgentTurnState` writes `turnState.divineSlotCastThisTurn ?? false`.

- [ ] **Step 1: Write failing tests:** `initAgentTurnState().divineSlotCastThisTurn === false` (and the existing `initAgentTurnState` toEqual-style tests are updated for the new key); a set/get round trip through a stub combat (same stub style as `tests/dungeon-combat-agent-feat-pending.test.mjs`) preserves `true`; after the stub combat's `round` or `turn` changes, the field reads `false`. If `getAgentTurnState`/`setAgentTurnState` are not exported, test through the nearest exported path the neighboring tests use rather than exporting them.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the three one-line changes.
- [ ] **Step 4: Run** the new file, `npx vitest run tests/agent-candidates*.test.mjs` and the full suite — fix any existing test that asserts the exact shape of the turn state.
- [ ] **Step 5: Commit** `#1343: divine slot cast turn-state field`.

### Task 3: Switch Divine Weapon on behind a gate

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`CHOICE_EFFECT_ALLOWLIST`, header comment L22-27)
- Modify: `scripts/dungeon-combat.mjs` (`choiceSelfEffectEntries` ~L4219: carry the gate onto each entry)
- Modify: `scripts/agent-candidates.mjs` (`buildFeatVocabulary` selfEffect loop, ~L1184)
- Modify: `tests/choice-granted-item-effects-coverage.test.mjs`, `tests/marked-target-audit.test.mjs`, `tests/feat-effect-choices.test.mjs` (as needed)
- Test: `tests/divine-slot-cast.test.mjs`

**Interfaces:**
- Produces: `CHOICE_EFFECT_ALLOWLIST["divine-weapon"] = { allowDays: false, requiresRaging: false, endsWithCombat: false, requiresDivineSlotCast: true, note: "..." }` (note names the +1d4 weapon damage trade-off, taken from the effect's rules; keep it factual). Entries produced by `choiceSelfEffectEntries` carry `requiresDivineSlotCast: true` when the config says so. `buildFeatVocabulary` skips an entry with `requiresDivineSlotCast` unless `turnState?.divineSlotCastThisTurn` is true. The header comment stops saying Divine Weapon is "deliberately absent".

- [ ] **Step 1: Write failing tests:** `buildFeatVocabulary` with a gated entry: absent when `turnState.divineSlotCastThisTurn` is false or `turnState` is null, present when true; an ungated entry is unaffected either way; `CHOICE_EFFECT_ALLOWLIST` contains `divine-weapon` with `requiresDivineSlotCast: true`. Flip the coverage fixture in `tests/choice-granted-item-effects-coverage.test.mjs` from `deferred` to `supported` and confirm its ratchet test (reachable set = supported feats) passes; update `tests/marked-target-audit.test.mjs`'s `divine-weapon` row only if its route actually changes (the target classification should not change; leave it if the test still passes and its note stays accurate).
- [ ] **Step 2: Run** `npx vitest run tests/divine-slot-cast.test.mjs tests/choice-granted-item-effects-coverage.test.mjs tests/marked-target-audit.test.mjs tests/feat-effect-choices.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement.** Verify against `tests/fixtures/choice-granted-effects-real.json` that the real Effect: Divine Weapon passes `isUnsafeChoiceEffect` and its ChoiceSet resolves through `legalChoices` to equipped non-unarmed weapons (the existing `feat-effect-choices.test.mjs` L38 and L79 cases already pin this; extend only if a gap shows).
- [ ] **Step 4: Run** the four files and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1343: offer Divine Weapon after a divine slot cast`.

### Task 4: Record at the execution tail and refresh picks

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (candidate-execution tail ~L13820-13842, around `applyCandidateToTurnState`/`recordLastAction`/`setAgentTurnState`)
- Test: `tests/divine-slot-cast.test.mjs`

**Interfaces:**
- Consumes: Tasks 1-3.
- Produces: pure exported helper `divineSlotCastRecorded({ candidate, executionResult, actor, turnState }): { divineSlotCastThisTurn: boolean, offerChanged: boolean }` — `divineSlotCastThisTurn` is `turnState.divineSlotCastThisTurn || (cast resolved && isDivineSlotCast(entry, spell))`; `offerChanged` is true only when the field flips false -> true. A candidate is "a cast" when its `type` is one of the spell-casting candidate types the tail already dispatches (`castSpell`-family: every branch that calls a `cast*AndApply` helper with `candidate.spellId`/`candidate.entryId`; enumerate them from the dispatch block ~L13590-13760, and exclude `breathWeapon`, `multiStrike`, NPC abilities and feats). "Resolved" = the branch ran (the `executionResult` is not `undefined`/`null` and not `{ performed: false }`); inspect each `cast*AndApply` return to pick the right test and unit-test it. The spell is `actor.items.get(candidate.spellId)` and the entry `actor.spellcasting.get(candidate.entryId)` (the same lookups the `cast*` helpers use; confirm).
- At the tail: compute `divineSlotCastRecorded(...)`; pass `divineSlotCastThisTurn` into `nextTurnState`; when `offerChanged` and the actor owns an offerable Divine Weapon (cheap check: the actor has an item with slug `divine-weapon` and no active Divine Weapon effect), also set `maneuverPicks: null` on `nextTurnState` before `setAgentTurnState`. `applyCandidateToTurnState`/`recordLastAction` must carry the new field through unchanged (assert in a test).

- [ ] **Step 1: Write failing tests:** a resolved divine prepared/spontaneous slot cast sets the field and reports `offerChanged`; a second such cast keeps it true with `offerChanged: false`; a cantrip, focus, innate and arcane cast do not set it; a candidate with `executionResult` undefined/`{performed:false}` does not; a non-cast candidate (strike, feat) does not; the field is never cleared by a later non-cast candidate (`turnState` true in, true out). `applyCandidateToTurnState` and `recordLastAction` outputs retain `divineSlotCastThisTurn`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the helper and the tail wiring; keep the tail change to a few lines.
- [ ] **Step 4: Run** the file and the full suite — expect PASS.
- [ ] **Step 5: Commit** `#1343: record divine slot casts at the execution tail`.

### Task 5: Version bump, ship and verification

**Files:**
- Modify: `module.json`

- [ ] **Step 1: Bump** `module.json` `version` by one patch from the value on current `origin/main`. Run `update-architecture-docs`; expected: no change.
- [ ] **Step 2: Run** `npx vitest run` — expect PASS.
- [ ] **Step 3: PR** with an explicit `gh pr merge --squash --subject/--body` and no closing keyword. After merge: apply `verification`, remove `in progress` and `claimed`, keep #1343 open.
- [ ] **Step 4: Live check:** an AI cleric with Divine Weapon and an equipped weapon casts a divine slot spell on its turn; Divine Weapon is then offered, applies to the chosen weapon at no action cost, and is not offered again that turn; after a cantrip or a non-divine cast it is not offered; an AI divine caster without the feat takes no extra model call. Close #1343 only after this passes.
