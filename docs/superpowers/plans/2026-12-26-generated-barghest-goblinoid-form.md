# Generated Barghest Goblinoid Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A generated Barghest or Greater Barghest gets the actor flag `flags.pf2e-dungeon-crawl.changeShapeGoblinoid` set once, at random (`goblin`, `hobgoblin` or `bugbear`, equal weight), so its goblinoid Change Shape form is offered in an unprepped dungeon (owner approved 2026-12-26).

**Architecture:** A new leaf `scripts/generated-form-flags.mjs` exports `setGeneratedFormFlags(placed, deps)`, called from the same encounter placement code as the #2012 guardian pairing (`scripts/guardian-pairing.mjs`); the pick uses the generator's seeded random source if it has one (Task 1), else a seeded helper derived from the encounter seed.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-generated-barghest-goblinoid-form-design.md` (Refs #2181, #1931, #2012).

**Depends on (soft):** the #2012 plan (`docs/superpowers/plans/2026-12-26-guardian-pairing-at-generation.md`) puts a call-through in the same placement code; whichever PR merges second reuses the first's hook (rebase). Nothing hard-blocks this ticket.

## Global Constraints

- **Rules text (pf2e 8.7.2, `pathfinder-bestiary`, Barghest and Greater Barghest, Change Shape):** "takes on the shape of a goblinoid (a goblin, hobgoblin, or bugbear) or a wolf … Each individual barghest has only one goblinoid form and one wolf form." The text gives no rule for choosing the goblinoid; the pick is a module call (flagged for the owner in the PR body). The Monster Core barghest (humanoid and dog forms, different text) is unaffected.
- **Which actors:** a placed creature whose Change Shape item matches the reviewed `assumeForm` row's name and `descriptionHash` (`data/npc-prose-abilities.json`, the keys `change-shape|barghest`/greater barghest; use `matchProseEntry` the way the row does, never a name-only match), and whose flag is absent.
- **The flag:** `actor.setFlag(MODULE_ID, "changeShapeGoblinoid", value)`, value one of `goblin` / `hobgoblin` / `bugbear`, equal weight. Set once, never changed: a re-spawn of the same actor and a GM-set flag are untouched. On an unlinked token set it on the token's synthetic actor, and the readers (`data/npc-prose-abilities.json` `flag: "changeShapeGoblinoid"`) see it (Task 1 confirms the flag read path on an unlinked token; the empty-form-write note for clearing does not apply, nothing is cleared).
- **Seeded:** the pick comes from the generator's seeded random source when it has one, so a seeded dungeon regenerates the same barghests; otherwise from a pure `pickGoblinoid(seed, key)` helper (hash of seed + token/actor key to an index), never `Math.random`.
- **Chat line:** "Barghest's goblinoid form is hobgoblin." (GM whisper or public as the pairing line is; same helper).
- **Left out:** other abilities with a GM-set story flag (each gets its own row). `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| flag | actor flag `pf2e-dungeon-crawl.changeShapeGoblinoid` string | data/npc-prose-abilities.json:1432, tests/npc-prose-change-shape-barghest.test.mjs |
| matching | `matchProseEntry(table, item)` by name + `descriptionHash` | npc-prose-table.mjs |
| placed token | TokenDocument with `actor` (synthetic when unlinked) | Task 1 |
| seed | the generator's seed, if any | Task 1 |

## Review Focus

- A generated barghest gets exactly one of the three values; over many seeds all three occur; the same seed gives the same value.
- A second spawn keeps its value; a GM-set flag is untouched.
- A creature with a different Change Shape text, or a Monster Core barghest, is not touched.
- With the flag set the goblinoid form is offered (existing test).

## File Structure

- Create `scripts/generated-form-flags.mjs`, `tests/generated-form-flags.test.mjs`.
- Modify the encounter placement file (one call-through; found in Task 1 or by the #2012 PR), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Two reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `encounter-generator.mjs`, `default-generator.mjs`, `generator-registry.mjs` and the token-creating placement code: does the generator carry a seeded random source (a seed or an rng passed down to placement)? Name it, or state there is none and the seed to hash. Find the single function where placed tokens exist after creation.
- [ ] **Step 2:** Check whether #2012's call-through exists on `main` by then (`git log origin/main -- scripts/guardian-pairing.mjs`): if so, reuse its hook and call both leaves from it; if not, add the call-through and say so, the second PR rebases. Confirm on a live unlinked Barghest that `actor.getFlag(MODULE_ID, "changeShapeGoblinoid")` after a `setFlag` on the token's actor is what the `assumeForm` row reads (read-only except one scratch write, ops-verifier).

### Task 2: The leaf and the call-through

**Files:** Create `scripts/generated-form-flags.mjs`; Modify the placement file; Test `tests/generated-form-flags.test.mjs`, `tests/npc-prose-change-shape-barghest.test.mjs`.

**Interfaces:**
- Produces: `pickGoblinoid(seed, key): "goblin" | "hobgoblin" | "bugbear"`; `setGeneratedFormFlags(placed, deps?): Promise<{ set: { actorId, value }[], notes: string[] }>`.

- [ ] **Step 1: Write the failing tests** (an unlinked Barghest and Greater Barghest with their real items, live-shaped): a generated barghest gets exactly one of the three values; a second spawn of the same actor keeps its value; a GM-set flag is untouched; over many seeds all three values occur and the same seed repeats its value; a creature with a different Change Shape text is not touched; with the flag set the goblinoid form is offered; one throwing `setFlag` does not stop the next creature.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/generated-form-flags.test.mjs tests/npc-prose-change-shape-barghest.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no combat-core import, #2388; pure pick helper) and the one-line call-through; post the chat line.
- [ ] **Step 4: Run to verify pass:** the same files, the tests of the placement file, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `generated-form-flags.mjs` imported by the placement file, the `GROUPS` list; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch generated encounter with a Barghest: the flag is set once, the chat line posts, the goblinoid form is offered in combat; a GM-set flag survives.
- [ ] **Step 7: Commit** `git commit -m "feat(#2181): generated barghests get a goblinoid form"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the flag set once at random (Task 2); never overwritten (Task 2); seeded pick (Task 1 read, Task 2); the chat line (Task 2); the leaf and shared hook (Tasks 1-2); the six spec tests (Task 2).
- Found beyond the spec: no `scripts/` code reads the flag (only the data row does), so the existing offer test covers the read side; the match must use name plus hash through `matchProseEntry`, not the name.
- Left to code reads at implementation: Task 1's seed source and whether #2012's hook already exists.
- Types: `pickGoblinoid`, `setGeneratedFormFlags` are named the same in every task.

## Corrections found in Task 1

- **No seeded random source reaches placement.** `generateEncounter`/`generateForces` seed with `freshSeed()` (`Date.now` plus `Math.random`), and a dungeon's own `seed` is not forwarded to `generateEncounter`; so "a seeded dungeon regenerates the same barghests" cannot hold at any layer. The pick is a pure hash `pickGoblinoid(seed, key)` (it consumes no RNG stream), `seed` = the encounter id in `extraFlags` (fallback `dungeonSlot`), `key` = creature name plus its ordinal among same-named placed rows (token ids are random and unused).
- **Signature:** `setGeneratedFormFlags(scene, placed, deps)` (takes the scene like `pairGuardians`, to read tokens back), not `(placed, deps)`.
- **#2012 hook exists:** the call sits beside `pairGuardians` in `spawnEncounterTokens`; `pairGuardians` only pairs Bond guardians and does not cover barghests.
- **One reviewed row** (`change-shape|greater-barghest`) matches both the Barghest and the Greater Barghest by hash; the Monster Core barghest shares the item name but not the hash.
