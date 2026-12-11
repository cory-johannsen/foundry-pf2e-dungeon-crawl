# Abilities That Cast a Spell as Part of Themselves Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors use Don Mask (Iruxi Masked Mummer, one option per mask) and Telepathic Ballad (Love Siktempora, Courageous or Rallying Anthem plus the two Inspire effects on allies).

**Architecture:** A reviewed table `data/npc-cast-with-ability.json` (pinned per item by `descriptionHash`) and a new `scripts/npc-cast-with-ability.mjs` (pure: validation, matching, option expansion, lockout math, temporary-entry data builders). A new self-ability family `castWithAbility` in `scripts/npc-self-parse.mjs` is executed by `applyNpcCastWithAbility` in `scripts/dungeon-combat.mjs`. Casting reuses `castInnateSpell` (`scripts/npc-innate-cast.mjs`); ally effects reuse the #1772 application loop (`applyNpcHearCommandQuickened`, `dungeon-combat.mjs` near line 20909) and `resolveAllyBuffTargets` (near line 8189).

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-abilities-that-cast-a-spell-design.md` (#1748)

## Global Constraints

- Don Mask (3 actions, once per 10 minutes), one named option per mask ("Don Mask: Fiery Akkarok"); spell from a temporary primal innate entry at rank 5, DC 27:
  - Fiery Akkarok: Blazing Bolt (3-action version); boon: melee Strikes deal an extra 2d6 fire.
  - Hazi Zephyr-Borne: Wall of Wind; boon: fly Speed 20.
  - King of Storms: Howling Blizzard; boon: a Reactive Strike reaction usable only with its tail.
  - Nessek, the Wave Dancer: Slither; boon: claw Strikes deal an extra 2d4 persistent bleed.
  - Zalok: Hydraulic Torrent; boon: +10-foot status bonus to land and swim Speed.
  - A mask whose spell the AI cannot yet cast is left out and listed in the audit.
- The temporary spell and entry are removed when the cast resolves, even on failure; the actor ends as it started.
- Boon: module-authored effect, 1 minute, own flag `castWithAbility` (NOT `agentSelfEffect`, the #1249 lesson); Fatigued natively when it ends. Removing the mask early is not modeled. The 10-minute frequency is a world-time lockout on the actor.
- Telepathic Ballad (1 action): Courageous Anthem or Rallying Anthem cast from the creature's own innate entry (the worker confirms it carries both), then `Effect: Inspire Courage (Love Siktempora)` (+2 status to attack, damage, saves vs fear) or `Effect: Inspire Defense (Love Siktempora)` (+2 status to AC and saves, resistance 4 physical) to every ally within the 200-ft emanation, itself included, until the siktempora's next turn start.
- A changed description disables its entry. Each option is described to the model with its spell, boon and cost. Both abilities leave `selfEffectOutsideGrammar` in the audit; a fixture fails on an unreviewed variant.
- Not included: removing the mask early; masks beyond the five.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-cast-with-ability.mjs`, so Task 4 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Soft dependency on #1743.** `origin/main` has no `scripts/npc-timed-self-state.mjs` yet. If it has landed when the worker starts, import its lockout helpers (`lockedOut`, `lockoutStamp`) and its flagged-effect convention. If not, this plan's pure module defines the same two functions locally (`lockedOut(actor, key, worldTime)`, `lockoutStamp(key, worldTime, seconds)` over actor flag `timedLockouts.<key>`), and the worker notes the duplication in the PR; do not wait.
- **`castInnateSpell` only finds spells on an existing innate entry** (`findInnateSpell`, `npc-innate-cast.mjs:16`), so the temporary entry is created first: `createTemporaryInnateEntry(actor, spellUuid)` in the executor creates a spellcastingEntry item (`prepared.value: "innate"`, `tradition: "primal"`, `ability` and proficiency chosen so `statistic.dc.value` is 27 — the worker verifies the DC by reading `entry.statistic.dc.value` and, if the system derives it, sets the entry's `system.spelldc.dc` / proficiency override that yields 27), then the compendium spell embedded with `system.location.value` = the entry id and `heightenedLevel: 5`. A `try/finally` deletes the spell and the entry. The Blazing Bolt 3-action variant is chosen by passing the spell's cast variant if `castInnateSpell` gains an optional `castOptions` (add one optional pass-through to `entry.cast`'s options, default unchanged).
- **Fatigue at the end** is applied by the same end handler #1743 uses for flagged effects; if absent, a `deleteItem` hook on the flagged effect adds the `fatigued` condition. The handler must not fire when the effect is deleted because the actor or combat was deleted.
- **Boon rule elements** are module-authored in the pure module (`DamageDice` fire 2d6 on melee Strikes; `BaseSpeed` fly 20; `FlatModifier` +10 status to land and swim Speed; `DamageDice` persistent bleed 2d4 on claw Strikes; King of Storms' reaction is a text note effect since no reaction model exists — the worker records what was done in the PR).
- **Ballad targets** reuse `resolveAllyBuffTargets` with an `allyEffectArea`-shaped descriptor (distance 200, `includeSelf: true`, no filters) so range, line of sight, down/dying exclusions and the already-has-effect check are not reimplemented. Ballad's effects come from compendium uuids, created on each target like `applyNpcHearCommandQuickened` does.
- **If #1758's general ally-area helper lands first,** the Ballad entry moves onto it; not required here.

## Review Focus

- A cast that throws: temporary spell and entry both removed, nothing spent, no boon applied.
- Don Mask used twice within 10 minutes of world time: refused; allowed after the stamp passes.
- Two masks on one creature at once: the second is refused while a boon effect exists.
- Ballad with an ally at 200 ft versus 205 ft, an unconscious ally, and an ally that already has the effect.
- The creature lacks Courageous or Rallying Anthem: that option is not offered.
- A mask whose spell is missing from the compendium: that option is not offered and the audit lists it.
- The boon survives the combat-end sweep until its minute is up.

---

### Task 1: Table, pure module and audit fixture

**Files:**
- Create: `scripts/npc-cast-with-ability.mjs`, `data/npc-cast-with-ability.json`, `data/schema/npc-cast-with-ability.schema.json`, `tests/fixtures/npc-cast-with-ability-slice.json`, `tests/fixtures/npc-cast-with-ability-audit.json`
- Test: `tests/npc-cast-with-ability.test.mjs`, `tests/npc-cast-with-ability-audit.test.mjs`

**Interfaces:**
- Produces: `validateCastTable(raw): { entries, problems }`, `loadCastTable()`, `getCastTable()`, `setCastTable(entries)`; `castEntryFor(actor, item, table): entry | null`; `expandOptions(entry): Option[]` with `Option = { key, label, spellSlug, rank, dc, boon?, anthem?, allyEffectUuid? }`; `lockedOut` / `lockoutStamp` (see decisions); `boonEffectSource(option)`.

- [x] **Step 1: Write failing tests:** every real item in the slice matches its entry and a one-word change does not; `expandOptions` for Don Mask yields five labelled "Don Mask: <mask>" options with rank 5 and DC 27 and for Ballad two anthem options; `lockedOut` false before use, true for 599 s after, false at 600 s; `boonEffectSource` for each mask has the spec's rule elements and a 1-minute duration; the audit test fails for an unreviewed variant and lists a mask left out.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-cast-with-ability.test.mjs tests/npc-cast-with-ability-audit.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Build the slice and table from the pf2e packs (pinned 8.7.2; see #1909).
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-cast-with-ability.mjs data tests
git commit -m "feat: reviewed cast-with-ability table and rules (Refs #1748)"
```

### Task 2: Don Mask executor

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (family `castWithAbility` via `castEntryFor`), `scripts/npc-innate-cast.mjs` (optional `castOptions` pass-through), `scripts/dungeon-combat.mjs` (`applyNpcCastWithAbility`, `createTemporaryInnateEntry`, the family dispatch near line 21959, the Fatigued end handler)
- Test: `tests/dungeon-combat-don-mask.test.mjs` (new)

**Interfaces:**
- Produces: `applyNpcCastWithAbility(combat, combatant, item, descriptor, candidate)`; `createTemporaryInnateEntry(actor, spellUuid, { rank, dc }): Promise<{ entryId, spellId } | null>`.

- [x] **Step 1: Write failing tests:** the temporary entry and spell exist during the cast and are gone after, including when `entry.cast` throws (assert the failed path applies no boon and stamps no lockout); each mask applies its flagged boon effect (not `agentSelfEffect`) lasting 60 seconds; the lockout stamp is set to `worldTime + 600`; a second use inside 10 minutes is not a candidate; when the boon ends the actor gains `fatigued` once, and not when the actor is deleted.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-don-mask.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus `tests/npc-innate-cast*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: AI actors use Don Mask (Refs #1748)"
```

### Task 3: Telepathic Ballad executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (Ballad branch of `applyNpcCastWithAbility`: anthem cast through `castInnateSpell`, then the effect application loop over `resolveAllyBuffTargets`)
- Test: `tests/dungeon-combat-telepathic-ballad.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** casting Courageous Anthem applies `Effect: Inspire Courage (Love Siktempora)` to the caster and each ally within 200 ft with line of sight, never to an ally at 205 ft, an unconscious ally or one already carrying it; Rallying Anthem applies `Effect: Inspire Defense (Love Siktempora)`; an option for an anthem the creature lacks is not offered; a failed anthem cast applies no effects.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-telepathic-ballad.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Extract the per-target effect creation in `applyNpcHearCommandQuickened` into a shared helper only if it can be done without changing that function's behavior; otherwise call `createEmbeddedDocuments` directly with the same origin context.
- [ ] **Step 4: Run to verify pass:** same command plus the hear-command tests (`tests/dungeon-combat-hear-command*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: AI actors use Telepathic Ballad (Refs #1748)"
```

### Task 4: Vocabulary, audit, architecture, version, PR

- [ ] **Step 1:** Describe each option to the model with its spell, boon and cost (the `describeNpcSelfAbility` path); add `tests/npc-cast-with-ability-vocabulary.test.mjs` asserting the text for all seven options.
- [ ] **Step 2:** Regenerate the self-ability audit fixture rows (both abilities leave `selfEffectOutsideGrammar`) and review the diff.
- [ ] **Step 3:** Run `update-architecture-docs` (new `scripts/npc-cast-with-ability.mjs`, imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`) and commit its output.
- [ ] **Step 4:** `npx vitest run` Expected: PASS.
- [ ] **Step 5:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 6: PR.** Body says "Refs #1748" (no closing keyword) and records the DC-27 mechanism and the King of Storms handling. It needs a live check (an Iruxi Masked Mummer dons a mask; a Love Siktempora sings), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "feat: cast-with-ability vocabulary, audit rows, architecture; bump version for #1748"
```
