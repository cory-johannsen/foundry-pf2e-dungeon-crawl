# Guardian Pairing at Encounter Generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A generated encounter that places a Chakanaj, Tattoo Guardian or Thorn Guardian starts it bonded to a host or ward from its own group, so Interpose (#1673) is offered from round 1.

**Architecture:** A new leaf `scripts/guardian-pairing.mjs` picks the partner and writes the same bond state a combat Bond writes (`performBond`'s record, hidden token, move to the host's square, Share Life stash), through a combat-free form because no combat exists at generation. One call-through from the encounter placement code (Task 1 finds it; `dungeon-scene.mjs` and `encounter-generator.mjs` are the candidates).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-guardian-pairing-at-generation-design.md` (Refs #2012, #1673, #2011, #2359, #2360).

**Depends on:** nothing unmerged (#2011 `bond-lifecycle.mjs`, #2360 `bond.mjs` are on `main`).

## Global Constraints

- **Which guardians:** a placed creature matched by `bondEntryFor(item, table)` (the reviewed bond table: Chakanaj, Tattoo Guardian, Thorn Guardian); one that already has a bond record (`readBond`) is left alone.
- **The partner:** the nearest placed creature of the SAME generated group that is an ally of the guardian, is not itself a bonded guardian and is not a player character; ties go to the higher level, then the name; never a PC (only the GM-set `guardianWard` flag makes a PC a host). None qualifies: the guardian stays unbonded and the GM-set record keeps working.
- **How it bonds:** the existing bond state, with no action spent and no second way to build it: the record `{ hostTokenId, state: "bonded" }` (`bond.mjs`), the guardian token hidden on the host's square, Share Life stashed as `performBond` does. **Finding from the code:** `performBond(combat, combatant, item, entry, hostTokenId, deps)` needs a combat (`combatantOfToken(combat, ...)`, `combat.scene`) and `isLegalHost` requires adjacency (`deps.adjacent`) and `deps.isAlly`, none of which holds at generation. Task 1 chooses between (a) refactoring `performBond`'s write half into an exported `writeBond(actor, token, hostToken, deps)` that `performBond` also calls (preferred, so one path builds the record), and (b) an injected combat-free `deps`. The rollback on failure is kept.
- **Chat line:** "Tattoo Guardian starts bonded to Goblin Warrior." The guardian is still rolled and counted as its own creature: XP and budget unaffected. Starting bonded rather than "free next to the ward" is the specifier's call (a free record would block Bond with Ward; Interpose needs the bonded state), flagged for the owner in the PR body.
- **Left out:** hand-built encounters and pairing with a player character. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| bond record | actor flag `bond` = `{ hostTokenId, state: "bonded" | "free" }` via `readBond(actor, scene)` | bond.mjs, bond-lifecycle.mjs:238 |
| guardian token | TokenDocument `hidden`, `x`, `y` | bond-lifecycle.mjs:231-242 |
| bond table | `bondEntryFor(item, table)` by name + hash | bond-lifecycle.mjs:101 |
| placed group | the roster of one generated encounter with their placed tokens | Task 1 |

## Review Focus

- Pairs with the nearest ally, never the PC; a tie goes to the higher level; a lone guardian stays unbonded.
- A guardian that already has a record is untouched.
- The record, hidden token and Share Life state equal a combat Bond's; Interpose is offered afterward.
- A failure while writing rolls back; one guardian's failure never stops the encounter placing.

## File Structure

- Create `scripts/guardian-pairing.mjs`, `tests/guardian-pairing.test.mjs`.
- Modify `scripts/bond-lifecycle.mjs` (the exported write half), the encounter placement file Task 1 finds (one call-through), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Find the placement and the combat-free form

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Find where a generated roster becomes placed tokens (start from `encounter-generator.mjs`, `default-generator.mjs`, `generator-registry.mjs` and the token-creating code in `dungeon-scene.mjs`); state the function, what it has at that point (the scene, the created TokenDocuments, each creature's source roster entry and group) and whether a call-through fits after the tokens exist.
- [ ] **Step 2:** Read `performBond`, `isLegalHost`, `rollback`, `resolveDeps`, `moveToken` (`bond-lifecycle.mjs:133-260`) and confirm which parts need a combat; choose (a) or (b) above and state the one-line extraction; read how Share Life is stashed so the pairing reproduces it.

### Task 2: The leaf, the write half and the call-through

**Files:** Create `scripts/guardian-pairing.mjs`; Modify `scripts/bond-lifecycle.mjs` and the placement file; Test `tests/guardian-pairing.test.mjs`, `tests/bond-lifecycle*.test.mjs`.

**Interfaces:**
- Produces: `pairGuardians(scene, placed, deps?): Promise<{ paired: { guardianId, hostId }[], notes: string[] }>`; `writeBond(actor, token, hostToken, deps?)` exported from `bond-lifecycle.mjs` (and used by `performBond`).

- [ ] **Step 1: Write the failing tests** (an unlinked Tattoo Guardian placed with two allies and a player character, live-shaped): pairs with the nearest ally, not the PC; a tie goes to the higher level, then the name; a lone guardian stays unbonded; a guardian with a record is untouched; the record, hidden token and Share Life state match a combat Bond (assert the same as `performBond`'s test); Interpose is offered afterward; one throwing pairing does not stop the next; `performBond` behaves exactly as before after the extraction.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/guardian-pairing.test.mjs tests/bond-lifecycle*.test.mjs tests/bond*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the write-half extraction, the leaf (no combat-core import, #2388) and the one-line call-through, with the chat line.
- [ ] **Step 4: Run to verify pass:** the same files, the tests of the placement file Task 1 found, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `guardian-pairing.mjs` imported by the placement file and importing `bond-lifecycle.mjs`/`bond.mjs`, the bond paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** generate a scratch encounter containing a Tattoo Guardian and allies: the guardian starts bonded and hidden on the nearest ally's square, the chat line posts, and Interpose is offered in combat.
- [ ] **Step 7: Commit** `git commit -m "feat(#2012): generated guardians start bonded"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the leaf and partner choice (Task 2); pairing through the existing bond state (Task 2, with the combat-free finding); the chat line (Task 2); XP unaffected (nothing touched); Task 1's placement and combat-free reads; the spec tests (Task 2).
- Found beyond the spec: `performBond` needs a combat and adjacency, so "no combat yet" is not a deps tweak but a write-half extraction (or an injected form), decided in Task 1.
- Left to code reads at implementation: the placement function and the Share Life stash (Task 1).
- Types: `pairGuardians`, `writeBond` are named the same in every task.

## Corrections found in Task 1

- **Share Life is not stashed at bond time.** `performBond` stashes nothing; Share Life is the hook-driven constant effect (`share-life.mjs`) reading the bond record through `guardiansBondedTo`. The record plus the hidden token on the host's square is the whole state; tests assert `guardiansBondedTo` finds the guardian.
- **The bond table is keyed by the Bond item**, not the actor: a guardian is a creature with an item for which `bondEntryFor(item, table)?.ability === "bond"`.
- **Placement:** `spawnEncounterTokens` (`encounter-generator.mjs`) is the one function both `generateEncounter` and `generateForces` call; it returns the group (`foes`, `twins`, `lurker`; the Friend is a party ally and not in it) as `[{ name, actorId, tokenId }]`. It had no scene, so both callers now pass a `scene` option (`generateForces`: `combatScene`). The group is the ally set by construction, so no disposition comparison is needed.
- **`revealSlotTokens` would un-hide a bonded guardian** (it un-hides every hidden token of the room's slot): it now skips a hidden bonded guardian (`isHiddenBondedGuardian`), so the guardian stays hidden on its host after the room is revealed.
- **Pack text:** Interpose needs the bonded state for the Chakanaj only; Tattoo and Thorn Guardian accept "Bonded with or adjacent to its ward". The pack says nothing about generation; Tattoo Guardian lore ("most remain on their ward") supports starting bonded.
- **Stricter than combat:** no guardian is a candidate host (combat only refuses a bonded one), so two generated guardians never chain onto each other.
