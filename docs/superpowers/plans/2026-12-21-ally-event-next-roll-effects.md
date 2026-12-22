# Ally-Event Predicate and Next-Roll Effect Patches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Obvious Flattery (Spriggan Stooge) and Mercy Stroke (Wild Hunt Monarch) are offered when another creature's logged Strike matches, and an effect whose text says "next <roll>" is created with pf2e's own `removeAfterRoll` through a hash-pinned patch table.

**Architecture:** A new `allyEvent` predicate in `scripts/creature-events.mjs` (the closed predicate set) scanning the other combatants' logs over one initiative slot; `buildEvent` gains a `turnKey`; a reviewed `data/effect-next-roll-patches.json` read where the module creates a linked bestiary effect on an ally. The two abilities become rows in the reviewed families that already hold their shapes (the Obvious Flattery text has a prose requirement and an ally effect; Mercy Stroke a requirement and two Strikes).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-ally-event-predicate-next-roll-effects-design.md` (Refs #3356, #3234, #3268, #3480).

**Depends on:** #3480's troop-aware `actorHasCondition` for the deafened check is a refinement only (use `actorIsDeafened` from `troop-segments.mjs`, which exists); no block.

## Global Constraints

- **Obvious Flattery** (Spriggan Stooge, 1 action, auditory; no range in the text): Requirements "An ally succeeded at a Strike against an opponent within the last round"; Effect: the required ally gains +1 circumstance to the next saving throw "before the end of their next turn". The linked pack `Effect: Obvious Flattery` (`bestiary-effects`) is one FlatModifier `{ selector: ["saving-throw"], type: "circumstance", value: 1 }`, duration `turn-end` 1 round, with **no** `removeAfterRoll`.
- **Mercy Stroke** (Wild Hunt Monarch, 2 actions, frequency once per round): Requirements "A creature within reach was critically hit by another wild hunt creature since the end of the wild hunt monarch's last turn"; Effect: two glaive Strikes against the required creature; the monarch's multiple attack penalty text is in the item (read it from `feybound-bestiary/wild-hunt-monarch.json`, never from memory). `wild-hunt` is a trait of all six Wild Hunt creatures.
- **The predicate:** `{ type: "allyEvent", kind: "strike", outcome: "hit" | "criticalHit", subject: "striker" | "target", traitOfStriker?: "wild-hunt" }`. It scans the logs of the other combatants on the actor's side and returns the matching creatures (the "required creature"). **Window:** events after the same initiative slot one round earlier, `(round-1, turn)` to now; one rule covers both texts. `buildEvent` gains `turnKey: { round, turn }`. The log keeps one turn of history per creature (`current` and `previous`), so a delayed or readied turn can drop an event: it **fails closed**.
- **Patch table:** `data/effect-next-roll-patches.json`, whole-or-nothing and hash-pinned like the other reviewed tables: `{ effectSlug, descriptionHash, addRemoveAfterRoll: [ruleIndex...] }`. The effect keeps the pack's `turn-end`, 1-round duration. The pack effect's own description (an AC line that disagrees with its rules) is left alone; the rules decide.
- Left out and recorded in the audit as "not covered": Evoke Fault (bound to one target), Create Opening (ends on the next *incoming* Strike, which `removeAfterRoll` cannot express); Curse of the Baneful Venom only if its source ability is already offered (the implementer checks). Keep Up With Me! is already modelled. The incoming-Strike lifecycle is a File request for the reporter when the dispatcher says.
- `dungeon-combat.mjs` is frozen (#2388); any wiring is one-line. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| creature log | combat flag per combatant `{ current: Event[], previous: Event[], heldHpAtTurnEnd }`; event `{ round, index, worldTime, kind: "strike", outcome, targetIds: string[], damagedIds, name, limb? }` with combatant ids; the new `turnKey: { round, turn }` | n/a | creature-events.mjs:21,64 |
| strike outcome | `"success"` or `"criticalSuccess"` as logged; `HIT` set in creature-events.mjs | n/a | creature-events.mjs buildEvent |
| traits | `system.traits.value` an **Array** on the striker's actor | same (`wild-hunt`) | live and compendium agree |
| effect rules | the pack effect `system.rules` is an Array of rule objects; `removeAfterRoll` is a boolean on a FlatModifier | `[ { key: "FlatModifier", selector: ["saving-throw"], type: "circumstance", value: 1 } ]` | pack read at planning |

## Review Focus

- The stooge gets the ability when an ally hit an opponent in the window, and not when the hit was outside it, was a miss, or was by the stooge itself.
- The effect lands on the striker with `removeAfterRoll: true`, and the first saving throw consumes it; a second save is not buffed.
- A deafened ally (`actorIsDeafened`, troop-aware) is skipped.
- Mercy Stroke is offered only for a critical hit by a `wild-hunt` creature on a target within reach, and the two Strikes go through the existing multi-Strike path with the shared multiple attack penalty text.
- A delayed or readied turn that drops the event offers nothing (fail closed); a changed pack text disables the patch row and the ability row.
- An unreadable log (null, missing `turnKey`) never throws and never matches.

## File Structure

- Modify `scripts/creature-events.mjs` (the predicate, `turnKey`, `PREDICATE_TYPES`, `predicateProblems`), the rows' families (see Task 2), `docs/architecture.md`, GROUPS.
- Create `data/effect-next-roll-patches.json`, `scripts/effect-next-roll-patches.mjs`, `tests/creature-events-ally-event.test.mjs`, `tests/effect-next-roll-patches.test.mjs`, `tests/npc-ally-event-abilities.test.mjs`.

---

### Task 1: The predicate and `turnKey`

**Files:** Modify `scripts/creature-events.mjs`, the call sites that build events (`combat-leaves-2.mjs` `buildEvent` caller); Test `tests/creature-events-ally-event.test.mjs`.

**Interfaces:**
- Produces: `buildEvent(...)` events carry `turnKey: { round, turn }` (a new optional `{ turn = 0 }` option, passed by the caller from the combat); `allyEvents(logsByCombatantId, predicate, { selfId, sideIds, now: { round, turn }, traitsOf }): Array<{ strikerId, targetId, event }>`; `"allyEvent"` in `PREDICATE_TYPES`; `predicateProblems` accepts and validates the new shape (`kind` `"strike"`, `outcome` `"hit"|"criticalHit"`, `subject` `"striker"|"target"`, optional `traitOfStriker` a slug).

- [ ] **Step 1: Write the failing tests** (live-shaped logs: `{ current, previous }` with events as `buildEvent` writes them plus `turnKey`): an ally hit at `(round-1, turn)` or later matches; one at `(round-2, ...)` does not; a miss does not; the stooge's own Strike does not; an opponent's Strike does not (only `sideIds`); `outcome: "criticalHit"` matches only a critical success; `traitOfStriker: "wild-hunt"` matches only a striker whose `traitsOf` Array has it; `subject: "target"` returns the struck creature, `"striker"` the striker; a missing log or event without `turnKey` never matches; `predicateProblems` rejects an unknown `outcome`, a missing `kind` and an extra field.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/creature-events-ally-event.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the predicate, `turnKey` and validation; pass `turn` to `buildEvent` at its caller (`combat-leaves-2.mjs`, one added option, no logic change).
- [ ] **Step 4: Run to verify pass:** the new file plus the existing `tests/creature-events*.test.mjs` and `tests/npc-event-history*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3356): the allyEvent predicate and a turn key on logged events"`.

### Task 2: The patch table and the two rows

**Files:** Create `data/effect-next-roll-patches.json`, `scripts/effect-next-roll-patches.mjs`, `tests/effect-next-roll-patches.test.mjs`, `tests/npc-ally-event-abilities.test.mjs`; Modify the family that applies a linked effect to an ally and the family that runs Strikes against a required creature (see Step 3).

**Interfaces:**
- Produces: `validateNextRollPatchTable(raw)`, `loadNextRollPatchTable()`, `getNextRollPatchTable()`, `setNextRollPatchTable(entries)`; `patchEffectSource(source, table): object` (returns `source` with `removeAfterRoll: true` set on the listed rule indices when `effectSlug` and `descriptionHash` of `source` match a row, else `source` unchanged); a reviewed row `{ effectSlug: "effect-obvious-flattery", descriptionHash, addRemoveAfterRoll: [0] }` (hash computed from the pack effect's description, never typed from memory).

- [ ] **Step 1: Write the failing tests** (the real pack effect JSON as the fixture, plus a live-shaped created-item source): `patchEffectSource` adds `removeAfterRoll: true` to rule 0 only for the matching slug and hash; a changed description or an unknown slug leaves it unchanged; a rule index out of range is a table problem and the row is dropped; the stooge row is offered when the `allyEvent` predicate matches and not otherwise; applying it creates the effect on the striker with the patched rule and the 1-round `turn-end` duration; a deafened striker is skipped; the monarch's Mercy Stroke is offered only for a critical hit by a `wild-hunt` striker on a creature within reach, and runs two glaive Strikes at it; a changed ability text disables each row.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/effect-next-roll-patches.test.mjs tests/npc-ally-event-abilities.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the patch module and wire it into the one place a linked effect source is built for creation on a target (read how `npc-ally-area-apply.mjs`/`npc-ally-single-table.mjs` create the effect, `grep -n "createEffect\|effectUuid" scripts/npc-ally-*.mjs`; apply `patchEffectSource` to the source before creation, one call). Add the two ability rows to the families that fit: Obvious Flattery as an ally-single (`npc-ally-single-table.mjs`) entry whose requirement is the `allyEvent` predicate and whose target is its `striker`; Mercy Stroke as a row of the multi-Strike family that already runs "two Strikes against the required creature" (read `npc-event-history` and the strike-plus family and use the one whose entry shape already has `requirements` and Strikes; if none fits, put it in `data/npc-event-history-abilities.json` with the new predicate in `requirements`). Both rows are hash-pinned to the pack text (computed). Remove Obvious Flattery from `LEFT_OUT` in `npc-nearby-creature.mjs` and add the audit entries for the not-covered abilities (Evoke Fault, Create Opening, and Curse of the Baneful Venom if not offered) with their reasons.
- [ ] **Step 4: Run to verify pass:** the new files, the existing ally-single, ally-area, nearby-creature and event-history tests, `tests/npc-self-parse-coverage.test.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Update the self-ability audit fixture if its Obvious Flattery reason changes. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the new patch module and data file, the `creature-events.mjs` change; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a Spriggan Stooge with an ally that hit a foe this round: the stooge offers Obvious Flattery, the ally gets +1 to its next save only (one save consumes it); a Wild Hunt Monarch after another wild-hunt creature critically hit a creature within reach offers Mercy Stroke.
- [ ] **Step 7: Commit** `git commit -m "feat(#3356): Obvious Flattery and Mercy Stroke, with next-roll effect patches"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`. After the merge: a File request to the reporter for the incoming-Strike lifecycle (Create Opening), when the dispatcher says.

## Self-review

- Spec coverage: the `allyEvent` predicate, window rule and fail-closed behaviour (Task 1); `turnKey` on events (Task 1); the two rows (Task 2); the patch table through pf2e's native `removeAfterRoll`, no new lifecycle (Task 2); the effect's duration kept (Task 2 test); the audit entries for the left-out abilities (Task 2 Step 3); the five spec tests (Tasks 1-2).
- Left to code reads at implementation: exactly which existing family holds each row (the plan names the likely ones and the fallback), the `buildEvent` caller's access to the combat's current turn index, and whether Curse of the Baneful Venom's source ability is already offered.
- Types: `allyEvents`, `turnKey`, `patchEffectSource`, `validateNextRollPatchTable`, `loadNextRollPatchTable`, the `allyEvent` predicate shape are named the same in every task.
