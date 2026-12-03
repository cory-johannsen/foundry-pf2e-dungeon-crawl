# Wire Slink, Crumble and Overwhelming Light into Live Play Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the three #1027 reactions fire in live play: **Slink** (offered to an adjacent viper when a creature ends its turn or a Stride next to it), **Crumble** (burrow when damaged by a hostile source while atop rock or earth, surfacing automatically next turn) and **Overwhelming Light** (counteract a darkness-trait spell area when the reactor enters it or begins its turn in it). Each spends its reaction only when the effect actually applies.

**Architecture:** Three collectors (`collectEscapeMoveOptions`, `collectBurrowOptions`, `collectDarknessCounteractOptions`) beside `collectProximityReactionOptions` in `scripts/dungeon-combat.mjs`, all resolved through the existing `resolveReactions` with an executor that dispatches on `def.kind` to `executeEscapeMove` / `executeCrumble` / `executeOverwhelmingLight`; new emitters at the existing seams (the #1344 `proximityEndTurn` emitters, the damage seam plus the `updateActor` fallback, the movement-end seam and the turn-start handler); two small new modules `scripts/rock-earth-terrain.mjs` (`isAtopRockOrEarth`) and `scripts/magical-darkness.mjs` (`findMagicalDarknessAt`); a `surfaceBurrowed` step at turn start.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e 8.5.0 (Regions / spell-area templates), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-npc-slink-crumble-light-wiring-design.md`

## Global Constraints

- **Existing facts (verified):** `executeEscapeMove(combat, reactor, attacker, def, { strideByPosture })` (`dungeon-combat.mjs` ~3697), `executeCrumble(combat, reactor, item)` (~3731), `executeOverwhelmingLight(combat, reactor, darknessEffect, { rng, item, remove })` (~3766) exist and spend the reaction themselves (a no-op leaves it unspent); `collectProximityReactionOptions(combat, subject, event, gridSize, gridDistanceFt)` (~2823), `proximityEndTurnOffered` Map (~2872), `resolveProximityTurnReactions(combat, subject, { trigger, requestDecisionFor })` (~2893) and `runProximityTurnReactions(combat, changes)` (~2930, the turn-start `updateCombat` handler) exist; `REACTION_TRIGGERS` in `npc-reactions.mjs` already lists `damagedAtopTerrain` and `enteredOrBeganInDarkness` (comment at lines ~95-99 says "No emitter yet": update it); `autoDefeatZeroHpNpcs(actor, changes)` (~1505) is the `updateActor` fallback host; `terrainAt(scene, point, mode)` in `terrain.mjs` returns the kinds set for Regions with a Terrain behavior (`TERRAIN_KINDS`); `counteractRank`, `rollCounteract`, `parseCounteractStats` in `counteract.mjs`; `resolveReactions(combat, { trigger, mover, options }, execute)` is the shared economy.
- **Slink:** emit through the existing `proximityEndTurn` emitters (turn end ~2914, Stride-end seams ~6836 and ~9715); `collectEscapeMoveOptions` accepts reactors whose def `kind` is `escapeMove`, with the same gates as `collectProximityReactionOptions` (agent-controlled, not defeated/downed, reaction unused, adjacency Chebyshev <= 1 square, line of sight / detection) and **joins the same `proximityEndTurnOffered` set** so one reactor is offered once per subject per turn; policy `always`; `executeEscapeMove` moves with `strideByPosture` + `suppressReactions: true` + `endFoeFreeSquares` (> 5 ft from every foe); no legal square or no Speed -> `{ moved: false }`, reaction unspent.
- **Crumble:** new event `damagedAtopTerrain` for an agent-controlled creature with a Crumble item that **loses HP from a hostile source**: (a) at the module's damage seam (where #959 emits `reducedToZero`; attacker known, `{ source }`), (b) fallback in the `updateActor` path through `autoDefeatZeroHpNpcs`'s caller when `changes.system.attributes.hp.value` drops for a module-combat combatant (source unknown; counts as hostile when the HP drop happens during a non-ally's turn); a creature at 0 HP is not offered Crumble; **one HP drop never emits twice** (dedupe key combatant id + round + turn + hp value, kept in a small Map cleared at combat end); the `isAbilityRecharged` gate blocks a re-trigger. `isAtopRockOrEarth(scene, token) -> boolean` (new `scripts/rock-earth-terrain.mjs`, imports `terrain.mjs`): evaluates `terrainAt` at the token centre and elevation; eligible when kinds contain `stone` or `rubble`, or when kinds are **empty** (no Region, or a Region with no Terrain kind, e.g. difficulty only); ineligible when kinds contain anything else (`water`, `lava`, `chasm`, ...); a mixed set containing an ineligible kind is ineligible. `executeCrumble` unchanged. **Surfacing:** `surfaceBurrowed(combat, combatant)` runs in `runProximityTurnReactions` for the combatant whose turn begins and whose token carries the `burrowed` flag, **before** its own start-of-turn reactions: places the token on the nearest unoccupied legal square within its Speed of the burrow point (reuse an existing nearest-free-square helper -- search `scripts/` for one before writing), clears `hidden` and `burrowed`, announces; no free square -> keep hidden one more turn and whisper the GM; failures log and whisper, never throw. While burrowed (`hidden` + `burrowed`) the token is excluded from target selection and from reactor collectors (add an explicit `burrowed` skip if `hidden` is not already excluded).
- **Overwhelming Light:** emit `enteredOrBeganInDarkness` for the **reactor's own** movement end (the movement-end seam: only when the final or passed-through square is inside a darkness area) and at the start of its own turn (same turn-start handler); reactor = subject. `findMagicalDarknessAt(scene, point) -> { name, rank, dc, remove } | null` (new `scripts/magical-darkness.mjs`, imports `counteract.mjs`): scans the scene's spell-area documents whose origin resolves to a spell with the `darkness` trait and whose shape contains `point`; rank from the origin spell's counteract rank (`counteractRank({ rank | level })`, falling back to half the spell level rounded up); DC from the caster's spell DC for that spell; unresolved origin actor/entry -> `dc: null` and the executor does nothing; `remove` deletes the area document (failure reported to the GM by the executor). The reaction is spent when a counteract is **attempted**, not when it succeeds. GM-placed magical-darkness Regions are **not** recognized (#1424).
- **Offer path:** each collector returns `[{ reactor, def, ctx }]`; resolution via `resolveReactions(combat, { trigger, mover, options }, execute)` with an executor dispatching on `def.kind` (`escapeMove` / `burrowAway` / `counteractEffect`); the dispatcher never spends the reaction. Every collector and emitter is wrapped like `resolveProximityTurnReactions` (log, return `[]`, never throw into combat flow). Only the active GM client runs emitters (existing guard).
- **Audit fixture:** `tests/fixtures/npc-other-reaction-audit.json` / `tests/npc-reaction-other-coverage.test.mjs`: add the three items and raise the offered count; no other count changes.
- **Anti-goals (each gets a test):** Crumble on water/lava/chasm; a reaction spent when nothing happened; Slink's movement provoking reactions or Slink firing twice for one turn-end + Stride-end pair; a burrowed creature stranded hidden forever.
- **Out of scope:** Fast Swallow (#1421), other damage-seam/save reactions (#1402), grab/skill-check reactions (#1403), general darkness/light handling (#1424), player-controlled reactors (#1386), burrowed underground movement.
- **Architecture impact:** two new modules imported by `dungeon-combat.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (module code only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** #1424 depends on this plan's `findMagicalDarknessAt` (it extends it); land this first.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.49 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A viper with no legal destination (boxed in, rooted, speed 0) is offered Slink, nothing moves, and its reaction is still available next trigger (Task 1 test).
- A Stride-end plus turn-end for the same subject offers Slink once (shared dedupe set) (Task 1 test).
- Crumble taken on a `water`/`lava`/`chasm` square, at 0 HP, or while recharging does nothing and spends nothing; a difficulty-only Region and no-Region floors are eligible (Task 2 test).
- A surfacing square that is blocked leaves the creature hidden one more turn with a GM whisper, then retries (Task 2 test).
- A darkness area with an unresolvable caster (`dc: null`), a non-darkness spell area, and another creature's movement never trigger or spend Overwhelming Light (Task 3 test).

---

### Task 0: Live check of darkness-area origin flags (blocks Task 3)

**Files:**
- Create: `docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md` (findings; commit with Task 3)

- [ ] **Step 1:** Using the `foundry-rest` skill (or an in-world console), cast Darkness from an actor in a test scene and dump the placed document: its type (Region with a Template behavior vs MeasuredTemplate), its `flags.pf2e.origin` (actor uuid, item uuid, rank/level, traits) and its shape data.
- [ ] **Step 2:** Record in the note: the document type, the exact flag paths for origin item/actor, whether rank and the caster's spell DC are recoverable, and the fallback (spell level, caster spellcasting entry DC) when not. If the flags do not carry enough, record the gap and file a comment on #1424.
- [ ] **Step 3:** Commit the note.
```bash
git add docs/superpowers/notes
git commit -m "#1422: record darkness area origin flags"
```

---

### Task 1: Slink offer path

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`collectEscapeMoveOptions`, the shared dispatching executor, hook into `resolveProximityTurnReactions`), `scripts/npc-reactions.mjs` (comment)
- Test: `tests/npc-reaction-slink-wiring.test.mjs` (new)

**Interfaces:**
- Produces `collectEscapeMoveOptions(combat, subject, event, gridSize, gridDistanceFt) -> [{ reactor, def, ctx }]` and `executeInvokingReaction(combat, option) -> Promise<result>` (dispatch on `def.kind`) used by Tasks 2 and 4.

- [ ] **Step 1: Write failing tests**: adjacent agent viper offered Slink on subject turn end; non-adjacent, defeated, used-reaction and player-controlled reactors not offered; Stride-end plus turn-end for one subject offers once; no legal square -> `moved: false`, reaction unspent; moved token ends > 5 ft from foes and the move provokes no reactions (`suppressReactions`).
- [ ] **Step 2: Run** `npx vitest run tests/npc-reaction-slink-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/npc-reaction*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1422: offer Slink on proximity end-of-turn"
```

---

### Task 2: Crumble emitters, terrain test and surfacing

**Files:**
- Create: `scripts/rock-earth-terrain.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`collectBurrowOptions`, damage-seam emit, `updateActor` fallback emit and dedupe, `surfaceBurrowed` in `runProximityTurnReactions`, `burrowed` skip in collectors)
- Test: `tests/rock-earth-terrain.test.mjs` (new), `tests/npc-reaction-crumble-wiring.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `executeInvokingReaction`. Produces `isAtopRockOrEarth`, `collectBurrowOptions(combat, target, event)`, `surfaceBurrowed(combat, combatant) -> Promise<{ surfaced: boolean }>`.

- [ ] **Step 1: Write failing tests**: terrain truth table (stone, rubble, none, difficulty-only Region eligible; water, lava, chasm, mixed with water ineligible); hostile vs non-hostile and unidentified-source damage; 0 HP not offered; recharge blocks a second Crumble; one HP drop emits once across seam + fallback; token hidden and flagged after Crumble; `surfaceBurrowed` onto a free square, no-free-square retry with GM whisper, and surfacing happens before the creature's own start-of-turn reactions; burrowed tokens skipped by collectors.
- [ ] **Step 2: Run** `npx vitest run tests/rock-earth-terrain.test.mjs tests/npc-reaction-crumble-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/npc-reaction*.test.mjs tests/terrain*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1422: wire Crumble with terrain test and surfacing"
```

---

### Task 3: Overwhelming Light

**Files:**
- Create: `scripts/magical-darkness.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`collectDarknessCounteractOptions`, movement-end and turn-start emitters)
- Test: `tests/magical-darkness.test.mjs` (new), `tests/npc-reaction-overwhelming-light-wiring.test.mjs` (new)

**Interfaces:**
- Consumes: Task 0's findings, Task 1's `executeInvokingReaction`. Produces `findMagicalDarknessAt(scene, point) -> { name, rank, dc, remove } | null` (extended by #1424) and `collectDarknessCounteractOptions(combat, subject, event)`.

- [ ] **Step 1: Write failing tests**: darkness-trait area recognized vs a non-darkness spell area; rank and DC resolution including the missing-caster fallback (`dc: null`); enter and begin-turn emission only for the reactor's own movement/turn; counteract success removes the area, failure leaves it, removal failure notifies the GM; reaction spent on attempt but not when `dc` is null; fixture shapes copied from Task 0's note.
- [ ] **Step 2: Run** `npx vitest run tests/magical-darkness.test.mjs tests/npc-reaction-overwhelming-light-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints and Task 0's note.
- [ ] **Step 4: Run** `npx vitest run tests/npc-reaction*.test.mjs tests/counteract*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests docs/superpowers/notes
git commit -m "#1422: wire Overwhelming Light to darkness areas"
```

---

### Task 4: Audit fixture, docs and version

**Files:**
- Modify: `tests/fixtures/npc-other-reaction-audit.json`, `tests/npc-reaction-other-coverage.test.mjs`, `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Add the three items to the audit fixture and raise the offered count; confirm no other count changes.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (two new modules and their edges).
- [ ] **Step 3:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add tests docs/architecture.md module.json
git commit -m "#1422: audit fixture, docs and version"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). One end-to-end encounter per reaction: a viper retreats via Slink when a PC ends its turn adjacent; a Crumble creature burrows when hit on a stone floor, not on a water Region, and surfaces next turn; an Overwhelming Light creature counteracts a PC-cast Darkness when it begins its turn inside it. Record results on #1422.

## Self-review

- Spec coverage: shared offer path and dispatcher (Task 1); Slink (Task 1); Crumble trigger, terrain rule, executor reuse, surfacing, burrowed exclusion (Task 2); Overwhelming Light recognition, DC/rank, emitters and verification task (Tasks 0, 3); registry comment and audit fixture (Tasks 1, 4); error handling and anti-goals (Global Constraints and tests); architecture docs (Task 4).
- Deviations (planning-time): surfacing lives in Task 2 so the burrow never ships without its inverse; the `executeInvokingReaction` dispatcher name is the plan's choice; the dedupe Map for Crumble emission is the plan's mechanism for "never emits twice".
- Names consistent: `collectEscapeMoveOptions`, `collectBurrowOptions`, `collectDarknessCounteractOptions`, `executeInvokingReaction`, `isAtopRockOrEarth`, `surfaceBurrowed`, `findMagicalDarknessAt`, `rock-earth-terrain.mjs`, `magical-darkness.mjs`.
