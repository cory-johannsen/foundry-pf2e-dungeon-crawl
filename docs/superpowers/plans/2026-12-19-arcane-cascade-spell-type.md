# Arcane Cascade Spell Type Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Magus who cast a spell this turn is offered Arcane Cascade once per damage type that spell could deal (plus force); the trail (`arcaneCascadeType`) records the type the stance actually carries, whoever chose it.

**Architecture:** `scripts/arcane-cascade-type.mjs` stamps all of the spell's damage types and exports a resolver for the fresh stamp; `scripts/feat-effect-choices.mjs` (PR #3145's `CHOICE_EFFECT_ALLOWLIST`, `restrictChoices`) gets a `choicesFrom: "lastSpellCast"` entry kind resolved by its two callers; `recordStanceType` reads the effect's own selection first. No code goes in `scripts/dungeon-combat.mjs` (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-arcane-cascade-spell-type-design.md` (#3146)

**Depends on:** PR #3145 (#3134: `scripts/feat-effect-choices.mjs` `arcane-cascade` entry with `allowedChoices: ["force"]`, `restrictChoices` called at `scripts/combat-leaves-2.mjs:949` and in `applyChoice`) merged. Re-read both files before Task 2.

## Global Constraints

- Rule (pf2e 8.7.2 Arcane Cascade): "If you Cast a Spell and then enter Arcane Cascade on the same turn, you can change the damage from the stance to any one damage type that spell could deal instead of force." The effect's `ChoiceSet` lists force, the physical types, the energy types, mental, poison, spirit, vitality, void and weapon damage.
- Stamp: `lastSpellCast: { round, turn, type, types }`; `type` (the first) stays for the Spellstrike trail; `types` is every damage type of the spell. The helper already exists: `spellFirstDamageType(spell)` returns `{ type, all }` (`scripts/spellstrike.mjs` ~line 237), so `types = spellFirstDamageType(message.item).all`; no new `spellDamageTypes` function (a deviation from the spec's wording, same behaviour). A spell with no damage type records no `types` (and no stamp at all, as now).
- Offered choices: force plus each type in a stamp from this very round and turn that is also a legal option of the effect's `ChoiceSet`; an offered type outside the options is dropped; no fresh stamp or no types gives force only, as now. "Weapon damage" is never offered to the AI. The model chooses; the choice is baked into the effect's `ChoiceSet` selection as for the other choice feats; vocabulary entries read "Arcane Cascade (fire)", etc. (cap `CHOICE_ENTRIES_PER_FEAT_CAP` = 8).
- Trail: `recordStanceType` reads the effect's own selection first (`flags.pf2e.rulesSelections.stanceArcaneCascade`, the system's record) and falls back to the stamp's first type; the owner approved this changes what a player's trail uses when they picked a non-first type. Read the real selection key in Task 1 and use the actual key, not this plan's name, if they differ.
- The cast-card shape `arcane-cascade-type.mjs` documents as unverified live (`flags.pf2e.origin.type === "spell"`, `message.item`, `speaker.actor`) is checked on a live Magus in Task 1 before relying on it.
- Out of scope: choosing a type by the foe's weaknesses (the model chooses), entering the stance with no cast (force only).
- Runtime change (`scripts/`): world reload. No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/plain shape | How checked |
|---|---|---|---|
| cast card | ChatMessage with `flags.pf2e.origin.type === "spell"`, `message.item` the spell, `speaker.actor` | n/a | Task 1 Step 1 (live Magus, read-only; if none exists in the world, the ops-verifier checks a cast by a scratch Magus in the zz scope after the PR) |
| spell damage | `spell.system.damage` object keyed by id: `{ formula, kinds, damageType }` (`spellDamageEntries` in `scripts/spellstrike.mjs` reads it) | pack spell JSON, same | existing `spellFirstDamageType` tests |
| stamp | actor flag `flags.pf2e-dungeon-crawl.lastSpellCast` `{ round, turn, type, types }` | n/a | Task 2 |
| effect selection | `item.flags.pf2e.rulesSelections.<flag>` (string) on the created effect | pack effect `ChoiceSet` with `flag` | Task 1 Step 2 reads the real `flag` name from the Arcane Cascade effect's ChoiceSet rule |

Fixtures: a live Magus actor, the `lastSpellCast` flag, a spell's damage parts as the live item carries them and the effect's `rulesSelections`, next to the compendium shape.

## Review Focus

- A fire-and-cold spell cast this turn offers force, fire and cold; cast last turn or no spell offers force only. Task 2.
- A spell with no damage type offers force only. Task 2.
- A stale or forged pick (a type not currently offered) is refused by `applyChoice`. Task 2.
- A player who picked cold from a fire-and-cold spell gets `arcaneCascadeType` cold, not fire. Task 3.
- Stance created with no selection and a fresh stamp keeps recording the stamp's first type (today's behaviour). Task 3.

---

### Task 1: Verify the shapes

- [ ] **Step 1 (read-only live gate):** on a live Magus (or via the pack, if none), read a spell cast card's `flags.pf2e.origin.type` and `message.item` damage shape; paste on #3146. If none exists live, record that and rely on the ops-verifier's post-merge check.
- [ ] **Step 2:** From `~/pf2e-data/packs/pf2e` read Arcane Cascade's effect (`Stance: Arcane Cascade`): its `ChoiceSet` `flag`, option values and `rulesSelections` key; record the key in the test fixture `tests/fixtures/arcane-cascade-real.json` (exists from #3145; extend it).

### Task 2: All types in the stamp, dynamic choices

**Files:**
- Modify: `scripts/arcane-cascade-type.mjs` (`stampSpellCast` writes `types`; new export `freshSpellTypes(actor, combat): string[]` returning the stamp's `types` when its round and turn equal the combat's, else `[]`), `scripts/feat-effect-choices.mjs` (the `arcane-cascade` entry becomes `choicesFrom: "lastSpellCast"` with no `allowedChoices`; `restrictChoices(options, config, ctx = {})`: for `choicesFrom: "lastSpellCast"` keep options whose value is `"force"` or in `ctx.spellTypes`), `scripts/combat-leaves-2.mjs` (the caller at ~949 passes `{ spellTypes: freshSpellTypes(actor, combat) }`), `applyChoice` in `scripts/feat-effect-choices.mjs` (a `ctx` parameter threaded to its `restrictChoices` call, with the call site in `combat-leaves-2.mjs` passing it)
- Test: `tests/arcane-cascade-type.test.mjs`, `tests/dungeon-combat-arcane-cascade-offer.test.mjs`, `tests/choice-granted-item-effects-coverage.test.mjs`, `tests/feat-effect-choices.test.mjs` (the real name via `ls tests | grep -i "effect-choices\|choice-effect"`)

**Interfaces:**
- Produces: `freshSpellTypes(actor, combat): string[]`; `restrictChoices(options, config, ctx?: { spellTypes?: string[] })`.

- [ ] **Step 1: Write the failing tests:** `stampSpellCast` stores `types` (a fire-and-cold spell stores both, `type` is the first) and still stores nothing for a spell with no type; `freshSpellTypes` returns the types for the same round and turn and `[]` for another turn or no stamp; the offer for a Magus with a fresh fire+cold stamp lists Arcane Cascade (force), (fire) and (cold); with no fresh stamp lists force only; a spell type outside the ChoiceSet's options (an invented type) is dropped; `applyChoice` accepts a currently offered type and returns `null` for one not offered; the 3145 tests (force-only, static `allowedChoices` entries of other feats) still pass.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/arcane-cascade-type.test.mjs tests/dungeon-combat-arcane-cascade-offer.test.mjs`. **Step 3: Implement. Step 4: Run** those plus `tests/dungeon-combat-arcane-shroud.test.mjs tests/choice-granted-item-effects-coverage.test.mjs`, PASS. **Commit** `feat(#3146): offer Arcane Cascade in each type the cast spell could deal`.

### Task 3: The trail follows the chosen type

**Files:**
- Modify: `scripts/arcane-cascade-type.mjs` (`recordStanceType`: when the effect carries a selection (`item.flags?.pf2e?.rulesSelections?.<key>`, a non-empty string) record it as `arcaneCascadeType` provided the stamp is fresh; if the stamp is not fresh the existing rule (clear the record) applies: a selection with no cast this turn is force, which is the trail's default anyway; with no selection use the stamp's `type` as today)
- Test: `tests/arcane-cascade-type.test.mjs`

- [ ] **Step 1: Write the failing tests:** a fresh fire+cold stamp and an effect whose `rulesSelections` is cold records `cold`; with no selection records `fire` (the first); a selection outside the stamp's `types` records nothing wrong (it records the selection only when it is in `types`, else falls back to the stamp's first type); a stale stamp clears the record as today; an effect with no `rulesSelections` object does not throw.
- [ ] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `fix(#3146): the Spellstrike trail follows the Arcane Cascade type chosen`.

### Task 4: Gate and PR

- [ ] **Step 1:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs`; green.
- [ ] **Step 2:** PR "Refs #3146, #3134, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3146 to `in review`, then `verification`. Deployment impact: `scripts/`, a world reload. The ops-verifier checks live in the zz scratch scope (with `noRewards` and `holdAi` set): a scratch AI Magus casts a fire-and-cold spell and is offered Arcane Cascade in force, fire and cold; the chosen type shows on the stance and in `arcaneCascadeType`.

## Self-review

Spec design 1 Task 2; 2 Task 2; 3 Task 2; 4 Task 3; 5 Global Constraints. Testing paragraph: Tasks 2-3; the live shape check is Task 1. Architecture impact none expected (`arcane-cascade-type.mjs` gains no import; if it does, run `update-architecture-docs`).
