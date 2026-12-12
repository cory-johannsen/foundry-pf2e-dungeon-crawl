# Grabbed-Creature Save-and-Drain Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Corpse Sugi, Corpseroot and Blood-Pear Tree (Take Root), the Khravgodon and Tangle Khravgodon (Crush Chitin) and the Rakkatak (Suck Innards) use their save-and-damage abilities against a valid target, with the drain, bypass and heal riders the texts give.

**Architecture:** A new reviewed table `data/npc-grab-save-abilities.json` with a validator, loader and matcher in a new `scripts/npc-grab-save.mjs`, and a small executor `scripts/npc-grab-save-apply.mjs` (every Foundry step injected, as `npc-drain-apply.mjs`). Candidates and the executor wiring live in `dungeon-combat.mjs` beside `drainCandidates`. The escalating condition and the kill-at-5 rule reuse #1684's `drainStep` unchanged.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-grab-save-drain-design.md`; builds on #1684 (`scripts/npc-drain.mjs`, `scripts/npc-drain-apply.mjs`).

## Global Constraints

- Entries (pf2e 8.7.2, pinned by `descriptionHash`; a changed text drops its entry): Take Root, Corpse Sugi `1d11a3c9f7422d` (Fortitude DC 32, `1d6+13` piercing, Drained, heal 10); Take Root, Corpseroot `1c42f10a0909ac` (DC 30, `1d6+11`, Drained, heal 10); Take Root, Blood-Pear Tree `1b601afa3e27ad` (DC 38, `2d6+17`, **Enfeebled**, heal 15); Crush Chitin, Khravgodon and Tangle Khravgodon `1eb7628fd76086` (DC 28, `2d12+9` piercing); Suck Innards, Rakkatak `1d49f92ecc0f86` (DC 22, `3d6` untyped, heal 10 when the target takes at least 12). Every other item named Take Root (Gardeners `14e29d0cdfe847`, Kizidhar `071bd64ed1f417`, Lomori Sprout `17d0d1d8c1762f`) is a different text and matches nothing.
- Numbers (DC, formula, heal amount) are read from the item's own `@Check[fortitude|dc:N|basic]` and `@Damage[...]` enrichers and must equal the entry's; a mismatch drops the entry.
- Take Root: once per round (the item's own `frequency`); requires a creature the user holds Grabbed or Restrained (the target reads the target, not the actor); basic Fortitude save; on a failure the target gains Drained 1 (Enfeebled 1 for the Blood-Pear Tree) or the value rises by 1, and the user regains the heal; a creature that would reach value 5 dies (`killAt: 5`). The user's heal is not applied on the kill or on a save.
- Crush Chitin: same target requirement; basic Fortitude; the damage ignores the first 5 of the target's Hardness or resistance to physical damage; a failed save adds a -2 circumstance penalty to AC for 1 round (the pack's `Effect: Crush Chitin`).
- Suck Innards: target Grabbed, Paralyzed, Restrained, Unconscious or willing, within the user's reach; basic Fortitude; the user regains 10 HP only if the target takes at least 12 damage (after the save's multiplier and resistances).
- Left out (ticketed by the specifier, #2367 to #2372): the until-healed Blood Drain family, last-action and attached-target shapes, other Drain Blood variants, Smothering Grasp, Mortal Reflection; There There has no creature in 8.7.2.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #2023, stays open".

## Live shape of the fields read

Checked from `scripts/npc-drain.mjs`, `scripts/npc-drain-apply.mjs` and the pack; Task 2 Step 1 is the worker's live confirmation of the condition shapes.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| grabbed / restrained | item text `@UUID[...Grabbed]` | a condition item on the target actor: `actor.conditions` / `actor.itemTypes.condition` an Array-like of items with `slug` (`grabbed`, `restrained`, `paralyzed`, `unconscious`); the module reads them with its own helper (`actorHasCondition`) |
| who holds whom | n/a | a Grabbed condition carries its holder in `condition.flags.pf2e.grapple` (the `grappler` id) or the module's own grab record; the plan uses the module's existing "grabbed by this creature" read (`grep -n "grabbedBy\|heldBy" scripts/dungeon-combat.mjs`) and fails closed when the holder is unreadable |
| drained / enfeebled value | n/a | `actor.getCondition("drained")?.value` a number (`conditionValue` in the drain deps); raised with `increaseCondition` |
| frequency | `system.frequency { max: 1, per: "round" }` | enforced by the module's existing frequency tracking for the item |
| save and damage | `@Check[fortitude\|dc:N\|basic]`, `@Damage[(1d6+11)[piercing]]` | `rollNpcAbilitySaveDetailed` returns `{ outcome }`; the module's damage roll and `applyDamage` pipeline returns the damage dealt (needed for the 12-damage threshold) |
| hardness / resistance | `system.attributes.hardness`, `resistances` array | the damage pipeline's own resistance step; the bypass is a per-roll reduction of the target's resistance by up to 5 (Task 3 finds the existing "ignores" support) |

Type branches: a target Grabbed, Restrained, Paralyzed, Unconscious or none; Drained absent, present, or at 4; a hit under, at and over 12 damage. Each appears in the tests with compendium-shaped item fixtures and live-shaped condition items.

## Review Focus

- A target that is Grabbed or Restrained but not held by this user is not offered Take Root or Crush Chitin (Task 2).
- A successful or critically successful save changes no condition and heals no one (Task 3).
- Drained 4 failing becomes the kill, with no heal (Task 3); the Blood-Pear Tree uses Enfeebled, not Drained (Task 3).
- Take Root twice in a round is refused (Task 2).
- Crush Chitin's bypass reduces resistance by at most 5 and never raises damage above the roll (Task 3).
- Suck Innards heals only when the target took 12 or more, not on a roll that was halved below 12 (Task 3).
- The Gardener, Kizidhar and Lomori `Take Root` items never match (Task 1).

## Planner findings

- **Hash-keyed, not name-keyed.** Six items named `Take Root` exist; only the three grabbed-drain texts have entries, and the table matches on name plus hash, as #1684's does.
- **`drainStep` is reused as is.** Its entries need `conditions: [{ slug, start: 1 }]` and `killAt: 5`; Take Root's `first` step gives Drained 1, its `repeat` step raises by 1, and a step reaching `killAt` kills. #1684's drink drains heal only on the first drain (`heals` is true only for `first`). Take Root's text heals on **every** failure, so the new executor does not use `drainStep`'s `heals` flag: it uses `drainStep` for the condition value and the kill only, and heals on every failure that is not a kill (Task 3 states this in its test).
- **Enfeebled for the Blood-Pear Tree.** `DRAIN_CONDITIONS` in `npc-drain.mjs` lists only drained and stupefied; the new table has its own `conditionSlug` field (`drained` or `enfeebled`) and the apply file passes the slug to `drainStep` through a one-condition entry; `npc-drain.mjs` is not edited.
- **Damage first.** In all three texts damage is part of the same basic-save roll as the drain; the condition and heal depend on the save degree, not on the damage dealt (except Suck Innards' threshold).
- **Text typo.** The Blood-Pear Tree text says "the corpseroot regains 15"; the entry's heal goes to the user (the tree); the audit note says so.
- **Architecture docs.** A new table and two new files: Task 4 refreshes `docs/architecture.md`.

---

### Task 1: The table, loader and matcher

**Files:**
- Create: `scripts/npc-grab-save.mjs`, `data/npc-grab-save-abilities.json`, `data/schema/npc-grab-save-abilities.schema.json`
- Test: `tests/npc-grab-save-table.test.mjs` (new; model on the #1684 table tests, `ls tests | grep npc-drain`)

**Interfaces:**
- Produces: `validateGrabSaveTable(raw) => { entries, problems }`; entry `{ key: "grab-save|<slug>", ability: "takeRoot" | "crushChitin" | "suckInnards", name, descriptionHash, requires: "heldGrabbedOrRestrained" | "grabbedParalyzedRestrainedUnconsciousOrWilling", save: "fortitude", dc, damage: { formula, type }, onFail?: { conditionSlug: "drained" | "enfeebled", start: 1, killAt: 5 }, healOnFail?: number, healAtDamage?: { threshold: number, amount: number }, bypass?: { feet5: 5 }, acPenaltyOnFail?: { value: -2, rounds: 1, effectUuid }, reviewer, fixture: { name, descriptionHash } }` (duplicates and bad fields dropped with a problem); `loadGrabSaveTable()`, `getGrabSaveTable()`, `setGrabSaveTable(entries)`; `grabSaveEntryFor(item, table)` matching name and hash and requiring the item's `@Check` dc and `@Damage` formula to equal the entry's; the shipped table holds the five entries (Take Root x3, Crush Chitin, Suck Innards).

- [ ] **Step 1: Write the failing tests.** Each real text (a fixture slice of the pack items) matches exactly one entry; the three non-drain `Take Root` items match none; a text with a changed DC or formula matches none; an entry with an unknown field, a missing `requires` or a bad condition slug is dropped with a problem while the rest load; the schema file parses.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-grab-save-table.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2023): grabbed-creature save table`.

---

### Task 2: The offers

**Files:**
- Modify: `scripts/npc-grab-save.mjs` (`grabSaveTargets`), `scripts/dungeon-combat.mjs` (candidate wiring beside `drainCandidates`)
- Test: `tests/npc-grab-save-offer.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `grabSaveTargets({ combat, combatant, entry, deps }) => combatant[]`: for `heldGrabbedOrRestrained`, opposing creatures within reach that are Grabbed or Restrained **and held by this user** (`deps.heldBy(target, combatant)`; an unreadable holder excludes it); for the Suck Innards rule, opposing or allied creatures within reach that are Grabbed, Paralyzed, Restrained, Unconscious, or marked willing (`deps.willing(target)`: an ally or a creature the GM flagged); candidates carry the entry key, target id and a one-line description (DC, damage, rider); Take Root is offered once per round (the item's frequency).

- [ ] **Step 1 (live check, worker):** read-only: on a live creature that grabbed another (any Grabbed target) print the target's `conditions` for `grabbed` and `restrained` (slug, `flags.pf2e`) and find how the module already tells who holds whom; record the helper name and shape on the ticket.
- [ ] **Step 2: Write the failing tests.** Take Root: offered against a creature the user holds Grabbed, and Restrained; not against one Grabbed by someone else, an ungrabbed one, one beyond reach or an ally; not twice in a round; Suck Innards: offered against Paralyzed, Unconscious, Grabbed and Restrained creatures and a willing ally, not against a free standing enemy; each only for its own entry. Fixtures: live-shaped condition items (an Array on `actor.itemTypes.condition`) and the compendium shape.
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2023): grabbed-creature save offers`.

---

### Task 3: The executor

**Files:**
- Create: `scripts/npc-grab-save-apply.mjs`
- Modify: `scripts/dungeon-combat.mjs` (executor dispatch, `grabSaveDeps`)
- Test: `tests/npc-grab-save-apply.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1 and 2; `drainStep` from `npc-drain.mjs`.
- Produces: `applyGrabSave(ctx, deps) => Promise<{ performed, text, tone, healed?, died?, gmNote? }>` with `ctx = { combatant, item, entry, target }` and `deps = { rollSave(dc) -> { outcome } | null, rollDamage(formula, type) -> roll, applyDamage(roll, target, { bypassResistance }) -> { dealt }, conditionValue(actor, slug), applyCondition(target, slug, value), kill(target), heal(amount) -> { performed, healed }, applyEffect(target, uuid), now() }`. Order: save (`null` means nothing spent, `{ performed: false }`); damage with the basic multiplier (critical failure doubles, failure full, success half, critical success none) applied through `applyDamage`; then by degree: on a failure or critical failure with `onFail`, `drainStep` over a one-condition entry gives `kill`, `first` or `repeat` (kill: `deps.kill`, no heal; else `applyCondition` to `step.set`'s value, and on a taken condition `heal(entry.healOnFail)`, a negated or failed condition heals nothing and adds a GM note); Crush Chitin: `bypass` passes `{ bypassResistance: 5 }` to `applyDamage`, and a failure applies `entry.acPenaltyOnFail.effectUuid`; Suck Innards: `heal(entry.healAtDamage.amount)` only when `dealt >= entry.healAtDamage.threshold`. Never throws; a failing step is a GM note and the earlier steps stand.

- [ ] **Step 1: Write the failing tests** (stubbed deps, spec numbers). Take Root: a failure on a creature with no Drained gives Drained 1 and the user heals 10; a failure on Drained 2 gives Drained 3; Drained 4 failing kills with no heal; a success and a critical success apply no condition and no heal (damage still halved or none); the Blood-Pear Tree enfeebles and heals 15; a negated condition heals nothing and adds a note. Crush Chitin: `applyDamage` is called with `bypassResistance: 5`, a failure applies the AC-penalty effect and a success does not. Suck Innards: damage 12 or more heals 10, 11 does not, a critical success (no damage) does not. A save that returns null spends nothing.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-grab-save-apply.test.mjs` FAIL.
- [ ] **Step 3: Implement.** For the resistance bypass, grep the damage pipeline for an existing "ignores resistance" or per-roll adjustment (`grep -n "ignore\|bypass" scripts/damage*.mjs scripts/dungeon-combat.mjs`); use it if there is one, otherwise reduce each applicable resistance by up to 5 for this application only (and Hardness for objects); record which route was used in the commit message.
- [ ] **Step 4: Run to verify they pass,** plus `npx vitest run tests/npc-drain-apply.test.mjs` (the real name via `ls tests | grep npc-drain`). PASS.
- [ ] **Step 5: Commit** `feat(#2023): grabbed-creature save executor`.

---

### Task 4: Audit, architecture docs and the version bump

**Files:**
- Modify: the audit fixtures listing the rows (`grep -ln "Crush Chitin" tests/fixtures/*.json`) and their count constants; `docs/architecture.md`; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [ ] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the rows of the five entries' creatures (Corpse Sugi, Corpseroot, Blood-Pear Tree, Khravgodon, Tangle Khravgodon, Rakkatak) to offered, the other `Take Root` rows unchanged, and the Suck Innards row removed from `npc-drain.mjs` `LEFT_OUT` (it now has an entry: edit the list and its test); update the count constants.
- [ ] **Step 2: Run `update-architecture-docs`** (new files `npc-grab-save.mjs`, `npc-grab-save-apply.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 4: Run the neighbours.** `npx vitest run tests/npc-grab-save-table.test.mjs tests/npc-grab-save-offer.test.mjs tests/npc-grab-save-apply.test.mjs tests/module-manifests.test.mjs` plus the #1684 drain tests and the audit tests; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2023): grabbed-creature save audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2023, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** a new data table and two new files under `scripts/`: Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Corpseroot or Khravgodon against a grabbed party member, then a Rakkatak.
- **Owner review points:** (1) "held by this user" depends on how the module records who grabbed whom; Task 2 Step 1 finds it, and an unreadable holder fails closed (not offered); (2) Take Root heals on every failure, unlike #1684's Drink Blood, matching the text; (3) the Blood-Pear Tree's text names the corpseroot as the healer (an upstream typo), read as the tree.
