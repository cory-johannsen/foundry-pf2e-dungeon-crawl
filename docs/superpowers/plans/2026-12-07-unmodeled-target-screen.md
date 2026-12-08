# unmodeledTarget Gap Screen: Per-Ability Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1590 screen in the #1024 golden audit: each of the 100 `unmodeledTarget` abilities (132 rows) names its owning capability ticket (#1758 to #1763, #1685, #1684, #1747, #1699, #1743), with a coverage test that the ten groups cover exactly those 100 abilities. No offered count or `MIN_OFFERED_COUNT` change. This is the last of the #1584 to #1590 screens.

**Architecture:** Data-only extension of the existing mechanism in `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`, `SCREENED_SHAPES`, `isOwned`): add `"unmodeledTarget"` to `SCREENED_SHAPES`, and add an exported group table `UNMODELED_TARGET_GROUPS` (group key -> `{ owner, abilities[] }`) from which the `SCREEN_ABILITY_TICKETS` entries for this shape are generated, so the test can assert the groups partition the golden's abilities. Regenerate the golden.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-unmodeled-target-screen-design.md`

## Global Constraints

- #1584 to #1589's plans must be implemented on `origin/main` (`SCREENED_SHAPES` lists `selfEffectOutsideGrammar`; `isOwned` and array owners exist). If not, stop and report on #1590; never reimplement them. Never run in parallel with any ticket that regenerates `tests/fixtures/npc-self-ability-audit.json`; rebase and regenerate, never hand-merge the golden.
- Groups (ability strings exactly as in the golden, which differ slightly from the spec's prose where noted; 100 abilities, 132 rows; counts in brackets):
  - **A -> 1758 [17]:** Dire Warning, No Quarter!, Battle Cry, Reminder of Doom, Call to Action, Call to Blood, Bark Orders, Lantern of Hope, Song of the Skies, Recount Epic, Inspired Recitation, Stay in the Fight!, Cleansing Earth, Healing Pulse, Living Shields, Prepare Fangs, Body Shield.
  - **B -> 1759 [28]:** Word of Heroism, Word of Caution, Word of Vigor, Bodyguard's Defense, Living Shield, Bosun's Command, Leader's Command, Plunderer's Command, Captain's Command, Fox's Wager, Gift of Hospitality, Sting of the Lash, Vitality of Hell, Medic!, Eat a Pickle, Spotlight, Mend Soul, Bound in Death, Damned Restoration, Serve Tea, Profane Gift, Pilgrim's Ward, Inspire Envoy, Inspiration, Raise Defenses, Activate Defenses, I Am the Law!, Bond in Light.
  - **C -> 1760 [16]:** Hunt Prey, Hunt Will, Lawbringer, Challenge Foe, Engaging Duel, Sight Prey, Evoke Fault, Denounce, Guiding Words, Pinpoint Weakness, Davai!, Magnificent…!, Conduct the Experiment, Medical Malpractice, Sage's Analysis, Accelerating Inquest.
  - **D -> 1761 [12]:** Call to Halt, Goblin Song, Fiery Rhetoric, Hunted Fear, Pyre's Mercy, Remember, You're Under Oath (the golden's spelling has a comma), Cite Precedent, Fickle Prophecy, Kharnas's Blessing, Hypnotic Stare, Arcane Consumption, Inhale Light.
  - **E [8]:** Consume Flesh, Feast, Carrion Eater, Subsume, Soul Gorge, Soul Lock, Soak Cap -> 1685; Drain Blood -> 1684.
  - **F -> 1762 [6]:** Sanguine Rain, Conductive Downpour, Scraping Clamor, Catchy Slogan, Technology Control, Chaotic Spawning.
  - **G -> 1747 [8]:** Asp Stance, Hunter's Precision, Close Ranks, Imbue Righteousness, Monologue, Hobgoblin Phalanx, Commanding Shout, Chant of Dominance.
  - **H -> 1699 [2]:** Blood Soak, Icy Protection.
  - **I -> 1743 [1]:** Forest Step.
  - **J -> 1763 [2]:** Surgical Rend, Sixfold Flurry.
  - 17 + 28 + 16 + 12 + 8 + 6 + 8 + 2 + 1 + 2 = 100.
- Names already in the map from earlier screens must not conflict: Blood Soak is 1699 (#1587), Consume Flesh is 1685 and Drain Blood is 1684 (#1586); these agree with groups H and E, so keep one entry each. If any other name in these groups is already mapped to a different owner, merge into a sorted array and report it on #1590 (never overwrite). Bark Orders, Battle Cry and No Quarter! also have rows in other shapes (offered); `buildAudit` annotates only remainder rows, so the offered rows must be unchanged (assert in a test).
- Spec's "Abilities assigned to #1590 by earlier screens ... have moved to the matching new ticket" (Stoke the Fervent, Inspiring Display, Enraging Whistle, Call Dancers, Telepathic Ballad, Warning Hoot, Shelyn's Thanks, Ancestral Response, Word of Advice, Words of Encouragement, Artificer's Command, Hunter's Onslaught): these are NOT `unmodeledTarget` rows; the earlier screens' entries for them still say #1590. Re-pointing them to #1758/#1759/#1760 is OUT of this plan's scope (the #1584 to #1589 golden annotations stay as merged); note it on #1590 as a follow-up for the specifier to decide, and do not edit those entries.
- `shapeTickets.unmodeledTarget` stays 1590 (tracker).
- Test/tool-fixture only: no `scripts/` change, no offered-count change, `MIN_OFFERED_COUNT` stays 97. The regenerated golden changes ONLY by new `abilityTickets` entries and the per-entry `ticket` fields of these abilities; every `rows` entry and count is unchanged (verify by diff).
- Regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: none. Deployment impact: none. The worker leaves #1590 OPEN as a tracker: merge with explicit `--subject/--body` using only "Refs #1590" (no close/fix/resolve words before an issue number, even negated); remove `in progress`/`claimed`; comment pointing at #1758-#1763. Those six tickets need their own specs and are not part of this plan.

## Review Focus

- The ten groups partition exactly the golden's 100 `unmodeledTarget` abilities: no ability missing, none duplicated across groups, none extra (Task 1 test).
- A new `unmodeledTarget` ability added later without an owner fails the coverage test (Task 1).
- Offered rows of Bark Orders, Battle Cry and No Quarter! are unchanged (Task 1 test).
- The golden diff is only the annotations, and earlier screens' entries are untouched (Task 1 verification).

---

### Task 1: Annotate the 100 abilities

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREENED_SHAPES` gains `"unmodeledTarget"`; new exported `UNMODELED_TARGET_GROUPS`; `SCREEN_ABILITY_TICKETS` gains entries generated from it), `tests/npc-self-parse-coverage.test.mjs`, `tests/npc-self-audit.test.mjs` (only if its screened-shape assertions enumerate shapes), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`

**Interfaces:**
- Produces: `UNMODELED_TARGET_GROUPS: Readonly<Record<string, { owner: number | number[], abilities: string[] }>>`; group E is expressed as two groups (`E1` owner 1685, `E2` owner 1684) so every group has one owner.
- Consumes: the existing `buildAudit(rows, tickets, abilityTickets)`, `SCREENED_SHAPES`, `isOwned`.

- [ ] **Step 1: Write failing tests**: the union of `UNMODELED_TARGET_GROUPS` abilities has no duplicates and equals the golden's set of `unmodeledTarget` abilities exactly (fails today); each ability in the golden is owned; per-group counts 17, 28, 16, 12, 7+1, 6, 8, 2, 1, 2; spot checks Dire Warning 1758, Word of Heroism 1759, Hunt Prey 1760, Call to Halt 1761, Soul Lock 1685, Drain Blood 1684, Sanguine Rain 1762, Asp Stance 1747, Icy Protection 1699, Forest Step 1743, Surgical Rend 1763; the other screened shapes' annotations unchanged; offered Bark Orders/Battle Cry/No Quarter! rows unchanged; `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the group table and generated entries; regenerate the golden; diff it (only the allowed changes).
- [ ] **Step 4: Run** `npx vitest run tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1590: per-ability owners in the self-parse audit"`

### Planner decisions (spec was silent)

- The group table is the single source for the map, so the "ten groups cover exactly 100" assertion is a real check of the data, not a restatement.
- Names follow the golden's spelling ("Remember, You're Under Oath"; the four Commands listed individually).
- Re-pointing the earlier screens' #1590 entries is deliberately left out and flagged for the specifier.
- No live playtest; #1590 stays open as a tracker with no lifecycle label after merge.
