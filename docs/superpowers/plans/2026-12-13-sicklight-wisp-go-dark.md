# Go Dark for the Sicklight Wisp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI is offered Go Dark for the Sicklight Wisp through one text-pinned prose entry on the existing `go-dark` roll-option toggle, and the existing #1394 reveal still makes the wisp Hidden after its `touch` Strike.

**Architecture:** One new entry `go-dark|sicklight-wisp` in `data/npc-prose-abilities.json`, copied from the #1890 entries (`docs/superpowers/plans/2026-12-12-go-dark-wisps.md`): cost 1, requires not Invisible, `toggleVia` roll option `go-dark`, no steps. No code change: the prose table, vocabulary builder, toggle executor and reveal table already do the work.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-sicklight-wisp-go-dark-design.md`; builds on #984 (prose table), #1890 (the other wisps) and #1394 (`data/npc-go-dark-reveal.json`).

## Global Constraints

- **Pin:** the Sicklight Wisp's Go Dark (`vaultlines-bestiary/adventure-toolbox/sicklight-wisp.json`, item `OIB8c2iLciTwqWuV`, `actionType` action, `actions.value` **1**, trait concentrate) has `descriptionHash` **`0a4ccdeaa5cc16`**, equal to the reveal row's `goDarkHash` (the planner computed it with `descriptionHash` and compared). The text: "The sicklight wisp deactivates their Sicklight Glow, becoming Invisible. They can end this effect with another use of this action. If the wisp makes a radioactive touch Strike while invisible, the tracing of green energy left behind lets any observer determine the wisp's location, making them only Hidden to all observers until the wisp moves." A changed text fails closed (no entry matches).
- **The entry:** `{ key: "go-dark|sicklight-wisp", name: "Go Dark", source: "vaultlines-bestiary", cost: 1, requirements: ["notHasCondition:invisible"], toggleVia: { kind: "rollOption", domain: "all", option: "go-dark" }, steps: [], limitations: ["Touch reveal (only Hidden to all observers until it moves, when it makes its radioactive touch Strike while invisible) is not applied by this toggle; the #1394 reveal adds Hidden when the touch Strike is rolled and removes it when the wisp moves"], summary: "Go Dark: deactivate its Sicklight Glow and become Invisible until it uses this action again", offSummary: "Go Dark: relight its Sicklight Glow, ending Invisible", reviewer: "Native toggleable RollOption go-dark + in-memory GrantItem (Invisible); the system grants/revokes the condition. Verified against vaultlines-bestiary/adventure-toolbox/sicklight-wisp.json (pf2e 8.7.2).", fixture: { name: "Go Dark", cost: 1, descriptionHash: "0a4ccdeaa5cc16" } }`. The pack item's own rules are the native mechanism: a toggleable `RollOption go-dark` and an in-memory `GrantItem` of Invisible, identical in shape to the will-o'-wisp's, so the existing toggle executor needs nothing.
- **The glow (the spec's owner-review question, answered by the planner):** the pack's Sicklight Glow item (`hUfHspw1XEstlobQ`, passive, traits aura light radiation) carries two rule elements both predicated `{ not: "go-dark" }`: an `Aura` (radius 50, traits light and radiation) and a `TokenLight` (dim 50, bright 0, colour `#5f9e49`, pulse). **The system itself therefore switches the dim light and the aura off whenever the `go-dark` roll option is on and back on when it is off**: nothing in the module needs to do what #2271 does for Blindheim (which has no such predicate). The module has no code for the Sicklight Glow's sickening touch (grep of `scripts/` for "sicklight" finds nothing), so there is no module aura to suppress either; the sickening touch of the aura is simply not modelled today, with or without Go Dark. The plan adds a card note only if the live gate shows the token light does not follow the roll option; otherwise nothing. Owner-review point: the sickening-touch aura remains unmodelled (the reporter files that separately if wanted).
- **Existing test to update:** `tests/npc-prose-go-dark-wisps.test.mjs` asserts the Sicklight Wisp gets **no** entry (`expect(sick.entry).toBeNull()` and `table.some(/sicklight/i)` false, ~line 80-84) and that the table has five `Go Dark` entries (~line 30); both change: the Sicklight Wisp now matches `go-dark|sicklight-wisp`, and the `Go Dark` count rises to six. Another table count test (`tests/npc-prose-coverage.test.mjs` line 30 asserts 190 audited entries and `MIN_TABLE_ENTRIES` is a lower bound only): the worker runs both and adjusts only an exact count that this entry changes, and says which in the PR.
- **Reveal pin:** a test asserts the prose entry's `fixture.descriptionHash` equals the reveal row's `goDarkHash` for "Sicklight Wisp" (so the two tables cannot drift), and that the reveal's attack slug is `touch`.
- Runtime change (`data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2310, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers (same as the #1890 plan).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the item | `system.actions.value: 1`, `actionType.value: "action"`, rules `RollOption go-dark` (toggleable) and `GrantItem` predicated `go-dark` | `actor.itemTypes.action` entry with `id` (not the pack's `_id`); `actor.rollOptions` a plain object; `actor.hasCondition("invisible")` reads live conditions |
| Sicklight Glow | `Aura` and `TokenLight` rules predicated `not go-dark` | the system applies the light to the token while `go-dark` is off; read-only live confirmation in Task 1 Step 1 |
| reveal row | `data/npc-go-dark-reveal.json` `{ creature, holders, goDarkHash, attackSlug }` | loaded by `go-dark-reveal.mjs` |

Type branches: the wisp Invisible vs not; the toggle on vs off; a drifted text. Each is in the tests, with the live item shape (`id`) beside the pack shape.

## Review Focus

- The AI is offered Go Dark and not while already Invisible; once on, it is offered the off action (Task 1).
- The toggle sets the `go-dark` roll option and Invisible and the second use revokes both (Task 1).
- A copy of the text that differs gets no entry (Task 1).
- The prose and reveal rows share one hash (Task 1).

## Planner findings

- **The glow is handled by the system:** the pack's Sicklight Glow rules are predicated `not go-dark`, so the toggle already turns the light and aura off.
- **One existing test asserts the opposite** (the Sicklight Wisp gets no entry) and must change.
- **The sickening-touch aura is not modelled at all** today; that is independent of this entry.

---

### Task 1: The entry and its pins

**Files:**
- Modify: `data/npc-prose-abilities.json` (append the entry after the last `go-dark|` entry)
- Test: `tests/npc-prose-go-dark-wisps.test.mjs` (update and extend), `tests/npc-prose-coverage.test.mjs` (only if an exact count changes)

**Interfaces:**
- Produces: the entry above.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** re-print the Go Dark hash with `descriptionHash` (`0a4ccdeaa5cc16`); on the live world print a Sicklight Wisp's `actor.rollOptions`, its token light (`doc.light { dim, bright }`) and `actor.hasCondition("invisible")`, and whether turning the `go-dark` option on (through the toggle) zeroes the token light; record on the ticket.
- [x] **Step 2: Write the failing tests:** the table validates (`validateProseTable`) and has one more entry; `matchProseEntry` returns `go-dark|sicklight-wisp` for the real Sicklight Wisp Go Dark text and none for a drifted copy and for the Urkhas text; the `Go Dark` entries number six; the entry's `fixture.descriptionHash` equals the reveal row's `goDarkHash` and the real pack item's hash, its `source` is the pack folder and its reviewer note names `sicklight-wisp.json`; the vocabulary offers Go Dark to a Sicklight Wisp (cost 1) and not while Invisible, offering the off action once on; the toggle sets the `go-dark` roll option and grants Invisible and the second use revokes both (the existing toggle test shape); the reveal makes the wisp Hidden after its `touch` Strike. The old "gets none" assertions are replaced. Fixtures carry the live item shape (`id`) beside the pack shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-prose-go-dark-wisps.test.mjs` FAIL.
- [x] **Step 4: Add the entry** to `data/npc-prose-abilities.json`.
- [x] **Step 5: Run to verify they pass, then the neighbours.** `npx vitest run tests/npc-prose-go-dark-wisps.test.mjs tests/npc-prose-table.test.mjs tests/npc-prose-coverage.test.mjs tests/npc-prose-toggle.test.mjs tests/go-dark-reveal.test.mjs` plus the other go-dark tests (`ls tests | grep go-dark`). PASS.
- [x] **Step 6: Commit** `feat(#2310): Go Dark prose entry for the Sicklight Wisp`.

---

### Task 2: The version bump

**Files:**
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] (skipped: versions are assigned at merge) **Step 1: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-prose-go-dark-wisps.test.mjs`; PASS; one full suite on the branch before the PR.
- [x] (skipped: versions are assigned at merge) **Step 2: Commit** `chore(#2310): version bump (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2310, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none.
- **Deployment impact:** `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Sicklight Wisp in combat is offered Go Dark, uses it: it is Invisible and its dim light goes out (the system's TokenLight predicate); its `touch` Strike makes it Hidden until it moves; a second use relights it and ends Invisible; it is not offered Go Dark while Invisible.
- **Owner-review points:** (1) the glow's light and aura follow the roll option natively; (2) the sickening-touch aura is unmodelled with or without Go Dark (a separate ticket if wanted).
