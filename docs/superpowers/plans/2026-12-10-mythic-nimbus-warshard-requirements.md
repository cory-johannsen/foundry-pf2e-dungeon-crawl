# Nimbus and Warshard Requirements for Five Mythic Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Teach the Requirements grammar the clauses that keep five mythic feats (Army of One, Shining Glory, Athlete's Ally, Throw and Catch, Writhing Runelord Weapon) out of the audit's "requirement outside the closed set" bucket, without enabling any of them before the owner approves.

**Architecture:** Four new predicates evaluated in `npcSelfRequirementHolds` (`scripts/dungeon-combat.mjs`, sheet-derived like `wieldingRanged`): `nimbusActive`, `wieldingWarshardWeapon`, `wieldingMeleeWarshardWeapon`, `wieldingWeaponGroup`. Their clause text is parsed in `scripts/marked-target-requirements.mjs`. The warshard weapon is a module flag on the weapon item, set by a new GM Token HUD action in a new `scripts/warshard-weapon.mjs` (pure rules plus the Foundry glue, like `scripts/ostovite-chariot.mjs`'s HUD entry). The audit fixture is regenerated and the last task posts the five rows for owner approval. `ARCHETYPE_MYTHIC_ALLOWLIST` stays empty: parsing a requirement does not offer a feat.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-mythic-nimbus-warshard-requirements-design.md` (#1858; follow-up from #1117, #1118)

## Global Constraints

- Exact Requirement texts (from `tests/fixtures/archetype-mythic-feat-audit.json`): "Your nimbus is active." (Army of One, Shining Glory); "You're wielding your warshard weapon." (Athlete's Ally); "You are wielding a melee warshard weapon." (Throw and Catch); "You are wielding a polearm or spear." (Writhing Runelord Weapon). Each clause maps to exactly one predicate, with the usual exact-text pinning; wording drift is rejected, not guessed.
- `nimbusActive`: the roll option `ascended-celestial-nimbus` is on in the actor's `rollOptions` (the worker confirms the domain, expected `all`, against a real Ascended Celestial Dedication actor); disabled while `self:effect:channel-divine-spark` is present, which the toggle's own predicate already handles, so a disabled or missing option is false. Closed-world.
- Warshard weapon: a wielded weapon (`wieldedWeapons(actor)` from `scripts/firearm-state.mjs`) whose item carries the module flag `warshardWeapon: true`; the melee variant also needs `!isRanged`. Only one weapon is flagged at a time.
- Choosing: GM Token HUD action "Set warshard weapon", offered only to actors with the Warshard Warrior Dedication feat; it flags the chosen weapon and clears the flag on the actor's other weapons. An AI-controlled character with the Dedication and no flagged weapon defaults to its primary wielded weapon at expert proficiency or better; the default is recorded as `warshardWeapon: "default"` (a flag value distinct from a GM choice) and a GM choice overrides it and is never overwritten by the default.
- `wieldingWeaponGroup` reads the wielded weapon's `system.group` against `["polearm", "spear"]`; the worker confirms the slugs against real items.
- No feat is enabled: `ARCHETYPE_MYTHIC_ALLOWLIST` and `MYTHIC_FEAT_META` are not edited in this plan. The last task posts the five rows and waits for the owner.
- Out of scope: the other 51 point-spending rows (#1118) and the 42 `mythicPointExcluded` rows.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/warshard-weapon.mjs`, so Task 4 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Where each predicate lives.** Spec says nimbus is sheet-derived (`npcSelfRequirementHolds`); the warshard and group predicates are too (they read items), so none goes in `STATEFUL_PREDICATE_TYPES` (those read tracked `ctx` state). The firearm predicates in `feat-requirement-predicates.mjs` read `ctx.firearms`; these do not.
- **Why the allowlist stays empty:** the allowlist is the owner-approval gate (`feat-action-allowlist.mjs` header). The audit now classifying these rows `parses` or `partial` is the evidence the owner reviews; offering is a later one-line allowlist change plus `MYTHIC_FEAT_META` for the spenders (Army of One spends 1 point per the fixture).
- **Default marking:** a flag value of `"default"` versus `true` lets the default be recomputed (weapon swapped) without overriding a GM choice. The default is applied lazily when the predicate is evaluated for an AI-controlled character, not written to the item, so a sheet change never leaves a stale flag.

## Review Focus

- A non-Dedication actor with a weapon flagged by hand: predicate still evaluates from the flag, but the HUD action is not offered to it.
- Two weapons flagged (data error): the flag clearing on the next GM choice leaves one; the predicate treats any wielded flagged weapon as the warshard weapon.
- The flagged weapon stowed or swapped out: false, no error.
- A ranged flagged weapon: `wieldingWarshardWeapon` true, `wieldingMeleeWarshardWeapon` false.
- Nimbus toggled off, or Channel Divine Spark active: false.
- A weapon with no `group`: `wieldingWeaponGroup` false.
- A drifted Requirement text for any of the five feats: the row stays outside the closed set.

---

### Task 1: The four predicates

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` near line 8113)
- Test: `tests/dungeon-combat-mythic-requirements.test.mjs` (new)

**Interfaces:**
- Produces: predicate shapes `{ type: "nimbusActive" }`, `{ type: "wieldingWarshardWeapon" }`, `{ type: "wieldingMeleeWarshardWeapon" }`, `{ type: "wieldingWeaponGroup", groups: string[] }`; `isWarshardWeapon(item, { actor, isAi }): boolean` imported from `scripts/warshard-weapon.mjs` (Task 3 creates it; in this task use a stub-free import by building Task 3's pure half first: see Step 3).

- [x] **Step 1: Write failing tests** for each predicate true and false per Review Focus (fake actors with `rollOptions`, `items` and `wieldedWeapons` shaped as the firearm tests build them).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-mythic-requirements.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Create the pure half of `scripts/warshard-weapon.mjs` here (`WARSHARD_FLAG`, `isWarshardWeapon`, `defaultWarshardWeapon(actor)`: primary wielded weapon at expert or better, `proficiencyRank >= 2`), then the four cases.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: nimbus and warshard Requirements predicates (Refs #1858)"
```

### Task 2: Requirement parsing

**Files:**
- Modify: `scripts/marked-target-requirements.mjs` (`parseCharacterClause`: four exact-text rules)
- Test: `tests/marked-target-requirements.test.mjs` (add)

- [x] **Step 1: Write failing tests:** each exact text from Global Constraints parses to its predicate (`wieldingWeaponGroup` gets `groups: ["polearm", "spear"]`); near-miss wordings ("Your nimbus is not active", "wielding a warshard weapon", "wielding a polearm", an extra clause) return null.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/marked-target-requirements.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/marked-target-requirements.mjs tests/marked-target-requirements.test.mjs
git commit -m "feat: parse the five mythic feats' Requirements (Refs #1858)"
```

### Task 3: The Set warshard weapon HUD action

**Files:**
- Modify: `scripts/warshard-weapon.mjs` (glue half: `setWarshardWeapon(actor, weapon)`, `handleWarshardHud(app, element)`), `scripts/module.mjs` (one `renderTokenHUD` registration beside `handleChariotRebuildHud`), `lang/en.json` (button label and chat note)
- Test: `tests/warshard-weapon.test.mjs` (new)

**Interfaces:**
- Produces: `setWarshardWeapon(actor, weapon): Promise<void>` (sets `flags.pf2e-dungeon-crawl.warshardWeapon = true` on `weapon`, clears it on every other weapon of the actor); `handleWarshardHud(app, element, overrides)` (GM only; offered only when the actor holds the Warshard Warrior Dedication feat; a small dialog listing the actor's weapons at expert proficiency or better).

- [x] **Step 1: Write failing tests:** choosing a weapon flags it and clears the others (never two flagged); a GM choice replaces a `"default"` flag but a default never replaces a GM choice; the HUD control appears for the Dedication holder on a GM client only, not for other actors or players; a failed update leaves the previous flags and logs; `defaultWarshardWeapon` picks the primary wielded expert weapon for an AI character and none when no weapon qualifies.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/warshard-weapon.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement**, following `handleChariotRebuildHud`'s structure (`scripts/dungeon-combat.mjs:2050`).
- [x] **Step 4: Run to verify pass:** same command plus Task 1's tests. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "feat: GM sets the warshard weapon from the Token HUD (Refs #1858)"
```

### Task 4: Audit fixture, architecture docs and the approval post

**Files:**
- Modify: `tests/fixtures/archetype-mythic-feat-audit.json` (regenerated with `tools/audit-archetype-feats.mjs`; the five rows leave "requirement outside the closed set"), `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Regenerate the fixture (needs the pf2e data directory at the pinned version; if #1909's version check is in place and the directory is stale, stop and tell the dispatcher) and review the diff: only the five rows change classification (and the counts); anything else changing is reported, not committed.
- [ ] **Step 2:** `tests/feat-action-allowlist.test.mjs` and the audit test still pass with the allowlist untouched.
- [ ] **Step 3:** Run `update-architecture-docs` (new `scripts/warshard-weapon.mjs`, imported by `dungeon-combat.mjs` and `module.mjs`) and commit the doc.
- [ ] **Step 4:** `npx vitest run` Expected: PASS. Bump `module.json` (fetch first, never reuse). Open the PR with "Refs #1858" (no closing keyword); merge with an explicit `--subject/--body`.
- [ ] **Step 5: Approval post.** Comment the five rows on #1858 and #1117 with each feat's slug, action cost, parsed shape and any mythic cost, and ask the owner to approve or reject each; do not edit the allowlist. The worker removes `in progress` and `claimed` and leaves the issue open for the specifier to act on the owner's answer.
```bash
git add tests/fixtures docs module.json
git commit -m "chore: regenerate mythic audit, architecture docs and version bump for #1858"
```
