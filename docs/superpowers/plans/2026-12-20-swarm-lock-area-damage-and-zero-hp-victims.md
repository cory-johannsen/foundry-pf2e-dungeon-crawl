# Swarm Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (#3247) Flea Fever locks Drained against natural recovery through the existing affliction lock; (#3248) Swarming Bites damage carries the `area-damage` roll option so a swarm's area-damage weakness applies; (#3249) a defeated NPC victim keeps the GM note while a dying player character still gets the poison exposure and the follow-up Blood Drain. No temporary-HP timer is built (no text gives a duration).

**Architecture:** #3247 is data only: `lockedCondition: "drained"` on Flea Fever's four stages in `data/npc-afflictions.json` (the #1663/#1666 lock in `afflictions.mjs` and `unveil-secret.mjs` already exists). #3248 gives `applyBasicSaveDamage` an optional `rollOptions` list passed through to `applyDamage`; `swarming-bites.mjs` passes `["area-damage"]` for the damage. #3249 changes the `isDefeated` branches in `swarming-bites.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON tables, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-swarm-lock-area-damage-and-zero-hp-victims-design.md` (Refs #3247, #3248, #3249; all stay open as trackers).

## Global Constraints

- Refs #3247, #3248, #3249, stay open: no closing keyword anywhere.
- #3247: the hash-pinned `reviewed` block of Flea Fever is unchanged; only each stage's `lockedCondition` and its text change (the "(a note: the module does not enforce it)" tail is dropped). The lock lifts when the affliction ends because its marker goes; the affliction's own writes are the GM's and are not blocked. Known limit, recorded in the entry note and the PR: Drained from any other source on the same creature is locked too, since the lock cannot tell sources apart.
- #3248: `applyBasicSaveDamage(damageRoll, outcome, target, attacker, { bypass, skipIWR, rollOptions })` gains `rollOptions` (an Array of strings, default none: every other caller is unchanged and must not pass the key). The save descriptor in `swarming-bites.mjs` keeps its own `rollOptions: ["area-effect"]`; the damage call gets `["area-damage"]` (pf2e tests the roll option `area-damage`, no shape is needed). Other area sources (breath weapons, area spells) are NOT changed here; the PR lists the callers that would need the same, for the reporter to size.
- #3249: no temp-HP timer. `writeLargerTempHp` stays as the module's approximation of Player Core's "keep the amount you already have or gain the new" choice, recorded as an approximation, not a rule. A defeated NPC keeps the GM note (it is dead); a player character at 0 HP is dying and still alive, so it gets the exposure and the follow-up.
- `scripts/dungeon-combat.mjs` is frozen (#2388): the only edits there are the `applyBasicSaveDamage` signature and its `applyDamage` argument line (Task 2). Run every test that `readFileSync`s `dungeon-combat.mjs` (grep `tests`) after, keeping pinned lines verbatim. New logic lives in `swarming-bites.mjs`.
- Agents never bump `module.json`.
- Architecture impact: none expected (no import edges change).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Affliction marker | `flags.pf2e-dungeon-crawl.<affliction>.lockedCondition` on the live marker effect | table row in `npc-afflictions.json` | `afflictions.mjs` copies the stage's value |
| NPC weaknesses | `system.attributes.weaknesses`: `{ type, value }` objects (Mandragora Swarm: area-damage 15; Flea Swarm: 4) | same | read-only live query |
| `applyDamage` roll options | the `rollOptions` argument, an Array or Set, tested by pf2e for `area-damage` | n/a | Task 2 Step 1 live check |
| Dying character | `isDefeated` for a character at 0 HP, to be confirmed (Task 3 Step 1); a defeated NPC is dead | n/a | read-only live query |

Fixtures give a live Flea Fever marker locking Drained and the same after the cure, a live Mandragora Swarm applying its area weakness, and a dying player character exposed with a defeated NPC noted, alongside the pack shape.

## Review Focus

- A player-client rest cannot reduce Drained while the Flea Fever marker exists, and can once the cure removes it; the GM's own writes still go through.
- A Strike or other non-swarm damage path never gains the `area-damage` option by accident (only `swarming-bites.mjs` passes it).
- A Mandragora Swarm (area-damage weakness 15) takes the extra damage from Swarming Bites; a creature with no area-damage weakness takes the same damage as before.
- A dying player character that failed the save is exposed and Blood Drained; a defeated NPC is noted and neither runs; a character that dies outright (past dying) is treated as defeated for the note.
- The temp HP granted by Blood Drain is unchanged (no timer, no new expiry).

---

### Task 1 (#3247): Flea Fever's Drained lock

**Files:**
- Modify: `data/npc-afflictions.json` (Flea Fever's four stages: `"lockedCondition": "drained"` and the stage `text` without the "(a note: ...)" tail)
- Test: `tests/afflictions-lock.test.mjs`, `tests/afflictions-swarm-venoms.test.mjs` (extend), the affliction table test that pins stage texts (find with `grep -ln "Flea Fever" tests`)

**Interfaces:**
- Consumes: the existing `lockedCondition` copy in `afflictions.mjs` and the player-client block in `unveil-secret.mjs`.
- Produces: Flea Fever stages with `lockedCondition: "drained"`.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** With a Flea Fever marker on a zz player character, a player-client Rest for the Night (Drained reduced by 1 per rest) must not reduce Drained; deleting the marker lets it. Record in the test header. If the rest path bypasses the lock, stop and message the planner.
- [ ] **Step 2: Write the failing tests:** each of the four stages carries `lockedCondition: "drained"`; the stage text no longer says "the module does not enforce it"; a live marker from stage 2 carries `lockedCondition` `"drained"` on the marker (Sickened is not locked by this affliction); the lock blocks a non-GM change to Drained while the marker lives and allows it after; the Flash Web lock on Sickened is untouched.
- [ ] **Step 3: Run** `npx vitest run tests/afflictions-lock.test.mjs tests/afflictions-swarm-venoms.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the data change; keep the entry's `reviewed` block and hash as they are.
- [ ] **Step 5: Run** the two files, the table test for the data file and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3247): Flea Fever locks Drained` (Refs #3247, stays open).

### Task 2 (#3248): the `area-damage` roll option

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `applyBasicSaveDamage` options object and its `applyDamage` call, ~line 10785-10802, two lines: add `rollOptions = null` to the destructured options and `...(rollOptions ? { rollOptions } : {})` to the `applyDamage` argument), `scripts/swarming-bites.mjs` (the `applyBasicSaveDamage` call at ~282: pass `{ rollOptions: ["area-damage"] }`), `scripts/dungeon-combat.mjs` `swarmingBitesDeps` only if it wraps `applyBasicSaveDamage` without forwarding a fifth argument (it passes the function directly at ~8311: no change expected)
- Test: `tests/swarming-bites.test.mjs`, `tests/swarming-bites-wiring.test.mjs`, the `applyBasicSaveDamage` tests (find with `grep -ln "applyBasicSaveDamage" tests`)

**Interfaces:**
- Consumes: pf2e's `applyDamage({ damage, token, outcome, rollOptions })`.
- Produces: `applyBasicSaveDamage(damageRoll, outcome, target, attacker, { bypass, skipIWR, rollOptions })` passing `rollOptions` through when given and nothing when not.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** On a live Mandragora Swarm zz copy (area-damage weakness 15), call `actor.applyDamage({ damage: roll, token, rollOptions: ["area-damage"] })` and compare with the same call without the option: the first takes 15 more damage (per pf2e's weakness rule). Record in the test header.
- [ ] **Step 2: Write the failing tests:** `applyBasicSaveDamage` with `rollOptions: ["area-damage"]` calls `applyDamage` with `rollOptions` equal to that list; without it the `applyDamage` argument has no `rollOptions` key (every existing caller unchanged); `swarming-bites.mjs` passes the option for the damage and keeps `rollOptions: ["area-effect"]` on the save descriptor; an end-to-end case with a live-shaped Mandragora Swarm weakness through a fake `applyDamage` that applies weaknesses by option.
- [ ] **Step 3: Run** the affected files. Expected: FAIL.
- [ ] **Step 4: Implement** the two small edits.
- [ ] **Step 5: Run** the affected files, every test that `readFileSync`s `dungeon-combat.mjs`, and the whole-`scripts/` scan guards through the flock. In the PR, list the other callers of `applyBasicSaveDamage` that deal area damage (breath weapons, area spells: `grep -rn "applyBasicSaveDamage" scripts`) as candidates for the reporter; do not change them. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3248): Swarming Bites damage carries the area-damage option` (Refs #3248, stays open).

### Task 3 (#3249): 0-HP victims

**Files:**
- Modify: `scripts/swarming-bites.mjs` (the two `isDefeated` branches at ~289 and ~316), `data/npc-swarming-bites.json` notes only if a row's `limitations` text mentions the temp-HP duration or the defeated note
- Test: `tests/swarming-bites.test.mjs`, `tests/swarming-bites-table.test.mjs`

**Interfaces:**
- Consumes: `victim.isDefeated`, `victim.actor.type`, the existing exposure and follow-up calls.
- Produces: an `isDeadVictim(victim) -> boolean` helper in `swarming-bites.mjs` (true for a defeated NPC, or a character whose dying value reached the death threshold; false for a character at 0 HP who is dying): the two branches use it instead of `victim.isDefeated`.

- [ ] **Step 1: Live check, read-only (ops-verifier, zz scratch scope).** On a zz player character at 0 HP and Dying 1: report `combatant.isDefeated`, `actor.hp.value`, the `dying` condition value and whether the actor has the `dead` status; the same for a zz NPC at 0 HP. Record in the test header. Decide `isDeadVictim` from the answer (an NPC at 0 HP defeated; a character dead only with the `dead` condition).
- [ ] **Step 2: Write the failing tests:** a dying character that fails the save is exposed (`applyExposure` called) and Blood Drained (follow-up run) with no "by hand" note; a defeated NPC gets the GM note and neither runs; a dead character (status dead) is treated like a defeated NPC; the existing cases for living victims are unchanged; the temp HP is still written with `writeLargerTempHp` and no timer is set.
- [ ] **Step 3: Run** the two files. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** `isDeadVictim` and use it at both branches. Do not add a duration or any timer.
- [ ] **Step 5: Run** the two files, `tests/swarming-bites-wiring.test.mjs`, `tests/afflictions-swarm-venoms.test.mjs` and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3249): a dying character is exposed and drained, a dead NPC is noted` (Refs #3249, stays open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set: (1) rests a Flea Fever zz character from the player client and confirms Drained does not drop, then cures it and confirms it can; (2) has an AI Mandragora Swarm use Swarming Bites on another swarm with an area-damage weakness and confirms the extra damage; (3) has the swarm bite a zz player character at 0 HP and confirms the exposure, and a zz NPC at 0 HP gets the GM note only. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3247, #3248, #3249, stay open".

## Self-review

- Spec coverage: the lock data change (Task 1), the pass-through option and the swarm's use (Task 2, other callers listed for the reporter), the character branch with no timer (Task 3), live checks in each task.
- The frozen-file edits are limited to Task 2's two lines.
- Types: `rollOptions` and `isDeadVictim` are the only new names; each is defined in the task that uses it.
