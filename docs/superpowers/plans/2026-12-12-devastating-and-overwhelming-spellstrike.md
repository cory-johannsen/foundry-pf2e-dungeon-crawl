# Devastating and Overwhelming Spellstrike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two more reviewed Magus Spellstrike feats: Devastating Spellstrike (fixed 2/3/4/5 damage to enemies in a 5 ft emanation around the target) and Overwhelming Spellstrike (the spell ignores resistance equal to the Magus's level for acid, cold, electricity, fire and sonic).

**Architecture:** Two entries in `MAGUS_FEATS` (`scripts/spellstrike.mjs`) with new kinds `devastating` and `overwhelming`, dispatched through the existing Spellstrike vocabulary (`dungeon-combat.mjs:~10990`) and `executeSpellstrike` (`:~28368`). Devastating adds a post-Spellstrike emanation step. Overwhelming sets `bypass.resistance.ignore` on the spell's own damage roll before it is applied.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-devastating-and-overwhelming-spellstrike-design.md` (Refs #1871, stays open).

## Global Constraints

- pf2e 8.7.2 texts. Devastating Spellstrike (level 4, 2 actions): "Make a Spellstrike with a spell that can deal damage. Enemies in a 5-foot emanation around the target (not including the target) take 2 damage of the same damage type your spell could deal. This damage increases to 3 at 9th level, 4 at 14th level, and 5 at 19th level. If you're in the Arcane Cascade stance, the emanation's damage gains a status bonus to damage equal to the extra damage from your Arcane Cascade." Overwhelming Spellstrike (level 12, 2 actions): "Make a Spellstrike. The spell you cast as part of the Spellstrike ignores an amount of the target's resistance to acid, cold, electricity, fire, or sonic damage equal to your level. This applies to all damage the spell deals, including Persistent Damage and damage caused by an ongoing effect of the spell. A creature's immunities are unaffected."
- Both need a charged Spellstrike (`isSpellstrikeCharged`), a legal spell (`spellstrikeEligibleSpell`) and a target in reach; each entry is pinned by `verifiedText` (sentences copied from the 8.7.2 item) so a changed text disables it. Two Spellstrike feats are not combined in one action (the table's existing exclusion).
- Devastating: enemies only (never the target, allies or the Magus); no save, no attack roll; fixed damage 2 (level 4-8), 3 (9-13), 4 (14-18), 5 (19+); the spell's first damage type, named in the GM note when the spell has several.
- Overwhelming must be exact or not offered: if the spell has persistent damage or a sustained/ongoing component the module cannot carry the bypass into, the entry is not offered for that spell (fail closed, never a partial application).
- Left out, with reasons in the audit fixture: Meteoric (#2225), Dispelling (#2226), Shattering (#2227).
- Foundry 14 only. Runtime change (`scripts/`, `data/` if the audit moves): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1871, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- Devastating at levels 4, 8, 9, 13, 14, 18, 19, 20: the exact fixed values 2, 2, 3, 3, 4, 4, 5, 5 (Task 2).
- The Spellstrike misses or the spell is disrupted by a critical failure: the emanation still resolves? RAW the emanation is part of the feat's effect, not conditional on a hit; Task 2 pins the module's reading (see findings) and tests both a hit and a miss.
- An enemy adjacent diagonally, an enemy 10 ft away, a defeated enemy, an ally and a hidden/unseen creature next to the target: only the in-range living enemies are damaged (Task 2).
- Arcane Cascade stance absent, present and unreadable: no bonus, the right bonus, and the GM note respectively; never an error (Task 2).
- A target with resistance to the emanation's damage type: normal IWR applies to the emanation damage (Task 2).
- Overwhelming against fire resistance 10 at Magus level 12 (full ignore), against resistance 15 (ignores 12, 3 remains), against cold, acid, electricity and sonic the same, against physical or poison resistance (unchanged), against an immunity (still immune) (Task 3).
- A spell with persistent damage or an ongoing effect is not offered Overwhelming (Task 3).
- Both entries absent from the vocabulary when the Spellstrike is spent, when no legal spell exists, or after a hand-edited item text (Task 1).

## Planner findings

- **Resistance can be ignored per roll, confirmed against the system.** pf2e's IWR application reads `roll.options.bypass.resistance.ignore` (`src/module/system/damage/iwr.ts`: `roll.options.bypass?.resistance.ignore.map((ir) => new Resistance({ type: ir.type, value: ir.max }))`), with the shape `{ type, max }` (`types.ts`, used by the rune table's `ignoredResistances`). So the gate the spec asks for passes for damage the module applies itself. Both spell damage paths already hold the `DamageRoll` before applying it: `applyAttackSpellOutcome` (`dungeon-combat.mjs:21547`, `spell.rollDamage()` then `applyDamage`) and `applySaveSpellOutcome` (`:21312`, `applyBasicSaveDamage(damageRoll, ...)`). Task 3 sets `damageRoll.options.bypass` there, through the existing `castOptions` channel.
- **Persistent damage and ongoing effects cannot carry the bypass**: a persistent condition rolls its own damage later with no memory of the bypass. The feat text covers them, so applying the bypass to the immediate damage only would be a rules deviation. The plan fails closed: Overwhelming is not offered for a spell whose `system.damage` has a `kind`/`category` of `persistent`, or that is sustained or has an ongoing-effect duration. The audit and the GM note say why. Flagged for the owner: a later ticket could carry the bypass into the persistent condition.
- **Arcane Cascade is not modelled by name** (no `cascade` references in `scripts/` outside unrelated words). The system's effect `Stance: Arcane Cascade` (`feat-effects/stance-arcane-cascade.json`) has an `arcane-cascade-extra-damage` FlatModifier of value 1, upgraded to 2 with `feature:weapon-specialization` and 3 with `feature:greater-weapon-specialization`. The plan reads the stance as an effect item on the actor with that slug (`stance-arcane-cascade`; confirm the slug in the item's `system.slug` in Task 2 Step 1) and the bonus as 1, 2 or 3 from the actor's roll options. If the effect is absent, no bonus (not in the stance); if present but the roll options cannot be read, skip the bonus with a GM note. This is not the "state #1389 uses for Cascading Ray": that feat does not read Arcane Cascade.
- **Emanation range.** "5-foot emanation around the target (not including the target)": every living enemy whose footprint is within 5 ft (adjacent, diagonals included) of the target's footprint. Use `pf2eDistanceFeet(target.token, other.token, gridSize, gridDistanceFt) <= 5`, the helper `executeSpellstrikeSupport` already uses.
- **Hit or miss.** The feat's emanation is part of its effect and the text does not condition it on the Strike hitting. The conservative reading (and the module's) is: it resolves whenever the Spellstrike was made (spell cast), including when the Strike misses, but not when the cast failed to start (`performed: false`). Task 2 tests both and the owner-review point records it.
- The kinds are dispatched in two places: the vocabulary (`:10993-11013`, `lunging`/`distracting` need `charged`) and `executeSpellstrike`'s allowed list (`:28375`: `["spellSwipe","lunging","distracting"]`). Both need the new kinds. `spellstrikeFeatNow`, `resolveSpellstrikePick` and `spellstrikeReach` (`spellstrike.mjs:65`) must treat them as plain single-target Spellstrikes (reach as the weapon's own).
- The audit fixture is `tests/fixtures/magus-gunslinger-feat-audit.json`, generated by `tools/audit-archetype-feats.mjs` (#999) with a per-feat `outcome` and `reason`; Task 1 finds where reasons are authored and regenerates it. #2225/#2226/#2227 are used as given by the specifier and were not verified on GitHub.

---

### Task 1: The two table entries, the vocabulary and the audit

**Files:**
- Modify: `scripts/spellstrike.mjs` (`MAGUS_FEATS` `:82-135`, `spellstrikeReach` `:65`)
- Modify: `scripts/dungeon-combat.mjs` (vocabulary `:~10993-11013`)
- Modify: `tools/audit-archetype-feats.mjs` (or wherever the reasons live), `tests/fixtures/magus-gunslinger-feat-audit.json`
- Test: `tests/spellstrike.test.mjs`, `tests/spellstrike-vocabulary.test.mjs`

**Interfaces:**
- Produces: `MAGUS_FEATS` entries `"devastating-spellstrike"` (`kind: "devastating"`) and `"overwhelming-spellstrike"` (`kind: "overwhelming"`), each with `verifiedText` and `reviewer: "#1871 worker, read against pf2e 8.7.2 <slug>"`. The vocabulary treats both like `lunging`/`distracting`: only when `charged`, as a single-target Spellstrike entry (`strikeEntries(base, item, cost, magusFeat, singles)`), candidates carrying `kind` so the executor can read it. A pure `spellCanDealDamage(spell) -> boolean` in `spellstrike.mjs` (true when `system.damage` has at least one entry whose `kind` is not `healing`), used by Devastating's offering.

- [ ] **Step 1: Write the failing tests.** The table has the two entries with non-empty `verifiedText` that occur in the real 8.7.2 text (read the items from `~/pf2e-data/packs/pf2e/feats`); `findMagusFeat` returns them for the real items and null for a drifted text; the audit rows include both (`kind` and `verifiedTextCount`); the vocabulary offers Devastating with a charged Spellstrike and a damaging spell and not with a spent one, a healing-only spell or a target out of reach; offers Overwhelming with a charged Spellstrike (the persistent gate is Task 3); neither is offered when `actionsRemaining < 2`; `spellCanDealDamage` for a damaging, a healing-only and a utility spell. The audit fixture lists Meteoric, Dispelling and Shattering Spellstrike as `unsupported` with reasons naming #2225, #2226 and #2227.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/spellstrike.test.mjs tests/spellstrike-vocabulary.test.mjs` FAIL.
- [ ] **Step 3: Implement** the entries (pins copied from the real items; keep each sentence a short, exact substring), `spellCanDealDamage`, the vocabulary branch and the audit reasons; regenerate the fixture with the repo's regenerate switch for it (see the audit tool's header) and review the diff is only these rows.
- [ ] **Step 4: Run to verify they pass.** Same command plus `npx vitest run tests/dungeon-combat-spellstrike.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1871): Devastating and Overwhelming Spellstrike table entries` (Refs #1871, stays open).

---

### Task 2: Devastating Spellstrike's emanation

**Files:**
- Modify: `scripts/spellstrike.mjs` (pure helpers), `scripts/dungeon-combat.mjs` (`executeSpellstrike` allowed kinds `:28375`; the post-Spellstrike step)
- Test: `tests/spellstrike.test.mjs`, `tests/dungeon-combat-spellstrike.test.mjs`

**Interfaces:**
- Produces: `devastatingDamage(level) -> 2 | 3 | 4 | 5`; `arcaneCascadeBonus(actor) -> { bonus: number, readable: boolean }` (0 and readable when the stance effect is absent; the 1/2/3 value from the roll options when present; `readable: false` with 0 when the effect is present but its value cannot be derived); `applyDevastatingEmanation(combat, combatant, target, { damageType, level }) -> { hits: [{ targetId, damage }], gmLines: string[] }` in `dungeon-combat.mjs`, never throwing: damages each living enemy within 5 ft of the target except the target through `DamageRoll` + `actor.applyDamage` + `applyDefeatIfReducedToZero` (the pattern at `:9829`), with the Arcane Cascade bonus as a status modifier on the same roll.

- [ ] **Step 1 (gate): confirm the stance slug and bonus read.** Read `~/pf2e-data/packs/pf2e/feat-effects/stance-arcane-cascade.json` and record the item `system.slug`; confirm `actor.getRollOptions()` carries `feature:weapon-specialization`/`feature:greater-weapon-specialization` in the project's fixtures; record both in a comment on `arcaneCascadeBonus`. If the slug is unreadable, the bonus is always skipped with the GM note (still correct, the test pins it).
- [ ] **Step 2: Write the failing tests.** `devastatingDamage` at the level boundaries (Review Focus). `arcaneCascadeBonus`: no stance effect gives `{ 0, readable: true }`; stance with no specialization 1; with weapon specialization 2; with greater 3; stance present but `getRollOptions` throwing gives `{ 0, readable: false }`. Integration (`dungeon-combat-spellstrike.test.mjs` harness): a Devastating Spellstrike on a target with two adjacent enemies, one ally, one enemy 10 ft away and one defeated enemy damages exactly the two enemies for the level's damage of the spell's first type; the target, the ally, the Magus take none from it; a multi-type spell uses the first type and the GM note names it; the stance bonus is added when readable and a GM note says so when not; resistance on an emanation victim applies normally; a Strike that misses still resolves the emanation; a cast that fails to start (`performed: false`) resolves nothing and the charge is restored as today; the Spellstrike's own damage and the strike records are unchanged; a failing damage roll for one victim is reported in a GM line and the others still take damage.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-spellstrike.test.mjs tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 4: Implement** the helpers and the step; add `"devastating"` to the allowed kinds in `executeSpellstrike`, and call `applyDevastatingEmanation` after the Spellstrike resolves (after `chosen` is set, before the return), adding its lines to `gmLines`.
- [ ] **Step 5: Run to verify they pass.** Same command PASS.
- [ ] **Step 6: Commit** `feat(#1871): Devastating Spellstrike's emanation damage`.

---

### Task 3: Overwhelming Spellstrike's resistance bypass and the version bump

**Files:**
- Modify: `scripts/spellstrike.mjs` (`spellIgnoresResistanceSafely`), `scripts/dungeon-combat.mjs` (`executeSpellstrike` allowed kinds; `applyAttackSpellOutcome` `:21547` and `applySaveSpellOutcome` `:21312` accept the bypass through `castOptions`)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/spellstrike.test.mjs`, `tests/dungeon-combat-spellstrike.test.mjs`

**Interfaces:**
- Produces: `overwhelmingBypass(level) -> { resistance: { ignore: [{ type, max: level }, ...five types], redirect: [] }, immunity: { ignore: [], downgrade: [], redirect: [] } }` for `acid, cold, electricity, fire, sonic` (the exact shape the system reads); `overwhelmingSafe(spell) -> boolean`: false when any `system.damage` entry is persistent (`kind`/`category` of `persistent`) or the spell is sustained or has an ongoing-effect duration. `castOptions.bypass` (new, optional) is merged into the spell's `DamageRoll.options.bypass` before the damage is applied in both outcome helpers; with it absent they behave exactly as today.

- [ ] **Step 1 (gate): confirm the roll shape.** In a test using the fixture `DamageRoll`, assert that setting `roll.options.bypass` as above makes the stubbed system IWR function ignore fire resistance up to the level (the unit test stubs `actor.applyDamage`, so also read `iwr.ts` for the 8.7.2 shape once more and cite the file in a comment). If the live `DamageRoll` object does not keep a writable `options`, stop and tell the planner.
- [ ] **Step 2: Write the failing tests.** `overwhelmingBypass(12)` lists exactly the five types with `max: 12` and nothing for physical or poison; `overwhelmingSafe` for a plain damaging spell, a spell with a persistent damage entry, a sustained spell and one with an ongoing duration. Integration: fire resistance 10 at level 12 takes full damage (the applied roll carries the bypass); resistance 15 leaves 3 (assert the `bypass.resistance.ignore` entry is `max: 12`); an immunity still blocks (`immunity.ignore` empty); a physical-damage spell's roll carries the bypass but the ignore list has no physical type (no effect on bludgeoning resistance); both outcome helpers (attack spell and save spell) pass it; with no `bypass` the roll is untouched; Overwhelming is not offered for a persistent-damage spell and is for a plain one; the Strike and charge accounting are unchanged.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-spellstrike.test.mjs tests/spellstrike.test.mjs` FAIL.
- [ ] **Step 4: Implement** the helpers, thread `bypass` through `castOptions`, add `"overwhelming"` to the executor's allowed kinds and the `overwhelmingSafe` check to the vocabulary branch from Task 1.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/spellstrike.test.mjs tests/spellstrike-vocabulary.test.mjs tests/dungeon-combat-spellstrike.test.mjs` plus the spell-damage tests that call `applyAttackSpellOutcome`/`applySaveSpellOutcome` (`grep -ln "applyAttackSpellOutcome\|applySaveSpellOutcome" tests/`) PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1871): Overwhelming Spellstrike (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1871, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files).
- **Deployment impact:** `scripts/` and the audit fixture: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI magus uses Devastating Spellstrike with two enemies adjacent to the target and Overwhelming Spellstrike against a fire-resistant target.
- **Owner review points:** (1) Overwhelming is not offered for spells with persistent or ongoing damage (the module cannot carry the bypass into the later condition roll); (2) Devastating's emanation resolves even when the Strike misses; (3) the Arcane Cascade bonus is read from the stance effect and skipped with a note when unreadable.
