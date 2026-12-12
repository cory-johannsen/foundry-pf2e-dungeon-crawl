# Feed on Sorrow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Popobawa and the Ndede use Feed on Sorrow: they regain 10 Hit Points for each enemy within 30 feet that has one of eleven listed conditions, to a maximum of 40.

**Architecture:** One reviewed entry in #1687's nearby-creature table (`data/npc-nearby-creature-abilities.json`) with a new optional `healPerMatch { amount, max }` field. The existing scan (`nearbyCreaturesFor`) already returns every matching creature once; the offer and the executor take its count instead of its nearest member.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-feed-on-sorrow-design.md` (#2033; follow-up from #1687)

## Global Constraints

- Real text (pf2e 8.7.2, identical on the Popobawa (Bestiary 3) and the Ndede; one entry, one `descriptionHash` computed from the real item): 1 action, traits concentrate, healing, occult, vitality; the item's own frequency is once per round (`max 1, per round`); "regains 10 Hit Points for each enemy within 30 feet (emanation) that has one of the following conditions, to a maximum of 40 Hit Points": Confused, Doomed, Dying, Enfeebled, Fatigued, Frightened, Sickened, Slowed, Stunned, Stupefied, Wounded.
- Entry shape: key `nearby-creature|feed-on-sorrow`, `cost 1`, `requirements: [{ type: "creatureNear", within: 30, relation: "enemy", filter: { states: [the eleven slugs: confused, doomed, dying, enfeebled, fatigued, frightened, sickened, slowed, stunned, stupefied, wounded] } }]`, `healPerMatch: { amount: 10, max: 40 }`, `reviewer`, `fixture { name, cost, descriptionHash }`. `healPerMatch` is exclusive with `healFormula`.
- Count: the creatures the requirement's scan returns, each once however many listed conditions it has; enemies only (`combatantOpponents`, as #1687 does); the user itself never counts; a creature beyond 30 feet (footprint-aware `pf2eDistanceFeet`) never counts.
- Heal: `min(max, amount x count)` applied as vitality healing through `applyNpcSelfHeal`, never above maximum HP (the helper clamps).
- Offered only when the count is at least 1, the user is below maximum HP, and the item's frequency allows it (the existing `isAbilityRecharged` and `item.system.frequency` checks in `nearbyCandidate`); the executor re-counts live and heals the live count.
- Foundry 14 only. Deployment impact: `scripts/` and `data/`: world reload on the GM client after the update, no restart. Architecture impact: none (existing files only). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).

## Review Focus

- **A dying PC.** `nearbyCandidate` builds its creature list with `!c.isDefeated`. If the module or PF2e marks a dying player character as defeated, "Dying" would never count. The worker checks how a dying PC combatant reads and, if it reads defeated, includes a defeated combatant in this entry's count only when it carries the `dying` condition (never a dead one or a defeated NPC); Task 2 pins both cases.
- Five qualifying enemies heal 40, not 50; one heals 10; an enemy with two listed conditions counts once; a condition outside the list, an ally and an enemy at 35 feet do not count (Task 1 and 2 tests).
- A full-HP creature and a zero count are never offered (using it would heal nothing).
- A second use in the same round is refused and the next round allows it (the existing frequency path; Task 2 test).
- A changed item text (hash mismatch) disables the entry for both creatures.

## Planner findings

- **The scan returns hits, not a count, but the count is just its length.** `nearbyCreaturesFor(predicate, self, creatures, ctx)` (`npc-nearby-creature.mjs:95`) returns one hit per qualifying creature (a creature is tested once, `filter.states.some(...)`), so no scanner change is needed; `nearbyCandidate` (`dungeon-combat.mjs:~16047`) currently takes `pickNearest` of the first predicate's hits. For an entry with `healPerMatch` it keeps every hit and returns `{ entry, hit: pickNearest(hits), count: hits.length }` (`hit` stays so `describeNearbyEntry` and the existing candidate shape work; `targetId` stays null because there is no rider).
- **The executor re-resolves live** (`applyNpcNearbyCreature` path, `:25249`), so it uses the live `count`; `applyNearbyCreature` (`npc-nearby-creature-apply.mjs:20`) gets `ctx.count` and a `healPerMatch` branch beside `healFormula`.
- **Audit.** `tools/npc-self-audit.mjs:213-214` builds its "never offered" rows from `NEARBY_LEFT_OUT`, so removing Feed on Sorrow from `LEFT_OUT` (`npc-nearby-creature.mjs:23`) makes the audit pick it up through the `nearbyCreature` handler (`:316`); the specifier's "re-point 1687 to 2033" is therefore a `LEFT_OUT` removal plus a fixture regeneration (`UPDATE_NPC_SELF_AUDIT=1`), and a `// #2033` comment where #1687 is mentioned for it. `tests/npc-self-parse-coverage.test.mjs:202` (the `neverOffered` expectation) and `tests/npc-nearby-creature-table.test.mjs:32,70-77` are updated accordingly.

---

### Task 1: Table grammar and the count-based heal

**Files:**
- Modify: `scripts/npc-nearby-creature.mjs` (`entryProblems`: `healPerMatch`; `describeNearbyEntry`; remove Feed on Sorrow from `LEFT_OUT`), `scripts/npc-nearby-creature-apply.mjs` (the `healPerMatch` branch), `data/schema/` nearby schema (the table test names it), `data/npc-nearby-creature-abilities.json` (the entry)
- Test: `tests/npc-nearby-creature-table.test.mjs`, `tests/npc-nearby-creature-apply.test.mjs`

**Interfaces:**
- Produces: validator accepts `healPerMatch: { amount: positive integer, max: positive integer >= amount }` (no extra keys) and rejects it together with `healFormula`; `describeNearbyEntry(entry, name, hit, count?)` renders "regains 10 HP per enemy with a listed condition (N now, X HP)" when `healPerMatch`; `applyNearbyCreature(ctx, deps)` with `ctx.count` calls `deps.heal(String(Math.min(max, amount * count)))` and returns the usual `{ performed, healed, text, tone }`, `performed: false` for a count of 0.
- Entry: hash pinned to the real item (computed, not copied), the eleven slugs verified against `conditionitems` on 8.7.2.

- [ ] **Step 1: Write failing tests:** the validator cases above (also `max < amount`, a non-integer, an extra key); the shipped table has six entries and the Feed on Sorrow entry matches both the Popobawa and the Ndede item by hash and no other item; `LEFT_OUT` no longer names it (and still names the other three); `applyNearbyCreature` heals 10 for count 1, 40 for count 4 and count 5 (cap), nothing and `performed: false` for count 0, and passes the formula string to `deps.heal`; `describeNearbyEntry` text.
- [ ] **Step 2: Run** `npx vitest run tests/npc-nearby-creature-table.test.mjs tests/npc-nearby-creature-apply.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the validator, apply branch, describe text and the entry; update the JSON schema file the table test validates against.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#2033: Feed on Sorrow entry and count-based heal`.

### Task 2: The offer and the live re-count

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`nearbyCandidate` returns `count` for `healPerMatch` entries, null at zero count or full HP, and includes `dying` defeated combatants per Review Focus; `nearbyCreatureEntry` summary; the execute path passes `count` through `applyNpcNearbyCreature`)
- Test: `tests/dungeon-combat-nearby-count.test.mjs` (new); existing `tests/dungeon-combat-nearby*.test.mjs` stay green

**Interfaces:**
- Consumes: Task 1.
- Produces: `nearbyCandidate` result `{ entry, hit, count }` (`count` only for `healPerMatch` entries); the vocabulary entry's `summary` states the current count and heal.

- [ ] **Step 1: Write failing tests (real Popobawa item, fake combat):** zero qualifying enemies: not offered; one Frightened enemy: offered, executes and heals 10; five qualifying: heals 40; an enemy Frightened and Sickened counts once; an ally with a listed condition, an enemy at 35 feet and an enemy with only Blinded do not count; full HP: not offered; heals clamp at max HP; the item's frequency spent: not offered, next round offered; the live count at execute time (an enemy loses its condition between offer and execute) heals the lower amount; a dying PC combatant flagged defeated counts, a defeated NPC does not; a changed description (hash) disables the ability; the Ndede item behaves the same.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-nearby-count.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes in `nearbyCandidate` and the execute path.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-nearby*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#2033: offer Feed on Sorrow by the live count`.

### Task 3: Audit, fixtures and release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `UPDATE_NPC_SELF_AUDIT=1`), `tests/npc-self-parse-coverage.test.mjs` (`:202` and the offered/never-offered counts, with a `// #2033` comment), `tests/npc-nearby-creature-table.test.mjs` (the LEFT list drops Popobawa and Ndede, `BUILT` gains them), `module.json`

- [ ] **Step 1:** Run `npx vitest run`. Fix only failures this change causes: the two Feed on Sorrow rows move from never-offered to the `nearbyCreature` handler; update the minimum-offered count ratchet and the expectation at `:202` with a `// #2033` comment.
- [ ] **Step 2:** Regenerate the audit fixture and review its diff: only the Feed on Sorrow rows (two actors) and the totals change.
- [ ] **Step 3: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 4:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#2033: Feed on Sorrow (vX.Y.Z)`; merge with `Refs #2033` and `Refs #1687`, no closing keyword.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: a wounded Popobawa near two Frightened PCs uses Feed on Sorrow and regains 20; near none it does not offer it; it cannot use it twice in one round.
