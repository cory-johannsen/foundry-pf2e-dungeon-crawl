# Elemental Blast AC-bonus Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI Elemental Blast (#2494) lets the target's AC-bonus reactions (Wing Deflection, Ghost Dodge and the like) and an ally's (Deflecting Shot) run after the blast's attack roll, as the Strike path does, so a hit turned into a miss deals no damage.

**Architecture:** `executeElementalBlast` (`scripts/elemental-blast.mjs`) reads the roll's outcome and goes straight to damage. It gains one call after the roll and before damage: `d.reactToAttack({ combat, combatant, target, outcome, melee, damageType })`, a dep that defaults to a new `scripts/blast-reactions.mjs` function `applyBlastReactions`. That function captures the attack chat message at once, builds a blast context, and calls the existing `applyTargetedByAttackReactions` (`combat-leaves-4.mjs` ~549) with it. The existing `attackReactionContext` (`combat-leaves.mjs` ~1241) is not edited: `applyTargetedByAttackReactions` gains one optional argument (`ctxOverrides`, merged over the message-derived context), so the Strike path's call is unchanged. The pre-roll seam (`acBonusIntercept`, `check-roll-intercept.mjs` ~253) gets the same physical-damage rule through one shared helper, so Swat Projectile is not offered against an energy blast on either seam. `dungeon-combat.mjs` is untouched or gets a deps line only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-elemental-blast-reactions-design.md`. Refs #2919, #2494, #1574, #931, #1880.

## Global Constraints

- **No Strike riders (spec finding 1, answers #2494's plan owner-review point 3):** every Strike rider reads the Strike item (`attackEffects`, critical specialization, passive equipment riders); a blast is an impulse attack with no Strike item. None are built.
- **Rule text (pf2e 8.7.2, quoted):** Swat Projectile (Stone Giant, Fetch Behemoth): trigger "targeted by a physical ranged attack". An energy blast is not physical, so `isPhysicalRanged` is true only when the attack is ranged **and** its chosen damage type is bludgeoning, piercing or slashing (an earth or wood blast can be physical; the candidate's `damageType` says which). Worker, Task 1 Step 1: re-read the Swat Projectile text and `requiresPhysicalRanged` rows (`npc-reactions.mjs` ~481, ~496) and paste the quotes on #2919.
- **Blast context (Task 1):** `{ isStrike: false, isMelee: candidate.melee, isPhysicalRanged: !melee && PHYSICAL.has(damageType), rollTotal/dcValue/natural/outcome from the attack message }`. Rows with `requiresStrike` are not offered; rows that react to any attack roll are (`combat-leaves-4.mjs` ~465-466).
- **One call, after the roll, before damage (Task 1):** the executor captures the attack message at once (`game.messages.contents.at(-1)`, as the Strike path does at `dungeon-combat.mjs` ~6915, because reactions post further messages) and replaces the rolled outcome with the returned one; a hit turned into a miss deals no damage and the card says so ("Elemental Blast ... misses (turned by <reaction>)"). A failing reaction check never blocks the blast: `applyTargetedByAttackReactions` already catches and returns the rolled outcome.
- **No double firing (spec design 3, Task 2):** the pre-roll intercept (`acBonusIntercept`) may already see the blast's roll. A reaction is marked used before the roll, and collected options require an unused reaction, so it fires once whichever seam sees it first. Task 2 Step 1 reads live which seam fires for a blast; a test pins that one reaction is never spent twice.
- **Left out (spec design 4):** attack-triggered counter-Strikes (Tail Lash and similar), ally assists, Shield Block, cover and the concealed/hidden flat check: separate parity pieces, one reporter ticket (the specifier is asking for it; #3011 holds the Strike path's other pieces).
- Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2919, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| attack message | n/a | `game.messages.contents.at(-1)` after `blast.attack(...)`: `flags.pf2e.context.options` (Set or Array; `Array.from` as the Strike path does), `.outcome`, `.dc.value`, `rolls[0].total` |
| blast config | `{ element, damageType, melee }` | the candidate's own fields; `damageType` a string slug ("fire", "bludgeoning"), read with `dtValue` as the executor already does |
| outcome | n/a | one of `criticalSuccess/success/failure/criticalFailure`; the executor's `outcomeOf(rolled)` already reads it from the message, else the roll's degree |
| reaction rows | `npc-reactions.mjs` `requiresPhysicalRanged`, `requiresStrike` | the same rows as the Strike path; Task 1 Step 1 prints which rows exist for a live Stone Giant |
| reactor usage | n/a | the reaction-used marker the existing `collectDefensiveReactionOptions` reads; Task 2 reads it live after one blast |

Type branches: melee versus ranged blast; physical versus energy damage type; reaction turns the hit versus not; target is the reactor versus an ally reactor; pre-roll seam fires versus not.

## Review Focus

- A reaction that turns a blast hit into a miss leaves the target undamaged and the card says so (Task 1).
- A reaction that does not turn the hit leaves the damage exactly as before (Task 1).
- Swat Projectile is not offered against a ranged fire blast and is offered against a ranged bludgeoning one, on both seams (Tasks 1, 2).
- A Strike-only row is never offered for a blast (Task 1).
- One reaction is never spent twice when both seams see the roll (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test runs the real `executeElementalBlast` with real `applyBlastReactions` and `applyTargetedByAttackReactions` over live-shaped actors (stubbed blast roll and reaction executor); it must **fail** while the executor's call or the `ctxOverrides` argument is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** dropping the call (Task 1); `isPhysicalRanged` true for every ranged blast (Tasks 1, 2); ignoring the returned outcome (Task 1); firing at both seams without the used-marker (Task 2).

---

### Task 1: The post-roll reaction call

**Files:** Create `scripts/blast-reactions.mjs` (`PHYSICAL_DAMAGE_TYPES`, `blastReactionContext`, `applyBlastReactions`); modify `scripts/combat-leaves-4.mjs` (`applyTargetedByAttackReactions` takes an optional sixth argument `ctxOverrides` merged over `attackReactionContext(...)` in both places it builds a context; the Strike call at `dungeon-combat.mjs` ~6921 and ~10499 are unchanged), `scripts/elemental-blast.mjs` (a `reactToAttack` dep, default `applyBlastReactions`; called between `outcomeOf` and damage; the card text names a turned hit). Test: `tests/blast-reactions.test.mjs`, update `tests/elemental-blast*.test.mjs`; regression `tests/applyTargetedByAttackReactions*.test.mjs`.

**Interfaces:** `blastReactionContext({ melee, damageType }) -> { isStrike: false, isMelee: boolean, isPhysicalRanged: boolean }`; `applyBlastReactions({ combat, combatant, target, attackMessage, outcome, melee, damageType }) -> Promise<{ outcome, turnedBy: string | null }>` (never throws; on any failure returns the rolled outcome).

- [ ] **Step 1 (live gate, read-only):** after one real blast, print the attack message's `context.options`, `outcome` and `dc` and which reaction rows `collectDefensiveReactionOptions` returns for a Stone Giant target against a ranged bludgeoning and a ranged fire blast; paste on #2919 with the Swat Projectile text.
- [ ] **Step 2: Write the failing tests** (live-shaped options Set beside the compendium Array): Review Focus lines 1-4 and the spec's testing list; a hit turned to a miss deals no damage and the card says it; an unturned hit deals the same damage; a failing reaction check returns the rolled outcome. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/blast-reactions.test.mjs tests/elemental-blast*.test.mjs tests/applyTargetedByAttackReactions*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2919: blast attacks run the target's AC-bonus reactions`).

### Task 2: One reaction, one seam

**Files:** Modify `scripts/check-roll-intercept.mjs` (the `isPhysicalRanged` line at ~253 calls the shared `blastReactionContext`/damage-type rule when the roll is an impulse blast and its damage type is known; **one line**), `scripts/blast-reactions.mjs` (`isPhysicalRangedAttack(options, damageType)`). Test: `tests/blast-reactions-seams.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** with a Stone Giant target, run one ranged fire blast and one ranged bludgeoning blast and print whether the pre-roll `acBonusIntercept` fired, whether the post-roll call fired, and the reaction-used marker after each; paste on #2919. The result decides whether the intercept needs the damage-type rule at all (if the blast roll never reaches it, Task 2 reduces to the used-marker test).
- [ ] **Step 2: Write the failing tests:** Review Focus lines 3 and 5: a reaction is spent once when both seams see the roll; Swat Projectile is not offered for a ranged fire blast and is for a ranged bludgeoning one on each seam. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/blast-reactions-seams.test.mjs tests/check-roll-intercept*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2919: one reaction per blast, physical ranged only for physical damage`).

### Task 3: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/blast-reactions-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-2 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run; `tests/strike-damage-guard.test.mjs` included, since the blast executor builds `damageArgs` first to satisfy it), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file and its imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a kineticist AI blasts a Stone Giant (Swat Projectile on a bludgeoning blast, not on fire) and a creature with an AC-bonus reaction (Wing Deflection or Ghost Dodge): the reaction fires once, a turned hit deals no damage, the card names the reaction. Note results on the ticket. **Step 7: Commit** (`#2919: wire the blast reactions`).

---

## Gate

- **Architecture impact:** one new `scripts/` file; Task 3 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Design points (review notes):** (1) no Strike riders are built (none apply); (2) a blast counts as a physical ranged attack only for physical damage types; (3) `applyTargetedByAttackReactions` gains an optional `ctxOverrides` argument rather than editing `attackReactionContext`, so the Strike path is unchanged; (4) whether the pre-roll seam sees a blast at all is read live in Task 2 Step 1.
- **Ordering:** after #2494's executor (merged, at `verification`). Tasks 1, 2, 3 in order. `combat-leaves-4.mjs` and `check-roll-intercept.mjs` seams overlap other open plans: run one at a time.
