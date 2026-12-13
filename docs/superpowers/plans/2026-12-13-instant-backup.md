# Instant Backup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a Gunslinger's firearm attack misfires, Instant Backup (level 4 reaction) releases the jammed firearm into the inventory and draws a different carried weapon that needs the same number of hands or fewer, best loaded firearm or crossbow first, then best melee weapon.

**Architecture:** One registry row in `scripts/npc-reactions.mjs` (name plus description-hash pin, `characterDerived`, new trigger `misfired`); the trigger fires from inside `applyMisfire` (`dungeon-combat.mjs` ~31123), the single place the misfire rule is applied, so every present and future misfire caller (#1876's feats, #2285's Smoke Curtain and Alchemical Shot) gets it; a pure chooser `chooseBackupWeapon(...)` in `scripts/firearm-state.mjs`; and a new small swap step in `dungeon-combat.mjs` (the module has none).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-instant-backup-design.md`; builds on #1876 (`MISFIRE_RULE`, `misfireOutcome`, `JAMMED_FLAG`, `isJammed`, `applyMisfire`), the reaction framework (`resolveReactions`, #1386's Use/Decline card) and the `descriptionHash` row pin (added by the #2288 plan, `docs/superpowers/plans/2026-12-13-gunslinger-ally-reactions.md`, Task 1; this plan adds it identically if #2288 has not landed).

## Global Constraints

- **Pin:** the row matches the name **and** the description hash of `feats/class/gunslinger/level-4/instant-backup.json` (`dC14a0DZqDBA9B8g`): `descriptionHash` `17cb8bc41fbe24` (the module's function on the 8.7.2 pack text; the worker re-prints it). `actionType` **reaction**, trait gunslinger, level 4, no frequency. Trigger text: "Your attack with a firearm misfires." A changed text disables the row.
- **The row:** `{ id: "instant-backup", label: "Instant Backup", match: /^Instant Backup\b/i, descriptionHash: "17cb8bc41fbe24", triggers: ["misfired"], kind: "weaponSwap", characterDerived: true, priority: 6, policy: (ctx) => ctx.backupId != null }`; a new trigger `"misfired"` joins `REACTION_TRIGGERS` (documented in the trigger list comment: the reactor's own firearm attack misfired, the misfire rule applied).
- **The trigger point:** `applyMisfire(combat, combatant, weapon)` (the only `applyMisfire` call today is `executeMisfireFeat` ~31269; #2285 adds more) sets the jam flag and returns `{ text }`; after the flag is set, a new `offerInstantBackup(combat, combatant, weapon)` is called, returning an extra text appended to the returned `text` ("... released the <weapon> and drew the <backup>") when it ran. **The misfire is not prevented:** the weapon still jams and the caller still makes the attack a critical failure (unchanged). `applyMisfire` never throws from the offer (try/catch; a failed reaction logs and the jam stands).
- **Gates for the offer:** the combatant is a `character` actor holding the row (`reactionItemsFor`), reaction free (`getReactionUsed`), and `chooseBackupWeapon` returns a weapon. AI-controlled: the policy decides ("whenever a misfire jams a firearm, the reaction is free and a backup exists"); a **player** Gunslinger gets #1386's Use/Decline card through `resolveReactions` like the other character reactions; Task 1 Step 1 confirms how a player's reaction is offered outside the save/attack intercepts (the same `resolveReactions` path the Reactive Strike offers use).
- **The backup rule (spec's call, owner-review point):** `chooseBackupWeapon(actor, released) => weapon | null` (pure, `scripts/firearm-state.mjs`): candidates are the actor's `weapon` items that are **not** the released weapon, **not** held, **not** dropped (`system.equipped.carryType` `worn` or `stowed`), not `isJammed`, not broken (`firearmFunctional` for firearms), and with `handsOf(candidate) <= handsOf(released)` (a weapon needing more hands is refused). Order: (1) a loaded firearm or crossbow (`isRangedFirearm`/crossbow group, `ammoLoaded`), best by damage; (2) the best melee weapon by damage; ties by first. No candidate: the row is not offered. "Best by damage" = `dice * die` of `system.damage` (`damage.dice` Number, `damage.die` "d6" parsed), ties by the higher die then first.
- **The swap (new; no existing step, the planner searched `dungeon-combat.mjs` and `firearm-state.mjs` for a draw, equip or wield function):** `swapWeapons(actor, released, backup) => Promise<boolean>`: two item updates in order: the released weapon `system.equipped { carryType: "worn", handsHeld: 0 }` (still in the inventory, **not dropped on the map**, jam flag untouched; Task 1 Step 1 confirms the carry type PF2e accepts for a released one-handed weapon, `stowed` needs a container) and then the backup `system.equipped { carryType: "held", handsHeld: handsOf(backup) }`. A failed first update leaves everything unchanged (returns false, the reaction is not spent); a failed second update restores the released weapon's held state. The reaction is spent only when both succeed (`markReactionUsed`).
- **Left out:** drawing from a container (stowed with a `containerId`), a backup the Gunslinger must reload.
- The card: the misfire, the weapon released and the weapon drawn.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2290, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "reaction"`, trait gunslinger | prepared feat item; hash of `system.description.value` |
| carried weapons | weapon items with `system.equipped { carryType, handsHeld }`, `system.usage.value` (`held-in-one-hand`, `held-in-two-hands`) | prepared weapon items; `handsHeldOf(item)` reads `handsHeld` or the nested `equipped`; `handsOf(weapon)` reads `usage.value` |
| jam | n/a | module flag `jammed` on the weapon (`isJammed`), set by `applyMisfire` |
| damage | `system.damage { dice, die, damageType }` | prepared Number `dice` and string `die` |
| loaded | n/a | `ammoLoaded(weapon)` as the other Gunslinger code reads it |
| reaction used | n/a | `getReactionUsed(combat, combatantId, round)` / `markReactionUsed` |

Type branches: one-handed vs two-handed released weapon; backup needing fewer, equal and more hands; a loaded firearm vs crossbow vs melee backup; a jammed or broken candidate; a dropped candidate; no candidate; an AI vs player reactor. Each is in the tests, with live-shaped items (nested `system.equipped`, flags) beside plain values.

## Review Focus

- The jammed firearm is released into the inventory (not dropped on the map) and stays jammed (Task 1).
- The drawn weapon needs no more hands than the released one and is the best loaded firearm or crossbow, else the best melee weapon (Task 1).
- With no eligible backup the reaction is not offered and nothing changes (Task 1).
- The misfire still happens: the caller's outcome is unchanged (Task 1).
- A failed swap leaves the weapons as they were and does not spend the reaction (Task 1).

## Planner findings

- **There is no weapon-swap step to reuse** (the spec asked the plan to confirm): the plan adds `swapWeapons`, two item updates.
- **`applyMisfire` is the single trigger point:** it is the only place the rule is applied, so #2285's new misfires get the offer with no extra work.
- **The row needs `characterDerived: true`** for a character reactor (the #2289 finding, same collector family).
- **The backup rule is the spec's call:** loaded ranged first, then best melee, never more hands.

---

### Task 1: The row, the chooser, the swap and the trigger

**Files:**
- Modify: `scripts/npc-reactions.mjs` (the row, the `misfired` trigger, the `descriptionHash` check if #2288 has not added it), `scripts/firearm-state.mjs` (`chooseBackupWeapon`), `scripts/dungeon-combat.mjs` (`swapWeapons`, `offerInstantBackup`, the call in `applyMisfire`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/npc-reactions.test.mjs`, `tests/firearm-state.test.mjs`, `tests/dungeon-combat-instant-backup.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: the row above; `chooseBackupWeapon(actor, released) => weapon | null`; `swapWeapons(actor, released, backup) => Promise<boolean>`; `offerInstantBackup(combat, combatant, weapon) => Promise<string | null>` (the card line, null when no reaction ran; never throws).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** re-print the description hash; on the live world print a Gunslinger's carried weapons (`system.equipped`, `usage.value`, `damage`), a jammed pistol's flag, and the `carryType` PF2e accepts for a released weapon (`worn` vs `stowed`; the system's `equipped` schema); confirm how a player Gunslinger's non-save reaction is offered; record on the ticket.
- [x] **Step 2: Write the failing tests:** the row matches name and hash and a drifted text disables it and no other row newly matches; `misfired` is a known trigger; `chooseBackupWeapon` prefers a loaded firearm over a melee weapon, picks the best melee by damage otherwise, refuses a two-handed backup for a one-handed released weapon, accepts equal and fewer hands, skips a jammed, broken, held or dropped candidate and returns `null` with none; `swapWeapons` releases the jammed weapon to `worn` with `handsHeld` 0 and keeps its jam flag, draws the backup as `held` with its hands, restores the released weapon when the draw update fails, and changes nothing when the first update fails; `applyMisfire` still sets the jam flag and returns the same outcome text, with the backup line appended when the reaction ran; the reaction is spent once and not at all when the swap fails or the reaction is already used; a non-Gunslinger, a feat-less actor and a spent reaction see no offer; a player Gunslinger goes through the Use/Decline card and a decline leaves the weapons unchanged. Fixtures use live-shaped items.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-reactions.test.mjs tests/firearm-state.test.mjs tests/dungeon-combat-instant-backup.test.mjs` FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file; confirm with `git diff --stat`).
- [x] **Step 5: Run to verify they pass, then the neighbours** (the misfire feat tests, `tests/dungeon-combat-misfire*.test.mjs` or the real names; the Hit the Dirt! and Deflecting Shot tests). PASS.
- [x] (skipped: versions are assigned at merge) **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs` plus the files above; PASS; one full suite on the branch before the PR.
- [x] (committed on the branch; the PR is left to the dispatcher) **Step 7: Commit** `feat(#2290): Instant Backup (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2290, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Step 4 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger with a pistol, a loaded crossbow or second pistol and a sword in the pack uses a misfire feat and misfires: the pistol is released (still in the inventory, still jammed, not on the map), the best backup is wielded, the reaction is spent, and the attack is still a critical failure; with only a two-handed backup for a one-handed pistol nothing is drawn; a player Gunslinger gets the Use/Decline card.
- **Owner-review points:** (1) the backup choice rule (loaded ranged first, then best melee, never more hands) is the spec's call; (2) the module had no weapon-swap step, so the plan adds a two-update one; (3) the released weapon is set `worn` (not dropped) and a stowed-in-container draw is left out.
