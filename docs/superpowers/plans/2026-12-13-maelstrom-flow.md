# Maelstrom Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus wielding an `improvised` weapon can use Maelstrom Flow (once per hour): the weapon gains the astral, corrosive, extending or frost property rune for one minute (not counting against the rune limit), after which it is destroyed, unless it is too hard or `unbreakable`, in which case it is kept and the effect lasts only to the end of the Magus's turn.

**Architecture:** One new `MAGUS_FEATS` entry (`kind: "maelstromFlow"`, a non-Strike kind handled in the vocabulary loop like `magusAnalysis`), the executor dispatched from `executeSpellstrikeSupport`, an effect on the Magus carrying an `AdjustStrike` rule element (`property: "property-runes"`, `mode: "add"`, predicated on the weapon's item id), and a settle step on the effect's expiry that deletes the weapon. The `improvised` and `unbreakable` item flags and the Hardness read are #2227's (`docs/superpowers/plans/2026-12-13-shattering-spellstrike.md`); this plan imports its `isImprovisedWeapon`/`isUnbreakableWeapon`/`shatterOutcome` or creates them identically.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-maelstrom-flow-design.md`; builds on #1389 (`MAGUS_FEATS`), #2227 (the flags) and the module's effect-expiry handling (`settleTimedSelfState`, #1743, as the pattern).

## Global Constraints

- The pin: the table's mechanism (`verifiedText`) plus the description hash **`0a1757ed1da4fa`** recorded in the entry's `reviewer` note (the spec asks for name + hash; the table's drift rule is the verbatim sentences). Slug `maelstrom-flow`, kind `maelstromFlow`. Pins, read by the planner in `feats/class/magus/level-10/maelstrom-flow.json` (`actionType` action, **`actions.value` 1**, trait magus, `frequency { max: 1, per: "PT1H" }`): "You're wielding an improvised weapon.", "The overloaded energy grants your improvised weapon the effect of the astral, corrosive, extending, or frost rune for 1 minute, after which the item is destroyed.", "it is not destroyed, and this ability only lasts until the end of your turn.", "a given weapon can only have one application of Maelstrom Flow at a time." The worker copies them verbatim. The cost is read through `featActionCost(item)`.
- Once per hour: the item's own `system.frequency` (`value > 0` offers it; `spendTargetedFeatUse(item)` posts the card and decrements, as the other once-per-period feats do; PF2e itself refreshes it).
- Offering (vocabulary, not a Strike kind): the Magus has the feat, `frequency.value > 0`, `actionsRemaining >= cost`, and holds a held weapon item with the `improvised` flag (#2227's reader) that carries no existing Maelstrom Flow effect (`actor.itemTypes.effect` has none with flag `maelstromFlow.weaponId === weapon.id`). One candidate per rune: `astral`, `corrosive`, `extending`, `frost` (slug `spellstrike:maelstrom-flow:<rune>`); the model picks by the usual scoring (no scoring is added). More than one improvised weapon: one set of four per weapon, weapon id in the candidate.
- The effect (created on the Magus, name "Effect: Maelstrom Flow (<rune>)", flag `flags.pf2e-dungeon-crawl.maelstromFlow { weaponId, rune, destroy, settled: false }`, **not** tagged `agentSelfEffect` (so the combat-end sweep leaves it: the destroy must happen even after combat, as with timed self-states #1743)): rules `[{ "key": "AdjustStrike", "mode": "add", "property": "property-runes", "value": "<rune>", "definition": ["item:id:<weaponId>"] }]` (pf2e 8.7.2 `property-runes` accepts add/subtract/remove, validates the slug against the weapon property runes and prunes duplicates, `pf2e.mjs` ~41817). The effect does not alter the item's rune fields, so it does not count against the potency rune's property-rune limit. Duration: one minute `{ value: 1, unit: "minutes", expiry: "turn-start", sustained: false }` counted from the Magus's initiative like `agentSelfEffectSource` (the worker reuses its `start` handling), or, for the no-destroy case, `{ value: 0, unit: "rounds", expiry: "turn-end" }`; the frequency use is spent either way.
- No destroy: `shatterOutcome({ hardness: Number(weapon.system.hardness ?? 0), level, unbreakable })` (#2227's pure helper; hardness above the Magus's level, or `unbreakable`) returns `breaks: false`; the effect then lasts only until the end of the Magus's turn and the card says "not destroyed: <reason>". A weapon that does break is destroyed when the effect **expires** (see below).
- The destroy: a `deleteItem` handler (active GM) for an effect with the `maelstromFlow` flag that is `settled !== true`: when the deleted effect `isExpired === true` (natural expiry, to be confirmed live) and `destroy` is true, delete the weapon item (`actor.items.get(weaponId)?.delete()`) once (flag `settled` set before, as `settleTimedSelfState` does) and whisper the GM "<weapon> is destroyed"; an effect removed early by hand does not destroy the weapon. World time is the clock: the weapon is destroyed only while the clock runs (owner-review point).
- One application per weapon: a second Maelstrom Flow on the same weapon is not offered; it is also refused at execution.
- Card: names the rune, the weapon, and "destroyed after 1 minute" or "not destroyed (<reason>), lasts to the end of the turn".
- Left out: statistics for improvised weapons and rune choice by the target's traits.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2242, stays open"; the ticket goes to `verification` after merge. `magusAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers and pf2e 8.7.2 source. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations (the specifier asked for the AI's strike reading the rune).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 1`, `frequency { max: 1, per: "PT1H" }`, traits magus | prepared feat item; `system.frequency.value` a derived Number (uses left) |
| weapon flags | n/a | `item.flags["pf2e-dungeon-crawl"].improvised` / `unbreakable` Booleans on the prepared weapon (#2227) |
| hardness | physical items' `system.hardness` Number | derived on the prepared item; absent counts 0 |
| runes | `system.runes { potency, striking, property: [] }` | `item.system.runes.property` an **Array**, adjusted per prepare by `AdjustStrike` synthetics (`n.system.runes.property`), and the item name regenerated; the strike in `actor.system.actions` carries the adjusted weapon |
| the effect | `system.rules` Array, `system.duration`, `system.start` | created on the Magus; `effect.isExpired` a getter (derived) that is true at natural expiry; `effect.flags["pf2e-dungeon-crawl"].maelstromFlow` plain object |
| strike damage | n/a | the module's strikes go through `actor.system.actions` StrikeData (`rollAndApplyStrikeAtVariant`), so the added rune's damage (frost 1d6 cold, corrosive 1d6 acid) is rolled by the system; astral and extending change traits/reach (extending: +10 ft thrown range increment) |
| the Magus's level | n/a | `actor.system.details.level.value` Number |

Type branches: flag present/absent/unbreakable; Hardness below/equal/above the level and missing; frequency spent/available; one vs two improvised weapons; the four runes; effect expired vs removed early; combat over vs ongoing at expiry. Each is in the tests, with the live-shaped weapon (nested flags, derived hardness, Array `runes.property`) beside the compendium shape.

## Review Focus

- Without an `improvised` weapon, with an existing application on that weapon, or with the once-per-hour use spent, nothing is offered (Task 1).
- The rune is added through the effect only: `item.system.runes.property` in the source data is untouched (Task 2).
- The weapon is destroyed once at natural expiry, not when the effect is removed by hand, and not at all for Hardness above the level or `unbreakable` (Task 2).
- The unbreakable case ends at the end of the Magus's turn and the card says why (Task 2).
- The AI's Strike with the weapon rolls the added rune's damage (live gate, Task 2).

## Planner findings

- **The cost is 1 action** (`system.actions.value`), frequency once per hour via `system.frequency` (PF2e refreshes it).
- **`AdjustStrike` `property-runes` is native** (pf2e 8.7.2 `pf2e.mjs` ~41817: add/subtract/remove, validates the slug, predicate by `definition`), so the effect needs no module rune code; the module reads the strike through `actor.system.actions`, which already includes strike adjustments, so the AI's damage reads the rune (the owner asked; the live gate confirms).
- **The pin carries both the sentences and the hash:** the table is text-pinned (`verifiedText`); `0a1757ed1da4fa` is recorded as the spec's hash.
- **#2227 owns the flags and the Hardness rule;** this plan reuses `isImprovisedWeapon`, `isUnbreakableWeapon` and `shatterOutcome` and creates them identically if #2227 has not landed. The dispatcher should land #2227 before #2242.
- **The destroy uses the effect's expiry, not a timer,** so it runs only while the world clock runs; a combat sweep must not remove the effect (no `agentSelfEffect` flag).

---

### Task 1: The entry and the offering

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` entry, the flag readers if #2227 has not added them), `scripts/dungeon-combat.mjs` (vocabulary branch beside `magusAnalysis` ~11694)
- Test: `tests/spellstrike.test.mjs` and the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: vocabulary candidates `{ kind: "maelstromFlow", itemId, slug: "spellstrike:maelstrom-flow:<rune>", cost, weaponId, rune, summary }`, one per rune per eligible weapon.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a Magus's Maelstrom Flow item `system.frequency` (value, max, per) and `system.actions.value`; read the weapon's `system.runes.property` and a strike's `item.system.runes.property` after a scratch `AdjustStrike` effect only if the owner agrees (otherwise read an existing adjusted strike); record on the ticket.
- [ ] **Step 2: Write the failing tests:** the table has the entry with the four pins and a drifted text disables it; a Magus with the feat, an improvised weapon and an unspent frequency is offered four candidates at cost 1 (from the item); not offered without the flag, with an existing Maelstrom Flow effect on that weapon, with `frequency.value` 0, with too few actions or without the feat; two improvised weapons give eight; other kinds unchanged. Fixtures carry live-shaped weapons and the compendium shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2242): Maelstrom Flow entry and offering`.

---

### Task 2: The effect, the destroy, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeMaelstromFlow`, dispatch in `executeSpellstrikeSupport` and the kind list ~31267, `settleMaelstromFlow`), `scripts/module.mjs` (the `deleteItem` hook registration, beside the existing effect hooks), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-maelstrom-flow.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `buildMaelstromFlowEffect({ weaponId, rune, destroy, level }) => effectSource`; `executeMaelstromFlow(combat, combatant, candidate) => Promise<{ performed, attacks: 0, text, tone }>`; `settleMaelstromFlow(effect) => Promise<boolean>` (deletes the weapon once at natural expiry; never throws).

- [ ] **Step 1 (live gate, worker, read-only):** confirm on the live world that `effect.isExpired` is true on a naturally expired effect inside the `deleteItem` hook and false on a hand-deleted one; record on the ticket. If it is not readable there, the hook uses the effect's `start`/`duration` against `game.time.worldTime` instead.
- [ ] **Step 2: Write the failing tests:** executing a candidate creates exactly one effect with the `AdjustStrike` rule (`property-runes`, `add`, the rune, predicate `item:id:<id>`), spends the frequency use once, posts the card, and leaves the weapon's source `runes.property` untouched; a Hardness-above-level or `unbreakable` weapon gets the turn-end duration and `destroy: false` and the card says why; a weapon with an existing application is refused; the frequency spent is refused; at natural expiry the weapon is deleted once and the GM is whispered; a hand-removed effect does not delete the weapon; a second `deleteItem` for the same effect does nothing (settled); a non-GM client does nothing; a failing weapon delete is logged; the effect survives the combat-end sweep (no `agentSelfEffect`). Fixtures carry live shapes.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (expected no change unless a new import edge appears; confirm with `git diff --stat`).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spellstrike.test.mjs tests/dungeon-combat-maelstrom-flow.test.mjs` plus the timed self-state tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2242): Maelstrom Flow (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2242, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Magus with an `improvised`-flagged weapon uses Maelstrom Flow with frost: the weapon's Strike deals the extra cold damage for a minute of world time and the weapon is deleted when the effect expires; with `unbreakable` set it survives and the effect ends at the end of the turn; a second use that hour is not offered.
- **Owner-review points:** (1) the destroy step uses world time, so a weapon is only destroyed while the world clock runs; (2) the flags are honour-system, as in #2227; (3) the model picks among the four runes by the usual scoring.
