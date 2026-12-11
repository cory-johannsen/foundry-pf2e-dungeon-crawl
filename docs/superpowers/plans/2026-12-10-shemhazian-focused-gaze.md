# Shemhazian Focused Gaze Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Hatched Shemhazian (DC 31), Shemhazian (DC 35) and The Inkmaster (DC 35) use Focused Gaze: a creature they can see within 30 ft (a non-demon, or for the Inkmaster a non-evil one) that is not already Slowed by their own Paralyzing Gaze saves against that aura (DC from the sibling aura item); one already Slowed by it makes a Fortitude save at the entry's DC and a failure or critical failure makes it Paralyzed for 1 round. A given creature is a target once per round per user.

**Architecture:** Three entries in the aura-linked table (`scripts/npc-aura-linked-abilities.mjs`) run by the existing aura-linked loop in `scripts/dungeon-combat.mjs` (`:25440-25560`). Three small extensions: a `baseSave` descriptor field (the not-affected branch saves against a sibling aura's type and DC while the affected branch uses the item's own inline Fortitude check), a creature-scoped prior state (`sameSource`, reading #1784's `sourceActorId` flag), and an `oncePerRoundPerTarget` guard on #1672's ability-memory store.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-shemhazian-focused-gaze-design.md` (#1785; tracker #1773)

**Depends on:** #1784 (`sourceActorId`/`sourceFamily` condition flags and the `sourceActorOf`/`sourceFamilyOf` readers, `docs/superpowers/plans/2026-12-10-consume-death.md` Task 1), #1672 (`getAbilityMemory`/`setAbilityMemory`, `docs/superpowers/plans/2026-12-10-stitch-skin-use-memory.md` Task 1) and #1788 (sibling-aura DC lookup, merged). Plan after #1784 so the flag lands once: this plan never re-adds the flag helpers, it only extends #1784's aura-condition tagging with one more aura slug. The dispatcher holds this ticket until #1784 and #1672 merge.

## Global Constraints

- Entries (each pinned by `verifiedText`; copy the strings from the real compendium items, not the prose-audit excerpts): Hatched Shemhazian (inline `@Check[fortitude|dc:31|options:inflicts:paralyzed]`), Shemhazian (`dc:35`, "non-demon", capital-S "Slowed" link label), Inkmaster (`dc:35`, "non-evil", lower-case "slowed" link label, plain text "slowed by the shemhazian's paralyzing gaze"). Common: name `Focused Gaze`, save `fortitude`, 1 action, traits concentrate, divine, incapacitation, visual, range 30 ft (`shape: { rangeFeet: 30 }`), `targetFilter: { requiresSight: true, excludeTraits: ["demon"] }` (Inkmaster `["evil"]`), `creatures` set explicitly (`["Hatched Shemhazian"]`, `["Shemhazian"]`, `["The Inkmaster"]`).
- Branches: not Slowed by this creature's Paralyzing Gaze: the target saves against the sibling aura `Paralyzing Gaze` (`baseSave: { siblingName: "paralyzing gaze" }`, type and DC read from that item's inline `@Check`), failure -> Slowed 1 for 1 round, critical failure -> Paralyzed for 1 round, success and critical success -> nothing. Slowed by this creature's gaze: Fortitude save at the entry's own DC with the roll option `inflicts:paralyzed`, failure or critical failure -> Paralyzed for 1 round, success and critical success -> nothing. Both saves carry the ability's incapacitation trait (higher-level targets move one degree up as the existing save code already does).
- "By the gaze" = a Slowed condition carrying `sourceFamily: "paralyzingGaze"` and `sourceActorId` equal to this creature's actor id (#1784's flags). A Slowed from another source, or from another creature's Paralyzing Gaze, takes the first branch. The flag is set wherever the gaze applies Slowed: this ability (`cond("slowed", 1, 6, "paralyzingGaze")`) and the Paralyzing Gaze aura's own failed save (Task 1 extends #1784's aura-slug mapping with `"paralyzing-gaze": "paralyzingGaze"`; Paralyzing Gaze auras on other creatures are tagged the same way and are harmless).
- Once per round per target: memory key `focusedGaze:<targetCombatantId>` on the user, value the combat round it was last used; a target whose value equals the current round is not offered and is refused at execution; the next round allows it again. Stored only after a save was actually rolled.
- Left out: Bythos's Focused Gaze (no second save; stays in #1773). The `evil` filter is the literal trait: a remaster creature carrying `unholy` but not `evil` counts as non-evil; whether `unholy` should also be excluded is an owner question recorded in the entry's `review` text and the PR.
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (no new files; if an import edge is added run `update-architecture-docs`). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Plan-time check: the `evil` trait is present on the legacy creatures.** The Inkmaster's own pack item (`packs/generated-creature-art/_source/KRfqyUqi8oGS9jIZ.json`) carries `traits.value: ["chaotic","demon","evil","fiend","unholy"]`, and its Paralyzing Gaze aura is "A non-evil creature that ends its turn in the aura". `npcAbilityExcludesTarget` (`npc-ability-parse.mjs:1160`) already honors `targetFilter.excludeTraits` against `actor.traits`/`system.traits.value`, so the filter needs no new code. Remaster creatures use `unholy` instead and lack `evil` (see Global Constraints).
- **The existing prior-state tag is family-wide, not creature-scoped.** `evaluatePriorState` (`aura-linked-save.mjs:48`) with `taggedBy` matches any condition flagged with the family (Petrifying Gaze). Task 2 adds an optional `sameSource: true` that also requires `sourceActorOf(condition) === source.actor.id` (#1784's reader); entries without it behave as before.
- **The inline check is the second branch's, the aura's is the first's.** `parseSaveAbility` (`npc-ability-parse.mjs:927`) reads `checks[0]` from the item's own inline `@Check` (the Fortitude DC 31/35, `options:inflicts:paralyzed`), and `resolveSiblingCheck` runs only when there is no inline check (#1788). The plan keeps both: the inline check stays the descriptor's `save`/`dc` (the affected branch) and a new reviewed field `baseSave` is resolved at parse time from the sibling aura with the same `parseCheck` (returns `{ type, dc, options }`), stored on the descriptor as `baseSave: { type, dc, options }`. An unresolvable sibling (missing, no DC, not a Fortitude save) makes the whole ability not offered (never a guessed DC), as #1788 does.
- **The executor swaps the save per branch.** The aura-linked loop reads `priorAffected`, builds `saveDescriptor` (`:25483`), and rolls `rollNpcAbilitySaveDetailed(combatant, target, item, saveDescriptor)`. With `descriptor.baseSave` and `!priorAffected`, `saveDescriptor` becomes `{ ...descriptor, save: baseSave.type, dc: baseSave.dc, rollOptions: baseSave.options }`; affected keeps the descriptor's own (inline) values. `pickBlock` already returns `greater.failure` for a critical failure when no `greater.criticalFailure` exists.
- **Round memory, not the per-turn guard.** `oncePerTurnPerTarget` (Focus Beauty) is keyed on the user's per-turn state; the spec names a per-round memory from #1672's store. Both offer filtering (`dungeon-combat.mjs:3496`, the `immuneIds` filter) and execution (`:25406`) get one more check, `oncePerRoundPerTarget`, read through a pure helper so the two sites agree.

## Review Focus

- A target not Slowed saves against the aura at the aura's DC: failure Slowed 1 (flagged, 1 round), critical failure Paralyzed 1 round; the Hatched Shemhazian uses DC 31 and the Shemhazian and Inkmaster 35 for the Fortitude branch.
- A target Slowed by THIS creature (flagged) makes the Fortitude save with `inflicts:paralyzed`; failure or critical failure -> Paralyzed 1 round; success leaves it unaffected.
- A target Slowed by a spell, a different creature, or another creature's Paralyzing Gaze takes the first branch (and ends at Slowed no higher than the one it has).
- A demon (the Inkmaster: an evil creature) is not offered; a non-demon is; a blinded target is not offered (visual).
- The same target twice in one round is refused (and the action not spent); the next round it is allowed; a different target in the same round is allowed.
- A changed compendium text disables only that entry; an aura sibling missing or without a DC means the ability is not offered; the aura's failed save leaves a flagged Slowed so a following Focused Gaze takes the Paralyzed branch.

---

### Task 1: Tag the Paralyzing Gaze aura's Slowed

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the aura-save condition path #1784 Task 1 tagged: extend its slug-to-family mapping), `scripts/npc-aura-linked-abilities.mjs` (export `PARALYZING_GAZE_FAMILY = "paralyzingGaze"`)
- Test: `tests/dungeon-combat-condition-source.test.mjs` (extend #1784's file)

**Interfaces:**
- Consumes: #1784's `tagConditionSource(item, sourceFamily, sourceActorId)`, `sourceActorOf`, `sourceFamilyOf`, and its aura slug mapping (`"death-stealing-gaze": "deathStealingGaze"`).
- Produces: the mapping gains `"paralyzing-gaze": PARALYZING_GAZE_FAMILY`.

- [ ] **Step 1: Write failing tests:** a failed aura save of an aura whose item slug is `paralyzing-gaze` leaves a Slowed flagged `sourceFamily: "paralyzingGaze"` with the aura source's actor id; a critical failure's Paralyzed is flagged too (harmless) or not, matching how #1784 handles non-Drained conditions (one assertion that Slowed is flagged); an aura of another slug is unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-condition-source.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the mapping entry.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-aura*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1785: tag Paralyzing Gaze's Slowed with its source creature`.

### Task 2: `baseSave`, `sameSource` and `oncePerRoundPerTarget`

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`evaluatePriorState` `sameSource`; pure `roundGuard(memory, round)`), `scripts/npc-aura-linked-abilities.mjs` (`resolveBaseSave(entry, siblings, { parseCheck })`), `scripts/npc-ability-parse.mjs` (parse-time resolution into `descriptor.baseSave`, not offered when unresolvable), `scripts/dungeon-combat.mjs` (executor branch swap, offer filter and execution refusal, memory write)
- Test: `tests/aura-linked-save.test.mjs` (extend), `tests/npc-aura-linked-abilities.test.mjs` (extend), `tests/dungeon-combat-aura-linked-focused-gaze.test.mjs` (new)

**Interfaces:**
- Consumes: #1784's `sourceActorOf`/`sourceFamilyOf`; #1672's `getAbilityMemory(combat, combatantId, key)` / `setAbilityMemory(combat, combatantId, key, value)`.
- Produces: `evaluatePriorState` accepting `priorState: { kind: "condition", slug, taggedBy, sameSource: true }` (true only when a condition of that slug has the family flag AND its `sourceActorId` equals `source.actor.id`); `resolveBaseSave(entry, siblings, { parseCheck }): { type, dc, options } | null`; `roundGuard(lastRound, currentRound): { allowed: boolean }` (disallowed when the numbers are equal; allowed when `lastRound` is null/undefined); descriptor fields `baseSave: { type, dc, options } | null` and `oncePerRoundPerTarget: boolean`.

- [ ] **Step 1: Write failing tests:** `evaluatePriorState` with `sameSource` true for own flagged Slowed, false for the same family flagged by another actor, false for an unflagged Slowed, unchanged for entries without `sameSource`; `resolveBaseSave` returns the sibling's type/DC/options and null for missing sibling, missing DC, or mismatched save type; `roundGuard` cases; the executor rolls the aura save (type/DC from `baseSave`) for a not-affected target and the inline Fortitude with `inflicts:paralyzed` for an affected one (stub `rollNpcAbilitySaveDetailed` records the descriptor it was given); a second use against the same target in one round is refused with the action unspent and allowed next round; the memory is written only after a save rolled.
- [ ] **Step 2: Run** `npx vitest run tests/aura-linked-save.test.mjs tests/npc-aura-linked-abilities.test.mjs tests/dungeon-combat-aura-linked-focused-gaze.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the pieces. An entry without `baseSave`, `sameSource` or `oncePerRoundPerTarget` behaves exactly as before.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-aura-linked*.test.mjs tests/dungeon-combat-aura-linked*.test.mjs tests/npc-ability-parse*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1785: aura-linked base save, same-source prior state and round guard`.

### Task 3: The three Focused Gaze entries

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (three entries), `tests/npc-aura-linked-abilities.test.mjs` (extend), `tests/fixtures/` (the real Focused Gaze and Paralyzing Gaze items of the Hatched Shemhazian, Shemhazian and Inkmaster; the sibling-items fixture `npc-focus-gaze-sibling-items.json` is the pattern)

**Interfaces:**
- Produces, per entry: `{ name: "Focused Gaze", save: "fortitude", verifiedText: [...], creatures, descriptor: { shape: { rangeFeet: 30 }, targetFilter: { requiresSight: true, excludeTraits: [...] }, baseSave: { siblingName: "paralyzing gaze" }, priorState: { kind: "condition", slug: "slowed", taggedBy: PARALYZING_GAZE_FAMILY, sameSource: true }, oncePerRoundPerTarget: true, degrees: failures(degree([cond("slowed", 1, 6, PARALYZING_GAZE_FAMILY)]), degree([cond("paralyzed", null, 6)])), greater: { failure: degree([cond("paralyzed", null, 6)]) } } }`.

- [ ] **Step 1: Write failing tests:** each real item resolves to its own entry (DC 31, 35, 35) with the aura's DC as `baseSave`; a one-word change to any verified string disables only that entry; the Inkmaster's filter excludes an `evil` creature and not a `demon` one that lacks `evil`, the Shemhazians' the reverse; `auraLinkedAuditRows` lists the three with their creatures.
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the entries; the `review` text names the non-evil reading (`unholy` not excluded; owner question).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1785: Focused Gaze entries`.

### Task 4: Audit, architecture check and release

**Files:**
- Modify: `tools/audit-prose-long-tail.mjs` and `tools/` save-ability audit owner map (the three `Focused Gaze` rows leave #1785; Bythos stays #1773), `tests/fixtures/npc-save-ability-audit.json`, `tests/fixtures/npc-prose-long-tail-audit.json` (regenerate; read the audit tests for the update flags), `module.json`
- Test: the audit tests

- [ ] **Step 1: Write failing tests:** the three rows classify as modeled aura-linked and the aura-linked count rises by three.
- [ ] **Step 2: Run** the audit tests. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate and review the diff (only these rows and counts move; #1773's note lists #1785 done and #1795 remaining). Fetch `origin/main` and bump `module.json` past the highest version there.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only targeted tests).
- [ ] **Step 5: Commit** `#1785: Focused Gaze audit rows and version bump`. Open the PR with "Refs #1785, stays open"; the ticket moves to `verification` for a live check: a Shemhazian Focused Gazes a PC (Slowed 1), a second use the same round is refused, the next round the PC makes the Fortitude save and is Paralyzed on a failure, and a demon is never offered.
