# Word of Advice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Vizier dragons' Word of Advice (4 texts) is offered to the AI and resolves as the text says: an ally within 60 feet Strides once and Strikes once, in any order, and the Strike deals extra fire damage on a hit.

**Architecture:** A reviewed table (`data/npc-word-of-advice.json`, pinned by `descriptionHash`) and one module (`scripts/word-of-advice.mjs`) wired like #2272's two-Strike ability and #2316's Glide: a vocabulary entry per legal ally, a dispatch branch for the executor, and a core object of injected collaborators (the module never imports `dungeon-combat.mjs`, #2388). The executor reuses the existing out-of-turn Stride (`strideByPosture`, the #1772 Tactician of Cocytus precedent) and Strike series (`npcStrikeSeries`) plus the bonus-damage helper (`applyMoveBonusDamage`, #1898). No new movement, Strike or damage engine.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none. This ticket (#2831) was split from the #1588 audit gap (`docs/superpowers/plans/2026-12-07-multi-step-screen.md` is the sibling screen); the design below comes from the pack text, with the rules decided as written. Refs #1588, #1949.

## Global Constraints

- Entries (pf2e 8.7.2 Lost Omens Draconic Codex, Vizier dragons; each hash computed from the real item with `descriptionHash`; one entry per distinct text; a changed text drops its entry):

| Carried by | Hash | Extra damage |
|---|---|---|
| Vizier Archdragon, Vizier Archdragon (Spellcaster) | `047021b2f66beb` | `6d6` fire |
| Vizier Dragon (Ancient), (Ancient, Spellcaster) | `0ceef517c5ff1d` | `4d6` fire |
| Vizier Dragon (Adult), (Adult, Spellcaster) | `1c97353629c571` | `3d6` fire |
| Vizier Dragon (Young), (Young, Spellcaster) | `0e742f54030472` | `2d6` fire |

- Text, all four: "Frequency once per round. Effect The dragon is a skilled mentor, and commands its students like a general. An ally within 60 feet of the dragon can Stride once and Strike once, in any order. If it hits, the Strike deals an additional Nd6 fire damage." 1 action; traits auditory, linguistic, mental, occult. The item name is `Word of Advice` in all four (checked).
- RAW decision (looked up in the item text): the ally acts **at once**, during the dragon's action, and the Stride and Strike cost the ally none of its own actions. **Multiple attack penalty:** the Word of Advice text is silent on it, so the rule decides. The multiple attack penalty counts attacks made on **your own turn** (the basic action Ready says so by exception: "This is one of the few times the multiple attack penalty applies when it's not your turn", `packs/pf2e/actions/basic/ready.json`). The ally's Strike here is made on the dragon's turn, so the ally has made no attack this turn: MAP variant **0**, and the Strike does not raise the ally's own turn-state counter (`getAgentTurnState(combat, ally.id).mapIncrement`, which belongs to the ally's own turn and is neither read nor written). The module's `mapIncrement` may hold a stale value from the ally's last turn; it is deliberately not used. "Once per round" is the dragon's frequency, enforced by the module's one-round recharge (a per-round counter is never restored by the system).
- The extra fire damage is part of that Strike's damage on a hit: doubled on a critical hit (as `applyChargeExtraDamage` does), subject to the target's resistance and weakness. A miss adds nothing.
- Pack-effect `Effect: Word of Advice` (a `DamageDice` rule reading `@item.origin.flags.system.wordOfAdviceDiceNumber`) is **not** used: it needs an origin flag the module cannot set on a pack item. The module applies the dice itself; a limitation noted on the card is not needed.
- The ally must be an AI-controlled ally of the dragon (same force, not defeated, not Dying or Unconscious), standing within 60 feet of the dragon (`pf2eDistanceFeet`), with at least one ready Strike. A player-controlled ally is not offered (the module cannot act for a player; limitation).
- "In any order" is decided by the module: if a foe is already within the ally's reach it Strikes first and then does not Stride (a Stride is "can", not required); if no foe is in reach it Strides toward the nearest foe (`posture: "approach"`) and then Strikes if a foe is then in reach. A Stride that is disrupted by a reaction ends the move and the Strike is still attempted if a foe is in reach.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2831, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| item name and hash | `name: "Word of Advice"`, description HTML | `descriptionHash(item.system.description.value)` of the live item (a task step prints it for one dragon of each tier) |
| frequency | `system.frequency { max: 1, per: "round" }` | live item `system.frequency` is `{ max, per, value? }`; the per-round counter is never restored, so `usableNow` ignores `value` and uses `isAbilityRecharged(combat, id, actionItemSlug(item))` (the #2272 pattern) |
| allies | n/a | `combatantAllies(combat, combatant)` (`combat-primitives.mjs` ~409): an Array of combatants of the same force, not defeated, with a token; `actor` may be null |
| control | n/a | `combatant.getFlag(MODULE_ID, "agentControlled")` truthy for module-controlled combatants (`npc-own-event.mjs` reads the same flag) |
| distance | n/a | `pf2eDistanceFeet(a.token, b.token, gridSize, gridDistanceFt)` takes tokens and returns feet |
| conditions | n/a | `actorHasCondition(actor, "unconscious" / "dying")` (the Tactician precedent filters on these two) |
| Strike actions | n/a | `npcStrikeActions(actor, null, gridDistanceFt)` returns the ready melee Strikes (`combat-leaves-3.mjs` ~2275); reach squares on the action; ranged Strikes are not used by this ability's reach test |
| Strike outcome | n/a | `npcStrikeSeries(...)` returns an Array of `criticalSuccess / success / failure / criticalFailure` strings or `null`; `isHitOutcome` |
| Stride | n/a | `strideByPosture(combat, ally, "approach", foe, { mode })` returns the status string `"moved"`, `"disrupted"` or a refusal (`bestMoveMode(speeds)` picks the mode, as the Tactician does) |
| damage | n/a | `applyMoveBonusDamage({ dice: "6d6", precision: false }, { target, mover: ally, outcome, fallbackType: "fire" }, deps)` is the existing post-hit extra-damage call; it doubles on `criticalSuccess` |
| table entry | `data/npc-word-of-advice.json` | `{ key: "word-of-advice\|<creature-group>", name, descriptionHash, dice, type: "fire", rangeFeet: 60, reviewer, fixture: { name, cost: 1, descriptionHash } }` |

Type branches: a hit versus a miss versus a critical hit; a foe in reach versus not; a Stride that moves, is disrupted, or is refused; an ally with no Strike or no Speed.

## Review Focus

- The ally who is also controlled by a player, Dying, Unconscious, defeated or the dragon itself is never offered (Task 1).
- The extra fire damage appears only on a hit and doubles on a critical hit (Task 2).
- The ally's own turn-state MAP counter is untouched and its Strike is at no penalty (Task 2).
- Once per round: a second use in the same round is not offered, the next round it is (Task 1).
- A changed description or a corrected name drops the entry (Task 1).
- The ability is actually reachable from a live round: the wiring test passes through `computeNpcSelfEntries` and the dispatch, not only the module (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test drives the real vocabulary builder and dispatcher with a Vizier Dragon item and an ally; it must **fail** while the vocabulary branch or the dispatch branch is absent (write it first, run it red, then add the wiring).
- **Mutations (each must turn the named test red, and is run once by hand and noted on the ticket):** changing the entry's `rangeFeet` from 60 to 120 (Task 1, range test); dropping the doubling on a critical hit (Task 2, critical-hit test); raising the ally's MAP variant above 0 (Task 2, MAP test); removing the `setAbilityRecharge` call (Task 1, once-per-round test); swapping the 2d6 and 6d6 hashes (Task 1, table test).

---

### Task 1: The table, the matcher and the offer

**Files:**
- Create: `scripts/word-of-advice.mjs` (`validateWordTable`, `loadWordTable`, `getWordTable`, `setWordTable`, `wordEntryFor(item, table)`, `wordAllies(combat, combatant, entry, core)`, `wordOfAdviceEntries(combat, combatant, item, entry, actionsRemaining, core)`), `data/npc-word-of-advice.json` (4 entries), `data/schema/npc-word-of-advice.schema.json`
- Test: `tests/word-of-advice-table.test.mjs`, `tests/word-of-advice-offer.test.mjs` (new)

**Interfaces:**
- Produces: `wordEntryFor(item)` returns the entry whose name and hash match, else null; `wordAllies(...)` returns the eligible ally combatants (rules above), sorted most-useful first (nearest to a foe, then id); `wordOfAdviceEntries(...)` returns one npcSelf vocabulary entry per ally `{ itemId, slug, name, family: "wordOfAdvice", cost: 1, targetId, affectedIds: [ally.id], summary: "Word of Advice: <ally> Strides once and Strikes once, +<dice> fire on a hit" }` (the shape `twoStrikeEntries` returns).

- [x] **Step 1 (live gate, worker, read-only):** (skipped: live gate, left to the ops-verifier; hashes and name checked offline against the pack and the slice fixture in Step 0) read one Vizier Dragon of each tier from the world, print `descriptionHash(item.system.description.value)` and `system.frequency`; confirm the four hashes and the name; print one ally combatant's `getFlag(MODULE_ID, "agentControlled")`. Record on the ticket.
- [x] **Step 2: Write the failing tests.** Table: four entries load with no problems and each matches its real item; a changed text or name drops it; the dice are `6d6`, `4d6`, `3d6`, `2d6`. Offer: an AI-controlled ally within 60 feet with a Strike is offered once; the dragon itself, a player-controlled ally, a defeated, Dying or Unconscious ally, an ally at 65 feet, an ally with no ready Strike, and an enemy are not; the entry is not offered when `actionsRemaining < 1`, when the one-round recharge is set, or when `system.frequency` is irrelevant (value 0 with `per: "round"` still offers it, as the live item shows); a live-shape fixture uses `combatantAllies`-shaped combatants with `getFlag`. Run `npx vitest run tests/word-of-advice-table.test.mjs tests/word-of-advice-offer.test.mjs`: FAIL.
- [x] **Step 3: Implement** the module, schema and data (copy `reviewer` and `fixture` as `npc-two-strike-abilities.json` does).
- [x] **Step 4: Run to verify they pass:** the two tests plus `tests/npc-two-strike.test.mjs` (neighbour; `ls tests | grep -i two-strike`). PASS.
- [x] **Step 5: Commit** `feat(#2831): the Word of Advice table and offer`.

---

### Task 2: The executor

**Files:**
- Modify: `scripts/word-of-advice.mjs` (`executeWordOfAdvice(combat, combatant, item, candidate, core)`)
- Test: `tests/word-of-advice-execute.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; `core` = `{ strideByPosture, bestMoveMode, npcStrikeActions, npcStrikeSeries, isHitOutcome, applyMoveBonusDamage, detectableOpponents, pf2eDistanceFeet, setAbilityRecharge, isAbilityRecharged, actionItemSlug, applyChargeExtraDamage, DamageRoll }`.
- Produces: `executeWordOfAdvice(...)` re-resolves the ally and entry live (a stale or illegal use returns `{ performed: false }` and spends nothing), chooses the order by the rule above, makes the Stride and one Strike at MAP variant 0, applies the extra damage after a hit through `applyMoveBonusDamage`, records the one-round recharge with `setAbilityRecharge(combat, combatant.id, slug, "1")`, and returns `{ performed: true, text: "<ally> Strides and Strikes at <foe>: <outcome>, +<dice> fire", tone: "success"|"neutral", gmNote? }`. It never throws: a Stride that fails is a note and the Strike still goes if a foe is in reach; if neither could happen nothing is spent and `performed: false`.

- [x] **Step 1: Write the failing tests.** (a) A foe in reach: Strike first, no Stride, `+6d6` fire after a hit; (b) no foe in reach: Stride then Strike; a disrupted Stride still allows the Strike when in reach; (c) a miss adds no damage; (d) a critical hit doubles the extra dice (assert the formula passed to `applyMoveBonusDamage`'s `deps.afterDamage` receives the critical outcome); (e) the ally's `getAgentTurnState(...).mapIncrement` is unchanged and the Strike variant argument is 0; (f) the once-per-round recharge is recorded exactly once, on a performed use only; (g) a stale ally (moved out of 60 feet) returns `performed: false` with nothing recorded; (h) the Strike action is the ally's first ready melee Strike. Run: FAIL.
- [x] **Step 2: Implement.** Re-resolve with `wordAllies`; pick the foe with `detectableOpponents` nearest to the ally; the Stride mode is `bestMoveMode(ally.actor.system.movement.speeds)`; the Strike series is `npcStrikeSeries(combat, ally, foe, action.slug, [0])`; no new damage code.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/word-of-advice-execute.test.mjs tests/word-of-advice-offer.test.mjs`. PASS.
- [x] **Step 4: Commit** `feat(#2831): Word of Advice runs the ally's Stride and Strike`.

---

### Task 3: Wiring, audit and architecture

**Files:** (`dungeon-combat.mjs` gets **only minimal call-through lines**: the import, one core object, one vocabulary branch and one dispatch branch that each call into `word-of-advice.mjs`; all logic lives in `scripts/word-of-advice.mjs`, per #2388)

- Modify: `scripts/dungeon-combat.mjs` (import; `WORD_OF_ADVICE_CORE` beside `TWO_STRIKE_CORE` ~14025; the vocabulary branch beside the #2272 one ~5120: `if (wordEntryFor(item, getWordTable())) { entries.push(...wordOfAdviceEntries(...)); continue; }`; the dispatch branch beside #2272 ~12723: `if (candidate.family === "wordOfAdvice") { await loadWordTable(); return executeWordOfAdvice(combat, combatant, item, candidate, WORD_OF_ADVICE_CORE); }`; one `loadWordTable` call where the other reviewed tables load), `tests/fixtures/npc-self-ability-audit.json` and its coverage test (the Word of Advice rows move to offered; raise `MIN_OFFERED_COUNT` by the number of rows; `grep -n "Word of Advice" tests/fixtures/*.json`), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/word-of-advice-wiring.test.mjs` (new), the coverage test the grep names

**Interfaces:**
- Consumes: Tasks 1 and 2.

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement above): through the real vocabulary builder and the dispatcher, a Vizier Dragon item with an AI ally in range is offered and, when chosen, performs the Stride and Strike; it fails before the two branches exist. Run: FAIL.
- [x] **Step 2: Add the three wiring edits** (about 12 lines in `dungeon-combat.mjs`, no logic: #2388) and update the audit rows and count.
- [x] **Step 3: Refresh `docs/architecture.md`** with `update-architecture-docs`. Do not hand-bump `module.json`.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/word-of-advice-*.test.mjs tests/npc-self-parse-coverage.test.mjs`. PASS. Then run each mutation in the section above once and note on the ticket that its named test went red.
- [x] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** (skipped: live gate, left to the ops-verifier) a Vizier Dragon (Young) with an AI ally 30 feet from a foe: the ally Strides, Strikes and a hit adds `2d6` fire; a second use in the same round is not offered. Record on the ticket.
- [x] **Step 6: Commit** `feat(#2831): wire Word of Advice, audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2831, stays open"). (one commit for the three; no push, no PR by instruction)

---

## Gate

- **Architecture impact:** one new `scripts/` file (`word-of-advice.mjs`), imported by `dungeon-combat.mjs`; Task 3 Step 3 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 5.
- **Owner-review points:** (1) the ally's Strike takes no multiple attack penalty because MAP counts only the ally's own turn (Ready's "one of the few times ... applies when it's not your turn"), and does not raise its own turn counter; (2) a player-controlled ally is not offered; (3) the order rule (Strike first if a foe is in reach, else Stride then Strike); (4) the fire dice are applied by the module, not through the pack effect.
- **Ordering:** independent of the other open plans; edits `dungeon-combat.mjs` seams only (three small branches) and the shared audit fixture, which conflicts trivially with the other self-ability plans.
