# Poltergeist Shipped Invisible Item Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Poltergeist, Pathfinder Sentinel and Erissa ship with an embedded Invisible condition, so Frighten never reveals them. Adopt that Invisible as the creature's natural one so Frighten reveals it and the next turn restores it.

**Architecture:** One change inside the leaf `scripts/natural-invisibility.mjs`: `grantNaturalInvisibility` flags an already-present Invisible on a table-matched creature as `adopted`, and `revealForFrighten` accepts `addedByModule` or `adopted`. Nothing outside the module changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-poltergeist-shipped-invisible-design.md` (Refs #3328, #2874).

**Depends on:** nothing unmerged.

## Global Constraints

- `natural-invisibility.mjs` stays a leaf (imports only `npc-prose-table.mjs` and `clear-flag.mjs`); no edit to `dungeon-combat.mjs`, whose one call site (line 16163) is unchanged.
- The flag value on adoption is exactly `{ addedByModule: false, adopted: true, combatId }`.
- A creature with a `frightenRevealed` record is never adopted again.
- Read the flag with `getFlag`, never from an update diff (v14 `unsetFlag` appears as a ForcedDeletion object); clear it with the existing `clearFlag`.
- A changed Natural Invisibility text still disables the entry (the `descriptionHash` match in `naturalInvisibilityEntry` is the gate, unchanged).
- Agents never bump `module.json`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| shipped Invisible | an embedded `condition` item with `system.slug "invisible"`, `_id` `cEtedKLuFRVTGjvK`, `_stats.compendiumSource` `Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML`; `actor.hasCondition("invisible")` is true for it | same item embedded in the actor pack JSON (Poltergeist, Pathfinder Sentinel, Erissa) | the spec (read from the packs); `isInvisible` in the module |
| GM-added Invisible | identical `compendiumSource`, runtime-generated `_id`: nothing distinguishes it, so origin is not read from the item | n/a | spec Problem |
| module flag | `actor.getFlag(MODULE_ID, "naturalInvisibility")` = `{ addedByModule, adopted?, combatId }`; `frightenRevealed` = `{ combatantId, round }` | n/a | natural-invisibility.mjs |
| actor kinds | an unlinked token actor (`token.actor`) and a world actor both expose `items`, `hasCondition`, `getFlag`/`setFlag` | n/a | existing tests build both |

## Review Focus

- A creature whose `frightenRevealed` record is still present when it joins a new combat: not adopted, and its restore still runs.
- A creature that already carries `{ addedByModule: true }` from an earlier combat and is still Invisible: the grant must not downgrade it to `adopted` (reveal works either way, but the record stays truthful).
- Frighten with an Invisible from a spell with its own timer: reveal removes it and the next turn adds the module's condition (spec item 5; the card says so).
- A non-table creature that happens to be Invisible: untouched, never flagged, never revealed.
- A defeated combatant at restore time: the record clears and nothing is added.

## File Structure

- Modify `scripts/natural-invisibility.mjs` (`grantNaturalInvisibility`, `revealForFrighten`, the module header comment).
- Modify `tests/natural-invisibility.test.mjs`.

---

### Task 1: Adopt a shipped Invisible as the natural one

**Files:**
- Modify: `scripts/natural-invisibility.mjs`
- Test: `tests/natural-invisibility.test.mjs`

**Interfaces:**
- Consumes: the existing `naturalInvisibilityEntry`, `isInvisible`, `flagOf`, `NATURAL_FLAG`, `REVEALED_FLAG`, `clearFlag`.
- Produces: `grantNaturalInvisibility(actor, combat, table?)` resolves `{ added: false, adopted: true }` when it adopts an existing Invisible (reason `"alreadyInvisible"` is gone for a table-matched creature, kept only for the no-op cases below); `revealForFrighten` unchanged in signature.

- [ ] **Step 1: Write the failing tests** (live-shaped: an actor fixture with an embedded condition item `{ _id: "cEtedKLuFRVTGjvK", type: "condition", system: { slug: "invisible" }, _stats: { compendiumSource: "Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML" } }`, `hasCondition` reading it, flags in a Map-backed `getFlag`/`setFlag`; one unlinked token actor and one world actor):
  - table-matched creature with the shipped item: `grantNaturalInvisibility` sets the flag `{ addedByModule: false, adopted: true, combatId }` and does not call `increaseCondition`; returns `{ added: false, adopted: true }`.
  - the same creature then `revealForFrighten` with a Frighten item (hash in `frightenHashes`): `decreaseCondition("invisible", { forceRemove: true })` called, `frightenRevealed` set, the card line returned.
  - `restoreAtTurnStart` on its next round re-adds Invisible (`increaseCondition`) and clears `frightenRevealed`; a defeated combatant: flag cleared, nothing added.
  - table-matched creature without the item: module-added condition and `{ addedByModule: true }` as before.
  - a creature that is not table-matched but is Invisible: no flag, `reason: "notListed"`, no reveal.
  - a creature with a `frightenRevealed` record: not adopted (no flag write).
  - a creature already flagged `{ addedByModule: true }` and Invisible: flag unchanged.
  - an entry whose Natural Invisibility text hash changed: `notListed`, nothing adopted.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/natural-invisibility.test.mjs`
Expected: the adoption cases FAIL.

- [ ] **Step 3: Implement in `scripts/natural-invisibility.mjs`.** In `grantNaturalInvisibility`, replace the `alreadyInvisible` return with: if the actor has a `frightenRevealed` record, return `{ added: false, reason: "revealed" }`; if an existing `naturalInvisibility` flag has `addedByModule` true, return `{ added: false, reason: "alreadyInvisible" }`; otherwise set the flag `{ addedByModule: false, adopted: true, combatId }` and return `{ added: false, adopted: true }`. In `revealForFrighten` change the flag test to `(flag?.addedByModule || flag?.adopted)`; the card line is unchanged. Update the header comment: an Invisible already on a reviewed creature is adopted (the shipped pack item), which records the deviation from #2874's "left alone" (Frighten's unqualified "becomes visible" removes any Invisible; the next turn restores the module's).

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/natural-invisibility.test.mjs tests/clear-flag.test.mjs tests/scripts-parse.test.mjs`
Expected: PASS. Then the source-pin tests that read `dungeon-combat.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the shared lock.

- [ ] **Step 5: Ops-verifier live check (not the worker), zz scratch scope, `noRewards`, `holdAi`.** Add the pack Poltergeist to a scratch combat, report its `naturalInvisibility` flag (`adopted`), let it use Frighten (it becomes visible), then advance to its next turn (Invisible again).

- [ ] **Step 6: Commit**

```bash
git add scripts/natural-invisibility.mjs tests/natural-invisibility.test.mjs
git commit -m "fix(#3328): adopt a shipped Invisible condition as the poltergeist's natural one"
```

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload.
- Architecture impact: none (no import change), so no docs task.
- Ops-verifier live check (Step 5) before close; the ticket goes to `verification`.

## Self-review

- Spec coverage: adoption and flag shape (Step 3); reveal and restore keep their shape (tests); recorded deviation (header comment); no re-adoption (revealed test); spell-timer case left to the GM (Review Focus, documented).
- Types: `adopted`, `addedByModule` and the `reason` strings are used consistently across Steps 1 and 3.
