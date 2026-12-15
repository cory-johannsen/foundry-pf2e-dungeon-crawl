# Vikandian's Drink Blood Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vikandian's Drink Blood (the one Drink Blood text #1684 left out for its panache clause) is offered to the AI and resolves as the text says, including "gaining panache".

**Architecture:** One new row in the reviewed drain table (`data/npc-drain-abilities.json`, #1684; `scripts/npc-drain.mjs`, `npc-drain-apply.mjs`), identical in shape to the Nosferatu Malefactor row (`targetRule: "lastFangsStrike"`, `checkRule: "always"`, Drained 1, fixed heal 10). The only new thing is an optional entry field `grantsEffect` (a pack effect UUID) that `applyDrain` creates on the user when the drink succeeds. Panache is a real pack effect, so it is modelled rather than left as a note. Remove the Vikandian line from `LEFT_OUT`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2847, split from #1587). Refs #1587, #1684.

## Global Constraints

- Entry: `Drink Blood`, hash `15257ed86aeb21` (Vikandian, level 8, 1 action, divine). Pack text, verbatim: "Requirements The nosferatu's last action was a successful fangs Strike. Effect The nosferatu sinks their fangs into the targeted creature to drink its blood. This requires an Athletics check against the creature's Fortitude DC. On a success, the creature becomes Drained 1, and Vikandian regains 10 HP, gaining any excess HP as temporary Hit Points and gaining panache. Drinking Blood from a creature that's already drained doesn't restore any HP to the nosferatu, but increases the creature's drained condition value by 1. A nosferatu can also consume blood that's been emptied into a vessel for sustenance, but they gain no HP from doing so."
- The row follows the Nosferatu Malefactor's shape (`drain|drink-blood-nosferatu-malefactor-0b18`, hash `0b187877b999e9`: `lastFangsStrike`, `always`, Drained 1) with Vikandian's own numbers: fixed heal **10** (the Malefactor's is 13) and `killAt: null` (Vikandian's text has no kill-at-Drained-5 clause, unlike the Malefactor's). Each row follows its own text.
- **Panache** is `Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj` (`Effect: Panache`, no rules, `duration { unit: "encounter", value: -1, expiry: null }`). The module reads it as an effect with slug `effect-panache` (`actorHasPanache`, `combat-primitives.mjs` ~2931), which finishers and other panache checks already use. It is granted **only on a success** (the same condition as Drained and the heal); a failed Athletics check grants nothing. A user that already has panache gets no second copy.
- The vessel-blood sentence is flavour (a GM-only situation); not modelled and not a GM line.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2847, stays open"; after merge the ticket goes to `verification`.

## Changes at execution (worker-2)

- No version steps (#2386). The helper `grantDrainEffect` tags the copy `agentSelfEffect` so the combat-end sweep removes it, and returns `{ performed, name, already? }` (an existing effect of the same slug is `already`, the text says "already has panache"). A grant that fails or throws leaves the drain done and adds a GM note naming the effect UUID.
- Live shape read-only (2026-12-14): `fromUuid` of the Panache UUID is an `effect` with `slug "effect-panache"`, `_id` the pack id, `system.duration { unit: "encounter", value: -1, expiry: null }`, `flags {}`; `actor.itemTypes.effect` is an Array. No actor owned panache at the time, so the post-creation `actorHasPanache` read is on the live-check list.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item `Drink Blood`, description HTML | `descriptionHash(item.system.description.value) === "15257ed86aeb21"` on the live Vikandian (Task 1 Step 1 prints hash and `system.actions.value`) |
| panache effect | `feat-effects` `uBJsxCzNhje8m8jj` | `fromUuid(uuid)` is an effect with `slug "effect-panache"`; after creation `actor.itemTypes.effect` (an Array) contains it and `actorHasPanache(actor)` is true |
| last action | n/a | `CreatureLog` `current`/`previous` read by the existing `lastFangsStrike` rule (#1684), unchanged |
| victim Drained | n/a | `actor.getCondition("drained")?.value` (number), as the existing deps read it |
| user HP | n/a | `actor.system.attributes.hp { value, max, temp }`, numbers; excess HP above max becomes temp HP through the existing `splitHeal` |

Type branches: the check succeeds or fails; the victim already Drained or not (no heal, no panache? see below); user already has panache.

**Already-drained victim:** the text gives the Drained increase and withholds only the HP ("doesn't restore any HP"); the panache sentence is part of the success clause, so panache **is** still granted when the check succeeds against an already-Drained victim (RAW as written; owner-review point 1).

## Review Focus

- A failed check grants no panache, no Drained and no heal (Task 1).
- A success grants Drained 1 (or +1 if already Drained, with no heal), the heal with excess as temp HP, and panache (Task 1).
- A user that already has panache does not get a second effect (Task 1).
- The row is offered only after a successful fangs Strike and targets that Strike's victim (existing `lastFangsStrike` behaviour, pinned by the new row's test).
- Every other drain entry is unchanged: none has `grantsEffect`, and their results are identical (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's test drives the real vocabulary builder, dispatch and executor with a Vikandian that just hit with its fangs; it must **fail** before the row and the `grantsEffect` handling exist.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** granting panache on a failed check (Task 1, failure test); granting it twice (Task 1, no-duplicate test); changing the row's hash (Task 1, table-pin test); dropping `grantsEffect` from the row (Task 2, wiring test).

---

### Task 1: The row and the panache grant

**Files:**
- Modify: `data/npc-drain-abilities.json` (one row: `key: "drain|drink-blood-vikandian-1525"`, `ability: "drinkBlood"`, `name: "Drink Blood"`, `descriptionHash: "15257ed86aeb21"`, `targetRule: "lastFangsStrike"`, `checkRule: "always"`, `kind: "condition"`, `conditions: [{ slug: "drained", start: 1 }]`, `damage: null`, `heal: { shape: "fixed", amount: 10 }`, `killAt: null`, `maxDrained: null`, `grantsEffect: "Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj"`, `reviewer`, `fixture`), `scripts/npc-drain.mjs` (`entryProblems`: allow optional `grantsEffect` matching `^Compendium\.[a-z0-9-]+\.[a-z0-9-]+\.Item\.[A-Za-z0-9]{16}$`; the `noExtra` list; remove the `{ name: "Drink Blood", actors: ["Vikandian"], ... }` line from `LEFT_OUT`), `scripts/npc-drain-apply.mjs` (`applyDrain`: on the success path, after the heal block, `if (entry.grantsEffect) await deps.grantEffect(combatant, entry.grantsEffect)` inside a try that adds a GM note on failure; the text gains "gains panache" via the effect's name), `scripts/dungeon-combat.mjs` (`applyNpcDrain`: **one** added dep line `grantEffect: grantDrainEffect`, a call-through to a small exported helper; no logic in `dungeon-combat.mjs`, per #2388), `data/schema/npc-drain-abilities.schema.json` if present
- Create: the helper `grantDrainEffect(combatant, uuid)` in `scripts/npc-drain-apply.mjs` (it resolves `fromUuid`, returns early when the actor already has an effect of that slug, else `actor.createEmbeddedDocuments("Item", [source])`)
- Test: `tests/npc-drain-vikandian.test.mjs` (new), plus the existing `tests/npc-drain-table.test.mjs` (line ~216 asserts Vikandian is left out: update it), `tests/npc-drain-apply.test.mjs`, `tests/npc-drain-offer.test.mjs`

**Interfaces:**
- Produces: the optional entry field `grantsEffect`; `deps.grantEffect(combatant, uuid) -> Promise<{ performed: boolean, name?: string }>`.

- [ ] **Step 1 (live gate, worker, read-only):** read Vikandian from the world; print the hash of `Drink Blood` and `system.actions.value`; `fromUuid` the panache effect and print `slug` and `system.duration`; print `actorHasPanache` before and (after a manual toggle on a test actor, owner-confirmed if any write) after. Record on the ticket.
- [ ] **Step 2: Write the failing tests.** Table: the row loads with no problems and matches Vikandian's real item (compendium shape and the live-shaped fixture `tests/fixtures/npc-drain-slice.json` entry at ~line 1086); a changed text drops it; `grantsEffect` validated (a bad UUID is rejected); no other entry has it; `LEFT_OUT` no longer lists Vikandian. Apply: success grants Drained 1, heals 10 (excess to temp HP), calls `grantEffect` once; failure calls nothing; an already-Drained victim gets +1 Drained, no heal, and still the panache; a user with panache already gets no second copy (assert on the helper). Run `npx vitest run tests/npc-drain-vikandian.test.mjs tests/npc-drain-table.test.mjs tests/npc-drain-apply.test.mjs tests/npc-drain-offer.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass** (same command, plus `tests/npc-self-parse-coverage.test.mjs`). PASS.
- [ ] **Step 5: Commit** `feat(#2847): Vikandian's Drink Blood grants panache`.

---

### Task 2: Wiring check and live gate

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS["Drink Blood"]` stays 1684; the Vikandian row leaves the audit fixture's not-offered list: `tests/fixtures/npc-self-ability-audit.json` and the offered-count floor `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs`)
- Test: `tests/npc-drain-vikandian-wiring.test.mjs` (new)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement): a Vikandian whose last action was a successful fangs Strike on a creature is offered Drink Blood; choosing it drains the victim and grants panache; with no prior fangs Strike it is not offered. Run: FAIL before Task 1, PASS after.
- [ ] **Step 2: Update the audit fixture and count**; run the coverage tests. PASS. Run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** Vikandian Strikes with fangs then Drinks Blood: Drained 1 on the victim, 10 HP healed (excess as temp HP), the user gains Effect: Panache. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2847): audit rows`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2847, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none (no new file or import; one dep line in `dungeon-combat.mjs`).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 3.
- **Owner-review points:** (1) panache is granted whenever the Athletics check succeeds, including against an already-Drained victim (the text's panache clause is in the success sentence; only the HP is withheld); (2) panache is the pack's own `Effect: Panache` (lasts the encounter), not a module stand-in.
- **Ordering:** edits `npc-drain.mjs`, `npc-drain-apply.mjs` and the audit fixture, shared with no open plan.
