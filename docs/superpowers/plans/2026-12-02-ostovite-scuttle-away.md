# Ostovite Bone Chariot and Scuttle Away Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model the ostovite's bone chariot as a durable destroyed-state (destroyed when the ostovite drops below half HP or is damaged by a critical hit, unless the damage specifically targets the ostovite), apply the full stat-block transition (immunities removed, Bone Spike withheld, Tiny size, weakness 5 mental and physical, token art/size, chat line), and offer **Scuttle Away** (Step or Stride) through #1019's reaction registry with deterministic movement.

**Architecture:** New `scripts/ostovite-chariot.mjs` (pure: reviewed definition match, `chariotState`, `chariotDestroyedBy`, cell scoring) and a Foundry-side transition `applyChariotDestroyed`; the trigger is a single post-damage detector built on `preUpdateActor`/`updateActor` (captures HP before/after for **every** damage path, active-GM only) with a short-lived "critical hit noted" map fed by the strike/ability executors and a chat-message-flag fallback; Scuttle Away is a registry row (`subject: self`, new trigger `chariotDestroyed`) run through the existing `runOtherDeathReactions`/`resolveReactions` machinery; targeted-rider bypass is a reviewed data table.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e system 8.5.0, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-ostovite-scuttle-away-design.md`

## Global Constraints

- **Existing facts (verified):** `applyDefeatIfReducedToZero(target)` (`dungeon-combat.mjs` ~line 8225; `target` is a Combatant, its combat is `target.parent`) fires **only on drops to 0 HP** and is called from ~15 executors; death reactions run through `applyDeathReactionsAtSeam`, other-creature reactions through `applyOtherDropReactionsAtSeam` -> `runOtherDeathReactions(combat, subject, trigger)` (~line 8549: dedupes per `${combat.id}:${subject.id}:${round}:${trigger}`, builds `collectOtherDeathReactionOptions`, resolves via `resolveReactions(combat, { trigger, subject, options }, executor)`); registry rows live in `scripts/npc-reactions.mjs` (`REACTION_DEFS` rows with `subject: Object.freeze({ relation, within?, perception?, alive? })`, e.g. lines 327-368) with executors in `scripts/npc-reactions-other-death.mjs`; `Hooks.on("updateActor", ...)` is in `module.mjs` ~line 896 (`autoDefeatZeroHpNpcs` etc.; fires on every client, GM-only work is guarded with `game.users?.activeGM?.isSelf`); `strideByPosture(combat, combatant, posture, target)` exported at ~line 10880; `{ teleport: true }` token updates (#141) are how the module moves tokens without Foundry's wall-collision constraint; the ostovite has art entry `pathfinder_monster_core_2__ostovite` in `data/creature-art.json` and **no** Scuttle Away code exists.
- **Spec-versus-code correction (trigger seam):** the spec's `afterDamageApplied` called from every executor would need ~15 call-site edits and still miss system-applied damage; instead one detector on `preUpdateActor` (stash `hpBefore` from the actor's current `system.attributes.hp.value` into `options.pf2edcHpBefore` when the change touches `system.attributes.hp.value`) and `updateActor` (read `hpAfter`; run only on the active GM; no-op unless `isOstovite(actor)` and the chariot is intact) covers all paths. It must run **before** `autoDefeatZeroHpNpcs`/the defeat seam resolves for the same update: register it ahead of the existing `updateActor` handler's defeat work and test ordering at the seam (transition first, then defeat, per spec "Interaction with defeat").
- **Critical hits (spec: `critical` and `hpAfter < hpBefore`):** (1) `noteCriticalDamage(actorId)` -- called by the module's own damage executors at the point they know the strike/ability outcome is `criticalSuccess` and damage is about to be applied (add it in `rollAndApplyStrike` and the strike-variant path first; list any executor left unwired in the PR); stored as `Map<actorId, { round, turn, expires }>` (consumed once by the detector, 10 s expiry); (2) fallback for system-applied damage: the most recent `ChatMessage` whose `flags.pf2e.context.outcome === "criticalSuccess"` and whose `flags.pf2e.context.target.actor` (or message target flag) is this actor, created within the last 10 s -- **discover** the real flag path from a damage-taken chat message in the installed pf2e 8.5.0 and pin it in a test fixture; absent/unreadable => not critical.
- **`chariotDestroyedBy({ hpBefore, hpAfter, maxHp, critical, targetedRider, alreadyDestroyed }) -> { destroyed, cause? }` (pure, spec rules in this order):** `alreadyDestroyed` or `targetedRider` or missing/non-finite numbers -> `{ destroyed: false }`; `critical && hpAfter < hpBefore` -> `cause: "critical"`; `hpAfter < maxHp / 2 && hpBefore >= maxHp / 2` -> `cause: "belowHalf"` (compare with `maxHp / 2` unrounded: odd max HP uses the exact half, "less than half" is strict); else not destroyed. A drop that also kills runs the transition and **no** Scuttle Away (a defeated creature cannot move); the destroyed marker is still recorded.
- **Ostovite identification and state:** `isOstovite(actor)` = `actor.system.details.... slug` or `actor.sourceId` matches the reviewed definition `data/ostovite-chariot.json` entry (`slug: "ostovite"`, name fallback "Ostovite") **and** the actor's items include the fixture-pinned `Bone Chariot` item text hash (`verifiedText`; drift disables the feature with a debug line, the pattern of #959/#1019/`npc-ability-overrides`); `chariotState(actor) -> "intact" | "destroyed" | "notOstovite"` from `flags.pf2e-dungeon-crawl.chariotDestroyed` (`{ round, cause }`; absent = intact); healing never restores the chariot.
- **Transition `applyChariotDestroyed({ actor, token, combat, cause }, deps)` (idempotent; marker first, steps independent, each failure logged and the rest still apply):** (1) set the `chariotDestroyed` flag; (2) one agent-tagged native effect (the #914/#935 effect pattern) carrying a `Weakness` rule element (mental 5, physical 5 -- per the pf2e system's `Weakness` RE shape, **discover** `type` values: `mental`, `physical`) and a `CreatureSize` override to `tiny` (spec step 4); (3) immunities: **discover first** whether a native rule element can remove immunities (spec's preferred route -- e.g. a `ActiveEffectLike` override on `system.attributes.immunities`); otherwise store the original `system.attributes.immunities` in `flags.pf2e-dungeon-crawl.chariotImmunities` and write `[]` to the actor's source (reversible by #1247); (4) mark the Bone Spike item `flags.pf2e-dungeon-crawl.chariotOnly = true` and make the candidate builders skip any Strike carrying that mark while `chariotState(actor) === "destroyed"` (find the Strike candidate builder that reads actor strikes in `agent-candidates.mjs`; a pure `strikeAvailable(strike, chariotState)` predicate holds the rule); (5) token size/art: update the token's `width`/`height` to Tiny (or rely on the size override if the system resizes -- **discover**), store original art in `flags.pf2e-dungeon-crawl.chariotArt`, swap to a `destroyed` variant only if `data/creature-art.json` has one for the ostovite (**none exists today** -- the swap path is built and tested with a fixture variant but ships a no-op, and the PR says so); (6) public chat line "`<name>`'s bone chariot is destroyed!" (escaped name). Emits the `chariotDestroyed` reaction trigger after the transition.
- **Targeted-rider bypass:** `data/ostovite-rider-targeting.json` (reviewed list, **starts empty**): entries `{ rollOption?: string, itemSlug?: string, note }` matched against the damage message's `flags.pf2e.context.options` and origin item slug by the pure `isRiderTargeted(message, table)`; a match sets `targetedRider: true` (no destruction; the **immunity bypass** is applied by clearing the chariot's immunities for that one damage application only if Task 3's discovery shows the system lets a module do so cheaply -- otherwise the first batch records the bypass for destruction only and states in the PR that immunity-bypass is not applied because the table is empty). With an empty table every hit is ordinary damage to the chariot-covered creature (tested).
- **Scuttle Away (registry row in `npc-reactions.mjs`, executor in `npc-reactions-other-death.mjs` or a new `executeScuttleAway` there):** `{ id: "scuttle-away", match: /scuttle away/i, triggers: ["chariotDestroyed"], kind: "scuttleAway", subject: Object.freeze({ relation: "self" }) }` -- **check whether the existing `subject` filter supports a self relation**; if not, add `relation: "self"` to `subjectMatches` (`npc-reactions-death.mjs`) with a test (the subject is the reactor). Shared gates: agent-controlled, reaction item present, reaction unused this round (`markReactionUsed` **before** the effect, as every executor), `deathReactionHandled` keyed `(subjectId, reactorId, round)`. Movement is deterministic per spec: pure `scuttleCandidates({ origin, speedFeet, grid, walkable })` enumerates Step cells (5 ft) and Stride cells (up to speed, 25 ft) using the movement executor's pathing and terrain costs (#973) -- reuse the same pathing helper `strideByPosture` uses (`findPath`-family; **read it**); pure `scoreScuttleCell(cell, { opponents, coverFn, hazards })` = `+distance to nearest opponent (squares)` `+COVER_BONUS` for line-of-sight-blocked-by-cover from opponents `-ADJACENT_PENALTY` per adjacent opponent `-HAZARD_PENALTY` for hazard cells (constants exported: `COVER_BONUS = 2`, `ADJACENT_PENALTY = 3`, `HAZARD_PENALTY = 4`, `STRIDE_MARGIN = 2`); choose the best Stride cell only if its score exceeds the best Step cell's by `STRIDE_MARGIN`, else the Step cell; no legal cell -> the reaction is spent without moving and announced; move with `{ teleport: true }` through the movement executor with **no move-triggered reactions**, announce "`<name>` scuttles away". Not offered to a non-agent or an actor without the Scuttle Away item; a reaction failure never blocks the transition or defeat and does not mark the reaction used if it threw before marking.
- **Errors:** missing HP/maxHp, unreadable message, non-ostovite -> no-op; a second destruction event never re-applies; hooks never throw into the combat turn.
- **Out of scope:** #1247 (rebuild), other creatures' chariots, Crafting-with-bone, prose interpretation.
- **Architecture impact:** new `scripts/ostovite-chariot.mjs` and two data files imported by `module.mjs`/`dungeon-combat.mjs`/`npc-reactions*.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.39 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A crit that doesn't reduce HP (fully absorbed), a healing update, an HP change that raises HP, and a non-damage `system.attributes.hp` write (e.g. max-HP edit) never destroy the chariot (Task 1 + 3 tests).
- The same update that destroys the chariot **and** drops the ostovite to 0 runs the transition first, records the marker, offers no Scuttle Away and then defeats it (Task 3 test with call ordering).
- Both the below-half and the crit trigger on one hit produce exactly one transition and one reaction offer (idempotence, Task 2/3 tests); an already-destroyed ostovite hit again does nothing.
- Scuttle Away with no legal cell, with all cells adjacent to opponents, and with a hazard-only escape each resolves deterministically (same board -> same cell) and never leaves the token off-grid or inside a wall (Task 4 tests).
- A non-ostovite taking the same damage, and an ostovite whose `Bone Chariot` text drifted from the pinned fixture, are untouched (Task 1 + 3 tests).

---

### Task 1: Pure chariot rules and the reviewed definition

**Files:**
- Create: `scripts/ostovite-chariot.mjs`, `data/ostovite-chariot.json`, `data/ostovite-rider-targeting.json` (`{ "entries": [] }`), `data/schema/ostovite-chariot.schema.json` (if the repo validates data files with schemas -- follow `npc-ability-overrides`' pattern)
- Test: `tests/ostovite-chariot.test.mjs` (new)

**Interfaces:**
- `isOstovite(actor, table) -> boolean`, `chariotState(actor) -> "intact"|"destroyed"|"notOstovite"`, `chariotDestroyedBy(args) -> { destroyed, cause? }`, `isRiderTargeted(message, table) -> boolean`, `strikeAvailable(strike, state) -> boolean`, `scuttleCandidates(...)`, `scoreScuttleCell(...)`, `pickScuttleCell(...)`, exported constants `COVER_BONUS`, `ADJACENT_PENALTY`, `HAZARD_PENALTY`, `STRIDE_MARGIN`.

- [x] **Step 1: Write failing tests**: `chariotDestroyedBy` -- exactly at half (30/60: 30 not destroyed, 29 destroyed), odd max HP (31 max: 15 kept, 15.5 boundary), crit at full HP, crit that doesn't reduce HP, `targetedRider`, already destroyed, non-finite inputs, both triggers at once picks `critical`; `isOstovite` true only with the matching slug and pinned item text, false on drift; `chariotState` from the flag; `isRiderTargeted` false for the empty table and true for a seeded entry; `strikeAvailable` hides a `chariotOnly` Strike when destroyed and shows it when intact; `scuttleCandidates`/`scoreScuttleCell`/`pickScuttleCell`: distance, cover, adjacency, hazard scoring, Stride-vs-Step margin, deterministic tie-breaks (document the tie-break order in a test), no legal cell -> `null`.
- [x] **Step 2: Run** `npx vitest run tests/ostovite-chariot.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (pin the real `Bone Chariot` item text from the installed bestiary with a hash in the definition).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts data tests
git commit -m "#1156: pure ostovite chariot rules and reviewed definition"
```

---

### Task 2: The transition

**Files:**
- Modify: `scripts/ostovite-chariot.mjs` (`applyChariotDestroyed`), `scripts/agent-candidates.mjs` (skip `chariotOnly` Strikes while destroyed), `lang/en.json` (chat line key)
- Test: `tests/ostovite-transition.test.mjs` (new), `tests/agent-candidates*.test.mjs` (extend)

**Interfaces:**
- `applyChariotDestroyed({ actor, token, combat, cause }, deps) -> Promise<{ applied: boolean, steps: Record<string, "ok"|"skipped"|"failed"> }>`.

- [x] **Step 1: Discovery**: record (in the module comment) the native `Weakness`/`CreatureSize` rule-element shapes and whether a native override can remove immunities; pick the immunity route accordingly.
- [x] **Step 2: Write failing tests** (stubbed actor/token/chat): marker set first; the effect created once with weakness 5 mental+physical and Tiny, agent-tagged; immunities removed and originals stored (or the native override created); the Bone Spike item marked and its Strike absent from candidates only when destroyed; token resized and original art stored; a `destroyed` art variant swapped when present and left alone when missing; the chat line escaped; second call idempotent; one failing step leaves the others applied and returns it as `"failed"`; the `chariotDestroyed` trigger emitted once after the transition.
- [x] **Step 3: Run** `npx vitest run tests/ostovite-transition.test.mjs tests/agent-candidates*.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Global Constraints.
- [x] **Step 5: Run** the same command. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts lang tests
git commit -m "#1156: apply the destroyed-chariot transition"
```

---

### Task 3: Damage detector and executor critical hints

**Files:**
- Modify: `scripts/module.mjs` (`preUpdateActor` stash, `updateActor` detector ahead of the defeat work), `scripts/ostovite-chariot.mjs` (`detectChariotDamage`, `noteCriticalDamage`, message-flag fallback), `scripts/dungeon-combat.mjs` (`noteCriticalDamage` calls in `rollAndApplyStrike` and the strike-variant path)
- Test: `tests/ostovite-detector.test.mjs` (new)

**Interfaces:**
- `detectChariotDamage({ actor, changes, options, deps }) -> Promise<{ handled: boolean, destroyed?: boolean }>`, `noteCriticalDamage(actorId, { round, turn }, now?)`, `takeCriticalHint(actorId, { now, messages }) -> boolean`.

- [x] **Step 1: Write failing tests**: the `preUpdateActor` stash only when `system.attributes.hp.value` changes; the detector runs only on the active GM and only for an intact ostovite; below-half and crit-hint destruction call the transition once; heal/increase/max-HP edit/no hint no-ops; the fallback reads `flags.pf2e.context.outcome` from a recent damage message (fixture from a real message) and ignores a stale one; a hint is consumed once and expires; ordering with the defeat path (the transition runs before `applyDefeatIfReducedToZero` for the same hit; a lethal hit offers no Scuttle Away); **regression**: non-ostovite damage, `autoDefeatZeroHpNpcs` and the existing `updateActor` handlers behave as before.
- [x] **Step 2: Run** `npx vitest run tests/ostovite-detector.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints; list in the PR any damage executor not given a critical hint.
- [x] **Step 4: Run** `npx vitest run tests/ostovite*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1156: detect chariot destruction from HP changes and critical hits"
```

---

### Task 4: Scuttle Away reaction, docs and version

**Files:**
- Modify: `scripts/npc-reactions.mjs` (registry row), `scripts/npc-reactions-death.mjs` (`subjectMatches` self relation if needed), `scripts/npc-reactions-other-death.mjs` (`executeScuttleAway`), `scripts/dungeon-combat.mjs` (`collectOtherDeathReactionOptions`/`executeOtherDeathReaction` wiring for `scuttleAway`, call `runOtherDeathReactions(combat, subject, "chariotDestroyed")` after a non-lethal transition), `docs/architecture.md`, `module.json`
- Test: `tests/npc-reactions-scuttle-away.test.mjs` (new), existing registry tests (extend)

**Interfaces:**
- `executeScuttleAway({ combat, reactor, deps }) -> Promise<{ moved: boolean, cell?, mode?: "step"|"stride" }>`.

- [ ] **Step 1: Write failing tests**: the registry row matches the real "Scuttle Away" item name and offers only for agent-controlled actors with the item, once per round; `markReactionUsed` happens before moving; Stride chosen only past `STRIDE_MARGIN`, else Step; no legal cell spends the reaction without moving and announces; movement uses `{ teleport: true }` and triggers no move-reactions; announcement text; not offered when the subject was defeated by the same hit; a throw before marking leaves the reaction unused; **regression**: #959/#1019 death and other-death reaction tests and the defeat seam unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/npc-reactions-scuttle-away.test.mjs tests/npc-reactions*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/npc-reactions*.test.mjs tests/ostovite*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Run the `update-architecture-docs` skill (new module, data files, changed imports); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 6: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 7: Commit**
```bash
git add scripts docs module.json tests
git commit -m "#1156: Scuttle Away reaction, docs and version"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Hit an ostovite below half HP, then a fresh one with a critical hit: confirm the chariot is destroyed, the stat changes and Tiny token appear, Bone Spike is no longer used, the weakness applies, Scuttle Away moves it away from enemies; healing does not restore the chariot; a lethal hit defeats it with no Scuttle Away.

## Self-review

- Spec coverage: state and reviewed definition (Task 1); destruction triggers and crit/half rules (Tasks 1, 3); full transition incl. size, weakness, immunities, Bone Spike, art, chat (Task 2); targeted-rider bypass table (Tasks 1, 3); Scuttle Away through the registry with deterministic scoring (Tasks 1, 4); defeat interaction (Tasks 3, 4); error handling throughout.
- Deviations (planning-time): the destruction detector is a `preUpdateActor`/`updateActor` pair with executor critical hints and a chat-flag fallback instead of an `afterDamageApplied` call at ~15 executors; no `destroyed` art variant exists today so the art swap is built but inert; the rider-bypass table starts empty (the spec's own intent) and immunity bypass depends on a Task 3 discovery.
- Names consistent: `ostovite-chariot.mjs`, `isOstovite`, `chariotState`, `chariotDestroyedBy`, `isRiderTargeted`, `strikeAvailable`, `scuttleCandidates`, `scoreScuttleCell`, `pickScuttleCell`, `applyChariotDestroyed`, `detectChariotDamage`, `noteCriticalDamage`, `takeCriticalHint`, `executeScuttleAway`, `chariotDestroyed` (flag and trigger), `chariotOnly`, `COVER_BONUS`/`ADJACENT_PENALTY`/`HAZARD_PENALTY`/`STRIDE_MARGIN`.
