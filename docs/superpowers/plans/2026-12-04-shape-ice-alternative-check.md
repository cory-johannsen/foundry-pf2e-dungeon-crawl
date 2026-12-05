# Shape Ice Alternative Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shape Ice (the six White Dragons) becomes `auto`: creatures standing atop a reshaped 10-ft cube of ice roll the better of their Reflex save or Acrobatics check at DC 15; failure is Prone, critical failure is Prone plus a GM note to move the creature off the ice.

**Architecture:** One #935 override entry (`scripts/npc-ability-overrides.mjs`) with a new descriptor field `alternativeCheck: { save: "reflex", skill: "acrobatics", dc: 15 }`. `rollNpcAbilitySave` (`scripts/dungeon-combat.mjs` ~21076) gains a branch: when `descriptor.alternativeCheck` is present it compares the target's Reflex and Acrobatics modifiers via a pure `pickAlternativeCheck`, rolls the chosen statistic with the same roll arguments, and reports which was used. `parseSaveAbility` already lets a reviewed descriptor override `shape`, `degrees` and `mode` (`...reviewed.descriptor`), so the override supplies the placed-burst shape the text lacks.

**Tech Stack:** Node ESM, vitest, Foundry v14 / pf2e 8.5.

**Spec:** `docs/superpowers/specs/2026-12-04-shape-ice-alternative-check-design.md`

## Global Constraints

- Entry: `name: "Shape Ice"`, `save: "reflex"` (the first `@Check` the parser reads is `@Check[reflex|dc:15]`). **Read the real item text of all six dragons** (White Dragon Young/Adult/Ancient and each Spellcaster variant; rows in `tests/fixtures/npc-save-ability-slice.json` ~line 7520+) and copy `verifiedText` verbatim, covering "reshapes a cube of ice or snow it touches, up to 10 feet across", "succeed at a ... save or ... check", and the failure / critical failure sentences. One entry if the six texts share the strings, otherwise one per differing text.
- Descriptor: `shape: { areaType: "burst", distanceFeet: 5, rangeFeet: 5 }` (planner decision: a 5-ft-radius burst on a grid intersection is the 10-ft square; reach is the module's melee reach `AGENT_MELEE_REACH_FEET`; use that constant); `alternativeCheck: { save: "reflex", skill: "acrobatics", dc: 15 }`; `affectsAllies: true` (any creature atop the ice); degrees: critical success and success `none`; failure `conditions: [{ slug: "prone", value: null, durationSeconds: null }]`; critical failure the same Prone plus `gmNote`: "Fell off the ice entirely: move the creature off the ice by hand (forced movement of unspecified distance is not modeled)."; no immunity, no recharge unless the item text has one.
- `pickAlternativeCheck({ reflexMod, skillMod }) -> "reflex" | "skill"`: the higher modifier; a tie goes to Reflex; non-finite modifiers fall back to Reflex; if the target has no Acrobatics statistic, Reflex. Pure, exported from a place the test can import without Foundry (`scripts/npc-ability-parse.mjs` or `scripts/npc-ability-overrides.mjs`).
- Rolling: use the chosen pf2e statistic's `.roll({ dc: { value: 15 }, origin, item, extraRollOptions, skipDialog: true, createMessage: true })` exactly as the Reflex path does (timeout, `moduleSaveRollDepth`, outcome mapping, #960 reaction hook all unchanged); only the statistic differs. Area cover (`withSaveCover`) stays attached to the Reflex branch only (cover bonuses apply to Reflex saves, not Acrobatics checks); the choice compares unmodified modifiers. The result returned to callers is unchanged in shape plus a `rolled: "reflex" | "acrobatics"` field when `alternativeCheck` was used, and the result card text names it (e.g. "<name> rolled Acrobatics (+9 vs Reflex +7)"). **Discover** how the callers surface the roll (`summarizeSaveRoll`, result `text`) and add the name there.
- Targets: creatures in the burst at time of use; flying creatures are excluded (only ground-level creatures count as "standing atop"). **Discover** how the module detects a flying/elevated token (token `elevation` above the scene ground, or an active flying movement state) and reuse an existing helper; if none exists, use `token.elevation > 0` and say so in the PR. A creature outside the burst is unaffected. No lasting terrain object; the card notes "a cube of ice or snow was reshaped".
- Existing single-save abilities are byte-for-byte unaffected when `alternativeCheck` is absent. Existing `dungeon-combat-npc-save*.test.mjs` pass unchanged.
- AI candidates: offered like other placed-burst save abilities, aimed to catch the most enemies (reuse the existing placed-area candidate builder; no new candidate type).
- #935 audit: the six Shape Ice rows (and the `blockedBy` summary entry "Shape Ice creatureCount 6", `inlineUnparsed`) move from `reportOnly` to `auto`/`override`. **Regenerate** `tests/fixtures/npc-save-ability-audit.json` the way #1097/#1607 did (find the generator in the audit test), review that only these rows and counters move, and move the ratchet constants.
- Non-goals: a player choice dialog, slippery or difficult terrain, forced movement off the ice.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: none (no new file or import edge). Deployment impact: none (`scripts/`, tests only).

## Review Focus

- Acrobatics higher, Reflex higher and an exact tie each pick as specified, and the card names the one rolled (Task 1 tests).
- A creature with a Reflex modifier but no Acrobatics statistic still rolls Reflex without throwing (Task 1 test).
- A flying creature and a creature just outside the 10-ft area are untouched; one standing in the area is rolled (Task 2 tests).
- Critical failure applies Prone and posts the move-off note; success and critical success change nothing (Task 2 tests).
- Every other save ability's roll path and results are identical when `alternativeCheck` is absent (Task 1 regression test).

---

### Task 1: The alternative-check roll

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`rollNpcAbilitySave` branch), `scripts/npc-ability-parse.mjs` or `scripts/npc-ability-overrides.mjs` (`pickAlternativeCheck`)
- Test: `tests/npc-alternative-check.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (regression)

**Interfaces:**
- Produces: `pickAlternativeCheck({ reflexMod, skillMod }) -> "reflex" | "skill"`; `rollNpcAbilitySave(combatant, target, item, descriptor)` honors `descriptor.alternativeCheck` and returns the usual outcome with `rolled` set to `"reflex"` or `"acrobatics"` (and the card line naming it).

- [x] **Step 1: Write failing tests**: `pickAlternativeCheck` Reflex higher, skill higher, tie -> Reflex, NaN/undefined -> Reflex; with stub actors, a target whose Acrobatics modifier is higher is rolled with `skills.acrobatics.roll` (DC 15, origin and item passed) and `saves.reflex.roll` is not called; Reflex higher/tie roll `saves.reflex.roll`; no Acrobatics statistic -> Reflex; a descriptor without `alternativeCheck` behaves exactly as before (existing outcome tests unchanged); a timeout still returns null; the cover wrapper is applied only on the Reflex branch.
- [x] **Step 2: Run** `npx vitest run tests/npc-alternative-check.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc*.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1608: alternative Reflex-or-Acrobatics check roll"`

### Task 2: The Shape Ice entry, targets and audit

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs` (entry), `scripts/dungeon-combat.mjs` (flying exclusion and the card note where targets for a placed burst are gathered), `tests/fixtures/npc-save-ability-audit.json` (regenerated), `tests/fixtures/npc-save-ability-slice.json` (expectations for the six rows)
- Test: `tests/npc-ability-overrides.test.mjs`, `tests/dungeon-combat-npc-save-outcomes.test.mjs`, the audit test

**Interfaces:**
- Consumes: Task 1's `alternativeCheck` support.
- Produces: the override entry; a flying-target exclusion applied only when the descriptor sets `groundOnly: true` (set it on this entry) so other area abilities are unaffected.

- [ ] **Step 1: Write failing tests**: all six dragons (real item texts) resolve to the entry through `parseSaveAbility`, `mode: "auto"`, `family: "override"`, shape burst 5/5, `alternativeCheck` present; a changed `verifiedText` does not match; a placed burst catches only creatures inside it and excludes a flying one (`groundOnly`); failure -> Prone; critical failure -> Prone and the GM note posted; success/critical success -> no condition; the card includes the "cube of ice or snow was reshaped" line; an area ability without `groundOnly` still includes a flying creature (regression); the audit fixture changes only for the six rows and the summary entry, ratchet constants updated.
- [ ] **Step 2: Run** `npx vitest run tests/npc-ability-overrides.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs` plus the audit test — Expected: FAIL.
- [ ] **Step 3: Implement** the entry (reviewer comment: DC 15, tie to Reflex, critical failure note, burst-radius reading, flying exclusion, the specifier's calls) and the target/card changes; regenerate the audit fixture.
- [ ] **Step 4: Run** `npx vitest run tests/npc-ability*.test.mjs tests/dungeon-combat-npc*.test.mjs` and the audit test, then the full `npx vitest run` — Expected: PASS. Bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Commit** `git add scripts tests module.json && git commit -m "#1608: Shape Ice override with the alternative check"`

### Planner decisions (spec was silent)

- The 10-ft cube is modeled as a burst of radius 5 ft centered on a grid intersection within reach (covers the same 10-ft square), rather than a new square-area shape.
- Flying exclusion is opt-in per descriptor (`groundOnly`), so no other area ability changes behavior.
- Cover applies only when Reflex is the chosen statistic.
- The worker sends the ticket to `verification` after merge: a live check needs a White Dragon using Shape Ice on a PC with higher Acrobatics, one with higher Reflex, and a flyer nearby. Coordinate the audit-fixture regeneration with any other worker touching `tests/fixtures/npc-save-ability-audit.json` (#1607, #1103).
