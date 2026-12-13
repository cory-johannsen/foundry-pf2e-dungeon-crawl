# Catchy Slogan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Violent, Unruly, Rowdy or Murderous Crowd uses Catchy Slogan (1 action): every unfired hazard within 30 ft of it gets the pack's `Effect: Catchy Slogan` (+1 status bonus to attack and damage rolls) for 1 round on a world-time timer, and a trap that fires in that window rolls with the bonus.

**Architecture:** One hash-pinned entry in `data/npc-prose-abilities.json` with a new op `buffHazards`. A small module `scripts/hazard-buffs.mjs` finds the buffable hazards (unfired, a ready Strike, in the emanation), builds the effect with a world-time expiry, and sweeps expired ones on the GM client. Hazards take no turns, so the effect never expires by combat turn: its own world-time clock does.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-catchy-slogan-design.md`; builds on #1762, #1758 and `scripts/trap-combat.mjs`.

## Global Constraints

- Entry: one entry matching all four crowds (name `Catchy Slogan`, `descriptionHash` `17a47eefa66506`, cost 1; the Violent, Unruly, Rowdy and Murderous Crowd items carry the same text; `matchProseEntry` matches on name and hash, so one entry serves all four). A changed text drops it.
- The effect is the pack's `Effect: Catchy Slogan` (`Compendium.pf2e.bestiary-effects.Item.wFpKEx9KSjoVg9xq`, rules `FlatModifier` selector `["attack", "damage"]`, `status`, +1); never typed by hand. Radius 30 ft from the crowd; duration 6 seconds of world time.
- A hazard is buffable when it is a hazard actor with a token on the scene, has no `trapTriggered` or `trapDisabled` flag, and `classifyTrap(actor).strikeActionCount === 1` (see Planner findings).
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1966, stays open". Technology Control is #2340, not here.

## Live shape of the fields read

Checked from `scripts/trap-combat.mjs` and the system source; Task 1 Step 1 is the worker's live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| hazard strikes | a `melee` item in `items` | `hazardActor.system.actions`: a prepared Array of strike statistics, each with `type: "strike"`, `ready`, `variants[i].roll(...)` (`classifyTrap` reads it; the existing trap tests build this shape) |
| fired / disabled | n/a | `hazardActor.getFlag(MODULE_ID, "trapTriggered")` and `"trapDisabled"` (booleans; read `flags[MODULE_ID]` as a fallback for plain objects) |
| hazard token | n/a | `scene.tokens` collection (`.contents`); `token.actor.type === "hazard"`; `token.x`, `token.y`, `width`, `height` numbers in pixels / squares |
| effect duration | `system.duration { value: 1, unit: "rounds", expiry: "turn-start" }` | the same on the created Item; for a non-combatant hazard PF2e counts world time only if the effect has no initiative (Task 1 Step 1 checks), so the plan writes seconds explicitly |

Type branches: a strike trap has `strikeActionCount === 1`; a basic-save trap has `0` Strikes and `basicSaveActionCount >= 1`; both shapes appear in Tasks 1 and 2.

## Review Focus

- A trap outside 30 ft, an already fired or disabled one, and a basic-save trap get no effect and are not counted (Task 1).
- The entry is not offered when no buffable hazard is in the emanation or no opposing creature can reach one (Task 2).
- The effect is gone after 6 world-time seconds whether or not the trap fired, and a second use refreshes rather than stacks (Task 3).
- A trap that fires inside the window rolls its attack and damage with the +1 bonus (Task 3 gate).
- A text change drops the entry (Task 2); the audit shows the basic-save limit (Task 4).

## Planner findings

- **The bonus reaches strike traps only.** `triggerTrap` has two paths. A ready Strike goes through `strike.variants[0].roll(...)` and `rollStrikeDamage(strike, ...)`, both built from the actor's modifiers, so a `FlatModifier` on `attack` and `damage` applies. A basic-save trap (#839) rolls no attack (the DC is fixed in its text) and rolls damage with a bare `DamageRoll` from the parsed formula (`rollHazardDamage`, trap-combat.mjs:381), which ignores actor modifiers: the +1 would never apply. So the spec's owner-review point resolves per path: strike traps are buffed, basic-save traps are skipped and listed in the limitations. Extending `rollHazardDamage` to add the actor's damage modifiers would widen the ticket (owner-review point).
- **Hazards are not combatants,** so #1758's combat-based resolver cannot find them; `buffHazards` reads `scene.tokens` directly.
- **No existing world-time effect sweep for actors.** Zones sweep on `updateCombat`; effects on non-combatants have none. Task 3 adds a GM-side sweep on `updateWorldTime`, `updateCombat` and `deleteCombat`, beside `registerProseZoneHooks`.
- **"An enemy is close enough to trigger it"** is not defined in the spec; the plan reads it as an opposing combatant whose own land Speed in feet reaches the hazard's footprint (`footprintDistanceFeet` at most that Speed). Owner-review point.
- **Spec drift:** "found with `classifyTrap`" is used for the Strike count only; fired state is the two flags above.

---

### Task 1: Finding and buffing the hazards

**Files:**
- Create: `scripts/hazard-buffs.mjs`
- Test: `tests/hazard-buffs.test.mjs` (new)

**Interfaces:**
- Consumes: `classifyTrap` and `footprintDistanceFeet` (trap-combat / trap-mechanics).
- Produces: `buffableHazardsInEmanation(scene, sourceToken, feet, { gridDistance = scene.grid.distance, gridSize = scene.grid.size } = {}) => [{ token, actor }]` (hazard tokens within `feet` of the source token's footprint, unfired and enabled, with exactly one ready Strike); `hazardBuffSource(effectSource, { worldTime, seconds = 6, sourceActorUuid }) => object` (the pack effect's data with `system.duration = { value: seconds, unit: "seconds", expiry: null, sustained: false }`, `system.start.value = worldTime`, and `flags["pf2e-dungeon-crawl"].hazardBuff = { expiresAtWorldTime: worldTime + seconds }`, `_id` removed); `applyHazardBuff(hazard, source, { replaceExisting = true })` creates it, removing an existing `hazardBuff` effect of the same name first.

- [x] **Step 1 (live check, worker):** read-only: on a live hazard actor print `system.actions[0]` keys and whether an effect with `FlatModifier attack +1` changes `system.actions[0].variants[0]`'s modifiers (create a throwaway effect on a scratch hazard only with the owner's confirmation; otherwise read a hazard that already carries a modifier); record on the ticket. If the Strike statistic does not show the modifier, the entry stays off and the audit says why (the spec's rule).
- [x] **Step 2: Write the failing tests.** Hazards: a strike trap 25 ft away is returned, one at 35 ft is not, one with `trapTriggered` is not, one with `trapDisabled` is not, a basic-save trap (no Strike) is not, a non-hazard token is not; flags read through `getFlag` and through `flags` both work; `scene.tokens` as a collection and as an Array both work. `hazardBuffSource` sets the seconds duration, the start and the flag from a fixture of the real pack effect (`wFpKEx9KSjoVg9xq`'s rules unchanged); `applyHazardBuff` removes a prior `hazardBuff` effect before creating (one effect after two uses).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/hazard-buffs.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1966): find and buff hazards in an emanation`.

---

### Task 2: The entry and the op

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_OPS`, `validateStep` for `buffHazards`), `scripts/npc-prose-execute.mjs` (`runStep` case), `scripts/npc-prose-abilities.mjs` (offer gate), `scripts/dungeon-combat.mjs` (`proseDeps`: `buffableHazardsNear`, `applyHazardBuff`, `opposingCanReach`), `data/npc-prose-abilities.json` (entry `catchy-slogan|crowd`)
- Test: `tests/npc-prose-catchy-slogan.test.mjs` (new), `tests/npc-prose-table.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: step `{ op: "buffHazards", radiusFeet: 30, effect: "Compendium.pf2e.bestiary-effects.Item.wFpKEx9KSjoVg9xq", seconds: 6 }`; entry `{ key: "catchy-slogan|crowd", name: "Catchy Slogan", source: "pathfinder-bestiary-3", cost: 1, requirements: [], steps: [that step], limitations: ["basic-save traps (no Strike) are not buffed: their damage roll ignores actor modifiers", "hazards that have already fired or been disabled are skipped"], summary, reviewer, fixture: { name: "Catchy Slogan", cost: 1, descriptionHash: "17a47eefa66506" } }` (the worker reads the real book slug from the crowd items); offered only when `deps.buffableHazardsNear(combatant, 30)` is non-empty and `deps.opposingCanReach(combat, combatant, hazards)` (an opposing combatant whose land Speed reaches a listed hazard) is true; execution applies the effect to each hazard, reports `applied: ["buffed N hazards"]`, and aborts the action unspent when the live re-read finds none.

- [x] **Step 1: Write the failing tests.** Offered with one buffable hazard in 30 ft and a party member who can walk to it; not offered with no hazard, only a fired/disabled/basic-save one, a hazard at 35 ft, or no opposing creature able to reach it; execution gives each in-range hazard exactly one effect and none to a hazard outside; a failing creation on one hazard never stops the others and adds a GM note; the four crowd items (same hash, four names of actor) all match the one entry; a drifted text drops it. Live-shape cases: hazard `system.actions` as a prepared Array.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-prose-catchy-slogan.test.mjs tests/npc-prose-table.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS, plus `npx vitest run tests/npc-prose-abilities.test.mjs` (`ls tests | grep npc-prose-abilities`).
- [x] **Step 5: Commit** `feat(#1966): Catchy Slogan entry`.

---

### Task 3: Expiry and the trap window

**Files:**
- Modify: `scripts/hazard-buffs.mjs` (`sweepExpiredHazardBuffs`), `scripts/module.mjs` (hooks `updateWorldTime`, `updateCombat`, `deleteCombat`, GM only)
- Test: `tests/hazard-buffs.test.mjs`, `tests/trap-combat-hazard-buff.test.mjs` (new)

**Interfaces:**
- Produces: `sweepExpiredHazardBuffs(scene, worldTime = game.time.worldTime) => Promise<number>` (deletes every effect on a hazard token's actor whose `flags[MODULE_ID].hazardBuff.expiresAtWorldTime <= worldTime`; never throws; returns the count); registered once by `registerHazardBuffHooks(Hooks, isActiveGM)`.

- [x] **Step 1: Write the failing tests.** The sweep removes an expired effect and leaves an unexpired one and effects with no `hazardBuff` flag; after 6 seconds of world time the effect is gone whether or not `trapTriggered` was set; combat end removes any left. A trap that fires inside the window (`triggerTrap` with a stub Strike statistic whose modifiers include the effect's FlatModifier, using the existing `trap-combat` test stubs) passes the status bonus into the roll and the damage call; the same trap after the sweep does not.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/hazard-buffs.test.mjs tests/trap-combat-hazard-buff.test.mjs` FAIL.
- [x] **Step 3: Implement** the sweep and the hooks.
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/trap-combat-basic-save-trigger.test.mjs`. PASS.
- [x] **Step 5 (live gate, worker):** with a real crowd, a real strike trap and the owner's confirmation for any Foundry write: use Catchy Slogan, fire the trap, and confirm the card shows the +1 status modifier on the attack and the damage; record on the ticket. If it does not, the entry is switched off and the audit says why.
- [x] **Step 6: Commit** `feat(#1966): world-time expiry for hazard buffs`.

---

### Task 4: The audit and the version bump

**Files:**
- Modify: the audit fixture that lists the crowds' Catchy Slogan (`grep -ln "Catchy Slogan" tests/fixtures/*.json`) and its count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the four crowd rows to offered, with the basic-save limit in the note, and changes nothing else.
- [x] **Step 2: Update the count constants.**
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/hazard-buffs.test.mjs tests/npc-prose-catchy-slogan.test.mjs tests/trap-combat-hazard-buff.test.mjs tests/npc-prose-table.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1966): Catchy Slogan audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1966, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file, `scripts/hazard-buffs.mjs`, imported by `npc-prose-execute.mjs`, `dungeon-combat.mjs` and `module.mjs`: run `update-architecture-docs` in the same PR (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a crowd uses Catchy Slogan beside a strike trap; the trap fires with the +1 shown on the attack and damage cards; the effect is gone after 6 seconds.
- **Owner review points:** (1) basic-save traps are not buffed (their damage roll bypasses actor modifiers; extending `rollHazardDamage` would widen the ticket); (2) "an enemy can trigger it" is read as an opposing creature whose land Speed reaches the hazard; (3) the effect expires on world time through the module's own sweep, not PF2e's combat expiry; (4) the live gates in Tasks 1 and 3 switch the entry off if the bonus does not reach the roll.
