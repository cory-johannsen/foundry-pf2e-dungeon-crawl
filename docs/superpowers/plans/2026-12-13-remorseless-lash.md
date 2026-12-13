# Remorseless Lash Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hit or critical hit with a melee weapon Strike by an actor with Remorseless Lash against a Frightened enemy stops that enemy's frightened value dropping below 1 until the start of the Lash user's next turn.

**Architecture:** A second marker kind beside Antagonize's (`flags.pf2e-dungeon-crawl.remorselessLash.<lashCombatantId>`), read by an extended `frightenedFloorFor` (`scripts/antagonize.mjs`), so the existing end-of-turn decay (`decayFrightenedAtEndOfTurn`, `dungeon-combat.mjs` ~24195) honours it with no change. A chat-card hook records it; a sweep beside `sweepAntagonizeFloors` removes it at the start of the Lash user's next turn.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-remorseless-lash-design.md` (#2591, from the #2569 audit); builds on #920 (`scripts/antagonize.mjs`) and `scripts/force-hostility.mjs`.

## Global Constraints

- Pin: feat `Remorseless Lash` (`feats/ancestry/hobgoblin/level-1/remorseless-lash.json`, trait hobgoblin, level 1; its one rule element is a `Note` with predicate `target:condition:frightened` and `item:melee` on `strike-attack-roll`) `descriptionHash` `1173ef5380b0e6` (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints it in Task 1 Step 1). A changed text disables the rider and whispers the GM once. Lookup by the per-feat-item flag (an ancestry feat; the character gets it by Adopted Ancestry too, so never key on ancestry).
- Trigger: an attack-roll card (`flags.pf2e.context.type === "attack-roll"`) whose outcome is `success` or `criticalSuccess`, a **melee weapon** Strike (`context.options` includes `item:melee`, not a spell attack), by an actor with the feat, against a **hostile** (`areHostile`, `scripts/force-hostility.mjs`) combatant that currently has the Frightened condition. Ranged, spell attacks, misses, allies and non-frightened targets do nothing.
- Marker: `{ lashUuid, sinceRound, sinceTurn }`, keyed by the Lash user's combatant id (a repeat hit restarts it). The floor is `max(antagonizeFloor, lashFloor)`, each 1, so `frightenedFloorFor` returns 1 while either map is non-empty. Antagonize's own map, hostile-action rule and sensing rule are untouched; the Lash marker has **no** hostile-action or sensing condition.
- Expiry: removed at the start of the Lash user's next turn (the turn the combat tracker moves to that combatant after the marker was written), when the target is no longer Frightened, defeated, or the Lash user is gone. A short whisper names the reason, as Antagonize's does.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2591, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat | `type: "feat"`, `system.traits.value: ["hobgoblin"]`, `rules: [Note]` | prepared item on `actor.itemTypes.feat`, slug `remorseless-lash`; read with `actorFeatSlugs(actor)` (the helper Antagonize uses); printed live in Task 1 Step 1 |
| attack card | n/a | `message.flags.pf2e.context { type: "attack-roll", outcome, options: [... "item:melee" ...], target: { token: "<uuid>" } }`, `message.speaker.token`; printed live from a real melee hit in Step 1 (the owner-review point on outcome) |
| target frightened | condition item | `actor.getCondition("frightened")` (prepared; `.value`), as `decayFrightenedAtEndOfTurn` reads it |
| marker | n/a | actor flag map under `flags.pf2e-dungeon-crawl.remorselessLash`; a plain object keyed by combatant id (like `readAntagonizeMap`) |
| turn position | n/a | `combat.round`, `combat.turn`, `combat.combatant?.id` at turn change |

Type branches: hit vs critical hit vs miss; melee vs ranged vs spell attack; enemy vs ally; frightened vs not; a repeat hit; both Antagonize and Lash markers present. Each is in the tests, with live-shaped card flags beside the pack shape.

## Review Focus

- A miss, a ranged or spell attack, an ally target or a non-frightened target places no marker (Task 1).
- At the end of the target's turn frightened stays at 1 until the start of the Lash user's next turn, then decays normally (Task 2).
- Antagonize's floor works unchanged alongside, and the larger holds (Task 2).
- A drifted text disables the rider (Task 1).

## Planner findings

- `frightenedFloorFor(actor)` is the only reader the end-of-turn decay uses, so extending it covers the decay with no edit to `decayFrightenedAtEndOfTurn`; Task 2 pins that with a test over the real decay function.
- Both a player's sheet Strike and an AI Strike (`variant.roll` with `createMessage`) post an attack-roll card, so one active-GM `createChatMessage` hook covers both; the worker confirms an AI melee card reaches it in Task 1 Step 1 and, if not, adds a call at the strike executors (`rollAndApplyStrike` and `rollAndApplyStrikeAtVariant`).
- The sweep runs from the same place as `sweepAntagonizeFloors` (`module.mjs` ~1334, the turn-change handler), so the expiry sees every turn change.

---

### Task 1: The marker and the trigger

**Files:**
- Create: `scripts/remorseless-lash.mjs` (`REMORSELESS_LASH = { slug: "remorseless-lash", descriptionHash: "1173ef5380b0e6" }`, `isRemorselessLash(item)`, `readLashMap(actor)`, `lashTriggers(context, { hasFeat, targetFrightened, hostile }) => boolean`)
- Modify: `scripts/dungeon-combat.mjs` (`recordRemorselessLash(lash, target)`, `handleStrikeForRemorselessLash(message)`), `scripts/module.mjs` (register the hook beside `handleDemoralizeForAntagonize`, ~1678)
- Test: `tests/remorseless-lash.test.mjs` (new)

**Interfaces:**
- Produces: `lashTriggers` true only for `attack-roll`, outcome success or critical success, `item:melee` in options, the feat held, a frightened hostile target; `recordRemorselessLash(lash, target)` writes `remorselessLash.<lash.id> = { lashUuid, sinceRound, sinceTurn }` (a repeat restarts it) and whispers once; `handleStrikeForRemorselessLash(message)` (active GM only, never throws).

- [ ] **Step 1 (live gate, worker, read-only):** re-print the hash; print Griffith VanMercer's feat, a real melee hit's `context` (options include `item:melee`? target uuid shape), and an AI melee Strike's card to confirm it reaches the hook; record on the ticket.
- [ ] **Step 2: Write the failing tests:** the feat text pin; `lashTriggers` for each branch (hit, critical hit, miss, ranged, spell attack, ally, not frightened, no feat); `recordRemorselessLash` writes the keyed entry and a repeat overwrites it; the handler ignores a non-active-GM client and a card with no target. Fixtures carry live card flags beside the pack shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/remorseless-lash.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2591): Remorseless Lash marker and trigger`.

---

### Task 2: The floor and the expiry, architecture and version

**Files:**
- Modify: `scripts/antagonize.mjs` (`frightenedFloorFor` also reads `flags.pf2e-dungeon-crawl.remorselessLash`), `scripts/dungeon-combat.mjs` (`sweepRemorselessLash(combat)`: removes entries at the start of the Lash user's next turn, on a defeated or no-longer-frightened target and a gone Lash user, each with a whisper), `scripts/module.mjs` (call the sweep beside `sweepAntagonizeFloors`), `docs/architecture.md` (via `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/remorseless-lash-floor.test.mjs` (new), `tests/antagonize.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `frightenedFloorFor(actor)` returns 1 while the Antagonize map or the Lash map is non-empty, else 0; `sweepRemorselessLash(combat)` (active GM only, never throws).

- [ ] **Step 1: Write the failing tests:** `frightenedFloorFor` is 1 with only a Lash entry, 1 with only an Antagonize entry, 1 with both, 0 with neither (the existing Antagonize tests still pass unchanged); the real `decayFrightenedAtEndOfTurn` leaves Frightened at 1 with a Lash entry and decays a Frightened 2 to 1 only; the sweep keeps the entry through other creatures' turns, removes it when the combat reaches the Lash user's turn, and also when the target is defeated or no longer Frightened; removing a Lash entry leaves an Antagonize entry alone (and the reverse). Fixtures use live shapes.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/remorseless-lash-floor.test.mjs tests/antagonize.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** then `npx vitest run tests/remorseless-lash.test.mjs tests/remorseless-lash-floor.test.mjs tests/antagonize.test.mjs tests/module-manifests.test.mjs` plus the frightened-decay neighbours (`ls tests | grep -i "frightened\|decay"`). PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`.
- [ ] **Step 6: Commit** `feat(#2591): Remorseless Lash floor and expiry (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2591, stays open").

---

## Gate

- **Architecture impact:** a new `scripts/remorseless-lash.mjs` and an edit to `antagonize.mjs`; Task 2 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Griffith VanMercer hits a Frightened 2 enemy with a melee Strike: at the end of its turn it drops to 1 and stays there through its next turn end until his next turn starts, then drops to 0 normally; a miss, a ranged shot or an ally does nothing; with Antagonize also active the floor holds.
- **Owner-review points:** (1) the end-of-turn decay reads the second marker only through `frightenedFloorFor` (Task 2 pins it); (2) the Strike's success is read from the attack card's outcome, so a reroll or a GM-adjusted card is judged as posted.
