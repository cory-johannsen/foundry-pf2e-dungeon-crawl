# NPC Corpse Family Exceptions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use the corpse abilities whose texts differ from #982's one accepted form: Consume Organ, Consume Living Metal, Augrael's, Leshy Ghoul's, Ghoul Stalker's and Zeal-damned Ghoul's Consume Flesh, Extract Bones and Soul Feeding.

**Architecture:** `corpseNear` (`scripts/corpses.mjs`, `scripts/dungeon-combat.mjs`) gains `minSize`, `requireTraits`, `excludeTraits` and `sameSpace` filters. A reviewed table `data/npc-corpse-abilities.json` (pinned per item by `descriptionHash`) produces a corpse descriptor consulted in `parseSelfAbility` before the regex corpse grammar; the existing corpse executor applies the effect and marks the corpse consumed. Soul Feeding is a reviewed entry in `NPC_ABILITY_OVERRIDES` (`scripts/npc-ability-overrides.mjs:52`) on the save-outcome path.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-corpse-family-exceptions-design.md` (#1685; tracker #1586; builds on #982)

## Global Constraints

- Accepted entries (each pinned by `descriptionHash`, filters and amounts as the real text states):
  - Consume Organ (Umasi, Valmar): a Small or larger creature that died within the last minute; 15 temporary HP and the compendium `Effect: Consume Organ` (+1 status to attack and damage, 10 minutes); once per corpse.
  - Consume Living Metal (Ore Louse): died within the hour and had the `metal` trait or was an ore louse; heals 3d6; once per corpse.
  - Consume Flesh, Augrael: an undead creature destroyed within the hour; 2d6; once per corpse.
  - Consume Flesh, Dread Leshy Ghoul: standard corpse, 3d6, NO once-per-corpse sentence in its text, so no limit (a corpse can be consumed repeatedly by it).
  - Consume Flesh, Ghoul Stalker (Beginner Box): "devours a chunk of a creature that died within the last hour", 1d6, "a given body only once" is the once-per-corpse rule; the item has no Requirements block, so the corpse requirement comes from the entry.
  - Consume Flesh, Zeal-damned Ghoul: an evil or chaotic creature that died within the hour; 6d6; once per corpse.
  - Extract Bones (Klacktel): a Small or larger dead body in the klacktel's own space; destroys the corpse; 50 temporary HP for 1 hour; Quickened for 1 round whose extra action can only Stride.
  - Soul Feeding (Shroudwing, 2 actions): an adjacent DYING creature (not a corpse) makes a Will DC 18 save; on a failure its dying value rises by 1 and the shroudwing regains 2d8 HP.
- Left out and listed (each has a benefit or alternative the module cannot apply): Absorb Memories (Leng Ghoul; Occultism check to learn a memory), Yurgak's Consume Flesh (secrets at the GM's discretion), the Canker Cultist (lump of decaying flesh alternative), Kanker and the Ghast Cultist (location-specific sentences).
- Temporary HP never lowers an existing larger value (as `dungeon-combat.mjs:18736` writes it); the amount is the larger of the two.
- The completeness rule applies: every accepted entry covers the full text; an unreviewed variant fails the audit test.
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (edits to existing files and one data table plus a small loader module `scripts/npc-corpse-table.mjs`; if the worker adds that file, run `update-architecture-docs`). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Zeal-damned Ghoul: accepted.** The corpse record's `traits` are built from `actor.system.traits.value` plus `actor.traits` (`corpses.mjs:56`), and legacy NPCs carry alignment as traits (the real Zeal-damned Ghoul is `['chaotic','evil','ghoul','undead','unholy']`; a goblin warrior from Monster Core is `['goblin','humanoid']`). So "evil or chaotic" is `requireTraits: ["evil","chaotic"]` (any of). A remaster creature that is only `unholy` does not match, which is the text as written; noted in the entry's `reviewer`.
- **Extract Bones: accepted.** `restrictedQuickenedSource({ name, abilityName, restrictTo, round })` (`scripts/hear-and-understand.mjs:52`, #1772) already applies Quickened for one round with the extra action restricted (the AI turn loop honors `restrictedQuickened`, which the plain Quickened condition does not), tagged `agentSelfEffect` for combat-end cleanup. The entry uses `restrictTo: ["stride"]` through the same source, with the round of the creature's next turn computed as #1772's caller does (`dungeon-combat.mjs:21596`).
- **How today's grammar sees these rows.** `recognizeCorpseClauses` (`npc-self-parse.mjs:490`) accepts only "is adjacent to the corpse of a creature that died within the last <n> <unit>" plus the once-per-corpse rider in exactly the "Hit Points" wording (`ONCE_PER_CORPSE_RE`), so every variant above returns null today and the table takes them by name and hash. Separately, standard texts whose rider says "HP" instead of "Hit Points" (for example Ghoul Crocodile's "It can regain HP from any given corpse only once") are not accepted by the regex either; those are not exceptions of this ticket and the worker lists the count in a PR note rather than widening the regex here.
- **Corpse record for filters.** The record already stores `size`, `traits`, `diedAtWorldTime` and `consumedBy`. `minSize` compares sizes with the standard order (`tiny < sm < med < lg < huge < grg`); `sameSpace` means the corpse token overlaps the user's token footprint rather than being one square away. Both are pure additions to `corpsesNear` (`corpses.mjs:125`) and its caller `eligibleCorpsesFor` (`dungeon-combat.mjs:8560`), which today hard-codes `adjacent: true`.
- **Soul Feeding is the odd one.** It targets a living dying creature, not a corpse. The override entry gives the save (`will`, DC 18 from the item's own `@Check`), the dying-target filter and two effects on failure: raise the target's dying by 1 and heal the user 2d8. Neither is an existing effect kind in `applyOne` (`save-outcome-effects.mjs`, kinds at `:131-:655`), so Task 4 adds two small kinds, `increaseCondition` (`{ slug: "dying", by: 1 }`) and `selfHeal` (`{ formula }`), to the effect vocabulary and its parser comment (`npc-save-outcome-parse.mjs`). The worker first checks whether the override descriptor can already express "target must be dying"; if not, a `targetFilter: "dying"` is added.

## Review Focus

- Each filter passes and fails: size (Tiny corpse for a Small-or-larger entry), `requireTraits` any-of, `excludeTraits`, age (a corpse 61 s old for Consume Organ), `sameSpace` (corpse one square away fails Extract Bones).
- Once-per-corpse refused where the text has it; the Leshy Ghoul entry consumes the same corpse twice; a different creature may still consume a corpse another consumed.
- Consume Organ: 15 temp HP not lowering existing 20, and the +1 status effect for 10 minutes present once; consuming a second corpse refreshes, never stacks.
- Extract Bones: corpse destroyed (token deleted or marked consumed per the existing executor), 50 temp HP, Quickened applied with Stride-only restriction, effect gone after the round.
- Soul Feeding: only a dying creature in reach is a target; a failed Will save raises dying by 1 and heals 2d8 (capped at max HP); a success changes nothing; a creature that is not dying is not offered; a dying creature raised to dying 4 dies through the normal path.
- Left-out rows (the five) are not offered and are listed; a changed text disables its entry; an unreviewed variant fails the audit.

---

### Task 1: Corpse filters

**Files:**
- Modify: `scripts/corpses.mjs` (`corpsesNear` options and `corpseFits`), `scripts/dungeon-combat.mjs` (`eligibleCorpsesFor`, `:8560`)
- Test: `tests/corpses-filters.test.mjs` (new), existing `tests/corpses*.test.mjs` stay green

**Interfaces:**
- `corpsesNear(tokens, from, opts)` gains `minSize: "tiny"|"sm"|"med"|"lg"|"huge"|"grg" | null`, `requireTraits: string[] | null` (any of), `excludeTraits: string[] | null`, `sameSpace: boolean` (with `adjacent`/`withinFeet` still the distance gate; `sameSpace` requires zero gap squares). `eligibleCorpsesFor(combat, combatant, descriptor, slug)` passes the descriptor's `corpse` filters through (`descriptor.corpse.minSize`, `requireTraits`, `excludeTraits`, `sameSpace`, `maxAgeSeconds`, `oncePerCorpse`).

- [ ] **Step 1: Write failing tests:** every filter's pass/fail per the Review Focus, combined filters, a record with no `size` never passes `minSize`, defaults leave existing behavior unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/corpses-filters.test.mjs tests/corpses*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1685: corpse filters`.

### Task 2: Table, slice and loader

**Files:**
- Create: `data/npc-corpse-abilities.json`, `data/schema/npc-corpse-abilities.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `scripts/npc-corpse-table.mjs`, `tests/fixtures/npc-corpse-exceptions-slice.json` (the real items: Valmar, Ore Louse, Augrael, Dread Leshy Ghoul, Ghoul Stalker (Beginner Box), Zeal-damned Ghoul, Klacktel, Shroudwing, plus the five left-out items)
- Test: `tests/npc-corpse-table.test.mjs` (new)

**Interfaces:**
- Entry: `{ key, name, descriptionHash, cost, corpse: { maxAgeSeconds, minSize, requireTraits, excludeTraits, sameSpace, oncePerCorpse } | null, effect: { kind: "heal", formula } | { kind: "tempHp", amount, effectUuid?, durationSeconds? } | { kind: "extractBones", tempHp, tempHpSeconds, quickenedRestrictTo }, destroysCorpse: boolean, reviewer }`.
- Produces: `validateCorpseTable(raw)`, `loadCorpseTable()`, `getCorpseTable()`, `setCorpseTable(entries)`, `corpseEntryFor(item, table): entry | null`, `descriptorFromCorpseEntry(entry): descriptor` (the same shape `parseSelfAbility` returns with `family: "selfHeal"` or the temp-HP/effect families already used by corpse rows, `requirements: [{ type: "corpseNear", ... }]`).

- [ ] **Step 1: Write failing tests:** the validator accepts the seven entries and rejects an unknown effect kind, a missing hash and a negative amount; each real item matches exactly one entry and a one-word change does not; the five left-out items have no entry and appear in the listed-out test with their reasons; amounts equal the item's `@Damage[...]`/`[[/r 15 ...]]` values.
- [ ] **Step 2: Run** `npx vitest run tests/npc-corpse-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the loader and enter the entries by reading each real text.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1685: reviewed corpse exception table`.

### Task 3: Parser precedence and execution

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (`parseUnsafe` consults `corpseEntryFor` before `recognizeCorpseClauses`), `scripts/dungeon-combat.mjs` (the corpse executor near `:22262`: temp HP write with the larger-of rule, `destroysCorpse`, the Extract Bones Quickened source, `oncePerCorpse: false` skips `markConsumed`)
- Test: `tests/npc-corpse-exceptions.test.mjs`, `tests/npc-corpse-execute.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1-2. The corpse executor reads `descriptor.corpse` filters and the entry effect; Extract Bones builds `restrictedQuickenedSource({ name, abilityName: item.name, restrictTo: ["stride"], round })` as the Bellowing Command caller does.

- [ ] **Step 1: Write failing tests:** each accepted entry is offered against a valid corpse and not an invalid one, applies its effect and marks the corpse consumed (except the Leshy Ghoul); temp HP larger-of; Consume Organ's effect created once; Extract Bones destroys the corpse, gives 50 temp HP and the restricted Quickened source; the existing #982 standard rows still parse and run unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/npc-corpse-exceptions.test.mjs tests/npc-corpse-execute.test.mjs tests/npc-self-parse*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1685: NPCs use the corpse exceptions`.

### Task 4: Soul Feeding

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs` (a `Soul Feeding` entry, save `will`), `scripts/npc-save-outcome-parse.mjs` and `scripts/save-outcome-effects.mjs` (the `increaseCondition` and `selfHeal` effect kinds; a dying-target filter if needed), `scripts/dungeon-combat.mjs` only if the target filter needs the candidate builder
- Test: `tests/soul-feeding.test.mjs` (new)

**Interfaces:**
- `applyOne` handles `{ kind: "increaseCondition", slug, by }` (calls `actor.increaseCondition(slug)` `by` times; dying raised past max dies through the module's existing dying handling) and `{ kind: "selfHeal", formula }` (heals the source actor through `applyNpcSelfHeal`'s mechanics, capped at max HP); the override descriptor puts both on the failure and critical failure degrees and nothing on success.

- [ ] **Step 1: Write failing tests:** the Review Focus Soul Feeding cases; the override matches only the Shroudwing's real text; the new kinds do nothing for an unknown condition slug or a destroyed target and never throw.
- [ ] **Step 2: Run** `npx vitest run tests/soul-feeding.test.mjs tests/save-outcome*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1685: Soul Feeding`.

### Task 5: Audit, docs, release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`), `tests/npc-self-parse-coverage.test.mjs`, `docs/architecture.md` (only if a new `scripts/` file was added), `module.json`

- [ ] **Step 1: Write failing test:** the coverage ratchet expects the accepted rows modeled and the five left-out abilities listed with their reasons and owner #1685.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Regenerate the audit; comment on #1586 that the exception rows are modeled and list the left-out ones.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs` (new `npc-corpse-table.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1685: corpse family exceptions (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1685` and `Refs #1586`, no closing keyword. No reload or restart needed. Live check by the verifier: an umasi next to a fresh Medium corpse gains 15 temp HP and the +1 effect; a klacktel in a corpse's space destroys it and gets 50 temp HP and a Stride-only extra action; a shroudwing beside a dying PC makes it save (Will 18) and on a failure raises dying and heals.
