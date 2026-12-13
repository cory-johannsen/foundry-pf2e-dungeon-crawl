# Totum Font Attunement Family Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Totum Font (level 15) uses its attunement abilities only while attuned to the matching element (Tempest Charge, Overflowing Tide, Serrated Flurry, Entomb, Briar's Hold), its Reactive Strike and Shield Block fire only under their any-of attunements, and it switches attunement (one action, or free at initiative).

**Architecture:** Extend #1591's `data/npc-fire-abilities.json` and `scripts/npc-fire-abilities.mjs` with: an any-of gate, a `reactionGate` family, and four new executor families (`moveThenStrike`, `multiStrike`, `eruptionPush`, `areaSaveCondition`) plus an Entomb offer rule and an attunement switch candidate. Every entry is pinned by `descriptionHash` and fails closed.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-totum-font-attunement-design.md`; builds on #1591 (`fireEntryFor`, `attunementMet`, `readEruption`, `damageTypeOverride`, `executeFireThenUse`), #1408 (strike-while-moving), #1688 (event log), #1701 (`npc-choose-one.mjs`), `scripts/area-move.mjs`.

## Global Constraints

- Entries (pf2e 8.7.2, all on the Totum Font only): Tempest Charge `16fdaf3a315a8c` (1 action, air); Overflowing Tide `1d599948ce9e5b` (2, water); Serrated Flurry `0b7ecb8f7096ab` (1, metal, once per round); Entomb `14c93b0d179551` (free, earth); Briar's Hold `12f799ed96c395` (2, wood); Reactive Strike `1f0dd3e0002df4` (air, fire or water); Shield Block `00b60131d15269` (earth, metal or wood). A changed text drops its entry. Brilliance of Flame is unchanged.
- The gate is the font's own roll option `elemental-attunement:<element>` read with `actor.getRollOptions()`; an unreadable list never meets a gate.
- Numbers come from the item text: Tempest Charge Fly 60 ft; Overflowing Tide pushes 20 ft (10 ft on a successful save) through `area-move.mjs`; Briar's Hold Fortitude DC 36, Slowed 1 for 1 minute, a repeat failure by a creature already slowed by Briar's Hold: Petrified for 1 minute.
- Fail closed: an entry whose gate or executor cannot run is not offered; the audit says why. No new behaviour for any other creature.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1980, stays open".

## Live shape of the fields read

Read from the real Totum Font in `~/pf2e-data` and the system source (`pf2e.mjs`, `RollOptionRuleElement`); Task 1 Step 1 is the worker's live confirmation of the roll-option row.

| Field | Compendium shape | Live shape |
|---|---|---|
| attunement item | `Elemental Attunement` action, `system.rules[0] = { key: "RollOption", option: "elemental-attunement", toggleable: true, alwaysActive: true, suboptions: [{ value: "air" }, ...], selection? }` | the same rule in `item.system.rules` (source array, **an Array of plain objects**); the chosen element is `rules[0].selection`; the prepared rule sets `actor.rollOptions.all["elemental-attunement:<selection>"] = true` and `item.flags.pf2e.rulesSelections.elementalAttunement` |
| roll options | n/a | `actor.getRollOptions()` returns an **Array** of strings (the module already reads it this way); `actor.rollOptions.all` is an object keyed by option |
| switching | n/a | the system's own `RollOptionRuleElement#toggle(value, selection)` rewrites `rules[sourceIndex].selection` through `item.update({ "system.rules": rules })`; the module does the same update |
| Eruption damage type | `DamageAlteration` rules predicated on `elemental-attunement:<element>` | unchanged (#1591: `damageTypeOverride`) |
| Serrated Flurry | `RollOption serrated-flurry` toggleable and `DamageAlteration` on `strike-damage` | the toggle must be on while the Strikes roll (Task 3 sets it, then clears it) |
| attacked this turn | n/a | the turn state and event log of #1688 (`creature-events.mjs`): `lastAction.strike` carries the target and outcome of the last Strike; a per-turn attacked set is new (Task 2) |
| last action | n/a | `turnState.lastAction = { type, index, strike }` where `strike` holds the target id and degree of a hit |

Type branches: gates as a string or as a list (any-of); a roll option list present or null; a rule `selection` present or absent (the prepared default is the first suboption); a Strike that hit, missed or was never made. Each appears in the tests with a compendium-shaped and a live-shaped fixture.

## Review Focus

- Each attunement ability is offered under its own element and under no other; a switch turns the set off and on (Tasks 1, 7).
- Reactive Strike is offered when attuned to air, fire or water and refused otherwise; Shield Block the reverse set (Task 1).
- Tempest Charge never Strikes a creature the font already attacked this turn (Task 2).
- Serrated Flurry's two Strikes never hit the same creature, and with one creature in reach only one Strike is made or the ability is not offered (Task 3).
- Overflowing Tide's push is 20 ft on a failure and 10 ft on a success, and stops at a wall (Task 4).
- Entomb is offered only straight after a successful tendril Strike and only for its target (Task 5).
- A creature without Briar's Hold's Slowed becomes Slowed 1; one already carrying it that fails becomes Petrified for 1 minute; one that saves gets nothing (Task 6).
- The initiative switch picks the element whose abilities have targets; with none it keeps the current one; a switch that did not change the roll option is reported, not assumed (Task 7).

## Planner findings

- **The attunement is a toggle with suboptions, not a flag.** The font's selection is `rules[0].selection` on the Elemental Attunement item. The existing gate (`attunementMet`) already reads the resulting roll option, so Task 1 only adds the any-of form; Task 7 writes the selection with `item.update` and re-reads `getRollOptions()` to confirm.
- **Reactions are gated at `reactionItemsFor`** (`npc-reactions.mjs:821`), which looks up items by name. Task 1 adds a `reactionGate` entry kind (name, hash, `requiresAnyRollOption`) and filters the found item when its gate is not met; the font's Reactive Strike and Shield Block are the only entries (other creatures' glossary items have other hashes).
- **Briar's Hold is not in the prose table's self-only ops.** The prose `applyCondition` op targets the user. This plan puts Briar's Hold in the fire table as a new `areaSaveCondition` family that rolls Fortitude per creature, applies the condition with `increaseCondition` and records the expiry in the `npcAbilityExpiry` store (the way #1701 does). The escalation reads that store: a target with an unexpired entry `{ conditionSlug: "slowed", source: "Briar's Hold" }` from this font is "already slowed by Briar's Hold".
- **Tempest Charge and Overflowing Tide reuse `executeFireThenUse`'s pattern** (move, then a free use) with a Strike or the Eruption as the second step; Serrated Flurry reuses #1408's strike-while-moving with a different-target rule; Entomb uses the existing Grapple executor.
- **Incapacitation trait.** Briar's Hold carries `incapacitation`; a creature of higher level than the font gets the save one degree better (PF2e rule). Task 6 applies it through the module's existing incapacitation helper if there is one (`grep -n incapacitation scripts/*.mjs`), else a GM note; recorded as an owner-review point.
- **Spec drift:** none beyond the above.

---

### Task 1: The any-of gate and the reaction gate

**Files:**
- Modify: `scripts/npc-fire-abilities.mjs` (`entryProblems`, `attunementMet`, new `reactionGateFor`), `scripts/npc-reactions.mjs` (`reactionItemsFor`), `data/npc-fire-abilities.json` (two `reactionGate` entries), `data/schema/npc-fire-abilities.schema.json`
- Test: `tests/npc-fire-abilities.test.mjs`, `tests/npc-reactions-gate.test.mjs` (new)

**Interfaces:**
- Produces: `attunementMet(rollOptions, option | option[])` true when any listed option is held; `requiresRollOption` may be a string or a non-empty list; family `reactionGate` `{ family: "reactionGate", name, descriptionHash, requiresAnyRollOption: string[] }` (non-empty list, each `elemental-attunement:<element>`); `reactionGateFor(item, table) => string[] | null`; `reactionItemsFor(actor)` drops an item whose gate is set and not met (`actor.getRollOptions()` an Array; unreadable is not met).

- [x] **Step 1 (live check, worker):** read-only on a live Totum Font: print `actor.getRollOptions().filter((o) => o.startsWith("elemental-attunement"))` and the Elemental Attunement item's `system.rules[0]`; confirm the option and the `selection` shape; record on the ticket.
- [x] **Step 2: Write the failing tests.** `attunementMet` with a list; validation accepts a string or a non-empty list and rejects an empty list; a `reactionGate` entry validates and rejects an empty list. Reactions: a font attuned to water keeps Reactive Strike and loses Shield Block; attuned to metal the reverse; with a null roll-option list neither; a different creature's Reactive Strike (another hash) is unaffected; an item without an entry is unaffected. Fixtures: roll options as the live Array and the compendium rule shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-fire-abilities.test.mjs tests/npc-reactions-gate.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus the existing reaction tests (`ls tests | grep npc-reactions`, name them). PASS.
- [x] **Step 6: Commit** `feat(#1980): any-of attunement gate and reaction gate`.

---

### Task 2: Tempest Charge

**Files:**
- Modify: `scripts/npc-fire-abilities.mjs` (family `moveThenStrike`), `scripts/dungeon-combat.mjs` (`fireMoveDescriptor`, an executor beside `executeFireThenUse`), `scripts/agent-candidates.mjs` (the per-turn attacked set), `data/npc-fire-abilities.json`
- Test: `tests/npc-fire-abilities-strike.test.mjs` (new; model on `tests/npc-fire-abilities-move.test.mjs`)

**Interfaces:**
- Produces: entry `{ family: "moveThenStrike", name: "Tempest Charge", descriptionHash: "16fdaf3a315a8c", requiresRollOption: "elemental-attunement:air", move: { mode: "fly", feet: 60 }, strike: { limb: "tendril", notAttackedThisTurn: true } }`; `turnState.attackedIds` (an Array of target ids, appended when a Strike is made); the executor picks, after the move, the tendril Strike's target among creatures in reach that are not in `attackedIds`; none in reach: the move stands and the card says no Strike was made.

- [x] **Step 1: Write the failing tests.** Offered only with the air roll option and a fly Speed; flies 60 ft then Strikes an unattacked creature in reach; a creature already in `attackedIds` is never the target (with only that creature in reach: move only); `attackedIds` grows after any Strike (candidate or the ability); the entry validates and a drifted text drops it.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-fire-abilities-strike.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `tests/npc-fire-abilities-move.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#1980): Tempest Charge`.

---

### Task 3: Serrated Flurry

**Files:**
- Modify: `scripts/npc-fire-abilities.mjs` (family `multiStrike`), `scripts/dungeon-combat.mjs` (descriptor and executor), `data/npc-fire-abilities.json`
- Test: `tests/npc-fire-abilities-strike.test.mjs`

**Interfaces:**
- Produces: entry `{ family: "multiStrike", name: "Serrated Flurry", descriptionHash: "0b7ecb8f7096ab", requiresRollOption: "elemental-attunement:metal", strikes: 2, limb: "tendril", distinctTargets: true, rollOption: "serrated-flurry" }`; the executor sets the item's toggleable `serrated-flurry` roll option for the duration of the Strikes (so the item's own `DamageAlteration` applies slashing) and clears it afterwards, in a `finally`; targets are distinct creatures in reach; frequency (once per round) is the item's own `system.frequency`.

- [x] **Step 1: Write the failing tests.** Two creatures in reach: two Strikes, one each; one creature in reach: not offered; the toggle is set during the Strikes and cleared after (also when a Strike throws); once per round honoured; the damage type of the Strikes is slashing (assert through the item's rule, `damageTypeOverride(item, [..., "serrated-flurry"])` is `slashing`); only under the metal option.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement,** reusing #1408's strike-while-moving executor with zero movement and the distinct-target filter.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1980): Serrated Flurry`.

---

### Task 4: Overflowing Tide

**Files:**
- Modify: `scripts/npc-fire-abilities.mjs` (family `eruptionPush`), `scripts/dungeon-combat.mjs` (executor beside `executeFireThenUse`), `data/npc-fire-abilities.json`
- Test: `tests/npc-fire-abilities-push.test.mjs` (new)

**Interfaces:**
- Consumes: `executeFireThenUse` (Elemental Eruption), `planPush`/`executeAreaMove` from `area-move.mjs`.
- Produces: entry `{ family: "eruptionPush", name: "Overflowing Tide", descriptionHash: "1d599948ce9e5b", requiresRollOption: "elemental-attunement:water", then: { itemSlug: "elemental-eruption" }, push: { feet: 20, successFeet: 10 } }`; the executor runs the Eruption on the opponents in the emanation (the existing path returns each target's `outcome`), then pushes each target away from the font: 20 ft on a failure or critical failure, 10 ft on a success or critical success (the save outcomes `executeFireThenUse` returns); a push stops at a wall or forbidden zone (the area-move planner); allies are left to a GM note as in #1591.

- [x] **Step 1: Write the failing tests.** Failure: pushed 20 ft away; success: 10 ft; a wall at 5 ft stops the push there; a creature outside the 20 ft emanation is untouched; only under the water option; a missing Eruption item: no push and a GM note; the damage type is bludgeoning (water has no override).
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/area-move.test.mjs` (`ls tests | grep area-move`). PASS.
- [x] **Step 5: Commit** `feat(#1980): Overflowing Tide`.

---

### Task 5: Entomb

**Files:**
- Modify: `scripts/npc-fire-abilities.mjs` (family `afterStrikeUse`), `scripts/agent-candidates.mjs` or `scripts/dungeon-combat.mjs` (the offer), `data/npc-fire-abilities.json`
- Test: `tests/npc-fire-abilities-strike.test.mjs`

**Interfaces:**
- Produces: entry `{ family: "afterStrikeUse", name: "Entomb", descriptionHash: "14c93b0d179551", requiresRollOption: "elemental-attunement:earth", afterStrike: { limb: "tendril", outcome: "hit" }, use: "grapple" }`; the candidate (cost 0, free action) is offered only when `turnState.lastAction.strike` is a tendril Strike that hit, for that Strike's target, and executes through the existing Grapple executor (Athletics); a creature already grabbed by the font is not offered it again.

- [x] **Step 1: Write the failing tests.** Offered right after a tendril hit (target = the struck creature); not offered after a miss, after another action, or when a different action was taken since; not offered under another element; executing calls the Grapple executor with that target; a missed Strike then Entomb is refused.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1980): Entomb`.

---

### Task 6: Briar's Hold

**Files:**
- Modify: `scripts/npc-fire-abilities.mjs` (family `areaSaveCondition`), `scripts/dungeon-combat.mjs` (executor), `data/npc-fire-abilities.json`
- Test: `tests/npc-fire-abilities-briars-hold.test.mjs` (new)

**Interfaces:**
- Produces: entry `{ family: "areaSaveCondition", name: "Briar's Hold", descriptionHash: "12f799ed96c395", requiresRollOption: "elemental-attunement:wood", radiusFeet: 20, save: "fortitude", dc: 36, onFail: { condition: "slowed", value: 1, durationSeconds: 60 }, escalation: { whenCarrying: "slowed", source: "Briar's Hold", condition: "petrified", durationSeconds: 60 } }`; `dc` and `radiusFeet` are parsed from the item's text (`@Check[fortitude|dc:36]`, "within 20 feet") and must equal the entry's, else the entry is dropped; executor: for each creature in the radius (opposing creatures only, allies to a GM note), roll the save; on a failure, if the creature carries an unexpired `npcAbilityExpiry` record `{ conditionSlug: "slowed", source: "Briar's Hold" }` from this font, apply Petrified for 60 s (recorded the same way, never lowered), else Slowed 1 for 60 s recorded with `source: "Briar's Hold"`; a success changes nothing.

- [x] **Step 1: Write the failing tests.** First failure: Slowed 1 recorded with the source and 60 s expiry; second failure by the same creature: Petrified recorded; a save: nothing; a creature outside 20 ft: not rolled; an ally: GM note, not rolled; a creature slowed by something else (no Briar's Hold record) that fails becomes Slowed, not Petrified; the DC is 36 from the text (a fixture with another DC drops the entry); an expired record does not escalate; only under the wood option. Live-shape cases: the condition read through `actor.conditions`/`itemTypes.condition` as the module reads it elsewhere.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1980): Briar's Hold`.

---

### Task 7: Switching attunement

**Files:**
- Create: none (a function in `scripts/npc-fire-abilities.mjs`, wiring in `scripts/dungeon-combat.mjs` and `scripts/agent-candidates.mjs`)
- Test: `tests/npc-attunement-switch.test.mjs` (new)

**Interfaces:**
- Produces: `attunementElements(item) => string[]` (the suboption values of `rules[0]` of the Elemental Attunement item, an Array); `chooseAttunement({ elements, current, targetsByElement }) => string` (the element whose abilities have targets, ties broken by keeping `current`, none: `current`); `switchAttunement(actor, element) => Promise<{ switched: boolean, note?: string }>` writes `rules[sourceIndex].selection = element` with `item.update({ "system.rules": rules })` then re-reads `actor.getRollOptions()`; if the new option is not present it returns `{ switched: false, note }` and the caller adds a GM note, never assuming; candidates: a cost-1 `switchAttunement` candidate per other element, offered only when some ability of that element has a target and the current element's do not (or fewer); a free switch at initiative (the existing initiative reaction path, `applyInitiativeReactions`) picks `chooseAttunement`.

- [x] **Step 1: Write the failing tests.** Elements read from the rule; choose picks the element with targets (an adjacent creature favours metal/earth, a group within 20 ft favours water/wood, a lone far creature favours air); no targets keeps current; `switchAttunement` writes the selection and the roll option follows (stub `getRollOptions` live-shaped); a write that does not change the roll option reports `switched: false`; a candidate is not offered for the current element; at initiative the free switch happens once. Fixtures: the compendium rule (no `selection`) and the live rule (with `selection`).
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-attunement-switch.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1980): attunement switch`.

---

### Task 8: The audit and the version bump

**Files:**
- Modify: the audit fixtures listing the Totum Font rows (`grep -ln "Tempest Charge" tests/fixtures/*.json`) and their count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the five ability rows (plus the two reaction rows) to offered and changes nothing else; update the count constants.
- [x] **Step 2: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 3: Run the neighbours.** `npx vitest run tests/npc-fire-abilities.test.mjs tests/npc-fire-abilities-move.test.mjs tests/npc-fire-abilities-strike.test.mjs tests/npc-fire-abilities-push.test.mjs tests/npc-fire-abilities-briars-hold.test.mjs tests/npc-attunement-switch.test.mjs tests/npc-reactions-gate.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 4: Commit** `feat(#1980): Totum Font audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1980, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files, no new file); confirm with `update-architecture-docs` that no import was added.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Totum Font switches attunements and uses Tempest Charge; Briar's Hold twice on one creature slows then petrifies it.
- **Owner review points:** (1) Briar's Hold's escalation ("already slowed by Briar's Hold") is recognised from the module's own expiry record, so a Slowed applied by hand does not count; (2) the initiative switch picks the element whose abilities have targets at that moment, which can differ from what the GM would choose; (3) the incapacitation trait (a higher-level target's save is one degree better) is applied only if the module already has the helper, else it is a GM note; (4) Tempest Charge's "attacked this turn" set is new turn-state bookkeeping.
