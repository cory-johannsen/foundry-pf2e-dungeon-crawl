# Energy Ablation Fire (Player Side) Named Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record pf2e's Energy Ablation card-link gap for fire as a documented named limit with a tripwire test, a code comment at the #4038 AI path, and one live read-only check. No module patch.

**Architecture:** One test (`tests/energy-ablation-fire-tripwire.test.mjs`) reads the pinned pack feat; one comment at the #4038 AI path (the `selfResistance` handling added to `scripts/spellshape-pending.mjs` / the spell executor by #4038); one live read. Nothing else changes.

**Tech Stack:** vitest, ESM.

**Spec:** `docs/superpowers/specs/2026-12-27-energy-ablation-fire-player-side-design.md` (Refs #4095, #4038).

**Depends on:** #4038's code (plan PR #4093 merged, code NOT on `main`: the `selfResistance` kind and `ENERGY_ABLATION_PIN_HASH` do not exist yet). The comment has no place to go until it lands, so the ticket also carries `blocked` until #4038's code merges; the dispatcher unblocks it.

## Global Constraints

- **Verified (pf2e 8.7.2):** the text lists fire ("acid, cold, electricity, fire, force, sonic, vitality, or void"); the system's `energyDamageTypes` has exactly those eight and the effect's own rules carry no predicate excluding fire, so a player can pick fire for the resistance. Only the convenience link is missing: the feat's `ItemAlteration` that adds the "Effect: Energy Ablation" link to a cast spell's card is predicated on `item:trait:` for acid, cold, electricity, force, sonic, vitality and void: no `fire`. A player drags the effect from the compendium instead. It reads as an upstream data gap; no live cast was run (Task 2 does).
- **Decision (owner approved 2026-12-27):** a named limit with a tripwire, not a module fix (rewriting the system's feat rules at load or injecting a chat-card link is fragile against a pf2e update). The upstream report to the pf2e project is outward-facing and the owner's call: none is sent. "Player side" is read as only the card link (the specifier's call, flagged for the owner).
- **Tripwire:** reads `~/pf2e-data/packs/pf2e/feats/class/wizard/level-2/energy-ablation.json` (tag `pf2e-8.7.2`) and asserts the `ItemAlteration` predicate still lacks `item:trait:fire`; its failure message is exactly "pf2e fixed it: remove the named limit in #4095". Skips (not fails) without `~/pf2e-data`, as the existing pack-reading tests do.
- **Left out:** any module patch of the feat rules; a chat-card injection.
- Live check is read-only on the ops-verifier's scratch scope (a cast creates a chat card: scratch scope `noRewards`, `holdAi`). Agents never bump `module.json`.
- Architecture impact: none. Deployment impact: none beyond a test and a comment (no restart).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| feat predicate | the `ItemAlteration` rule's `predicate` array on the pack feat | Task 2 Step 1 |
| card link | the cast card's content for a fire spell cast with the spellshape on | Task 2 Step 4 |

## Review Focus

- The tripwire passes today (no `fire` in the predicate) and fails with the exact message when `item:trait:fire` is added to a copy of the feat (a negative case proves it).
- The comment names #4095 and says the AI follows the text while the player card follows the pack.
- No runtime behavior changes.

## File Structure

- Create `tests/energy-ablation-fire-tripwire.test.mjs`.
- Modify the #4038 AI path file (one comment; `scripts/spellshape-pending.mjs` at `applyModificationToCast`'s `selfResistance` branch, or wherever #4038 put it).

---

### Task 1: The tripwire and the comment

**Files:** the Create and Modify lists above.

- [ ] **Step 1: Read the pack feat's `ItemAlteration` rule** and name the predicate entries (the seven `item:trait:` terms); the test asserts that set exactly and that `item:trait:fire` is absent.
- [ ] **Step 2: Write the failing negative test first:** a pure function `predicateMentionsFire(feat)` in the test file, a case on the real feat (false, so the tripwire holds) and a case on a copy with `item:trait:fire` added (true, which would fail the tripwire with the message).
- [ ] **Step 3: Run:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/energy-ablation-fire-tripwire.test.mjs`. Expected: PASS.
- [ ] **Step 4: Add the code comment** at the #4038 AI path: "#4095: the AI follows the text and includes fire; pf2e's own card link omits fire (named limit, tripwire tests/energy-ablation-fire-tripwire.test.mjs)".
- [ ] **Step 5: Run the files that test the commented file and the whole-`scripts/` scan guards** (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "test(#4095): Energy Ablation fire card link named limit"`.

### Task 2: Live read-only check (ops-verifier, zz scratch scope)

**Files:** none; the result goes in a comment on #4095.

- [ ] **Step 1:** Cast a fire spell on a scratch wizard with the Energy Ablation spellshape on and confirm the card has no link to Effect: Energy Ablation; repeat with a cold spell as the control (link present). Comment both results on #4095.

## Gate

- The tripwire test and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** none (a test and a comment). Architecture: none.
- Live check (Task 2); the ticket closes on the verifier's confirmation.

## Self-review

- Spec coverage: named limit (spec and the comment); tripwire with its message; no patch; no upstream report; the live read (Task 2).
- Found beyond the spec: #4038's code is unmerged so the comment has no home yet and the ticket is `blocked`; `tests/` is not on the docs-only list, so the merge gets a job-assigned version.
- Types: `predicateMentionsFire` and the file name used the same in both tasks.
