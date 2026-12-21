# Ninth Army Bodyguard's Defense Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model the Ninth Army Bodyguard's 2-action "Bodyguard's Defense" as written: a creature within 30 feet that the bodyguard can see and hear gains +2 circumstance AC only while the bodyguard is adjacent to it and can act, the bonus returning if the pair separate and re-adjoin before the bodyguard's next turn.

**Architecture:** A new reviewed-entry parameter `whileAdjacent: true` (beside `endsWhenNotAdjacent`) keeps the created effect for its full duration and adds a flag-driven `RollOption` rule plus a predicate on the +2 `FlatModifier`; the module toggles the flag on token moves (through the #3178 destination helper), turn changes and condition changes. A new reviewed filter `userSeesAndHearsTarget` in the single-ally table gates the 30-foot target. A hash-pinned entry replaces the `LEFT_OUT` row.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest, JSON schema `data/schema/npc-ally-single-effects.schema.json`.

**Spec:** `docs/superpowers/specs/2026-12-20-bodyguard-conditional-adjacent-effect-design.md` (Refs #3224, stays open as the tracker).

**Depends on:** #3177 and #3178, both merged (`scripts/token-destination.mjs` ships `noteArrival` and `positionOf`, and `troop-defence-hooks.mjs` already uses them). Re-read those files; this plan builds on their merged shape.

## Global Constraints

- Refs #3224, stays open: no closing keyword anywhere.
- No change to the other bodyguards' entry (their "until no longer adjacent" ends the effect for good). The 5-foot `endsWhenNotAdjacent` approximation of this feat was refused as a rules deviation.
- The effect keeps its full duration (the linked `Effect: Bodyguard's Defense`: fixed +2 circumstance AC, 1 round, expiry turn-start); only the +2 toggles.
- Allies only and no `includeSelf`: the text needs the bodyguard adjacent to the chosen creature (same precedent as the Clockwork Infantry entry, #2270; the entry note records that the text says "creature" while only allies are offered).
- The Ninth Army Bodyguard's "Bodyguard's Defense" row leaves `LEFT_OUT` in `scripts/npc-ally-single-table.mjs`.
- The module's footprint-aware adjacency test (`chebyshevSquares(...) <= 1` via `positionOf`) is the only adjacency test; a v14 `updateToken` reports the destination at move start, so positions are read through `positionOf`.
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is frozen (#2388) and is not touched.
- Architecture impact: none expected; Task 1 checks whether an import edge was added and, if so, refreshes the prose and GROUPS list of `docs/architecture.md` (never the generated Mermaid block).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Token position | a v14 `updateToken` payload carries the destination; the document keeps the old position until the animation lands | n/a | `token-destination.mjs` (`movementDestination`, `positionOf`) |
| Effect flags | module flags under `flags.pf2e-dungeon-crawl` on the effect item | n/a | `troop-defence.mjs` `withEndFlags` |
| Bodyguard conditions | `actor.itemTypes.condition` (slug, `active`) read through `actorHasCondition`; `cannotActNow(actor)` | n/a | `combat-leaves.mjs:3591` |
| `RollOption` rule value from an item flag | to be confirmed (Task 1 Step 1): pf2e resolves `{item|flags.pf2e-dungeon-crawl.<flag>}` in a rule's `value` | the pack effect has no RollOption | read-only live query |
| Effect rules | `system.rules`: `FlatModifier` `ac` circumstance +2, `duration 1 round` | same (`IfUod2VxNmZMGGPq`) | pack data in `~/pf2e-data` tag `pf2e-8.7.2` |

Fixtures use a live NPC actor holding the feat, a token pair at several distances, a bodyguard that becomes Unconscious mid-duration, and a separate-then-re-adjoin sequence, alongside the pack shape.

## Review Focus

- Separate then re-adjoin within the duration: the +2 turns off, then back on, and the effect is never deleted.
- The bodyguard becomes Unconscious, Paralyzed or otherwise unable to act mid-duration: the +2 turns off; it returns when the condition ends and they are still adjacent.
- The chosen creature is not adjacent when picked: the effect is still created (bonus off), and turns on once adjacent.
- A missing token (bodyguard or creature left the scene) removes the effect.
- The target is beyond 30 feet, or without line of sight, or the bodyguard is blinded or deafened, or the target is silenced: not offered.
- A stale move payload: the flag reflects the arrival position (a move starting adjacent and ending away must turn it off at once).

---

### Task 1: The `whileAdjacent` conditional effect

**Files:**
- Modify: `scripts/troop-defence.mjs` (`withEndFlags`, a new `syncWhileAdjacent`), `scripts/troop-defence-hooks.mjs` (the three handlers and a condition-change hook), `scripts/npc-ally-single-table.mjs` (`noExtra` list, `whileAdjacent` validation, `descriptorFromSingleEntry`), `data/schema/npc-ally-single-effects.schema.json`, `scripts/combat-leaves-4.mjs` only if `applyNpcAllyEffect` builds the effect source outside `withEndFlags` (re-read first; keep any edit to a one-liner)
- Test: `tests/troop-defence-destination.test.mjs`, `tests/raise-defenses-table.test.mjs`, `tests/npc-bodyguard-activate-defenses-3042.test.mjs` (extend), `tests/troop-defence-while-adjacent.test.mjs` (create)

**Interfaces:**
- Consumes: `positionOf(tokenDoc)`, `noteArrival(tokenDoc, changes)` (`token-destination.mjs`); `cannotActNow(actor)` (`combat-leaves.mjs`); `isAdjacent` as injected today.
- Produces: constant `WHILE_ADJACENT = "whileAdjacent"`; the effect flag `flags.pf2e-dungeon-crawl.whileAdjacent = { sourceTokenId, targetTokenId, active: boolean }`; `withEndFlags(source, params, combatant, target)` additionally, when `params.whileAdjacent === true` and the target is another token, stamps that flag (`active` computed by the caller's adjacency and `cannotActNow` at creation) and adds a `RollOption` rule `{ key: "RollOption", domain: "all", option: "bodyguard-defence-active", value: "{item|flags.pf2e-dungeon-crawl.whileAdjacent.active}" }` and the predicate `["bodyguard-defence-active"]` on the +2 `FlatModifier` (the exact option name is the builder's, kept in one constant); `syncWhileAdjacent(scene, { isAdjacent, cannotAct, tokenId = null }) -> Promise<number>` (number of effects whose flag changed, never throws, idempotent, removes the effect when either token is gone).

- [x] **Step 1: Live check, read-only (ops-verifier).** *(Settled from the pf2e 8.7.2 source instead: a boolean flag resolves to the truthy string "false"; the flag carries a numeric `on` (0/1) that the RollOption reads. Live confirmation is left to the ops-verifier's toggling check.)* In the zz scratch scope, confirm that pf2e 8.7.2 resolves a `RollOption` `value` of `{item|flags.pf2e-dungeon-crawl.<path>}` from an item flag (build a throwaway effect with the rule; read `actor.getRollOptions()` before and after the flag is updated). Record the answer in the test header. If it does not resolve, the fallback is: `syncWhileAdjacent` rewrites the effect's rules (`system.rules`: enable or remove the predicate or the modifier) on each change instead of flipping a flag, and the flag stays as the module's own record; the tests below hold either way (they assert the effective bonus, not the mechanism).
- [x] **Step 2: Write the failing tests.**
  - `withEndFlags` with `whileAdjacent: true` stamps the flag with both token ids and adds the RollOption rule and the predicate; without it the source is unchanged; a self-targeted effect (target === combatant) gets nothing.
  - `syncWhileAdjacent` (live-shaped tokens, `isAdjacent` and `cannotAct` injected): adjacent and able → `active` true; separated → false and the effect still exists; re-adjoined → true again; bodyguard unable to act → false; able again and adjacent → true; a missing token → effect removed; `tokenId` limits the check to records naming it; a second run changes nothing (idempotent).
  - Destination: a move payload that starts adjacent and ends away sets `active` false through `handleTokenMoved` (`positionOf` reads the pending destination).
  - Turn boundary: `handleTurnBoundary` re-syncs every record.
  - Condition hook: creating or deleting a can't-act condition on the bodyguard re-syncs that bodyguard's records.
  - Table: `whileAdjacent` is accepted only as `true`, rejected with `endsWhenNotAdjacent` on the same entry, and `descriptorFromSingleEntry` copies it into `params`.
- [x] **Step 3: Run** `npx vitest run tests/troop-defence-while-adjacent.test.mjs tests/troop-defence-destination.test.mjs tests/raise-defenses-table.test.mjs tests/npc-bodyguard-activate-defenses-3042.test.mjs`. Expected: the new cases FAIL.
- [x] **Step 4: Implement** per Interfaces. In `troop-defence-hooks.mjs`: `handleTokenMoved` and `handleTurnBoundary` call `syncWhileAdjacent` after `endAdjacencyEffects`; add one handler on `createItem`/`deleteItem` for `condition` items on the bodyguard's actor that calls it (register through the existing `registerTroopDefenceHooks`); `cannotAct` defaults to `cannotActNow(token.actor)` of the effect's source token. Mirror the new parameter in the schema. If an import edge was added, refresh `docs/architecture.md` prose and GROUPS with the `update-architecture-docs` skill.
- [x] **Step 5: Run** the four files, `tests/dungeon-combat-raise-defenses.test.mjs` and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 6: Commit** `feat(#3224): whileAdjacent conditional effect` (Refs #3224, stays open).

### Task 2: The `userSeesAndHearsTarget` filter

**Files:**
- Modify: `scripts/npc-ally-single-table.mjs` (`PARAMETERLESS_FILTERS`, the filter validation message), `scripts/combat-leaves-2.mjs` (the filter evaluator at ~line 1065, one more branch beside `perceivesUser`), `scripts/combat-leaves-3.mjs` (~line 1202 `bySenseNotSight`, only if line of sight handling needs the same exemption: re-read it), `data/schema/npc-ally-single-effects.schema.json`
- Test: `tests/npc-ally-single-table*.test.mjs` (the file that covers filters; find it with `grep -ln perceivesUser tests`)

**Interfaces:**
- Consumes: `hasLineOfSight(combat, userToken, allyToken)`, `actorHasCondition`, `actorIsSilenced` (`combat-leaves.mjs`), and the existing `canHear` definition (`hearsAndUnderstands`, used by `checkAbilityCandidates` in `combat-leaves-4.mjs`).
- Produces: parameterless filter `{ type: "userSeesAndHearsTarget" }`: true only when the user has line of sight to the ally, the user is neither blinded nor deafened, and the ally is not silenced; unreadable conditions give false.

- [ ] **Step 1: Read the existing `canHear` code** (`hearsAndUnderstands` and its callers) and reuse its definition of hearing; record in the test header how silence and deafness are read.
- [ ] **Step 2: Write the failing tests** (live-shaped combatants and conditions): a clear ally in range passes; no line of sight fails; a blinded user fails; a deafened user fails; a silenced ally fails; an ally with unreadable conditions fails; `perceivesUser` behaves as before (the two filters are not interchangeable: a hearing-only ally perceives the user but the user must still see it).
- [ ] **Step 3: Run** the filter test file. Expected: FAIL.
- [ ] **Step 4: Implement** the branch and the table/schema acceptance (parameterless, in `PARAMETERLESS_FILTERS`).
- [ ] **Step 5: Run** the filter test file, `tests/raise-defenses-table.test.mjs`, and the scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3224): userSeesAndHearsTarget filter` (Refs #3224, stays open).

### Task 3: The hash-pinned entry

**Files:**
- Modify: `data/npc-ally-single-effects.json` (one entry), `scripts/npc-ally-single-table.mjs` (remove the `LEFT_OUT` row named "Bodyguard's Defense"; the 1-action entry's note keeps pointing here)
- Test: `tests/npc-bodyguard-activate-defenses-3042.test.mjs`, `tests/raise-defenses-table.test.mjs`, `tests/npc-ally-single-table*.test.mjs`

**Interfaces:**
- Consumes: `whileAdjacent` (Task 1), `userSeesAndHearsTarget` (Task 2).
- Produces: the entry `key` of the form the other entries use for "Bodyguard's Defense" with a distinguishing suffix (the one-action entry already owns the plain name; pin the new one by `name` and `descriptionHash`, as the table's duplicate rule allows), `cost: 2`, `rangeFeet: 30`, `whileAdjacent: true`, `filters: [{ type: "userSeesAndHearsTarget" }]`, `effectUuid` the `Effect: Bodyguard's Defense` item (`IfUod2VxNmZMGGPq`), no `includeSelf`.

- [ ] **Step 1: Compute the hash.** Take the Ninth Army Bodyguard's feature text from `~/pf2e-data` (`pfs-season-3-bestiary`, item "Bodyguard's Defense" of `3-11/ninth-army-bodyguard`) and compute `descriptionHash` with the helper the other entries use; confirm the 1-action entry's hash differs.
- [ ] **Step 2: Write the failing tests:** the table validates and the entry matches only the Ninth Army text (the 1-action bodyguard still matches only its own entry); the descriptor carries `whileAdjacent` and the filter; the `LEFT_OUT` row is gone and the completeness test (every pack variant is in the table or in `LEFT_OUT`) still passes; an end-to-end case with a live-shaped bodyguard and two allies (one at 20 feet with line of sight, one behind a wall, one at 40 feet): only the first is offered, the effect is created with `active` false (not adjacent), and becomes true after a move to adjacency.
- [ ] **Step 3: Run** the three files. Expected: FAIL.
- [ ] **Step 4: Implement** the entry (`note`: the text says "creature" while only allies are offered, as #2270's note records; `reviewer`: the pf2e 8.7.2 text read, the +2 and one-round duration match the effect, the choice of a flag-driven RollOption) and remove the `LEFT_OUT` row.
- [ ] **Step 5: Run** the three files plus `tests/npc-self-parse-coverage.test.mjs` and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3224): Ninth Army Bodyguard's Defense entry` (Refs #3224, stays open).

### Gate

World reload needed. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, gives an AI Ninth Army Bodyguard the action and checks, with two tokens: the effect appears on a creature 20 feet away with the bonus off; moving adjacent turns the AC bonus on; stepping away turns it off while the effect stays; stepping back turns it on; making the bodyguard Unconscious turns it off. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3224, stays open".

## Self-review

- Spec coverage: conditional effect with the flag-resolution check and its fallback (Task 1), the see-and-hear filter reusing the `canHear` definition (Task 2), the entry and `LEFT_OUT` removal (Task 3), architecture check (Task 1), live data shape.
- Types: the flag shape and `syncWhileAdjacent` are defined in Task 1 and only consumed by Task 3's end-to-end test.
- Review Focus coverage: re-adjoin (Task 1), can't-act (Task 1), not adjacent at pick (Task 3), missing token (Task 1), range and senses (Tasks 2-3), stale move payload (Task 1).
