# Propel Sphere: Bypass Immunities Only Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Propel Sphere's damage ignores the target's immunities only; its resistances and weaknesses apply (pack text: "regardless of its normal immunities"). #2981's `skipIWR` bypass, which also dropped resistances and weaknesses, goes.

**Architecture:** A module-owned, one-shot key `pf2edcIwr` rides in the `applyDamage` args. The #963 wrapper's `iwrContext` (`scripts/reaction-intercept.mjs`) merges it into the adjustments inside the wrapper's own synchronous window, using the #1052 `immunityIgnore` kind, and strips it before pf2e sees the args. `applyBasicSaveDamage` gains an `iwrBypass` option that passes the key.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-propel-sphere-immunity-only-bypass-design.md` (Refs #3329, #2981, #1052, #963).

**Depends on:** nothing unmerged.

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): the only edit is the same-size change in `applyBasicSaveDamage` (line ~10793-10809): one destructured option and one spread line.
- The key is exactly `pf2edcIwr: [{ source: "Propel Sphere", kind: "immunityIgnore", types: "all", appliesTo: "both" }]`.
- The adjust, call and restore sequence stays synchronous (`withIwrAdjustments`); a per-call wrap around `actor.applyDamage` is NOT used (the wrapper awaits before pf2e reads the arrays, so the view would already be restored).
- The key is stripped before the original `applyDamage` is called, on every path (plain, `__allyProtection`).
- `skipIWR` remains for its other callers (heals); only the sphere stops using it.
- Agents never bump `module.json`. Architecture impact none; deployment impact world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| target IWR collections | `actor.attributes.immunities / resistances / weaknesses` are prepared arrays of class instances (`type`, numeric `value` on the latter two); `iwrShapeOk` tests them | iwr-adjustments.mjs:215; `applyViewAdjustments` mutates them in place and restores |
| args | `applyDamage({ damage: DamageRoll, token, outcome, rollOptions?: Set, ...pf2edcIwr })`; `damage` is a roll object, never a number, for the sphere | `applyBasicSaveDamage`, dungeon-combat.mjs:10803 |
| interception result | `interceptDamage` returns `{ ...args, shieldBlockRequest: true }` (reaction-intercept.mjs:728) or null: spread keeps unknown keys; the sphere passes no `item` so it returns null and the original args are used | reaction-intercept.mjs:702-728 |
| wrapper presence | `CONFIG.Actor.documentClass.prototype.applyDamage.__pf2edcWrapped === true` once installed (line 845) | reaction-intercept.mjs:804 |

## Review Focus

- The wrapper is not installed (interception verification failed): the key would reach pf2e as an ignored unknown arg and an immune target would take nothing. Task 2 falls back to `skipIWR` with the old deviation note in that case.
- A non-sphere `applyDamage` call: no key, byte-for-byte the same path.
- The `__allyProtection` (Repent/Shield) path: the key is stripped from `clean` too.
- A shape-broken actor (`iwrShapeOk` false): plain call, one GM whisper, damage still lands.
- A target immune to fire with fire resistance 5: takes damage minus 5, not full and not zero.

## File Structure

- Modify `scripts/reaction-intercept.mjs` (`iwrContext`, the wrapper's `callOriginal`).
- Modify `scripts/dungeon-combat.mjs` (`applyBasicSaveDamage`, same-size).
- Modify `scripts/pleroma-spheres.mjs`, `data/npc-pleroma-spheres.json` (note text).
- Tests: `tests/reaction-intercept-iwr.test.mjs`, `tests/pleroma-spheres-propel.test.mjs`, `tests/dungeon-combat-cast-remaining-saves.test.mjs`, `tests/pleroma-spheres-table.test.mjs`.

---

### Task 1: The wrapper honours a one-shot immunity bypass

**Files:**
- Modify: `scripts/reaction-intercept.mjs`
- Test: `tests/reaction-intercept-iwr.test.mjs`

**Interfaces:**
- Produces: `IWR_ARGS_KEY = "pf2edcIwr"` exported from `reaction-intercept.mjs`; `iwrContext(actor, args)` now also returns the key's adjustments; the wrapper never passes `pf2edcIwr` to the original.

- [ ] **Step 1: Write the failing tests** in `tests/reaction-intercept-iwr.test.mjs` using its existing `mkActor` / installed-wrapper harness, with live class-instance IWR entries (the `iwr-adjustments` fixtures):
  - fire-immune target with fire resistance 5, key present, original records the view: during the original call `immunities` has no fire entry and `resistances` still has fire 5; afterwards both are restored (same entries, same order).
  - immune target with no resistance: the view lacks the immunity during the call.
  - a weakness is untouched by the key.
  - the args the original receives have no `pf2edcIwr` property (plain path and `__allyProtection` path).
  - a call without the key and a target with no module combat: no adjustment, args identical.
  - the key is honoured with no module combat and with `interceptionEnabled` false (the module's own damage, the wrapper installed).
  - a shape-broken actor: plain call, the broken-shape whisper once.
  - a malformed key (not an array, entries of another kind) is ignored.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/reaction-intercept-iwr.test.mjs`
Expected: new cases FAIL.

- [ ] **Step 3: Implement.** In `iwrContext`, first read `args?.[IWR_ARGS_KEY]` and keep only entries with `kind === "immunityIgnore"` (a closed list, so the key cannot carry a resistance reduction); compute the existing combat adjustments only when the layer is on and a module combat is found, otherwise `[]`; return `adjustments: [...combatAdjustments, ...keyAdjustments]` with the same `onShapeBroken` and `onChange` (target name falls back to `actor.name` with no combat), and `{}` only when both lists are empty. In the wrapper's `callOriginal`, strip the key: `const { [IWR_ARGS_KEY]: _k, ...clean } = a ?? {}` (a non-object `a` passes through unchanged), compute the context from `a` (key still present), and call `withIwrAdjustments(this, clean, (b) => original.call(this, b, ...rest), ctx)`. The `__allyProtection` branch already routes through `callOriginal`.

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/reaction-intercept-iwr.test.mjs tests/reaction-intercept-damage.test.mjs tests/reaction-intercept-core.test.mjs tests/iwr-adjustments.test.mjs tests/iwr-adjustments-view.test.mjs tests/iwr-effect-adjustments.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/reaction-intercept.mjs tests/reaction-intercept-iwr.test.mjs
git commit -m "feat(#3329): the applyDamage wrapper honours a one-shot immunity bypass in the args"
```

---

### Task 2: Propel Sphere uses it; the deviation goes

**Files:**
- Modify: `scripts/dungeon-combat.mjs:10793-10809`, `scripts/pleroma-spheres.mjs`, `data/npc-pleroma-spheres.json`
- Test: `tests/pleroma-spheres-propel.test.mjs`, `tests/dungeon-combat-cast-remaining-saves.test.mjs`, `tests/pleroma-spheres-table.test.mjs`

**Interfaces:**
- Consumes: `IWR_ARGS_KEY` and the adjustment shape from Task 1.
- Produces: `applyBasicSaveDamage(..., { iwrBypass })` where `iwrBypass` is an adjustments array (default null); `PROPEL_IMMUNITY_BYPASS` exported from `pleroma-spheres.mjs` (the one array above).

- [ ] **Step 1: Write the failing tests.**
  - `dungeon-combat-cast-remaining-saves.test.mjs`: `applyBasicSaveDamage(roll, "failure", target, null, { iwrBypass })` calls `applyDamage` with `pf2edcIwr` equal to the array and without `skipIWR`; without the option the call has no `pf2edcIwr`; the existing `skipIWR` case still passes.
  - `pleroma-spheres-propel.test.mjs`: the sphere's damage call passes `{ iwrBypass: PROPEL_IMMUNITY_BYPASS }` and no `skipIWR`; when the wrapper is absent (`deps.wrapperInstalled()` false) it falls back to `{ skipIWR: true }` and the GM note says resistances and weaknesses were ignored too.
  - `pleroma-spheres-table.test.mjs`: the Propel Sphere note reads "ignores the creature's immunities; its resistances and weaknesses apply" and no longer mentions `skipIWR`.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/pleroma-spheres-propel.test.mjs tests/dungeon-combat-cast-remaining-saves.test.mjs tests/pleroma-spheres-table.test.mjs`
Expected: new cases FAIL.

- [ ] **Step 3: Implement.** `applyBasicSaveDamage`: add `iwrBypass = null` to the options destructure and one spread line `...(iwrBypass ? { pf2edcIwr: iwrBypass } : {}), // #3329` beside the `skipIWR` line; no other change there. `pleroma-spheres.mjs`: export `PROPEL_IMMUNITY_BYPASS` (frozen array above); at line ~496 call `deps.applyBasicSaveDamage(roll, outcome, victim, combatant, deps.wrapperInstalled?.() === false ? { skipIWR: true } : { iwrBypass: PROPEL_IMMUNITY_BYPASS })`; add a default `wrapperInstalled` dep reading `CONFIG.Actor.documentClass.prototype.applyDamage.__pf2edcWrapped`; when it falls back, append to the card note that resistances and weaknesses were ignored too. Remove the header comment naming `skipIWR` as "the system's only immunity bypass" (lines 20 and 26) and rewrite them. `data/npc-pleroma-spheres.json` line 35: replace the note with "The damage ignores the creature's immunities as the text says (the module's immunity-only bypass); its resistances and weaknesses apply. #2981's wider bypass is retired by #3329." The table has a `descriptionHash` on the pack text, not on the note, so no hash changes; confirm by running the table test.

- [ ] **Step 4: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/pleroma-spheres-propel.test.mjs tests/pleroma-spheres.test.mjs tests/pleroma-spheres-lifetime.test.mjs tests/pleroma-spheres-table.test.mjs tests/pleroma-spheres-wiring.test.mjs tests/dungeon-combat-cast-remaining-saves.test.mjs tests/heal-args.test.mjs tests/strike-damage-guard.test.mjs tests/damage-roll-alter-guard.test.mjs`
Expected: PASS. Then every test that `readFileSync`s `dungeon-combat.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the shared lock.

- [ ] **Step 5: Ops-verifier live check (not the worker), zz scratch scope, `noRewards`, `holdAi`.** A scratch target immune to void (or vitality) with resistance 5 to it: its HP drops by the roll minus 5 after a failed Fortitude save, and an immune target without resistance takes the full roll. First confirm `applyDamage.__pf2edcWrapped` is true live.

- [ ] **Step 6: Commit**

```bash
git add scripts/dungeon-combat.mjs scripts/pleroma-spheres.mjs data/npc-pleroma-spheres.json tests/pleroma-spheres-propel.test.mjs tests/dungeon-combat-cast-remaining-saves.test.mjs tests/pleroma-spheres-table.test.mjs
git commit -m "fix(#3329): Propel Sphere bypasses immunities only, resistances and weaknesses apply"
```

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none (no import change).
- Ops-verifier live check (Task 2 Step 5) before close; the ticket goes to `verification`.
- Separate, not in this plan: Crush Chitin's resistance bypass (dungeon-combat.mjs:13597) has the same restored-too-early problem; the specifier already reported it to the reporter.

## Self-review

- Spec coverage: key in the args (Task 1); `iwrContext` merge inside the synchronous window and honoured with no combat, key stripped (Task 1); `skipIWR` leaves the sphere call, same-size edit (Task 2); deviation removed, note and comments rewritten (Task 2); `interceptDamage` keeps unknown keys, verified in the Live data shape table and pinned by the strip tests; tests cover each listed case.
- Addition beyond the spec, stated: a wrapper-absent fallback to `skipIWR`, so an unverified interception layer never makes the sphere harmless against immune creatures.
- Types: `IWR_ARGS_KEY`, `iwrBypass`, `PROPEL_IMMUNITY_BYPASS` are each defined once and reused.
