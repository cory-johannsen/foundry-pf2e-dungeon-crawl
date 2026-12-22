# Troop Condition Reads Cover Every Segment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A condition read on a troop-trait NPC sees every segment actor, so a troop is one creature that is prone, frightened 2 or deafened as a whole.

**Architecture:** `actorHasCondition` in `combat-primitives.mjs` becomes troop-aware through a leaf helper in `troop-segments.mjs`; a sibling `actorConditionValue` returns the maximum. The direct `.hasCondition(` / `.getCondition(` / `actor.conditions` slug reads in `scripts/` are converted one line each, and a whole-`scripts/` scan guard keeps them converted.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-troop-condition-reads-design.md` (Refs #3480, #3445, #3479, #3402, #2530, #3290).

## Global Constraints

- A presence read is true when any segment actor has the condition; a value read is the maximum across segments; a non-troop reads its own conditions only. Every condition follows the rule.
- Roll-option conditions (off-guard from flanking) are not items and stay as pf2e reads them. A segment's own position stays per segment (#2530).
- `scripts/dungeon-combat.mjs` is frozen (#2388); no site there needs an edit (the table below has none). Run the source-pin tests anyway if it changes.
- No import cycle: `troop-segments.mjs` imports only `npc-prose-table.mjs` and `linked-effect-create.mjs`; `combat-primitives.mjs` gains the import from `troop-segments.mjs` (check with the cycle test, `tests/architecture-*` / `tools/` cycle guard).
- Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium/test shape | How checked |
|---|---|---|---|
| `actor.conditions` | pf2e ConditionCollection, iterable of ConditionPF2e (`.slug`, `.value`, `.system.value.value`) | an Array of `{slug, value}` in test fixtures | troop-segments.mjs:342 reader, #3402 |
| `actor.otherSegments` | an Array of the **other** segments' npc actors, `[]` for a non-troop token, null with no active token (pf2e.mjs ~37847) | absent on a plain fixture | troop-segments.mjs:128-135 |
| `isTroop(actor)` | npc with the `troop` trait (`system.traits.value` an Array) or hp thresholds | same | troop-segments.mjs:42 |

## Review Focus

- Prone on the second segment reads as prone from the first segment's actor, and the reverse.
- Frightened 1 on one segment and frightened 2 on another read as 2.
- A non-troop, and a troop whose `otherSegments` is `[]` or null, read exactly as before.
- A read that throws (a pseudo combatant, a missing collection) returns false/0, never throws.
- The scan guard fails on a direct read and passes on the allow-list.

## File Structure

- Modify `scripts/troop-segments.mjs` (the leaf helpers), `scripts/combat-primitives.mjs` (`actorHasCondition`, `actorConditionValue`), the converted sites below, `docs/architecture.md`/GROUPS.
- Create `tests/troop-condition-reads.test.mjs`, `tests/troop-condition-reads-guard.test.mjs`.

## Site table (re-read line numbers at implementation; one line each)

**Rule:** a site that asks "does this creature have condition X / at what value" is converted. A site that **reads the item to change or delete it** stays per-actor on purpose (the write already reaches every segment, #3445/#3479). A site that reads a **spec/degree/stage `.conditions` list** (parse tables, hat-toss, npc-*-parse and the like: `d.conditions`, `block.conditions`, `entry.conditions`) is data, not an actor, and is outside the guard.

| Site | Classification |
|---|---|
| `ally-reaction-grants.mjs:175`, `sound-mimicry.mjs:163` (via `core.actorHasCondition`) | fixed by the helper; tests use the real one |
| `combat-primitives.mjs:1481` `actorHasCondition` | becomes troop-aware |
| `troop-segments.mjs:342` `actorIsDeafened` | becomes a wrapper over `actorHasCondition(actor,"deafened")` logic, kept in the leaf: the leaf exports `troopHasCondition(actor, slug)` and `troopConditionValue(actor, slug)`; `actorIsDeafened` calls `troopHasCondition(actor,"deafened")` (no second copy) |
| `action-tracker-log.mjs:38` (`getCondition` value) | convert to `troopConditionValue` |
| `combat-leaves-2.mjs:2285` encumbered | convert (presence) |
| `combat-leaves-2.mjs:2651` frightened (`getCondition` then reduces it) | per-actor on purpose: it reads the item it then lowers |
| `combat-leaves-3.mjs:1022` `conditionsOf` | convert: slugs of every segment |
| `combat-leaves-3.mjs:2140` bleeding persistent damage | convert (presence of a persistent-damage item of type bleed on any segment) |
| `combat-leaves-4.mjs:4047` tow-immobile slugs | convert |
| `combat-leaves.mjs:1723` `underFearEffect` | convert the `conditions` half; the effect half stays |
| `combat-leaves.mjs:3606, 3624` timed condition reduce / drawback | per-actor on purpose: it edits the item it found |
| `combat-leaves.mjs:3998` recover from persistent | per-actor on purpose: it deletes the item it found |
| `dungeon-strike-riders.mjs:371`, `npc-glide.mjs:133`, `npc-own-event.mjs:51`, `panic-the-dead.mjs:90`, `timed-fatigued.mjs:52` (own-granted check, per-actor on purpose), `treasure-dive.mjs:264`, `swarming-bites.mjs:237`, `npc-move-trailing.mjs:62` (reads the Grabbed it just raised on that actor: per-actor on purpose), `npc-rage-execute.mjs:53`, `npc-rage.mjs:441`, `npc-reactions-ally.mjs:151`, `npc-skill-reaction-rolls.mjs:86`, `npc-prose-abilities.mjs:47-48`, `npc-ended-by-execute.mjs:51`, `npc-carry.mjs:243`, `npc-carry-rider.mjs:22`, `npc-nearby-creature.mjs:34`, `stance-requirements.mjs:51`, `quickened-minute.mjs:56`, `strike-target-riders.mjs:110`, `sustaining-steel.mjs:49`, `go-dark-reveal.mjs:44`, `icy-protection.mjs:27`, `natural-invisibility.mjs:96`, `no-cause-for-alarm.mjs:58`, `drain-blood-rider.mjs:20`, `conflagration-walk.mjs:41`, `bore-into-brain.mjs:172`, `troop-defence-hooks.mjs:75` | convert (presence or value) unless the implementer finds the read feeds a write to that same item, in which case it is "per-actor on purpose" with the reason in the allow-list |
| `aura-linked-save.mjs:87, 100`, `npc-aura-enter-hooks.mjs:31`, `npc-ongoing-execute.mjs:287`, `npc-ended-by-execute.mjs:207`, `giant-ant-army.mjs:290`, `dungeon-combat.mjs:8174` | per-actor on purpose: each lists the condition items to delete or record ids of items it just created |
| `d.hasCondition` deps (`combat-leaves-4.mjs:260`, `combat-leaves.mjs:263`, `npc-grab-save.mjs:346-347`) | the dependency is the converted helper at its definition site |

The implementer re-runs `grep -n "\.hasCondition(\|\.getCondition(\|\.conditions\b" scripts/*.mjs` and puts **every** actor-condition hit in this table (data `.conditions` lists excluded); the PR body carries the final table.

---

### Task 1: The helpers, `actorHasCondition`, `actorIsDeafened`

**Files:** Modify `scripts/troop-segments.mjs`, `scripts/combat-primitives.mjs:1481`; Test `tests/troop-condition-reads.test.mjs`.

**Interfaces:**
- Produces (troop-segments.mjs): `troopHasCondition(actor, slug): boolean`, `troopConditionValue(actor, slug): number` (the maximum `value` across the actor and its `otherSegments`, 1 for a valueless condition present, 0 absent). Both never throw. `actorIsDeafened(actor)` = `troopHasCondition(actor, "deafened")`.
- Produces (combat-primitives.mjs): `actorHasCondition(actor, slug)` delegates to `troopHasCondition`; `actorConditionValue(actor, slug)` delegates to `troopConditionValue`.

- [ ] **Step 1: Write the failing tests** (live-shaped: a ConditionCollection-like iterable of `{slug, value}` objects, `otherSegments` an Array, `type: "npc"`, `system.traits.value` an Array with `"troop"`; plus the Array fixture): prone on segment B reads true from segment A's actor and back; frightened 1 and 2 across segments gives 2; a non-troop with conditions unchanged; a troop with `otherSegments: []` and one with null unchanged; a throwing getter returns false/0; `actorIsDeafened` unchanged for the #3402 cases (rerun `tests/troop-defence-deafened.test.mjs`).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/troop-condition-reads.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the helpers per the Interfaces; `combat-primitives.mjs` imports them from `./troop-segments.mjs` and exports the two wrappers.
- [ ] **Step 4: Run to verify pass:** the new test, `tests/troop-defence-deafened.test.mjs`, `tests/ally-reaction-grants*.test.mjs`, `tests/sound-mimicry*.test.mjs` and the import-cycle guard. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3480): troop-aware actorHasCondition and actorConditionValue"`.

### Task 2: Convert the sites and add the scan guard

**Files:** Modify the converted sites in the table; Create `tests/troop-condition-reads-guard.test.mjs`; Modify `docs/architecture.md`, GROUPS.

- [ ] **Step 1: Write the failing guard test:** reads every `scripts/*.mjs`, flags `.hasCondition(`, `.getCondition(` and `actor.conditions` / `.actor?.conditions` slug reads outside `combat-primitives.mjs`, `troop-segments.mjs` and an allow-list of `{ file, reason }` rows (the "per-actor on purpose" sites from the table, each with its reason); a vacuity check proves the regex catches a synthetic read. Data `.conditions` lists (`d.conditions`, `block.conditions`, `degree.conditions`, `entry.conditions`, `spec.conditions`, `rider.conditions`, `params.*.conditions`, `hat.conditions`) are excluded by an explicit non-actor receiver pattern.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/troop-condition-reads-guard.test.mjs`. Expected: FAIL on every unconverted site.
- [ ] **Step 3: Convert** each site per the table, one line each, importing `actorHasCondition` / `actorConditionValue` from `combat-primitives.mjs` (or `troopHasCondition` / `troopConditionValue` from `troop-segments.mjs` in a leaf that must not import the primitives). A converted site gets a test through the real helper: per site category (presence in a 2-segment troop: prone read from the other segment; value: frightened max; own-write sites unchanged). Keep each module's existing tests green.
- [ ] **Step 4: Run to verify pass:** the guard, the new tests, each converted module's own test file, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `combat-primitives.mjs` now imports `troop-segments.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch troop with Prone on one segment only; an NPC check that reads prone (a Sound Mimicry deafened filter or Bark Orders `allyDeafened`) sees it from the other segment.
- [ ] **Step 7: Commit** `git commit -m "feat(#3480): every actor condition read covers every troop segment"`.

## Gate

- Targeted tests, the whole-`scripts/` scan guards and the cycle check pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: aggregation rule and any-segment/max (Task 1); helper location and `actorIsDeafened` as a wrapper (Task 1); call-site conversion with a per-site table (Task 2); scan guard (Task 2); live-shaped tests and the Sound Mimicry / Bark Orders cases through the real helper (Tasks 1-2); architecture and deployment (Task 2, Gate).
- Spec departure, stated: the leaf helpers live in `troop-segments.mjs` and `actorHasCondition` delegates, so modules that cannot import the primitives (leaves) can use the leaf directly; one rule, one implementation.
- The table classifies every site found by grep at planning time; the implementer re-greps and adds any new site, since this session did not read each of the ~50 sites' bodies. Sites marked "convert unless it feeds a write" are decided at the read, with the reason recorded in the allow-list.
- Types: `troopHasCondition`, `troopConditionValue`, `actorHasCondition`, `actorConditionValue` are named the same in every task.
