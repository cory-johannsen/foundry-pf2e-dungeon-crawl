# Temporary Resistance, Hardness and IWR Adjustments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A general registry of temporary IWR adjustments (resistance reduction, Hardness reduction, immunity ignore, weakness add), driven by auras or timed effects and applied at the module's `applyDamage` wrapper so the system's own IWR step sees the adjusted values; Erosion Aura's "resistances reduced by 10" becomes the first consumer and its Hardness reduction is re-expressed through the same registry.

**Architecture:** New pure module `scripts/iwr-adjustments.mjs` (adjustment data, aura sources, `adjustmentsFor`, the in-memory IWR "view" apply/restore). `reaction-intercept.mjs`'s `installApplyDamageWrapper` wraps every call to the original `applyDamage` in `withIwrAdjustments`, which adjusts the target's prepared `attributes.resistances/weaknesses/immunities`, calls the original synchronously (the system reads them before its first `await`), and restores immediately. `strike-equipment-riders.mjs`'s `hardnessReductionFor` delegates to the registry. Aura adjustments are **derived at damage time** from the living bearers' passive items (no register/unregister bookkeeping to go stale); timed adjustments live in a combat flag.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e 8.5.0, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-iwr-adjustments-design.md`

## Global Constraints

- **Erosion Aura text:** creatures and objects in the emanation "have their Hardness and resistances reduced by 10"; radius from the item (default 120 ft), the bearer is excluded (`includeSelf: false`), measured edge to edge in squares as `gapSquares` does today (`strike-equipment-riders.mjs`). Multiple Erosion Auras do **not** stack (#979 behavior): adjustments of the same `kind` carrying the same `stackKey` count once (the largest), different `stackKey`s sum. Erosion Aura's `stackKey` is `"Erosion Aura"`.
- **Seam:** the adjustment applies only when `damage` is a roll and `skipIWR` is not true; plain-number damage, persistent damage ticks that already skip IWR, and direct HP updates are untouched (RAW).
- **Synchronous window:** adjust -> `original.call(this, args)` -> restore, with no `await` between adjust and restore (`applyIWR` runs before `applyDamage`'s first `await`); restore also in a `finally`; on any exception the original is still called with unmodified data and the error logged. The adjusted values never leak (a Task 2 test reads the collections after the call and during a second concurrent call).
- **Resistance arithmetic:** `value = max(0, value - amount)`; an entry that reaches 0 is removed from the view; `types: "all"` matches every resistance; an array of types matches entries whose `type` is in it. Exceptions/doubleVs on entries are untouched.
- **Fallback is "no change":** if the shape check (resistances/weaknesses/immunities are iterable arrays of objects with a `type`, resistances/weaknesses with numeric `value`) fails at install or on a call, adjustments are skipped, a one-time GM whisper per session says so, and the gate `VERIFIED_INTERCEPT_PF2E_VERSIONS` (8.5.0) plus the kill switch of #963 apply to the adjustment layer too.
- **GM whisper** when an adjustment changed an application: `<Source> reduced <target>'s <type> resistance <old> -> <new>` (one line per changed entry, escaped HTML).
- Remove the #979 "resistance reduction is not modeled" GM note and its `erosionAuraResistanceNoted` flag from `applyErosionAuraTurnStart`.
- **Architecture impact:** one new module (`scripts/iwr-adjustments.mjs`) imported by `reaction-intercept.mjs` and `strike-equipment-riders.mjs`; run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.3 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Damage applied while the **bearer is defeated** or the target is **just outside** the radius gets no adjustment (Task 1 test).
- A resistance reduced to 0 must disappear from the view and **come back exactly** afterward, including its `exceptions` and object identity (Task 2 test).
- An exception inside the view adjustment must still call the original `applyDamage` with the original data (Task 3 test).
- Two overlapping damage applications on different targets never observe each other's adjusted values (Task 3 test with interleaved fake `applyDamage`).
- A creature with **no resistances** or an actor whose IWR collections have an unexpected shape is untouched and does not throw (Task 2 test).

---

### Task 1: The registry and aura sources (pure)

**Files:**
- Create: `scripts/iwr-adjustments.mjs`
- Test: `tests/iwr-adjustments.test.mjs` (new)

**Interfaces:**
- Adjustment: `{ source: string, stackKey: string, kind: "resistanceReduction" | "hardnessReduction" | "immunityIgnore" | "weaknessAdd", amount?: number, types: string[] | "all", appliesTo?: "creatures" | "objects" | "both" }` plus, for `weaknessAdd`, `type: string`.
- `AURA_ADJUSTMENT_SOURCES`: frozen map `abilityName -> (item) -> { radiusFeet, adjustments: Adjustment[] } | null`. Entry `"Erosion Aura"` reuses `parseErosionAura(item)` (move/export it so this file imports nothing from `dungeon-combat.mjs`; if `parseErosionAura` stays in `strike-equipment-riders.mjs`, this file takes it as a parameter on the source function instead -- decide by import direction: `iwr-adjustments.mjs` must not import `strike-equipment-riders.mjs`, so **move `parseErosionAura`, `EROSION_AURA`, `EROSION_AURA_HARDNESS_REDUCTION`, `gapSquares` into `iwr-adjustments.mjs` and re-export them from `strike-equipment-riders.mjs`** so existing imports and tests keep working) returning `{ radiusFeet: aura.radiusFeet, adjustments: [{ source: "Erosion Aura", stackKey: "Erosion Aura", kind: "resistanceReduction", amount: 10, types: "all", appliesTo: "creatures" }, { ..., kind: "hardnessReduction", amount: 10, types: "all", appliesTo: "both" }] }`; `null` if the item does not parse (all-or-nothing, as today).
- `adjustmentsFor(combat, target, { timed = [], worldTime = game.time?.worldTime } = {}) -> Adjustment[]` (pure over combat data): for every living combatant (not the target itself) whose actor has an action item named in `AURA_ADJUSTMENT_SOURCES` that parses, include its adjustments when `gapSquares(bearer.token, target.token, gridSize) <= floor(radiusFeet / gridDistanceFt) + 1e-6`; plus every `timed` entry `{ targetTokenId | targetActorId, expiresAtWorldTime, adjustment }` that matches the target and is unexpired. Result is de-duplicated per kind by `stackKey` (largest `amount` wins), different `stackKey`s kept.
- `summarize(adjustments, kind, { type } = {}) -> number`: sum over distinct `stackKey` of `amount` for entries of `kind` whose `types` is `"all"` or includes `type`.
- `getTimedAdjustments(combat) -> entry[]` / `addTimedAdjustment(combat, entry) -> Promise` / `pruneTimedAdjustments(combat, worldTime) -> Promise` over the combat flag `flags.pf2e-dungeon-crawl.iwrTimed` (array); combat end clears it with the other combat flags (find the existing combat-end cleanup next to `cleanupAgentSelfEffects` and add `unsetFlag`).

- [x] **Step 1: Write failing tests** (fake combat with combatants carrying `token {x,y,width,height}`, `isDefeated`, `actor.itemTypes.action`): aura applies inside radius and not one square beyond (120 ft / 5 ft = 24 squares); bearer excluded from its own aura; defeated bearer gives nothing; two Erosion Auras count once (`summarize` returns 10), an Erosion Aura plus a timed `stackKey: "curse"` reduction of 5 sums to 15; `types` filtering for `summarize` (`type: "fire"` vs array `["cold"]`); expired timed adjustment dropped; an unparseable Erosion Aura item gives no adjustments; the re-exports (`parseErosionAura` from `strike-equipment-riders.mjs`) still equal the moved functions.
- [x] **Step 2: Run** `npx vitest run tests/iwr-adjustments.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; keep the moved functions byte-identical in behavior.
- [x] **Step 4: Run** `npx vitest run tests/iwr-adjustments.test.mjs tests/strike-equipment-riders-passive.test.mjs tests/equipment-damage-apply.test.mjs tests/dungeon-combat-equipment-seams.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/iwr-adjustments.mjs scripts/strike-equipment-riders.mjs tests/iwr-adjustments.test.mjs
git commit -m "#1052: IWR adjustment registry with aura sources and timed entries"
```

---

### Task 2: The in-memory IWR view (apply / restore)

**Files:**
- Modify: `scripts/iwr-adjustments.mjs`
- Test: `tests/iwr-adjustments-view.test.mjs` (new)

**Interfaces:**
- `iwrShapeOk(actor) -> boolean`: `attributes.resistances`, `.weaknesses`, `.immunities` are arrays (or have `Symbol.iterator` **and** `length`) -- **first discover the installed shape**: in the installed PF2e 8.5.0 `attributes.resistances` is a plain array of `Resistance` instances (fields `type`, `value`, `exceptions`, `doubleVs`); confirm with `grep -n "class Resistance\|resistances =" <pf2e>/pf2e.mjs` (or `foundry-rest` skill against the live world) and record in the code comment how weaknesses and immunities look and how `applyIWR` reads them; a synthetic weakness is pushed as `{ type, value, exceptions: [], source: "<adjustment source>" }` if `Weakness` instances are only duck-read by `applyIWR`, otherwise constructed through the same class (`actor.attributes.weaknesses[0]?.constructor`).
- `applyViewAdjustments(actor, adjustments) -> { restore: () => void, changes: [{ kind, type, from, to }] }`: mutates the actor's prepared arrays in place as in the spec (reduce/remove matching resistances by `summarize`d amount, mark matching immunities ignored by removing them from the array and remembering them, push synthetic weaknesses); `restore()` puts back **the original array contents in their original order and the same entry objects** (snapshot `slice()` of each array; restore via `array.splice(0, array.length, ...snapshot)`) and restores each mutated entry's `value`. `restore` is idempotent. No adjustment or an actor without matching entries returns a no-op restore and `changes: []`.

- [x] **Step 1: Write failing tests** with fake actors whose arrays hold plain objects: partial reduction (fire 10 -> 5 with 5), reduction to zero removes the entry and `restore` brings back the same object with its `exceptions`; `types: ["fire"]` leaves cold untouched; immunity ignored then restored in order; synthetic weakness added then removed; `restore` twice is safe; shape-broken actor (resistances undefined) returns a no-op without throwing; `changes` lists `{ kind: "resistanceReduction", type: "fire", from: 10, to: 0 }`.
- [x] **Step 2: Run** `npx vitest run tests/iwr-adjustments-view.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/iwr-adjustments.mjs tests/iwr-adjustments-view.test.mjs
git commit -m "#1052: temporary in-memory IWR view with exact restore"
```

---

### Task 3: Wire the `applyDamage` wrapper

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`installApplyDamageWrapper`, ~line 500), `scripts/iwr-adjustments.mjs` (`withIwrAdjustments`)
- Test: `tests/reaction-intercept-iwr.test.mjs` (new; model the harness on the existing `installApplyDamageWrapper` tests -- `grep -ln installApplyDamageWrapper tests`)

**Interfaces:**
- `withIwrAdjustments(actor, args, callOriginal, { combat, adjustments, onChange }) -> Promise` in `iwr-adjustments.mjs`: if `args?.damage` is not a roll (`typeof args.damage === "number"`) or `args.skipIWR` or `adjustments` has no IWR-relevant kinds or `!iwrShapeOk(actor)`, returns `callOriginal(args)`. Otherwise `const { restore, changes } = applyViewAdjustments(...)`, `let promise; try { promise = callOriginal(args); } finally { restore(); }`, calls `onChange(changes)` (fire-and-forget GM whisper) and returns `promise`. Any exception from applying the view: restore, log, `return callOriginal(args)`.
- In `installApplyDamageWrapper`, define `const callOriginal = (a) => withIwrAdjustments(this, a, (b) => original.call(this, b, ...rest), ctx)` where `ctx` resolves the module combat for the target (the same lookup `interceptDamage` does -- extract that lookup into a small helper `moduleCombatFor(actor, args)` and reuse it) and `adjustments = adjustmentsFor(combat, targetCombatant, { timed: getTimedAdjustments(combat) })`; use `callOriginal` in **both** return paths (the plain `original.call(this, adjusted, ...rest)` path and the `applyDamageWithProtection` `applyDamage: (a) => ...` lambda, so ally protection's own call is adjusted too). No combat / no module combat / interception disabled by the kill switch -> `callOriginal` degrades to the original call.
- One-time GM whisper when the shape check fails (module-level `warnedIwr` flag), and the "reduced ... -> ..." line from `changes`.

- [x] **Step 1: Write failing tests**: fake original `applyDamage` that reads `actor.attributes.resistances` synchronously, then awaits, then reads again: the first read sees the adjusted values, the second (post-`await`) sees the original (proving the restore happened synchronously); the post-call actor state equals the pre-call state; interleaved calls on two targets never see each other's data; a thrown error from the adjust step still calls the original with the original args and restores; plain-number damage and `skipIWR` bypass; the shape-broken actor bypasses and whispers once across two calls; the ally-protection lambda path also runs inside the adjusted window; kill switch off -> original untouched.
- [x] **Step 2: Run** `npx vitest run tests/reaction-intercept-iwr.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/reaction-intercept*.test.mjs tests/iwr-adjustments*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/reaction-intercept.mjs scripts/iwr-adjustments.mjs tests/reaction-intercept-iwr.test.mjs
git commit -m "#1052: applyDamage wrapper applies IWR adjustments inside the synchronous window"
```

---

### Task 4: Hardness through the registry; Erosion Aura cleanup

**Files:**
- Modify: `scripts/strike-equipment-riders.mjs` (`hardnessReductionFor`, `auraHardnessReduction`), `scripts/dungeon-combat.mjs` (`applyErosionAuraTurnStart`, ~line 8892), `scripts/iwr-adjustments.mjs`
- Test: `tests/strike-equipment-riders-passive.test.mjs` / `tests/equipment-damage-apply.test.mjs` (update), `tests/dungeon-combat-equipment-seams.test.mjs` (update)

**Interfaces:**
- `hardnessReductionFor(combat, target) -> number` becomes `summarize(adjustmentsFor(combat, target, { timed: getTimedAdjustments(combat) }), "hardnessReduction")` (same signature, same value 0 or 10 for Erosion Aura, so every #979/#1051 call site and test keeps working). `auraHardnessReduction` stays exported for the turn-start damage gate (it measures the aura membership; keep it, implemented over the same `gapSquares`).
- Items on the ground inside the aura (#1051's unattended items): `hardnessReductionFor` for a loot-token target uses that token's position (the target argument is a combatant-like `{ token }`; #1051's collector passes the loot token wrapper `{ id, token }`).
- Remove the `erosionAuraResistanceNoted` note and flag from `applyErosionAuraTurnStart` and its doc comment ("not modeled (#1052)").
- **Hazard / structure Hardness:** the system applies hazard Hardness inside `applyDamage` from `actor.system.attributes.hardness`. Discover whether that value is read synchronously before the first `await` (read `ActorPF2e#applyDamage` in the installed system); if yes, extend `applyViewAdjustments` to temporarily lower it by `summarize(..., "hardnessReduction")` for actors with `type === "hazard"` (restore exactly; `appliesTo: "objects" | "both"` only), with a test; if it is read elsewhere, leave hazards unchanged and note it in the PR and on the issue.

- [ ] **Step 1: Write failing tests**: existing Erosion Aura Hardness tests pass unchanged; a second Erosion Aura does not stack; a timed `hardnessReduction` of 5 adds to Erosion's 10; the turn-start no longer whispers the resistance note and no longer sets `erosionAuraResistanceNoted`; (if hazard Hardness is system-read synchronously) hazard Hardness 10 inside the aura reads 0 during the call and 10 afterward.
- [ ] **Step 2: Run** `npx vitest run tests/strike-equipment-riders-passive.test.mjs tests/equipment-damage-apply.test.mjs tests/dungeon-combat-equipment-seams.test.mjs`. Expected: FAIL (new assertions only).
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/strike-equipment*.test.mjs tests/equipment-damage*.test.mjs tests/iwr-adjustments*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1052: Hardness reduction through the IWR registry; drop the not-modeled note"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `iwr-adjustments.mjs` to the dependency diagram (imported by `reaction-intercept.mjs` and `strike-equipment-riders.mjs`) and a subsystem sentence on the adjust-call-restore window.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1052: docs and version for IWR adjustments"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With a guthallath (Erosion Aura) in combat: a fire-resistant (resistance 10) creature inside 120 ft takes fire damage with the resistance reduced to 0 (GM whisper "Erosion Aura reduced ... fire resistance 10 -> 0"); the same creature outside 120 ft takes normal reduced damage; the creature's sheet shows its resistance unchanged before and after; Hardness on a PC's steel shield inside the aura is reduced by 10 in `applyEquipmentDamage`. Confirm no console errors about the wrapper.

## Self-review

- Spec coverage: registry kinds/scopes (Task 1), view adjustment with exact restore (Task 2), wrapper seam with synchronous window, fallback and kill switch (Task 3), Hardness through one source of truth + Erosion cleanup (Task 4), docs (Task 5); announcements via the GM whisper; error handling (restore in `finally`, original always called, one-time warning) in Task 3.
- Deviations (planning-time): aura adjustments are **derived at damage time** from living bearers' passive items rather than registered/unregistered on combat join/leave (same observable behavior, no stale entries); timed adjustments are stored in a combat flag (not module memory) so they survive a reload and are cleared at combat end; the spec's "effect item that carries the display" for timed adjustments is left to the first consuming ability (none are added here); same-`stackKey` entries do not stack, preserving #979's no-stacking rule for Erosion Auras.
- Names consistent: `iwr-adjustments.mjs`, `adjustmentsFor`, `summarize`, `applyViewAdjustments`, `withIwrAdjustments`, `iwrShapeOk`, `getTimedAdjustments`, `addTimedAdjustment`, `hardnessReductionFor`, `stackKey`.
