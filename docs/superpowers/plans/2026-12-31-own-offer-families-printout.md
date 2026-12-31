# Own-offer families in the ability-gate printout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `explainNpcAbilityGates` names every own-offer family and prints `offered: null` (never "not offered", never a `parse:` reason) for an ability whose offer path is its own, pointing to the candidate list (#4520).

**Architecture:** One new leaf registry, `scripts/npc-own-offer-families.mjs`, lists each family with the item-level matcher the offer loop already uses. `ownOfferSkip` in `npc-ability-gates.mjs` reads it. A scan test reads the offer loop's source and fails when a guard of the loop has no registry entry, so the loop and the printout cannot drift. The loop is not touched.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-own-offer-families-printout-design.md`

## Global Constraints

- The offer loop in `scripts/combat-self-and-casts.mjs` (~363-620) is not edited. No behaviour of what is offered changes.
- Read-only printout: no writes, rolls or chat. A matched ability's row has `offered: null` (not false) and the reason `own-offer: family <name> (#<issue>): read the candidate list; this printout does not evaluate it`.
- The reason points at the candidate-list reader: `module.api.testing.runCandidate(combatId, { name })`, which refuses an unknown name and lists the pending candidates without running anything (`scratch-run-candidate.mjs`); the list itself is `getPendingAgentTurn(combat).candidates`. (`module.api.getPendingAgentTurn` and `readHeldTurn`'s `includePending` write module flags on a held combat, so they are not the pointer.)
- The leaf imports only the family matchers and their table getters; it never imports `dungeon-combat.mjs` or `npc-ability-gates.mjs` (no cycle).
- Agents never bump `module.json`. Targeted tests plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.
- Fixtures use made-up names.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| `item.system.frequency` | `{ value, max, per }`, `value` derived | may lack `value` | `ability-gates` frequency reason (`saveRow`) |
| `item.system.traits.value` | Array on the source, Set on a live `item.traits` | Array | read both in the matcher fixtures |
| Reviewed tables | module-level caches filled by `load*Table()` at `ready`, read by `get*Table()` | JSON under `data/` | the `load*` calls at `combat-self-and-casts.mjs` ~318-360 |

One fixture item per family uses the live shape (derived frequency, Set traits) alongside the compendium shape.

## Review Focus

- An ability on a family the old five-name list did not know prints `offered: null` with the family name, not `parse: not a save or movement ability` (Task 1).
- An ordinary save ability keeps its rows unchanged, including a true "not offered" (Task 1).
- A family whose real guard needs the creature or combat (Swallow Whole, impale, cost-scaled area) is matched by its item-level table, so a creature with no victim still prints the family, not a parse reason (Task 1).
- Adding a guard to the offer loop without a registry entry fails the scan test; a registry entry whose guard was removed also fails (Task 2).
- The registry never matches a hazard-only or descriptor-less ability that the loop leaves to the parser (Task 1).

## File Structure

- Create `scripts/npc-own-offer-families.mjs`: `OWN_OFFER_FAMILIES` (frozen array) and `ownOfferFamilyOf(item, ctx)`.
- Modify `scripts/npc-ability-gates.mjs`: `ownOfferSkip` (~111) reads the registry; `saveRow` and the movement rows print `offered: null` for a matched ability.
- Create `tests/npc-own-offer-families.test.mjs` (per-family fixtures) and `tests/npc-own-offer-families-scan.test.mjs` (the drift guard).
- Modify `tests/npc-ability-gates.test.mjs`: rows for the new reason.
- Modify `docs/architecture.md` (prose and `GROUPS`).

## Task 1: The registry and the printout

**Files:** the leaf, `scripts/npc-ability-gates.mjs`, the two test files above.

**Interfaces:**
- Produces: `OWN_OFFER_FAMILIES: ReadonlyArray<{ family: string, issue: number | null, loopKeys: string[], matches(item, ctx): boolean }>`. `ctx = { actor, combat?, combatant? }`. `loopKeys` are the identifiers the offer loop's guard calls (for example `"grabSaveEntryFor"`, `"swallowCandidate"`); Task 2 pins them.
- Produces: `ownOfferFamilyOf(item, ctx): { family, issue } | null` (the first match).
- `ownOfferSkip(item)` keeps its name and string/null contract for `saveRow`'s `skip-if` reason, now built from the registry; the existing five families keep their wording (Blindheim #2271, ongoing #2381, Luring Cry #2765, ended-by #2382, Light of Avarice #2353).

- [ ] **Step 1: Inventory.** Read the loop (`combat-self-and-casts.mjs` ~363-620) and list every guard that ends in `continue` before `parseSaveAbility`: the 25-odd families (inhabit, swallow, impale, fire area, attunement switch, fire self, event history, possession, choose-one, spell-weapon rider, nearby creature, drain, cost-scaled area save, Blood Spray, Suspend Soul, Brand, sphere, swarm bites, army grab, bond, grab-save, marked, check, cast-with-ability, glide, two-strike, Word of Advice, ally-reaction grant, Infested Shadow, Consume Soul, Sound Mimicry and Luring Cry, False Foe, ongoing, ended-by, area-degree, basic-burst, change-characters, Blindheim, gated-self). Write each as a registry row with its issue number from the loop comment and the item-level matcher its candidate function calls first. A guard whose candidate function is context-gated (a victim, a live state) is matched by the reviewed-table / item-level matcher alone: family membership, not liveness.
- [ ] **Step 2: Write the failing tests** (`tests/npc-own-offer-families.test.mjs`)
  - One test per registry row: a fixture item (live shape plus compendium shape) makes `ownOfferFamilyOf` return that row's `family`, and an ordinary save ability (a plain "Will DC 20" burst) returns `null`.
  - `tests/npc-ability-gates.test.mjs`: for an item of a family outside the old five (grab-save, glide, Word of Advice are enough), the row has `offered: null`, a reason starting `own-offer: family ` and containing `read the candidate list`, and no reason starting `parse:`; the ordinary ability row is byte-identical to before.
- [ ] **Step 3: Run to see them fail**: `npx vitest run tests/npc-own-offer-families.test.mjs tests/npc-ability-gates.test.mjs`
- [ ] **Step 4: Implement the leaf and wire `ownOfferSkip`.** `saveRow`/the parse-failure path sets `row.offered = null` and pushes the own-offer reason before any `parse:` reason; the rest of the gates are not evaluated for a matched ability.
- [ ] **Step 5: Run the tests**: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-own-offer-families.test.mjs tests/npc-ability-gates.test.mjs tests/npc-ability-gates-path-hit.test.mjs` Expected PASS.
- [ ] **Step 6: Commit** `feat(#4520): the gate printout names every own-offer family`.

## Task 2: The drift guard and the docs

**Files:** `tests/npc-own-offer-families-scan.test.mjs`, `docs/architecture.md`.

- [ ] **Step 1: Write the scan test.** It reads `scripts/combat-self-and-casts.mjs`, slices from `for (const item of actorActionItems(actor))` to the line before `const descriptor = parseSaveAbility`, and extracts each top-level guard of that slice (6-space indent): an `if (...)` whose block ends in `continue;`, or a `const X = <call>(...)` followed by `if (X)` ending in `continue;`. The guard's key is the first called identifier (the matcher or candidate function). Assertions: (a) every key is claimed by exactly one registry row's `loopKeys`; (b) every `loopKeys` entry occurs as a guard key (a removed guard fails); (c) the two known non-family lines (the hazard filter and `if (!descriptor) continue`) are the only allow-listed misses. Fail messages say which key to add.
- [ ] **Step 2: Run** `npx vitest run tests/npc-own-offer-families-scan.test.mjs`; fix the registry until it passes (Task 1 Step 1 should already cover it).
- [ ] **Step 3: Architecture.** Run the `update-architecture-docs` skill: add `npc-own-offer-families.mjs` (imported by `npc-ability-gates.mjs`, never `dungeon-combat.mjs`) to the prose and `GROUPS`; do not edit the generated graph block.
- [ ] **Step 4: Run** the scan test, the architecture guard tests (`grep -ln architecture tests/*.test.mjs`) and `$(grep -ln readdirSync tests/*.test.mjs)` through the lock. Expected PASS.
- [ ] **Step 5: Commit** `test(#4520): pin the own-offer registry to the offer loop` and `docs(#4520): architecture`.

## Gate

- **Deployment impact:** `scripts/` changes are installed module code; the release job assigns a version. No restart.
- **Architecture impact:** a new leaf imported by `npc-ability-gates.mjs`; Task 2 updates `docs/architecture.md` prose and `GROUPS`, and the `update-architecture-docs` check keeps them in step.
- **Check (ops-verifier, "zz scratch scope", read-only):** `explainNpcAbilityGates` on a scratch creature with an own-offer ability (Behold! excluded, it is a plain save) prints `own-offer: family ...` and `offered: null`; `runCandidate` with that ability's name lists its candidates.

## Self-review

- Spec coverage: registry leaf (Task 1), `offered: null` and reason (Task 1), scan test (Task 2), tests first with live shapes (Task 1), architecture (Task 2). The candidate-list reader the spec left open is pinned in Global Constraints.
- Departure: the scan pins guard keys by "first called identifier" because several guards are `const X = await candidate(...)` rather than `*EntryFor(item)`; the spec says `*EntryFor` only. The worker may need a row whose matcher is a table matcher other than `*EntryFor`.
- Not changed: the offer loop (the refactor onto the registry stays rejected, as the spec says).
- Type consistency: `OWN_OFFER_FAMILIES`, `ownOfferFamilyOf`, `loopKeys` named identically in every task.
