# Monster Hunter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a Ranger with Monster Hunter uses Hunt Prey, the module rolls the system's Recall Knowledge against the prey for free; a critical success identifying the hunted prey gives the Ranger, and the allies told, the pack's `Effect: Monster Hunter` (+1 circumstance, +2 with Legendary Monster Hunter, to the next attack roll against that prey), once per day per target creature.

**Architecture:** A new `scripts/monster-hunter.mjs` holds the pure rules (once-a-day record, which effect, who receives it) and the Foundry half (create the pack effect on each receiver, write the Ranger's record). Recall Knowledge runs through the existing `runRecallKnowledge` (`dungeon-combat.mjs` ~30607, #1874); the trigger hangs on Hunt Prey for the AI (the Hunt Prey executor ~29117) and on the Hunt Prey feat card for a player (the Defensive Advance card pattern, `scripts/defensive-advance.mjs`); a later Recall Knowledge critical success against the same prey also counts, read from the check's chat card.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-monster-hunter-design.md` (#2593, from the #2569 audit); builds on Hunt Prey (`scripts/targeted-feat-actions.mjs`, `scripts/npc-marked-target.mjs`) and #1874.

## Global Constraints

- Pins: feat `Monster Hunter` (`feats/class/ranger/level-1/monster-hunter.json`, no rule elements) `descriptionHash` `193eeaa221543a` (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints it in Task 1 Step 1; Master Monster Hunter `0644f7c30abd4b` and Legendary Monster Hunter `0cb0de576c9358` are read by slug only). A changed Monster Hunter text disables the entry and whispers the GM once. Effects: `Effect: Monster Hunter` (`feat-effects/effect-monster-hunter.json`: `TokenMark` slug `monster-hunter`, +1 circumstance `attack-roll` FlatModifier predicated `target:mark:monster-hunter`, `removeAfterRoll: "if-enabled"`, an `AdjustModifier` to 2 when the origin has the `legendary-monster-hunter` tag) and `Effect: Legendary Monster Hunter` (`effect-legendary-monster-hunter.json`: a toggleable `monster-hunter` roll option and +2). Legendary Monster Hunter the feat adds the tag `legendary-monster-hunter` to the Monster Hunter feat by `ItemAlteration`, so the pack effect upgrades itself; the module creates `Effect: Monster Hunter` only, and `Effect: Legendary Monster Hunter` only if the live gate shows the first does not upgrade.
- Trigger: a **critical success** on Recall Knowledge identifying the hunted prey (the target of the Ranger's current Hunt Prey). A later critical success against the same prey also counts. Master Monster Hunter (`feats/class/ranger/level-10/master-monster-hunter.json`) makes a success count too ("on a success as well as a critical success"): the spec does not model it; the plan reads the feat slug `master-monster-hunter` and counts `success` as well, flagged to the specifier as a spec gap (one extra branch, tested).
- Once per day per target creature: a record on the Ranger actor `flags.pf2e-dungeon-crawl.monsterHunter.<targetActorId> = <worldTime seconds>`; a new bonus within 86400 s of world time is refused (the check still rolls; no effect is created; the card says why). The target is keyed by its actor id.
- Receivers: the Ranger always; a player picks allies from a prompt of the combat's allied combatants; the AI gives it to every active (not defeated) ally on its side. The effect is created from the pack on each receiver with the Ranger as origin (so `parent:origin:item:tag:legendary-monster-hunter` resolves) and bound to the prey's token mark.
- Free action: the Recall Knowledge check spends no extra action; the player can decline it from the card.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2593, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat | `type: "feat"`, `rules: []` | `actor.itemTypes.feat`, slug `monster-hunter`; `actorFeatSlugs(actor)`; printed live in Task 1 Step 1 |
| Legendary tag | `ItemAlteration` adding `other-tags: legendary-monster-hunter` | `item.system.traits.otherTags` (an Array) on the prepared Monster Hunter feat; confirmed live (Task 1 Step 1) |
| Recall Knowledge result | n/a | `runRecallKnowledge(actor, target, { statistic })` returns `{ rolled, outcome }` with `outcome` a degree string (`criticalSuccess`...); a card's `flags.pf2e.context { type: "skill-check", options includes "action:recall-knowledge", outcome, target }` |
| Hunt Prey target | n/a | the `huntedPrey` mark/flag the Hunt Prey executor writes (`npc-marked-target.mjs`); the worker names the exact reader in Task 1 Step 1 |
| effect | `system.slug: "effect-monster-hunter"`, `TokenMark` rule | `actor.itemTypes.effect`; the mark binding checked live in Task 2 Step 1 (the mark's token uuid is set by the pack's rule element on creation, not by the module) |
| record | n/a | actor flag map keyed by actor id, plain numbers |

Type branches: critical success vs success vs lesser; Master Monster Hunter on and off; Legendary on and off; a second critical success inside and outside 24 h; a player's allies chosen vs the AI's all active allies; a defeated ally; a different prey. Each is in the tests, with live-shaped actors beside the pack shape.

## Review Focus

- A success, failure or critical failure (without Master Monster Hunter) creates nothing (Task 1).
- A second bonus against the same creature inside 24 h creates no effect and says so; a day later does (Task 1).
- The effect lands on the Ranger and exactly the told or active allies, +1 or +2, only against the prey (Task 2).
- The free check spends no action and a player can decline (Task 2).
- A drifted text disables the entry (Task 1).

## Planner findings

- Master Monster Hunter's text extends the trigger to a success; the spec leaves it out. The plan adds it (one branch) and asks the specifier to confirm.
- The pack effect carries its own `TokenMark` and the Legendary upgrade through the origin's tag, so the module creates the effect and sets the origin; it does not hand-build modifiers. Task 2 Step 1 checks the mark binds to the prey on creation.
- `runRecallKnowledge` is module-private; Task 1 exports it (no behaviour change) so the new file can call it, avoiding a copy.

---

### Task 1: Rules, record and the check

**Files:**
- Create: `scripts/monster-hunter.mjs` (`MONSTER_HUNTER = { slug: "monster-hunter", descriptionHash }`, `isMonsterHunter(item)`, `qualifies(outcome, { master })`, `usedToday(actor, targetActorId, worldTime)`, `recordUse(actor, targetActorId, worldTime)`, `chooseReceivers({ ranger, allies, picked, ai })`)
- Modify: `scripts/dungeon-combat.mjs` (export `runRecallKnowledge`)
- Test: `tests/monster-hunter.test.mjs` (new)

**Interfaces:**
- Produces: `qualifies("criticalSuccess" | "success" | ..., { master: boolean }) => boolean` (success counts only with Master Monster Hunter); `usedToday` true within 86400 s; `chooseReceivers` returns the Ranger plus the picked allies, or every non-defeated ally for the AI, never an enemy and never a defeated one.

- [x] **Step 1 (live gate, worker, read-only):** re-print the hash; print Renjiro's feat, the `otherTags` of the prepared feat with and without Legendary, a Hunt Prey result and the prey reader, and one Recall Knowledge result; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** the pin; `qualifies` for each degree with and without Master; `usedToday` at 0 s, 86399 s and 86400 s; `recordUse` keys by target actor id; `chooseReceivers` for a player pick, for the AI, with a defeated ally and an enemy in the list. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/monster-hunter.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2593): Monster Hunter rules and once-a-day record`.

---

### Task 2: The trigger, the effect, architecture and version

**Files:**
- Modify: `scripts/monster-hunter.mjs` (`resolveMonsterHunter(combat, ranger, prey, deps?)`: roll Recall Knowledge, test `qualifies`, test `usedToday`, create the pack effect on each receiver, write the record, post one card; `onHuntPreyCard(message, deps?)` for a player with a decline button; `onRecallKnowledgeCard(message)` for a later critical success on the same prey), `scripts/dungeon-combat.mjs` (call `resolveMonsterHunter` after a successful Hunt Prey in the executor ~29117 for an AI Ranger), `scripts/module.mjs` (register the card hooks), `lang/en.json`, `docs/architecture.md` (via `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/monster-hunter-resolve.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `resolveMonsterHunter(...) => { rolled, outcome, applied: [combatantId], blocked: "oncePerDay" | null }`; the effect is created from the pack UUID `Compendium.pf2e.feat-effects.Item.Effect: Monster Hunter` with the Ranger as origin.

- [x] **Step 1 (live gate, worker, read-only):** on a scratch scene create the pack effect on an ally with the Ranger as origin and confirm the `TokenMark` binds to the prey, the +1 applies to the next attack roll against it only and is removed after the roll, and that a Legendary-tagged Monster Hunter gives +2; confirm `runRecallKnowledge` can run inside the Hunt Prey action without spending an action; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** a critical success creates the effect on the Ranger and the chosen allies (AI: every active ally) with the Ranger as origin; a success, failure and critical failure create nothing (a success does with Master Monster Hunter); a second critical success the same day creates nothing and the card says so, one after 86400 s does; the Hunt Prey card offers the check and declining spends nothing and rolls nothing; no extra action is charged; a later Recall Knowledge critical success on the same prey counts; a different prey is a separate record. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/monster-hunter-resolve.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** then `npx vitest run tests/monster-hunter.test.mjs tests/monster-hunter-resolve.test.mjs tests/module-manifests.test.mjs` plus the Hunt Prey and Magus Analysis neighbours (`ls tests | grep -i "hunt-prey\|analysis\|recall"`). PASS; one full suite on the branch before the PR.
- [x] **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`. (skipped: the merge-time assign-version job (#2386) numbers it; architecture refreshed by update-architecture-docs)
- [x] **Step 7: Commit** `feat(#2593): Monster Hunter effect on a critical Recall Knowledge (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2593, stays open"). (committed locally; no push, PR or version per the dispatcher)

---

## Gate

- **Architecture impact:** a new `scripts/monster-hunter.mjs` importing from `dungeon-combat.mjs`; Task 2 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Renjiro uses Hunt Prey: the free Recall Knowledge rolls (declinable), a critical success gives him and the told allies the Monster Hunter bonus against the prey for their next attack, removed after it; a second critical success against the same creature the same day creates nothing; an AI Ranger gives it to every active ally.
- **Owner-review points:** (1) the per-target once-a-day record is on the Ranger; (2) Master Monster Hunter also counts a success (the spec leaves it out; the plan adds it); (3) the free check runs through `runRecallKnowledge`, confirmed live.
