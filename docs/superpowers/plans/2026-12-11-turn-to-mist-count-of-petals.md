# Turn to Mist: The Count of Petals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Count of Petals' pf2e 8.7.2 Turn to Mist text gets its own reviewed table entry, so the module offers it exactly like the four existing Turn to Mist entries.

**Architecture:** One new row in `data/npc-prose-abilities.json` copied from the vampire entry (same `assumeForm` step, `suspends`, `restricts`, requirements, limitation), pinned by its own hash. No code change (#1556's fields drive everything).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-turn-to-mist-count-of-petals-design.md` (#2082; split from #1909; same ability as #1556)

## Global Constraints

- New entry key `turn-to-mist|count-of-petals`, `name` "Turn to Mist", `source` `troubles-in-grayce-bestiary`, `cost` 1, `fixture: { name: "Turn to Mist", cost: 1, descriptionHash: "16dddd27ae5ebd" }`.
- Everything else copies `turn-to-mist|vampire` (`data/npc-prose-abilities.json`): `requirements ["notInForm"]`, the single `assumeForm` step (Vapor Form, `base {pack "pf2e.spell-effects", name "Spell Effect: Vapor Form"}`, `dismissCost 1`, `suspends ["fast-healing"]`, `restricts` the five: melee-attack, ranged-attack, cast-spell, activate-item, manipulate-action), the one Dismiss `limitations` line and the `summary`. Only `key`, `source`, `reviewer` and `fixture` differ.
- Real text (8.7.2): "The Count of Petals turns into a cloud of vapor, as the Vapor Form spell, or back to his normal form. He loses fast healing while turned to mist. The count can remain in this form indefinitely." The `reviewer` line says it was read from the Count (Troubles in Grayce), is the vampire text with "He"/"The count", and cites #1556 and #2082.
- The four existing hashes (incl. `00aa5a56583c90`) stay pinned; no code keyed on an entry key or hash is added. Not built: the Count's Mist Escape reaction (#2127).
- Foundry 14 only. Deployment impact: a `data/` file the module loads: world reload (F5) on the GM client after the update, no restart. Architecture impact: none. Runtime-class change, so the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).
- Order: this and #2081 both land before #1909's prose, prose long-tail and transformation fixture regeneration (that PR is a worker's, not this one). This PR does not regenerate fixtures.

## Review Focus

- **The hash must be the real one:** the worker computes `descriptionHash` of the item's real 8.7.2 description (the helper the test already imports) and confirms `16dddd27ae5ebd` before writing the entry; a different hash means the text differs from the spec and the worker stops and asks.
- **The transformation-audit assertion fails on the old fixture:** the third test in `tests/npc-prose-turn-to-mist.test.mjs` looks the entry's hash up in `tests/fixtures/npc-transformation-audit.json`, which does not list the Count until #1909 regenerates it. Task 1 makes that check tolerant for this one key (see Step 3), with a comment citing #1909, rather than regenerating the fixture here.
- Fast Healing already carries `not turn-to-mist` natively on the Count, so `suspends` is redundant but harmless; no test needs the Count's actual rules.
- The existing "no other entry suspends anything" test still passes (the new key starts with `turn-to-mist|`).

## Planner findings

- **`tests/fixtures/self-effect-audit-snapshot.json` mentions `turn-to-mist`** (line ~699, a rule slug). The worker runs the suite and, if a snapshot or count test (table length 29 -> 30, a ratchet on entry totals) fails, updates only that count with a `// #2082` comment.
- The synthetic fifth-entry tests (`tests/npc-prose-turn-to-mist.test.mjs:48-53`) keep their own synthetic key; they do not conflict with the real fifth.

---

### Task 1: Add the Count of Petals entry and pin it

**Files:**
- Modify: `data/npc-prose-abilities.json` (append the entry after `turn-to-mist|ezio-gaeta`), `tests/npc-prose-turn-to-mist.test.mjs`, `module.json`
- Test: `tests/npc-prose-turn-to-mist.test.mjs`, `tests/npc-transformation-coverage.test.mjs`

**Interfaces:**
- Consumes: the existing `validateProseEntry` and the schema validator the test file already uses.
- Produces: nothing new.

- [x] **Step 1: Write failing tests** in `tests/npc-prose-turn-to-mist.test.mjs`: add `"turn-to-mist|count-of-petals": "16dddd27ae5ebd"` to `PINNED` (so the first test expects five entries, each valid, hash-pinned, with `suspends ["fast-healing"]` and the five `restricts`); add a test that the Count's entry has the same `steps`, `requirements`, `limitations` and `cost` as the vampire's (deep equality) and a different `source` (`troubles-in-grayce-bestiary`); keep `00aa5a56583c90` asserted for the vampire.
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-turn-to-mist.test.mjs`. Expected: FAIL (entry missing).
- [x] **Step 3: Implement:** add the entry by `structuredClone` of the vampire row's content, editing only the four differing fields (write it out as JSON in the data file); confirm the hash from the real item first (Review Focus). In the third test ("table-clean group") make the lookup tolerant for this key only: when `audit.groups` has no group for the Count's hash, skip with a `// #2082: the fixture lists the Count only after #1909 regenerates it` comment; every other key stays strict.
- [x] **Step 4: Run** `npx vitest run tests/npc-prose-turn-to-mist.test.mjs tests/npc-transformation-coverage.test.mjs`, then `npx vitest run`. Expected: PASS (any entry-count ratchet updated as in Planner findings).
- [x] **Step 5:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#2082: Turn to Mist table entry for The Count of Petals (vX.Y.Z)`; merge with `Refs #2082` and `Refs #1909`, no closing keyword. Comment on #1909 that #2082 has merged.

### Gate

- `npx vitest run` green. World reload on the GM client after the update (the table is read at load); no restart. Live check by the verifier: The Count of Petals offers Turn to Mist, assumes Vapor Form, cannot Strike or cast while in it, and the Dismiss entry returns him to normal form.
