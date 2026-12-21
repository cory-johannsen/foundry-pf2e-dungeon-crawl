# Owned-item Choice Allow-lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admit Ghost Strike, Starlit Transformation, Prayer-Touched Weapon and Tail Toxin (feats whose ChoiceSet picks one of the actor's own weapons), keep Poison Weapon off with its reason, and add the `equippedOnly` entry field and the flagless-ChoiceSet default.

**Architecture:** Four entries in `CHOICE_EFFECT_ALLOWLIST` (`scripts/feat-effect-choices.mjs`). A new optional entry field `equippedOnly: true` restricts `ownedItems` options to equipped weapons. `selectChoice` mirrors a ChoiceSet that has no `flag` under the camel-cased effect slug, as pf2e does. Prayer-Touched Weapon reuses `requiresDivineSlotCast` plus a `lastAction` check. Five rows go into the shared review record.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-owned-item-choice-allowlists-design.md` (Refs #3213, stays open as the tracker).

**Depends on:** the stance plan (#3205 to #3209, plan PR #3311), which creates `tests/fixtures/stance-choice-review.json` and `tests/stance-choice-review.test.mjs`. If that implementation has not merged when the worker starts, wait (the dispatcher holds this ticket `blocked`), then re-read the merged files and use their real names and row shape.

## Global Constraints

- Refs #3213, stays open: no closing keyword anywhere.
- `applyChoice` takes one ChoiceSet and one pick, so Ghost Strike's level-10 "two weapons" stays one weapon.
- `allowedChoices` (a fixed value list) does not apply to these entries: the choice is an item id.
- Poison Weapon (rogue 4) stays off: the module does not model poison items. Reason recorded.
- `scripts/dungeon-combat.mjs` is frozen (#2388): any turn-state change goes in `agent-feature-state.mjs` or a new module, with at most a one-line call site.
- Agents never bump `module.json`.
- Architecture impact: none (a field and a default in an existing module; no new imports).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| `ownedItems` choice value | the weapon's item id (string) | n/a | read in `legalChoices` (`value: item.id`) |
| `item.system.equipped` | `carryType` a string (`held`, `worn`, `stowed`) and `value` a boolean | `equipped` may be absent on pack items | live actor with weapons; `itemRollOptions` already reads both |
| ChoiceSet `flag` | undefined on Tail Toxin's effect; the system's default is the camel-cased item slug (`effectTailToxin`) | same | Task 2 Step 1, a live effect item |
| `rulesSelections` | `flags.pf2e.rulesSelections`, keyed by flag | n/a | live effect item |
| turn state `lastAction` | `{ type, index, strike, spellstrike? }` (`agent-candidates.mjs` `lastActionTypeOf`) | n/a | `agent-candidates.mjs:94-135` |

Fixtures give a live actor with weapons in several carry types and a flagless effect source alongside the compendium shape.

## Review Focus

- Tail Toxin or Prayer-Touched Weapon with the only weapon stowed: no legal option, so no offer (never a dropped or empty prompt).
- Tail Toxin's persistent poison applies: the selection is mirrored under the slug-derived flag the damage rule reads.
- `selectChoice` on a ChoiceSet that already has a string `flag` is unchanged (no regression for the existing entries).
- Prayer-Touched Weapon is not offered after a cantrip, a non-divine cast, or a Strike as the latest action.
- Ghost Strike offers melee weapons only, not ranged or unarmed.

---

### Task 1: `equippedOnly`, the flagless default, and Ghost Strike / Starlit Transformation

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`CHOICE_EFFECT_ALLOWLIST`, `legalChoices` or `restrictChoices`, `selectChoice`), `tests/fixtures/stance-choice-review.json`
- Test: `tests/feat-effect-choices.test.mjs`, `tests/stance-choice-review.test.mjs` (extend), `tests/choice-effects-audit-ratchet.test.mjs`

**Interfaces:**
- Consumes: `legalChoices(effectSource, actor, localize)`, `restrictChoices(options, config, ctx)` (the callers `combat-leaves-2.mjs` and `applyChoice` resolve it), `selectChoice(effectSource, ruleIndex, value)`.
- Produces: entry field `equippedOnly` (boolean, optional); `selectChoice` mirrors a flagless ChoiceSet's selection under `camelCase(effectSource.slug)` (confirm the source of the slug in Step 1: `effectSource.system.slug` or `effectSource.slug`); allow-list entries for Ghost Strike and Starlit Transformation (keys are the action item slugs from `tests/fixtures/choice-effects-audit.json`).

- [ ] **Step 1: Confirm the flagless default live (read-only, ops-verifier).** On a live Tail Toxin effect item, read the ChoiceSet rule (`flag` undefined?), the item slug, and the damage rule's selector for the selection (`effectTailToxin`). Record in the test file header; if the system does not default the flag as the spec says, stop and message the planner.
- [ ] **Step 2: Write the failing tests.**
  - `legalChoices`/`restrictChoices` with `equippedOnly: true`: a live actor with one held, one worn and one stowed weapon returns only the held weapon (and worn if the carry type is `worn`, matching `itemRollOptions`); without the flag all three are legal.
  - `selectChoice` on a flagless ChoiceSet with slug `effect-tail-toxin` writes `flags.pf2e.rulesSelections.effectTailToxin`; a ChoiceSet with a string `flag` is unchanged.
  - Ghost Strike keeps melee weapons only (the pack predicate does this: use the compendium-shaped ChoiceSet with live-shaped actor items, including a ranged and an unarmed item).
  - Starlit Transformation is in the allow-list with no `equippedOnly`.
  - Record test: rows for all five feats exist; Poison Weapon is `off` with a non-empty reason; each non-off row has an allow-list entry.
- [ ] **Step 3: Run** `npx vitest run tests/feat-effect-choices.test.mjs tests/stance-choice-review.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the `equippedOnly` filter (an `ownedItems` option survives when its item is held or worn by the same rule `itemRollOptions` uses, so the two cannot disagree; keep it in one helper), the `selectChoice` default, and the two entries with `note` citing the pack text (Ghost Strike: ghost touch rune for 10 minutes, melee weapons; Starlit Transformation: +1 status bonus to the weapon's damage, the starlight Strike option stays a toggle that is off by default). Add the five fixture rows (Poison Weapon off, reason: "needs a prepared simple injury poison (daily preparation equal to level); the module does not model poison items, so offering it would grant 1d4, 2d4 or 4d4 poison damage the creature never prepared").
- [ ] **Step 5: Run** the two files and `tests/choice-effects-audit-ratchet.test.mjs` (regenerate its fixture with `tools/audit-choice-effects.mjs` if feats moved, and include the diff). Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3213): equippedOnly, flagless ChoiceSet default, Ghost Strike and Starlit Transformation` (Refs #3213, stays open).

### Task 2: Prayer-Touched Weapon and Tail Toxin

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (two entries), `scripts/agent-feature-state.mjs` (the `lastAction` check, and a small flag only if needed), the vocabulary caller that already reads `requiresDivineSlotCast` (find it with `grep -n requiresDivineSlotCast scripts`; `combat-leaves-2.mjs` is frozen-adjacent, so a one-line call site only)
- Test: `tests/feat-effect-choices.test.mjs`, `tests/agent-feature-state*.test.mjs` (the file that covers `requiresDivineSlotCast`; find it with grep), `tests/stance-choice-review.test.mjs`

**Interfaces:**
- Consumes: `equippedOnly` and the `selectChoice` default from Task 1; `divineSlotCastThisTurn` (`agent-feature-state.mjs` ~243-258) and `turnState.lastAction`.
- Produces: the entries `prayer-touched-weapon` (`requiresDivineSlotCast: true`, `equippedOnly: true`) and `tail-toxin` (`equippedOnly: true`), and a predicate "the most recent action was a non-cantrip divine spell cast" used with `requiresDivineSlotCast`.

- [ ] **Step 1: Check whether `lastAction` identifies the cast.** Read `lastActionTypeOf` and `divineSlotCastThisTurn`: if `lastAction.type` distinguishes a spell cast and the divine-slot flag was set by that same action, no new flag is needed. If not, add one boolean to the turn state set where `divineSlotCastThisTurn` is set (`lastActionWasDivineSlotCast`), cleared by any later action. Record which path in the test header.
- [ ] **Step 2: Write the failing tests:** Prayer-Touched Weapon is offered right after a divine-slot cast and not after the cast then a Strike, after a cantrip, after a non-divine slot cast, or at turn start; Prayer-Touched and Tail Toxin offer only held or worn weapons (stowed-only actor: not offered); Tail Toxin's built effect carries `rulesSelections.effectTailToxin` equal to the chosen item id (end-to-end through `applyChoice` with the live-shaped actor).
- [ ] **Step 3: Run** the three files. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** per Step 1's path, and the two entries (notes citing the pack text: extra 1d6 vitality until end of turn once per turn; persistent poison damage equal to level on the next hit, once per day).
- [ ] **Step 5: Run** the touched tests, `tests/choice-effects-audit-ratchet.test.mjs`, the `dungeon-combat.mjs` source-pin tests if `dungeon-combat.mjs` is read by any test (grep `readFileSync` for it), then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3213): Prayer-Touched Weapon and Tail Toxin` (Refs #3213, stays open).

### Gate

World reload needed. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, confirms Tail Toxin's persistent poison applies on the next hit of an AI kobold (the proof that the flag mirror works), and that Prayer-Touched Weapon is offered only after a divine-slot cast. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3213, stays open".

## Self-review

- Spec coverage: four admitted feats (Tasks 1-2), `equippedOnly` (Task 1, used in Task 2), flagless default with its live check (Task 1), `lastAction` check and the conditional flag (Task 2), Poison Weapon off with its reason (Task 1).
- Dependency on the stance plan's record stated up front.
- Types: `equippedOnly` boolean and the `selectChoice` signature are unchanged; only behavior is added.
