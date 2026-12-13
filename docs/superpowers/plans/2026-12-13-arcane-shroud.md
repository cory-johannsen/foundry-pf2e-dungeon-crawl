# Arcane Shroud Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Magus with Arcane Shroud who enters Arcane Cascade is offered the aftereffect: a choice among the spells listed on the feat's module flag, whose effect is applied to the Magus until the end of the Magus's next turn (False Vitality and Resist Energy at 4th rank from level 18), ending early when the stance ends and, for Invisibility, on a hostile action.

**Architecture:** A reviewed entry in `FEAT_ALLOWLIST`/`FEAT_STATE_META` (`scripts/feat-action-allowlist.mjs`, the Elemental Transformation path), a new pure module `scripts/arcane-shroud.mjs` (flag reader, effect builders, end-condition check), a hook at the end of `executeSelfEffectFeat` (`scripts/dungeon-combat.mjs` ~25263, which already applies stance effects and replaces the previous stance), and an end-of-turn / stance-removal check using `inArcaneCascade` (`scripts/sustaining-steel.mjs`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-arcane-shroud-design.md`; builds on #1871/#1872 (`inArcaneCascade`), #2166's own-event idea (see Planner findings) and #2227's item-flag pattern.

## Global Constraints

- The feat: Arcane Shroud (Magus 14, `actionType` passive, no `actions.value`, traits concentrate and magus, `rules: []`), description hash **`ARCANE_SHROUD_HASH`** (the worker computes it with `descriptionHash` from `feats/class/magus/level-14/arcane-shroud.json`; a changed text disables the entry). It is not an action: it is never in the action vocabulary; it rides on the stance entry.
- The chosen spells: module flag `flags.pf2e-dungeon-crawl.arcaneShroudChoices` on the **feat item**, an Array of up to six slugs from `false-vitality`, `fleet-step`, `invisibility`, `mountain-resilience`, `resist-energy`, `see-the-unseen` (three after one selection, six after the second; anything else is dropped). Read with `item.getFlag(MODULE_ID, key) ?? item.flags?.[MODULE_ID]?.[key]`. The module never sets it; the GM or the owning player does. A missing, non-Array or empty (after filtering) flag: the aftereffect is not offered and the audit says why ("Arcane Shroud: no choices flagged").
- The trigger: when the Magus **enters Arcane Cascade** through `executeSelfEffectFeat` (the stance item's effect applied; `candidate`'s item slug `arcane-cascade`), after the stance effect and the replaced-stance cleanup, if the actor holds the entry's feat and has flagged choices, the aftereffect choice is made: the AI picks one flagged spell (deterministic: the first in the fixed order above that is not already active; no model call), a player Magus gets a prompt through `requestPlayerReactionDecision`-style choice (the worker mirrors the existing character reaction prompt) with the flagged spells as options. Not an action; no slot, no cost.
- The effect applied per spell (through `agentSelfEffectSource`, tagged `agentSelfEffect`, origin the Magus), duration overridden to `{ value: 1, unit: "rounds", expiry: "turn-end" }` with `start` taken from the Magus's initiative (the `agentSelfEffectSource` behaviour at ~25222), i.e. until the end of the Magus's next turn:
  - **False Vitality, Fleet Step, Mountain Resilience, See the Unseen, Resist Energy**: the compendium effects exist (`spell-effects`: `spell-effect-false-vitality`, `-fleet-step`, `-mountain-resilience`, `-see-the-unseen`, `-resist-energy`); the planner read their rules: False Vitality `TempHP` `10 + (@item.level - 2) * 3`, Resist Energy `ChoiceSet` (acid, cold, electricity, fire, sonic; flag `resistEnergyType`) then `Resistance` `ternary(gte(@item.level,7),15,ternary(gte(@item.level,4),10,5))`. The effect's `system.level.value` is the spell rank: **2** by default and **4** for False Vitality and Resist Energy when the Magus is level 18 or higher (`actor.system.details.level.value >= 18`). Resist Energy's ChoiceSet is pre-answered (`flags.pf2e.rulesSelections.resistEnergyType` set to the chosen energy type; the AI picks the type of the most recent energy damage taken else fire; a player picks), because an unanswered ChoiceSet would prompt.
  - **Invisibility has no compendium effect** (`spell-effects` has none): a hand-built effect in `scripts/arcane-shroud.mjs` named "Effect: Arcane Shroud (Invisibility)", rules `[{ key: "GrantItem", uuid: conditionItemUuid("invisible"), inMemoryOnly: true }]` (the `hear-and-understand.mjs` pattern), the same duration, flag `agentSelfEffect: true` plus `arcaneShroudInvisibility: true`.
- Ending early: (a) when the stance ends: at the Magus's turn boundaries and on removal of the stance effect (`deleteItem` of the stance effect), every Arcane Shroud effect (flag `arcaneShroud: true` on the effects it creates) is deleted when `inArcaneCascade(actor) === false` (null/unreadable leaves them); (b) Invisibility also ends on the Magus's hostile action: the worker reuses the module's existing hostile-action path (`isHostileCheckContext`/`hostileTargetIdsOf` in `scripts/antagonize.mjs`, which Hear and Understand-style effects and `npc-ambush.mjs` end on) and adds the `arcaneShroudInvisibility` effect to what it removes; if no reusable path exists for self-effects, Task 3 adds the one hook and says so.
- The card: names the spell, its rank (2 or 4) and "until the end of <Magus>'s next turn".
- Left out: a prompt for choosing the three spells when taking the feat; changes to how character feats are chosen.
- Runtime change (`scripts/`, `data/` if the audit fixture changes): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2240, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "passive"`, `actions.value: null`, `rules: []`, traits concentrate, magus | prepared feat item in `actor.itemTypes.feat`; flags on `item.flags["pf2e-dungeon-crawl"]`, or `item.getFlag` |
| the flag | n/a | an Array of slug strings (or absent); JSON via flags, so never a Set |
| the stance effect | "Stance: Arcane Cascade" effect with **no `system.slug`**, derived slug `stance-arcane-cascade` | `actor.itemTypes.effect`; `inArcaneCascade` returns true/false/null |
| the spell effects | `system.level.value` is the effect/spell rank; `duration` `{ unit, value, expiry: "turn-start", sustained }` (8 hours, 1/10/20 minutes) | created on the actor via `createEmbeddedDocuments("Item", [agentSelfEffectSource(...)])`; the system evaluates `@item.level` from the effect's own `system.level.value` |
| Resist Energy choice | `ChoiceSet` flag `resistEnergyType` | `flags.pf2e.rulesSelections.resistEnergyType` string on the created effect |
| the Magus's level | n/a | `actor.system.details.level.value` Number |
| the stance entry | n/a | `executeSelfEffectFeat(combatant, candidate)` with `candidate.itemId`; the item's `slug` `arcane-cascade`, traits include `stance` |

Type branches: flag absent, empty, partly invalid, three or six entries; level 17 vs 18; each of the six spells (five compendium effects, one hand-built); AI vs player Magus; stance still active vs ended at turn boundary; Invisibility with and without a hostile action. Each is in the tests, with the live shapes (derived slug, Array flag via `getFlag` and via `flags`) beside the compendium shape.

## Review Focus

- No flag or an empty flag offers nothing and says why (Task 1).
- A flag naming a spell outside the six, or duplicates, is filtered (Task 1).
- False Vitality and Resist Energy are rank 4 at level 18 and rank 2 at level 17 (Task 2).
- The effect ends at the end of the Magus's next turn, when the stance ends, and (Invisibility) on a hostile action (Task 3).
- Entering the stance twice does not stack two Arcane Shroud effects (Task 2).

## Planner findings

- **The spec's "#2166 own-event trigger" does not fit:** #2166's `turnStart` trigger is an NPC own-event (`emitOwnEvent`); a Magus is a character and the stance is applied by `executeSelfEffectFeat` (the stance path at ~25263 handles `stance` traits and replaced-stance cleanup), so the aftereffect hooks there. No new own-event trigger is added.
- **Invisibility has no compendium effect** (the other five do), so it is hand-built, as the spec anticipated.
- **The compendium effects' durations are 8 hours to 1 minute**, so the plan overrides the duration to "until the end of the Magus's next turn" in `agentSelfEffectSource`'s merge.
- **Resist Energy carries an unanswered `ChoiceSet`**, the reason other module effects hand-build theirs (#1747); the plan pre-answers it instead.
- **The feat is passive** (no `actions.value`), so the spec's "cost from `system.actions.value`" does not apply.

---

### Task 1: The entry, the flag reader and the builders

**Files:**
- Create: `scripts/arcane-shroud.mjs`
- Modify: `scripts/feat-action-allowlist.mjs` (entry), `tests/fixtures/` audit fixture only if the character-feat audit lists it
- Test: `tests/arcane-shroud.test.mjs` (new), the allowlist test

**Interfaces:**
- Produces: `arcaneShroudChoices(featItem) => string[]` (filtered to the six, deduplicated, in fixed order); `ARCANE_SHROUD_SPELLS` (the six slugs with `uuid`, `baseRank`, `heightens` for each); `arcaneShroudRank(slug, level) => 2 | 4`; `buildArcaneShroudEffect({ slug, level, energy }) => effectSource` (compendium effect resolved by the caller; the Invisibility builder is local); `shroudEffectsToEnd(actor, { stance, hostile }) => itemId[]`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a Magus's Arcane Shroud feat item (`flags`, `system.rules`), the `slug` of "Stance: Arcane Cascade", and one compendium effect's `toObject()` `system.level` and `rules`; record on the ticket. Compute `ARCANE_SHROUD_HASH`.
- [ ] **Step 2: Write the failing tests:** the allowlist has the entry and a drifted text disables it; `arcaneShroudChoices` returns `[]` for an absent, non-Array or empty flag, filters unknown slugs and duplicates, and returns up to six; `arcaneShroudRank("false-vitality", 18)` is 4 and `(…, 17)` is 2, `resist-energy` the same, `fleet-step` stays 2 at level 18; the Invisibility builder grants the invisible condition in memory and carries both flags; the Resist Energy builder pre-answers `rulesSelections.resistEnergyType`; every builder overrides the duration to one round, `turn-end`.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/arcane-shroud.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2240): Arcane Shroud entry and effect builders`.

---

### Task 2: The stance-entry offer

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyArcaneShroudAftereffect`, the call at the end of `executeSelfEffectFeat`'s stance branch)
- Test: `tests/dungeon-combat-arcane-shroud.test.mjs` (new)

**Interfaces:**
- Produces: `applyArcaneShroudAftereffect(combat, combatant, stanceItem, deps = {}) => Promise<{ applied: boolean, text: string | null, note: string | null }>` (never throws; `deps.choose` picks the spell for a player).

- [ ] **Step 1: Write the failing tests:** entering Arcane Cascade with the feat and a three-spell flag applies exactly one chosen effect with the chosen spell; no feat, a drifted text, no flag or an empty flag applies nothing (the empty case returns the audit note); entering another stance does nothing; level 18 False Vitality is rank 4 and level 17 rank 2; Resist Energy has its energy type pre-answered and no prompt; a second entry replaces rather than stacks (an existing `arcaneShroud` effect is deleted first); a failing effect creation is logged and does not undo the stance; the card names the spell and rank.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2240): Arcane Shroud aftereffect on entering Arcane Cascade`.

---

### Task 3: Ending early, architecture and version

**Files:**
- Modify: `scripts/arcane-shroud.mjs` / `scripts/dungeon-combat.mjs` (the turn-boundary and stance-removal checks, the hostile-action end), `scripts/module.mjs` (registering the `deleteItem` hook if needed), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/arcane-shroud.test.mjs`, `tests/dungeon-combat-arcane-shroud.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `endArcaneShroudEffects(combat, combatant, reason) => Promise<number>` (deletes the effects `shroudEffectsToEnd` lists, returns the count, never throws).

- [ ] **Step 1: Write the failing tests:** at the Magus's turn boundary with the stance gone (`inArcaneCascade` false) every Arcane Shroud effect is deleted; with the stance present they stay; with `inArcaneCascade` null (unreadable) they stay; removing the stance effect deletes them at once; a hostile action by the Magus deletes only the Invisibility effect; effects from other sources are untouched; a failing delete is logged.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement,** then run `update-architecture-docs` (the new `scripts/arcane-shroud.mjs` and its import edges go into `docs/architecture.md` in the same PR).
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/arcane-shroud.test.mjs tests/dungeon-combat-arcane-shroud.test.mjs` plus the stance-effect and Sustaining Steel tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2240): Arcane Shroud (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2240, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new module and its import edges; Task 3 updates `docs/architecture.md` through `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` (and `data/` if the audit fixture changes): world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** on a level 14 Magus with the feat and a three-spell flag, enter Arcane Cascade; the chosen spell's effect appears and lasts to the end of the Magus's next turn; at level 18 False Vitality is 4th rank; leaving the stance removes it; Invisibility ends when the Magus attacks.
- **Owner-review points:** (1) the flag is honour-system; (2) Invisibility is a hand-built effect (no compendium effect exists); (3) the AI picks the first not-active flagged spell deterministically.
