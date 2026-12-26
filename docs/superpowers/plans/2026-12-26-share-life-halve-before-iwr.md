# Share Life Halves Before the Host's IWR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Share Life splits damage in the RAW order: halve first, then the host's own immunities, weaknesses and resistances apply to its half, and the guardian takes the remainder with no IWR. The ticket's example (host fire resistance 5, 20 fire damage) gives host 5 and guardian 10 (the HP-diff path gave 7 and 8).

**Architecture:** A new leaf `scripts/share-life-seam.mjs` exports `shareLifeApplyDamage`, called from the existing `applyDamage` wrapper (`reaction-intercept.mjs` ~837, where `withIwrAdjustments` wraps `original.call(this, ...)`) through one line. The old HP-diff pair in `share-life.mjs` (#2359) stays as the fallback for direct HP writes and stands down while a seam call is in flight.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-share-life-halve-before-iwr-design.md` (Refs #2827, #2359, #979, #1052, #3329).

**Depends on:** nothing unmerged.

## Global Constraints

- **Rules text (pf2e 8.7.2, Share Life):** "The target takes half damage from all effects that deal Hit Point damage, and you take the remainder of the damage. When you take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage … If either you or the target is reduced to 0 Hit Points, any damage from this spell is resolved and then the spell ends."
- **The system's order (8.7.2):** the chat button halves with `roll.alter(multiplier, addend)` on the `DamageRoll`, then `actor.applyDamage` runs `applyIWR` on it; a numeric `damage`, `skipIWR` or `final: true` skips IWR. So "halve, then IWR" is the system's own half-damage-button order.
- **The seam** (host with a live `bonded` guardian, same eligibility as today: `isSplitEligible`, `guardiansBondedTo`; a positive damage call): a `DamageRoll` is halved with `roll.alter(0.5, 0)`; a number or a `skipIWR` / `final` call with `Math.floor(n / 2)`; the host's half goes into the ORIGINAL `applyDamage` (so host IWR applies as the system does); the guardian takes the remainder (the damage before IWR minus the host's half) as a plain HP loss, no IWR, temporary HP first, through the existing `pf2edcShareLifeGuardian`-marked write (reuse the exported writer/`splitDamage` of `share-life.mjs`; the leaf adds NO new `"system.attributes.hp.value":` string, so `tests/damage-taken-direct-writes.test.mjs` stays unchanged: if it must, add one classified row with a one-line reason).
- **The old pair stands down while a seam call is in flight** (a per-actor in-flight marker set around the original call; `stashShareLifeHp` / `handleShareLifeHpChange` return early when it is set), so a hit is never split twice. D1 (post-IWR split) then applies only to direct HP writes; the header comment of `share-life.mjs` says so.
- **"Reduced to 0 ... the spell ends":** the existing `hostZero` / `guardianZero` release in `splitDamage`'s callers is reused (and the GM card line); healing and zero or negative damage pass through untouched.
- **Specifier's reading (flagged for the owner in the PR body):** a host immune to the damage type takes 0 and the guardian still takes the unreduced other half ("the remainder of the damage", not tied to what the host lost); the old path gave the guardian nothing.
- **Left out:** `dungeon-combat.mjs` (not edited). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| wrapper | the `applyDamage` override that calls `withIwrAdjustments(this, clean, b => original.call(this, b, ...rest), ctx)` | reaction-intercept.mjs:837 |
| call args | `{ damage: DamageRoll | number, token, item, rollOptions, skipIWR?, final? }` | pf2e 8.7.2 applyDamage; Task 1 lists callers |
| bond | actor flag `bond` `{ hostTokenId, state: "bonded" }`, `guardiansBondedTo(hostToken)` | bond.mjs |
| guardian write | `ga.update({ "system.attributes.hp.value", ...hp.temp }, { [SHARE_LIFE_GUARDIAN]: true })` | share-life.mjs:150 |

## Review Focus

- Ticket example gives host 5, guardian 10; fire weakness 5 with 20 damage gives host 10 + 5 = 15, guardian 10; an immune host takes 0 and the guardian 10.
- A number, a `skipIWR` and a `final: true` call halve with no IWR.
- A direct HP write still splits through the old pair, exactly once; a hit through the seam is never split twice.
- Healing and an unbonded host are untouched; temporary HP order on each side.

## File Structure

- Create `scripts/share-life-seam.mjs`, `tests/share-life-seam.test.mjs`.
- Modify `scripts/reaction-intercept.mjs` (one line at the wrapper), `scripts/share-life.mjs` (in-flight check, export the guardian-write helper, header comment), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Three reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read how the `applyDamage` wrapper is installed (`reaction-intercept.mjs` ~800-850; libWrapper or direct, who calls `isDamageWrapperInstalled`, `damage-wrapper-state.mjs`) and where the one-line call sits relative to `withIwrAdjustments`; confirm `DamageRoll#alter(0.5, 0)` rounding against the pf2e half-damage button on a live roll (ops-verifier, read-only: 15 damage halves to 7 or 8; state which) and what `damage` shapes arrive; list the module paths that call `applyDamage` with a roll, a number or `final: true` (`grep -n "applyDamage(" scripts/*.mjs`; `applyBasicSaveDamage` among them) and say which would now route through the seam.

### Task 2: The seam and the stand-down

**Files:** Create `scripts/share-life-seam.mjs`; Modify the files above; Test `tests/share-life-seam.test.mjs`, `tests/share-life*.test.mjs`.

**Interfaces:**
- Produces: `shareLifeApplyDamage(actor, args, callOriginal, deps?): Promise<unknown>`; `isSeamInFlight(actor): boolean`.

- [ ] **Step 1: Write the failing tests** (an unlinked host with a bonded guardian, live-shaped): the ticket example gives host 5, guardian 10; a weakness (fire weakness 5, 20 damage) gives host 15 and guardian 10; an immune host takes 0 and the guardian 10; a number, a `skipIWR` and a `final: true` call halve with no IWR; a direct HP write still splits through the old pair exactly once; a hit through the seam is never split twice (the pair stands down); healing and an unbonded host are untouched; temporary HP order on each side; a side reaching 0 ends the spell with the existing card line; a throwing guardian write does not lose the host's damage (a GM note, as the old path).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/share-life-seam.test.mjs tests/share-life*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (no combat-core import, #2388), the one-line wrapper call, the in-flight stand-down and the header comment.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/damage-taken-direct-writes.test.mjs`, `tests/reaction-intercept*.test.mjs`, `tests/iwr-adjustments*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `share-life-seam.mjs` imported by `reaction-intercept.mjs` and importing `share-life.mjs`, the #2359 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch host with fire resistance 5 bonded to a scratch guardian takes 20 fire through the system's apply-damage button: host loses 5, guardian 10, one GM card; a direct HP edit still splits once.
- [ ] **Step 7: Commit** `git commit -m "fix(#2827): Share Life halves before the host's IWR"`.

## Gate

- Targeted tests, the direct-writes guard, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the seam leaf and one-line wrapper call (Task 2); halving per damage shape (Task 2); the guardian remainder with no IWR (Task 2); the stand-down and the unchanged fallback (Task 2); zero-HP release (Task 2); healing/zero passthrough (Task 2); Task 1's three reads; the spec tests (Task 2).
- Found beyond the spec: the wrapper that carries `withIwrAdjustments` is in `reaction-intercept.mjs:837` (`dungeon-combat.mjs:13647` is only a caller), so the one line belongs there; the guardian write must reuse `share-life.mjs`'s so the direct-writes guard stays unchanged.
- Left to code reads at implementation: Task 1's install, rounding and caller answers.
- Types: `shareLifeApplyDamage`, `isSeamInFlight` are named the same in every task.
