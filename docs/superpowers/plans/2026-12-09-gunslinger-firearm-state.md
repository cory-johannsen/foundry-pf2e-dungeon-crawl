# Gunslinger Firearm State, Reload Candidates and Feats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give AI characters firearm and crossbow state (loaded or not, wielding), a Reload candidate, the firearm requirement predicates, and a first reviewed slice of Gunslinger feats (Reloading Strike, Running Reload, Phalanx Breaker, Warning Shot).

**Architecture:** A new pure `scripts/firearm-state.mjs` reads loaded state, capacity and reload cost from a live equipped weapon item and answers the wielding questions. `scripts/marked-target-requirements.mjs` and `scripts/feat-requirement-predicates.mjs` get the firearm predicates. `scripts/dungeon-combat.mjs` gets a Reload candidate builder and executor, an ammo-aware Strike gate, and executors for the reviewed feats. The reviewed feat table lives in `scripts/firearm-state.mjs` (pinned to item text with `findFeatActionOverride`'s drift rule), because #1118's override table only takes `sequence` entries. This supersedes the 2026-10-09 plan (PR #1132, Tasks 5 and 6), which patched plan documents that have since been built.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-actor-magus-gunslinger-feat-actions-design.md` (the Gunslinger half; #1390, split from #997). Spellstrike is #1389.

## Global Constraints

- Closed world (#992): unknown state is false; a feat whose requirement is not checkable and true is not offered.
- Ammo is read from a LIVE equipped weapon item on the actor (`item.system.ammo.value`, `.capacity`, `.builtIn`), never a compendium reference (a raw compendium weapon's `system.ammo` has no live `.value`). It is re-read at execution time, not trusted from vocabulary-build time.
- Reload cost is the weapon's own `system.reload.value` (a number of actions; `"0"` is free; `"-"` or absent means it cannot be reloaded). A capacity weapon is reloaded one chamber per Interact.
- A Strike with an unloaded firearm or crossbow is never offered; every firearm Strike spends one round of ammo.
- Out of scope: Spellstrike (#1389); the rest of the Gunslinger list (see below); player characters.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/firearm-state.mjs`, so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and corrections to the spec

- **Where the feats live.** `FEAT_ACTION_OVERRIDES` (#1118) accepts `sequence` entries only, and its step kinds (`stride`, `skillCheck`, `strike`, `save`, `applyEffect`) have no reload or ammo step, so the Gunslinger table is its own. `FEAT_ALLOWLIST.magusGunslinger` stays empty (it gates the parser shapes, none of which these feats pass); the spec's "add gunslinger to `FEAT_ACTION_CLASS_SET`" is not needed because these feats never go through the parser.
- **First slice.** Reload (every firearm user), Reloading Strike, Running Reload, Phalanx Breaker, Warning Shot. Out of this plan, each needing machinery that does not exist: Risky Reload, Scatter Blast, Trick Shot and Final Shot (misfire and broken-weapon rules), Ostentatious Reload, Pistol Twirl and Paired Shots (two-weapon wielding state, Performance and Feint interplay, combined damage), Cover Fire (the target's duck choice), Called Shot and Vital Shot (body-part effects), Headshot, Sniper's Aim, Penetrating Fire, Twin Shot Knockdown, Siegebreaker, Blast Tackle, Smoke Curtain, Alchemical Shot, Dazzling Bullet-style riders, the triggered feats, and the rest of the 62 audited Gunslinger feats. They stay unsupported audit rows. The specifier files follow-up tickets.
- **Free-reload feats** (Risky, Ostentatious, Running, Thoughtful, Covered, Nightwave Springing, Raconteur's): only Running Reload is in the slice; the others need the Performance, misfire or Quick-Draw machinery above.
- **Reload API.** If the live weapon item exposes the system's own reload (probe `typeof weapon.reload === "function"`), use it; otherwise write `system.ammo.value` to `min(capacity, value + 1)` for a capacity weapon and to `capacity` for a single-shot one, and consume one ammo item from the actor's ammo (an `ammo`-type item matching the weapon's `ammo.baseType`) unless `builtIn`. A reload that cannot find ammo is not offered.
- **Wielding.** "Wielding" means `system.equipped.carryType === "held"`; one- or two-handed from `system.equipped.handsHeld` and the `two-hand-d*` trait; firearm or crossbow from `system.group` (`firearm` / `crossbow`).

## Review Focus

- A firearm loaded at vocabulary time and fired by an earlier action in the same turn: a second Strike with it is not made (execution re-reads ammo).
- A weapon with `reload: "2"` costs 2 actions to reload, not 1; the Reload candidate is not offered when the actor cannot afford it.
- A fully loaded weapon, a weapon with no ammo left, and a melee weapon: no Reload candidate.
- A capacity weapon reloads one chamber per Interact.
- Reloading Strike with no one-handed melee weapon and no empty off hand: not offered; with an empty hand it uses an unarmed attack.
- Phalanx Breaker with a one-handed firearm, or a target beyond the first range increment: not offered; the push is 10 ft, 20 ft on a critical hit, and a blocked push deals bludgeoning damage equal to half the shooter's level.
- A feat whose pinned text drifted: not offered, warned once.

---

### Task 1: Firearm state, predicates and requirement parsing

**Files:**
- Create: `scripts/firearm-state.mjs`
- Modify: `scripts/marked-target-requirements.mjs`, `scripts/feat-requirement-predicates.mjs`, `scripts/agent-feature-state.mjs` (`buildFeatureContext` adds the firearm facts)
- Create: `tests/fixtures/gunslinger-firearm-slice.json` (live-shaped weapon items: a one-handed pistol, a two-handed firearm, a capacity weapon, a crossbow, a melee weapon; the feat items are already in `tests/fixtures/magus-gunslinger-feat-audit.json`)
- Test: `tests/firearm-state.test.mjs`, `tests/feat-requirement-predicates.test.mjs`, `tests/marked-target-requirements.test.mjs`

**Interfaces:**
- Produces:
  - `isRangedFirearm(weapon)` (group `firearm` or `crossbow`), `ammoLoaded(weapon): boolean`, `ammoCapacity(weapon): number`, `reloadCost(weapon): number | null` (null = cannot be reloaded), `wieldedWeapons(actor): weapon[]`, `handsOf(weapon): 1 | 2`.
  - Predicate types added to `STATEFUL_PREDICATE_TYPES` and `statefulPredicateHolds`: `wieldingFirearm { loaded?: boolean, crossbowToo?: boolean }`, `wieldingTwoHandedRanged` (firearm or crossbow), `wieldingFirearmOrCrossbowOneHand { otherHand: "meleeOrEmpty" }`. `buildFeatureContext` returns `firearms: { wielded: [{ slug, group, loaded, hands }] }`.
  - Parser maps the exact Requirements strings: "You're wielding a firearm", "You're wielding a loaded firearm", "You're wielding a loaded firearm or crossbow" (and the crossbow-only variant), "You're wielding a two-handed firearm or a two-handed crossbow", and Reloading Strike's "You're wielding a firearm or crossbow in one hand, and your other hand either wields a one-handed melee weapon or is empty". Any other firearm clause stays unparsed.

- [ ] **Step 1: Write the failing tests:** `ammoLoaded` reads `system.ammo.value` from the live item (value 0, 1, undefined = false), never from a compendium-shaped item with no `.value`; `reloadCost` for `"1"`, `"2"`, `"0"`, `"-"`, absent; wielding for held, stowed and worn weapons; each predicate's truth table across the fixture weapons (including a held-in-two-hands one-handed pistol, which is not two-handed); the parser maps each listed string and leaves every other audited Requirements string (compare against the audit fixture) exactly as it was.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/firearm-state.test.mjs tests/feat-requirement-predicates.test.mjs tests/marked-target-requirements.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: firearm state, wielding predicates and requirement parsing (Refs #1390)"
```

### Task 2: Ammo-aware Strikes and the Reload candidate

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`strikeUsable`; new `computeReloadVocabularyEntries(actor, actionsRemaining)`; new `executeReload`; hook the vocabulary into `buildFeatVocabulary`'s inputs)
- Modify: `scripts/agent-candidates.mjs` (`buildFeatVocabulary` accepts `reloadEntries`)
- Test: `tests/dungeon-combat-reload.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: feat entries `{ itemId, slug: "reload", name: "Reload <weapon>", cost, weaponId, summary }`, one per held, unloaded, reloadable weapon the actor can afford and has ammo for; `executeReload(combat, combatant, candidate)` returning `{ performed, attacks: 0, results, gmNote }`.

- [ ] **Step 1: Write the failing tests:** `strikeUsable` is false for an unloaded firearm or crossbow action and true when loaded (also for a capacity weapon with one round), and unchanged for melee weapons and for weapons with no ammo model; the Reload entry is offered only per the Review Focus rules (unloaded, reload cost affordable, ammo present, held), with the cost equal to `reloadCost`; execution re-reads ammo, aborts with `performed: false` and nothing spent if the weapon is already loaded or no longer held, increments per the "Reload API" decision and consumes one ammo item; a capacity weapon needs several Reloads; every firearm Strike spends one round and the next Strike in the same turn is refused once empty.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-reload.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** First check whether the system already leaves `strike.ready` false for an unloaded firearm; if it does, the `strikeUsable` clause is a belt-and-braces check with a test, not new behaviour. Ammo spending happens in the Strike path (`rollAndApplyStrikeAtVariant`) after the attack roll is made, through one helper `spendFirearmRound(weapon)` that never throws.
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/dungeon-combat-reload.test.mjs tests/agent-candidates.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: reload candidates and ammo-aware firearm Strikes (Refs #1390)"
```

### Task 3: The reviewed Gunslinger table and vocabulary

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`, `findGunslingerFeat`, `gunslingerAuditRows`)
- Modify: `scripts/dungeon-combat.mjs` (`computeGunslingerVocabularyEntries`)
- Test: `tests/gunslinger-feats.test.mjs`

**Interfaces:**
- Produces: `GUNSLINGER_FEATS: Map<slug, { kind: "reloadingStrike" | "runningReload" | "phalanxBreaker" | "warningShot", verifiedText: string[], reviewer }>` (slugs `reloading-strike`, `running-reload`, `phalanx-breaker`, `warning-shot`); `findGunslingerFeat(item, table)` with the pin and drift rule of `findFeatActionOverride`; vocabulary entries per legal (weapon, target) with a deterministic summary.

- [ ] **Step 1: Write the failing tests:** each entry matches its real item (from the audit fixture) and a one-word text change disables it and warns once; vocabulary offers Reloading Strike per melee weapon or unarmed attack in reach plus a reloadable firearm; Running Reload when the weapon is unloaded and a Stride or Step is available; Phalanx Breaker per target within the first range increment with a two-handed loaded firearm or crossbow; Warning Shot per foe within the weapon's maximum range with a loaded firearm; none for a character without the feat; flourish and finisher gating comes from `featGatingTraits` and the turn state unchanged.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/gunslinger-feats.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: reviewed Gunslinger feat table and vocabulary (Refs #1390)"
```

### Task 4: Feat executors

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (executors for the four kinds, dispatched from the feat-execution switch)
- Test: `tests/gunslinger-feats-exec.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 to 3; the existing Strike, Stride, Step, `pushTokenAway` (`scripts/dungeon-combat.mjs`) and Demoralize executors.

- [ ] **Step 1: Write the failing tests:** Reloading Strike makes the melee (or unarmed) Strike, then reloads without a free hand and without triggering reactions, and a failed or missed Strike still reloads; Running Reload strides or steps, then reloads, aborting the reload when the weapon is gone; Phalanx Breaker makes a ranged Strike at the current MAP, spends a round, pushes 10 ft on a hit and 20 ft on a critical hit, and on a blocked push deals bludgeoning damage of half the actor's level (rounded down); Warning Shot demoralizes at the firearm's maximum range without the language penalty and spends no ammo only if the feat text says the shot is fired (it does: spend one round); each executor re-checks requirements and ammo at execution and returns `performed: false` leaving the action unspent when stale.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/gunslinger-feats-exec.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Reloading Strike, Running Reload, Phalanx Breaker and Warning Shot (Refs #1390)"
```

### Task 5: Audit golden, architecture docs, full suite, version bump

**Files:**
- Modify: `tests/fixtures/magus-gunslinger-feat-audit.json` (regenerate with `node tools/audit-archetype-feats.mjs magus-gunslinger` after teaching `tools/audit-archetype-feats.mjs` to classify a slug found in `GUNSLINGER_FEATS` as modeled; if #1389 has merged, it already does the same for `MAGUS_FEATS`, so extend, do not duplicate), the generated report `docs/audits/magus-gunslinger-feat-audit.md` if #1229's reports exist, `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Update the audit tool and regenerate; the golden test shows only the Gunslinger rows changing.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `firearm-state.mjs`) and commit the doc.
- [ ] **Step 3: Full suite:** `npx vitest run` Expected: PASS.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1390" (no closing keyword). The spec's live check applies (an AI gunslinger reloads and fires), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open.
```bash
git add tests docs module.json tools
git commit -m "chore: Gunslinger audit rows, architecture docs and version bump for #1390"
```
