# Asp Stance and Irabel's Flurry of Blows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Irabel of Eiseth can enter Asp Stance (her fist Strikes deal piercing, +1 circumstance AC, replacing any other stance) and use her Flurry of Blows (two fist Strikes once per round, MAP applied normally, damage combined per type when both hit the same creature, and Sickened 1 on that creature when both hit while the stance is active).

**Architecture:** Two reviewed rows. Asp Stance goes on the gated self-ability table (#1744: `gate: { kind: "none" }`, `effectUuid` of the pack's own `Effect: Asp Stance (Irabel)`) with one new optional field `stance: true` that ends any other stance before the effect is created. Her Flurry goes on a new small reviewed table `data/npc-two-strike-abilities.json` (`scripts/npc-two-strike.mjs`) whose offer reuses the player-side Flurry's reach rule and whose executor calls the existing `executeTwoUnarmedStrikes` (#1718, which already makes two held-damage Strikes and combines them with `buildCombinedDamageRoll`), adding the stance rider.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-asp-stance-design.md`; builds on #1744 (gated self table), #1718 (`scripts/flurry-of-blows.mjs`, `scripts/flurry-of-blows-logic.mjs`: `combineHits`, `buildCombinedDamageRoll`), #1751 (Stunning Blows hook already on the same executor) and #1590.

## Global Constraints

- Pins (actor `the-dead-gods-hand-bestiary/adventuring-companions/irabel-of-eiseth.json`, level 3; `descriptionHash` computed with `scripts/npc-prose-table.mjs`): **Asp Stance `0077955b258c58`**, pack facts: `actionType` action, **`actions.value` 1**, trait `stance`, no frequency, no rules, the text links only Sickened (so the module's own parser does not recognise it); **Flurry of Blows `00434f8096beaf`**, pack facts: `actionType` action, **`actions.value` 1**, `frequency { max: 1, per: "round" }`, no traits, no rules. Both `heldBy: ["Irabel of Eiseth"]`. The Monk **feat** Asp Stance (character, different wording: poison resistance, Sickened on a critical hit) is not matched: the hash differs and the plan's test pins it. Her `Fist` melee: traits agile, finesse, magical, nonlethal, unarmed; `damageRolls` one entry `1d6+5` bludgeoning.
- **Asp Stance** entry: key `gated-self|asp-stance-irabel`, `abilitySlug: "asp-stance"`, `cost` 1, `gate: { kind: "none" }`, `effectUuid: "Compendium.pf2e.bestiary-effects.Item.7SFfnWTAUIjnbMfR"` (`Effect: Asp Stance (Irabel)`: duration unit `encounter`, value -1; rules `DamageAlteration` mode override, property `damage-type`, selectors `["fist-damage"]`, value `piercing`, and `FlatModifier ac circumstance +1`), `stance: true` (new optional field), `fixture`, `reviewer`. The stance is the system's own alteration: the damage the system builds for her `Fist` Strike (`fist-damage` selector) is piercing while the effect lives, so the module's `rollStrikeDamage` reads it with no module damage code; both Flurry Strikes and any other fist Strike are covered. The effect ends with the encounter by its own unit, as the compendium effect says.
- **`stance: true`:** before the effect is created, end any other stance on the actor exactly as the existing stance executor does (`findActiveStanceEffectId(actor)` then delete that effect, `dungeon-combat.mjs` ~8508 and ~25564); entering a second time while already in Asp Stance is not offered (an effect from this source is live: `effectIsLinked`). The effect carries the gated entry's own flag (`gatedSelfEffect`), not `agentSelfEffect`.
- **Flurry of Blows** entry (new table, file `data/npc-two-strike-abilities.json`, schema `data/schema/npc-two-strike-abilities.schema.json`, loader and validator in `scripts/npc-two-strike.mjs` modelled on `npc-gated-self.mjs`: `validateTwoStrikeTable`, `loadTwoStrikeTable` never rejecting, `twoStrikeEntryFor(item)` by name and hash): key `two-strike|flurry-of-blows-irabel`, `cost` 1, `strikes: 2`, `strikeFilter: "unarmed-melee"`, `combineDamage: true`, `stanceRider { effectUuid: "Compendium.pf2e.bestiary-effects.Item.7SFfnWTAUIjnbMfR", condition: "sickened", value: 1 }`, `heldBy`, `fixture`, `reviewer`. Once per round: the item's own frequency counter plus the module's recharge flag (the use counter is not restored for `per: "round"`, as Wallow and Raise Swords!).
- **Offer:** for each opponent in line of sight within reach of a ready unarmed melee Strike (`unarmedStrikeActionFor(actor, distanceSquares, gridDistanceFt)`, the same predicate the player-side Flurry uses), one vocabulary entry `family: "twoStrike"`, cost from the entry. The vocabulary branch is for non-character actors and sits beside the NPC self-ability entries; the player-side `computeTargetedActionVocabularyEntries` (character only) is untouched.
- **Execution:** `executeTwoUnarmedStrikes(combat, combatant, item, descriptor, target)` is reused as is (both Strikes at the turn's MAP and one step beyond with no extra penalty, each hit's damage held then applied once as a combined roll with one instance per damage type, the second Strike skipped when the first is certain to defeat); `descriptor` is `{ shape: "twoUnarmedStrikes", params: { count: entry.strikes } }`. The one addition: after the Strikes, when **both** Strikes hit the same creature (outcomes both `success` or `criticalSuccess`; they share one target by construction) **and** an effect linked to `stanceRider.effectUuid` is live on Irabel, the target gains Sickened 1 through `applyConditionWithReactions(combat, target, { slug: "sickened", value: 1, durationSeconds: null, sourceFamily: "aspStance" }, { source: combatant })`; the card says "Sickened 1 from the pain". A miss on either Strike, a defeated target, or no stance applies nothing.
- **Piercing on the combined damage:** `buildCombinedDamageRoll` reads each held roll's instances, so the held rolls (already piercing through the alteration) combine as piercing. The live gate confirms.
- Left out: the Monk feat's poison resistance and critical-hit Sickened.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2272, stays open"; the ticket goes to `verification` after merge. The coverage audits (`npc-self-parse` golden, gated and two-strike tables) change with the entries.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the items | Asp Stance `actions.value` 1, trait stance; Flurry `actions.value` 1, `frequency {1, round}` | prepared action items; `system.frequency.value` a Number (not restored for `per: "round"`); stance detected by `system.traits.value` containing `"stance"` |
| the effect | `7SFfnWTAUIjnbMfR`: `duration { unit: "encounter", value: -1, expiry: null }`, two rules | effect item on Irabel; source via `linkedEffectSourceOf`; its `DamageAlteration` is applied at prepare to the strike's damage domains |
| her Fist | NPC `melee` item, `system.damageRolls { <id>: { damage: "1d6+5", damageType } }`, traits unarmed | the strike in `actor.system.actions` (StrikeData, `slug` `fist`); `item.system.damageRolls` is the **raw** source (still bludgeoning); the system's own strike damage (`strike.damage(...)`, the damage roll the module applies) is the **altered** one: this difference is the owner-review point |
| strike facts | n/a | `isUnarmedMeleeStrike(a)` and `isMeleeStrikeAction(a)` over `actor.system.actions`; `strikeUsable(a)` |
| outcomes | n/a | strings `"criticalSuccess"`, `"success"`, `"failure"`, `"criticalFailure"` |
| held damage | n/a | `{ roll, outcome }` pairs from `onDamage`; `buildCombinedDamageRoll(held, { DamageRoll, targetActor, userId })` |

Type branches: stance live vs not; another stance live vs none; first vs second Flurry in a round; both hit vs one hit vs none; same target (always) vs a defeated target; the sound path reading `damageRolls` raw (`strikeSoundContext`: the hit sound may still say bludgeoning while the stance is active; sound only, not damage). Each is in the tests, with the live altered-damage shape beside the raw compendium shape.

## Review Focus

- While Asp Stance is live, Irabel's Fist damage is piercing (the damage roll the module applies), and bludgeoning again after the stance ends (Task 1).
- Entering Asp Stance ends another stance; it is not offered while already in it (Task 1).
- Both Flurry hits combine into one damage application with one instance per type; no Sickened without the stance; no Sickened unless both hit (Task 2).
- The Flurry is offered once per round and only with an unarmed melee Strike in reach (Task 2).
- The Monk feat's Asp Stance text is never matched by either table (Task 1).

## Planner findings

- **The pack ships the stance effect** with the damage alteration and the AC bonus already written, so the stance needs only a table row and a "replace any other stance" step.
- **The damage-type change is carried by the system, not the module:** `DamageAlteration` on `fist-damage` changes the strike's damage roll; the module's own damage reads go through the system's strike damage, so they see piercing. The raw `system.damageRolls` read (used only by the sound context, and by `explodeFirearm`-style formula readers) still shows bludgeoning, and the live gate checks the damage the module applies.
- **The player-side Flurry executor already handles NPC strike data:** it only needs `actor.system.actions` unarmed melee strikes and `onDamage` held rolls; the real work is the reviewed table and offer, because the character-only targeted-action vocabulary excludes NPCs.
- **#1751 Stunning Blows** runs inside the same executor; for Irabel it finds no Stunning Blows feat and does nothing.
- **A new small table** (`npc-two-strike-abilities`) is added rather than overloading the gated table, because the Flurry is an attack action, not a self effect.

---

### Task 1: Asp Stance (gated entry with `stance`)

**Files:**
- Modify: `scripts/npc-gated-self.mjs` (`stance` in the allowed fields, boolean only), `data/npc-gated-self-abilities.json` (the entry), `data/schema/npc-gated-self-abilities.schema.json`, `scripts/npc-gated-self-apply.mjs` (a `deps.endOtherStance()` call before creating the effect when `entry.stance`), `scripts/dungeon-combat.mjs` (`endOtherStance` dep via `findActiveStanceEffectId`; not offered when already in the stance)
- Test: `tests/npc-gated-self.test.mjs`, `tests/npc-gated-self-apply.test.mjs`, `tests/dungeon-combat-gated-self.test.mjs`

**Interfaces:**
- Produces: the `stance: true` entry field (validator: boolean `true` only); `deps.endOtherStance() => Promise<boolean>` called by `applyGatedSelf` for a `stance` entry before `createEffect`; the Asp Stance entry.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print Irabel's `Fist` strike: `actor.system.actions` entry `slug`, its `damage({ getFormula: true })` string and its `item.system.damageRolls`; then (with the owner's agreement, scratch actor) the same after creating `Effect: Asp Stance (Irabel)`: expect the formula's type to read piercing; record on the ticket. If the formula still reads bludgeoning, report to the planner before changing code.
- [x] **Step 2: Write the failing tests:** the validator accepts `stance: true` and rejects other values; Asp Stance is offered to Irabel with no stance live, not while the Asp Stance effect is live, and offered while another stance is live (ending it first); the effect is created from the linked uuid with the gated flag; entering ends exactly the other stance effect and nothing else; the Monk feat's text (hash differs) is not matched; a changed hash disables the entry; other gated entries unchanged. Fixtures carry the live effect shape (`_stats.compendiumSource`, `system.traits.value`) beside the compendium shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-gated-self.test.mjs tests/npc-gated-self-apply.test.mjs tests/dungeon-combat-gated-self.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2272): Asp Stance gated entry with stance replacement`.

---

### Task 2: Irabel's Flurry of Blows, architecture and version

**Files:**
- Create: `scripts/npc-two-strike.mjs`, `data/npc-two-strike-abilities.json`, `data/schema/npc-two-strike-abilities.schema.json`
- Modify: `scripts/dungeon-combat.mjs` (the `twoStrike` vocabulary branch for non-character actors, the dispatch to `executeTwoUnarmedStrikes`, the stance rider), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/npc-two-strike.test.mjs` (new), `tests/dungeon-combat-two-strike.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `validateTwoStrikeTable(raw) => { entries, problems }`, `loadTwoStrikeTable()`, `twoStrikeEntryFor(item, table)` (name + hash), `bothHitSameTarget(outcomes) => boolean` (pure: exactly two outcomes, both success or critical success), and the `twoStrike` vocabulary and execution dispatch.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print Irabel's `actor.system.actions` entries (`slug`, `isUnarmedMeleeStrike`, `strikeUsable`) and confirm `unarmedStrikeActionFor` returns her `Fist`; record on the ticket (the specifier's owner-review point: the combine helpers with NPC strike data).
- [x] **Step 2: Write the failing tests:** table validation (hash match, `heldBy`, the strikes count 2, the rider shape; a changed hash disables it); the Flurry is offered once per round to each opponent in reach with line of sight, not out of reach, not a second time in the round, not to a character actor, not for the Monk feat; executing makes two Strikes at MAP and MAP + 1 step, combines damage into one application (one instance per type, piercing while the stance is live), and applies Sickened 1 only when both hit and the stance effect is live; one hit, a miss, no stance, or a defeated target applies none; the first hit certain to defeat skips the second Strike; a missing Strike at execution time spends nothing. Fixtures use live-shaped NPC strike actions and held rolls.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-two-strike.test.mjs tests/dungeon-combat-two-strike.test.mjs` FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (the new `scripts/npc-two-strike.mjs` and its imports go into `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-two-strike.test.mjs tests/dungeon-combat-two-strike.test.mjs tests/npc-gated-self.test.mjs` plus the player-side Flurry tests (`tests/flurry-of-blows*.test.mjs`, name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2272): Irabel's Flurry of Blows with the Asp Stance rider (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2272, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** yes: a new `scripts/npc-two-strike.mjs`; Task 2 refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Irabel enters Asp Stance (another stance ends) and her fist damage rolls piercing with +1 AC; her Flurry makes two Strikes with the second at the next MAP step, combines the damage in one application and Sickens 1 the target when both hit; a second Flurry in the round is not offered; after the combat the stance is gone.
- **Owner-review points:** (1) the combine helpers are the player-side ones reused on NPC strike data (live gate); (2) the damage-type change is carried by the system's alteration, so the applied damage is piercing while the raw `damageRolls` read (sound context only) stays bludgeoning; (3) a new `npc-two-strike-abilities` table is added for the Flurry.
