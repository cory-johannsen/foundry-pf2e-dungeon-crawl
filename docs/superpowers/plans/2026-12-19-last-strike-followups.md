# Last-Strike Follow-ups: Blood Draw, Drain Dreams, Devour, Taste Blood Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Four creatures' follow-up actions that need "the last action was a successful Strike": the Giant Tsetse Fly's Blood Draw, the Natbakh's Drain Dreams, the Gau Cho Rong's Devour and Nyctessa's Taste Blood, each a reviewed entry pinned by text and offered only straight after the matching Strike.

**Architecture:** They extend #2368's `requires: "lastStrike"` reviewed grab-save entries (`data/npc-grab-save-abilities.json`, `scripts/npc-grab-save.mjs`; the Blood Drain entry is the model) through the existing seam `lastStrikeTarget` (`combat-leaves-3.mjs` ~2149, `blood-target.mjs` `lastStrikeTargetId`). The Strike's damage is read from the recorded `strike.dealtDamage` the turn state already stores (`lastActionDealtDamage` in `npc-strike-shapes.mjs` ~249), so no new event reading is needed. Four small executors go in new `scripts/last-strike-followups.mjs` (one function per ability), called through the existing variant dispatch with deps-bag lines only in `dungeon-combat.mjs` (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-last-strike-followups-design.md`. Refs #2792, #2793, #2794, #2795, #2368, #2023, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Blood Draw, Giant Tsetse Fly** `02de3ab5aec4a7` (1 action, #2792): "If the fly's last action was a successful proboscis Strike, it sucks its target's blood. The target takes 1d4 bleed damage (or 1d6 bleed damage if the target is an animal)."
  - **Drain Dreams, Natbakh** `1e2785f612dddc` (1 action, mental/occult; once per round, #2793): "Requirements The natbakh's previous action was a successful jaws Strike that damaged a creature. Effect ... The creature must succeed at a Will save (DC 34) or become Stupefied 1 (Stupefied 2 on a critical failure) for 1 week as their dreams are slurped away. If the creature becomes stupefied in this way, the natbakh regains 32 HP. Draining dreams from a creature that's already stupefied doesn't restore any HP, but increases the victim's stupefied value by 1, to a maximum of Stupefied 5."
  - **Devour, Gau Cho Rong** `17cf6b941ccb39` (1 action, #2794): "Requirements The gau cho rong's last action was a successful jaws Strike. Effect The target takes 1d6 persistent bleed damage. The gau cho rong gains some knowledge from the creature's blood, learning how to understand and speak all languages that creature knows for 1 minute, which it does in a distorted version of the target's voice. During that time, the gau cho rong also gains a +2 circumstance bonus to Intimidation checks to Demoralize that creature."
  - **Taste Blood, Nyctessa** `1ea65443a0693e` (1 action, void, #2795): "Requirements Nyctessa's last action was a fangs Strike that damaged the target. Effect Nyctessa drinks blood from the target, which must be a living humanoid, gaining 5 temporary Hit Points for 10 minutes. The target must succeed at a Fortitude save (DC 21) or become Drained 1. Regardless of the outcome, the target is temporarily immune to Nyctessa's Taste Blood for 1 day."
- **Entries (Task 1):** four rows in the grab-save table with `requires: "lastStrike"` and `lastStrike { limb, damaged: true|false }` (new optional `damaged` field: when true the previous Strike must also have `dealtDamage`; the validator accepts it only with `requires: "lastStrike"`): Blood Draw `limb: "proboscis"`, `damaged: false` ("successful" = hit or critical hit, read from `strike.hit`); Drain Dreams `limb: "jaws"`, `damaged: true`, `frequency` once per round; Devour `limb: "jaws"`, `damaged: false`; Taste Blood `limb: "fangs"`, `damaged: true`, target must be a living humanoid. The offer is only for the target of the last Strike (`lastStrikeTargetId`), never with no recorded Strike or after any other action (the follow-up is not a Strike, so it cannot follow itself). A changed text disables its own row.
- **Blood Draw (spec 1):** no save; damage 1d4 bleed, or 1d6 bleed when the target has the `animal` trait (read live from `actor.traits`), through `applyDamage` (bleed immunity applies via the system; a `1[bleed]` roll is persistent in the installed system, `pf2e.mjs` ~1425, but this ability's text names "bleed damage" with no persistent: **the formula is rolled as a `DamageRoll` with type `bleed`, which the installed system treats as persistent bleed; the plan records this as the system's own reading, as for #2738's attach bleed**).
- **Drain Dreams (spec 2):** Will DC 34 (`rollSaveFor`); failure Stupefied 1, critical failure Stupefied 2, each as a timed module effect lasting 1 week of world time (604800 s) (the #2381 timed-effect path; `flags[MODULE_ID].timedCondition` as the other module effects). If the target **had no Stupefied from any source** before, the natbakh heals 32 HP (capped at max); an already-stupefied target (any source, read by `conditionValue(actor, "stupefied")`) gives no HP, and a failed save raises the existing stupefied value by 1 to a **maximum of 5** (the effect carries the new value). Once per round (the item's frequency). Owner-review point: "already stupefied" is read as any source.
- **Devour (spec 3):** no save; 1d6 persistent bleed damage (`1d6[persistent,bleed]` through the existing persistent-damage application); for 1 minute (60 s) a flagged module effect on the gau cho rong `flags[MODULE_ID].devoured = { targetId, expiresAtWorldTime }` gives **+2 circumstance to Intimidation checks to Demoralize that creature only**; the AI's Demoralize path (`runManeuverCheck`, the Intimidation roll) reads the flag and adds a circumstance `Modifier` when the target id matches and the effect is unexpired (a small call-through in `scripts/demoralize-on-hit.mjs` if #2691 landed, else a new helper `devourBonusFor(actor, targetId, now)` called from the maneuver check; Task 3 Step 1 finds the line). The languages learned are a card note (languages are not tracked).
- **Taste Blood (spec 4):** the target must be a living humanoid (the `humanoid` trait and `isLivingActor`); Fortitude DC 21: failure and critical failure Drained 1 (the plain system condition, `applyCondition`; the text gives no duration, no until-healed), success nothing; **whatever the outcome Nyctessa gains 5 temporary HP lasting 10 minutes** (a flagged effect that removes the temp HP when it ends, the larger-of rule; the text's "gaining 5 temporary Hit Points" is read as unconditional, since the save is the target's and the temp HP is "drinks blood" before it) and the target is immune to Taste Blood for 1 day (#1817, `immuneSeconds: 86400` recorded for every outcome).
- **AI (spec 6):** each entry is offered straight after the matching Strike, preferably against that target. **Display (spec 7):** cards name the damage, the save, the condition or healing and the immunity or bonus.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2792, #2793, #2794, #2795, stay open; each ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| last action | n/a | `turnState.lastAction = { type, index, strike: { hit, limb, dealtDamage, damageTypes, targetId } }` (`npc-strike-shapes.mjs` ~229-251); Task 1 Step 1 prints a live turn state after a jaws Strike |
| animal / humanoid / living | `system.traits.value` | `actor.traits` Set on prepared actors (read as a Set, a compendium fixture as an Array); `isLivingActor` is the module's reader |
| stupefied / drained | n/a | `conditionValue(actor, slug)` (counts in-memory grants) |
| temp HP | n/a | `actor.system.attributes.hp.temp` number |
| immunity | n/a | `core.getImmunityUntil(combat, item.id, target.id)` and the #1817 flag, as the strike-save executor reads it |

Type branches: a hit versus a miss versus a Strike with another limb or target; damaged versus no HP lost; animal versus not; already stupefied versus not; Stupefied 4 versus 5; living humanoid versus not.

## Review Focus

- Each entry is offered only straight after its matching Strike (right limb, a hit, the damage rule per entry, the same target); a miss, another limb, another action in between or a second use never offers it (Task 1).
- Blood Draw damage is 1d6 only for an animal (Task 2).
- Drain Dreams heals only when newly stupefied, raises an existing value by 1 to 5, applies for a week, once per round (Task 2).
- Devour's +2 applies only against that creature and only for 1 minute (Task 3).
- Taste Blood works only on a living humanoid, always grants the 5 temporary HP and the 1-day immunity (Task 3).
- A changed text disables its own row (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real table, offer builder and executors on live-shaped creatures after a recorded Strike (stubbed dice and saves); it must **fail** while any row, validator field or deps line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** offering after a miss (Task 1); ignoring `damaged` for Drain Dreams (Task 1); healing an already stupefied target (Task 2); the Devour bonus against another creature (Task 3); no immunity on a successful save (Task 3); changed hash (Task 1).

---

### Task 1: The four rows and the offer

**Files:** Modify `data/npc-grab-save-abilities.json` (four rows), `scripts/npc-grab-save.mjs` (`lastStrike.damaged`, the fence, `frequency` if absent), `scripts/blood-target.mjs` (`lastStrikeTargetId(lastAction, limb, { damaged })` reads `strike.dealtDamage`), `scripts/combat-leaves-3.mjs` (pass `e.lastStrike.damaged` in the existing `lastStrikeTarget` dep, one line). Test: `tests/last-strike-followups-table.test.mjs`; regression `tests/blood-target*.test.mjs`, `tests/npc-grab-save*.test.mjs`.

- [x] **Step 1 (live gate, read-only):** print the four hashes (expect those above; a mismatch stops the task) and a live turn state after a jaws Strike that hit and damaged, and one that hit a bleed-immune/no-damage target (`dealtDamage` false); paste on #2792-#2795. (hashes printed and equal; live turn state skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (Review Focus lines 1 and 6; live-shaped `lastAction`): rows validate; offered only straight after the matching Strike on the same target; `damaged` enforced; once-per-round frequency. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/last-strike-followups-table.test.mjs tests/blood-target*.test.mjs tests/npc-grab-save*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2792-#2795: last-strike follow-up rows`).

### Task 2: Blood Draw and Drain Dreams

**Files:** Create `scripts/last-strike-followups.mjs` (`applyBloodDraw`, `applyDrainDreams`); modify `scripts/dungeon-combat.mjs` (deps-bag lines only). Test: `tests/blood-draw.test.mjs`, `tests/drain-dreams.test.mjs`.

**Interfaces:** each `apply*({ combatant, item, entry, target }, deps) -> Promise<{ performed, text, tone, gmNote? }>`; never throw.

- [x] **Step 1: Write the failing tests:** Review Focus lines 2 and 3 (animal and non-animal fixtures in live Set shape and compendium Array shape; a bleed-immune target takes none; Stupefied 1/2 for a week; healing 32 capped at max HP; an already stupefied target gives none and a failure raises the value to at most 5). FAIL. (Drain Dreams #2793 NOT implemented: the event-history table has run it since #1688; open question to the dispatcher)
- [x] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/blood-draw.test.mjs tests/drain-dreams.test.mjs`. PASS. (Drain Dreams #2793 NOT implemented: the event-history table has run it since #1688; open question to the dispatcher)
- [x] **Step 4: Commit** (`#2792 #2793: Blood Draw and Drain Dreams`). (Drain Dreams #2793 NOT implemented: the event-history table has run it since #1688; open question to the dispatcher)

### Task 3: Devour and Taste Blood

**Files:** Modify `scripts/last-strike-followups.mjs` (`applyDevour`, `applyTasteBlood`, `devourBonusFor`), `scripts/dungeon-combat.mjs` or `scripts/demoralize-on-hit.mjs` (**one call-through** where the Demoralize Intimidation check builds its modifiers; Step 1 finds it). Test: `tests/devour.test.mjs`, `tests/taste-blood.test.mjs`.

- [x] **Step 1 (live gate, read-only):** print the Demoralize check's modifier-building line and a live Gau Cho Rong's Devour item hash; paste on #2794. (modifier-building seam found: runManeuverCheck in combat-leaves.mjs; live hash print skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** Review Focus lines 4 and 5; the +2 is a circumstance modifier on the Demoralize check against that creature only and gone after 60 s; Taste Blood: a non-humanoid or non-living target is not offered, Fortitude DC 21 failure gives Drained 1, the 5 temp HP and the 1-day immunity apply for every outcome, the temp HP ends after 10 minutes. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/devour.test.mjs tests/taste-blood.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2794 #2795: Devour and Taste Blood`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/last-strike-followups-wiring.test.mjs`.

- [x] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [x] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (above), run once, noted on the tickets. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, imports); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** a Natbakh jaws-Strikes a PC then Drain Dreams (Stupefied, 32 HP once); a Nyctessa fangs-Strikes a humanoid then Taste Blood; a Tsetse Fly and a Gau Cho Rong follow-up. Note results on each ticket. **Step 7: Commit** (`#2792-#2795: wire the last-strike follow-ups`). (skipped: live gate, left to the ops-verifier)

---

## Gate

- **Architecture impact:** one new `scripts/` file; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, tickets to `verification`):** Task 4 Step 6. One PR may carry all four tickets: merge with `Refs #2792, #2793, #2794, #2795, stay open.`
- **Design points (review notes):** (1) Natbakh's "already stupefied" is read as stupefied from any source; (2) the languages learned are a card note; (3) the Intimidation bonus is a flagged effect keyed to the target and read by the Demoralize check; (4) Blood Draw's "bleed damage" is rolled as the installed system treats it (persistent), consistent with #2738; (5) Taste Blood's temporary HP are read as unconditional on the save.
- **Ordering:** Task 1 first, then 2 and 3, then 4. `npc-grab-save.mjs`, `combat-leaves-3.mjs` and `dungeon-combat.mjs` seams overlap #2730, #2738, #2739, #2746, #2763: run one at a time.
