# Mist Escape Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the Count of Petals is reduced to 0 HP with a coffin on the scene, cancel his defeat, put him in Vapor Form (his Turn to Mist entry), let him take only move actions toward the coffin, make him unaffected by further damage, and on arriving on or next to the coffin, or after 2 hours of world time, return him to corporeal form Unconscious at 0 HP. With no coffin on the scene he falls normally.

**Architecture:** A new `scripts/mist-escape.mjs` holds the pure coffin finder, arrival and expiry rules and the flag record, plus the use/end functions. It joins the free death step (`freeDeathCancelOffer`/`runFreeDeathCancels`, the #1675/#1699 precedent), a restricted turn in `buildPendingAgentTurn`, and a guard at the defeat seam. The text is pinned by a new reviewed entry in `data/npc-trigger-abilities.json`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-mist-escape-design.md`; builds on #1556/#2082 (the `turn-to-mist|count-of-petals` entry in `data/npc-prose-abilities.json`), #959/#1019 (the seam), #1699 (Never Fall's trigger table).

## Global Constraints

- Pinned item: Mist Escape (free action) of The Count of Petals, `descriptionHash` **`19cad6fab0d3ef`** (computed with `descriptionHash` from the 8.7.2 pack); his Turn to Mist is `16dddd27ae5ebd`, already the fixture of `turn-to-mist|count-of-petals`. A text that does not match gives no offer.
- Trigger: the Count (agent-controlled NPC, not defeated) is reduced to 0 HP at the seam. Offered only when a coffin exists on the scene; otherwise the normal defeat path runs unchanged.
- Coffin: the nearest token on the scene (excluding his own) carrying the flag `flags.pf2e-dungeon-crawl.coffin === true`; if none is flagged, the nearest token whose name contains "coffin" (any case). A flagged token beats a nearer name match.
- Effect: cancel the defeat (he stays at 0 HP, not Unconscious, not defeated), run his Turn to Mist entry (Vapor Form, `suspends` fast healing), record `flags.pf2e-dungeon-crawl.mistEscape = { coffinTokenId, startedWorldTime, expiresAtWorldTime: startedWorldTime + 7200, phase: "active" }` on the actor, post one chat line.
- Fleeing: on each of his turns while `phase === "active"` the only candidates are an approach Stride toward the coffin and ending the turn; no other action is offered or run. (Vapor Form already restricts attacks, spells, items and manipulate actions; this closes the rest, including his other abilities.)
- Immunity: while `phase === "active"` the defeat seam does nothing for him (`applyDefeatIfReducedToZero` returns early; the system-defeat fallback un-defeats him). He is at 0 HP so the damage itself changes nothing; what is blocked is dying or defeat.
- Arrival: after any move, if his token's footprint is on or adjacent (Chebyshev distance 1 square or less between footprints) to the coffin token's, he arrives. Expiry: world time at or past `expiresAtWorldTime`, checked at his turn start and on `updateWorldTime` (active GM). Both end the same way.
- Ending (`endMistEscape(actor, combatant, reason)`): end the form (`endForm`), restore fast healing (the form's own suspension record does this), set `phase: "ended"` (kept, so the free death step does not offer Mist Escape again), then run the normal defeat path (`applyDefeatIfReducedToZero`), which marks him defeated/Unconscious and writes his corpse record, with a chat line naming the reason ("reached his coffin" or "two hours passed").
- Left out: Coffin Restoration's one-hour rest and other vampires' coffins.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2127, stays open".

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (`troubles-in-grayce-bestiary/6-the-count-of-petals`: hp 65, items Mist Escape `actionType: free`, no `actions.value`, no traits; Turn to Mist action 1, traits air/concentrate/divine/polymorph; Coffin Restoration passive); Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| Mist Escape item | `system.actionType.value: "free"`, `system.actions.value: null`, description starts `<strong>Trigger</strong>` | the same on the prepared item; read by `item.name` and `descriptionHash(item.system.description.value)` |
| the token | n/a | `combatant.token` is a **TokenDocument** (`x`, `y`, `width`, `height` in squares, `name`, `flags`); coffin tokens come from `scene.tokens.contents` (a Collection's array), the flag read with `tokenDoc.getFlag(MODULE_ID, "coffin")` or `tokenDoc.flags?.[MODULE_ID]?.coffin` |
| the form record | n/a | `actor.getFlag(MODULE_ID, "form")` object with `effectUuid`; `currentForm(actor)` returns it only while the effect item exists |
| 0 HP | `system.attributes.hp.value: 65` | `actor.system.attributes.hp.value` Number 0; the system may mark the combatant defeated or add a condition at 0 HP: Task 1 Step 1 records exactly what, for an NPC token in combat |
| world time | n/a | `game.time.worldTime` Number of seconds |

Type branches: coffin by flag, by name, both (flag wins), neither; flagged token farther than a named one; the Count's own token named "coffin"-containing (excluded); arrival adjacent vs on vs two squares away; expiry before, at and after the limit; Mist Escape item present with matching and non-matching hash; phase absent, active, ended. Each is in the tests.

## Review Focus

- No coffin on the scene: the Count falls through the normal defeat path (Task 2).
- A flagged coffin beats a nearer name match; his own token is never the coffin (Task 1).
- He never defeats or dies while active, even from damage applied outside the module's seam (Task 2).
- Every turn while active offers only the approach Stride and end turn (Task 3).
- Arrival and two-hour expiry both end the same way and Mist Escape is never offered a second time (Tasks 1, 3).
- Combat ending while active leaves no stuck flag (Task 3).

## Planner findings

- **At 0 HP the damage itself is moot**; "unaffected by further damage" reduces to never letting the seam defeat him. The only other path is the PF2e system marking him defeated on its own: the existing `maybeRunDeathReactionAfterSystemDefeat` fallback runs that through the seam, so the guard goes in the seam (and the fallback's un-defeat) rather than a damage hook.
- **Free death step precedent:** `freeDeathCancelOffer` already returns `{ neverFall }` or Undying Myth offers; Mist Escape adds a third offer kind and `runFreeDeathCancels` dispatches it. `deathHandledRounds` is untouched (it is a free action).
- **`phase: "ended"` is kept** so the ended Count is not offered Mist Escape again when the final defeat runs through the same seam. It is cleared by a rest or by hand outside this ticket.
- **Restricted turn:** the agent turn builds candidates in `buildPendingAgentTurn`; `strideByPosture(combat, combatant, "approach", target)` accepts a synthetic `{ token }` target (the hazard "reposition" call site does), so the coffin token is the target with no new movement code.
- **Hash computed here:** Mist Escape `19cad6fab0d3ef` (new); Turn to Mist `16dddd27ae5ebd` (already pinned).

---

### Task 1: Pure rules, the table entry and the flag record

**Files:**
- Create: `scripts/mist-escape.mjs`
- Modify: `data/npc-trigger-abilities.json` (new entry), `scripts/npc-trigger-abilities.mjs` (accept `mistEscape` entries in the table validator, if it whitelists keys; read the file first)
- Test: `tests/mist-escape.test.mjs` (new), the trigger-table test file (`ls tests | grep -i trigger-abilit`)

**Interfaces:**
- Produces: `MIST_ESCAPE_SECONDS = 7200`; `findCoffin(scene, ownTokenId) => TokenDocument | null` (flag beats name; nearest by Chebyshev squares to... the Count's token passed as `fromToken`, so the signature is `findCoffin(scene, fromToken)`); `hasArrived(token, coffinToken) => boolean` (footprints on or adjacent); `mistEscapeExpired(record, worldTime) => boolean`; `buildMistEscapeRecord(coffinToken, worldTime) => { coffinTokenId, startedWorldTime, expiresAtWorldTime, phase: "active" }`; `mistEscapeOffer(actor, scene, fromToken, table) => { item, entry, coffin } | null` (NPC with the pinned item, no `mistEscape` record yet, a coffin present); the table entry `key: "mist-escape|count-of-petals"`, `name: "Mist Escape"`, `descriptionHash: "19cad6fab0d3ef"`, `trigger: "reducedToZero"`, `mistEscape: true`, a `reviewer` note and a `fixture` of `{ name, cost: 0, descriptionHash }` like Never Fall's.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print, for The Count of Petals NPC token (or any NPC in combat at 0 HP) what the system does at 0 HP: `combatant.isDefeated`, the actor's `statuses`, and conditions; and a scene token's `flags` shape; record on the ticket. Do not change anything.
- [ ] **Step 2: Write the failing tests:** `findCoffin`: name match "Stone Coffin" (any case), a flagged token farther than a named one wins, two flagged: nearest, none: null, the Count's own token never returned; `hasArrived` on the square, adjacent (including diagonal), two squares away false, with a 2x2 coffin footprint; `mistEscapeExpired` at 7199, 7200, 7201 seconds; `buildMistEscapeRecord` values; `mistEscapeOffer` null with no item, a non-matching hash, an existing record, no coffin, a non-NPC; the entry round-trips through the table loader and `matchTriggerEntry`.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/mist-escape.test.mjs` FAIL.
- [ ] **Step 4: Implement** the functions and add the table entry.
- [ ] **Step 5: Run to verify they pass,** plus the trigger-table tests. PASS.
- [ ] **Step 6: Commit** `feat(#2127): Mist Escape rules`.

---

### Task 2: Use it at the free death step and guard the seam

**Files:**
- Modify: `scripts/mist-escape.mjs` (`useMistEscape`), `scripts/dungeon-combat.mjs` (`freeDeathCancelOffer`, `runFreeDeathCancels`, `applyDefeatIfReducedToZero`, `maybeRunDeathReactionAfterSystemDefeat`), `lang/en.json` (chat lines)
- Test: `tests/mist-escape.test.mjs`, `tests/dungeon-combat-mist-escape.test.mjs` (new)

**Interfaces:**
- Produces: `useMistEscape(combat, combatant, offer, deps) => { cancelled: boolean }`: writes the record, runs the Turn to Mist entry through the prose executor (`executeNpcProseCandidate` with the `turn-to-mist|count-of-petals` candidate; the worker builds the candidate the way `npc-prose-abilities.mjs` builds one), posts the chat line; if the form fails to apply it clears the record and returns `{ cancelled: false }` (he falls normally). `freeDeathCancelOffer` returns `{ mistEscape: true, ... }` after Undying Myth and Never Fall when `mistEscapeOffer` resolves; `applyDefeatIfReducedToZero` returns early while the actor's record has `phase: "active"`; the system-defeat fallback un-defeats a combatant with an active record.

- [ ] **Step 1: Write the failing tests:** reduced to 0 HP with a coffin on the scene: the defeat is cancelled, the form effect applied, the record `active`, HP still 0, not defeated; no coffin: normal defeat and no record; a second hit while active: no defeat, no new offer; damage applied outside the seam (combatant toggled defeated) is undone by the fallback; a form that fails to apply leaves a normal defeat; Undying Myth and Never Fall take precedence when present; `phase: "ended"` is never offered again.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus the neighbours (`grep -ln "freeDeathCancelOffer\|useNeverFall\|runFreeDeathCancels" tests`, name them). PASS.
- [ ] **Step 5: Commit** `feat(#2127): Mist Escape at 0 HP`.

---

### Task 3: The flight, arrival and expiry

**Files:**
- Modify: `scripts/mist-escape.mjs` (`endMistEscape`, `mistEscapeTurn`, `registerMistEscapeHooks`), `scripts/dungeon-combat.mjs` (`buildPendingAgentTurn` restriction, the post-move arrival check, combat end), `scripts/module.mjs` (`safeRegister`)
- Test: `tests/mist-escape.test.mjs`, `tests/dungeon-combat-mist-escape.test.mjs`

**Interfaces:**
- Produces: `endMistEscape(combat, combatant, reason, deps)` per Global Constraints (`reason` is `"arrived"`, `"expired"` or `"combat-ended"`); `mistEscapeCandidates(combat, combatant) => [approach Stride, endTurn] | null` (null when not active); `buildPendingAgentTurn` returns only those candidates while active, and ends Mist Escape first when expired or already arrived; after each executed Stride the executor calls `hasArrived` and ends with `"arrived"`; `registerMistEscapeHooks(Hooks, isActiveGM)` on `updateWorldTime` (expiry for the current combat's active Count) and `deleteCombat` (clears an active record, ends the form).

- [ ] **Step 1: Write the failing tests:** an active Count's turn offers only the approach Stride (target the coffin token) and end turn, never a Strike, spell or other ability; a Stride that ends on or next to the coffin ends Mist Escape (form ended, fast healing restored, defeated, chat line "reached his coffin"); a turn that starts after 7200 s ends it in place ("two hours passed"); `updateWorldTime` past the limit ends it on the GM client and does nothing on a non-GM client; a coffin token deleted mid-flight: expiry still ends it and the turn offers end turn only; combat deletion clears the record; after the end the Count is defeated and Mist Escape is not offered again.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus `tests/npc-prose-execute*.test.mjs` and the form tests (`ls tests | grep -i "form"`, name them). PASS.
- [ ] **Step 5: Commit** `feat(#2127): Mist Escape flight`.

---

### Task 4: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Run `update-architecture-docs`** if the new file adds imports to `scripts/dungeon-combat.mjs` or `scripts/module.mjs` (it does) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/mist-escape.test.mjs tests/dungeon-combat-mist-escape.test.mjs` plus the trigger-table tests; PASS; one full suite on the branch before the PR.
- [ ] **Step 3: Commit** `feat(#2127): Mist Escape (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2127, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** a new file and imports from the combat and module files; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Count of Petals in an encounter with a token named "Coffin" is reduced to 0 HP: he turns to mist instead of falling, flies toward the coffin, takes no defeat from further hits, and falls Unconscious on arrival; a second run with no coffin: he falls normally; a third: two world-time hours pass first.
- **Owner-review points:** (1) the coffin convention (flag beats name, nearest wins) and the arrival rule (on or adjacent), the spec's own conventions; (2) while active only the approach Stride and end turn are offered, which also bars his non-move abilities (the stat block says he "can take move actions"); (3) the new trigger-table entry and its hash.
