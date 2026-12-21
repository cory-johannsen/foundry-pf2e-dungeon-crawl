# Module Heal Item and Roll Options Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every module-driven heal passes its real source item and `item:trait:<t>` roll options to `applyDamage`, so the cursed-healing wrapper (#2763) can halve a Death Grip creature's healing (#3228) and the Suspend Soul seam (#2766) can tell a magical heal (#3277), and a scan guard stops a new heal path from skipping it.

**Architecture:** A new pure `scripts/heal-args.mjs` builds the argument object the wrappers already read. Each negative `applyDamage` site calls it with its real item. A whole-`scripts/` scan guard requires every negative `applyDamage` to go through the helper or sit on a short reviewed allowlist. Neither wrapper changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-module-heal-item-and-roll-options-design.md` (Refs #3228 and #3277, both stay open as trackers).

## Global Constraints

- Refs #3228, #3277, stay open: no closing keyword anywhere.
- No change to `scripts/cursed-healing.mjs` or the Suspend Soul seam in `scripts/suspend-soul.mjs`; no trait is ever guessed. A heal with no real item passes none and keeps today's GM note.
- The halving rule is the Death Grip curse (healing AND vitality traits, rounded down, no minimum); #3228's title names Baykok's Wasting Curse in error. The planner has asked the reporter to retitle #3228; do not reference the wrong curse in code comments or tests.
- `scripts/dungeon-combat.mjs` is frozen (#2388): the only edits there are to the existing `applyDamage({ damage: -n, ... })` argument lines, replacing the object with `healApplyArgs({...})` (one line each); no other logic moves. After any edit there, run every test that `readFileSync`s `dungeon-combat.mjs` (grep `tests`), keeping pinned lines verbatim.
- Agents never bump `module.json`.
- Architecture impact: adds `scripts/heal-args.mjs`, imported by the heal sites; refresh `docs/architecture.md` prose and the GROUPS list in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block or `docs/dungeon-combat-clusters.md`), and run the cycle and export-pin guards. The plan's gate lists this check.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Item traits | `item.traits` a Set on a live document | `item.system.traits.value` an Array | `cursed-healing.mjs` header; fixtures give both |
| `rollOptions` | a Set of strings (`item:trait:healing`) | n/a | `healingTraitsOf` reads Set and Array |
| `applyDamage` args on a heal | `{ damage: <negative number>, token, item, rollOptions, skipIWR? }` | n/a | Task 1 Step 1 live check |
| Heal source | a spell item, the Battle Medicine feat or action item, or the ability or feature item | n/a | each site's own scope |

Fixtures give a live cursed actor and the live heal call (a spell item with a Set of traits, a Battle Medicine item) alongside the compendium shape, and a case with no item.

## Review Focus

- A Heal spell cast by the module on a Death Grip creature is halved (healing and vitality) and a Battle Medicine heal is not (healing and manipulate only); neither raises the "traits could not be read" whisper any more.
- A Suspend Soul creature healed by a module Heal spell (magical) runs the re-save; healed by Battle Medicine (non-magical) it does not.
- A heal whose item has no traits, or no item at all (regeneration or fast healing, if found): passes no `rollOptions` and still works, with today's GM note.
- `skipIWR: true` on the ally-effect heal survives the helper.
- The scan guard fails on a new negative `applyDamage` that bypasses the helper, and does not fail on positive damage calls.

---

### Task 1: The helper and the live check

**Files:**
- Create: `scripts/heal-args.mjs`
- Test: `tests/heal-args.test.mjs` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: `healApplyArgs({ amount, token, item, skipIWR }) -> { damage: -amount, token, item?, rollOptions?, skipIWR? }`. `amount` is a positive number (the helper negates it; a non-positive or non-finite `amount` throws, so a damage call can never pass through it). `rollOptions` is a Set of `item:trait:<t>` built from `item.traits` (Set) or `item.system.traits.value` (Array); with no item, or an item with no readable traits, `item` and `rollOptions` are omitted (never an empty guess). `skipIWR` is included only when true.

- [ ] **Step 1: Live check, read-only (ops-verifier).** Confirm that pf2e 8.7.2's `actor.applyDamage` accepts `item` and `rollOptions` on a negative amount with no side effects beyond the heal (read the system source in `~/pf2e-data`'s counterpart or the installed system, then one scratch-scope heal on a zz actor, `noRewards` and `holdAi` set, comparing HP and chat before and after). Record the answer in the test header. If it rejects or mishandles them, stop and message the planner.
- [ ] **Step 2: Write the failing tests** in `tests/heal-args.test.mjs`: a live spell item (Set traits healing, vitality, positive) gives `damage: -n`, the item, and `rollOptions` of `item:trait:healing` and `item:trait:vitality`; a compendium-shaped item (Array in `system.traits.value`) gives the same options; `skipIWR: true` is carried and absent otherwise; no item and an item with no traits omit `item` and `rollOptions`; `amount` 0, negative, NaN and a string throw; the result round-trips through `healingTraitsOf` (`cursed-healing.mjs`) to the same trait Set.
- [ ] **Step 3: Run** `npx vitest run tests/heal-args.test.mjs`. Expected: FAIL, module missing.
- [ ] **Step 4: Implement** `healApplyArgs` in `scripts/heal-args.mjs` (pure, no Foundry globals, no imports).
- [ ] **Step 5: Run** the test and `tests/cursed-healing*.test.mjs` (find with `ls tests | grep -i "cursed-heal"`). Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3228,#3277): healApplyArgs helper` (Refs #3228, #3277, stay open).

### Task 2: Heal sites outside the frozen file

**Files:**
- Modify: `scripts/battle-medicine.mjs` (line ~395), `scripts/combat-leaves-4.mjs` (~4545, the ally-effect heal, `skipIWR: true`), `scripts/combat-leaves.mjs` (~2495, the reaction heal), `scripts/combat-primitives.mjs` (~3038, the shared heal helper)
- Test: `tests/battle-medicine*.test.mjs`, the tests that cover each of the other three sites (find with `grep -ln "applyDamage" tests` against each site's function name), and the cursed-healing and suspend-soul tests

**Interfaces:**
- Consumes: `healApplyArgs` from Task 1.
- Produces: each site passes its real source item (the Battle Medicine feat or action; the ally-effect ability item; the reaction's item; the shared helper takes an `item` parameter that its callers supply, a missing one keeping today's behaviour).

- [ ] **Step 1: Write the failing tests.** For each site: the fake `applyDamage` receives `item` and a `rollOptions` Set matching the item's traits (Battle Medicine: healing, manipulate; no vitality); for the ally-effect site also `skipIWR: true`; for the shared helper, a caller that passes no item gets today's call shape. End to end with the real `cursed-healing` wrapper installed on a fake cursed actor: a vitality-healing heal through a migrated site is halved, Battle Medicine is not, and no "could not be read" whisper is sent.
- [ ] **Step 2: Run** the affected files. Expected: FAIL.
- [ ] **Step 3: Implement** each site with `healApplyArgs({ amount, token, item, skipIWR })`, in place of its literal object. For the shared helper (`combat-primitives.mjs`), add an optional `item` parameter and update its callers that have an item at hand; list any caller with none in the PR.
- [ ] **Step 4: Run** the affected files and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3228,#3277): module heals outside dungeon-combat pass item and roll options` (Refs #3228, #3277, stay open).

### Task 3: The frozen file's heal sites, the scan guard and docs

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the negative `applyDamage` sites: `castHealSpellAndApply` ~11400, `castDualHealAndApply` ~11501, ~11580, ~11670 and the NPC area heal ~12574; re-find them with `grep -n "damage: -" scripts/dungeon-combat.mjs`, line numbers drift), any further site the scan finds (regeneration or fast healing: pass no item and add it to the guard's allowlist with that reason), `docs/architecture.md` (prose and GROUPS only)
- Create: `tests/heal-args-guard.test.mjs`
- Test: the tests that cover the spell-heal and area-heal paths (find with `grep -ln "castHealSpellAndApply\\|castDualHealAndApply" tests`)

**Interfaces:**
- Consumes: `healApplyArgs` from Task 1, migrated sites from Task 2.
- Produces: the scan guard `tests/heal-args-guard.test.mjs`: over `scripts/*.mjs`, every `applyDamage(` call whose argument has a negative `damage` (a leading `-` on the amount, or a call built from `healApplyArgs`) must use `healApplyArgs` or appear on a short allowlist of `{ file, reason }` entries (the wrapper files `cursed-healing.mjs` and `suspend-soul.mjs`, `healApplyArgs` itself, and any no-item heal with its reason).

- [ ] **Step 1: Write the failing tests.** The guard test (it fails today because the sites are unmigrated); a vacuity check that the pattern matches `applyDamage({ damage: -total, token })` and does not match `applyDamage({ damage: roll, token })`; the spell-heal and area-heal tests assert the fake `applyDamage` receives the spell item and its trait roll options, with a Death Grip actor halved end to end.
- [ ] **Step 2: Run** `npx vitest run tests/heal-args-guard.test.mjs` and the spell-heal tests. Expected: FAIL.
- [ ] **Step 3: Implement** the one-line replacements at each site in `dungeon-combat.mjs` (the spell or ability item is already in scope at each; if one is not, thread it through the nearest existing parameter rather than adding logic there), add the import, then the allowlist and the guard. Refresh `docs/architecture.md` with the `update-architecture-docs` skill.
- [ ] **Step 4: Run** the guard, the spell-heal and area-heal tests, every test that `readFileSync`s `dungeon-combat.mjs` (grep `tests`), the cycle and export-pin guards, and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3228,#3277): spell and area heals pass item and roll options, heal guard` (Refs #3228, #3277, stay open).

### Gate

World reload needed (Deployment impact). The architecture-doc check from Task 3 passes. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, (1) heals a Death Grip creature with an AI Heal spell and with Battle Medicine and confirms only the spell's vitality healing is halved, and (2) heals a Suspend Soul creature with each and confirms only the magical heal runs the re-save. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3228, #3277, stay open".

## Self-review

- Spec coverage: helper (Task 1), nine listed sites (Tasks 2 and 3: battle-medicine, ally-effect, reaction, shared helper, four spell sites, area heal), no-item heals and allowlist (Task 3), scan guard (Task 3), live check (Task 1), architecture refresh (Task 3), #3228 title correction (Global Constraints).
- Types: `healApplyArgs` defined in Task 1 and used by name in Tasks 2 and 3.
- Frozen-file rule: only the argument literal at each site changes in `dungeon-combat.mjs`.
