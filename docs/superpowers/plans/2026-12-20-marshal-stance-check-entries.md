# Marshal Stance Check Entries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Devrin's Cunning Stance and Strategist Stance (archetype/marshal, no `system.selfEffect`) become two hash-pinned entries in the NPC check-ability family, rolled as a self check against the level-standard DC, with the stance effect granted at the right aura size and a one-minute lockout on a critical failure.

**Architecture:** The family (`data/npc-check-abilities.json`, `scripts/npc-check-abilities.mjs`, #1761) gains `targets.mode: "self"` and a DC kind `levelStandard`. The self-check logic (DC, roll, outcomes, lockout) lives in a new module `scripts/npc-check-self.mjs`; the frozen `scripts/dungeon-combat.mjs` (#2388) gets one-line branch call sites only. The lockout reuses the existing per-(item, target) window (`getNpcAbilityImmunityUntil` / `recordNpcAbilityExpiry`) with the marshal itself as the "target" and `immunity: { trigger: "critFailure", seconds: 60 }`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest, JSON schema `data/schema/npc-check-abilities.schema.json`.

**Spec:** `docs/superpowers/specs/2026-12-20-marshal-stance-check-entries-design.md` (Refs #3215, stays open as the tracker).

## Global Constraints

- Refs #3215, stays open: no closing keyword anywhere.
- No `selfEffect` link is derived: both actions are check-then-effect (spec, "Can a link be derived?").
- Outcomes for each stance: critical success grants the stance effect with preset aura radius 20; success the same effect with preset 15; failure none; critical failure the one-minute lockout. The effect's ChoiceSet flag is `auraRadius` and its values are the numbers 20 and 15.
- The DC is the standard-difficulty DC of the creature's level (GM Core DCs by level), not the pack's inline `dc:@self.level`.
- Devrin's Cunning Stance rolls Deception; Strategist Stance rolls the better modifier of Society and Warfare Lore (the player's choice, so the better one is exactly the rule).
- `validateCheckTable` accepts only the new mode and DC kind; any other new combination is rejected.
- Each entry is whole-or-nothing by `descriptionHash`; a changed feat text turns it off.
- `scripts/dungeon-combat.mjs` is frozen (#2388): only one-line call sites, logic in `npc-check-self.mjs`. Run the source-pin tests that `readFileSync` it after any edit there (grep `tests` for it), keeping pinned lines verbatim.
- Agents never bump `module.json`.
- Architecture impact: one new module (`scripts/npc-check-self.mjs`) imported from `dungeon-combat.mjs` and `combat-leaves-4.mjs`: refresh the prose and GROUPS list of `docs/architecture.md` in the same PR with the `update-architecture-docs` skill (never the generated Mermaid block or `docs/dungeon-combat-clusters.md`), and run the cycle and export-pin guards.
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Feat items | `feat` items with `system.selfEffect` null | same | pack text; live NPC actor holding the feat |
| Stance effects | `feat-effects` items with one ChoiceSet (values numbers 20 and 15, flag `auraRadius`) and an Aura rule | same | Task 1 Step 1, `options.effectRules(uuid)` |
| Level for the DC | `actor.level` (number, derived) | n/a | read-only live query |
| Skill modifiers | `actor.skills[slug].mod` for `society`; Lore as `actor.skills["warfare-lore"]` or an item of type `lore` named "Warfare Lore" | n/a | Task 2 Step 1 read-only live query on an NPC with and without the Lore |
| Lockout window | `getNpcAbilityImmunityUntil(combat, item.id, targetId)` world-time seconds | n/a | `combat-leaves-4.mjs` ~2730-2745 reads it |

Fixtures give a live NPC actor holding each feat with the real effect uuids alongside the compendium shape, with number-valued presets.

## Review Focus

- The DC is the level-standard DC (compare level 4: 19), never the level number itself.
- A critical failure blocks a second use for 60 seconds of world time and a later success is not blocked after the window.
- A creature lacking Warfare Lore (no Lore item) rolls Society alone; one with neither readable skill is not offered the stance.
- A creature already in the stance (its effect present) is not offered it again (the existing stance guard swaps stances).
- A changed feat description (hash drift) disables the entry and the stance stays unoffered.
- A `self` entry never affects a foe: no foe is rolled against, targeted, or given an immunity window.

---

### Task 1: Validation, the `levelStandard` DC and the `self` mode (pure)

**Files:**
- Create: `scripts/npc-check-self.mjs`
- Modify: `scripts/npc-check-abilities.mjs` (`entryProblems`: `check.dc` kind and `targets.mode`, `MODES`, `describeCheckEntry`, `LEFT_OUT` note unchanged), `data/schema/npc-check-abilities.schema.json`
- Test: `tests/npc-check-self.test.mjs` (create), `tests/npc-check-abilities.test.mjs` (extend)

**Interfaces:**
- Consumes: `simpleDcForLevel(level)` from `scripts/skill-challenge-mechanics.mjs` (exported; its table is the GM Core "DC by level" table: level 0 → 14, 1 → 15, 4 → 19, 10 → 27).
- Produces: in `npc-check-self.mjs`: `levelStandardDc(level: number) -> number` (delegates to `simpleDcForLevel`); `bestSkillMod(actor, skills: string[]) -> { skill: string, mod: number } | null`; a validated entry shape: `check: { kind: "skill", skills: string[] (non-empty, skill slugs; one slug for Deception), dc: "levelStandard" }` with `targets: { mode: "self" }` (no `rangeFeet`, `hear`, `understand`).

- [ ] **Step 1: Read the GM Core DC-by-level table and compare it with `SIMPLE_DC_BY_LEVEL`** (`skill-challenge-mechanics.mjs` lines 45-72). If they agree for levels -1 to 25, use `simpleDcForLevel`; if not, add a separate table in `npc-check-self.mjs` and say so in the PR. Record the comparison in the test header.
- [ ] **Step 2: Write the failing tests.**
  - `levelStandardDc(4) === 19`, `levelStandardDc(0) === 14`, `levelStandardDc(1) === 15`.
  - `validateCheckTable` accepts a `self` entry with `check.dc: "levelStandard"` and `check.skills`; rejects `mode: "self"` with `rangeFeet`, `levelStandard` with a foe mode, `dc: "levelStandard"` combined with `kind: "demoralize"`, an empty `skills`, and any `self` entry carrying an `immunity` that is not `{ trigger: "critFailure", seconds }`.
  - Existing entries still validate unchanged.
  - `bestSkillMod` returns the higher of two live-shaped skills (Society and a Lore item), the one present when the other is absent, and `null` when neither exists.
- [ ] **Step 3: Run** `npx vitest run tests/npc-check-self.test.mjs tests/npc-check-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement.** In `entryProblems`: add `"self"` to the mode check (a self entry skips the `rangeFeet` requirement and allows no hear/understand), accept `check.dc === "levelStandard"` only with `mode: "self"` and a `skills` list in place of `skill`, and keep the rest. Mirror in the JSON schema. `describeCheckEntry` words a self entry as "rolls <skill(s)> against the level-standard DC". Implement `levelStandardDc` and `bestSkillMod` in the new module.
- [ ] **Step 5: Run** the two files plus `tests/npc-check-abilities-vocabulary.test.mjs`, `tests/npc-check-abilities-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3215): self mode and levelStandard DC for the check family` (Refs #3215, stays open).

### Task 2: The two entries and the self-check runtime

**Files:**
- Modify: `data/npc-check-abilities.json` (two entries), `scripts/npc-check-self.mjs`, `scripts/combat-leaves-4.mjs` (`checkAbilityCandidates` ~2700-2750: a one-line early branch), `scripts/dungeon-combat.mjs` (`applyNpcCheckVsDc` and the `checkVsDc` branch ~13117: one-line branches), `docs/architecture.md` (prose and GROUPS only)
- Test: `tests/npc-check-self.test.mjs`, `tests/npc-check-abilities.test.mjs`, `tests/dungeon-combat-check-vs-dc.test.mjs` (extend), `tests/stance-guard.test.mjs`

**Interfaces:**
- Consumes: `levelStandardDc`, `bestSkillMod` and the entry shape from Task 1; the existing `rollSkillTotal(actor, skill)` in `dungeon-combat.mjs` (the roll helper the checkVsDc path already uses); `degreeOfSuccess(total, natural, dc)` from `npc-reactions.mjs`; `outcomesFor`, `immunityToWrite`, `toDegree` from `npc-check-abilities.mjs`; `getNpcAbilityImmunityUntil` and `recordNpcAbilityExpiry` from `combat-leaves.mjs`.
- Produces: `selfCheckCandidate({ entry, item, combat, combatant, now, immunityUntil }) -> { entry, targets: [combatant] } | null` (null when the lockout is live or no skill is readable); `resolveSelfCheck({ entry, actor, rolled }) -> { dc, degree, outcomes }` (pure); `applyNpcSelfCheck(...)` is built in the new module with its host deps passed in, the way `npc-cast-with-ability-runtime.mjs` does.

- [ ] **Step 1: Resolve the effects and hashes (read-only).** Using the pack data in `~/pf2e-data` (tag `pf2e-8.7.2`) and `tests/fixtures/npc-check-abilities-slice.json`, find the two feats' item names, the `descriptionHash` of each text (the `npc-prose-table.mjs` helper the other entries use), and the uuids of `Effect: Stance: Devrin's Cunning Stance` and `Effect: Stance: Strategist Stance` (the `@UUID[Compendium.pf2e.feat-effects.Item.…]` links in the descriptions; use the item-id form). Record the lockout key choice (`item.id` + the marshal's own combatant id).
- [ ] **Step 2: Write the failing tests** (live-shaped NPC actor holding the feat, compendium-shaped feat and effect):
  - Table: both entries validate with `effectRules` resolving; the grant outcomes carry `preset: { flag: "auraRadius", value: 20 }` on critical success and `value: 15` on success; critical failure carries no effect but the entry has `immunity: { trigger: "critFailure", seconds: 60 }`; failure lists nothing.
  - `resolveSelfCheck` at level 4 (DC 19): total 29 → critical success, 19 → success, 12 → failure, 8 → critical failure, natural 20 and natural 1 shifting one step (the family's existing rule via `degreeOfSuccess`).
  - `selfCheckCandidate` returns null while `immunityUntil > now` and a candidate once `now` passes it.
  - Strategist uses the better of Society and Warfare Lore; Devrin's uses Deception.
  - `applyNpcSelfCheck` (with fake deps): critical success grants the effect with preset 20 on the marshal; critical failure records the 60 s window and grants nothing; failure grants nothing and records nothing; no foe is touched in any case.
  - `stance-guard.test.mjs`: a marshal already in one marshal stance is not offered the other without swapping (existing guard behaviour), and a stance effect already present is not offered again.
- [ ] **Step 3: Run** the five files. Expected: FAIL.
- [ ] **Step 4: Implement.** Add the two entries (`key` `check-vs-dc|devrins-cunning-stance` and `check-vs-dc|strategist-stance`, `cost` 1, `reviewer` text citing the pf2e 8.7.2 prose and the DC decision, `note` listing the unmodelled riders: Devrin's Cunning, an enemy struck off-guard cannot use reactions until its next turn; Strategist, a successful Recall Knowledge about an enemy makes it off-guard to the next attack by you or an ally in the aura, once per turn). Implement the module functions; add the one-line `mode === "self"` branches: in `checkAbilityCandidates` return `selfCheckCandidate(...)` wrapped as a one-element list before the foe loop; in the `checkVsDc` branch of the executor, `if (live.entry.targets.mode === "self") return applyNpcSelfCheck(...)` before the foe code. Update `docs/architecture.md` prose and GROUPS via the `update-architecture-docs` skill.
- [ ] **Step 5: Run** the five files, `tests/dungeon-combat-check-first-marks.test.mjs`, `tests/dungeon-combat-check-shape-b.test.mjs`, every test that `readFileSync`s `dungeon-combat.mjs` (grep `tests`), the cycle and export-pin guards, then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3215): Devrin's Cunning Stance and Strategist Stance as self check entries` (Refs #3215, stays open).

### Gate

World reload needed (Deployment impact). After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, gives an AI marshal each stance, forces the check result for each degree (a fudged roll in the scratch scope), and confirms: the effect appears with aura 20 on a critical success and 15 on a success, nothing on a failure, and a second use within a minute is not offered after a critical failure. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3215, stays open". The unmodelled riders go to the reporter as one File request after this merges; the planner sends it.

## Self-review

- Spec coverage: no derived link (constraint), `self` mode and `levelStandard` DC with the table comparison (Task 1), two hash-pinned entries with the four outcomes and lockout (Task 2), validator strictness (Task 1), stance guard (Task 2), riders ticketed.
- Frozen-file rule: only two one-line branches in `dungeon-combat.mjs` and one in `combat-leaves-4.mjs`; the logic is in the new module.
- Types: `levelStandardDc`, `bestSkillMod` and the entry shape are defined in Task 1 and consumed unchanged in Task 2.
