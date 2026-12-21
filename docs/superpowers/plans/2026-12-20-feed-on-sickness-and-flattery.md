# Feed on Sickness and Obvious Flattery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model the Sicklight Wisp's Feed on Sickness as a hash-pinned nearby-creature entry (an enemy within 15 feet is sickened; 4d10 void basic Fortitude DC 33; the wisp regains 2d10 HP and, if it has Gone Dark, its glow reactivates), and record Obvious Flattery as correctly never offered, with the reasons.

**Architecture:** The nearby-creature family (`data/npc-nearby-creature-abilities.json`, `scripts/npc-nearby-creature.mjs`, `scripts/npc-nearby-creature-apply.mjs`, #1687) already covers the requirement (`creatureNear`), the heal (`healFormula`) and the damaging save (`basicSaveDamage`). It gains one small capability: an `endToggle` that turns a named prose toggle (Go Dark, #984) off through `toggleProseEntry`. Obvious Flattery goes to the family's `LEFT_OUT`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON table, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-feed-on-sickness-and-flattery-design.md` (Refs #3234, stays open as the tracker).

## Global Constraints

- Refs #3234, stays open: no closing keyword anywhere.
- Feed on Sickness (Sicklight Wisp, 1 action, concentrate): frequency once per round is the item's own counter; requirement `creatureNear` with `within: 15`, `relation: "enemy"`, `filter.states: ["sickened"]` (no new predicate); `healFormula: "2d10"`; `rider`: `basicSaveDamage`, formula `4d10`, damage type `void`, save `fortitude`, DC 33. The entry is hash-pinned with the real text in its `fixture`.
- The Go Dark glow: `toggleProseEntry(actor, item, entry, false)` and `rollOptionIsOn` (`npc-prose-toggle.mjs`) already turn it off; the new capability only calls them, and only when the toggle is on.
- **Deviation from the spec's wording, deliberate:** the spec calls `endToggle` a new rider kind, but a nearby-creature entry holds a single `rider` and Feed on Sickness already uses it for `basicSaveDamage`. So `endToggle` is a new optional ENTRY field beside `rider` (shape `{ ability: "<item name>" }`), validated by its own checker that rejects any other shape. Behaviour is what the spec asks for. Say so in the PR.
- Obvious Flattery (Spriggan Stooge, 1 action, auditory) is added to `LEFT_OUT` in `scripts/npc-nearby-creature.mjs` with two reasons: its requirement ("an ally succeeded at a Strike against an opponent within the last round", a 6-second window) reads another creature's event log, which every predicate in `creature-events.mjs` (`lastActionWas`, `usedAbilityRecently`, `heldCreatureTookDamage`) does not; and its linked `Effect: Obvious Flattery` gives +1 circumstance to every saving throw for its duration with no remove-after-roll rule, over-granting versus "the next saving throw" (its own description line, an AC bonus against a triggering attack, also does not match its rules).
- `scripts/dungeon-combat.mjs` is frozen (#2388): the only edit there is one new line in the deps object of `applyNpcNearbyCreature` (`endToggle: ...`); the logic lives in `npc-prose-toggle.mjs` or the nearby-creature modules. Run every test that `readFileSync`s `dungeon-combat.mjs` (grep `tests`) after that edit, keeping pinned lines verbatim.
- Agents never bump `module.json`.
- Architecture impact: none expected; Task 1 checks whether `npc-nearby-creature-apply.mjs` gains an import edge and, if so, refreshes `docs/architecture.md` prose and GROUPS (never the generated Mermaid block).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Conditions on a live actor | `actor.itemTypes.condition` items with `slug` | same | `conditionsOf` in `npc-nearby-creature.mjs` |
| Go Dark state | the toggleable roll option: `actor.rollOptions[domain][option] === true` | the item carries a toggleable `RollOption` rule | `rollOptionIsOn(actor, toggleVia)` |
| Go Dark toggle entry | a prose-table entry with `toggleVia: { kind: "rollOption", domain, option }` | n/a | `npc-prose-toggle.mjs`, the prose table (find the lookup the executor uses in `npc-prose-execute.mjs`) |
| Frequency | the item's own `system.frequency` | same | the item |

Tests use a live wisp with Go Dark on and off, a sickened enemy at 14 and 16 feet, and the damaging-save fixture, alongside the pack shape.

## Review Focus

- A sickened enemy at 14 feet is offered; at 16 feet, or with no sickened enemy, it is not (the requirement is the whole gate).
- Go Dark on: using Feed on Sickness turns it off (the roll option off, the condition not removed by hand); Go Dark already off: the toggle step does nothing and does not error; a wisp with no Go Dark item: no toggle step, no error.
- The save is rolled before anything is spent: a save that cannot be rolled spends nothing (existing behaviour must hold).
- A second use in one round is refused by the item's own frequency counter.
- Obvious Flattery is never offered and the `LEFT_OUT` completeness rule still passes.

---

### Task 1: The `endToggle` entry field

**Files:**
- Modify: `scripts/npc-nearby-creature.mjs` (`entryProblems` `noExtra` list and a new `endToggleProblems`; `describeNearby` wording near line 279-287), `scripts/npc-nearby-creature-apply.mjs` (apply the toggle after the heal and the rider), `scripts/npc-prose-toggle.mjs` (a new `endNamedToggle(actor, abilityName, { entryFor }) -> Promise<boolean>` helper), `data/schema/` if a nearby-creature schema exists (`ls data/schema | grep nearby`), `scripts/dungeon-combat.mjs` (one line in the `deps` of `applyNpcNearbyCreature`, ~line 13420)
- Test: `tests/npc-nearby-creature-table.test.mjs`, `tests/npc-nearby-creature-apply.test.mjs`, `tests/npc-prose-toggle.test.mjs` (extend)

**Interfaces:**
- Consumes: `toggleProseEntry(actor, item, entry, turnOn)` and `rollOptionIsOn(actor, toggleVia)` (`npc-prose-toggle.mjs`); the prose-table lookup used by `npc-prose-execute.mjs` (read it first: `grep -n "toggleVia" scripts/npc-prose-execute.mjs`).
- Produces: entry field `endToggle: { ability: string }` (the name of the actor's own item whose prose toggle is turned off); `endNamedToggle(actor, abilityName, { entryFor })`: finds the actor's item by name, looks up its prose entry with the injected `entryFor(item)`, and when `rollOptionIsOn(actor, entry.toggleVia)` calls `toggleProseEntry(actor, item, entry, false)`; returns true when it turned a toggle off, false otherwise (no item, no entry, already off); never throws. A new apply dep `deps.endToggle(abilityName) -> Promise<boolean>`.

- [x] **Step 1: Read the existing code.** Read `npc-prose-execute.mjs` lines ~690-800 to find the prose-table lookup (`entryFor`) and `getActiveToggle`, and confirm Go Dark's entry carries `toggleVia` of kind `rollOption`. Record the lookup name in the test header; if Go Dark's prose entry is manual (no `toggleVia.kind === "rollOption"`), still route through `toggleProseEntry` and cover that branch in tests.
- [x] **Step 2: Write the failing tests.**
  - Table: `endToggle: { ability: "Go Dark" }` validates; `endToggle` with an extra field, a non-string or empty `ability`, or a non-object is rejected; `endToggle` alone (no heal, rider, effect or tempHp) still fails the "entry must have..." rule.
  - `endNamedToggle`: Go Dark on → toggled off through `toggleProseEntry` (fake actor with `toggleRollOption`) and returns true; already off → false and no call; no Go Dark item → false; no prose entry → false; `toggleProseEntry` throwing is caught and returns false.
  - Apply: an entry with `healFormula`, `rider` and `endToggle` calls the save first, then heal, then the damage, then `deps.endToggle("Go Dark")` exactly once; a save that cannot be rolled returns `{ performed: false }` and does not call `endToggle`; text includes a "glow reactivates" note only when the toggle turned off; an entry without `endToggle` never calls the dep.
- [x] **Step 3: Run** `npx vitest run tests/npc-nearby-creature-table.test.mjs tests/npc-nearby-creature-apply.test.mjs tests/npc-prose-toggle.test.mjs`. Expected: the new cases FAIL.
- [x] **Step 4: Implement** per Interfaces. In `applyNearbyCreature`, call `deps.endToggle` after the rider block (a failure appends a GM note naming the toggle to switch off by hand, and does not undo the heal or the damage). The one new line in `dungeon-combat.mjs` is `endToggle: (name) => endNamedToggle(combatant.actor, name, { entryFor: ... })` with the lookup from Step 1 and the matching import. Refresh `docs/architecture.md` only if an import edge was added.
- [x] **Step 5: Run** the three files, every test that `readFileSync`s `dungeon-combat.mjs`, and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 6: Commit** `feat(#3234): endToggle for the nearby-creature family` (Refs #3234, stays open).

### Task 2: The Feed on Sickness entry and the Obvious Flattery record

**Files:**
- Modify: `data/npc-nearby-creature-abilities.json` (one entry), `scripts/npc-nearby-creature.mjs` (`LEFT_OUT`: the Obvious Flattery row), `tests/fixtures/` slice for this family (find with `ls tests/fixtures | grep -i nearby`; add the two real texts if absent)
- Test: `tests/npc-nearby-creature-table.test.mjs`, `tests/npc-nearby-creature.test.mjs`, `tests/npc-nearby-creature-apply.test.mjs`

**Interfaces:**
- Consumes: `endToggle` (Task 1), `creatureNear`, `healFormula`, `basicSaveDamage`.
- Produces: the entry `key` `nearby-creature|feed-on-sickness`, `cost: 1`, `requirements: [{ type: "creatureNear", within: 15, relation: "enemy", filter: { states: ["sickened"] } }]` (confirm the exact `filter` shape against `requirementProblems` and existing entries), `healFormula: "2d10"`, `rider: { kind: "basicSaveDamage", formula: "4d10", damageType: "void", save: "fortitude", dc: 33 }`, `endToggle: { ability: "Go Dark" }`.

- [ ] **Step 1: Read the texts (read-only).** From `~/pf2e-data` (tag `pf2e-8.7.2`) read the Sicklight Wisp's Feed on Sickness and the Spriggan Stooge's Obvious Flattery (descriptions, frequency, rules, linked effect) and compute the `descriptionHash` of each with the helper the other entries use. Confirm every number in the Global Constraints (15 feet, 2d10, 4d10 void, DC 33, once per round, the stooge's 6-second window and the effect's rules). If a number differs from the spec, use the pack's and say so in the PR.
- [ ] **Step 2: Write the failing tests:** the table validates with the new entry (and the real `effectRules` where the table checks them); matching by name and hash for a live wisp, a changed text disabling it; the end-to-end offer: sickened enemy at 14 feet offered, at 16 feet not, sickened none not, with a wisp whose Go Dark is on (applying turns it off) and off; `LEFT_OUT` includes Obvious Flattery with both reasons and the completeness rule (every text in the slice is an entry or a `LEFT_OUT` row) passes.
- [ ] **Step 3: Run** the three files. Expected: FAIL.
- [ ] **Step 4: Implement** the entry (`reviewer`: the pf2e 8.7.2 text read, the requirement mapping, the once-per-round counter being the item's own, the Go Dark behaviour) and the `LEFT_OUT` row.
- [ ] **Step 5: Run** the three files plus `tests/npc-self-parse-coverage.test.mjs` and the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3234): Feed on Sickness entry, Obvious Flattery recorded` (Refs #3234, stays open).

### Gate

World reload needed. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, gives an AI Sicklight Wisp (Go Dark on) a sickened enemy at 10 feet and confirms: the offer appears, the save and damage resolve, the wisp heals, and Go Dark is off afterwards; with the enemy at 20 feet it is not offered. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3234, stays open". After the merge the planner sends the reporter one File request: an ally-event predicate ("an ally succeeded at a Strike within the last round") plus an effect that ends after the next roll of a selector (Obvious Flattery); check which other abilities share either shape before sizing.

## Self-review

- Spec coverage: the Feed on Sickness entry (Task 2), the toggle rider as an entry field (Task 1, deviation stated), the Obvious Flattery `LEFT_OUT` with both reasons (Task 2), the follow-up routed (Gate).
- Types: `endToggle`, `endNamedToggle` and `deps.endToggle` are defined in Task 1 and used unchanged in Task 2.
- Frozen-file rule: one deps line in `dungeon-combat.mjs`.
