# Consume Soul (Obcisidaemon) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The obcisidaemon's Consume Soul is offered to the AI as three modes (Empower Spell, Empower Weapon, Healing) and resolves as the text says, with a stated choice heuristic.

**Architecture:** A reviewed entry (`data/npc-consume-soul.json`, pinned by `descriptionHash`) and one module (`scripts/consume-soul.mjs`) wired like #2316's Glide and #2272's two-Strike ability: one vocabulary entry per usable mode, a dispatch branch and an injected core (no import of `dungeon-combat.mjs`, #2388). Empower Weapon builds a module effect with a native `AdjustStrike` `property-runes` rule exactly as Maelstrom Flow does (`scripts/maelstrom-flow.mjs`, #2242); Empower Spell builds a status-bonus effect; Healing reuses `applyNpcSelfHeal`. The pack's own `Effect: Consume Soul` is not used (it opens a ChoiceSet prompt and an `item:slug:halberd` adjust the module cannot answer).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2832, split from the #1588 audit gap; design from the pack text). Refs #1588.

## Global Constraints

- Entry (pf2e 8.7.2, Pathfinder #192 / Monster Core 2, Obcisidaemon level 19; hash computed from the real item with `descriptionHash`): `Consume Soul`, `04a9d9251624fc`, 2 actions, trait divine, no frequency. Text: "The obcisidaemon consumes a soul from their cloak to gain one of the following effects. A soul consumed in this way can't be resurrected except by a wish ritual or a similarly powerful effect. **Empower Spell** The obcisidaemon gains a +2 status bonus to their spell DCs and spell attack modifiers until the end of their next turn. **Empower Weapon** The obcisidaemon's weapon gains the effects of a greater flaming, greater frost, greater shock, or wounding rune until the end of their next turn. **Healing** (healing, vitality) The daemon regains 8d8+64 Hit Points." The Ravener / Urbulinex and Python abilities named Consume Soul are different texts (different hashes) and are not entries.
- The soul consumed is not tracked: no cloak-soul count is read, and the "can't be resurrected" sentence is a GM note on the card.
- **The AI's mode choice** (the dispatcher's rule, owner-review point): (1) **Healing** when the creature is hurt, meaning current HP is at or below half of maximum HP; (2) otherwise **Empower Weapon** when it has a ready melee Strike with a real weapon item (the Halberd) and an enemy exists, choosing the rune the nearest enemy is weakest to (weakness value highest among greater flaming = fire, greater frost = cold, greater shock = electricity; wounding has no weakness), skipping a rune whose damage type the enemy is immune or resistant to (and `wounding` against an enemy immune to bleed or a non-living one); with no known weakness, the first listed rune that is not skipped (order: greater flaming, greater frost, greater shock, wounding); (3) otherwise **Empower Spell** when the creature has a spellcasting entry. A mode with no effect on the current state is never offered: Healing at full HP, Empower Weapon with no weapon Strike or every rune skipped, Empower Spell with no spellcasting entry, the same Empower mode while its effect is already on the creature (`flags.pf2e-dungeon-crawl.consumeSoul` marker: Empower Spell while a spell marker is on; Empower Weapon with a rune already marked on that weapon, though a different rune is legal), and all three when Consume Soul was already used this turn. **Healing is never blocked by a marker** (plan changed to follow the text: the text lets the creature consume another soul at any time, and the effect lasts through its next turn, exactly when it would need to heal). Exactly one mode (the first that passes) is offered each time, so the AI never has to pick among them.
- Duration of both Empower effects: until the end of the creature's **next** turn (`{ value: 1, unit: "rounds", expiry: "turn-end" }` on the creature's initiative, the Maelstrom Flow effect shape). The weapon effect is scoped to the weapon's own item id (`definition: ["item:id:<weaponId>"]`) so the weapon's rune data is untouched.
- Healing is `8d8+64` through `applyNpcSelfHeal` (clamped at max HP, healing-received modifiers apply, reports what was regained). Traits healing, vitality are on the roll's flavor only.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2832, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | `Consume Soul`, hash `04a9d9251624fc` | `descriptionHash(item.system.description.value)` of the live item; `item.system.actions.value` is `2`; no `frequency` (a task step prints both) |
| HP | n/a | `actor.system.attributes.hp { value, max, temp }`, numbers |
| weaknesses | n/a | `actor.system.attributes.weaknesses`: an **Array** of objects `{ type, value, exceptions }` (derived; the module reads it the same way in `npc-check-heal.mjs` ~169 and `curse.mjs` ~93) |
| resistances, immunities | n/a | `actor.system.attributes.resistances`: Array of `{ type, value }`; `actor.system.attributes.immunities`: Array of `{ type }` (live check prints both for one foe) |
| weapon | item `halberd`, melee Strike also named Halberd | `actor.itemTypes.weapon` holds the real weapon item (`id`, `system.slug: "halberd"`); the Strike action is `actor.system.actions[n]` whose `item` is that weapon; the rune effect scopes to `weapon.id` |
| spellcasting | n/a | `actor.itemTypes.spellcastingEntry`: an Array of entry items |
| effect marker | n/a | `effect.flags["pf2e-dungeon-crawl"].consumeSoul = { mode, rune?, settled: false }` on the module-built effect; `actor.itemTypes.effect` is the live Array |
| turn expiry | n/a | `system.duration { value: 1, unit: "rounds", expiry: "turn-end" }` with `system.start { value: worldTime, initiative }` when `combatant.initiative` is a number (Maelstrom Flow's shape) |
| entry | `data/npc-consume-soul.json` | `{ key: "consume-soul\|obcisidaemon", name, descriptionHash, cost: 2, healFormula: "8d8+64", runes: ["greater-flaming","greater-frost","greater-shock","wounding"], statusBonus: 2, reviewer, fixture: { name, cost: 2, descriptionHash } }` |

Type branches: hurt versus not; foe weakness present versus absent; a rune skipped by immunity or resistance; no weapon, no spellcasting, no foe; effect already on.

## Review Focus

- A creature at full HP is never offered Healing, and a creature with no weapon Strike and no spellcasting entry is offered nothing (Task 1).
- The rune picked follows the weakness rule and never one the foe is immune or resistant to (Task 1).
- Empower Weapon adds the rune only to that weapon's Strike and leaves the weapon item's own rune data unchanged (Task 2).
- Both Empower effects end at the end of the creature's next turn, not this one (Task 2).
- Using it twice in one turn, or re-offering the same Empower mode while its effect is on, is not offered; Healing and a different mode or rune stay legal while an effect is on (Task 1).
- It is reachable from a live round through the real vocabulary builder and dispatcher (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test drives the real vocabulary builder and dispatcher with the Obcisidaemon item; it must **fail** while either branch is absent (write it first, run it red, then wire).
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** changing the hurt threshold from 0.5 to 1 (Task 1, full-HP test); dropping the immunity skip (Task 1, rune test); changing the status bonus from 2 to 1 (Task 2, spell test); using `expiry: "turn-start"` (Task 2, expiry test); changing the heal formula to `8d8+60` (Task 2, heal test).

---

### Task 1: The table, the matcher and the mode choice

**Files:**
- Create: `scripts/consume-soul.mjs` (`validateSoulTable`, `loadSoulTable`, `getSoulTable`, `setSoulTable`, `soulEntryFor(item, table)`, `chooseSoulMode(combat, combatant, entry, core)` returning `{ mode: "healing"|"weapon"|"spell", rune? , weaponId? } | null`, `consumeSoulEntries(combat, combatant, item, entry, actionsRemaining, core)`), `data/npc-consume-soul.json` (1 entry), `data/schema/npc-consume-soul.schema.json`
- Test: `tests/consume-soul-table.test.mjs`, `tests/consume-soul-choice.test.mjs` (new)

**Interfaces:**
- Produces: `consumeSoulEntries(...)` returns zero or one npcSelf vocabulary entry `{ itemId, slug, name, family: "consumeSoul", cost: 2, mode, rune?, weaponId?, affectedIds: [combatant.id], summary: "Consume Soul: <Healing 8d8+64 | Empower Weapon (<rune>) | Empower Spell (+2 status)>" }`; `chooseSoulMode` implements the heuristic above and is pure given its inputs (HP, the nearest foe's weaknesses, resistances and immunities as Arrays, the weapon and spellcasting presence, the markers).

- [x] **Step 1 (live gate, worker, read-only):** read an Obcisidaemon from the world; print the item hash, `system.actions.value`, `system.frequency`, `attributes.hp`, the weapon item and its slug, `itemTypes.spellcastingEntry.length`, and for one foe `weaknesses`, `resistances` and `immunities`. Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests.** Table: the entry loads, matches the real item, and a changed text or name drops it. Choice (compendium-shaped and live-shaped fixtures with the weaknesses as an Array of objects): HP at 50% or below gives healing; above 50% with a fire-weak foe gives weapon with `greater-flaming`; cold-weak 10 and fire-weak 5 gives `greater-frost`; no weakness gives `greater-flaming`; a fire-immune foe skips to `greater-frost`; a foe immune to fire, cold and electricity and bleed gives no weapon mode and falls to spell when a spellcasting entry exists; a foe resistant to fire skips `greater-flaming`; `wounding` is skipped for a non-living foe; no foe gives spell or nothing; full HP never gives healing; a use this turn gives null; with a marker on: HP at or below half still gives healing, the same empower (spell marker, or the rune already marked on the weapon) is not re-offered, and a different mode or rune is offered per the heuristic; marker off unchanged. Run `npx vitest run tests/consume-soul-table.test.mjs tests/consume-soul-choice.test.mjs`: FAIL.
- [x] **Step 3: Implement** the module, schema and data.
- [x] **Step 4: Run to verify they pass:** the two tests plus `tests/npc-check-heal.test.mjs` (neighbour). PASS.
- [x] **Step 5: Commit** `feat(#2832): the Consume Soul table and mode choice`.

---

### Task 2: The executor

**Files:**
- Modify: `scripts/consume-soul.mjs` (`buildConsumeSoulEffect({ mode, rune, weapon, worldTime, initiative, origin })`, `executeConsumeSoul(combat, combatant, item, candidate, core)`)
- Test: `tests/consume-soul-execute.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; `core` = `{ applyNpcSelfHeal, postNpcSelfUsage, whisperGm, actionItemSlug, isAbilityRecharged, setAbilityRecharge, worldTime }`.
- Produces: `executeConsumeSoul(...)` re-resolves the mode live through `chooseSoulMode` (a stale mode, or a different mode now chosen, returns `{ performed: false }` with nothing spent), then: healing calls `applyNpcSelfHeal(combatant, item, { params: { formula: "8d8+64" } })`; weapon creates the module effect on the creature with the `AdjustStrike` rule `{ key: "AdjustStrike", mode: "add", property: "property-runes", value: <rune>, definition: ["item:id:<weapon.id>"] }`; spell creates the effect with the rule `{ key: "FlatModifier", selector: ["spell-attack", "spell-dc"], type: "status", value: 2 }`. Both effects carry the `consumeSoul` marker flag and the Maelstrom Flow duration shape. It records the once-per-turn use (`setAbilityRecharge(..., "1")`) and posts a GM note ("a soul is consumed and can't be resurrected except by a wish ritual or similarly powerful effect"). Returns `{ performed: true, text, tone: "success", gmNote }`; a failed effect creation returns `performed: false`.

- [x] **Step 1: Write the failing tests.** Healing: the formula, a heal that clamps at max HP, the GM note; weapon: the created effect source has exactly the `AdjustStrike` rule scoped to the weapon id, `expiry: "turn-end"`, `value: 1`, the marker flag, and the weapon item is not updated; spell: the `FlatModifier` rule with `value: 2` on both selectors and `type: "status"`; a stale mode returns `performed: false` and creates nothing; a creation failure returns `performed: false` and records no recharge. Run: FAIL.
- [x] **Step 2: Implement.** `buildConsumeSoulEffect` mirrors `buildMaelstromFlowEffect`.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/consume-soul-execute.test.mjs tests/consume-soul-choice.test.mjs`. PASS.
- [x] **Step 4: Commit** `feat(#2832): Consume Soul heals or empowers`.

---

### Task 3: Wiring, audit and architecture

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (import; `CONSUME_SOUL_CORE` beside `TWO_STRIKE_CORE` ~14025; the vocabulary branch beside the #2272 one ~5120: `if (soulEntryFor(item, getSoulTable())) { entries.push(...consumeSoulEntries(...)); continue; }`; the dispatch branch beside ~12723: `if (candidate.family === "consumeSoul") { await loadSoulTable(); return executeConsumeSoul(combat, combatant, item, candidate, CONSUME_SOUL_CORE); }`; `loadSoulTable` where the other reviewed tables load), `tests/fixtures/npc-self-ability-audit.json` and its coverage test (the Obcisidaemon Consume Soul row moves to `handledElsewhere` with handler `consumeSoul` (a `soulTable` param after the last table param, as Word of Advice did; `MIN_OFFERED_COUNT` is unchanged because `offeredCount` counts only rows with a `family`), drop its `"Consume Soul": 1701` ticket-map entry, add a coverage pin; `grep -n "Consume Soul" tests/fixtures/*.json`), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/consume-soul-wiring.test.mjs` (new), the coverage test the grep names

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement): through the real vocabulary builder and the dispatcher, an Obcisidaemon at 40% HP is offered Healing and, when chosen, regains HP; at full HP with a fire-weak foe it is offered Empower Weapon (`greater-flaming`); it fails before the branches exist. Run: FAIL.
- [x] **Step 2: Add the wiring edits** (about 12 lines, no logic: #2388) and update the audit rows and count. Ravener, Urbulinex and Python Consume Soul rows are untouched and must stay not offered (assert it).
- [x] **Step 3: Refresh `docs/architecture.md`** with `update-architecture-docs`. Do not hand-bump `module.json`.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/consume-soul-*.test.mjs tests/npc-self-parse-coverage.test.mjs`. PASS. Run each mutation above once by hand and note on the ticket that its named test went red.
- [x] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** an Obcisidaemon at 40% HP uses Consume Soul (Healing, 8d8+64 regained, capped); at full HP against a fire-weak foe (Empower Weapon: a Halberd Strike shows the greater flaming rune; the effect ends at the end of its next turn). Record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 6: Commit** `feat(#2832): wire Consume Soul, audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2832, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/` file (`consume-soul.mjs`), imported by `dungeon-combat.mjs`; Task 3 Step 3 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 5.
- **Owner-review points:** (1) the AI choice heuristic (heal at or below half HP, else the weapon rune the nearest foe is weakest to, else spell); (2) the pack's `Effect: Consume Soul` is replaced by two module effects; (3) the consumed soul is not tracked (GM note).
- **Ordering:** independent; shares `dungeon-combat.mjs` seams and the audit fixture with #2831 (trivial conflicts): one at a time.
