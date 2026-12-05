# Steal Knowledge Chosen Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Steal Knowledge (the six Whisper Dragons) becomes `auto`: on a failed Will save the module picks the target's highest-modifier core skill and creates paired 1-minute status effects, -1 (critical failure -2) on the target and +1 (+2) on the dragon, for that skill. The pair is created, replaced and removed together.

**Architecture:** A #935 override entry with a new reviewed outcome effect kind `chosenSkillPair` in the #987 outcome grammar's applier (`scripts/save-outcome-effects.mjs`, `applyOne` switch), built on the existing `createTimedEffectFromRules` (same file, ~line 46). A pure `pickTargetSkill(skills) -> slug` picks the skill. Paired effects carry a shared module flag so a repeat use replaces them and deleting either removes its partner.

**Tech Stack:** Node ESM, vitest, Foundry v14 / pf2e 8.5.

**Spec:** `docs/superpowers/specs/2026-12-04-steal-knowledge-chosen-skill-design.md`

## Global Constraints

- Entry: `name: "Steal Knowledge"`, `save: "will"`; DC read from each item (28 etc.), not the table. **Read the real item text of all six dragons** (Whisper Dragon Young/Adult/Ancient, each with a Spellcaster variant; rows in `tests/fixtures/npc-save-ability-slice.json` ~line 6095+) and copy `verifiedText` verbatim (the "choosing a skill to affect" sentence, the Success/Failure/Critical Failure blocks incl. the en-dash minus signs). One entry if the six texts share the strings, otherwise one per differing text.
- Descriptor degrees: critical success and success `none`; failure `effects: [{ kind: "chosenSkillPair", pick: "targetHighest", magnitude: 1, durationSeconds: 60 }]`; critical failure the same with `magnitude: 2`. (Planner decision: the spec's `chosenSkill: { pick: "targetHighest" }` lives on the effect object as `pick`, because the applier receives the effect, not the descriptor; the descriptor shape is otherwise standard.) Add the kind to the grammar header comment and `describeOutcomeEffect` ("Steal Knowledge: -1/+1 to <skill>").
- `pickTargetSkill(skills) -> string | null`: input `{ [slug]: { mod: number } }`; considers only the 16 core skills (acrobatics, arcana, athletics, crafting, deception, diplomacy, intimidation, medicine, nature, occultism, performance, religion, society, stealth, survival, thievery); Lore skills and any other key are ignored; highest `mod` wins; ties break alphabetically by slug; non-finite mods are skipped; none valid -> `null`. Reads the target's displayed modifier (`actor.skills[slug].mod`, which includes conditions), per the specifier's call. Exported from `scripts/save-outcome-effects.mjs` or a small pure sibling imported by it.
- Effects: target effect `Steal Knowledge (<Skill>)`: `FlatModifier` rule `{ key: "FlatModifier", selector: "<slug>", type: "status", value: -magnitude, label }`; dragon effect with `+magnitude` on the same selector; both 60 s via `createTimedEffectFromRules` (target effect: `target` = the target; dragon effect: `target` = `{ actor: combatant.actor, token: combatant.token }`, same origin item), tagged with `hasAgentFlags({ saveOutcome: { kind: "chosenSkillPair" }, stealKnowledge: { useId, role: "target" | "source", sourceTokenId, targetTokenId, skill } })` so combat-end cleanup removes them like other timed save effects. Name/description state the skill and magnitude.
- Stacking: PF2e's own status-modifier rules apply (only the highest status bonus/penalty counts). Before creating a pair, delete any existing pair on the same target + same dragon + same skill (same `sourceTokenId`, `targetTokenId`, `skill`), so a repeat use replaces rather than accumulates. Different skills or targets create separate pairs. If the target has no pickable skill, apply nothing and post "no skill to affect" (reported, never thrown).
- Partner removal: when either effect with the `stealKnowledge` flag is deleted early (target dies, GM removes it), the partner (same `useId`) is deleted too. Implement as a GM-client-only `deleteItem` handler registered in `scripts/module.mjs` (**discover** whether a `deleteItem` hook for module effects already exists and extend it instead of adding another; guard against recursion because the handler deletes the partner). Natural expiry of both at 60 s needs no handler action (both expire together; the handler must tolerate an already-gone partner).
- Applied once per target per use; the dragon's effect is created once per successful application on each failed target (two failed targets -> two pairs; stacking handled by PF2e's non-stacking rule and the replace rule above only for the same target).
- Non-goals: a GM prompt for the skill, Lore skills. The existing grammar and every other effect kind unchanged.
- #935 audit: the six Steal Knowledge rows (`unparsedBlock` -> `auto`/`override`) and the summary entry "Steal Knowledge creatureCount 6" move; **regenerate** `tests/fixtures/npc-save-ability-audit.json` the way #1097/#1607 did (find the generator in the audit test), review that only these rows and counters move, and move the ratchet constants.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none (no new file; `module.mjs` already imports from the combat/effect modules; if a new import edge appears run `update-architecture-docs`). Deployment impact: none (`scripts/`, tests only).

## Review Focus

- Tie between two skills picks the alphabetically first; a Lore skill with the highest mod is ignored; no valid skill applies nothing without throwing (Task 1 tests).
- Critical failure creates -2/+2; failure -1/+1; success and critical success create nothing (Task 2 tests).
- A repeat use on the same target and skill replaces the earlier pair rather than leaving four effects (Task 2 test).
- Deleting the target's effect removes the dragon's, and the removal does not loop (Task 2 test).
- An orphaned bonus is never left after combat end (both agent-tagged; Task 2 test).

---

### Task 1: Skill pick and the `chosenSkillPair` effect

**Files:**
- Modify: `scripts/save-outcome-effects.mjs` (`pickTargetSkill`, `applyChosenSkillPair`, `applyOne` case, header comment, `describeOutcomeEffect`)
- Test: `tests/save-outcome-chosen-skill.test.mjs` (new)

**Interfaces:**
- Produces: `pickTargetSkill(skills) -> string | null` (above); `applyChosenSkillPair(ctx, effect) -> Promise<string>` (summary line naming the skill and magnitude; ctx as the other appliers: `{ combatant, item, target, ... }`).

- [x] **Step 1: Write failing tests**: `pickTargetSkill` highest, tie -> alphabetical, Lore ignored, non-finite skipped, empty -> null; `applyChosenSkillPair` with stub actors creates exactly two effects (target `-1`, dragon `+1`, selector = the picked skill, 60 s, shared `useId`, agent-tagged); magnitude 2 gives -2/+2; a prior pair for the same target + dragon + skill is deleted first, a pair for another skill is kept; no pickable skill creates nothing and returns a "no skill to affect" line; a failing creation is thrown to `applyOutcomeEffects`, which reports "apply by hand" without stopping other effects (existing contract); `describeOutcomeEffect` text.
- [x] **Step 2: Run** `npx vitest run tests/save-outcome-chosen-skill.test.mjs tests/save-outcome*.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1609: chosen-skill paired effects for save outcomes"`

### Task 2: The entry, partner removal and audit

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs` (entry), `scripts/module.mjs` (partner-removal `deleteItem` handler, GM client only), `tests/fixtures/npc-save-ability-audit.json` (regenerated), `tests/fixtures/npc-save-ability-slice.json` (expectations for the six rows)
- Test: `tests/npc-ability-overrides.test.mjs`, `tests/dungeon-combat-npc-save-outcomes.test.mjs`, `tests/steal-knowledge-partner.test.mjs` (new), the audit test

**Interfaces:**
- Consumes: Task 1's effect kind.
- Produces: the override entry; `removeStealKnowledgePartner(effect, deps) -> Promise<boolean>` (exported from `save-outcome-effects.mjs`; deletes the sibling effect with the same `useId` on its owner actor; never throws; false when no partner or already gone), wired from `module.mjs`.

- [x] **Step 1: Write failing tests**: all six dragons (real texts) resolve via `parseSaveAbility` to `mode: "auto"`, `family: "override"`, each with its own DC and `save: "will"`; a changed `verifiedText` does not match; an end-to-end failure on a PC applies -1/+1 on the picked skill and a critical failure -2/+2, success none (existing outcome-test harness); `removeStealKnowledgePartner` deletes the partner, tolerates a missing partner, does nothing for an effect without the flag, and does not recurse (deleting the partner does not delete the first again); the module handler is GM-only; audit fixture changes only for the six rows and the summary entry, ratchet constants updated.
- [x] **Step 2: Run** `npx vitest run tests/npc-ability-overrides.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs tests/steal-knowledge-partner.test.mjs` plus the audit test — Expected: FAIL.
- [x] **Step 3: Implement** the entry (reviewer comment: DC per item, the minus signs in the text, "choosing a skill" modeled as target-highest per owner decision, Lore excluded, the specifier's partner-removal call), the partner removal and its hook; regenerate the audit fixture.
- [x] **Step 4: Run** `npx vitest run tests/npc-ability*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat-npc*.test.mjs` and the audit test, then the full `npx vitest run` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [x] **Step 5: Commit** `git add scripts tests module.json && git commit -m "#1609: Steal Knowledge override with paired skill effects"`

### Planner decisions (spec was silent)

- The `chosenSkill`/`pick` setting is carried on a new outcome effect kind (`chosenSkillPair`) rather than a descriptor-level field, because the applier sees effects, not the descriptor.
- Agent-tagging both effects ties their lifetime to combat end, so a bonus is never orphaned on the dragon.
- A repeat use replaces the earlier pair only for the same dragon + target + skill.
- The worker sends the ticket to `verification` after merge: a live check needs a Whisper Dragon failing a PC's Will save (see the picked skill on the card, the paired effects, and deleting one removing the other). Serialize with #1607/#1608/#1103, which also regenerate `tests/fixtures/npc-save-ability-audit.json`.
