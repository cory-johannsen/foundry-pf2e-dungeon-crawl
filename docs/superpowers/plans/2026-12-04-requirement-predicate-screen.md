# requirementPredicate Gap Screen: Per-Ability Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the #1586 screen in the #1024 golden audit using the per-ability ticket map from #1584: each of the 60 `requirementPredicate` abilities names its owning capability ticket (#1684 to #1688, or #1590 for Hunter's Onslaught), and the 14 scene- or story-specific abilities (group G) are recorded as correctly never offered with a reason. A coverage test asserts every `requirementPredicate` ability has an owner or a reason. No offered count or `MIN_OFFERED_COUNT` change.

**Architecture:** Data-only extension of #1584's mechanism (`abilityTickets`, `SCREENED_SHAPES`, `{ neverOffered }` entries in `tools/npc-self-audit.mjs`): add `"requirementPredicate"` to `SCREENED_SHAPES`, 60 entries to the map, regenerate the golden.

**Tech Stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`

## Global Constraints

- **Depends on #1584's plan being merged first** (it introduces `abilityTickets`, `SCREENED_SHAPES` and the `{ neverOffered }` form). If they are not on `origin/main` when work starts, stop and report on #1586 (do not reimplement them). #1585 touches the same golden and map, so never run these in parallel with #1584/#1585 (merge order #1584, #1585, #1586; rebase onto main and regenerate, never hand-merge the golden).
- Exact ability -> owner map (ability strings exactly as in `tests/fixtures/npc-self-ability-audit.json`; 60 abilities, 108 rows):
  - **#1684 (drain family):** Drink Blood, Drink Essence, Drain Thoughts, Drain Qi, Slurp Blood, Suck Innards, Drain Blood, plus the seven the spec did not list that share the Grabbed/Restrained-creature requirement: Blood Drain, Take Root (both drain life/blood), Smothering Grasp, Crush Chitin, There, There, Mortal Reflection.
  - **#1685 (corpse family):** Consume Flesh, Consume Organ, Absorb Memories, Consume Living Metal, Extract Bones, Soul Feeding.
  - **#1686 (own-state predicates):** Twin Parry, Dueling Dance, Aldori Parry, One for All, Commanding Draw, Chug, Restore My Masterpiece, Black Cat Curse, No Retreat, Overtake Soul, Devour Soul, plus Consume Stone (requirement: the creature "is using Cling to adhere to unworked stone", own state).
  - **#1687 (nearby-creature conditions):** Feed on Despair, Consume Confusion, Feed on Magic, Drink Emotions, Blood in the Water, Siphon Blood, Consume Essence.
  - **#1688 (event history):** Paracountess's Parry, My Turn!, Heart Break, Revealing Hypothesis, Painted Replica, Parasitic Rejuvenation, Rampant Growth.
  - **#1590 (designated enemy):** Hunter's Onslaught.
  - **Never offered (`{ neverOffered: reason }`):** Raise Bone Wall: "only in the Lower Vault of Droskar's Crucible (a named location)"; Nature's Patient Healing: "requires a natural environment (scene adjudication)"; Grab Debris: "requires its nest or another environment rich with debris"; Oceanic Armor: "requires a body of water at least as large as the creature within 120 feet"; Apprentice's Ambition: "requires a direct superior supervising (narrative)"; Consume Sacrifice: "requires a victim tied to a sacrificial pillar (a scene object)"; Restore Final Herald: "adventure-specific: Skurg must be in the Final Herald's space"; Regain Anonymity: "requires 'has a face' (a unique creature state)"; Sheriff's Blessing: "requires 'has a physical body' (a unique creature state)"; Soul Crush: "requires 'has a soul gem' (a unique item state)"; Vigor of the Damned: "requires 'has only 2 segments' (a creature-specific body state)"; Share Defenses: "requires a creature riding the shantak (mounting state, not modeled)"; Avenge the Fallen: "requires a guarded creature that is Dying or died since the guard's last turn (a guarding relationship)"; Overdrive Engine: "a unique self-destruct (200 temp HP, a steam aura, then it explodes and dies)".
  - Bully's Rage, Fanatical Frenzy and Scent of Blood are NOT `requirementPredicate` rows in the golden (they are `characterLinkedEffect`, annotated by #1584's plan); do not add them here.
  - The seven abilities not named in the spec (Blood Drain, Take Root, Smothering Grasp, Crush Chitin, There, There, Mortal Reflection, Consume Stone) are planner assignments from their real texts (the grabbed/restrained-target requirement, or Cling-on-stone own state); the worker lists them in a comment on #1586 so the specifier can reassign, and a reassignment is a one-line change to the map.
- The sum must be 60 abilities (13 + 6 + 12 + 7 + 7 + 1 + 14); the coverage test enforces that every `requirementPredicate` ability in the golden is in the map.
- `shapeTickets.requirementPredicate` stays 1586 (tracker). Never-offered abilities' ranked entries carry `neverOffered` and no `ticket`.
- Test/tool-fixture change only: no `scripts/` change, no offered-count change, `MIN_OFFERED_COUNT` stays 97. The regenerated golden changes ONLY by the new `abilityTickets` entries and the per-entry `ticket`/`neverOffered` fields of these 60 abilities; every `rows` entry and count is unchanged (verify by diff).
- Regenerate with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none. Deployment impact: none. The worker leaves #1586 OPEN as the tracker: merge with an explicit `--subject/--body` and use "Refs #1586" only (no close/fix/resolve words before an issue number, even negated); remove `in progress`/`claimed`; comment pointing at #1684-#1688.

## Review Focus

- A `requirementPredicate` ability with neither an owner nor a reason fails the coverage test (Task 1 test).
- The golden diff is only the 60 annotations (Task 1 verification).
- #1584 and #1585 annotations are untouched (Task 1 test).

---

### Task 1: Annotate the 60 abilities

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREENED_SHAPES` gains `"requirementPredicate"`; the seeded ability map gains the 60 entries), `tests/npc-self-parse-coverage.test.mjs`, `tests/npc-self-audit.test.mjs` (extend), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`

**Interfaces:** Consumes #1584's `buildAudit(rows, tickets, abilityTickets)`, `SCREENED_SHAPES` and `{ neverOffered }` entries.

- [ ] **Step 1: Write failing tests**: every `requirementPredicate` ability in the golden has a numeric owner or a `neverOffered` reason (fails today); the 14 group G abilities have reasons and no ticket; spot checks for one ability per family (Drink Blood 1684, Consume Flesh 1685, Twin Parry 1686, Feed on Despair 1687, My Turn! 1688, Hunter's Onslaught 1590); #1584/#1585 annotations unchanged; `buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)` equals `golden`.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the data and regenerate the golden; diff it (only the allowed changes); comment the seven planner assignments on #1586.
- [ ] **Step 4: Run** `npx vitest run tests/npc-self*.test.mjs` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Commit** `git add tools tests module.json && git commit -m "#1586: per-ability tickets and never-offered reasons in the self-parse audit"`

### Planner decisions (spec was silent)

- The seven unlisted abilities are assigned as above (grab-requirement abilities go with the drain family because they share its Grabbed/Restrained-in-reach predicate; Consume Stone goes with own state); each is reassignable by editing one map line.
- Merge order #1584 -> #1585 -> #1586 (shared golden and map). No live playtest; #1586 stays open as a tracker with no lifecycle label after merge.
