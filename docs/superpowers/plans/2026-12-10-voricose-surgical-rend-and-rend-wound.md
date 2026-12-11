# Voricose Surgical Rend and No Wound Die on Rend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Stolen Fate Voricose uses Surgical Rend as Rend with its claw plus the wound; the module's wound hook no longer doubles the die on a Strike by an attacker whose own rule already adds it, and no longer adds a die to Rend's own damage card.

**Architecture:** (1) A second `rend` entry in `NPC_STRIKE_OVERRIDES` (`scripts/npc-strike-shapes.mjs`, beside the Interlocutor's) pinned by the Voricose's own text. (2) `handleDamageRollForWound` (`scripts/dungeon-combat.mjs`) skips a card whose attacker carries a `DamageDice` rule predicated on `target:effect:surgical-rend`, via a pure helper in `scripts/surgical-wound.mjs`. (3) `executeRend` marks its damage card with the roll option `pf2edc:rend`, and the hook skips any card carrying it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-voricose-surgical-rend-and-rend-wound-design.md` (#2049; builds on #1763)

## Global Constraints

- Voricose entry: name `Surgical Rend`, shape `rend`, `limb: "claw"`, `wound: { effectName: "Effect: Surgical Rend", excludedTraits: ["undead","construct","ooze","plant","fungus","elemental","incorporeal"] }` (the same list as the Interlocutor's, unchanged; reuse `SURGICAL_WOUND_EXCLUDED_TRAITS` values).
- The entry's `text` is the Voricose's own description, plain text: `This functions as the Rend ability, dealing claw damage. In addition, if the target is a living creature with organs and muscle, the interlocutor opens a precise wound. Until the creature is restored to its maximum Hit Points, thus closing the wound, Strikes against the creature deal 1d6 extra precision damage.` It must not match the Interlocutor's item (that text says "claw Strike damage" and "an additional 1d6"), and the Interlocutor's text must not match it. Read both through `findStrikeOverride`, which compares by `raw.includes(o.text)` after the module's own `plainText`; the worker copies the exact plain text from the real item (the slice fixture's `Voricose` row, `tests/fixtures/npc-self-ability-slice.json`).
- Skip rule: a damage card whose attacking actor owns an item with a rule `{ key: "DamageDice", predicate: [... "target:effect:surgical-rend" ...] }` gets no module follow-up (that rule already added the die to the Strike's roll; a critical hit doubles precision on both paths alike). Every other attacker still gets the follow-up. The check is generic, not Voricose-specific.
- Rend card: the card `executeRend` creates carries the roll option `pf2edc:rend`; the hook skips any card carrying it, wounded target or not. Rend's own wound (the effect) still lands.
- Foundry 14 only. Architecture impact: none. Runtime change to a damage hook and a table in module code: the worker bumps `module.json` (fetch first, never reuse a number).
- **Deployment impact (world reload):** the change ships in module `scripts/`, which Foundry loads at world load, and the hook runs on the active GM's client. After the update the GM's browser must reload the world (F5 on the GM client; a world restart if the module-update flow requires it, as with any module change). No new hook is registered (`createChatMessage` is already wired at `scripts/module.mjs:1406`), so no new `module.json` declarations.

## Planner decisions and findings

- **Rend card marker, two layers.** PF2e's `strike.damage(params)` forwards `params.options` into the roll's option set, which lands in `message.flags.pf2e.context.options`. `rollStrikeDamage` (`scripts/strike-damage.mjs`, no imports, `{ target, outcome, createMessage }`) gains an optional `options` array (default none; existing callers unchanged), `args = { target, createMessage, ...(options?.length ? { options } : {}) }`. `executeRend` passes `options: ["pf2edc:rend"]`. Task 3 starts with a live confirmation (foundry-rest, read-only: roll one NPC strike damage with the option and read the created message's `flags.pf2e.context.options`; the worker may instead check the system source `StrikeData` damage parameters). If the option does NOT reach the context, the fallback is an in-memory marker in `surgical-wound.mjs`: `markRendDamage(attackerActorId, targetTokenId)` set before the roll and cleared in `finally`; the hook skips a card whose actor and target match a live marker (`isRendMarked`). Everything else in the plan is the same for either mechanism: the hook asks one pure function `isRendCard(message, markers)`.
- **Attacker lookup in the hook.** The card's attacker is `message.flags.pf2e.origin?.actor` (a UUID, read through `fromUuidSync`) else `game.actors.get(message.flags.pf2e.context?.actor)` else `message.speaker.actor`; unresolved attacker means no skip (fail open: the wound die is the rule, never silently lost).
- **Existing helper layout.** `handleDamageRollForWound` already runs `parseDamageCard` then `woundFollowUp`; both skips are checked before `woundFollowUp` and before the handled-message set is written, so a skipped card is not recorded.
- **Existing test that assumes one entry per name.** `tests/npc-strike-long-tail-coverage.test.mjs` `APPROVED`/"has one override entry per approved ability" compares sorted names; with two `Surgical Rend` entries the worker changes that assertion to a count map (`{ "Surgical Rend": 2, ... }`) rather than weakening it.

## Review Focus

- The Voricose's real item matches its own entry; the Interlocutor's real item matches the Interlocutor's entry and not the Voricose's, and vice versa; a one-word change to either disables only that entry.
- A Voricose Strike (card with the Voricose as attacker, rule present) against a wounded target: no module follow-up; the same card by an attacker without the rule: one 1d6 follow-up (2d6 on a critical); an attacker whose rule is not predicated on `target:effect:surgical-rend` (another DamageDice rule) still gets it.
- A Rend damage card on a wounded target: no follow-up; a Strike card on the same target: follow-up; Rend still applies the wound to an unwounded living target and a wounded target is not double-wounded.
- An unresolvable attacker and a card with no `options` array do not throw and fall back to the existing behavior.
- Undead, construct, ooze, plant, fungus, elemental and incorporeal targets are not wounded by the Voricose either.

---

### Task 1: Voricose entry

**Files:**
- Modify: `scripts/npc-strike-shapes.mjs` (add the entry after the Interlocutor's, `NPC_STRIKE_OVERRIDES`), `tests/npc-strike-long-tail-coverage.test.mjs` (count map, `APPROVED` unchanged), `tests/fixtures/npc-strike-long-tail-overrides.json` (add the Voricose item), `tools/npc-self-audit.mjs` (group J note), `tests/fixtures/npc-self-ability-audit.json` (regenerated)
- Test: `tests/dungeon-combat-surgical-rend.test.mjs` (extend), `tests/npc-strike-long-tail-coverage.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

**Interfaces:**
- Produces: a second `NPC_STRIKE_OVERRIDES` entry `{ name: "Surgical Rend", text, review, descriptor: { shape: "rend", params: { limb: "claw", wound } } }`; `findStrikeOverride(voricoseItem)` returns it and `findStrikeOverride(interlocutorItem)` returns the Interlocutor's.

- [ ] **Step 1: Write failing tests:** in `tests/dungeon-combat-surgical-rend.test.mjs`, `it("the Voricose's item matches its own entry, limb claw", ...)` and `it("the two Surgical Rend items do not match each other's entry", ...)` using the real Voricose text (from the slice fixture) and the Interlocutor's `SURGICAL` constant; `it("a Voricose Surgical Rend wounds a living target and not an undead one", ...)` through the existing execution harness of that file with the Voricose text; the long-tail coverage test expects two `Surgical Rend` entries.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-surgical-rend.test.mjs tests/npc-strike-long-tail-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the entry (`review`: "Monster Core 2, Stolen Fate Voricose: Rend with the claw, same wound as the Interlocutor's; excluded-trait list approved on #1763"), add the real Voricose item to the long-tail overrides fixture, update the coverage assertion to a count map.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Audit.** Move the Voricose's `Surgical Rend` row in group J of `tools/npc-self-audit.mjs` from unmodeled to modeled (update the group note that #1763 wrote), regenerate (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`), review that only that row moves, then run `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `#2049: Voricose Surgical Rend entry`.

### Task 2: No double die for an attacker with its own rule

**Files:**
- Modify: `scripts/surgical-wound.mjs` (`attackerAddsWoundDie`), `scripts/dungeon-combat.mjs` (`handleDamageRollForWound`)
- Test: `tests/surgical-wound.test.mjs` (extend), `tests/surgical-wound-damage.test.mjs` (extend)

**Interfaces:**
- Produces: `attackerAddsWoundDie(actor): boolean` in `scripts/surgical-wound.mjs`, true when any of `actor.items` has a `system.rules` entry with `key === "DamageDice"` whose `predicate` (flat or nested in `and`/`or`/`not` arrays) contains the string `target:effect:surgical-rend`; false for a missing actor or malformed rules. `handleDamageRollForWound` resolves the attacker (see Planner decisions) and returns before `woundFollowUp` when `attackerAddsWoundDie(attacker)`.

- [ ] **Step 1: Write failing tests:** `attackerAddsWoundDie` for an actor with the rule, with a different DamageDice predicate, with a non-DamageDice rule carrying the string, with no items, with `null`; in the damage-hook test, a wounded target and a card whose attacker has the rule gets no `applyDamage` follow-up, the same card with an attacker without the rule gets exactly one, and an unresolvable attacker gets one (fail open).
- [ ] **Step 2: Run** `npx vitest run tests/surgical-wound.test.mjs tests/surgical-wound-damage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helper and the hook change.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2049: skip the wound follow-up when the attacker's own rule adds the die`.

### Task 3: No wound die on Rend

**Files:**
- Modify: `scripts/strike-damage.mjs` (`options`), `scripts/surgical-wound.mjs` (`REND_ROLL_OPTION = "pf2edc:rend"`, `isRendCard(message)`; plus `markRendDamage`/`isRendMarked` only if the live check shows the option does not reach the context), `scripts/dungeon-combat.mjs` (`executeRend` passes the option; the hook skips a Rend card), `module.json`, `docs/architecture.md` untouched (none)
- Test: `tests/strike-damage.test.mjs` (extend or new), `tests/surgical-wound-damage.test.mjs`, `tests/dungeon-combat-surgical-rend.test.mjs`

**Interfaces:**
- Consumes: Task 2's hook shape.
- Produces: `rollStrikeDamage(strike, { target, outcome, createMessage, options })` passing `options` through to `strike.damage`/`strike.critical` only when non-empty; `isRendCard(message): boolean` true when `message.flags.pf2e.context.options` includes `"pf2edc:rend"`.

- [ ] **Step 1: Live check (before code):** confirm `options` passed to `strike.damage({ target, createMessage: true, options: ["pf2edc:rend"] })` appears in `message.flags.pf2e.context.options` (read-only against the live world through the `foundry-rest` skill, or read pf2e 8.7.2's `StrikeData` damage params in the installed system). Record the result in the PR body. If it does not, implement the in-memory marker fallback from Planner decisions instead of the roll option.
- [ ] **Step 2: Write failing tests:** `rollStrikeDamage` forwards `options` only when given and keeps the 3-key args shape otherwise (the #1284 behavior: never forwards `outcome`); `executeRend` calls the strike with `options: ["pf2edc:rend"]`; in the hook test a Rend-marked card against a wounded target gets no follow-up while an unmarked Strike card on the same target does; Rend on an unwounded living target still creates the wound effect.
- [ ] **Step 3: Run** `npx vitest run tests/strike-damage.test.mjs tests/surgical-wound-damage.test.mjs tests/dungeon-combat-surgical-rend.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the option, the helper, the executor change and the hook skip (checked before `woundFollowUp`).
- [ ] **Step 5: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-strike*.test.mjs tests/flurry-of-blows*.test.mjs tests/defensive-advance*.test.mjs` (the other `rollStrikeDamage` callers). Expected: PASS.
- [ ] **Step 6: Release.** Fetch `origin/main` and bump `module.json` past the highest version there; run the full suite once (`npx vitest run`, expected PASS; later rebases run only targeted tests); open the PR with "Refs #2049, stays open". After merge the ticket moves to `verification` for a live check on the GM client after a world reload: a Voricose Surgical Rend on a living target wounds it, then a Voricose Strike and a player Strike on that target add one die each, and a second Rend adds none.
- [ ] **Step 7: Commit** `#2049: Rend damage cards get no wound die (v<new version>)`.
