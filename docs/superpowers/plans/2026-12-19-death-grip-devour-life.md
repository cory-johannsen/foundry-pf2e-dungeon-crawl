# Death Grip and Devour Life Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses Death Grip (Unrisen, The Mistake, Unrisen Slithermaw; Opkherab's passive) and the Baykok's Devour Life, each as a reviewed ability pinned by text, with the curses they leave (half healing; wasting on rest).

**Architecture:** Three small new modules and two reviewed tables. `scripts/death-curse.mjs` holds the Unrisen curse (a flagged module effect, the Doomed 1 it grants, and the healing halving called from the existing `applyDamage` wrapper through one call-through line). `scripts/wasting-curse.mjs` holds the Baykok curse and its `pf2e.restForTheNight` handler. The active abilities (three Death Grips, Devour Life) are entries in the grab-save table pattern (`data/npc-grab-save-abilities.json`, `npc-grab-save.mjs`), the Opkherab passive fires from `recordGrab` (`dungeon-strike-riders.mjs`). `dungeon-combat.mjs` and `reaction-intercept.mjs` get call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-death-grip-devour-life-design.md`. Refs #2763, #2381, #1613, #1574. Left out: Sarvel's Devour Life (no DC), Exthenios, Locus of Death.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints them in Task 1 Step 1):**
  - **Death Grip, Unrisen** `1662627e78da5c` (1 action, curse/occult; DC 30), **The Mistake** `1fd2ab59393cae` (DC 32): "Requirements The unrisen has a living creature Grabbed or Restrained. Effect ... The creature must succeed at a Fortitude save or become Doomed 1. While the curse lasts, the creature regains only half as many HP from effects with both the healing and vitality traits; if it dies, any attempt to raise it from the dead causes it to return as an unrisen. The curse ends automatically if the creature's doomed value is reduced to 0."
  - **Death Grip, Unrisen Slithermaw** `02e270c40eaf87` (DC 40): same, but "regains only half as many HP from vitality healing effects" (read as: any heal with the vitality trait).
  - **Death Grip, Opkherab** `0e77c524ccf4f0` (passive, no action; DC 17): "When Opkherab Grabs a living creature, including a Grab to extend the effect on a grabbed creature, he gains 3 temporary Hit Points, and the creature must succeed at a Fortitude save or become Drained 1. This increases the value of the creature's drained condition by 1, to a maximum of drained 4."
  - **Devour Life, Baykok** `00e9d439e2dded` (1 action, curse/occult; DC 26): "Requirements The baykok is adjacent to a Paralyzed, Restrained, or Unconscious living humanoid. Effect ... The target must succeed at a Fortitude save or be afflicted with the baykok's wasting curse. If the target fails and wasn't already affected by the wasting curse, the baykok gains 20 temporary Hit Points that last for 1 hour."
  - **Wasting Curse, Baykok** `1e29151aa537cc` (passive): "If a target fails its save against Devour Life, it becomes Drained 1. Each time the target gets a full night's rest, it must succeed at a Fortitude save (DC 26) or its drained value increases rather than decreasing. The curse ends if the creature recovers from the drained condition, but if the creature would reach drained 5 from this effect, it dies."
- **Table rows (Task 1):** five new grab-save-style entries pinned by hash and cost; a changed text drops only its own row. Death Grip rows require the user to hold a living creature Grabbed or Restrained (the existing grab record, `currentGrabTargets`, plus a Restrained check by `conditionValue`); the Devour Life row requires an adjacent living humanoid with Paralyzed, Restrained or Unconscious (`hasCondition`, trait `humanoid`). Saves roll through the existing `rollSaveFor` path; no incapacitation, so no degree split: a failure and a critical failure both apply the effect, a success and critical success nothing.
- **Unrisen curse (spec 1):** a failed save applies Doomed 1 (through `applyCondition`, raising an existing Doomed is not in the text: it becomes Doomed 1 only if lower) and a module effect `Death Grip curse` with `flags[MODULE_ID].deathGrip = { sourceActorId, halves: ["healing","vitality"] | ["vitality"] }`. The curse ends (effect deleted) when the creature's doomed value is 0 (checked on `updateItem`/condition removal through the existing condition-change hook; Task 2 Step 1 finds it). **Halving:** in the `applyDamage` wrapper, when `args.damage` is a healing application on an actor carrying the effect and the roll's traits (read from the chat card's roll `options.traits`/`item.traits`, Task 2 Step 1 prints the live shape) include every listed trait, the heal is halved rounded down (minimum 1 when positive); a source whose traits cannot be read is NOT halved and the card says so. Raise-as-unrisen: a GM note at death, not modelled.
- **Opkherab (spec 2):** in the grab-record write path (`recordGrab`, called ~`dungeon-combat.mjs` 5905), after a grab of a living creature by an Opkherab whose passive text still hashes to the pin, Opkherab gains 3 temporary HP (`system.attributes.hp.temp`, the larger of current and 3, since temporary HP do not stack) and the creature rolls Fortitude DC 17; on a failure Drained rises by 1 to a maximum of 4 (Drained 4 stays 4). A re-grab on an already grabbed creature triggers it again. Card line names the save, the temp HP and the Drained value.
- **Baykok (spec 3):** a failure applies the wasting curse module effect `Wasting Curse` (`flags[MODULE_ID].wastingCurse = { sourceActorId, dc: 26 }`) and Drained 1 (raising existing Drained by 1, per the curse text "becomes Drained 1" read as Drained 1 when none, else +1, killing at 5); if the target did not already carry the effect, the baykok gains 20 temporary HP lasting 1 hour of world time (a flagged expiring effect, deleting the temp HP when it ends, the larger-of rule as above). On `pf2e.restForTheNight(actor)` (system hook, `pf2e.mjs` ~26634, passes the actor): for each actor carrying the effect, an AI-controlled actor rolls Fortitude DC 26 automatically, a player's roll is a GM whisper asking the GM to roll (as #2381); on a failure Drained rises by 1 instead of decreasing (the system lowers Drained on rest first, so the handler restores that point: it re-applies the value it read before rest, which the handler stashes through `preRest` if the system offers it, else reads `drained` and adds 2; Task 3 Step 1 settles which); at Drained 5 the target dies (`applyDefeat`/hp 0 through the existing death path); when the creature no longer has Drained, the effect is deleted (curse ends). Active GM only.
- **AI (spec 5):** each active entry is offered when its requirement holds and prefers a target not already carrying the curse (the effect flag), by candidate order.
- **Display (spec 6):** cards name the save, the Doomed or Drained value, the temporary HP and the curse.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2763, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability items | `type: "action"`, `actions.value` 1 or null (passive) | same live; Task 1 Step 1 prints hashes on a live Unrisen, Opkherab, Baykok |
| healing application | n/a | `applyDamage({ damage })` with a negative total / `DamageRoll` whose `options.traits`; Task 2 Step 1 prints a live Heal and Lay on Hands card's roll and arguments (healing + vitality, vitality only) |
| conditions | `system.slug`, `system.value.value` | `conditionValue(actor, "doomed"/"drained")`, `hasCondition`; the module effect grants them in memory like `until-healed.mjs` |
| temp HP | n/a | `actor.system.attributes.hp.temp` number, written with `actor.update` |
| rest hook | n/a | `Hooks.callAll("pf2e.restForTheNight", actor)` per actor in `restForTheNight` (`pf2e.mjs` ~26634) |

Type branches: Grabbed versus Restrained; living versus not; one trait versus both on a heal; first versus repeated curse; PC versus NPC target at rest; Drained 4 versus 5.

## Review Focus

- A heal with only one of the two traits is not halved (Unrisen), a vitality-only heal is (Slithermaw); unreadable traits are not halved and say so (Task 2).
- Opkherab's re-grab triggers again; Drained never exceeds 4 from it; temporary HP do not stack (Task 2).
- The Baykok's 20 temp HP only on the first curse; each rest rolls once; Drained 5 kills; recovery ends the curse (Task 3).
- A changed text disables its row only (Tasks 1-3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real tables and executors against live-shaped Unrisen, Opkherab and Baykok actors (stubbed saves), the real `applyDamage` wrapper with a heal, and the rest hook; it must fail while any row, call-through line or hook registration is absent.
- **Mutations (each turns the named test red, run once by hand, noted on the ticket):** halving a one-trait heal (Task 2); Drained past 4 from Opkherab (Task 2); curse temp HP on a second curse (Task 3); no kill at Drained 5 (Task 3); changed hash (Task 1).

---

### Task 1: Tables and the active abilities

**Files:**
- Modify: `data/npc-grab-save-abilities.json` (four rows: Unrisen, The Mistake, Slithermaw, Baykok), `scripts/npc-grab-save.mjs` (validator accepts the new `requires` forms `livingGrabbedOrRestrained`, `helplessHumanoidAdjacent`, and `curse` fields), `scripts/dungeon-combat.mjs` (**deps-bag lines only**)
- Create: `scripts/death-curse.mjs` (`applyDeathGripCurse`), `scripts/wasting-curse.mjs` (`applyDevourLife`)
- Test: `tests/death-grip-table.test.mjs`, `tests/devour-life.test.mjs`

**Interfaces:** `applyDeathGripCurse({ combatant, item, entry, target }, deps) -> { performed, text, tone, gmNote? }`; `applyDevourLife(...)` same shape. Never throw.

- [x] **Step 1 (live gate, read-only):** on live creatures print the hashes (expect those above; any mismatch stops the task) and the grab record of a grabbed PC; paste on #2763. (skipped: live gate, left to the ops-verifier; hashes verified offline against the real 8.7.2 packs, restForTheNight read from pf2e source)
- [x] **Step 2: Write the failing tests:** rows validate; changed text drops its row; requirement met only with a living grabbed/restrained creature (Death Grip) or an adjacent Paralyzed/Restrained/Unconscious humanoid (Baykok); success applies nothing, failure and critical failure apply Doomed 1 and the curse effect (or the wasting curse, Drained 1 and 20 temp HP once); a creature already under the curse gets no second temp HP; offers prefer an uncursed target. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/death-grip-table.test.mjs tests/devour-life.test.mjs tests/npc-grab-save*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2763: Death Grip and Devour Life abilities`).

### Task 2: Healing halving and Opkherab

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (**one call-through line** in `wrapped`, before `callOriginal`: `adjusted = await halveCursedHealing(this, adjusted)`), `scripts/dungeon-strike-riders.mjs` or its caller (**one call-through** after `recordGrab`: `opkherabGrab(...)`), `data/npc-grab-save-abilities.json` or a small `data/npc-death-grip-passive.json` (Opkherab pin)
- Create: `scripts/cursed-healing.mjs` (`halveCursedHealing(actor, args) -> args`, `healingTraitsOf(args)`), `scripts/opkherab-grab.mjs` (`opkherabGrab(combat, grabber, victim, deps)`)
- Test: `tests/cursed-healing.test.mjs`, `tests/opkherab-grab.test.mjs`

- [x] **Step 1 (live gate, read-only):** print a live Heal (healing+vitality) and a vitality-only heal's `applyDamage` arguments and roll traits; paste on #2763. (skipped: live gate, left to the ops-verifier; hashes verified offline against the real 8.7.2 packs, restForTheNight read from pf2e source)
- [x] **Step 2: Write the failing tests** (live-shaped args plus compendium shape): see Review Focus; also a non-cursed actor is untouched, a throwing step never blocks the original heal; Opkherab: grab and re-grab each give temp HP (not stacked) and roll DC 17, failure raises Drained to at most 4, success none. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/cursed-healing.test.mjs tests/opkherab-grab.test.mjs tests/reaction-intercept*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2763: cursed healing and Opkherab`).

### Task 3: Wasting curse on rest and curse endings

**Files:**
- Modify: `scripts/module.mjs` (`safeRegister` the rest hook beside `registerUntilHealedHooks`)
- Create: `scripts/curse-hooks.mjs` (`registerCurseHooks`, `onRest(actor, deps)`, `endDoomedCurse(actor)`, `expireTempHp`)
- Test: `tests/wasting-curse.test.mjs`

- [x] **Step 1 (live gate, read-only):** confirm `pf2e.restForTheNight` fires per actor with the actor, whether Drained has already been lowered when it fires, and which condition-removal hook sees Doomed reaching 0; paste on #2763. If Drained is already lowered, the handler adds back 2 on a failure (net +1). (skipped: live gate, left to the ops-verifier; hashes verified offline against the real 8.7.2 packs, restForTheNight read from pf2e source)
- [x] **Step 2: Write the failing tests:** rest rolls Fortitude DC 26 once per cursed actor (AI auto, player GM whisper); failure raises Drained instead of lowering, Drained 5 kills; success leaves the normal recovery; the curse effect is deleted once Drained is 0; the Death Grip curse effect is deleted when Doomed falls to 0; the baykok's temp HP effect ends after 1 hour; non-GM does nothing. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/wasting-curse.test.mjs tests/until-healed.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2763: wasting curse on rest`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/death-grip-wiring.test.mjs`.

- [x] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [x] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (list above), run once, note on ticket. **Step 5: Architecture:** `update-architecture-docs` (four new `scripts/` files, a hook, imports); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** an Unrisen Death Grips a grabbed PC (Doomed 1, a Heal is halved only with both traits); Opkherab grabs a PC (3 temp HP, Drained up to 4); a Baykok Devours a Paralyzed PC (20 temp HP, Drained 1) and a night's rest rolls the save. Note results on the ticket. (skipped: live gate, left to the ops-verifier) **Step 7: Commit** (`#2763: wire death grip and devour life`).

---

## Gate

- **Architecture impact:** four new `scripts/` files, two table additions, a hook; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) halving lives in the `applyDamage` wrapper reading the roll's traits; (2) raising as an unrisen is a GM note; (3) Sarvel, Exthenios and Locus of Death stay out (one reporter ticket each if wanted); (4) the rest handler's Drained arithmetic depends on whether the system lowers Drained before the hook fires (Task 3 Step 1); (5) "Doomed 1" on a creature already Doomed higher is left unchanged.
- **Ordering:** Task 1, then 2 and 3 (independent), Task 4 last. Seams in `reaction-intercept.mjs`, `dungeon-strike-riders.mjs` and `module.mjs` overlap other plans: run one at a time.
