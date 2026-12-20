# Call Dancers and Body Shield Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Laruhao's Call Dancers is offered and heals the Dancing Night Parade 30 HP; Body Shield stays never offered with its real reason and the audit golden says so.

**Architecture:** One hash-pinned entry in `data/npc-ally-area-effects.json` using the EXISTING `nameMatches` filter (it already matches an ally by name, slug or the compendium source id, `actorMatchesNames` in `scripts/npc-ally-area-table.mjs`, #1967/#2468), so no new filter and no validator change. Body Shield's reason replaces the pointer to #1758 in `LEFT_OUT` of `scripts/npc-ally-single-table.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-body-shield-call-dancers-design.md` (#3142)

**Depends on:** PR #3141 (#1946 build; it edits the same tables' filters and `LEFT_OUT`) merged; rebase on it and re-read the files before Task 2.

## Global Constraints

- **Deviation from the spec, with its reason:** the spec adds a new `identity` filter (`{ type: "identity", slugs: [...] }`). `nameMatches` already is that filter: it reads the actor's `name`, `slug`/`system.slug` and the last segment of `_stats.compendiumSource` (the compendium actor `_id`, so a renamed copy still matches) and the validator already accepts it. Adding a second filter for the same thing would duplicate the reading code. The plan therefore uses `{ type: "nameMatches", value: ["Dancing Night Parade", "<its 16-character pack id>"] }` (#2468's `nameOnlyMatchLists` check requires the pack id). The specifier was told; if they insist on a new `identity` filter, only Task 2's filter line and the validator change.
- Call Dancers (Laruhao, 2 actions, traits auditory and healing): "restoring 30 Hit Points to the dancing night parade." Entry: `cost: 2`, `distanceFeet: "scene"` (the text gives no range; `SCENE_RANGE`, as Commanding Shout and Stoke the Fervent), `includeSelf: false`, `heal: { formula: "30", includeSelf: false, ignoreImmunity: true }` (the table's reviewed healing shape; the ability carries the `healing` trait, not `mental`), filters `[{ type: "hears", understand: false }, { type: "nameMatches", ... }]` (the `auditory` trait needs a target that can hear: `hears` is the existing filter; a deaf parade is skipped). A defeated parade is not a target.
- Whole-or-nothing: the entry covers every benefit in the text (the heal).
- Body Shield (Favored Thrall, 1 action): never offered. Reason, one sentence: a Stride that must end adjacent to one of two named creatures (Ilnaphrae or Xarbaene), then a +1 circumstance AC and cover adjustment for the vampires adjacent at that moment, ending when they are not; no module family does a Stride-to-a-named-creature followed by a neighbours buff, and it serves one creature in one adventure. Gaps that would unlock it: a Stride-ending-adjacent-to-a-named-creature destination and a "vampire" recipient filter on the single-ally table. Protect the Lord (the Thrall's reaction) is out of scope.
- The audit golden `tests/fixtures/npc-self-ability-audit.json` is regenerated with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`; an ability recorded as never offered must leave its `UNMODELED_TARGET_GROUPS` group in `tools/npc-self-audit.mjs` and get an explicit `{ neverOffered: ... }` entry in `SCREEN_ABILITY_TICKETS`, with the two count assertions in `tests/npc-self-parse-coverage.test.mjs` updated (see the #3046 plan); a modelled ability's row gets a family and its `abilityTickets` entry goes. Call Dancers (a table entry) is group A's ability: it leaves the group as modelled.
- Runtime change (`data/`, `scripts/` list): world reload. No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| ally identity | world actor: `name`, `slug`, `system.slug`, `_stats.compendiumSource` (a uuid whose last segment is the actor `_id`), token actor `flags.core.sourceId` | pack JSON `_id`, `name`, `system.slug` | `actorMatchesNames`; Task 1 Step 1 reads the Dancing Night Parade's pack `_id` and prints a live copy's `_stats.compendiumSource` read-only |
| HP | `actor.system.attributes.hp.value/max` (troop: 450) | same | existing heal path of the area table |
| hearing | `notDeafened`/`hears` read conditions (`deafened`) | n/a | `allyMatchesBuffFilter` |

Fixtures carry a live troop actor (`_stats.compendiumSource`, HP) beside the compendium shape.

## Review Focus

- A renamed Dancing Night Parade (compendium source set, different name) is still healed. Task 2.
- A deaf parade, a defeated parade and an ally with another identity are not healed; the heal caps at maximum HP. Task 2.
- A changed description disables the entry. Task 2.
- Body Shield stays unoffered through the real parse/offer path. Task 3.

---

### Task 1: Read the real texts

**Files:**
- Modify: `tests/fixtures/npc-self-ability-slice.json` and `tests/fixtures/npc-ally-area-slice.json` (the real Call Dancers and Body Shield items)

- [x] **Step 1:** From `~/pf2e-data/packs/pf2e` read Laruhao's Call Dancers and the Thrall's Body Shield (action count, `descriptionHash`, linked effect), and the Dancing Night Parade actor (`_id`, name, `system.slug`, level 19 troop). Print a live copy's identity fields read-only (foundry-rest skill) and paste on #3142. If the text differs from the Global Constraints, stop and message the planner.
- [x] **Step 2: Commit** `test(#3142): the real Call Dancers and Body Shield items`.

### Task 2: Call Dancers

**Files:**
- Modify: `data/npc-ally-area-effects.json` (one entry modelled on Stoke the Fervent's `"scene"` range and a heal entry such as Healing Pulse's `heal` shape; `key` `ally-area|call-dancers`), `scripts/npc-ally-area-table.mjs` (remove nothing: Call Dancers is not in this file's `LEFT_OUT`; confirm with grep)
- Test: `tests/npc-ally-area-table.test.mjs`, `tests/npc-ally-area-apply.test.mjs`, `tests/dungeon-combat-ally-area-filters.test.mjs`, `tests/npc-ally-area-name-only.test.mjs`

- [x] **Step 1: Write the failing tests:** the entry validates and matches Laruhao's real item by hash and action count; `nameOnlyMatchLists` does not flag it (pack id present); Review Focus cases with live- and compendium-shaped actors; a heal of 30 on a parade at 440/450 gives 450.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-ally-area-table.test.mjs tests/npc-ally-area-apply.test.mjs tests/dungeon-combat-ally-area-filters.test.mjs tests/npc-ally-area-name-only.test.mjs`. **Step 3: Add the entry. Step 4: Run** those plus `tests/npc-ally-area-vocabulary.test.mjs tests/npc-ally-area-parse.test.mjs`, PASS. **Commit** `feat(#3142): Call Dancers`.

### Task 3: Body Shield, golden and gate

- [x] **Step 1: Write the failing test** in `tests/npc-ally-single-table.test.mjs`: `LEFT_OUT` names Body Shield with the reason above (no mention of closed #1758) and the real item yields no offer.
- [x] **Step 2:** Update `LEFT_OUT` in `scripts/npc-ally-single-table.mjs`; update the audit tool and regenerate the golden as the Global Constraints say; diff: only Body Shield's and Call Dancers' rows and entries change.
- [x] **Step 3:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards; green. PR "Refs #3142, #1946, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3142 to `in review`, then `verification`. Deployment impact: `data/` (and the `scripts/` list), a world reload. The ops-verifier checks live in the zz scratch scope (with `noRewards` and `holdAi` set): Laruhao with a wounded Dancing Night Parade ally uses Call Dancers and it heals 30.

## Self-review

Spec design 1 Task 2 (with the filter deviation above); 2 Task 3; 3 Global Constraints. Testing paragraph: Tasks 2-3. Architecture impact none.
