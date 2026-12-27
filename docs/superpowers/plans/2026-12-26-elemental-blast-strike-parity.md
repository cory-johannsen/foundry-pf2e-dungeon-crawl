# Elemental Blast Strike-Path Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI Elemental Blast (`executeElementalBlast`, `scripts/elemental-blast.mjs:231`) gains the Strike-path pieces RAW says apply to an impulse attack: the concealed/hidden flat check, cover, Shield Block (physical damage only), attack-triggered counter-Strikes (per reviewed row) and Fake Out; Instant Return and Redirecting Shot are recorded not applicable.

**Architecture:** A new leaf `scripts/blast-attack-parity.mjs` holds five wrappers over the combat functions; `executeElementalBlast` takes them through its existing `deps`; `dungeon-combat.mjs` (frozen, #2388) wires them with one-liners as it does for the other cores (the call at ~15611 passes `{ defeat: applyDefeatIfReducedToZero, finish: finishDamageBy }`; `OSTENTATIOUS_RELOAD_CORE` at ~14376 is the model). The order mirrors the Strike path (`dungeon-combat.mjs` ~7006-7092 and ~10646-10747): flat check; Fake Out's pre-roll assist; the roll inside the cover wrap; counter-Strikes; the existing #2919 AC-bonus reactions (`scripts/blast-reactions.mjs`); damage; Shield Block.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-elemental-blast-strike-parity-design.md` (Refs #3011, #2919, #2494, #2288).

**Depends on:** nothing unmerged (#2919 is built).

## Global Constraints

- **Rules (pf2e 8.7.2), per piece:** flat check: Concealed DC 5 / Hidden DC 11 "when targeting you with an attack, spell, or other effect", area effects exempt; a blast is an attack: build, before the roll; a failed check makes the blast miss (`lightFlatCheckMisses`, `dungeon-combat.mjs:7006` form). Cover: a circumstance bonus to AC against attacks: the roll runs inside the same temporary cover effect (`withCoverBonus`, exported at `dungeon-combat.mjs:6906`). Shield Block: trigger "you would take physical damage (bludgeoning, piercing, or slashing) from an attack": build for PHYSICAL blast types only (earth or wood: bludgeoning or piercing; never fire, cold or electricity), reading the damage types from the roll (`PHYSICAL_DAMAGE_TYPES` of `blast-reactions.mjs`; `resolveShieldBlockForHit` at `dungeon-combat.mjs:4387`). Counter-Strikes (`applyOtherTriggeredReactions`, `dungeon-combat.mjs:3804`): each reaction's own trigger text decides; Task 1 audits the reviewed table and adds a reviewed `onImpulseAttack` flag per row (default off): a row whose pinned text says "attack" applies, one that says "Strike" does not. Ally assists (`applyAllyAssistReactions`): Instant Return (needs "a ranged attack using ammunition") and Redirecting Shot (needs "a thrown weapon or ammunition") do not fit a blast: recorded not applicable with the reason; Fake Out ("an ally is about to use an action that requires an attack roll") fits and is built through its pre-roll seam `preAttackAssist` (not the post-roll function the ticket names).
- **Exactly-once:** each reaction is spent once; a failing wrapper returns the rolled outcome unchanged (fail closed, as `blast-reactions.mjs` does); no wrapper throws.
- **Blast facts (live, v0.134.358, `blast-reactions.mjs` header):** the attack message has `flags.pf2e.context.action === "elemental-blast"`, an `identifier` `<element>.<damageType>.<melee|ranged>.<cost>` and `options` (Array in the stored message, possibly a Set in the pre-roll context); a blast has no Strike item, so no Strike rider is built and `requiresStrike` rows are never offered.
- **Specifier's reading (flagged for the owner in the PR body):** Shield Block applies to any physical-damage attack including an impulse, from the trigger's own words.
- **Left out:** Strike riders (settled in #2919: none applies). New combat code stays out of `dungeon-combat.mjs` (one-liners only; run the source-pin tests after any edit). Agents never bump `module.json`. Deployment impact: world reload (module code under `scripts/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| blast attack message | `flags.pf2e.context.action` `"elemental-blast"`, `identifier`, `options` | blast-reactions.mjs header |
| damage type | the second segment of the `identifier`; `PHYSICAL_DAMAGE_TYPES` Set | blast-reactions.mjs |
| target defences | a live target with a raised shield (`itemTypes.equipment`/`system.heldShield` per the Strike path's Shield Block reader), concealed/hidden flags via the Strike path's flat-check reader | Task 1 |
| reaction rows | the reviewed counter-Strike table rows (`applyOtherTriggeredReactions` reads them); `onImpulseAttack` is the new reviewed flag | Task 1 |
| Aid / Fake Out | `preAttackAssist(combat, combatant, target, extras)` returns the roll extras (an Aid modifier) | dungeon-combat.mjs:7019 |

## Review Focus

- A concealed target makes a blast miss on flat DC 5, a hidden one on DC 11; an area effect is not subject (a blast is not).
- Cover adds its bonus to the roll's AC and the temporary effect is removed afterwards even on a throw.
- Shield Block is offered against an earth blast and not against a fire one, and spends the reaction once.
- A counter-Strike row flagged `onImpulseAttack` fires and a Strike-only row does not; Fake Out adds its Aid modifier before the roll; Instant Return and Redirecting Shot are never offered.
- A Strike's behaviour and the existing #2919 reactions are unchanged.

## File Structure

- Create `scripts/blast-attack-parity.mjs`, `tests/blast-attack-parity.test.mjs`.
- Modify `scripts/elemental-blast.mjs` (the five calls through `deps`), `scripts/dungeon-combat.mjs` (the wiring one-liners and a `BLAST_PARITY_CORE` object), the reviewed reaction table and its validator/test (the `onImpulseAttack` flag), `tests/elemental-blast*.test.mjs`, `docs/architecture.md` / `GROUPS`.

---

### Task 1: Audit and reads

**Files:** none (read-only; findings go in the PR body and Task 2's table edit).

- [ ] **Step 1:** Read `executeElementalBlast` end to end (the roll call, where outcome and damage happen) and `applyBlastReactions`; read the Strike path's exact order and arguments for each of the five pieces (`dungeon-combat.mjs` 7006-7092, 10646-10747, 3804, 4387, 6906); audit every row of the reviewed counter-Strike table against its pinned text and decide `onImpulseAttack` per row (`attack` wording yes, `Strike` wording no), listing each decision; confirm `preAttackAssist` needs only combat, combatant, target and extras and what it returns.

### Task 2: The parity leaf and the wiring

**Files:** Create the leaf and tests; modify the files above.

**Interfaces:**
- Produces: `blastFlatCheckMisses(core, combat, combatant, target)`, `withBlastCover(core, combat, combatant, target, roll)`, `blastFakeOutExtras(core, combat, combatant, target)`, `blastCounterStrikes(core, combat, combatant, target, message, outcome)`, `blastShieldBlock(core, combat, combatant, target, damageRoll, damageType)` in `scripts/blast-attack-parity.mjs` (each takes the `core` object of combat functions handed in, so the leaf imports no combat module); `BLAST_PARITY_CORE` in the core.

- [ ] **Step 1: Write the failing tests** (a live kineticist NPC, a live target with a raised shield, tokens on a real grid, through `executeElementalBlast`): a concealed target flat-check misses on DC 5, a hidden one on DC 11; cover adds its bonus to the AC; Shield Block offered against an earth blast and not against a fire one; a counter-Strike row flagged `onImpulseAttack` fires and a Strike-only row does not; Fake Out adds its Aid modifier before the roll; Instant Return and Redirecting Shot not offered; each reaction spent once; a throwing core function leaves the outcome unchanged; the reaction-table test: every row carries a reviewed `onImpulseAttack` boolean.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/blast-attack-parity.test.mjs tests/elemental-blast.test.mjs` (add the existing blast and reaction table tests: `grep -ln "executeElementalBlast\|blast-reactions" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the `deps` calls in `executeElementalBlast` in the Strike path's order, the flag in the reaction table and validator, and the one-line wiring plus `BLAST_PARITY_CORE` in `dungeon-combat.mjs`.
- [ ] **Step 4: Run to verify pass:** the same files, the Strike-path reaction tests (`grep -ln "resolveShieldBlockForHit\|applyOtherTriggeredReactions" tests/*.test.mjs`), the source-pin tests that read `dungeon-combat.mjs`, `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (the new leaf and its importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch kineticist blasts a scratch concealed target (flat check shown), a scratch target behind cover (AC bonus) and a scratch shield-raised target with an earth blast (Shield Block offered) and a fire blast (not offered).
- [ ] **Step 7: Commit** `git commit -m "feat(#3011): Strike-path parity for the AI Elemental Blast"`.

## Gate

- Targeted tests, the source-pin and re-export tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: five pieces and two not-applicable records (Task 2); the `onImpulseAttack` audit (Task 1 decides, Task 2 writes); the order mirroring the Strike path (Task 2); the spec's seven tests (Task 2); Fake Out through `preAttackAssist` (Task 2).
- Found beyond the spec: all five combat functions live unexported or in the frozen `dungeon-combat.mjs` (only `withCoverBonus` is exported), so the leaf takes them as a `core` object wired by one dispatch line, the `OSTENTATIOUS_RELOAD_CORE` pattern; the attack-message options may be a Set in the pre-roll context (`blast-reactions.mjs`), so wrappers read via the existing `toArray`.
- Left to code reads at implementation: Task 1's roll site, argument shapes and per-row decisions.
- Types: the five wrapper names and `BLAST_PARITY_CORE` are named the same in every task.
