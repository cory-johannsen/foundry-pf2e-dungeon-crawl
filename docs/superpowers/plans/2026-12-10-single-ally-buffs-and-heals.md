# Buffs, Heals and Temp HP for One Chosen Ally Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors use about 20 single-ally abilities (group A: Word of Heroism, Word of Caution, Word of Vigor, Bosun's, Leader's, Plunderer's and Captain's Command, Words of Encouragement, Profane Gift; group B: Sting of the Lash, Vitality of Hell, Medic!, Eat a Pickle, Mend Soul, Bound in Death, Damned Restoration, Serve Tea, Inspiring Display), each accepted only when it passes the completeness rule.

**Architecture:** A reviewed table `data/npc-ally-single-effects.json` (pinned per item by `descriptionHash`) whose entries produce an `allyEffectSingle`-shaped descriptor (`{ family: "allyEffectSingle", params: { rangeFeet, targetFilter, effectUuid, ... }, conditions: [] }`), consulted in `parseSelfAbility` (`scripts/npc-self-parse.mjs:575`) before the regex parser. Target selection reuses `resolveAllyBuffTargets` (`dungeon-combat.mjs:8189`) and `resolveAllyHealTargets` (near 8250); execution extends `applyNpcAllyEffect` (near 20868) with optional `tempHp`, `heal` and `immunityWindow` payloads. The four Commands expand to one candidate per (ally, choice).

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-single-ally-buffs-and-heals-design.md` (#1759; builds on #981, #1056, #922, #1758)

## Global Constraints

- Table entries carry the range, target filter (any creature, undead, willing, minion, adjacent), the effect, a `tempHp` or `heal` payload and a per-target `abilityImmunity` window where the text gives one; a changed description disables its entry; the table wins over the regex parser by name and hash, which stays unchanged.
- One vocabulary entry per legal ally (#922), ranked deterministically and capped at the existing ally cap of 3 (`ALLY_HEAL_CAP`, `dungeon-combat.mjs:8214`).
- The four Commands (Bosun's, Leader's, Plunderer's, Captain's): one entry per (ally, choice), labelled like "Leader's Command: Goblin Warrior, +2 attack". The attack choice favors allies with a Strike in reach of a hostile creature; the Speed choice favors allies far from their targets. Once per round per ability.
- Gates ("undead", "willing", "a minion", "adjacent") are evaluated when candidates are built and again at execution; nothing is spent if one no longer holds. Inspiring Display also needs the creature's previous action to have been Casting a Spell, read through the existing last-action record (`recordLastAction`, `agent-candidates.mjs:94`; `lastActionSatisfies` is imported in `dungeon-combat.mjs:84`).
- Completeness rule (as #1758): accepted only when the linked effect plus the entry's own fields cover every benefit in the text; anything else (Serve Tea, a drinking action; Profane Gift, a curse and link; and any entry that fails) is left out and listed in the audit with the missing part.
- Effects keep the ally-buff path's tagging (`agentSelfEffect`) and combat-end cleanup. Temp HP is written directly (`system.attributes.hp.temp`, as `dungeon-combat.mjs:18051` does) and tracked by a flagged effect, as #1744 plans.
- Not here: Bodyguard's Defense and Activate Defenses (#1945); Word of Advice, I Am the Law!, Artificer's Command (#1949); Fox's Wager, Gift of Hospitality, Pilgrim's Ward, Inspire Envoy, Inspiration, Bond in Light (#1950); Spotlight, Raise Defenses, Commanding Shout (#1762); Call Dancers and odd target models (#1946).
- Each entry is described to the model with its ally and choice; the rows leave `unmodeledTarget`; the audit fixture fails on a new unreviewed variant.
- Foundry 14 only. Deployment impact: none.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Loader decision (the spec's builder-decides):** a separate file, `scripts/npc-ally-single-table.mjs`, mirroring #1758's `scripts/npc-ally-area-table.mjs` (validate, load, get, set, `allyAreaEntryFor`-style lookup, `descriptorFromEntry`). #1758 is only planned, so coupling to an unbuilt file would make this plan wait on it; the two tables have different entry shapes (the single table has choices, payloads and gates). Both import `descriptionHash` from `npc-prose-table.mjs`. If #1758 has merged when the worker starts and a validation helper is identical, import it; otherwise duplicate and say so in the PR. Architecture impact: one new `scripts/` file, one import edge, so Task 4 runs `update-architecture-docs`.
- **Soft overlap with #1758:** both extend `allyMatchesBuffFilter` and `applyNpcAllyEffect`. If #1758 has landed, use its `ctx` argument and `immunityWindow` handling; if not, add the minimal pieces needed here (`willing`, `undead`, `minion`, `adjacent` target filters) and let whichever merges second reconcile.
- **Single descriptor extras:** `params` gains optional `tempHp: { formula }`, `heal: { formula }`, `immunityWindow: { seconds }`, `requiresLastAction: "castSpell"`, `choices: [{ key, label, effectUuid }]`. A descriptor with only `effectUuid` behaves as before.
- **Command expansion:** the candidate builder (`dungeon-combat.mjs` near 9047, the `allyEffectSingle` branch) emits one entry per (target, choice) with `candidate.choiceKey`; `applyNpcAllyEffect` picks the effect from `choices` by `choiceKey`. The once-per-round limit uses the existing used-ability record for the ability's slug.
- **Ranking:** for the attack choice, `strikeInReachOfHostile(ally)` (the worker finds the existing reach helper used by Strike candidates and reuses it); for Speed, distance to the nearest hostile, farthest first; ties by id.
- **Last-action read:** the worker checks what `lastAction.type` the turn loop records for a spell cast and records it in the PR; an unreadable last action means Inspiring Display is not offered.

## Review Focus

- A non-undead ally for an undead-only ability, an unwilling ally, a non-minion, a non-adjacent ally: not offered, and refused at execution if the state changed.
- Each Command with a single ally, with four allies (cap 3), and used twice in a round: second use refused.
- An ally inside an unexpired immunity window: not offered.
- Temp HP for an ally with greater temp HP already: no downgrade (PF2e rule: temp HP do not stack, keep the higher).
- A heal never exceeds max HP and never targets a dying or defeated ally.
- Inspiring Display after a Stride (not offered) and after a spell (offered); with an unreadable last action (not offered).
- Serve Tea and Profane Gift are absent from the table and listed in the audit.
- Existing #981 `allyEffectSingle` abilities keep their regex descriptors.

---

### Task 1: Table module, schema and audit fixture

**Files:**
- Create: `scripts/npc-ally-single-table.mjs`, `data/npc-ally-single-effects.json`, `data/schema/npc-ally-single-effects.schema.json`, `tests/fixtures/npc-ally-single-slice.json` (the real items), `tests/fixtures/npc-ally-single-audit.json`
- Test: `tests/npc-ally-single-table.test.mjs`, `tests/npc-ally-single-audit.test.mjs`

**Interfaces:**
- Produces: `validateAllySingleTable(raw): { entries, problems }`, `loadAllySingleTable()`, `getAllySingleTable()`, `setAllySingleTable(entries)`; `allySingleEntryFor(item, table): entry | null`; `descriptorFromSingleEntry(entry): { family: "allyEffectSingle", params, conditions: [] }`. Entry: `{ key, name, descriptionHash, rangeFeet, targetFilter, effectUuid?, choices?, tempHp?, heal?, immunityWindow?, requiresLastAction?, heldBy: [] }`.

- [ ] **Step 1: Write failing tests:** every accepted real item matches its entry and a one-word change does not; `descriptorFromSingleEntry` equals the regex parser's shape for an entry mirroring an existing #981 ability; the validator rejects an entry with neither effect, choices, tempHp nor heal, and an unknown `targetFilter`; the audit test lists Serve Tea and Profane Gift with their missing part and fails on an unreviewed variant.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-ally-single-table.test.mjs tests/npc-ally-single-audit.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Build the slice and table from the pf2e packs (pinned 8.7.2; see #1909), checking each linked effect's rule elements against the completeness rule.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-ally-single-table.mjs data tests
git commit -m "feat: reviewed single-ally effect table (Refs #1759)"
```

### Task 2: Parser precedence, gates and Command expansion

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (`parseUnsafe` consults `allySingleEntryFor` before the single-ally regex), `scripts/dungeon-combat.mjs` (target filters `willing`, `undead`, `minion`, `adjacent` in `resolveAllyBuffTargets`; `requiresLastAction` gate; per-(ally, choice) candidates; ranking; once-per-round)
- Test: `tests/npc-ally-single-parse.test.mjs`, `tests/dungeon-combat-ally-single-gates.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1. Produces: candidates with `choiceKey`; `rankCommandChoices(combat, combatant, allies, choiceKey): ally[]`.

- [ ] **Step 1: Write failing tests:** table descriptor wins for a listed item and regex applies otherwise; each gate passes and fails; the Command emits one entry per (ally, choice) with labels like "Leader's Command: Goblin Warrior, +2 attack", ranking per the Global Constraints, cap 3; a second use in the round is not a candidate; Inspiring Display per the Review Focus.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-ally-single-parse.test.mjs tests/dungeon-combat-ally-single-gates.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus the #981 tests (`tests/npc-self-parse*.test.mjs`, `tests/dungeon-combat-ally-buff*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: table-driven single-ally descriptors, gates and Commands (Refs #1759)"
```

### Task 3: Execution (effects, temp HP, heals, windows)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcAllyEffect`: choice effect, `tempHp` write plus flagged effect, `heal` through the `applyNpcSelfHeal` mechanics at `:20996` with `target`, `immunityWindow` flag write, gate re-check)
- Test: `tests/dungeon-combat-ally-single-exec.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** the chosen Command effect is created on the chosen ally only; temp HP written (not downgraded) and tracked; heal capped at max HP; the immunity window is written only for an ally that received the benefit and blocks a repeat; a gate that fails at execution spends nothing and returns `performed: false`; one failed creation never stops the rest.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-ally-single-exec.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus Task 2's. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: single-ally temp HP, heal and window execution (Refs #1759)"
```

### Task 4: Vocabulary, audit, architecture, version, PR

- [ ] **Step 1:** Describe each entry to the model with its ally and choice (the `allyEffectSingle` branch of `describeNpcSelfAbilityBase`, `npc-self-parse.mjs:788`, plus temp HP, heal and choice wording); add `tests/npc-ally-single-vocabulary.test.mjs` for every accepted entry.
- [ ] **Step 2:** Regenerate the self-ability audit fixture rows (`unmodeledTarget` to modeled for accepted entries; the ones left out keep their class with the recorded missing part) and review the diff.
- [ ] **Step 3:** Run `update-architecture-docs` (new `scripts/npc-ally-single-table.mjs`, imported by `npc-self-parse.mjs`) and commit its output.
- [ ] **Step 4:** `npx vitest run` Expected: PASS.
- [ ] **Step 5:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 6: PR.** Body says "Refs #1759" (no closing keyword), lists accepted and left-out entries and the last-action finding. It needs a live check (a Leader's Command with two allies; a Medic! heal), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "feat: single-ally vocabulary, audit rows, architecture; bump version for #1759"
```
