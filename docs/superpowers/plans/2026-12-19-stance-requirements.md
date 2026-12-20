# Stance Requirements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every stance a player enters is checked against its own Requirements through a reviewed, hash-pinned table and a pure evaluator; a failing stance is removed and whispered; 37 stances are enforced and 7 are recorded as not enforceable.

**Architecture:** `data/stance-requirements.json` (37 hash-pinned entries of a closed predicate vocabulary) is read by a pure evaluator `scripts/stance-requirements.mjs` (`{ ok, failed }`, `ok: null` when unreadable); `scripts/stance-guard.mjs` (PR #3123) looks the stance up before its duplicate/replace logic. Mountain Stance's existing check moves into the table.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-stance-requirements-design.md (#3124)`

**Depends on:** PR #3123 (`scripts/stance-guard.mjs`, `scripts/mountain-stance.mjs`) merged. If it has not merged when the worker starts, wait; do not branch from its PR.

## Global Constraints

- Table is keyed by the feat's slug and pinned by `descriptionHash` (14 hex, `scripts/npc-prose-table.mjs`); a drifted text turns that entry off (stance allowed, no check), as for Mountain Stance. #2197's generic test (`tests/hash-pins-match-pf2e.test.mjs`, when built) covers every hash; until then the plan's tests compare each hash with the real feat.
- Predicate vocabulary is closed: `unarmored`, `wearingArmor`, `notEncumberedNoMediumHeavy`, `wieldingShield` (optional `baseItem`), `wieldingWeapon` (filters: `melee`/`ranged`, `baseItems`, `group`, `traits`, `hands`, `reload`), `onlyWielding`, `handsFree`, `notCondition`, `notTrait`. The validator rejects an unknown predicate or field.
- The 37 enforceable stances and their predicates are the spec's lists: unarmored only (16: Crane, Dragon, Ironblood, Jellyfish, Kaiju, Rain of Embers, Reflective Ripple, Rushing Goat, Six Pillars, Sky and Heaven, Stoked Flame, Stunt Performer, Tangled Forest, Tiger, Twisting Petal, Wolf), unarmored plus a weapon (2: Monastic Archer, Bullet Dancer), shield (4: Cenotaph, Everstand, Paragon's Guard, Buckler Dance), weapons (12: Lunging, Point Blank, Multishot, Haft Striker, Peafowl, Disarming and Dueling Dance (Fighter), Dueling Dance (Swashbuckler), Duelist's Form, Twinned Defense (Fighter and Swashbuckler), Whirlwind), armor or load (2: Tenacious, Stellar Dance), trait (1: Defy Hell, "You aren't unholy"). Mountain Stance (unarmored and touching the ground) keeps working; it is the 38th row of the table via the existing `mountainStanceRequirement` for the grounded half. The exact requirement wording of each is read from the real feat in Task 1, not from this plan.
- Not enforceable, recorded with reasons in a frozen `NOT_ENFORCEABLE_STANCES` list in `scripts/stance-requirements.mjs`: Anchor Stance (no per-token water reading), Forest's Heart and Jester's Gambol (attuned apparition skills), Intensified Element Stance (an elemental medicine record from daily preparations), Rough Terrain Stance (a terrain attunement this turn; it is also "only to enter"), Spear of Doom (damage-type history plus Doomed), Unified Stance (the united companion's distance).
- On failure: the new effect is removed, nothing else ends, and the actor and GMs get a whisper in Mountain Stance's form: "<Feat> needs you <requirement>, but <failed fact>, so the stance was not entered." An unreadable value (`ok: null`) allows the stance and puts the existing "could not be read, check by hand" note on the card.
- Only entering is enforced here; ending an active stance is #3129.
- Runtime change (`data/`, `scripts/`): world reload. No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/plain shape | How checked |
|---|---|---|---|
| worn armor | `actor.wornArmor` (ArmorPF2e or null); else `actor.itemTypes.armor` item with `system.equipped.carryType === "worn"` and `inSlot !== false`; category in `system.category` | item JSON `system.equipped` | `isUnarmoredForStance` (`scripts/mountain-stance.mjs`) already reads it; Task 1 Step 1 prints a live character's `wornArmor` and `heldShield` read-only |
| held shield | `actor.heldShield`, else a `shield` item with `carryType === "held"` | same | Task 1 Step 1 |
| held weapons | `actor.itemTypes.weapon` items with `system.equipped.carryType === "held"` and `system.equipped.handsHeld` (0, 1 or 2) | same | `heldItemsOf` and `handFree` (`scripts/combat-leaves-3.mjs`, #934) |
| weapon facts | `system.group`, `system.traits.value` (Array), `system.baseItem`, `system.range` (null when melee), `system.reload.value`, `system.usage.value` | same | Task 1 Step 2 reads each from the real feats' weapons |
| conditions | `actor.conditions` / `actorHasCondition(actor, slug)` (`fatigued`, `encumbered`) | n/a | existing helpers |
| traits | `actor.system.traits.value` (Array on both pc and npc) | same | Task 1 Step 1 |
| token | `tokenDocOf(actor)` (`scripts/mountain-stance.mjs`) | n/a | existing |

Each predicate has a live-shaped fixture and a compendium-shaped one.

## Review Focus

- A stance with no table entry, or a drifted text, is allowed and unchecked. Task 3.
- A requirement that cannot be read allows the stance and notes it (never a silent refuse). Task 2.
- Two same-named feats (Dueling Dance Fighter vs Swashbuckler) resolve to their own entries by hash. Task 3.
- The seven not-enforceable stances are never refused. Task 3.
- Mountain Stance behaves exactly as before. Task 3.

---

### Task 1: Read the real texts and live shapes

**Files:**
- Create: `tests/fixtures/stance-requirements-feats.json` (the 45 real feat items: slug, name, requirements text, `descriptionHash`)

- [x] **Step 1 (read-only live gate):** query one live character (foundry-rest skill, read-only) for `wornArmor`, `heldShield`, a held weapon's `equipped`, `system.range`, `system.reload` and `system.traits.value`; paste the shapes on #3124.
- [x] **Step 2:** From `~/pf2e-data/packs/pf2e/feats` collect every feat or action with the stance trait and a Requirements line; record slug, text and hash; confirm 45 and the spec's partition (37 + 7 + Mountain). If the counts differ, stop and message the planner.
- [x] **Step 3: Commit** `test(#3124): the real stance feats`.

### Task 2: The evaluator

**Files:**
- Create: `scripts/stance-requirements.mjs`
- Test: `tests/stance-requirements.test.mjs`

**Interfaces:**
- Produces: `evaluateStanceRequirement(entry, actor, tokenDoc): { ok: true|false|null, failed: Array<{ predicate, fact }> }`; `validateStanceRequirementTable(raw): { entries, problems }`; `stanceRequirementEntryFor(feat, table): entry|null` (slug and hash); `stanceRequirementMessage(featName, result): string`; `NOT_ENFORCEABLE_STANCES`; pure, no Foundry globals. `isUnarmoredForStance` and `touchingGround` are reused from `scripts/mountain-stance.mjs`.

- [ ] **Step 1: Write the failing tests:** each of the nine predicates passes and fails on a live-shaped actor (a `wornArmor` object, a held weapon with `equipped { carryType: "held", handsHeld: 1 }`, an `itemTypes` shape) and on the compendium shape; `onlyWielding` with an extra held item fails; `handsFree` counts `handsHeld`; `notTrait` reads `system.traits.value`; an unreadable input (missing `itemTypes`) gives `ok: null` unless another predicate already failed (then `ok: false`); the message is "Crane Stance needs you unarmored, but you are wearing armor, so the stance was not entered."; the validator rejects an unknown predicate or field and a bad hash.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/stance-requirements.test.mjs`. **Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#3124): the stance requirement evaluator`.

### Task 3: The table and the guard

**Files:**
- Create: `data/stance-requirements.json` (37 entries; each `{ key, name, featSlug, descriptionHash, requires: [predicate...], reviewer }`; hashes from Task 1's fixture); loader `loadStanceRequirementTable()` / `getStanceRequirementTable()` in `scripts/stance-requirements.mjs` following `loadCorpseTable` (fetch `modules/pf2e-dungeon-crawl/data/stance-requirements.json`, validate, log and continue on failure)
- Modify: `scripts/stance-guard.mjs` (before the duplicate/replace logic, for any stance effect: find the actor's matching feat, `stanceRequirementEntryFor`, evaluate, on `ok === false` delete the new effect, whisper, return `"refused"`; the Mountain Stance special case becomes a table entry plus the existing grounded read), `scripts/module.mjs` (load the table at ready, one line)
- Test: `tests/stance-guard.test.mjs`, `tests/dungeon-combat-mountain-stance.test.mjs`, `tests/stance-requirements-table.test.mjs` (create)

- [ ] **Step 1: Write the failing tests:** every entry validates and its hash equals the real feat's (Task 1 fixture); `handleStanceEffectCreated` refuses Crane Stance on an armored actor (effect deleted, one whisper, nothing else ended), allows it unarmored, allows a stance with no entry, allows a drifted-hash feat, allows with the card note when unreadable; Dueling Dance (Fighter) and (Swashbuckler) resolve to their own entries; each of the seven not-enforceable is allowed; Mountain Stance results are unchanged (the existing tests pass untouched).
- [ ] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the three files plus `tests/stance-guard.test.mjs` and the Task 2 file, PASS. **Commit** `feat(#3124): enforce every stance's requirements on entry`.

### Task 4: Docs and gate

- [ ] **Step 1:** Run `update-architecture-docs` (new `scripts/stance-requirements.mjs`, imported by `stance-guard.mjs`).
- [ ] **Step:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` together with the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs`; green. PR "Refs #3124, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3124 to `in review`, then `verification`. Deployment impact: `data/` and `scripts/`, a world reload. The ops-verifier checks live in the zz scratch scope: a character in armor entering Crane Stance is refused with the whisper; unarmored it enters.

## Self-review

Spec design 1 Tasks 2-3; 2 Task 2-3; 3 Task 1 and the table above; 4 Task 2. Left out (ending a stance) is #3129. Testing paragraph: Tasks 2-3.
