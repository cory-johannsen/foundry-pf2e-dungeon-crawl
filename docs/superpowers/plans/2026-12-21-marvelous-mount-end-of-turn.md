# Marvelous Mount: The End-of-Turn Condition on Walking on Water Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A rank-3 Phantom Mount (Marvelous Mount heightened to 3rd rank) that ends its owner's turn standing on water with no solid ground under it sinks: the module clears its `walkOnWater` and posts one card.

**Architecture:** `summon-derive.mjs` records the rank-3-only condition as `endsOnGround`, `npc-summon.mjs` writes it as the actor flag `walkOnWaterEndsOnGround`, and a new leaf `scripts/mount-sink.mjs` checks it on `pf2e.endTurn` for the owner's combatant. Task 1 is a read-only live check of what is already on.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-marvelous-mount-end-of-turn-design.md` (Refs #3471, #3258, #3463, #983).

**Depends on:** nothing unmerged.

## Global Constraints

- Pack text (Marvelous Mount, 2nd rank, 8.7.2): heightened (3rd) "The mount can walk on water, but it must end its turn on solid ground or sink." Heightened (4th) Speed 60 ft and walk on water, **no** end-of-turn clause. Heightened (5th) 60 ft Speed, walk on water, fly Speed 60 ft "but it must end its turn on a surface or fall" (a flying clause, not water). Heightened (6th) Speed and fly 80 ft. Read the text from the pack before writing the reviewer notes.
- The mount is the target's minion and never takes its own turn (#983): "its turn" ends when its **owner's** turn ends (`pf2e.endTurn` for the owner's combatant; minions found with `liveMinionsOf`, `npc-summon.mjs:234`).
- `endsOnGround: true` for **rank 3 only**; ranks 4-6 carry no condition.
- "Sinks" = the module clears `walkOnWater` on that mount and posts **one** card. The mount is then an ordinary creature in water: the submerged-regions seam (#1201) gives it Remaining Air if it breathes and the water is deep, and normal swimming and terrain rules govern its moves. What happens to a rider stays the GM's call, and the card says so (a specifier call).
- Out of scope: the 5th-rank "fly, must end its turn on a surface or fall" clause. The implementer checks whether it is modelled (`flyer-fall.mjs`, #3256 may already cover it) and reports it through the dispatcher to the reporter if not.
- The `water-walking.mjs` header ("stays off") is corrected. `dungeon-combat.mjs` is not touched. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| mount actor flags | `pf2e-dungeon-crawl.walkOnWater` (boolean) written by `applyDerivedStats` (`npc-summon.mjs:203`); read with `actor.getFlag` (`water-walking.mjs:40`) | n/a | summon-derive.mjs:37-41 |
| derived speeds | `{ land, fly, walkOnWater }` per rank 2-6; rank 3 `{ 40, null, true }` | n/a | summon-derive.mjs:37 |
| minion | a Combatant flagged `minionOf` (the summoner's combatant id); `liveMinionsOf(combat, ownerCombatantId)` | n/a | npc-summon.mjs:213-240 |
| terrain at a point | `terrainAt(scene, { x, y, elevation })` returns `{ kinds: Set, difficulty, zones }`; water is `kinds.has("water")`, `zones[].submerged` true for a deep zone | n/a | terrain.mjs:56 |
| breathing | `breathesAir(actor)` (submerged-regions.mjs:49); the reconcile seam starts Remaining Air when a token is inside a submerged water zone | n/a | #1201 |

## Review Focus

- A rank-3 mount ending its owner's turn on water sinks: the flag clears, exactly one card posts, and in deep (submerged) water it then holds its breath through the existing seam.
- A rank-3 mount on solid ground, or on a bridge or floor region over water, does not sink; a rank-4 mount on water does not sink; a rank-5/6 mount does not sink from this rule.
- A mount that is not a minion of the ending combatant is untouched; a dead mount (0 HP or defeated) is skipped; a second end-of-turn (no flag now) never double-posts.
- The solid-ground rule is explicit: the mount's square is "solid" when it has no `water` terrain kind, or when it also carries another walkable kind (`stone`, `rubble`, `uneven`, `climbable` count as ground a bridge or floor region would add; `chasm` and `lava` do not). The implementer confirms how module rooms mark a bridge (`grep -rn "bridge" scripts data`) and records the rule in the PR body.
- A token with unreadable terrain (no scene regions) is treated as solid ground, never sunk.

## File Structure

- Create `scripts/mount-sink.mjs`, `tests/mount-sink.test.mjs`.
- Modify `scripts/summon-derive.mjs`, `scripts/npc-summon.mjs`, `scripts/water-walking.mjs` (header), `scripts/module.mjs` (one call in the existing `pf2e.endTurn` hook at ~1963), `tests/summon-derive*.test.mjs`, `docs/architecture.md`, GROUPS.

---

### Task 1: Read-only live check of the current state

**Files:** none (a report in the PR body).

- [ ] **Step 1: Ops-verifier read-only check (zz scratch scope, no writes):** summon a rank-3 Marvelous Mount on a scratch scene (or read an existing one) and report whether the mount actor carries `pf2e-dungeon-crawl.walkOnWater === true` and no `walkOnWaterEndsOnGround`; do the same for ranks 4-6 if one exists. The ticket's claim that the heightened mode "stays off" is what this settles. If `walkOnWater` is **false** at rank 3, fix `npc-summon.mjs`/`summon-derive.mjs` in Task 2 before the sink logic and say so in the PR.
- [ ] **Step 2: Record** the result in the PR body; no commit.

### Task 2: The condition, the sink and the docs

**Files:** Create `scripts/mount-sink.mjs`, `tests/mount-sink.test.mjs`; Modify the files above.

**Interfaces:**
- Produces: `summon-derive.mjs` speeds gain `endsOnGround` (true for rank 3 only, false otherwise) and the derived stats carry `walkOnWaterEndsOnGround`; `applyDerivedStats` writes flag `walkOnWaterEndsOnGround`; `mountSinks(scene, token, terrainAtFn = terrainAt): boolean` (true when the token's square reads water and no solid kind); `sinkMountsAtEndOfTurn(combat, ownerCombatant, deps = {}): Promise<number>` (the number sunk; never throws); the sink clears `walkOnWater` with `actor.setFlag`/`unsetFlag` (read back with `getFlag`, never from an update diff, v14 ForcedDeletion) and posts one chat card through `deps.post`.

- [ ] **Step 1: Write the failing tests** (live-shaped: a summoned mount with a `minionOf` combatant flag and an unlinked token, actor flags through `getFlag`, a scene with a water terrain region built as `terrainAt` reads it, an owner combatant, a bridge region overlapping the water): the five spec cases (rank-3 on water sinks with the flag cleared and one card, plus Remaining Air in deep water through the existing submerged seam when the test wires it; rank-3 on solid ground or a bridge does not; rank-4 on water does not; not-this-owner's minion untouched; dead mount skipped), plus: no `walkOnWaterEndsOnGround` flag means untouched; terrain unreadable means solid; `deriveSummonStats` for ranks 2-6 sets `endsOnGround` only at 3.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/mount-sink.test.mjs tests/summon-derive*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the derive field, the flag write, `mountSinks` and `sinkMountsAtEndOfTurn`; add one call to the existing `pf2e.endTurn` hook in `module.mjs` (inside the active-GM gate it already has) and correct the `water-walking.mjs` header comment. If Task 1 found `walkOnWater` false at rank 3, fix that first.
- [ ] **Step 4: Run to verify pass:** the same files, the existing `tests/npc-summon*.test.mjs`, `tests/water-walking*.test.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `mount-sink.mjs` imported by `module.mjs`, importing `npc-summon.mjs`, `terrain.mjs`, `submerged-regions.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a rank-3 mount on a scratch water region: ending the owner's turn on water sinks it (one card, flag cleared, Remaining Air in deep water); on the bridge region it stays up.
- [ ] **Step 7: Commit** `git commit -m "feat(#3471): a rank-3 Marvelous Mount sinks when its owner ends the turn on water"`.

## Gate

- Task 1's read-only result is recorded; targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the read-only first task (Task 1); the condition recorded from the text for rank 3 only (Task 2); `mount-sink.mjs` on `pf2e.endTurn` for the owner (Task 2); sinking = flag cleared + one card + existing submerged seam, rider is the GM's call (Task 2); the 5th-rank flying clause reported, not built (Global Constraints); the header correction (Task 2 Step 3); the five spec tests (Task 2 Step 1).
- Left to code reads at implementation: how a bridge or floor region over water is marked in the module's terrain (the solid-ground rule is stated with a stated fallback), the exact `pf2e.endTurn` hook line, and whether #3256 already covers the 5th-rank flight clause.
- Types: `endsOnGround`, `walkOnWaterEndsOnGround`, `mountSinks`, `sinkMountsAtEndOfTurn` are named the same in every task.
