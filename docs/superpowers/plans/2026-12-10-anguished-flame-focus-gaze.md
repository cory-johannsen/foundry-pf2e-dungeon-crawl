# Anguished Flame Focus Gaze Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Anguished Flame uses Focus Gaze while its Solar Flare aura is on: the target makes a Fortitude save against the aura (DC 33, basic 2d6 fire, Dazzled until the end of its next turn on a failure); a target already Dazzled by this creature's Solar Flare that fails the save is also Blinded until the end of its next turn.

**Architecture:** One reviewed entry in the aura-linked table (`scripts/npc-aura-linked-abilities.mjs`) run by the existing aura-linked loop (`scripts/dungeon-combat.mjs:~25440`). Three extensions: (1) a `requires` gate (`{ kind: "rollOption", option: "solar-flare" }`) that lets the entry past `parseSaveAbility`'s Requirements refusal and is evaluated for real when offering and executing; (2) a `siblingBasic` opt-in so the sibling aura's BASIC save and its `@Damage` become the descriptor's `basicDamage`; (3) the greater branch reuses #1785's `sameSource` prior state on a Dazzled flagged by #1784's `sourceActorId`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-anguished-flame-focus-gaze-design.md` (#1795; tracker #1773)

**Depends on:** #1784 (condition source flags and `sourceActorOf`/`sourceFamilyOf`, plan `2026-12-10-consume-death.md` Task 1), #1785 (`sameSource` prior state and the aura-slug mapping extension, plan `2026-12-10-shemhazian-focused-gaze.md` Tasks 1-2), #1788 (merged). The dispatcher holds this ticket until #1784 and #1785 merge, so the flag and `sameSource` land once; this plan adds only one mapping slug and the new fields below.

## Global Constraints

- Entry (pinned by `verifiedText` copied from the real compendium item, typos included: "anguished fame", "solar fare" twice, "fery eyes"; the guard keys on that real text): name `Focus Gaze`, save `fortitude`, 1 action, traits concentrate, divine, visual, `siblingSave: true`, `siblingBasic: true`, `siblingName: "solar flare"` (the text says "solar fare", so the name must be explicit, not read from the text), `creatures: ["Anguished Flame"]`, `shape: { rangeFeet: 30 }`, `targetFilter: { requiresSight: true }`, `requires: { kind: "rollOption", option: "solar-flare" }`, `immuneUntil` none (the text states none).
- Outcomes: the save is the aura's (Fortitude DC 33 read from the sibling `Solar Flare` item's inline `@Check[fortitude|dc:33|basic|...]`). Damage: `basicDamage: { formula: "2d6", damageType: "fire" }` read from the sibling's `@Damage[2d6[fire]|...]`, applied as a basic save (`applyBasicSaveDamage`: none on critical success, half on success, full on failure, double on critical failure). Failure and critical failure: Dazzled until the end of the target's next turn (duration token `untilNextTurn`), flagged `sourceFamily: "solarFlare"` with the source's `sourceActorId`. Greater (target already Dazzled by THIS creature's Solar Flare, `priorState: { kind: "condition", slug: "dazzled", taggedBy: "solarFlare", sameSource: true }`): failure and critical failure also apply Blinded until the end of its next turn. Success and critical success apply no condition. Damage and Dazzled still apply on the greater branch (the gaze text adds Blinded to the aura's outcome). That the gaze text omits damage is the specifier's flagged reading ("the save is against solar flare" so the outcome is the aura's), recorded in the entry's `review` text and the PR for the owner.
- Gate: `requires` is true when the creature's roll options contain `solar-flare` (the aura item's `RollOption`, toggleable, default on; `actor.getRollOptions()`); an unreadable option, a missing `getRollOptions`, or a thrown read counts as off (not offered). The same check runs again at execution (the aura can be switched off between offer and use). Entries without `requires` behave exactly as before.
- Left out: nothing in scope is left out. Foundry 14 only. Deployment impact: none. Architecture impact: none expected (no new files; run `update-architecture-docs` if an import edge is added). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Plan-time check: the Anguished Flame's real items** (`packs/generated-creature-art/_source/FibpnXMEJa301Gr1.json`): `Solar Flare` (traits aura, divine, visual; "30 feet. When a creature ends its turn in the aura, it takes @Damage[2d6[fire]|options:area-damage] damage (@Check[fortitude|dc:33|basic|options:area-effect,inflicts:dazzled] save). On a failed save, it also becomes Dazzled until the end of its next turn.", rules `RollOption { option: "solar-flare", toggleable: true, value: true }` and an `Aura` predicated on `solar-flare`); `Focus Gaze` (1 action, no inline check, `Requirements` the aura is active). The roll option is on the aura item and defaults on, so `actor.getRollOptions()` carries `solar-flare` while it is on.
- **A basic sibling is refused today.** `resolveSiblingCheck` returns `{ ok: false, reason: "siblingBasic" }` (`npc-aura-linked-abilities.mjs`, `:569`) and `parseSaveAbility` returns null for any basic check (`npc-ability-parse.mjs:942`, "a damage save -- the breath-weapon/strike code's turf"). The plan adds an entry flag `siblingBasic: true`: `resolveSiblingCheck` then returns `check.basic = true` plus `damage: { formula, damageType }` parsed from the sibling's FIRST `@Damage[...]` (reason `siblingNoDamage` when none, so a missing or unreadable damage line means the ability is not offered, never a guessed value), and `parseSaveAbility` passes the basic refusal only for an entry resolved this way, storing `descriptor.basicDamage`. Every other basic check is still refused.
- **The Requirements refusal.** `gated` (`npc-ability-parse.mjs:945`) passes only for a reviewed override with `requirementsNoted`; the aura-linked table has no such path. The plan adds: the refusal passes when the matched aura-linked entry has a `requires` field, and the descriptor carries `requires` so the offer and execute sites evaluate it. The match is looked up with the already-resolved sibling check's save type (`findAuraLinkedAbility(item, plain, check.type)`).
- **Evaluation sites.** `computeReadyNpcAbilities` (`dungeon-combat.mjs`, loop over `actorActionItems`, right after `parseSaveAbility`) skips an ability whose `requires` does not hold; `executeNpcAbilityCandidate` (`:25396`) re-checks and returns `{ performed: false }` with a GM whisper when it no longer holds. One pure helper `requiresHolds(requires, rollOptions)` in `scripts/aura-linked-save.mjs` serves both.
- **Damage and the existing aura-linked loop.** The loop applies conditions through `applyNpcAbilityDegree` only. The plan adds, in the loop after the save outcome is known and before the block is applied: when `descriptor.basicDamage` is set, roll it as a `DamageRoll` once per target and call `applyBasicSaveDamage(roll, outcome, target)` (`dungeon-combat.mjs:19327`); the card line notes "N damage". The aura's own failed-save Dazzled is tagged by extending #1784's aura-slug mapping with `"solar-flare": "solarFlare"` (the aura item's slug equals the roll option name).
- **Durations.** Dazzled/Blinded "until the end of its next turn" use the existing condition duration token `untilNextTurn` (`applyNpcAbilityDegree`, `endOfTargetsNextTurn`), not a seconds value.

## Review Focus

- Offered with the Solar Flare option on, not with it off (toggle it off through `toggleRollOption` and the ability disappears); an unreadable option counts as off; an entry without `requires` (every other aura-linked entry) is unaffected and still refused when its text has a Requirements block.
- Fresh target: the aura's basic save at DC 33: failure takes 2d6 fire and is Dazzled until the end of its next turn; critical failure takes double and is Dazzled; success takes half and no condition; critical success none.
- Target Dazzled by THIS creature's Solar Flare: failure or critical failure is also Blinded until the end of its next turn; a target Dazzled by a spell or by another creature's Solar Flare takes only the normal outcome; success leaves it unchanged.
- The sibling `Solar Flare` missing, without an inline check, with a non-Fortitude save, or without a `@Damage` line: the ability is not offered.
- A changed compendium text (including a corrected "solar flare" spelling) disables the entry until re-reviewed; a blinded target is not offered (visual).
- A target already immune to fire damage or a defeated mid-ability target does not throw.

---

### Task 1: Gate and basic-sibling support

**Files:**
- Modify: `scripts/aura-linked-save.mjs` (`requiresHolds`), `scripts/npc-aura-linked-abilities.mjs` (`resolveSiblingCheck` honors `siblingBasic`, parses the sibling damage), `scripts/npc-ability-parse.mjs` (the Requirements and basic refusals, `descriptor.requires`, `descriptor.basicDamage`)
- Test: `tests/aura-linked-save.test.mjs` (extend), `tests/npc-aura-linked-abilities.test.mjs` (extend), `tests/npc-ability-parse-aura-requires.test.mjs` (new)

**Interfaces:**
- Produces: `requiresHolds(requires, rollOptions): boolean` (`requires` null -> true; `{ kind: "rollOption", option }` true only when `rollOptions` (Set or array) has `option`; unknown kind -> false); `resolveSiblingCheck` result for a `siblingBasic` entry `{ ok: true, entry, check: { type, dc, basic: true, traits: [], overrideTraits: false, options }, damage: { formula, damageType } }` with new failure reasons `siblingNoDamage`; descriptor fields `requires: object | null`, `basicDamage: { formula, damageType } | null`.

- [ ] **Step 1: Write failing tests:** `requiresHolds` for on, off, null, unknown kind, Set and array; `resolveSiblingCheck` with `siblingBasic` returns the check with `basic: true` and `2d6`/`fire` from the real Solar Flare text, `siblingNoDamage` without a `@Damage`, and still returns `siblingBasic` (refused) for an entry without the flag; `parseSaveAbility(realFocusGazeItem, { siblings })` (a fixture of the Anguished Flame's two items) returns an `auraLinked` descriptor with dc 33, fortitude, `requires`, `basicDamage`, and returns null for a Requirements-bearing item whose entry has no `requires`, and for an item whose text differs by one word.
- [ ] **Step 2: Run** `npx vitest run tests/aura-linked-save.test.mjs tests/npc-aura-linked-abilities.test.mjs tests/npc-ability-parse-aura-requires.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helper, the resolver extension and the parse changes (the entry itself is Task 3; use a test-injected entry here via the existing `auraEntries` parameter).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-ability-parse*.test.mjs tests/npc-aura-linked*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1795: aura-linked requires gate and basic sibling save`.

### Task 2: Executor: gate, basic damage, Solar Flare tag

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeReadyNpcAbilities` and `executeNpcAbilityCandidate` evaluate `requires`; the aura-linked loop applies `basicDamage`; #1784's aura slug mapping gains `"solar-flare": "solarFlare"`), `scripts/npc-aura-linked-abilities.mjs` (export `SOLAR_FLARE_FAMILY = "solarFlare"`)
- Test: `tests/dungeon-combat-aura-linked-requires.test.mjs` (new), `tests/dungeon-combat-condition-source.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 1; #1784's `tagConditionSource`, `sourceActorOf`; #1785's `sameSource` prior state.
- Produces: the executor behavior in Global Constraints; the mapping entry.

- [ ] **Step 1: Write failing tests:** with the option on the ability is in `readySingleTargetAbilities`, with it off it is not; switching it off between offer and execute returns `{ performed: false }` and spends nothing; the loop applies `2d6` as a basic save for each of the four degrees (none / half / full / double) exactly once per target and the damage line appears on the card; a failed aura save of an aura whose slug is `solar-flare` leaves a Dazzled flagged `solarFlare` with the aura source's actor id.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-aura-linked-requires.test.mjs tests/dungeon-combat-condition-source.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the gate calls, the damage step and the mapping entry. `rollOptions` come from `new Set(actor.getRollOptions?.() ?? [])` in a try/catch (a throw -> off).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-aura-linked*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1795: aura-linked gate, basic damage and Solar Flare source tag`.

### Task 3: The Anguished Flame entry

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (the entry), `tests/npc-aura-linked-abilities.test.mjs` (extend), `tests/fixtures/` (the real Focus Gaze and Solar Flare items of the Anguished Flame, copied from the pack source above; pattern `npc-focus-gaze-sibling-items.json`)

**Interfaces:**
- Produces: `{ name: "Focus Gaze", save: "fortitude", siblingSave: true, siblingBasic: true, siblingName: "solar flare", verifiedText: [...], creatures: ["Anguished Flame"], descriptor: { shape: { rangeFeet: 30 }, targetFilter: { requiresSight: true }, requires: { kind: "rollOption", option: "solar-flare" }, priorState: { kind: "condition", slug: "dazzled", taggedBy: SOLAR_FLARE_FAMILY, sameSource: true }, degrees: { criticalSuccess: noEffect(), success: noEffect(), failure: degree([cond("dazzled", null, "untilNextTurn", SOLAR_FLARE_FAMILY)]), criticalFailure: same }, greater: { failure: degree([cond("dazzled", null, "untilNextTurn", SOLAR_FLARE_FAMILY), cond("blinded", null, "untilNextTurn")]) } } }` (`basicDamage` is filled from the sibling at parse time, never hard-coded).

- [ ] **Step 1: Write failing tests:** the real item resolves to the entry through `parseSaveAbility` with DC 33 and `2d6` fire; a one-word change to any verified string (including "solar fare" -> "solar flare") disables it; `auraLinkedAuditRows` lists it with its creature; the greater branch applies Blinded only for a same-source Dazzled (stub conditions flagged by this creature, by another creature, unflagged).
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the entry; the `review` text states the aura-outcome reading (the gaze text omits the damage) for the owner.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1795: Anguished Flame Focus Gaze entry`.

### Task 4: Audit, architecture check and release

**Files:**
- Modify: the audit owner maps and fixtures that list the Anguished Flame row (grep `Focus Gaze` in `tools/audit-prose-long-tail.mjs`, `tools/` save-ability audit, `tests/fixtures/npc-save-ability-audit.json`, `tests/fixtures/npc-prose-long-tail-audit.json`; read the audit tests for the regenerate flags), `module.json`
- Test: the audit tests

- [ ] **Step 1: Write failing tests:** the Anguished Flame row classifies as modeled aura-linked and the aura-linked count rises by one.
- [ ] **Step 2: Run** the audit tests. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate and review the diff (only this row and its counts move; #1773's note lists #1795 done and no aura-linked ticket remains under #1773). Fetch `origin/main` and bump `module.json` past the highest version there.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only targeted tests).
- [ ] **Step 5: Commit** `#1795: Anguished Flame audit row and version bump`. Open the PR with "Refs #1795, stays open"; the ticket moves to `verification` for a live check: an Anguished Flame with the aura on gazes at a PC (Fortitude save vs DC 33, 2d6 fire basic, Dazzled), a second gaze on the Dazzled PC adds Blinded on a failure, and with the aura toggled off the ability is not offered.
