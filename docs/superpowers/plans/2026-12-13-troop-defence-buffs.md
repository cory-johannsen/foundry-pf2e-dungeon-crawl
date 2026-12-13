# Commanding Shout and Raise Defenses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vofnir's Commanding Shout buffs every Gorumite infantry on the scene that is not Deafened (+2 status to saves, and the DCs of Fire Crossbows! and Raise Swords! become 33) until the start of Vofnir's next turn; the Clockwork Infantry's Raise Defenses gives itself or an adjacent creature +2 circumstance AC until the start of its next turn or until the two are no longer adjacent.

**Architecture:** Two reviewed rows on the existing ally-effect tables (Commanding Shout on `data/npc-ally-area-effects.json`, Raise Defenses on `data/npc-ally-single-effects.json`), each linking the compendium effect the pack already ships; one new closed area filter (`notDeafened`) and a scene-wide range for the area table; an adjacency-end record on the Raise Defenses effect checked at turn boundaries and on token moves; and one small seam that adds an effect's inline-DC modifier to the two infantry abilities' DCs.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-troop-defence-buffs-design.md`; builds on #1758 (ally-area table), #1759 (single-ally table), #1967/#2468 (`actorMatchesNames` reads `_stats.compendiumSource`), #1590.

## Global Constraints

- **Commanding Shout** pin: name "Commanding Shout", actor Vofnir (`pathfinder-monster-core`-family pack file `vofnir.json`), `descriptionHash` **`15b259508f67fa`**; pack facts: `actionType` action, **`actions.value` 1**, trait auditory; the text links `Effect: Commanding Shout`. Linked effect `Compendium.pf2e.bestiary-effects.Item.F1JHRa75KBAjHOs1` (1 round, `expiry: "turn-start"`, rules `FlatModifier saving-throw status +2` and `FlatModifier` selectors `raise-swords-inline-dc` and `fire-crossbows-inline-dc` +2, which takes the 31 DC of both abilities to 33). Entry key `ally-area|commanding-shout`, `cost` 1, `includeSelf: false`, `distanceFeet: "scene"` (new), `filters: [{ type: "nameMatches", value: ["Gorumite Infantry"] }, { type: "notDeafened" }]`, `reviewer` and `fixture` as the validator requires. The infantry match through `actorMatchesNames`, which already compares the actor name, slug and the last segment of `_stats.compendiumSource`; the worker adds the pack actor id of the Gorumite infantry to `value` (read from `~/pf2e-data/packs/pf2e/**/gorumite-infantry.json` `_id`) so a renamed troop matches (#2468's rule).
- **Earshot:** the text gives no distance. Any matching infantry on the scene that is not Deafened is affected; a card note says "earshot was not measured". The effect ends for one that becomes Deafened: a `createItem` hook for the `deafened` condition removes that actor's live Commanding Shout effect (effects linked by `effectIsLinked`).
- **The DC seam** (owner-review point): the compendium effect already carries `FlatModifier` rules on selectors `fire-crossbows-inline-dc` and `raise-swords-inline-dc`, but the module reads each save DC from the item description's `@Check[...|dc:31` text and never from the actor's modifiers. Add `inlineDcBonus(actor, slug) => number` (pure, in `scripts/npc-ally-area-table.mjs` or a small new `scripts/inline-dc-bonus.mjs` if that file would pass its size convention; the worker decides and updates `docs/architecture.md`) summing the `value` of every `FlatModifier` rule on the actor's live effects whose `selector` (string or array) includes `<ability-slug>-inline-dc` (`actionItemSlug(item)` is `fire-crossbows` / `raise-swords`), and apply it where those two abilities' DCs are read. The worker traces which executor handles each ability (Fire Crossbows! is a 2-action burst with a basic Reflex save; Raise Swords! a 1-3 action emanation with a Reflex save; grep `dc:(\d+)` readers in `dungeon-combat.mjs` and `agent-candidates.mjs`) and passes the bonus at that one point per executor; an ability the audit cannot route is recorded in the audit with the reason. Result: DC 33 while the effect is live, 31 after.
- **Raise Defenses** (Clockwork Infantry, `clockwork-infantry.json`) pin: name "Raise Defenses", `descriptionHash` **`116bb38af6be10`**; pack facts: `actionType` action, **`actions.value` 1**, `frequency { max: 1, per: "round" }`. Linked effect `Compendium.pf2e.bestiary-effects.Item.szOyQaUgKZ09q4Ux` (1 round, `expiry: "turn-start"`, `FlatModifier ac circumstance +2`). Entry key `ally-single|raise-defenses-clockwork-infantry`, `cost` 1, `rangeFeet: "reach"`, `targetFilter: "creature"`, plus `includeSelf: true` (new optional field: the infantry itself is a legal target; the validator accepts it only with a table entry that names it) and `endsWhenNotAdjacent: true` (new optional field). Once per round: the item's own frequency counter and the recharge flag, as Raise Swords! and Wallow (the use counter is not restored for `per: "round"`). The Splinter Officer's Raise Defenses is left out (add it to `LEFT_OUT` in `scripts/npc-ally-single-table.mjs` with the reason "no record of which undead share the officer's splintered soul").
- **Adjacency end:** on application of an `endsWhenNotAdjacent` entry to a target other than the infantry itself, the created effect carries the flag `flags.pf2e-dungeon-crawl.endsWhenNotAdjacent { sourceTokenId, targetTokenId }`. The effect is removed when `chebyshevSquares(sourceToken, targetToken, gridSize) > 1` (the module's existing adjacency test, `dungeon-combat.mjs` ~2966, as `bondedOrAdjacentToWard` uses), checked (a) on `updateToken` when either token's `x`, `y` or `elevation` changes, and (b) at every turn boundary (`updateCombat` turn/round change). Self-targeted: no record, no adjacency check (the effect ends only at the infantry's next turn start). Removal is by the active GM only and is idempotent.
- The cards: Commanding Shout names the creatures affected and "until the start of Vofnir's next turn; earshot was not measured; Fire Crossbows! and Raise Swords! DC 33"; Raise Defenses names the target and "until the start of the infantry's next turn, or until it is no longer adjacent".
- Left out: the Splinter Officer's Raise Defenses; measuring earshot.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2270, stays open"; the ticket goes to `verification` after merge. The tables' `fixture`, schema files and coverage audits change with the entries and the new fields.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the items | Commanding Shout `actions.value` 1, no frequency; Raise Defenses `actions.value` 1, `frequency {max 1, per round}` | prepared action items; `system.frequency.value` a Number (not restored for `per: "round"`) |
| infantry identity | actor name "Gorumite Infantry", compendium id in the pack file | `actor.slug` and `actor.system.slug` are **null** on live NPCs; `actor._stats.compendiumSource` is set (`Compendium.pf2e.<pack>.Actor.<id>`); `actorMatchesNames` reads name, slug, system slug and the source id |
| Deafened | condition item slug `deafened` | `actor.conditions` Collection-like; `actorHasCondition(actor, "deafened")` |
| the effects | `F1JHRa75KBAjHOs1`, `szOyQaUgKZ09q4Ux` with `FlatModifier` rules | effect items on the target; source via `linkedEffectSourceOf` (`sourceId`, `_stats.compendiumSource`, `flags.core.sourceId`); `rules` an Array of plain rule objects, `selector` a string or an Array |
| tokens | n/a | `combatant.token` documents; `chebyshevSquares(a, b, gridSize)`; the infantry are Huge troops, so adjacency is footprint-based |
| the DC | description text `@Check[reflex|dc:31...` | read from the description at each executor; the seam adds `inlineDcBonus` |

Type branches: actor matched by name vs only by source id (renamed); Deafened vs not; one vs several infantry; Commanding Shout live vs expired; target self vs another creature; adjacent vs not at application and after each token move; effect source recorded vs missing; DC 31 vs 33. Each is in the tests, with the live (null slug, source id) shape beside the compendium shape.

## Review Focus

- A renamed Gorumite infantry (matched only by compendium source) is buffed; a creature with a similar name from another source is not (Task 1).
- A Deafened infantry is skipped, and one that becomes Deafened loses the effect (Task 1).
- While Commanding Shout is live both abilities use DC 33; after it ends, DC 31 (Task 1).
- Raise Defenses is offered once per round; an adjacent target loses the bonus the moment either token moves out of adjacency, and a self-target never does (Task 2).
- The Splinter Officer's Raise Defenses stays unmodelled and listed in `LEFT_OUT` (Task 2).

## Planner findings

- **The pack ships both effects** (`Effect: Commanding Shout`, `Effect: Raise Defenses`), so the table rows only link them; the DC +2 is already in the Commanding Shout effect as inline-DC modifiers, which the module does not read: that is the seam.
- **`actorMatchesNames` already reads the compendium source id** (`_stats.compendiumSource`, #1967), so `nameMatches` with the pack id is #2468's rule for free; no new matching code.
- **The area table needs a scene-wide range** (`distanceFeet` is a positive integer today, an emanation) and a `notDeafened` filter; the single-ally table needs `includeSelf` and `endsWhenNotAdjacent`.
- **Bond adjacency precedent:** `bondedOrAdjacentToWard` uses `chebyshevSquares(...) <= 1`; the same test is reused.
- **The ability frequency** for Raise Defenses is the item counter plus the recharge flag, as Wallow.

---

### Task 1: Commanding Shout: filter, scene range, entry and the DC seam

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` (`distanceFeet: "scene"`, the `notDeafened` filter, `LEFT_OUT` untouched), `data/npc-ally-area-effects.json` (the entry), `data/schema/` ally-area schema, `scripts/dungeon-combat.mjs` (`allyMatchesBuffFilter` `notDeafened` case, scene-wide targets in `resolveAllyBuffTargets`, the Deafened removal hook, the DC seam at the two executors), `scripts/npc-ally-area-table.mjs` or `scripts/inline-dc-bonus.mjs` (`inlineDcBonus`)
- Test: `tests/npc-ally-area-table.test.mjs`, `tests/dungeon-combat-ally-area.test.mjs`, a new `tests/inline-dc-bonus.test.mjs` (name the real files in the PR)

**Interfaces:**
- Produces: `distanceFeet: "scene"` accepted by the validator and treated as unlimited range (`resolveAllyBuffTargets` ignores distance); filter `{ type: "notDeafened" }`; `inlineDcBonus(actor, abilitySlug) => number` (0 when none); the Commanding Shout entry.

- [x] **Step 1 (live gate, worker, read-only):** on the live world print a Gorumite infantry's `_stats.compendiumSource`, `slug`, `system.slug`, and its Fire Crossbows! and Raise Swords! descriptions; confirm which executor reads each DC; record on the ticket.
- [x] **Step 2: Write the failing tests:** the validator accepts `distanceFeet: "scene"` and `notDeafened`, rejects other strings; `inlineDcBonus` sums string and Array selectors across effects and returns 0 with none; Commanding Shout offered to Vofnir with at least one infantry on the scene, not otherwise; a renamed infantry matched by source id is buffed, a similar-named creature of another source is not; a Deafened infantry is skipped and a newly Deafened one loses the effect; both abilities roll DC 33 with the effect and DC 31 without, via the seam; the effect expires at the start of Vofnir's next turn (the compendium effect's own `turn-start` expiry; counted from Vofnir's initiative as `agentSelfEffectSource` does); a changed description hash disables the entry; the card says earshot was not measured. Fixtures carry null slugs, source ids and live effect shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-ally-area-table.test.mjs tests/dungeon-combat-ally-area.test.mjs tests/inline-dc-bonus.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2270): Commanding Shout area entry and inline DC seam`.

---

### Task 2: Raise Defenses and the adjacency end, architecture and version

**Files:**
- Modify: `scripts/npc-ally-single-table.mjs` (`includeSelf`, `endsWhenNotAdjacent`, `LEFT_OUT` Splinter Officer row), `data/npc-ally-single-effects.json` (the entry), `data/schema/` ally-single schema, `scripts/dungeon-combat.mjs` (target resolution with `includeSelf`, the adjacency-end flag on creation, `updateToken` and turn-boundary checks, `endAdjacencyEffects`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/npc-ally-single-table.test.mjs`, `tests/dungeon-combat-raise-defenses.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `endAdjacencyEffects(scene, { gridSize }) => Promise<number>` (removes every effect with the `endsWhenNotAdjacent` flag whose two tokens are more than 1 square apart or missing; returns the count; never throws); the Raise Defenses entry.

- [x] **Step 1: Write the failing tests:** the validator accepts `includeSelf` and `endsWhenNotAdjacent` only as booleans and rejects them on other entries' unknown fields as before; Raise Defenses is offered for the infantry itself and for an adjacent creature (not one 2 squares away), once per round (a second use the same round is refused, the next round offered), grants +2 circumstance AC via the linked effect; for an adjacent target the effect carries the flag and is removed when either token moves out of adjacency (token update) or at a turn change, and kept while adjacent; a self-target has no flag and is untouched by moves; the effect still expires at the infantry's next turn start; a missing token removes the effect; the Splinter Officer's Raise Defenses stays in `LEFT_OUT`; a changed hash disables the entry; non-GM clients do nothing. Fixtures use live shapes (Huge troop footprints, null slugs).
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.** Run `update-architecture-docs` (an `inline-dc-bonus.mjs` file or a new hook import may change the graph: refresh `docs/architecture.md` in the same PR).
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-ally-area-table.test.mjs tests/npc-ally-single-table.test.mjs tests/dungeon-combat-ally-area.test.mjs tests/dungeon-combat-raise-defenses.test.mjs tests/inline-dc-bonus.test.mjs` plus the existing ally-single apply tests (name the real files); PASS; one full suite on the branch before the PR. *(not performed: versions are assigned at merge time (#2386) and the full suite runs in CI; the targeted run named in the PR was done.)*
- [x] **Step 5: Commit** `feat(#2270): Raise Defenses with adjacency end (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2270, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** possible: a new `scripts/inline-dc-bonus.mjs` (if used) and the hook wiring; Task 2 runs `update-architecture-docs` and refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Vofnir uses Commanding Shout with two Gorumite infantry on the scene: both gain +2 to saves, their Fire Crossbows! and Raise Swords! saves are DC 33 until Vofnir's next turn, a Deafened one is skipped; a Clockwork Infantry uses Raise Defenses on an adjacent creature (+2 AC) and the bonus ends when either token moves away.
- **Owner-review points:** (1) earshot is "not Deafened" with no distance; (2) the DC override seam (`inlineDcBonus`) is the new piece: the module reads DCs from description text, not modifiers; (3) the Splinter Officer's Raise Defenses stays left out.
