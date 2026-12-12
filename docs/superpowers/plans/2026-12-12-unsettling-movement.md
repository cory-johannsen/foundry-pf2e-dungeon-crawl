# Unsettling Movement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a vermlek successfully Inhabits or Abandons a Body, every creature within 30 ft that can see it, other than the vermlek and its allies and anyone inside the 24-hour window for this vermlek, rolls a Will save (the entry's DC): a failure gives Frightened 1, a critical failure Frightened 1 and Sickened 1; every rolled creature gets a 24-hour immunity window for that vermlek.

**Architecture:** A reviewed table `data/npc-unsettling-movement.json` (four entries) and a new leaf module `scripts/unsettling-movement.mjs` (loader, matcher, target selection, window bookkeeping). `applyNpcInhabit` (`dungeon-combat.mjs` ~24640) calls it after a successful Inhabit or Abandon; saves and conditions go through the existing `rollNpcAbilitySaveDetailed` and `applyNpcAbilityDegree`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-unsettling-movement-design.md`; builds on #1674 (`scripts/inhabit-body.mjs`), #1056 (`abilityImmunity` flag), #1210 (`mirrorImmunity`).

## Global Constraints

- Four entries, pf2e 8.7.2, all named `Unsettling Movement`: `1a8dba8d14ebc7` (Vermlek, Will DC 19); `1de96af39d7e17` (Vermlek Centaur (3-4) and Veteran Vermlek, DC 20); `099043bc88b3d7` (Vermlek Centaur (5-6), DC 23); `1536dc692db9b3` (Festering Vermlek, DC 16). The ticket's "19 and 23" is wrong; the DC of each entry is also read from the item's own `@Check[will|dc:N|...]` and the entry is dropped when the two differ. A changed text drops its entry.
- Radius 30 ft, measured edge to edge (`pf2eDistanceFeet`); a creature qualifies when `visibilityBetween(combat, creatureToken, vermlekToken)` is `"clear"` or `"concealed"` and the creature is not blinded; the vermlek and its allies (`combatantAllies`) are excluded; a creature already inside the window for this vermlek is skipped and not rolled.
- Outcomes: failure Frightened 1; critical failure Frightened 1 and Sickened 1; success and critical success nothing. Window: 24 hours (86400 s) of world time, key `unsettling-movement:<vermlek token id>` in the actor flag `abilityImmunity`, written for every creature that was rolled, whatever the result.
- A refused or failed Inhabit or Abandon fires nothing. Nothing is left out by the spec.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #2016, stays open".

## Live shape of the fields read

Checked from `scripts/dungeon-combat.mjs` (`hasAbilityImmunity` 8720, `applyNpcAllyHeal` 24751, `executeSaveConditionReaction` 5491) and `scripts/light-adapter.mjs`; Task 2 Step 1 is the worker's live confirmation.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| window | n/a | `actor.flags["pf2e-dungeon-crawl"].abilityImmunity` a plain object of `{ [key]: worldTimeSeconds }`; an entry is live while `until > game.time.worldTime` (both numbers) |
| writing the window | n/a | `actor.setFlag(MODULE_ID, "abilityImmunity", { ...liveEntries, [key]: now + 86400 })` with expired entries filtered out, as #1056 does |
| the vermlek item | an `action` item named `Unsettling Movement`, `system.description.value` HTML with `@Check[will\|dc:N\|options:...]` | the same on the actor; found with `actor.itemTypes.action` (an Array) |
| tokens | n/a | `combatant.token` a TokenDocument; `visibilityBetween(combat, observerToken, targetToken)` takes TokenDocuments and returns `"clear" \| "concealed" \| "hidden"` |
| blinded | n/a | `actor.hasCondition?.("blinded")` or `actor.getCondition?.("blinded")` as the module reads it elsewhere (`grep -n "\"blinded\"" scripts/dungeon-combat.mjs`) |
| allies | n/a | `combatantAllies(combat, combatant)` returns an Array of combatants |
| save and degree | n/a | `rollNpcAbilitySaveDetailed(combatant, target, item, { save, dc, traits, rollOptions, area })` resolves `{ outcome }` (`"criticalSuccess" \| "success" \| "failure" \| "criticalFailure"`); `applyNpcAbilityDegree(combat, combatant, item, target, { none, conditions: [{ slug, value, durationSeconds }], penalties, immuneSeconds }, { dc })` |

Type branches: a window present and live, present and expired, or absent; a creature clear, concealed, hidden or blinded; an ally or a foe; a save of each of the four degrees. Each appears in the tests, with a live-shaped actor (flags as a plain object, `itemTypes.action` an Array) alongside the compendium-shaped item.

## Review Focus

- A failed or refused Inhabit or Abandon never triggers it (Task 3).
- A creature that cannot see the vermlek (hidden, blinded) or stands beyond 30 ft is neither rolled nor given a window (Task 2).
- A creature inside its window for this vermlek is skipped; a different vermlek still affects it (Task 2).
- Every rolled creature gets a window, including those that saved (Task 2).
- Allies of the vermlek and the vermlek itself are never rolled (Task 2).
- A condition that is already at least that high or negated by immunity is reported, not an error (Task 2).
- A throwing save for one creature never stops the others and never loses their windows (Task 2).

## Planner findings

- **The hook must fire after success only.** `performInhabit`/`performAbandon` return `{ performed: false }` on refusal and `{ performed: true, ... }` on success; `applyNpcInhabit` already branches on `result.performed`. The plan calls the hook there, after the usage card, rather than inside `inhabit-body.mjs` (which stays free of combat imports); the spec's "performInhabit and performAbandon call a hook" is met through that single caller of both.
- **The vermlek's own Unsettling Movement is a passive item**, not a candidate; it is found on the actor by name and hash when the hook runs.
- **Window key.** `abilityImmunity` keys are action slugs elsewhere (`actionItemSlug(item)`); this window is per vermlek, so the key is `unsettling-movement:<token id>`, which cannot collide with a slug (it contains a colon).
- **Effect mirror.** #1210's `mirrorImmunity` shows the immunity on the target's sheet; the plan calls it with the same 24-hour window and treats a failure as non-fatal.
- **Vermlek texts differ only in the DC.** One matcher, four hashes.

---

### Task 1: The table and the matcher

**Files:**
- Create: `scripts/unsettling-movement.mjs`, `data/npc-unsettling-movement.json`, `data/schema/npc-unsettling-movement.schema.json`
- Test: `tests/unsettling-movement-table.test.mjs` (new)

**Interfaces:**
- Produces: `validateUnsettlingTable(raw) => { entries, problems }` (entry `{ name: "Unsettling Movement", descriptionHash, dc, radiusFeet: 30, windowSeconds: 86400, reviewer }`, duplicates and bad fields dropped with a problem); `loadUnsettlingTable()`, `getUnsettlingTable()`, `setUnsettlingTable(entries)` (shaped like `npc-fire-abilities.mjs`'s loader); `unsettlingEntryFor(item, table) => entry | null` (matches name and `descriptionHash`, and requires the `@Check[will|dc:N` in the item text to equal `entry.dc`); the shipped table holds the four entries above.

- [ ] **Step 1: Write the failing tests.** Each of the four real texts (from a fixture slice of the pack items) matches its entry with the right DC; a text with a changed DC or wording matches none; a table with a duplicate or a missing field reports problems and keeps the good entries; the schema file parses.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/unsettling-movement-table.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2016): Unsettling Movement table`.

---

### Task 2: Targets, saves and windows

**Files:**
- Modify: `scripts/unsettling-movement.mjs`, `scripts/dungeon-combat.mjs` (a `runUnsettlingMovement` wrapper that builds the deps from the live board)
- Test: `tests/unsettling-movement.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `windowKey(vermlekTokenId) => string` (`unsettling-movement:<id>`); `inWindow(actor, key, now) => boolean`; `unsettlingTargets(combat, vermlek, entry, deps) => combatants[]` (within `entry.radiusFeet` by `deps.distanceFeet`, visible by `deps.visibility` clear or concealed, not blinded by `deps.blinded`, not the vermlek, not in `deps.allies`, not `inWindow`); `resolveUnsettlingMovement(combat, vermlek, item, entry, deps) => Promise<{ rolled: Array<{ targetId, outcome, result }>, text }>`: for each target in order, `deps.rollSave` then `deps.applyDegree` with `{ none: false, conditions: [{ slug: "frightened", value: 1, durationSeconds: null }, ...(critical failure ? [{ slug: "sickened", value: 1, durationSeconds: null }] : [])] }` on a failure or critical failure, nothing otherwise, then `deps.writeWindow(target, key, entry.windowSeconds)` for every rolled creature; each creature is handled in its own try, so one failure never stops the rest or its window; `runUnsettlingMovement(combat, combatant, item)` in `dungeon-combat.mjs` wires `deps` to `pf2eDistanceFeet`, `visibilityBetween`, `combatantAllies`, `rollNpcAbilitySaveDetailed` (`save: "will"`, `dc: entry.dc`, traits from the item, `area: true`), `applyNpcAbilityDegree`, and the flag write (filtering expired entries as #1056 does) plus `mirrorImmunity`; a missing entry or item returns `{ rolled: [] }`.

- [ ] **Step 1 (live check, worker):** read-only on a live Vermlek: print the `Unsettling Movement` item's description text and `Object.keys(actor.flags["pf2e-dungeon-crawl"] ?? {})`; and on any creature with an `abilityImmunity` flag print its value shape; record on the ticket.
- [ ] **Step 2: Write the failing tests** (stubbed deps, spec numbers). Targets: three creatures at 10, 30 and 35 ft: the first two qualify; a hidden one, a blinded one, an ally, the vermlek and a creature in a live window do not; an expired window does not exclude. Resolve: failure gives Frightened 1 and no Sickened; critical failure gives both; success and critical success apply nothing; every rolled creature gets a window of 86400 s under the vermlek's key (including the successes); a creature skipped for a window gets no new window; a second run in the window rolls nobody; a different vermlek (another token id) still rolls the creature; one `rollSave` that throws is logged and the next creature still rolls and still gets its window. Live-shape cases: `abilityImmunity` as a plain object on a live-shaped actor, an expired entry removed when the flag is rewritten.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2016): Unsettling Movement targets, saves and windows`.

---

### Task 3: The trigger and the audit

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcInhabit` ~24640: after `result.performed` and the usage card, `await runUnsettlingMovement(combat, combatant, unsettlingItemOf(combatant.actor))`, wrapped so an error never fails the Inhabit; load the table in the same place `loadInhabitTable` is awaited), the audit fixtures listing the four rows (`grep -ln "Unsettling Movement" tests/fixtures/*.json`) and their count constants, `module.json` (`version`, `download`)
- Test: `tests/unsettling-movement-trigger.test.mjs` (new), the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `unsettlingItemOf(actor) => item | null` (the actor's `action` item named `Unsettling Movement` that matches a table entry); the result of `applyNpcInhabit` gains the hook's line in `text` (for example `"; Unsettling Movement: 2 creatures roll"`) when anyone was rolled.

- [ ] **Step 1: Write the failing tests.** A successful Inhabit rolls the creatures in range; a successful Abandon does too; `performed: false` (no corpse, already inhabiting, a failed heal) rolls nobody and writes no window; a vermlek without the item or without a matching entry does nothing; a throwing hook leaves the Inhabit's own result intact.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/unsettling-movement-trigger.test.mjs` FAIL.
- [ ] **Step 3: Implement the trigger.**
- [ ] **Step 4: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the four Unsettling Movement rows to offered and changes nothing else; update the count constants.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/unsettling-movement-table.test.mjs tests/unsettling-movement.test.mjs tests/unsettling-movement-trigger.test.mjs tests/module-manifests.test.mjs` plus the inhabit tests (`ls tests | grep -i inhabit`) and the audit tests; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#2016): Unsettling Movement trigger, audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2016, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file, `scripts/unsettling-movement.mjs`, imported by `dungeon-combat.mjs`: run `update-architecture-docs` in the same PR (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Vermlek inhabiting a corpse in front of a party, the Will saves, Frightened (and Sickened on a critical failure), and the 24-hour immunity on a second Inhabit.
- **Owner review points:** (1) the hook is called from the one executor that runs both abilities (`applyNpcInhabit`), not from inside `inhabit-body.mjs`; (2) a creature that saved or was immune to fear still gets its 24-hour window, as the text says "regardless of the result"; (3) the window key is per vermlek token id, so a vermlek replaced by a new token id starts fresh windows.
