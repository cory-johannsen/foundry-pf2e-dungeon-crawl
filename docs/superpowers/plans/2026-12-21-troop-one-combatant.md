# One Combatant Per Troop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A troop (several `flags.pf2e.troop` segment tokens) becomes ONE combatant: one initiative, one turn per round (#3495).

**Architecture:** New `scripts/troop-combatants.mjs` (pure) groups troop tokens to one anchor token. `createCombat` and the summon creator build combatant data through it; the anchor's combatant carries `flags.pf2e.troop = <id>` so pf2e's `combatant.tokens` returns every segment. A `preDeleteToken` hook re-anchors the combatant when its own token is deleted while segments remain. Approach B of the spec (anchor token plus flag), owner-approved 2026-12-21.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-troop-one-combatant-design.md` (Refs #3495, #3479, #3445, #2530)

**Depends on:** nothing unmerged. #3479 shipped `dedupeTroopCombatants` (`troop-segments.mjs:252`), which stays: it is harmless on one combatant and still serves combats built before this fix.

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): no logic there. This plan edits only `combat-leaves-2.mjs`, `npc-summon.mjs`, `module.mjs` and new files. If a task finds it must touch the frozen file, it is a one-line call site, and the source-pin tests (`grep -l "dungeon-combat.mjs" tests/*` that `readFileSync` it) run after.
- Foundry 14 only, no v13 fallbacks. Sockets and hooks register from `Hooks.once("ready")` through `safeRegister` unless a hook must exist earlier (`module.mjs` already registers `deleteToken` at top level, line ~1640; the new `preDeleteToken` goes beside it).
- Troop flag shapes (spec, checked live in the plan's probe): on a TOKEN `flags.pf2e.troop` is an object `{ id, linked? }`; on a COMBATANT `flags.pf2e.troop` is the id string.
- pf2e's grouping key is `${id}_${linked || sceneId}` (pf2e.mjs ~28907 `createCombatants`; read it first and match its key exactly).
- Only the active GM re-anchors (`isActiveGmClient` from `combat-primitives.mjs`).
- No existing-combat sweep: a combat built before the fix keeps its four combatants; end and restart it.
- Agents never bump `module.json`. Docs-only parts need no version.
- Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus every whole-`scripts/` scan guard (`grep -l "readdirSync" tests/*.test.mjs`, about 31 files).
- Live writes and checks belong to the ops-verifier under the "zz scratch scope" (`noRewards`, `holdAi`), never the worker.

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| token `flags.pf2e.troop` | object `{ id, linked? }` | same on a scene token source | ops-verifier read of Oprak Firestorm Battalion tokens (spec Problem); pf2e.mjs ~28907 |
| combatant `flags.pf2e.troop` | the id STRING | absent | pf2e.mjs ~27356 getters; the probe in Task 2 |
| `combatant.tokens` | pf2e getter resolving through the combatant flag; repeats the combatant's own token (see `troopTokens` docblock) | n/a | probe in Task 2 reads it with the flag set |
| `actor.otherSegments` | Array of the other segments' npc actors | n/a | `troop-segments.mjs` docblock (#3047) |
| `combat.combatants` | Foundry `Collection` (not Array); `Array.from` it | n/a | existing call sites |
| `combatant.tokenId` | string id of the anchor token | n/a | existing |
| `scene.tokens` | `EmbeddedCollection`, scene order | n/a | `combatantTokens` (`combat-leaves.mjs:172`) |

Fixtures in the new tests use the live shapes above (object on the token, string on the combatant, Collection-like `{ filter, find, get }` for scene tokens and combatants) beside a compendium-shaped plain Array case.

## Review Focus

- A troop whose anchor token is deleted while segments remain: the combatant survives, keeps its initiative, and its turn state is intact.
- A TARGET that is a non-anchor segment token: lookups of the form `combat.combatants.find((c) => c.tokenId === token.id)` miss it. Attacks, area and aura entry that start from a token must still reach the troop's combatant.
- Two troops of the same actor in one encounter (different `troop.id`): two combatants, never merged.
- A troop flagged `linked` versus unlinked with the same id on one scene: grouped by pf2e's key, not by id alone.
- A summoned or late-joining second segment of a troop already in the combat: adds no combatant.
- A mixed encounter (troop + goblin + party): XP, loot, defeat and victory count the troop once.

---

### Task 1: Group troop tokens into one combatant at creation

**Files:**
- Create: `scripts/troop-combatants.mjs`
- Modify: `scripts/combat-leaves-2.mjs` (`createCombat`, ~line 113), `scripts/npc-summon.mjs` (~line 91)
- Test: `tests/troop-combatants.test.mjs`, `tests/troop-combatants-create.test.mjs`

**Interfaces:**
- Produces (all pure, never throw, no Foundry import):
  - `troopIdOf(token): string | null` reads `token.flags?.pf2e?.troop?.id` (also `token.getFlag?.("pf2e","troop")?.id` when `flags` is absent).
  - `troopKeyOf(token, sceneId): string | null`, `"${id}_${linked || sceneId}"`, null for a non-troop.
  - `groupTroopTokens(tokens, sceneId): token[]` non-troop tokens pass through unchanged and in order; for each troop key only the first token (input order) is kept.
  - `troopFlagFor(token): { pf2e: { troop: string } } | {}`.
  - `combatantForToken(combat, token): Combatant | null`: the combatant whose `tokenId` is `token.id`; else, for a troop token, the combatant whose `flags.pf2e.troop` equals the token's troop id (and, when both carry a scene, the same scene); else null.
- Consumes: `combatantTokens(scene, flagKey, flagValue, subset)` unchanged.

- [ ] **Step 1: Write the failing pure tests** in `tests/troop-combatants.test.mjs`: (a) 4 Oprak segments (`flags.pf2e.troop = { id: "oprak-1" }`) plus 1 goblin token give `groupTroopTokens` an array of length 2, the first segment then the goblin, order kept; (b) a non-troop list is returned unchanged (same ids, same order); (c) two troops `oprak-1` and `oprak-2` keep one token each; (d) the same id, one token `linked: true` and one not, gives the two keys `oprak-1_true`-style distinct groups per the pf2e key you read; (e) `troopFlagFor` returns `{ pf2e: { troop: "oprak-1" } }` for a troop and `{}` otherwise; (f) `combatantForToken` finds the anchor by `tokenId`, finds a non-anchor segment by the combatant flag string, and returns null for a stranger, with `combat.combatants` given as a Collection-like object (`{ find, filter, [Symbol.iterator] }`) and again as a plain Array.
- [ ] **Step 2: Run** `npx vitest run tests/troop-combatants.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `scripts/troop-combatants.mjs` with the signatures above.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Write the failing creator tests** in `tests/troop-combatants-create.test.mjs` (read `tests/encounter-participants-combat.test.mjs` for how `createCombat` is faked): the 4-segment Oprak plus one goblin gives `createEmbeddedDocuments("Combatant", data)` with `data.length === 2`, the troop entry has `tokenId` of the first segment and `flags.pf2e.troop === "oprak-1"`, and it still carries `flags["pf2e-dungeon-crawl"].agentControlled === true` when agent-eligible (merged, not replaced); a non-troop encounter produces the same data as before; the party subset path (#3078) is unchanged. For the summon creator: a second segment of a troop already in `combat.combatants` (matched with `combatantForToken`) creates no combatant and returns the existing ids.
- [ ] **Step 6: Run** the file. Expected: FAIL.
- [ ] **Step 7: Edit `createCombat`** in `combat-leaves-2.mjs`: build the data from `groupTroopTokens(tokens, scene.id)`, merging `troopFlagFor(t)`'s `pf2e` key into each entry's `flags` beside `agentControlled` (deep-merge the two `flags` objects; never overwrite). Edit `npc-summon.mjs` the same way, with the `combatantForToken` early return. Nothing else changes.
- [ ] **Step 8: Run** both new files, `tests/encounter-participants-combat.test.mjs`, `tests/troop-segments*.test.mjs`, `tests/troop-ally-effect-dedupe.test.mjs`, and every whole-`scripts/` scan guard. Expected: PASS.
- [ ] **Step 9: Commit** `feat(#3495): one combatant per troop at creation`.

### Task 2: Re-anchor on token delete, with a live probe and a gated fallback

**Files:**
- Modify: `scripts/troop-combatants.mjs` (add `reanchorTarget`, `reanchorTroopCombatant`), `scripts/module.mjs` (register beside `Hooks.on("deleteToken", ...)` ~line 1640)
- Test: `tests/troop-combatants-reanchor.test.mjs`

**Interfaces:**
- Produces:
  - `reanchorTarget(combat, deletedToken): { combatant, survivor } | null` pure: the combatant anchored on `deletedToken.id` with a troop flag, and the first OTHER token of the same troop key still on the scene (`deletedToken.parent.tokens`); null when there is no such combatant or no survivor (the last segment leaving is pf2e's own delete path, `_onDeleteOperation` ~28948).
  - `async reanchorTroopCombatant(deletedToken, deps?): { moved: boolean, combatantId?: string }` resolves the module combat of the token's scene, calls `reanchorTarget`, and `combatant.update({ tokenId: survivor.id })`. Never throws; skips unless `isActiveGmClient()`.
- Consumes: `troopKeyOf`, `combatantForToken` (Task 1); `moduleCombatOn(scene)` from `hazard-turn.mjs` or the module's existing combat lookup; `isActiveGmClient`.

- [ ] **Step 1: Write the failing tests** (Collection-like combatants and scene tokens): anchor deleted with 3 segments left: `reanchorTarget` returns the first surviving segment, `reanchorTroopCombatant` updates `tokenId` to it, the combatant's `initiative` and flags are untouched (the update payload is exactly `{ tokenId }`); a non-anchor segment deleted: returns `{ moved: false }`, no update; the last segment deleted: `{ moved: false }`; a non-troop token: `{ moved: false }`; a non-GM client: no update; a throwing `update` is swallowed and logged.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** both functions. In `module.mjs` add `Hooks.on("preDeleteToken", (tokenDoc) => { reanchorTroopCombatant(tokenDoc); })` (not awaited: Foundry's pre-hook is synchronous; see Step 5 for whether that is enough).
- [ ] **Step 4: Run** the file and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Commit** and push the branch, then **request the live probe** from the dispatcher for the ops-verifier (message, not a ticket): in the zz scratch scope, on a scratch scene with a 3-segment troop and a one-combatant combat (`noRewards`, `holdAi`), (1) read `combatant.tokens.length` with `flags.pf2e.troop` set (expected 3), (2) delete the anchor token and read whether the combatant still exists with the new `tokenId` and the same `initiative`, (3) delete a non-anchor segment and read the combatant is untouched. The worker does not run these. The result decides Step 6.
- [ ] **Step 6: Gated fallback.** Only if (2) shows the combatant was deleted by Foundry's cascade before the re-anchor ran: add `recreateTroopCombatant` in `troop-combatants.mjs` on a `deleteCombatant` hook: when the deleted combatant carries a troop flag and tokens of that troop remain on the scene, `combat.createEmbeddedDocuments("Combatant", [...])` on the first survivor with `initiative`, `defeated`, `hidden`, `flags` and the turn position copied from the deleted combatant's source data; tests assert every copied field. Record the probe result in the PR description either way (re-anchor won, or fallback used).
- [ ] **Step 7: Commit** `feat(#3495): keep a troop's combatant when its anchor segment is deleted`.

### Task 3: Token-to-combatant lookups, counts audit, architecture docs

**Files:**
- Modify: the lookup sites this audit finds (each a one-line swap to `combatantForToken`); `docs/architecture.md`
- Test: `tests/troop-combatants-counts.test.mjs`, `tests/troop-combatants-lookups.test.mjs`

**Interfaces:**
- Consumes: `combatantForToken(combat, token)` (Task 1).

- [ ] **Step 1: Audit lookups.** Run `grep -rnE "c\.tokenId === |\.tokenId === (token|tokenDoc|target)" scripts` and, for each hit, classify: the token can be ANY segment of a troop (a targeted token, a moved token, an aura-entered token, a token a hook receives) versus a token already known to be the combatant's own. Replace the first class with `combatantForToken`; leave the second. Write the classified list into the PR description. Known sites to classify first: `combat-leaves.mjs:1879`, `:1881`, `:4490`; `combat-leaves-4.mjs:3093`, `:3229`; `hazard-turn.mjs:35` (a hazard is never a troop: leave, note it).
- [ ] **Step 2: Write the failing lookup tests** (`tests/troop-combatants-lookups.test.mjs`): for each replaced site, a target that is a NON-anchor segment token resolves to the troop's single combatant, and a non-troop token resolves exactly as before.
- [ ] **Step 3: Write the counts tests** (`tests/troop-combatants-counts.test.mjs`): list every reader of `combat.combatants` that counts or iterates for a total (start with `force-loot.mjs` `planLootPayouts`/`payEncounterLoot`/`lootPaysOnVictory`, `combat-rewards.mjs`, `scratch-rewards.mjs`, the defeat and victory checks in `combat-leaves.mjs` lines ~658 and ~667, initiative and turn order). For each: a one-troop-plus-one-goblin encounter and a troop-plus-party mixed encounter, asserting the troop counts once (XP once, loot once, one turn, defeated when its combatant is defeated, victory when the troop and the goblin are both defeated). No code change is expected; a reader that double counts is fixed in this task.
- [ ] **Step 4: Run** both files and the whole-`scripts/` scan guards. Expected: PASS after the swaps.
- [ ] **Step 5: Architecture docs.** Run the `update-architecture-docs` skill: add a `#3495` paragraph to `docs/architecture.md` (`troop-combatants.mjs`, imported by `combat-leaves-2.mjs`, `npc-summon.mjs`, `module.mjs`; the `GROUPS` entry) and amend the #3479 sentence that says "the module makes every flagged segment token a combatant". The Mermaid block and `docs/dungeon-combat-clusters.md` are generated: do not edit them.
- [ ] **Step 6: Commit** `feat(#3495): troop lookups and counts, architecture docs`.

## Gate

- Tests: the three new test files, `tests/encounter-participants-combat.test.mjs`, `tests/troop-*.test.mjs`, and every whole-`scripts/` scan guard pass locally; `test` is green in CI.
- Architecture: Task 3 Step 5 updates `docs/architecture.md`; the architecture-doc test and the `GROUPS` list stay in step with the new imports.
- Deployment impact: world reload (Foundry module code under `scripts/`).
- Live check (ops-verifier, zz scratch scope, `noRewards` + `holdAi`): start the Oprak Firestorm Battalion encounter and read one troop combatant, one initiative, one turn per round, four segments reached; delete the anchor segment and read the combatant survives; attack a non-anchor segment and read the hit lands on the troop's one combatant. Existing combats are not migrated.

## Self-review

- Spec coverage: grouping + flag (Task 1), `createCombat` (Task 1), other creators incl. hazard check (Tasks 1, 3), re-anchor with probe and fallback (Task 2), counts tests (Task 3), existing combats unchanged (constraint), architecture (Task 3).
- Added beyond the spec: `combatantForToken` and the lookup audit, because the spec's weakness note covers only the anchor's deletion, not a lookup keyed on a non-anchor segment's token id.
- Types: `groupTroopTokens`, `troopFlagFor`, `combatantForToken`, `reanchorTarget`, `reanchorTroopCombatant` are named the same in every task.
