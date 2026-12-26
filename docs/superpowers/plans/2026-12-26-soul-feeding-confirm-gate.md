# Soul Feeding Behind the #1188 Soul-Confirm Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Soul Feeding (`dyingFeed`, the Shroudwing) is gated by the world setting `soulAbilitiesOnPcs` exactly like Drain Soul and Trap Soul: with `confirm` a dying player-character target gets a GM confirm card and nothing is rolled until Allow; with `never` it is dropped; `automatic` and a non-PC target are unchanged.

**Architecture:** A small exported `SOUL_CONFIRM_FAMILIES` in the leaf `scripts/soul-confirm.mjs` is the one family list; the call sites read it: `dyingEntries` (`combat-leaves-4.mjs` ~853, drop the `dyingFeed` exemption), `requestSoulConfirm` (`dungeon-combat.mjs` ~4729) and the executor's held-for-a-card gate (`dungeon-combat.mjs` ~16782) as one-line call-throughs; the resume stub at `combat-leaves-3.mjs` ~999 takes the family from the pending record; `buildSoulStakesText` gains a Soul Feeding text.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-soul-feeding-confirm-gate-design.md` (Refs #2144, #1188, #1064, #1685).

**Depends on:** nothing unmerged. The owner's decision (relayed 2026-12-11) is recorded in the spec.

## Global Constraints

- **Policy:** `soulPolicyFor` (`combat-leaves-3.mjs`) already returns `offer` / `confirm` / `hide` from `soulAbilitiesOnPcs` (`automatic` / `confirm` / `never`) and matters only for a dying PC target; Soul Feeding gets the same policy, no new setting. The card's three buttons, the timeout and "allow for the rest of this combat" (keyed by ability slug) are unchanged.
- **`SOUL_CONFIRM_FAMILIES`** (`soul-confirm.mjs`): `["dyingDrain", "dyingTrap", "dyingFeed"]`, frozen; the three call sites use it (one-line edits in the frozen `dungeon-combat.mjs`, #2388; run the source-pin tests after, `grep -ln readFileSync tests/*.test.mjs` filtered to `dungeon-combat`). Other soul abilities adopt the gate by being added to it.
- **The resume stub (found risk):** `combat-leaves-3.mjs:999` (`recordSoulDeclined`) builds its stub with `family: "dyingDrain"` hardcoded; Task 1 reads that path and the confirmed-resume path and takes the family from the pending record (`rec`), adding `family` to the record where it is not stored. The confirmed run must use the Soul Feeding executor, not Drain Soul's (`dungeon-combat.mjs:13236` chooses by `descriptor.family`).
- **Stakes text** (`buildSoulStakesText`, deterministic from the descriptor): "raises <name>'s dying by 1 on a failed Will DC <dc> save (currently dying <n>) and heals <formula>; a dying value of 4 means death". Never invents numbers (reads the descriptor's `params`).
- **Left out:** other soul-consuming abilities. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| setting | world setting `soulAbilitiesOnPcs`: `automatic` / `confirm` / `never` | combat-leaves-3.mjs `soulPolicyFor` |
| descriptor | `{ family: "dyingFeed", params: { dc, formula, ... } }` | npc-dying-abilities.mjs:42-110 |
| pending record | the `rec` (`{ candidateId, abilitySlug, targetId, rationale, ... }`) read by `recordSoulDeclined` and the resume path | combat-leaves-3.mjs:990-1010 |
| target | a dying player-character combatant (`needsConfirm` entry) | combat-leaves-4.mjs:853 |

## Review Focus

- `automatic`: offered and runs, unchanged; `confirm` + dying PC: offered with `needsConfirm`, a card posts and nothing rolls until Allow; Decline and timeout apply nothing; "allow for the rest of this combat" stops repeat prompts; `never`: dropped for a PC; a dying NPC target is never gated.
- The confirmed run uses the Soul Feeding executor, and the declined log names Soul Feeding's family.
- Drain Soul and Trap Soul behave exactly as before.

## File Structure

- Modify `scripts/soul-confirm.mjs`, `scripts/combat-leaves-3.mjs`, `scripts/combat-leaves-4.mjs`, `scripts/dungeon-combat.mjs` (two one-line call-throughs); tests `tests/*soul*.test.mjs`.

---

### Task 1: Read the resume path

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read `combat-leaves-3.mjs` ~960-1060 (`recordSoulDeclined`, the confirmed-resume stub) and `soulConfirmationRecord`: state where the family is lost, whether the pending record `rec` already stores it (else the one field to add where `requestSoulConfirm` writes it, `dungeon-combat.mjs` ~4729), and every other place that hardcodes `dyingDrain`/`dyingTrap` (`grep -n "dyingDrain" scripts/*.mjs`; at planning time: `combat-leaves-2.mjs:1291` and `dungeon-combat.mjs:5326, 13235` already include `dyingFeed`, `:4729` and `:16782` do not, `npc-dying-abilities.mjs:118` has a Drain-only line).

### Task 2: The family list, the gate and the stub

**Files:** Modify the files above; Test the soul tests.

**Interfaces:**
- Produces: `SOUL_CONFIRM_FAMILIES: readonly string[]` (`soul-confirm.mjs`); `buildSoulStakesText` handles `dyingFeed`.

- [ ] **Step 1: Write the failing tests** (an unlinked Shroudwing with its real Soul Feeding item, live-shaped): `automatic` offered and runs unchanged; `confirm` with a dying PC offered with `needsConfirm`, a card posted, nothing rolled until Allow; Decline and timeout apply nothing and the declined log carries the Soul Feeding family; "allow for the rest of this combat" stops repeat prompts; `never` drops it for a PC; a dying NPC target is never gated; the confirmed run uses the Soul Feeding executor; the stakes text matches the wording above; Drain Soul and Trap Soul tests are unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run $(grep -ln "soul" tests/*.test.mjs | tr '\n' ' ')` Expected: FAIL.
- [ ] **Step 3: Implement** the export, the `dyingEntries` exemption removal, the `requestSoulConfirm` and executor-gate call-throughs, the stub's family from the record (with the record field if Task 1 finds it missing) and the stakes text.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests that `readFileSync` `dungeon-combat.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`, one scratch setting write restored after):** with `soulAbilitiesOnPcs = confirm`, a scratch Shroudwing next to a scratch dying PC posts the card and does nothing until Allow; Allow runs Soul Feeding (not Drain Soul).
- [ ] **Step 6: Commit** `git commit -m "feat(#2144): Soul Feeding goes through the soul-confirm gate"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none beyond the new export in `soul-confirm.mjs`.
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: the five change points (Task 2: `dyingEntries`, `requestSoulConfirm`, the executor gate, the stakes text, `SOUL_CONFIRM_FAMILIES`); the resume-stub risk (Task 1 reads, Task 2 fixes); the spec tests (Task 2).
- Found beyond the spec: `recordSoulDeclined` has the same hardcoded `dyingDrain` stub as the resume path, so a declined Soul Feeding would log under Drain Soul's family; both are fixed from the record.
- Left to code reads at implementation: Task 1's family-loss site and whether the record needs a field.
- Types: `SOUL_CONFIRM_FAMILIES`, `buildSoulStakesText`, `dyingFeed` are named the same in every task.
