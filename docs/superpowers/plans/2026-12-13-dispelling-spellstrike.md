# Dispelling Spellstrike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus with a charged Spellstrike can use Dispelling Spellstrike: a Spellstrike that, if it hits, also attempts to counteract one spell effect on the target at counteract rank half the Magus's level rounded up, using the Magus's spellcasting modifier against the effect's counteract DC; the effect is removed only when counteracted.

**Architecture:** One new `MAGUS_FEATS` entry (`kind: "dispelling"`, text-pinned with `verifiedText`), the vocabulary and executor kind lists extended, a pure `dispellingSpellstrikePlan(combat, combatant, target, entry)` built on `chooseDispelTarget`/`effectCounteractDc` (`scripts/npc-dispel.mjs`, #1047) the way `planDispelCast` is, and a post-hit step beside the Devastating one in `executeSpellstrike` that calls `dispelEffect`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-dispelling-spellstrike-design.md`; builds on #1389 (Spellstrike), #1047 (`chooseDispelTarget`, `effectCounteractDc`, `dispelEffect`) and #1871 (the post-Spellstrike kind branch). Related: #1956.

## Global Constraints

- The pin is the table's mechanism (`verifiedText`, which must occur in the item's plain text or the entry is disabled; not a description hash). Slug `dispelling-spellstrike`, kind `dispelling`. Pins, read by the planner in `feats/class/magus/level-16/dispelling-spellstrike.json` (type `feat`, `actionType` action, **`actions.value` 3**): "Your Spellstrike is charged.", "Make a Spellstrike. If it hits, you also attempt to counteract a single spell of your choice that is active on the target.", "The counteract rank is half your level rounded up", "the counteract check modifier is the standard modifier for counteracting with a spell". The worker copies them verbatim from the pack JSON. The cost is read through `featActionCost(item)` (`system.actions.value`, 3); it is never hard-coded.
- Offering: the kind joins the "charged Spellstrike" kinds in the vocabulary (the `lunging`/`distracting`/`devastating`/`overwhelming` branch at `dungeon-combat.mjs` ~11494), and `strikeEntries` skips a target for which `dispellingSpellstrikePlan` is null (nothing dispellable, or the counteract DC unknown): no use is spent and nothing is offered. Spell legality is the plain Spellstrike's (`spellstrikeEligibleSpell`); there is no cantrip or focus restriction.
- Execution: the existing `executeSpellstrike` handles charge, MAP, slot, cast and outcome; the kind is added to its allow-list (~30132). After the per-spell results, `if (kind === "dispelling")` runs the counteract only when `outcomes` shows a hit (`SPELLSTRIKE_HIT` has the Strike's outcome: success or critical success); a miss or critical failure does nothing extra.
- Counteract: the effect is re-chosen at that moment (`chooseDispelTarget(target.actor, { sideIds })`, with `sideIds` the actor uuids of combatants sharing the Magus's token disposition, exactly as `planDispelCast` builds them) so an effect that ended during the Strike is not counteracted; the DC is `effectCounteractDc(chosen.effect)`; the counteractor rank is `Math.ceil(level / 2)` for the Magus's level; the modifier is the Magus's spellcasting statistic modifier of the entry that delivered the Spellstrike (Intelligence plus spellcasting proficiency, `entry.statistic.check.mod`, which already carries the proficiency, level and counteract-specific bonuses the system applies), read at that time; `dispelEffect({ chosen, modifier, dc, spellRank: counteractRank }, deps)`; the effect is deleted only when counteracted.
- Card: a GM-visible line naming the Magus, the effect, `roll.total` versus DC, the degree and "dispelled", "holds" or "counteracted, remove by hand" (the existing `dispelLine` wording, generalised to take the feat name). An unknown DC or no dispellable effect at that moment is a GM line "nothing to counteract" and no roll.
- Left out: model-chosen effects ("of your choice" is the deterministic `chooseDispelTarget` pick; owner-approved), counteracting effects on objects, and a creature-only exclusion beyond what `chooseDispelTarget` already does.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2226, stays open"; the ticket goes to `verification` after merge. `magusAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's #1047 readers. Task 2 Step 1 is the worker's read-only live confirmation (the specifier asked for the Magus's spellcasting proficiency against the live actor).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actions.value: 3`, `actionType.value: "action"`, traits arcane, magus | prepared feat item; `findMagusFeat` matches slug and `verifiedText` |
| the target's effects | effect items with `system.context.origin` `{ actor, item, spellcasting, rank, rollOptions }` | `actor.itemTypes.effect` and `.condition` as Arrays; `effect.system.context.origin.actor` an actor uuid string; `effect.system.rank.value` a Number or absent; `effect.remainingDuration.remaining` a Number, `Infinity` or absent (derived) |
| origin actor for the DC | n/a | `effect.origin` the origin Actor document (derived getter), `origin.spellcasting` a Collection (`.contents`, `.get`) of entries with `statistic.dc.value`; `origin.system.attributes.spellDC.value` for NPCs |
| the Magus's counteract modifier | n/a | `entry.statistic.check.mod` Number on the casting entry from `actor.spellcasting.contents`; proficiency is already inside it (`entry.statistic.proficiency`/rank); `actor.system.details.level.value` Number |
| the Strike outcome | n/a | strings `"criticalSuccess"`, `"success"`, `"failure"`, `"criticalFailure"` (`chosen.outcome`) |
| side ids | n/a | `combat.combatants` documents with `token.disposition` Number and `actor.uuid` String |

Type branches: hit vs critical hit vs miss vs critical failure; an effect with and without a stored rank (rank vs level fallback); an infinite vs finite remaining duration; an effect the Magus's side applied; a counteract success, failure and delete failure; an unknown DC; no dispellable effect. Each is in the tests, with the live-shaped effect (derived `remainingDuration`, uuid string origin actor) beside the compendium shape.

## Review Focus

- With nothing dispellable on the target the entry is not offered and nothing is spent (Task 1).
- A miss does no counteract; a hit does one (Task 2).
- An effect applied by the Magus's own side is never chosen (Task 2).
- The counteract rank is `ceil(level / 2)` and the modifier is the casting entry's, so a level-17 Magus counteracts at rank 9 (Task 2).
- A failed counteract leaves the effect; a failed delete is reported, never thrown (Task 2).

## Planner findings

- **Cost is 3 actions** (`system.actions.value`, read from the item).
- **The table is text-pinned, not hash-pinned**; "a changed text disables the entry" is the table's behaviour.
- **Everything the counteract needs already exists** (`chooseDispelTarget`, `effectCounteractDc`, `dispelEffect`, the `planDispelCast` side-id builder); the only new logic is the Magus's modifier and rank, and the offering gate.
- **The spec's "standard modifier" is the entry's check modifier**, since pf2e's spell attack modifier is Intelligence plus the proficiency bonus (level included) plus item and status bonuses; the live gate checks it is a finite Number for a real Magus.
- **`dispelLine` is `#1047`-specific** ("Dispel Magic on ..."); the plan generalises its label parameter rather than copying it.

---

### Task 1: The entry and the offering

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` entry), `scripts/dungeon-combat.mjs` (`dispellingSpellstrikePlan`, the vocabulary branch ~11494 and the target filter in `strikeEntries`, the kind lists)
- Test: `tests/spellstrike.test.mjs` and the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `dispellingSpellstrikePlan(combat, combatant, target) => { chosen, dc } | null` (null for nothing dispellable, unknown DC or an unreadable actor; never throws), shared with Task 2; the vocabulary offers `spellstrike:dispelling-spellstrike` entries only for targets with a non-null plan.

- [ ] **Step 1: Write the failing tests:** the table has the entry with the four pinned sentences and a drifted text disables it; a charged Magus with a dispellable effect on a target in reach is offered `spellstrike:dispelling-spellstrike` at cost 3 (from the item); not offered uncharged, with not enough actions, with no effect on the target, with only an effect the Magus's side applied, or with an effect whose DC is unknown; one entry per legal (weapon, spell, target) as the other kinds; the other kinds' entries are unchanged. Fixtures give effects the live shape (derived `remainingDuration`, `system.context.origin.actor` a uuid string, `origin` getter with a `spellcasting` Collection) as well as a bare compendium-shaped effect.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 3: Implement** the entry, the plan (reusing `planDispelCast`'s side-id construction through a small shared helper `sideActorUuids(combat, combatant)`), and the vocabulary branch.
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2226): Dispelling Spellstrike entry and offering`.

---

### Task 2: The counteract, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `kind === "dispelling"` branch in `executeSpellstrike` beside the Devastating one, `dispelLine` label generalisation, the executor allow-list), `docs/architecture.md` only if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-dispelling-spellstrike.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `applyDispellingSpellstrike(combat, combatant, target, { entry, outcomes }, deps = {}) => Promise<{ line: string | null, gmLines: string[] }>` (never throws; `deps` carries `rollCounteract`, `deleteEffect`, `rng` seams like `runDispellingStrikeRider`).

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a Magus's `entry.statistic.check.mod` and `proficiency`/rank for a real Magus, and a target's active spell effect's `system.context.origin`, `remainingDuration` and `effect.origin?.spellcasting` DC via `effectCounteractDc`; confirm the modifier is a finite Number and the DC resolves. Record on the ticket.
- [ ] **Step 2: Write the failing tests:** a hit counteracts the chosen effect with `counteractorRank` `ceil(level / 2)` (level 16 gives 8, 17 gives 9), the entry's check modifier and the effect's DC; a critical hit counteracts too; a miss and a critical failure do nothing extra and spend nothing beyond the Spellstrike; success deletes the effect, failure leaves it; a delete failure is reported in the line and does not throw; an effect that ended before the counteract gives "nothing to counteract" and no roll; the Magus's side's effects are never chosen; the highest-rank effect is picked and ties go to the longest duration; the card names the effect and the degree; the Spellstrike's own damage and charge are as before.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; `dungeon-combat.mjs` already imports `npc-dispel.mjs`).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spellstrike.test.mjs tests/dungeon-combat-dispelling-spellstrike.test.mjs` plus the existing #1047 Dispelling Strike tests and the Devastating/Overwhelming Spellstrike tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2226): Dispelling Spellstrike (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2226, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Magus with a charged Spellstrike uses Dispelling Spellstrike on a creature carrying a spell effect (for example a Mage Armor-style effect); on a hit the card shows the counteract roll against the effect's DC and the effect is removed on a success; on a miss nothing is counteracted; with no spell effect on the target the option is not offered.
- **Owner-review points:** (1) the effect is chosen deterministically rather than "of your choice"; (2) the modifier is the casting entry's check modifier, checked live against a real Magus.
