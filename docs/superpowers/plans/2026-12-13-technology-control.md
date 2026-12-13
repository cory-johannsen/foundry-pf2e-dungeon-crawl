# Technology Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Synthetic Khismar (5-6 and 7-8) uses Technology Control (free action, once per turn, 100 ft) to choose the target of one technological construct or hazard, with a -2 circumstance penalty to that construct's or hazard's attack rolls and DCs against the chosen creature when it is one it would not normally attack.

**Architecture:** A new `scripts/technology-control.mjs` holds the pure rules (the `technological` test, the pairing, the penalty test, the marker) and the Foundry-facing writes. The pick is a module flag on the construct or hazard actor, never the pack's `Effect: Technology Control`. Constructs: a candidate narrowing beside `withCompulsion` (`scripts/dungeon-combat.mjs` ~7965) and the -2 through the existing `extras.modifiers` of `rollAndApplyStrikeAtVariantMarked` (~10247) and the `dc` handed to `rollSaveWithReactions`. Hazards: `triggerTrap` (`scripts/trap-combat.mjs` ~217) retargets and applies the -2.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-technology-control-design.md` (#2340); builds on #1966 (`docs/superpowers/plans/2026-12-12-catchy-slogan.md`: the hazard-effect and expiry pattern in `scripts/hazard-buffs.mjs`).

## Global Constraints

- Two reviewed entries in `data/npc-prose-abilities.json`, pinned by `descriptionHash` (pf2e 8.7.2, `pfs-season-1-bestiary/1-24/synthetic-khismar-*.json`, item `Technology Control`): Synthetic Khismar 5-6 `0d35d65a621710` (its text ends with the `@UUID` link to the effect), 7-8 `1db7e449a8ad59` (no link; the texts differ, so two hashes). Free action (`cost: 0`), `frequency { max: 1, per: "turn" }`, range 100 ft. A changed text disables the entry.
- Never use the pack effect `Effect: Technology Control` (`bestiary-effects/effect-technology-control.json`: a blanket `FlatModifier` -2 on selector `all` until turn-start).
- Marker: `flags.pf2e-dungeon-crawl.technologyControl = { chosenActorUuid, chosenTokenId, sourceActorUuid, combatId, round, expiresWorldTime }` on the construct or hazard actor. A new pick replaces the old one. The pick holds for the construct's next turn (constructs; cleared at the end of that turn, or when the creature is gone or out of reach) or 1 round (hazards; `expiresWorldTime = worldTime + 6` or the round changes or the combat is deleted, whichever first, as #1966 and #2334 do).
- Penalty: one `Modifier { label: "Technology Control", slug: "technology-control", modifier: -2, type: "circumstance" }`, against the chosen creature only; it uses the system's circumstance-type de-duplication, so it does not stack with another circumstance penalty. It applies only when `controlPenaltyApplies(...)` says so (below).
- Offered when Khismar is a combatant and at least one technological construct or hazard is within 100 ft (`pf2eDistanceFeet`); a free action, once per turn, so it never costs an action and the `frequency` is the once-per-turn gate.
- Foundry 14 only. `scripts/` and `data/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2340, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| `technological` trait | actor `system.traits.value` Array of strings (hazards `['mechanical','technological','trap']`) | `actor.system.traits.value` the same Array; `actor.traits` a `Set` built from it (`pf2e.mjs` ~20996 and ~33410: `new Set(this.system.traits?.value)`). Read with `actor.traits.has("technological")`, with the Array as the plain-object fallback; Task 1 Step 1 prints both |
| hazard actor | `type: "hazard"`, its Strike in `items` | `hazardActor.system.actions` prepared Array of strikes (`type: "strike"`, `ready`, `variants[i].roll`), read by `triggerTrap` |
| marker | n/a | `actor.getFlag(MODULE_ID, "technologyControl")` a plain object; `flags[MODULE_ID]` as the plain-object fallback |
| combatants and sides | n/a | `combat.combatants` (Collection; `Array.from`), `combatant.actor`, `combatant.token`; sides via the existing `combatantAllies`/`rawOpponents` of the agent turn |
| strike modifiers | n/a | `extras.modifiers`: an Array of PF2e `Modifier` instances (`dungeon-combat.mjs` ~9772, ~14749 build them with `new Modifier(...)`) |
| frequency | `system.frequency { max, per, value }` | `item.system.frequency.value` number of uses left (the `frequencyAvailable` read, `npc-prose-abilities.mjs` ~72) |

Type branches: Set vs Array traits (both fixtures); construct vs hazard; both entries; chosen creature an ally of the construct vs one it would target anyway; chosen out of reach or gone; hazard that fires in the window vs one that does not; the 5-6 vs 7-8 text.

## Review Focus

- A construct's or hazard's own trait list lacking `technological` is never offered (Task 1). **Planner finding:** in pf2e 8.7.2 only two actors carry the trait (the hazards Jury-Rigged and Malfunctioning Annihilator) and no creature does, so the construct half has no pack target until a GM adds the trait; its tests use fixtures.
- The -2 applies to attacks and DCs against the chosen creature only, never against anyone else the construct attacks that turn (Task 2).
- An already-hostile pick takes no penalty (Task 1: `controlPenaltyApplies`); an ally pick takes it (Task 1).
- The marker is gone after the construct's turn, when the creature leaves reach, and after the hazard's round (Tasks 2-3), and a hazard that fires after the round behaves normally (Task 3).
- A trap already triggered or disabled is not retargeted (Task 3).

## Planner findings

- **The spec's AI pairing looks inverted, a call for the owner.** The spec has the AI pick "a construct or hazard hostile to Khismar and a creature on Khismar's side". A construct hostile to Khismar already attacks Khismar's side, so that is its normal target: no penalty, and the ability changes nothing useful. The text's point is making a construct attack a creature it would NOT normally attack (its own side). Task 1's `pickControlPair` therefore pairs a construct or hazard that is not an opponent of the chosen creature's side... stated as one pure function with the spec-literal pairing as a one-line alternative; the specifier confirms. Until confirmed the plan implements: the construct or hazard is on Khismar's opponents' side (hostile to Khismar), the chosen creature is an opponent of Khismar within the construct's reach (an ally of the construct, so the -2 applies). This is the owner-review point.
- **The penalty rides the existing seams.** `rollAndApplyStrikeAtVariantMarked` already takes `extras.modifiers`, and `rollSaveWithReactions(combat, caster, target, saveSlug, dc, ...)` takes the DC, so no new roll path is needed. New logic lives in `scripts/technology-control.mjs` (CLAUDE.md: nothing new in `dungeon-combat.mjs` beyond one call at each seam).
- **No hazard takes a turn** (#2664 not required): the hazard half acts only inside `triggerTrap`.
- The `technological` constructs of the bestiary are not in this pack's data; the live gate in Task 1 Step 1 confirms with a GM-added trait.

---

### Task 1: The rules, the entries and the offer

**Files:**
- Create: `scripts/technology-control.mjs` (pure: `isTechnological(actor)`, `controlTargets(combat, khismar, { rangeFeet: 100 })`, `pickControlPair(...)`, `controlPenaltyApplies({ constructSideIds, chosenSideId, wouldChooseAnyway })`, `controlMarker(...)`, `markerLive(marker, { combatId, round, worldTime })`, `controlModifier()`)
- Modify: `scripts/npc-prose-table.mjs` (new op `chooseControlTarget`, validated), `scripts/npc-prose-execute.mjs` (`runStep` case: writes the marker, posts the card), `scripts/npc-prose-abilities.mjs` (offer gate), `data/npc-prose-abilities.json` (two entries)
- Test: `tests/technology-control.test.mjs` (new), `tests/npc-prose-table.test.mjs`, `tests/npc-prose-abilities.test.mjs` (extend)

**Interfaces:**
- Produces: `isTechnological(actor) => boolean` (Set via `actor.traits.has`, else the Array); `controlTargets(...) => [{ combatantId | tokenId, kind: "construct" | "hazard", distanceFeet }]` within range; `pickControlPair(khismar, targets, opponents) => { target, chosen } | null`; `controlPenaltyApplies(...) => boolean` (true when the chosen creature is an ally of the construct or one it would not have picked; false when it would have chosen that creature anyway; the "would have chosen" proxy is: the chosen creature is among the construct's own `rawOpponents`); `controlMarker(...)` the object above; `controlModifier() => Modifier-shaped { label, slug, modifier: -2, type: "circumstance" }`. Step `{ op: "chooseControlTarget", rangeFeet: 100 }`; candidate `{ type: "npcSelf", family: "prose", mode: "on", targetTokenId, chosenTokenId, ... }`.

- [ ] **Step 1 (live gate, worker, read-only):** with the `technological` trait added to a scratch construct and the two Annihilator hazards present, print `actor.system.traits.value`, `actor.traits` (Set?), `hazardActor.system.actions[0].type`, and `item.system.frequency` on a Khismar; record on the ticket.
- [ ] **Step 2: Write the failing tests.** `isTechnological` for Set, Array and neither; range 100 ft in and out (99, 100, 101 ft); both hash pins verify against the two real items and a changed text disables the entry; the free action is offered with one technological target in range and not with none, not twice in a turn (`frequency.value` 0), and costs 0 actions; `pickControlPair` follows the corrected pairing in Planner findings (the chosen creature an opponent of Khismar in the construct's reach, never a creature Khismar's own side); `controlPenaltyApplies` true for an ally pick and false for a pick already among the construct's opponents; the marker object has the shape in Global Constraints and `markerLive` is false after the round, the combat's end or `worldTime >= expiresWorldTime`; execution writes the marker (a new pick replaces the old) and the card names Khismar, the target, the chosen creature and the -2. Fixtures use the live Set/Array and marker shapes beside plain ones. Run `npx vitest run tests/technology-control.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the pure module, the op, the offer gate and the two entries (copy the `reviewer`, `limitations` and `fixture {name, cost: 0, descriptionHash}` fields as the neighbouring entries do; limitations say hazards act only when triggered and the construct "would not normally attack" test is the proxy above).
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/technology-control.test.mjs tests/npc-prose-table.test.mjs tests/npc-prose-abilities.test.mjs` and the entry-audit fixtures (`grep -ln "Catchy Slogan" tests/fixtures/*.json` for the files that count entries). PASS.
- [ ] **Step 5: Commit** `feat(#2340): Technology Control entries, the offer and the marker`.

---

### Task 2: Constructs

**Files:**
- Modify: `scripts/technology-control.mjs` (`withTechnologyControl(list, combat, combatant)`, `controlStrikeModifier(combat, combatant, target)`, `controlDc(combat, combatant, target, dc)`), `scripts/dungeon-combat.mjs` (one call at ~7965 beside `withCompulsion`, one at ~10247 merging the modifier into `extras.modifiers`, one where an ability's save DC is handed to `rollSaveWithReactions`), `scripts/combat-leaves-2.mjs` (end-of-turn clear, beside the other end-of-turn work)
- Test: `tests/technology-control-construct.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 (`controlMarker`, `markerLive`, `controlPenaltyApplies`, `controlModifier`).
- Produces: `withTechnologyControl(list, combat, combatant) => list` (when a live marker names a creature in reach, keeps only the candidates whose `targetId` is that creature plus the non-target ones such as `endTurn`; with the creature out of reach or gone, clears the marker and returns the list unchanged); `controlStrikeModifier(...) => Modifier | null`; `controlDc(...) => number` (`dc - 2` when the penalty applies, else `dc`).

- [ ] **Step 1: Write the failing tests:** a construct with a live marker offers only strikes at the chosen creature; an out-of-reach or defeated chosen creature clears the marker and leaves the list untouched; the strike gets the -2 modifier against the chosen creature and none against another target in the same turn; an ability save DC against the chosen creature is lowered by 2 and not against others; an already-hostile pick gets neither (no modifier, DC unchanged); the circumstance penalty does not stack with another circumstance penalty on the same roll; the marker clears at the end of the construct's turn; a construct with no marker or an expired one is untouched. Run: FAIL.
- [ ] **Step 2: Implement** the three functions and the three call sites (one line each in `dungeon-combat.mjs`).
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/technology-control-construct.test.mjs tests/technology-control.test.mjs`, plus the neighbours the touched seams own (`ls tests | grep -i "compel\|strike-marked\|saving"`). PASS.
- [ ] **Step 4 (live gate, worker, owner-confirmed for any Foundry write):** a scratch construct with a marker attacks the chosen creature and the chat card shows the -2 circumstance modifier on the attack roll; record on the ticket.
- [ ] **Step 5: Commit** `feat(#2340): constructs attack the chosen creature with -2`.

---

### Task 3: Hazards, expiry, architecture and the audit

**Files:**
- Modify: `scripts/trap-combat.mjs` (`triggerTrap`: read the marker; retarget; -2 on the strike modifier and the save DC), `scripts/technology-control.mjs` (`sweepControlMarkers`, `registerTechnologyControlHooks`), `scripts/module.mjs` (register beside `registerHazardBuffHooks` ~1476), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/technology-control-hazard.test.mjs` (new), `tests/trap-combat-basic-save-trigger.test.mjs` (neighbour)

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces: `triggerTrap(hazardActor, target, deps)` reads `technologyControl` and, when live, replaces `target` with the chosen creature's `{ actor, token }` (resolved from `chosenTokenId` on the hazard's scene; a gone creature leaves `target` unchanged), applies the -2 only when it differs from the triggerer and `controlPenaltyApplies`, and clears the marker once it fires; `sweepControlMarkers(scenes, worldTime, { force })` clears every expired marker and never throws.

- [ ] **Step 1: Write the failing tests:** a hazard with a live marker fires at the chosen creature instead of the triggerer, with the -2 on the Strike (and -2 on a basic-save DC for a save trap); the same creature as the triggerer gets no -2; with no marker, an expired marker or after the round it behaves exactly as before; a disabled or already-triggered trap is not retargeted (`trapDisabled` returns null first); a chosen creature that is gone leaves the triggerer as the target and clears the marker; the sweep clears on world time, on the round change and with `force` on `deleteCombat`; a second sweep changes nothing. Fixtures carry the live prepared hazard shape (`system.actions`). Run: FAIL.
- [ ] **Step 2: Implement** the `triggerTrap` change (one early block) and the sweep and hooks (`updateWorldTime`, `updateCombat` on round, `deleteCombat`, active GM only, as `registerHazardBuffHooks`).
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/technology-control-hazard.test.mjs tests/technology-control-construct.test.mjs tests/technology-control.test.mjs tests/trap-combat-basic-save-trigger.test.mjs` PASS; `ls tests | grep -i "trap-combat"` neighbours.
- [ ] **Step 4: Refresh `docs/architecture.md`** (new `scripts/technology-control.mjs` and its imports) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 5: Commit** `feat(#2340): hazards fire at the chosen creature, markers expire`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2340, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/technology-control.mjs` imported by `trap-combat.mjs`, `dungeon-combat.mjs` (one call each), `npc-prose-execute.mjs` and `module.mjs`; Task 3 Step 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Synthetic Khismar next to a technological construct (trait added by the GM) and a trap uses Technology Control as a free action once per turn; the construct attacks the chosen creature with the -2 circumstance modifier on its card; a Jury-Rigged Annihilator fires at the chosen creature when triggered inside the round; nothing changes after the round.
- **Owner-review points:** (1) the AI pairing in Planner findings (the spec text appears inverted and needs the owner's confirmation); (2) the "would not normally attack" test is the proxy "the chosen creature is not among the construct's own opponents", and no penalty when it is; (3) the construct half has no pack target (no creature carries `technological` in 8.7.2).
