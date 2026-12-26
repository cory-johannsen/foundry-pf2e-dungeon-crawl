# Player Instant Backup via a "Firearm misfired" Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player Gunslinger with Instant Backup gets a "Firearm misfired" button on their firearm Strike card; clicking it declares the misfire, jams the firearm and offers the existing Instant Backup reaction (Use/Decline card to the owner).

**Architecture:** A new leaf `scripts/player-misfire-button.mjs` (following the hazard-flood / hazard-channels GM-card button pattern, `data-pf2edc-*`) adds the button in a `renderChatMessageHTML` hook registered through `safeRegister` in `module.mjs` and, on click, calls the existing `applyMisfire` (injected by `module.mjs`; the leaf imports no combat core, #2388). No new swap routine, rule or reaction definition.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-player-instant-backup-design.md` (Refs #2734, #2290, #1876, #1386).

**Depends on:** nothing unmerged (#2290 `instant-backup.mjs` and #1876 `applyMisfire` are on `main`).

## Global Constraints

- **Rules text (pf2e 8.7.2, Gunslinger level 4, reaction):** "Trigger: your attack with a firearm misfires. … Release the misfired weapon and Interact to draw a different weapon that requires the same number of hands or fewer."
- **Show the button only when** a module combat is running, the roller is a character with the reviewed Instant Backup feat (`INSTANT_BACKUP_ID = "instant-backup"`, `instant-backup.mjs:19`; matched the way `offerInstantBackup` finds it, `reactionItemsFor`) and the weapon is a firearm the character holds; the roller's owners and the GM see it; never on a melee card, another creature's card, or without the feat.
- **Click:** the player's feats define when a shot misfires, so the click declares it: it calls `applyMisfire(combat, combatant, weapon)`. **Found in the code:** `applyMisfire` (`combat-leaves.mjs:4312`) ALREADY calls `offerInstantBackup` itself after setting the jam flag, so the button calls `applyMisfire` ONLY; calling `offerInstantBackup` again (as the spec's wording reads) would offer the reaction twice. The reactor is a player, so `resolveReactions` sends the #1386 Use/Decline card to its owner; the swap, the reaction-spent mark and the card line are existing code.
- **Guards:** one-shot per card (disabled after use, stored on a flag on the message); refused when the reaction is already spent or the weapon already jammed; a no-op when `misfireOutcome()` is unpinned; with no backup carried the button still jams the firearm but offers no reaction. The click runs on the GM client (a socket or the active-GM path) if the clicking user cannot write the weapon flag; Task 1 confirms which client writes.
- **Module-load rule:** the hook is registered via `safeRegister`, no `game` or socket read at load.
- **Flagged for the owner:** only a Gunslinger with Instant Backup gets the button; a misfire without the feat is still handled by hand.
- **Left out:** automatic misfire detection for players and player jam clearing. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Strike roll message | a ChatMessage with `flags.pf2e.context` (`type: "attack-roll"`, `options`, `outcome`/`degree`) and `flags.pf2e.origin` (actor uuid, item) | Task 1 |
| weapon | the character's weapon item, `system.traits.value` includes `fire...` (firearm: group/trait `firearm` / `group: firearm`), `system.equipped.carryType` | pf2e 8.7.2 |
| jam flag | `weapon.flags[MODULE_ID].jammed` (`JAMMED_FLAG`) | combat-leaves.mjs:4316 |
| owner | `message.author` / actor `ownership` | Task 1 |

## Review Focus

- The button appears on a firearm Strike card of a feat-holding character and not on a melee card, another creature's card, or without the feat.
- Click jams the firearm and posts exactly ONE Use/Decline card to the owner; Use swaps the weapons and spends the reaction; Decline leaves the jam and the reaction unspent.
- A second click does nothing; with no backup the click only jams.
- Player (owner) clicks reach the same result as a GM click.

## File Structure

- Create `scripts/player-misfire-button.mjs`, `tests/player-misfire-button.test.mjs`.
- Modify `scripts/module.mjs` (import, `safeRegister` line, the `applyMisfire` dep), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Read the message shape and the client path

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read the pf2e 8.7.2 attack-roll ChatMessage for a character's firearm Strike (the `pf2e.context` flag: type, the weapon item uuid or id, degree) and how to find the weapon and the combatant from it; read the `hazard-channels-button.mjs` pattern for the delegated click and its one-shot flag. Confirm `renderChatMessageHTML` runs on each client so the owner sees the button, and which client performs the weapon `setFlag` (a player may not own the weapon item: if not writable by the clicker, route through the active GM with the existing socket/`isActiveGm` helper the other cards use). Ops-verifier read-only: one scratch Gunslinger's firearm Strike message.

### Task 2: The leaf, the hook and the click

**Files:** Create `scripts/player-misfire-button.mjs`; Modify `scripts/module.mjs`; Test `tests/player-misfire-button.test.mjs`.

**Interfaces:**
- Produces: `shouldOfferMisfireButton(message, deps): boolean`; `bindMisfireButton(message, html, deps): void`; `onMisfireClick(message, deps): Promise<{ done, reason }>`.

- [ ] **Step 1: Write the failing tests** (an unlinked Gunslinger character with a firearm, a second weapon and the real feat item, live-shaped message flags): the button appears on a firearm Strike card and not on a melee card, another creature's card, or without the feat; clicking jams the firearm and posts ONE Use/Decline card to the owner (assert `applyMisfire` is called once and `offerInstantBackup` is not called by the leaf); Use swaps the weapons and spends the reaction; Decline leaves the jam and the reaction unspent; a second click does nothing; with no backup the click jams and offers no reaction; a spent reaction or an already jammed weapon refuses; an unpinned `misfireOutcome()` is a no-op.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/player-misfire-button.test.mjs tests/instant-backup*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (pure predicate plus the DOM binder, with `applyMisfire` and the combat lookup injected) and the `module.mjs` registration with the injected dep.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `player-misfire-button.mjs` imported by `module.mjs`, the #2290 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Gunslinger (with Instant Backup and a second weapon) rolls a firearm Strike in a scratch combat; the button shows for the owner; clicking it jams the gun and the owner gets one Use/Decline card; Use swaps; no button on a melee Strike.
- [ ] **Step 7: Commit** `git commit -m "feat(#2734): a Firearm misfired button for player Instant Backup"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the button and its visibility rules (Task 2); the click through `applyMisfire` (Task 2); the guards (Task 2); no second path (Task 2 test); the flagged feat-only scope; Task 1's message-shape and client-path reads; the six spec tests (Task 2).
- Found beyond the spec: `applyMisfire` already calls `offerInstantBackup`, so the spec's "call applyMisfire and then offerInstantBackup" would double-offer; the plan calls `applyMisfire` only and tests it.
- Left to code reads at implementation: the Strike message fields and which client writes the jam flag (Task 1).
- Types: `shouldOfferMisfireButton`, `bindMisfireButton`, `onMisfireClick` are named the same in every task.
