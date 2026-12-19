# Fresh Produce Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI-controlled kineticist character can use Fresh Produce: grow a flagged light-Bulk consumable in a chosen creature's inventory (in the kinetic aura); a creature holding it can eat it (AI: a new 1-Interact "Eat produce" candidate; a player: from the sheet), which heals, applies the system's Effect: Fresh Produce and blocks a second piece; uneaten produce withers at the start of the kineticist's next turn.

**Architecture:** Follow the Elemental Transformation (#1857) character-feat path (allowlist plus `FEAT_STATE_META["fresh-produce"]` with a `producePlant` shape pinned by description hash). A pure module `scripts/fresh-produce.mjs` holds the formula, the consumable source and the flags; `dungeon-combat.mjs` gets the vocabulary entry, the grow executor, the eat candidate and executor, the withering step at the kineticist's turn start, and a `createChatMessage` handler for a player's own use.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-fresh-produce-design.md`; builds on #1857, #2167's character feat path, `auraCenterOf`/`resolveAreaHealRecipients` and the system's Effect: Fresh Produce.

## Global Constraints

- Pinned feat (`descriptionHash` of the 8.7.2 text): Fresh Produce **`0dee31424e6acc`** (kineticist level 1, 1 action, traits healing/impulse/kineticist/plant/primal/vitality/wood; `selfEffect: null`). A changed text disables the entry. Cost 1 action, as the spec says (the pack agrees).
- Scope: AI-controlled characters (`actor.type === "character"`) go through the character feat path, not the NPC trigger table (#2167's and #2168's finding; no NPC has it in the packs). The eat candidate is offered to **any** AI creature (NPC or character) holding flagged produce.
- Target: a living creature in the kineticist's kinetic aura (`auraCenterOf(combatant)`; radius from the actor's `effect-kinetic-aura` Aura rule, default 10 ft, via `resolveAreaHealRecipients(combat, combatant, radius)` allies and enemies plus the kineticist itself); one vocabulary option per creature, the model chooses; the kineticist needs `kineticState(actor).auraActive`. A creature that already holds produce or has Effect: Fresh Produce is not offered.
- The produce: a `consumable` item (`system.category: "other"`, `system.uses: { value: 1, max: 1, autoDestroy: true }`, `system.quantity: 1`, `system.bulk.value: 0.1`, trait `vitality` and `healing`), name `Fresh Produce`, flag `flags["pf2e-dungeon-crawl"].freshProduce = { sourceActorId, sourceCombatId, round, level }`, description with the inline heal `[[/heal ((floor((max(1,L)-1)/2)+1)d4 + (floor((max(1,L)-1)/2)*5+1))]]` (L the kineticist's level substituted as a number).
- Healing: `n = floor((max(1,L)-1)/2)`; dice `(n+1)d4`, flat `n*5+1`, vitality healing (the Level (+2) heightening is the same formula). Resistance comes from the system effect's own rule `2 * (1+floor((@item.origin.level -1)/2))` through the effect's origin level, so the effect is created with the kineticist's level as origin level (`agentSelfEffectSource`-style origin), duration 10 minutes (the effect's own `turn-start`, 10 minutes).
- Eat: candidate `eatProduce` costs 1 action (an Interact), offered to a creature with flagged produce, no Effect: Fresh Produce, and the action; the executor heals (no healing beyond max HP), creates the effect (`Compendium.pf2e.feat-effects.Item.2GWZgsvMJF9DN0DO`), deletes the item (with the module's own deletion marker so the player hook ignores it) and posts a card. While the effect lasts, produce is neither offered nor can be eaten (a second piece is refused).
- Withering: at the start of the kineticist's next turn (`updateCombat` turn change for the grower), every item flagged with that grower's id and an older round is deleted with a chat note.
- Player eating: a `createChatMessage` handler recognises the system's use card for a flagged produce (`flags.pf2e.origin.uuid` of the item) and applies Effect: Fresh Produce to the speaker's actor if it lacks one; best-effort (an owner-review point). The heal is the inline roll in the description, applied by the player.
- Left out: other produce-like items and an eat-anything path for AI creatures.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2170, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (the feat, and `feat-effects` `2GWZgsvMJF9DN0DO`: one `Resistance` rule type void, duration `{ value: 10, unit: "minutes", expiry: "turn-start" }`); Task 2 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| the feat | `actions.value: 1`, `selfEffect: null`, `rules: []` | prepared `FeatPF2e`, `slug` `fresh-produce`; cost `item.system.actions.value` |
| the effect | `system.rules` Array with one Resistance rule, `system.duration` object | an effect item on the eater after creation; `slug` `effect-fresh-produce`; the origin level read from the origin data on the item (`system.context.origin`/the `@item.origin.level` data) |
| consumable | n/a | `system.uses { value, max, autoDestroy }`, `system.quantity` Number, `system.bulk.value` Number, a flag object under `flags.pf2e-dungeon-crawl`; created with `actor.createEmbeddedDocuments("Item", [source])` |
| held produce | n/a | `actor.itemTypes.consumable.filter((i) => i.flags?.["pf2e-dungeon-crawl"]?.freshProduce)` (an Array of items) |
| use card | n/a | `message.flags.pf2e.origin = { uuid, type, ... }`; Task 3 Step 1 confirms a consumable's use card carries it |
| hit points | `system.attributes.hp.{value,max}` | Numbers on the prepared actor |
| aura | n/a | `kineticState(actor).auraActive`; radius from the `effect-kinetic-aura` item's Aura rule `radius` Number (default 10) |

Type branches: grower at level 1, 3, 5; held produce vs none; Effect: Fresh Produce present vs absent; player vs AI eater; a changed text; withering before and after the grower's next turn. Each is in the tests.

## Review Focus

- Healing never exceeds max HP and uses `n+1` d4 plus `5n+1` (Task 1).
- A creature with the effect or with produce already is not offered another piece (Task 2) and cannot eat a second (Task 3).
- Produce not eaten is gone at the grower's next turn start, and a different grower's produce is untouched (Task 4).
- The player hook ignores the module's own deletions and unflagged consumables (Task 4).
- A changed text offers nothing; an NPC is never offered the impulse (Task 2).

## Planner findings

- The feat costs 1 action as the spec says; no spec correction needed.
- **The system effect already scales the resistance** from its origin level, so the module only has to give it the grower's level as origin; it does not override the rule (unlike Icy Protection).
- **PF2e consumables have no dedicated use hook**; the system posts a use card whose `flags.pf2e.origin.uuid` names the item, so the player path watches `createChatMessage` (live-checked in Task 4 Step 1) and falls back to a card note if the card shape differs.
- **No AI consumable use path exists** (the spec notes it): the eat candidate is a new narrow type, `eatProduce`, not a general consumables system.

---

### Task 1: The pure module

**Files:**
- Create: `scripts/fresh-produce.mjs`
- Test: `tests/fresh-produce.test.mjs` (new)

**Interfaces:**
- Produces: `FRESH_PRODUCE_SLUG = "fresh-produce"`, `FRESH_PRODUCE_HASH = "0dee31424e6acc"`, `FRESH_PRODUCE_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2GWZgsvMJF9DN0DO"`; `produceHeal(level) => { dice, flat, formula }` (`(n+1)d4`, `5n+1`, `"(n+1)d4 + (5n+1)"`); `produceSource({ level, sourceActorId, sourceCombatId, round }) => itemSource`; `isProduce(item) => boolean`; `isWithered(item, { growerId, round }) => boolean`; `cappedHeal(total, hp) => number`.

- [x] **Step 1: Write the failing tests:** `produceHeal` 1 gives `1d4 + 1`, 3 gives `2d4 + 6`, 5 gives `3d4 + 11`, 0 is treated as level 1; `produceSource` has the consumable shape above and the flag; `isProduce` true for a live-shaped flagged item (an Array-held item with `flags` object) and false for an unflagged consumable; `isWithered` true for the grower's older round and false for the same round or another grower; `cappedHeal(20, { value: 10, max: 15 })` is 5.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/fresh-produce.test.mjs` FAIL.
- [x] **Step 3: Implement.** Pure, no Foundry globals.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2170): fresh produce rules`.

---

### Task 2: The reviewed entry, the grow executor and the audit fixture

**Files:**
- Modify: `scripts/feat-action-allowlist.mjs` (`kineticist` set; `FEAT_STATE_META` entry `{ producePlant: { hash } }` and validation), `scripts/dungeon-combat.mjs` (`computeFreshProduceEntries`, `executeFreshProduceFeat`, the `executeFeatCandidate` branch), `scripts/agent-candidates.mjs` (`buildFeatVocabulary` entry kind `freshProduce`, one per target), `scripts/kinetic-state.mjs` (remove the `fresh-produce` reason), `tests/fixtures/kineticist-feat-audit.json` (regenerated)
- Test: `tests/dungeon-combat-fresh-produce.test.mjs` (new), `tests/feat-action-allowlist.test.mjs`, `tests/audit-kinetic-spellshape.test.mjs`

**Interfaces:**
- Produces: `computeFreshProduceEntries(combat, combatant, turnState) => entry[]` (`{ kind: "freshProduce", targetId, itemId, slug, name, cost, traits, effectSummary }` per eligible creature); `executeFreshProduceFeat(combat, combatant, candidate) => { performed, attacks: 0, text, tone }` creating the consumable on the target first (a failure spends nothing).

- [x] **Step 1 (live gate, worker, read-only):** on the live world print a kineticist character's Fresh Produce item (`system.actions.value`), the `effect-kinetic-aura` item's `system.rules` (the Aura rule `radius`), and the Effect: Fresh Produce item's `system.duration` and rule; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** an entry per living creature in a 10-ft aura (including the kineticist), none outside, none with the aura down, none for a creature that holds produce or has the effect, none with a drifted description, none for an NPC kineticist; the executor creates one flagged consumable on the target with the grower's id, combat id, round and level; a throwing `createEmbeddedDocuments` spends nothing; the audit fixture row leaves `impulse-state` (count drops by one). Fixtures carry the live shapes above as well as the compendium shape.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement,** regenerating the fixture with `PF2E_SYSTEM_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-archetype-feats.mjs kineticist` (diff touches only the row, the counts and date lines).
- [x] **Step 5: Run to verify they pass,** plus `tests/feat-action-allowlist.test.mjs` and `tests/agent-candidates.test.mjs`. PASS.
- [x] **Step 6: Commit** `feat(#2170): fresh produce impulse`.

---

### Task 3: The eat candidate

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeEatProduceEntries`, `executeEatProduce`, wiring beside the other feat-vocabulary entries; the executor branch), `scripts/agent-candidates.mjs` (vocabulary kind `eatProduce`)
- Test: `tests/dungeon-combat-fresh-produce.test.mjs`

**Interfaces:**
- Produces: `computeEatProduceEntries(actor, turnState) => entry[]` (0 or 1: `{ kind: "eatProduce", itemId, cost: 1, ... }`); `executeEatProduce(combat, combatant, candidate) => { performed, attacks: 0, text, tone }`.

- [x] **Step 1: Write the failing tests:** a creature holding flagged produce, with no effect and an action left, is offered the candidate (an NPC too); with the effect it is not; eating rolls the heal (injected roll), caps it at max HP, creates Effect: Fresh Produce with the grower's level as origin level, deletes the item with the module marker and reports performed; a second produce in the inventory is refused while the effect is on; a failing effect creation leaves the item and spends nothing; a held item whose flags object is missing is ignored.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2170): eat produce candidate`.

---

### Task 4: Withering, the player's own use, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`witherProduce(combat)` called from the turn-change path when the grower's turn starts; `handleProduceUse(message)` on `createChatMessage`), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-fresh-produce.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `witherProduce(combat) => Promise<number>` (deleted count; GM client only; never throws); `handleProduceUse(message)` (GM client only; recognises the use card of a flagged produce by `flags.pf2e.origin.uuid`, applies Effect: Fresh Produce to `message.speaker.actor` unless it has one).

- [x] **Step 1 (live gate, worker, read-only):** use any consumable on a character in the live world and print the resulting `ChatMessage.flags.pf2e.origin`; confirm it carries the item's `uuid`; if it does not, the handler falls back to a `deleteItem` hook for flagged produce not deleted by the module, and the plan's Step 3 notes which; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** at the start of the grower's turn a produce flagged with an older round is deleted with a chat note, one from the current round or another grower stays; a non-GM client does nothing; the use-card handler applies the effect once for a flagged item, ignores an unflagged consumable, ignores a module-marked deletion path, and does nothing for an actor that already has the effect; an error is logged, not thrown.
- [x] **Step 3: Implement,** then run `update-architecture-docs` (the new `scripts/fresh-produce.mjs` imported by `dungeon-combat.mjs`) and commit the refreshed `docs/architecture.md`.
- [x] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/fresh-produce.test.mjs tests/dungeon-combat-fresh-produce.test.mjs tests/feat-action-allowlist.test.mjs tests/audit-kinetic-spellshape.test.mjs`; PASS; one full suite on the branch before the PR. (skipped: versions are assigned at merge)
- [x] **Step 5: Commit** `feat(#2170): Fresh Produce (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2170, stays open"); the ticket moves to `verification`. (commit made; push and PR left to the dispatcher)

---

## Gate

- **Architecture impact:** one new script and a dungeon-combat import; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/` (the regenerated fixture is a test file): world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI kineticist grows produce for a wounded ally in its aura; the ally eats it (1 action), heals, gains the effect with the right void resistance and cannot eat another; uneaten produce is gone at the kineticist's next turn; a player's own use applies the effect.
- **Owner-review points:** (1) the player path is best-effort (the use-card hook, or a card note if the card lacks the origin); (2) the 10-minute effect counts world time; (3) `eatProduce` is a narrow new candidate, not a general consumable path.


## Implementation notes (worker)

- New logic lives in `scripts/fresh-produce.mjs` (pure) and `scripts/fresh-produce-feat.mjs` (Foundry layer), not `dungeon-combat.mjs` (#2388); dungeon-combat only has the import, two vocabulary call-throughs, two executor branches and the generic-vocabulary skip of the `producePlant` shape.
- The aura size is read from the Effect: Kinetic Aura's chosen `auraRadius` selection (`flags.pf2e.rulesSelections.auraRadius`, then the `system` scope, then the actor's `kineticist.auraRadius` flag), default 10 ft; the Aura rule's radius is `@item.flags.system.rulesSelections.auraRadius`, not a literal.
- The produce description uses the pack's own `@Damage[...[vitality,healing]]` inline, not `[[/heal]]`.
- Withering uses the `pf2e.startTurn` hook (as the module's other turn-start hooks do) and a `deleteCombat` sweep (the plan had none: produce would outlive an ended combat).
- The effect is built from the pack effect with the grower as origin, not agent-tagged and not `endsWithCombat` (10 minutes of world time); the AI is not offered produce for, or the grow toward, an undead (void-healed) creature (a tactics choice), but the executors never refuse one: an undead that eats a piece takes the vitality damage through a typed DamageRoll (pf2e's own IWR), and still consumes the piece and gains the effect.
- The AI is offered the grow for the kineticist itself and its allies in the aura only (hurt first, at most 8 per vocabulary build); a foe in the aura is a legal recipient per the text, but offering it would heal the enemy, so only the executor (a direct call or GM action) accepts one.
