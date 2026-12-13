# Split Spellstrike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus holding two melee weapons (one per hand) with a charged Spellstrike can use Split Spellstrike: two melee Strikes, each with a different weapon against a different creature, the multiple attack penalty rising normally after each, with one cast, one slot and one charge, delivering a multi-target spell's effect to each foe a Strike hits.

**Architecture:** One new `MAGUS_FEATS` entry (`kind: "split"`, text-pinned with `verifiedText`), the existing Spell Swipe two-Strike executor path generalised for two different weapons and a rising penalty, `twinFeintStrikePair(actor)` (`scripts/dungeon-combat.mjs` ~12018) as the two-weapons-in-two-hands reader, and `spellMaxTargets(spell, rank)` from #2241's plan.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-split-spellstrike-design.md`; builds on #1389 (Spellstrike, Spell Swipe) and #2241 (`docs/superpowers/plans/2026-12-13-whirlwind-spell.md`).

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `split-spellstrike`, kind `split`. Pins, read by the planner in `feats/class/magus/level-10/split-spellstrike.json` (an `action`-type feat, `actionType` action, **`actions.value` 2**, trait magus): "You're wielding two melee weapons, each in a different hand, and your Spellstrike is charged.", "Make a Spellstrike with a spell that can target at least 2 creatures or that has an area.", "each must be made with a different weapon and target a different creature.", "Increase your multiple attack penalty normally after each Strike rather than increasing it for Spellstrike as a whole." The worker copies them verbatim. The cost is read through `featActionCost(item)`.
- Offering: charged Spellstrike; two ready melee Strikes from `twinFeintStrikePair(actor)` (two distinct held weapon items, each `equipped.carryType === "held"` and `handsHeld === 1`, so necessarily different hands: a live actor identifies a held weapon through `item.system.equipped { carryType, handsHeld }`, not a hand name; the worker confirms live); a legal spell (`spellstrikeEligibleSpell`, so no area) with `spellMaxTargets(spell, rank) >= 2`; at least two distinct enemies each within reach of at least one of the two weapons, and an assignment of the two weapons to two different enemies that both reach (weapon A to enemy X and weapon B to enemy Y with X != Y); `actionsRemaining >= cost`. Not offered otherwise. One entry per (spell, assignment) up to a small cap (4), ordered by enemy distance then id.
- `spellMaxTargets` is #2241's helper (`scripts/spellstrike.mjs`, `(spell, rank) => number | null`, read at the cast rank, null when unreadable). **If #2241 has not landed, this plan's Task 1 creates it with exactly #2241's interface** and #2241 imports it; the dispatcher should land #2241 first.
- Execution (re-checked at execution; a pick that no longer holds returns `performed: false` and spends nothing): the usage card; **one** `castSpellEntry` (one slot, one charge: `recordSpellstrikeCharge(combat, id, false)` once, restored once on a failed cast); the first Strike with weapon A against enemy X at the turn's current `mapIncrement`, the second with weapon B against enemy Y at the **next** MAP step (`mapIncrement + 1`, "increase your multiple attack penalty normally after each Strike"), and the turn's MAP ends two steps higher, not one (unlike Spell Swipe and Whirlwind Spell, which hold one penalty; the worker adjusts `applyCandidateToTurnState`/`lastActionTypeOf` so a `split` Spellstrike counts two Strikes); each through `rollAndApplyStrikeAtVariant(combat, combatant, target, weaponSlug, mapIncrement)`.
- The spell: delivered to each foe a Strike hits (`SPELLSTRIKE_HIT`), at most `spellMaxTargets` (2 or more, so both can be affected when both hit); each affected foe takes the spell through the existing single-target application (`applyAttackSpellOutcome` with that Strike's outcome, or `applySaveSpellOutcome` with its own save); a foe whose Strike missed is not affected; a foe defeated by its own Strike is skipped for the spell.
- Display: the card names both weapons, both foes, which Strikes hit and which foes the spell affected. When the Magus is in Arcane Cascade (`inArcaneCascade(actor) === true`) the card adds "Twofold tine may apply between the two Strikes (GM)"; nothing changes automatically.
- Left out: area spells and twofold tine's extra benefit.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2246, stays open"; the ticket goes to `verification` after merge. `magusAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 is the worker's read-only live confirmation (the specifier asked how a live actor identifies a weapon held in each hand).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 2`, traits magus | prepared feat item; `findMagusFeat` matches slug and `verifiedText` |
| held weapons | weapon `system.equipped { carryType, handsHeld, inSlot }` | prepared weapon item; `equipped.carryType === "held"` and `handsHeld` 1 or 2 (a Number); there is no per-hand name, two one-handed held weapons are the two hands; `twinFeintStrikePair` returns the two strike actions or null |
| spell target text | `system.target.value` string; `system.heightening.levels[n].target.value` | as #2241: read at the cast rank (`loadVariant({ castRank })` or the module's heightened read) by `spellMaxTargets` |
| MAP | n/a | `getAgentTurnState(combat, id).mapIncrement` Number; the second Strike uses `mapIncrement + 1` |
| the Strike outcome | n/a | strings `"criticalSuccess"`, `"success"`, `"failure"`, `"criticalFailure"` |
| the stance | effect without `system.slug`, derived slug `stance-arcane-cascade` | `inArcaneCascade(actor)` true/false/null |

Type branches: two one-handed held weapons vs one two-handed vs one weapon; one vs two enemies in reach and reach differing by weapon; single-target vs 2-target vs 5-target spell; both, one or neither Strike hits; in vs out of Arcane Cascade. Each is in the tests, with the base and heightened target text.

## Review Focus

- Two melee weapons in different hands are required; one weapon, a two-handed grip or a ranged weapon is never offered (Task 1).
- Both Strikes target different creatures and use different weapons; a lone enemy in reach does not offer the feat (Task 1).
- The second Strike takes the next MAP step and the turn's MAP rises by two, not one (Task 2).
- One slot and one charge are spent; the spell reaches only foes a Strike hit (Task 2).
- A single-target spell, an area spell and an unreadable target text are not offered (Task 1).

## Planner findings

- **`twinFeintStrikePair`** (Twin Feint's "two melee weapons, each in a different hand") is exactly the two-weapons reader needed; the live shape is `equipped.carryType === "held"` with `handsHeld === 1`, with no per-hand name.
- **MAP differs from Whirlwind Spell and Spell Swipe:** Split Spellstrike increases the penalty after each Strike, so the second Strike is one step worse and the turn ends two steps up; the shared executor path must not hard-code "one `mapIncrement` for all".
- **The spec's "or that has an area" clause is not modelled** (Expansive Spellstrike): `spellstrikeEligibleSpell` rejects all area spells, so only spells that name a number of targets qualify, as in #2241.
- **Shared helper with #2241:** `spellMaxTargets` lives in `scripts/spellstrike.mjs`; whichever plan lands first creates it.

---

### Task 1: The entry and the offering

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` entry; `spellMaxTargets` only if #2241 has not landed), `scripts/dungeon-combat.mjs` (vocabulary branch ~11494 and `strikeEntries`, the `split` assignment builder, `resolveSpellstrikePick`, the kind lists)
- Test: `tests/spellstrike.test.mjs` and the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: vocabulary entries `spellstrike:split-spellstrike:<weaponA>+<weaponB>:<spell>-r<rank>` carrying `targetId`, `secondTargetId`, `weaponSlug`, `secondWeaponSlug`; `splitAssignments(weapons, enemies) => [{ weaponA, targetA, weaponB, targetB }]` (pure, deterministic).

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a Magus with two one-handed melee weapons: each weapon's `system.equipped`, `twinFeintStrikePair(actor)` and, for a two-handed weapon, `handsHeld`; record on the ticket.
- [ ] **Step 2: Write the failing tests:** the table has the entry with the four pins and a drifted text disables it; `splitAssignments` returns every weapon-to-different-enemy assignment where both reach and none when only one enemy is in reach or neither weapon reaches the second; a charged Magus with two one-handed melee weapons, a Fear spell cast at rank 3 and two enemies in reach is offered the entry at cost 2 (from the item); not offered with one weapon, a two-handed weapon, one enemy in reach, a single-target spell, an unreadable target text, an uncharged Spellstrike or too few actions; other kinds unchanged. Fixtures use live-shaped held weapons (`equipped`) and base and heightened target text.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2246): Split Spellstrike entry and offering`.

---

### Task 2: The two Strikes and the spell, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeSpellstrike` split branch, the MAP bookkeeping), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-split-spellstrike.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: the `split` branch of `executeSpellstrike` (same return shape: `{ performed, attacks: 2, strikeRecords, results, gmNote, spellstrike }`).

- [ ] **Step 1: Write the failing tests:** two Strikes with two different weapons at two different creatures (assert each `rollAndApplyStrikeAtVariant` call's weapon, target and `mapIncrement`, the second being the first plus one); the turn's MAP after the activity is two steps higher; exactly one `castSpellEntry`, one slot spent, the charge recorded false once, a failed cast restores it once and makes no Strike; both hit: the spell affects both foes, each with its own roll or save; one hit: only that foe; none hit: no spell effect; a foe defeated by its Strike is skipped for the spell; the card names both weapons, both foes and the outcomes, and adds the twofold-tine note only in Arcane Cascade; a pick that no longer holds (a weapon unequipped, an enemy gone) returns `performed: false` and spends nothing; other kinds unchanged. Fixtures use live shapes.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spellstrike.test.mjs tests/dungeon-combat-split-spellstrike.test.mjs` plus the Spell Swipe, Whirlwind and Twin Feint tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2246): Split Spellstrike (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2246, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Magus with a rapier and a dagger (one-handed each), a charged Spellstrike and Fear at 3rd rank, two enemies in reach: Split Spellstrike makes two Strikes (the second one MAP step worse), one slot and the charge are spent once, and Fear's save is made by each foe a Strike hit.
- **Owner-review points:** (1) twofold tine is a GM note only; (2) a live actor identifies two weapons in two hands by `equipped.handsHeld === 1` on each (there is no per-hand name); (3) area spells are not offered.
