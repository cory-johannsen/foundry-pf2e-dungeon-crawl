# Generic Escape for Grabbed Creatures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI-controlled creature held by a recorded grab is offered `escapeGrab` (1 action) once per holder; a success frees it from that one holder; the roll and the action count toward the multiple attack penalty; a critical failure blocks Escape until its next turn.

**Architecture:** A new module `scripts/escape-grab.mjs` (model: `escapeAttachCandidates` / `executeAttachEscape` in `scripts/attach-rider.mjs`) holds the candidate builder and the executor. The executor reuses `executeEscapeMist`'s skill choice and #1917's `endHold` as its `free` step. Registration is one line in `computeHeldEscapeEntries` (`scripts/combat-leaves-4.mjs` ~1020), one dispatch branch in `scripts/dungeon-combat.mjs` (~16637, beside `escapeAttach`; call site only, #2388) and the vocabulary and display tables.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-generic-escape-design.md` (#2968; builds on #1917)

## Global Constraints

- **Ordering:** implement after #1917's Task 1 (`endHold` in `scripts/dungeon-strike-riders.mjs`). If `grep -n "export async function endHold" scripts/dungeon-strike-riders.mjs` finds nothing, stop and tell the dispatcher.
- Only holds with a recorded grabber (`grabEntriesOf` over the combat's grab store). A Restrained or Immobilized from a spell or unrecorded source gets no candidate (fails closed). Mist, rune, web, swallow, attach and ended-by builders are untouched and keep their candidates.
- AI-controlled only: no candidate for an actor with `hasPlayerOwner`, as in `swallowEscapeCandidates`. A character-type actor without a player owner (an AI hero) gets it (#2959); do not gate on `actor.type === "character"`.
- DC: the entry's `escapeDc` when finite, else the grabber's Athletics DC, both through `grabEscapeDc(grabber, entry)` (`scripts/combat-primitives.mjs` ~1038). A non-finite DC offers nothing.
- Roll: the better of Athletics and Acrobatics, as `executeEscapeMist`. The unarmed attack modifier is not used (spec, left out).
- Attack trait: the roll takes the creature's current multiple attack penalty (`maneuverMapPenalty({ attackNumber: mapIncrement + 1, weaponIsAgile: false })`, as `impalementMapModifiers` in `scripts/diabolic-impalement.mjs`) and the action adds one to `mapIncrement` (result `attacks: 1`).
- Critical failure: no further `escapeGrab` candidate until the creature's next turn. Success and critical success free it from the chosen holder only; the free 5-foot Stride on a critical success is a chat-card note, not an action.
- Card text: `<creature> tries to Escape <grabber> (<skill> vs DC <n>)` and the outcome.
- New logic in `scripts/escape-grab.mjs`, never `scripts/dungeon-combat.mjs` (#2388). No `module.json` version edits. Targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| grab store | `combat.flags[MODULE_ID]` grabs `{ [grabberId]: { targets: [{ targetId, targetActorUuid, limb, round, impaled?, escapeDc?, carry?, condition? }] } }`; legacy entries may have no `condition` | n/a | `readGrabs`, `grabEntriesOf` (`scripts/dungeon-strike-riders.mjs` ~403); #1917 plan table |
| grabber Athletics | `actor.getStatistic("athletics").dc.value`, or `actor.skills.athletics` with `mod` (npc: `skills` is keyed by slug with `mod` and `dc`) | npc source stores `system.skills.athletics.base` | `grabEscapeDc` reads both |
| escaper skills | `actor.skills.athletics` / `.acrobatics` with `mod` (npc and character both) | n/a | `executeEscapeMist` |
| combatant | `combat.combatants` collection (`id`, `actor`, `name`, `isDefeated`); `actor.hasPlayerOwner` boolean | n/a | `swallowEscapeCandidates` |
| turn state | `getAgentTurnState(combat, id).mapIncrement` integer | n/a | `impalementMapModifiers` caller |

Task 1 Step 1 prints, from a live combat read-only, one held creature's grab store entry and its grabber's `getStatistic("athletics").dc`, and pastes both on #2968; fixtures use that shape beside a hand-written one, for an npc and a character actor each.

## Review Focus

- A creature held by two grabbers is offered two candidates (distinct slugs); freeing one leaves the other's condition. Task 2.
- A held player-owned character gets nothing; an AI hero (character, no owner) gets it. Task 1.
- A defeated or departed grabber's stale entry offers nothing. Task 1.
- Escape at MAP 2 (`mapIncrement` 2) rolls with -10 and leaves `mapIncrement` 3. Task 2.
- A critical failure hides the candidate for the rest of that turn and it returns next round. Task 2.

---

### Task 1: The candidate builder

**Files:**
- Create: `scripts/escape-grab.mjs`
- Test: `tests/escape-grab.test.mjs` (create)

**Interfaces:**
- Produces: `export function escapeGrabCandidates(combatant, { combat }): Candidate[]`. For every grabber id with an entry whose `targetId === combatant.id` (iterate `readGrabs(combat)` keys through `grabEntriesOf`), skipping a missing or defeated grabber, a non-finite DC, an `impaled` entry is still offered (an impaling grab has its own `escapeDc`), and a creature blocked this turn (Task 2 `escapeBlockedThisRound`). Each candidate: `{ type: "escapeGrab", slug: "escape-grab-<grabberId>", name: "Escape <grabber name>", cost: 1, dc, grabberId, attacks: 1, summary: "Escape <grabber name> (Athletics or Acrobatics vs DC <dc>)" }`. Sorted by ascending `dc` (the AI prefers the lowest). `[]` for an actor with `hasPlayerOwner`, a missing actor, or no entries.

- [x] **Step 1 (read-only live gate):** print and paste on #2968 one live held creature's store entry and its grabber's Athletics `dc.value`; build fixtures from them. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (`tests/escape-grab.test.mjs`): npc held by one grabber gives one candidate with that grabber's Athletics DC; the entry's own `escapeDc` wins when present; two holders give two candidates sorted by DC with distinct slugs; an AI character (no owner) is offered it; a character with `hasPlayerOwner: true` gets `[]`; a defeated grabber and an unrecorded Immobilized (no entry) give `[]`; a non-finite DC gives `[]`; a combat whose `combatants` is a Collection-like (`Array.from`) and a plain array both work. Mutation check: dropping the `hasPlayerOwner` test turns the player case red.
- [x] **Step 3: Run to verify failure:** `npx vitest run tests/escape-grab.test.mjs`, expect FAIL (module missing).
- [x] **Step 4: Implement** `escapeGrabCandidates` (import `readGrabs`, `grabEntriesOf` from `./dungeon-strike-riders.mjs`, `grabEscapeDc` from `./combat-primitives.mjs`). Check `tests/combat-module-cycles.test.mjs` still passes (no import of `dungeon-combat.mjs`).
- [x] **Step 5: Run** the file, expect PASS. **Commit** `feat(#2968): escapeGrab candidates for held AI creatures`.

### Task 2: The executor, MAP and the critical-failure block

**Files:**
- Modify: `scripts/escape-grab.mjs`
- Test: `tests/escape-grab.test.mjs`

**Interfaces:**
- Consumes: `endHold(combat, grabberId, entry, opts)` (#1917 Task 1); `executeEscapeMist(combatant, deps, { subject })` (`scripts/area-move.mjs`); `maneuverMapPenalty` (`scripts/maneuver-feat-modifiers.mjs`); `rollSkillAgainstDc(actor, slug, dc, { modifiers })` (`scripts/combat-primitives.mjs`).
- Produces: `export async function executeEscapeGrab(combat, combatant, candidate, { mapIncrement = 0, rollSkill, say } = {}): Promise<{ performed, freed?, attacks: 1, text, degree? }>`. Re-resolves the entry live (`candidate.grabberId` still holds `combatant`; else `{ performed: false }`); builds the MAP modifier list (`[]` at `mapIncrement` 0); calls `executeEscapeMist` with `markerOf: () => ({ escapeDC: dc })`, a `rollSkill` that passes the modifiers (default `rollSkillAgainstDc`, returning its `degree`), and `free` calling `endHold(combat, grabberId, entry)` (default options: the condition goes only if no other holder remains); posts the card line (`say`, default a public chat message, text exactly `<creature> tries to Escape <grabber> (<skill> vs DC <n>)` then the outcome from `executeEscapeMist`; a critical success appends " It can Stride up to 5 feet."); returns `attacks: 1` on every performed path.
- Produces: `export function escapeBlockedThisRound(combat, combatantId): boolean` and `export async function blockEscape(combat, combatantId): Promise<void>`: a combat flag `escapeGrabBlocked: { [combatantId]: round }`; blocked when the stored round equals `combat.round`. A critical failure (degree `criticalFailure`) calls `blockEscape`.

- [x] **Step 1: Write the failing tests:** success frees one holder (record gone, Grabbed removed) while a second holder's record and condition stay; critical success frees and the text ends with the Stride note; failure changes nothing; at `mapIncrement` 2 the roll receives a -10 `multiple-attack-penalty` modifier and at 0 none; the result is `attacks: 1` for success, failure and critical failure, and `performed: false` with `attacks` absent for a stale candidate (holder defeated, entry gone); a critical failure makes `escapeBlockedThisRound` true for that round and `escapeGrabCandidates` returns `[]`, and false in `round + 1`; a creature with no Athletics or Acrobatics performs with `freed: false`. Fixtures: npc and character actors with live-shaped `skills`.
- [x] **Step 2: Run to verify failure.**
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the file plus `tests/mist-escape.test.mjs tests/attach-escape.test.mjs tests/escape-swallow-pick.test.mjs`, expect PASS. **Commit** `feat(#2968): execute escapeGrab with MAP and the crit-fail block`.

### Task 3: Wire it into the AI

**Files:**
- Modify: `scripts/combat-leaves-4.mjs` (one `for` line in `computeHeldEscapeEntries` beside `escapeAttach`, descriptorKey `escapeGrab`)
- Modify: `scripts/dungeon-combat.mjs` (one `else if (candidate.type === "escapeGrab")` branch beside `escapeAttach`, ~16637, calling `executeEscapeGrab(combat, combatant, candidate, { mapIncrement: turnState.mapIncrement })`, `skipUnperformedFeat` when not performed, and `applied = { ...candidate, attacks: result.attacks ?? 0 }` as the `npcStrike` branch does; confirm `turnState` is in scope there, else read `getAgentTurnState(combat, combatant.id)`)
- Modify: `scripts/npc-summon-vocabulary.mjs` (`TYPE_RANK.escapeGrab = 15`; the key function returns `escapeGrab:<grabberId>`), `scripts/form-state.mjs` (`escapeGrab: "other"`), `scripts/agent-action-display.mjs` (add `escapeGrab` to the two type lists at lines ~137 and ~260)
- Modify: `scripts/agent-candidates.mjs` `applyCandidateToTurnState`: `candidate.type === "escapeGrab"` adds 1 to `mapIncrement` (alongside the attack-trait `maneuver` case)
- Modify: `docs/architecture.md` (new module `scripts/escape-grab.mjs` and its imports; run `update-architecture-docs`; the generated graph is left to CI if #2806 has merged)
- Test: `tests/escape-grab-wiring.test.mjs` (create)

- [x] **Step 1: Write the failing tests:** `computeHeldEscapeEntries` for a held npc and a held AI character each include an `escapeGrab` entry and keep the mist, web and swallow entries when those also apply; none with 0 actions remaining; `applyCandidateToTurnState` raises `mapIncrement` by 1 and spends 1 action for `escapeGrab`; `TYPE_RANK`, the vocabulary key and form-state map know the type (`tests/dungeon-combat.npc-summon-vocabulary.test.mjs` and `tests/form-state-restrictions.test.mjs` pass); a driven dispatch (the helper style of `tests/dungeon-combat-mist-escape.test.mjs`) with a stubbed roll frees the holder, spends the action and records MAP. Must fail before wiring.
- [x] **Step 2: Run to verify failure.** **Step 3: Implement** the edits above. 
- [x] **Step 4: Run** the new files, `tests/escape-grab.test.mjs`, `tests/dungeon-combat-mist-escape.test.mjs tests/dungeon-combat-area-move-entries.test.mjs tests/dungeon-combat-escape-crit-fail.test.mjs tests/attach-record-wiring.test.mjs tests/combat-module-cycles.test.mjs tests/dungeon-combat-reexports.test.mjs` and the whole-`scripts/` scan guards (`flock -w 3600 ~/.claude/locks/test-suite.lock`), expect PASS.
- [x] **Step 5: Commit** `feat(#2968): the AI offers a generic Escape`.

### Task 4: Gate and PR

- [x] **Step 1:** Run every touched and new test file through the lock, plus the ~31 whole-`scripts/` scan guards; all green.
- [x] **Step 2:** Open the PR with `Refs #2968, stays open` (no closing keyword), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `scripts/` change, a world reload after the update. The ops-verifier checks live in the zz scratch scope: a scratch creature grabbed by a scratch grabber (record present) takes its turn and is offered and executes Escape; a held AI character likewise; a player-owned held character is not offered it. (skipped: no push or PR per the dispatcher; the PR and live gate are left to the dispatcher and the ops-verifier)

## Self-review

Spec design 1 Task 1; 2 Tasks 2 and 3; 3 Tasks 2 and 3; 4 Task 2; 5 Global Constraints and Task 1; 6 Global Constraints; 7 Task 2. Testing paragraph: each listed case is in a task.

## Review notes

- The blocked-until-next-turn state is a combat flag keyed by round, not turn state: `computeHeldEscapeEntries` has no turn state, and the flag needs no change to the funnel.
- `escapeGrab` sits at the end of `TYPE_RANK` so existing candidate ordering does not move.
- The spec's "attack trait" MAP applies to this builder only; the older builders still ignore MAP (spec owner-review point).

## Follow-up (dispatcher ruling: rule text as written)

- The unarmed attack modifier (spec 8) and the cross-Escape critical-failure bar (spec 9) are implemented after Task 4, as two commits: the bar first (`scripts/escape-block.mjs`, the `deps.blockEscape` hook in `executeEscapeMist`, the gate in `computeHeldEscapeEntries`), then the unarmed modifier (`scripts/unarmed-escape.mjs`). "The unarmed attack modifier is not used" in Global Constraints and "Critical failure: no further `escapeGrab` candidate" are superseded by these.
- [x] **Follow-up 1:** the bar (red tests `tests/escape-block.test.mjs`, then the module, hook, deps and gate).
- [x] **Follow-up 2:** the unarmed modifier (red tests `tests/unarmed-escape.test.mjs`, then the module and the roll).

