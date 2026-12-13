# Shattering Spellstrike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus in Arcane Cascade stance wielding a weapon flagged `improvised` can use Shattering Spellstrike: a Spellstrike with that weapon that, on a hit, breaks the weapon and deals an additional 2d6 force (plus the spell's rank when the spell is neither a cantrip nor a focus spell); a weapon with Hardness above the Magus's level, or flagged `unbreakable`, does not break and adds no damage.

**Architecture:** One new `MAGUS_FEATS` entry (`kind: "shattering"`, text-pinned with `verifiedText`), pure helpers in `scripts/spellstrike.mjs` (`isImprovisedWeapon`, `shatterOutcome`), the stance test `inArcaneCascade` from `scripts/sustaining-steel.mjs`, the offering gate in the vocabulary builder and `resolveSpellstrikePick`, and a post-hit step beside the Devastating one in `executeSpellstrike` that rolls the extra force damage and deletes the weapon.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-shattering-spellstrike-design.md`; builds on #1389 (Spellstrike) and #1871 (the stance reader, the post-Spellstrike kind branch).

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `shattering-spellstrike`, kind `shattering`. Pins, read by the planner in `feats/class/magus/level-4/shattering-spellstrike.json` (type `feat`, `actionType` action, **`actions.value` 2**, traits force and magus): "You're in Arcane Cascade stance and wielding an improvised weapon.", "Make a Spellstrike against a target with your improvised weapon.", "it deals an additional @Damage[2d6[force]] damage as your improvised weapon breaks.", "increase this additional damage by the spell's rank.", "If the item has a Hardness greater than your level". The worker copies them verbatim. The cost is read through `featActionCost(item)`.
- The flags: module flags on the weapon item, `flags.pf2e-dungeon-crawl.improvised === true` and `flags.pf2e-dungeon-crawl.unbreakable === true`, read with `item.getFlag(MODULE_ID, key) ?? item.flags?.[MODULE_ID]?.[key]` (both shapes, as the module does elsewhere). The module never sets them; a weapon without `improvised` is not improvised. No UI is added (the GM or the owning player sets them in Foundry's flags/macro; Foundry already lets an owner edit their item).
- Offering: the kind joins the charged-Spellstrike kinds; `inArcaneCascade(actor) === true` (null or false: not offered); `strikeEntries` iterates only the ready melee strikes whose `item` is `improvised`; a legal spell (the plain Spellstrike's rules, no cantrip or focus restriction); a target in reach of that weapon. A weapon without the flag is never offered for this kind, and every other kind is unchanged. `resolveSpellstrikePick` re-checks stance, flag and reach at execution.
- Execution: the existing `executeSpellstrike` handles charge, MAP, slot, cast and outcome. After the results, `if (kind === "shattering")`, only when the Strike hit (`SPELLSTRIKE_HIT.has(outcome)` for the Strike at the target; a critical hit is a hit): `shatterOutcome({ hardness, level, unbreakable })` decides `{ breaks, reason }`: no break when `Number(item.system.hardness ?? 0)` is greater than the Magus's level (a missing or non-numeric hardness counts as 0) or the item is `unbreakable`; otherwise it breaks. A break rolls the extra damage `2d6` force `+ spellRank` when the spell's traits contain neither `cantrip` nor `focus` (the rank `candidate.spellRank`), applies it to the target through the system's own path (`DamageRoll`, `actor.applyDamage`, `applyDefeatIfReducedToZero`) and then deletes the weapon item from the actor (`item.delete()`). A critical hit does not double this extra damage (the text gives none). No break: no extra damage, and the card says why ("Hardness N exceeds level L" or "marked unbreakable"). A miss: nothing breaks and nothing extra. The weapon's slug and item are read before the Strike resolves, since the strike disappears with the item.
- Card/GM line: names the weapon, "breaks" or the no-break reason, and the extra damage rolled.
- Left out: statistics for improvised weapons and changes to how the module picks items up.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2227, stays open"; the ticket goes to `verification` after merge. `magusAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 2 Step 1 is the worker's read-only live confirmation (the specifier asked for item flags, hardness and the stance effect).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actions.value: 2`, `actionType.value: "action"`, traits force, magus | prepared feat item; `findMagusFeat` matches slug and `verifiedText` |
| weapon flags | n/a | `item.flags["pf2e-dungeon-crawl"].improvised` Boolean on the prepared weapon item; `item.getFlag(MODULE_ID, "improvised")` equivalent (the strike's `item` is the prepared weapon, `strike.item`) |
| hardness | physical items' `system.hardness` a Number (0 default) | derived Number on the prepared physical item; may be absent on a hand-made fixture |
| Arcane Cascade stance | effect "Stance: Arcane Cascade" with **no `system.slug`**; derived slug `stance-arcane-cascade` | `actor.itemTypes.effect` an Array; `inArcaneCascade` returns true/false/null |
| the Magus's level | n/a | `actor.system.details.level.value` Number |
| spell traits and rank | `system.traits.value` Array | an Array; rank from `candidate.spellRank` (the effective rank) |
| the strike | n/a | an element of `actor.system.actions` (StrikeData with `.item`, `.slug`, `.label`) |

Type branches: improvised flag true/absent; `unbreakable` true/absent; hardness below, equal to, above the level and missing; cantrip, focus and ordinary spell; hit, critical hit, miss; stance true/false/null. Each is in the tests, with the live-shaped flags (nested `flags` object) beside a flat `getFlag` stub.

## Review Focus

- A weapon without `improvised`, or no stance, is never offered (Task 1).
- Hardness equal to the level still breaks; above it does not and no extra damage is dealt, with the reason on the card (Task 2).
- A miss breaks nothing and adds nothing (Task 2).
- The extra damage is 2d6 force plus the rank only for a non-cantrip non-focus spell, and a critical hit does not double it (Task 2).
- The weapon is deleted exactly once and a failing delete is reported, not thrown (Task 2).

## Planner findings

- **Cost is 2 actions** (`system.actions.value`), read from the item; the table is text-pinned.
- **The stance reader to use is `inArcaneCascade`** in `scripts/sustaining-steel.mjs` (true/false/null); `arcaneCascadeBonus` returns a bonus and does not distinguish "unreadable" from "not in stance" cleanly for a gate, so the gate uses `inArcaneCascade` and requires true. Task 1 imports it into the vocabulary; the plan notes the edge for the architecture check.
- **The weapon disappears with the strike,** so the slug, item and hardness are captured before `rollAndApplyStrikeAtVariant` and the delete is the last step.
- **Which strikes count:** `readyMeleeStrikeActions` filters by `isMeleeStrikeAction`; an improvised weapon is a melee weapon item, so the flag filter is a one-line addition inside the kind's branch (a shared `spellstrikeStrikesFor(actor, kind)` helper if #2225's plan has landed first; otherwise a local filter).

---

### Task 1: The entry, the flag readers and the offering

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` entry, `isImprovisedWeapon`, `isUnbreakableWeapon`, `shatterOutcome`, `shatterExtraDice`), `scripts/dungeon-combat.mjs` (vocabulary branch ~11494 and the weapon filter in `strikeEntries`, `resolveSpellstrikePick`, the kind lists)
- Test: `tests/spellstrike.test.mjs` and the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `isImprovisedWeapon(item) => boolean` and `isUnbreakableWeapon(item) => boolean` (both flag shapes, never throw); `shatterOutcome({ hardness, level, unbreakable }) => { breaks: boolean, reason: string | null }`; `shatterExtraDice(spell, rank) => { formula: "2d6" | "2d6+N" }` (the rank added only when the spell's `system.traits.value` has neither `cantrip` nor `focus`).

- [ ] **Step 1: Write the failing tests:** the table entry has the pins and a drifted text disables it; the readers accept `flags["pf2e-dungeon-crawl"].improvised === true` and a `getFlag` stub and reject absent, false and non-boolean values; `shatterOutcome`: hardness 0 level 4 breaks; hardness 4 level 4 breaks; hardness 5 level 4 does not, reason "Hardness 5 exceeds level 4"; missing hardness counts 0; `unbreakable` does not break with reason "marked unbreakable"; `shatterExtraDice`: a rank-3 non-cantrip spell gives `2d6+3`, a cantrip and a focus spell give `2d6`; a charged Magus in the stance with an improvised weapon and a target in reach is offered `spellstrike:shattering-spellstrike` at cost 2; not offered out of stance, with `inArcaneCascade` null, with an unflagged weapon, uncharged, or out of reach; other kinds unchanged. Fixtures give the stance effect its live shape (no `system.slug`, derived `slug`) and the compendium shape.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2227): Shattering Spellstrike entry and offering`.

---

### Task 2: The break and the extra damage, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyShatteringSpellstrike`, the `kind === "shattering"` branch in `executeSpellstrike`, the executor allow-list), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-shattering-spellstrike.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `applyShatteringSpellstrike(combat, combatant, target, { weapon, spell, rank, outcome }) => Promise<{ broke: boolean, damage: number | null, gmLines: string[] }>` (never throws; a failed damage or delete is a GM line).

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print for a Magus's weapon `item.flags`, `item.getFlag("pf2e-dungeon-crawl", "improvised")` after setting it on a scratch copy only if the owner agrees (otherwise read an existing flag), and `item.system.hardness`; print the stance effect's `slug` and `name`. Record on the ticket; no world write without the owner's say.
- [ ] **Step 2: Write the failing tests:** a hit with a non-cantrip rank-3 spell rolls `2d6[force]+3`, applies it to the target and deletes the weapon; a critical hit does the same once (not doubled); a cantrip or focus spell rolls `2d6` only; a miss and a critical failure change nothing; hardness above the level or `unbreakable` skips damage and delete and the card states the reason; the Spellstrike's own damage and charge are as before; a failing `applyDamage` is a GM line and the weapon still breaks (the break is the cost); a failing delete is a GM line; the weapon is captured before the Strike so a deleted strike does not break the card. Fixtures use live-shaped items (nested flags) and a stub `delete`.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (expected: a new import of `inArcaneCascade` from `sustaining-steel.mjs` into the vocabulary builder if not already present; record any change in `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spellstrike.test.mjs tests/dungeon-combat-shattering-spellstrike.test.mjs` plus the Devastating/Overwhelming Spellstrike tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2227): Shattering Spellstrike (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2227, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** at most one import edge (`inArcaneCascade`); Task 2 confirms and updates `docs/architecture.md` in the same PR if so.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** flag a held weapon `improvised` on a test Magus in Arcane Cascade stance; Shattering Spellstrike on a hit breaks it and adds the force damage; with Hardness above the level (or `unbreakable`) it does not break and the card says why; a miss breaks nothing; an unflagged weapon is not offered.
- **Owner-review points:** (1) the flag is honour-system (a player could flag a good weapon, but the break then costs it); (2) Hardness is read from `system.hardness`, missing counts as 0; (3) a critical hit does not double the extra damage.
