# Whirlwind Spell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus with a charged Spellstrike can use Whirlwind Spell: a melee Strike against every enemy in reach, all at the same multiple attack penalty (which rises once afterwards), with one cast, one slot and one charge, delivering a multi-target spell's effect to every foe hit up to the spell's maximum targets.

**Architecture:** One new `MAGUS_FEATS` entry (`kind: "whirlwind"`, text-pinned with `verifiedText`), a pure `spellMaxTargets(spell, rank)` in `scripts/spellstrike.mjs`, the vocabulary builder and `resolveSpellstrikePick` widened for this kind only (like Spell Swipe, which already makes two Strikes at one penalty), and `executeSpellstrike` extended with a multi-target branch that casts once, makes every Strike at the same `mapIncrement`, then applies the spell outcome per affected foe through the existing `applyAttackSpellOutcome`/`applySaveSpellOutcome`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-whirlwind-spell-design.md`; builds on #1389 (Spellstrike) and its Spell Swipe path.

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `whirlwind-spell`, kind `whirlwind`. Pins, read by the planner in `feats/class/magus/level-20/whirlwind-spell.json` (an `action`-type feat, `actionType` action, **`actions.value` 3**, trait magus): "Your Spellstrike is charged.", "You use Spellstrike, making a melee Strike against each enemy within your reach instead of against one enemy.", "your spell affects all foes you hit, not just the first target, up to the spell's normal maximum targets.", "If you Strike more enemies than the spell could target, choose which foes are affected by the spell.", "Each attack counts toward your multiple attack penalty but doesn't increase your penalty until you've made all your attacks." The worker copies them verbatim. The cost is read through `featActionCost(item)`.
- Offering: charged Spellstrike; a legal spell (`spellstrikeEligibleSpell`, so no area); a **maximum target count of 2 or more** for the cast rank (`spellMaxTargets(spell, rank) >= 2`); at least one enemy within reach of a ready melee Strike (`readyMeleeStrikeActions`); `actionsRemaining >= cost`. A single-target spell, or one whose target text is unreadable, is not offered through this feat. Melee Strikes only. One entry per (weapon, spell) pair, carrying every in-reach enemy as `targetIds` (capped at a worker-chosen constant, 8, in reach order by distance then id). The feat is not offered with a ranged-only Magus.
- `spellMaxTargets(spell, rank) => number | null`: read the spell's target text at the cast rank: `spell.loadVariant?.({ castRank: rank })?.system?.target?.value ?? spell.system.target.value` (a heightened spell's structured `target.value`, e.g. Fear is "1 creature" at rank 1 and "5 creatures" at rank 3, from `heightening.levels`); match `/(?:up to\s+)?(\d+)\s+(?:[\w-]+\s+){0,3}creatures?/i`; unreadable text returns null (not offered); a bare "1 creature" is 1.
- Execution (re-checked at execution; a pick that no longer holds returns `performed: false` and spends nothing): the usage card; **one** `castSpellEntry` (one slot, one charge: `recordSpellstrikeCharge(combat, id, false)` once, restored once on a failed cast, exactly as the single-target path does); one melee Strike per enemy in `targetIds` that is still in reach and alive, each through `rollAndApplyStrikeAtVariant(combat, combatant, target, weaponSlug, mapIncrement)` with the **same** `mapIncrement` read once before the first Strike (Spell Swipe's rule); the Strikes' MAP then rises once for the activity (the existing `applyCandidateToTurnState` behaviour for a Spellstrike, which counts the Strikes made; the worker verifies it rises by one step for the activity, not per Strike, and fixes `lastActionTypeOf`/`applied` if it counts each).
- The spell's targets: every foe whose Strike hit (`SPELLSTRIKE_HIT`), up to `spellMaxTargets`; if more were hit than allowed, the AI chooses the highest-value first (descending by creature level, then by lowest current HP fraction, then id; deterministic, no model call) and a player Magus is prompted to choose which foes are affected (the worker mirrors the existing character prompt used for Spellstrike picks). The spell's attack roll or save is made per affected foe (`applyAttackSpellOutcome` with that foe's Strike outcome, or `applySaveSpellOutcome` with its own save), exactly as the existing single-target branch does for one foe; foes hit but not chosen get only their Strike damage; foes missed get nothing from the spell.
- Display: the card lists every foe struck with its outcome, which were affected by the spell and which were left out.
- Left out: area spells and Expansive Spellstrike's placement.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2241, stays open"; the ticket goes to `verification` after merge. `magusAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's Spellstrike readers. Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 3`, traits magus | prepared feat item; `findMagusFeat` matches slug and `verifiedText` |
| spell target text | `system.target.value` a string ("1 creature"); heightening `system.heightening.levels["3"].target.value` ("5 creatures") for fixed heightening | prepared spell: `system.target.value` at the spell's own rank; the module's cast rank is `candidate.spellRank`/`effectiveSpellRank`; `spell.loadVariant({ castRank })` yields the heightened spell (to be confirmed live) |
| area | `system.area` null or `{ type, value }` | `spellstrikeEligibleSpell` already rejects any `type`/`value` |
| enemies in reach | n/a | `spellstrikeFoes(combat, combatant)` / `inReachOf(squares)` with `o.id`, `o.distanceSquares`, `o.hasLineOfSight`; `strikeEntries` iterates them |
| MAP | n/a | `getAgentTurnState(combat, id).mapIncrement` Number, the same value passed to every Strike here |
| the Strike outcome | n/a | strings `"criticalSuccess"`, `"success"`, `"failure"`, `"criticalFailure"`; `SPELLSTRIKE_HIT` is a Set of the hit ones |
| the charge | n/a | `recordSpellstrikeCharge(combat, id, boolean)`; `isSpellstrikeCharged(combat, id)` |

Type branches: single-target vs "up to N creatures" vs unreadable vs area spell; heightened vs base target text (rank 1 vs 3); fewer, equal and more foes hit than the maximum; attack-roll spells vs save spells; AI vs player Magus; a Strike that kills a foe before the spell. Each is in the tests, with the heightened and base target text both present.

## Review Focus

- A single-target spell, an unreadable target text and an area spell are never offered (Task 1).
- Exactly one slot and one charge are spent however many foes are struck; a failed cast restores the charge once (Task 2).
- Every Strike uses the same MAP and the penalty rises once afterwards (Task 2).
- With more foes hit than the maximum, exactly the maximum are affected, the chosen ones (Task 2).
- A foe missed is never affected by the spell; a foe hit but not chosen still takes its Strike damage (Task 2).

## Planner findings

- **Spell Swipe is the precedent:** `executeSpellstrike` already makes two Strikes at one `mapIncrement` and a single-target spell "affects the first foe the Strike hit"; Whirlwind generalises the target list to N and applies the spell per chosen foe.
- **Max targets must be read at the cast rank,** not the base rank: heightened spells change `target.value` through `heightening.levels` (Fear: 1 creature, 5 creatures at rank 3).
- **`spellstrikeEligibleSpell` already rejects every spell with an area,** so the spec's "nothing with an area" costs nothing; `time` must be 1 or 2 actions and the spell needs an attack or a save.
- **The existing single-target executor** applies the cast result to `chosen.target` only; the multi-target branch runs its per-foe application loop N times but casts once.

---

### Task 1: The entry and the offering

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` entry, `spellMaxTargets`), `scripts/dungeon-combat.mjs` (vocabulary branch ~11494 and `strikeEntries`, `resolveSpellstrikePick`, the kind lists)
- Test: `tests/spellstrike.test.mjs` and the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `spellMaxTargets(spell, rank) => number | null`; vocabulary entries `spellstrike:whirlwind-spell:<weapon>:<spell>-r<rank>` carrying `targetIds` (all in-reach enemies).

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print for a Magus's heightened multi-target spell (Fear at rank 1 and rank 3) `spell.system.target.value` and `spell.loadVariant?.({ castRank: 3 })?.system?.target?.value`; record on the ticket and adjust `spellMaxTargets` to whichever form is live.
- [ ] **Step 2: Write the failing tests:** the table has the entry with the five pins and a drifted text disables it; `spellMaxTargets` is 1 for "1 creature", 5 for "5 creatures" and "up to 5 creatures", null for "" and for an unparsable string, 2 for "2 willing creatures"; a charged Magus with a Fear spell cast at rank 3 and three enemies in reach is offered the entry at cost 3 (from the item) with all three in `targetIds`; not offered for a single-target spell, an unreadable target text, no enemy in reach, an uncharged Spellstrike, a ranged-only Magus or too few actions; other kinds unchanged. Fixtures carry the base-rank and heightened target text (`system.target.value` and the loadVariant shape).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2241): Whirlwind Spell entry and offering`.

---

### Task 2: The multi-target Spellstrike, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeSpellstrike` whirlwind branch, `chooseWhirlwindTargets`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-whirlwind-spell.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `chooseWhirlwindTargets(hitFoes, max, { isPlayer, prompt }) => Promise<combatant[]>` (all hit foes when there are no more than `max`, else the highest-value `max` for the AI or the player's choice); the whirlwind branch of `executeSpellstrike` (same return shape: `{ performed, attacks, strikeRecords, results, gmNote, spellstrike }`, with `attacks` the number of Strikes made).

- [ ] **Step 1: Write the failing tests:** three enemies in reach, three Strikes at one `mapIncrement` (assert each `rollAndApplyStrikeAtVariant` call received the same value) and the turn's MAP rises one step afterwards; exactly one `castSpellEntry` call, one slot spent, the charge recorded false once; a failed cast restores the charge once and makes no Strike; three foes hit and a max of 2 affects two (the two highest-value by level, then lowest HP fraction, then id) and the third takes only its Strike damage; fewer hits than the max affects all hit; a missed foe is not affected; a save spell makes each affected foe's own save; an attack-roll spell uses each foe's own Strike outcome; a player Magus is prompted when hits exceed the max; a foe defeated by its own Strike is skipped for the spell; the card lists struck, affected and left-out foes; every other kind's behaviour is unchanged. Fixtures use live-shaped combatants and the heightened target text.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spellstrike.test.mjs tests/dungeon-combat-whirlwind-spell.test.mjs` plus the Spell Swipe and Double Spellstrike tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2241): Whirlwind Spell (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2241, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a level 20 Magus with a charged Spellstrike and Fear prepared at 3rd rank, three enemies in reach: Whirlwind Spell makes three Strikes at one penalty, one slot and the charge are spent once, and Fear's save is made by each foe hit (up to five).
- **Owner-review points:** (1) the foe choice when more are hit than allowed is highest-value-first (level, then lowest HP fraction); (2) spells with an area or a single target are not offered through this feat.
