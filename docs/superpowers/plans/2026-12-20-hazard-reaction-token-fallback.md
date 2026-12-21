# Hazard Reaction Token Fallback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A failed skill check or an attack by an unlinked creature fires hazard reactions exactly as a linked creature's does, and never fires on the wrong creature.

**Architecture:** A pure `findSceneTokenForSpeaker(message, scene, { triggers })` joins `findSceneCombatantForSpeaker` in `scripts/save-speaker-combatant.mjs`. `handleHazardSkillCheck` and `handleHazardAttack` in `scripts/hazard-reaction-runtime.mjs` call it instead of `scene.tokens.get(message.speaker.token)`. An ambiguous result fires nothing and whispers the GM one line.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-hazard-reaction-token-fallback-design.md` (Refs #3186, stays open as the tracker).

## Global Constraints

- Refs #3186, stays open: no closing keyword in any commit or PR.
- No change to what a reaction does; the interceptor lookups in `reaction-intercept.mjs` are #3187 and stay untouched.
- Hazard reactions fire outside combat, so do not use `findCombatantForSpeaker`.
- `scripts/dungeon-combat.mjs` is not touched (#2388).
- Agents never bump `module.json`.
- Architecture impact: none (a pure helper in an existing module; imports unchanged), so no architecture-doc task.
- Deployment impact: world reload; no containers or hosts. The gate names it.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| `message.speaker.scene` / `.actor` / `.token` | id strings (not uuids) | n/a | read-only live query of a recent roll message |
| `speaker.token` | absent for an unlinked actor and for a script roll from the base actor; set for a linked token | n/a | pf2e uses `actor.getActiveTokens(true, true)` (linked only), as the header of `save-speaker-combatant.mjs` records |
| `scene.tokens` | a Foundry `EmbeddedCollection` (iterate with `Array.from`; `.get(id)`) | plain array in naive fixtures | live query; tests give a Map-like with `get` plus iteration |
| `token.actor.id` | the base actor id, shared by every unlinked token made from one actor | n/a | live query of two unlinked tokens of one actor |

Task 1 starts with a read-only live query (ops-verifier, zz scratch scope; the worker mutates nothing) confirming these. Fixtures cover the live message shape for: linked token, unlinked actor, base-actor script roll; and counts none, one, several with one in a footprint, several in footprints.

## Review Focus

- Two unlinked goblins of one base actor, one standing in the hazard: the one in the footprint fires, the other never does.
- Two unlinked tokens both in footprints: nothing fires, the GM gets one whisper, and the latch is not set (a later unambiguous check still fires).
- A stale `speaker.token` id (token deleted): matches nothing and does not fall back to the actor (a token id decides, as in `findCombatantForSpeaker`).
- A roll whose `speaker.scene` is missing or unknown: silent, as today.
- A hazard actor's own roll (`actor.type === "hazard"`) never fires, whichever lookup found it.

---

### Task 1: `findSceneTokenForSpeaker` helper

**Files:**
- Modify: `scripts/save-speaker-combatant.mjs` (add the export after `findSceneCombatantForSpeaker`, and a line in the file header)
- Test: `tests/scene-token-for-speaker.test.mjs` (create)

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `findSceneTokenForSpeaker(message, scene, { triggers } = {}) -> { token, ambiguous }` where `token` is a token document or null, and `ambiguous` is an array of token documents (empty unless several candidates survive). `triggers(token) -> boolean` is optional.

- [ ] **Step 1: Confirm the live shape.** Ask the ops-verifier for a read-only query of the table above; record the answer in the test file header.
- [ ] **Step 2: Write the failing tests** in `tests/scene-token-for-speaker.test.mjs`, with these named cases and assertions:
  - `speaker.token` on the scene returns `{ token, ambiguous: [] }`; a `speaker.token` not on the scene returns `{ token: null, ambiguous: [] }` even when the actor matches a scene token.
  - No `speaker.token`, one scene token whose `actor.id` equals `speaker.actor`: that token.
  - Two matching tokens, `triggers` true for exactly one: that one.
  - Two matching tokens, `triggers` true for both: `{ token: null, ambiguous: [a, b] }`.
  - Two matching tokens, no `triggers` given: `ambiguous` holds both.
  - Two matching tokens, `triggers` true for none: `{ token: null, ambiguous: [] }` (nothing in a footprint, nothing to whisper).
  - No `speaker.actor` and no `speaker.token`, or a null scene: `{ token: null, ambiguous: [] }`.
  - Each case builds `scene.tokens` as a Map-like (`get`, iteration) with the live id-string speaker shape.
- [ ] **Step 3: Run** `npx vitest run tests/scene-token-for-speaker.test.mjs`. Expected: FAIL, export missing.
- [ ] **Step 4: Implement** `findSceneTokenForSpeaker` in `scripts/save-speaker-combatant.mjs` in the order the spec fixes: token id; else actor-id matches (one: use it); else narrow by `triggers`, exactly one left uses it; more than one left returns them as `ambiguous`; none left returns empty. Iterate `scene.tokens` with `Array.from`.
- [ ] **Step 5: Run** the new test plus `tests/save-reaction-speaker-fallback.test.mjs` and `tests/speaker-combatant-audit-3154.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3186): findSceneTokenForSpeaker helper` (Refs #3186).

### Task 2: Wire both handlers and the ambiguity whisper

**Files:**
- Modify: `scripts/hazard-reaction-runtime.mjs` (`handleHazardSkillCheck` ~line 143, `handleHazardAttack` ~line 290), `lang/en.json` (one key under `PF2EDC.Dungeon.Trap.Reaction.`, e.g. `AmbiguousSpeakerChat`)
- Test: `tests/hazard-reactions.test.mjs` (extend)

**Interfaces:**
- Consumes: `findSceneTokenForSpeaker` from Task 1.
- Produces: nothing for later tasks.

- [ ] **Step 1: Write the failing tests** in `tests/hazard-reactions.test.mjs` (reuse its message and scene builders; give messages the live shape from the table):
  - Skill check: an unlinked actor's failed check (`speaker.actor` only), one scene token, standing in a Steam Jet footprint, fires the reaction (`svc.trigger` called once).
  - Two unlinked tokens of one actor, only one in the footprint: fires once, with that token.
  - Two in footprints: `trigger` not called, `whisper` called once with the new key and `{ trap, name }`, and a second unambiguous check afterwards still fires (no latch was set).
  - Two matching, none in a footprint: silent (no whisper).
  - Attack: an unlinked attacker with one scene token, a miss against a toppling-shelf hazard topples it; a hit sets the pending-hit flag with that token's id as `attackerTokenId`.
  - Attack with two matching tokens: no topple, no flag, one whisper. The attack handler passes no `triggers` predicate, because an attacker need not stand in the hazard's footprint (the spec's footprint narrowing applies to the skill-check handler only).
  - Linked token and stale `speaker.token`: unchanged behaviour (existing tests stay green; a stale id fires nothing and whispers nothing).
  - A `hazard` actor as speaker never fires.
- [ ] **Step 2: Run** `npx vitest run tests/hazard-reactions.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.** In `handleHazardSkillCheck`, replace the `scene.tokens.get(...)` read with the helper, passing a `triggers` predicate that is true when the token's footprint classifies as `"trigger"` against any scene hazard token that has a `skillCheckFailed` entry (build it from the existing `footprint`/`classifyTrapMove`/`entriesFor` calls already in the loop; keep the loop itself unchanged). In `handleHazardAttack`, call it with no predicate. On a non-empty `ambiguous`, call `svc.whisper` once with the new lang key naming the hazard and the creature, then return. Add the lang string: one line saying which hazard saw a roll by several identical tokens and that the reaction was skipped.
- [ ] **Step 4: Run** `npx vitest run tests/hazard-reactions.test.mjs tests/trap-combat-hazard-reactions.test.mjs tests/trap-combat-hazard-reactions-2.test.mjs tests/scene-token-for-speaker.test.mjs`, then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#3186): hazard reactions find an unlinked creature's token` (Refs #3186, stays open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, makes a failed skill check by an unlinked token inside a Steam Jet footprint and confirms the reaction fires once; the worker does no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3186, stays open".

## Self-review

- Spec coverage: lookup order (Task 1), both handlers and the GM whisper (Task 2), live-shape tests (both), non-goals respected, architecture impact none.
- Deviation to note: the attack handler passes no footprint predicate, since the attacker's position is irrelevant to an attack on a hazard; ambiguity there whispers.
- Types: `{ token, ambiguous }` is used identically in both tasks; the key name is fixed in Task 2 only.
