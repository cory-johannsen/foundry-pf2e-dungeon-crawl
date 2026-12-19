# Suspend Soul and Brand of the Impenitent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses the Quintessivore's Suspend Soul (freezes a dying creature's HP and dying value for 10 minutes, a magical heal rolls a new save) and the Balisse's Brand of the Impenitent (the pack effect with a save-dependent duration plus a 2-point cut to all resistances), each as a reviewed ability pinned by text.

**Architecture:** New `scripts/suspend-soul.mjs` (the freeze effect, a `preUpdateActor`/`updateActor` revert guard in the stashed-HP pattern of `fated-duel-guards.mjs`, and the magical-healing check called from the `applyDamage` wrapper through one call-through line) and new `scripts/brand-of-impenitent.mjs`. Both read one reviewed table `data/npc-suspend-brand.json` (validator, loader, matcher after `npc-strike-save.mjs`). The resistance cut uses the effect-carried IWR adjustments: `adjustmentsFor` reads `flags[MODULE_ID].iwrAdjustments` of the target's own effects (the small addition #2746's plan makes in `iwr-adjustments.mjs`: **whichever of #2746 and #2766 lands first adds it, the second reuses it**; Task 2 Step 1 checks). `dungeon-combat.mjs` and `reaction-intercept.mjs` get call-through and deps-bag lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-suspend-soul-brand-design.md`. Refs #2766, #2381, #1613, #1574. Generate Sphere is left out (#2981).

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Suspend Soul, Quintessivore** `0e46ecc0c8bf85` (1 action, arcane): "The quintessivore suspends the life processes of a dying creature within 15 feet of it. The creature can't decrease or increase its HP or dying value for 10 minutes. The creature can attempt a Will save (DC 29) to avoid this effect. If the creature receives magical healing, it can attempt a new save, ending the effect and being healed normally on a success. The effect ends if the quintessivore uses Suspend Soul again."
  - **Brand of the Impenitent, Balisse** `1e6e0df55038ce` (2 actions, curse/divine; once per day): "The balisse marks a creature within their confessor's aura as irredeemable. They can do so only after a failed attempt to convince the creature to repent. The touched creature takes a -1 status penalty to AC and saves, reduces all its resistances by 2, and gains weakness 2 to holy. The duration depends on the target's Will save (DC 26). Critical Success The creature is unaffected. Success The duration is 1 round. Failure The duration is 1 day. Critical Failure The duration is unlimited." Its linked pack effect is `Effect: Brand of the Impenitent` (`bestiary-effects/effect-brand-of-the-impenitent.json`: the -1 and the holy weakness 2; Task 2 Step 1 prints its id and rules).
- **Suspend Soul (spec 1, Task 1):** offered only against a creature within 15 feet that is dying (`system.attributes.dying.value >= 1`) and not already suspended by this effect. The target rolls Will DC 29: a success or critical success applies nothing (the text has no degree table). A failure creates the module effect `Suspend Soul` on the target: `flags[MODULE_ID].suspendSoul = { sourceActorId, frozenHp, frozenDying, expiresAtWorldTime: now + 600 }`, `system.duration { value: 10, unit: "minutes" }`. **Any earlier Suspend Soul effect from the same quintessivore is deleted first** ("ends if the quintessivore uses Suspend Soul again"). **Guard:** `preUpdateActor` stashes HP and dying only while the actor has the effect, and `updateActor` puts both back to the frozen values (marker option `pf2edcSuspendRevert` so its own write is not re-processed), blocking damage, recovery checks and rest; the guard runs for every client's write, active GM applies the revert. **Magical healing:** the `applyDamage` wrapper calls `suspendedHealing(actor, args)` before the original: when `args.damage` is a healing application on an actor with the effect and the roll's traits (as #2763's cursed-healing reads them) include `magical` or any of `arcane`, `divine`, `occult`, `primal`, the target rolls a new Will DC 29 save: a success deletes the effect and the healing applies normally; a failure blocks that healing (the original is not called with a heal, the card says why). Non-magical healing is never rolled: it is blocked by the guard. Expiry and combat end: the effect is deleted at `expiresAtWorldTime` (the `updateWorldTime` sweep, the #2746 hook if present, else its own registration). A PC target's save is a GM whisper asking the GM to roll (as #2381).
- **Brand (spec 2, Task 2):** a reviewed entry with cost 2, `frequency { max: 1, per: "day" }` (tracked on the #1817 actor flag the worker finds in Step 1), a card toggle `repented` (default off) that the GM sets after the social attempt: **offered only with the toggle on**, to a creature within the balisse's confessor's aura (20 feet) that it has touched (the touched requirement is satisfied by adjacency/reach: the target must be within the balisse's reach) and not already branded. Will DC 26: critical success nothing; success: the effect for **1 round**; failure: **1 day** (86400 s); critical failure: **unlimited** (no expiry). Effect: the pack effect `Effect: Brand of the Impenitent` created on the target with the duration above, plus `flags[MODULE_ID].iwrAdjustments = [{ source: "Brand of the Impenitent", stackKey: "brand-of-the-impenitent", kind: "resistanceReduction", amount: 2, types: "all", appliesTo: "creatures" }]` (the shape of the Erosion Aura entry, `iwr-adjustments.mjs` ~67), derived at damage time from the effect so deleting it (expiry, counteract, end) removes the cut.
- **AI (spec 4):** Suspend Soul against a dying creature in range not already suspended; Brand only with the toggle set and a target not already branded.
- **Display (spec 5):** the cards name the save, the duration, the effect and the 10-minute end.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2766, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| HP and dying | `system.attributes.hp.value`, `system.attributes.dying.value` | derived from the same source fields on live actors; the guard reads the update's `changes.system.attributes.hp.value` and dying writes (dying is also a condition item value: Task 1 Step 1 prints how a PC's dying is changed live: item update versus attribute) |
| healing application | n/a | `applyDamage({ damage })`, negative total or a `DamageRoll` with `options.traits`; Task 1 Step 1 prints a live Heal's arguments (shared with #2763) |
| IWR | `system.attributes.resistances` | `actor.attributes.resistances` Array of `{ type, value }` (read by the adjustment layer) |
| frequency / once per day | `system.frequency { max, per }` | the #1817 actor flag; Task 2 Step 1 prints its live shape |
| effect | n/a | embedded `effect` with module flags; the pack effect's id from Task 2 Step 1 |

Type branches: dying versus not dying; first versus repeated use; magical versus non-magical heal; success versus failure of the new save; each Brand degree; a target with no resistances.

## Review Focus

- A suspended creature's HP and dying cannot change by damage, recovery checks, rest or non-magical healing (Task 1).
- A magical heal rolls a new save; a success lifts the effect and heals normally, a failure blocks the heal; a non-magical heal never rolls (Task 1).
- Brand is never offered without the repent toggle and only once per day; each degree gives its duration; all resistances fall by 2 only while the effect exists (Task 2).
- A changed text disables its row only (Tasks 1-2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's test runs the real table, executors, guard and the `applyDamage` wrapper on live-shaped actors (stubbed saves); it must fail while any row, hook or call-through line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** letting damage change HP while suspended (Task 1); rolling a save for a non-magical heal (Task 1); offering Brand without the toggle (Task 2); leaving the resistance cut after the effect is deleted (Task 2); changed hash (Tasks 1-2).

---

### Task 1: Suspend Soul

**Files:** Create `scripts/suspend-soul.mjs` (`validateSuspendBrandTable`, `loadSuspendBrandTable`, `getSuspendBrandTable`, `setSuspendBrandTable`, `suspendSoulEntries`, `executeSuspendSoul`, `suspendSoulEffect`, `stashSuspendHp`, `handleSuspendRevert`, `suspendedHealing`, `sweepSuspensions`, `registerSuspendHooks`), `data/npc-suspend-brand.json` (Suspend Soul row now, Brand row in Task 2); modify `scripts/reaction-intercept.mjs` (**one call-through line** in `wrapped`, before `callOriginal`), `scripts/module.mjs` (`safeRegister` the hooks), `scripts/dungeon-combat.mjs` (deps and the four candidate-family places). Test: `tests/suspend-soul.test.mjs`, `tests/suspend-soul-table.test.mjs`; regression `tests/reaction-intercept*.test.mjs`, `tests/fated-duel*.test.mjs`.

**Interfaces:** `suspendedHealing(actor, args, deps) -> Promise<args | null>` (null: the heal is blocked); `executeSuspendSoul(combat, combatant, candidate, deps) -> Promise<{ performed, text, tone, gmNote? }>`; never throw.

- [ ] **Step 1 (live gate, read-only):** print the hash (expect `0e46ecc0c8bf85`; a mismatch stops the task), how dying is changed live for a PC and an NPC (and which update the guard must intercept), and a live Heal's `applyDamage` arguments and roll traits; paste on #2766.
- [ ] **Step 2: Write the failing tests** from Review Focus plus the spec's testing list (reuse ends the first effect; a non-dying target is not offered; expiry at 10 minutes; changed text drops the entry; a throwing step never blocks a normal update). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/suspend-soul.test.mjs tests/suspend-soul-table.test.mjs tests/reaction-intercept*.test.mjs tests/fated-duel*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2766: Suspend Soul`).

### Task 2: Brand of the Impenitent

**Files:** Create `scripts/brand-of-impenitent.mjs` (`brandEntries`, `executeBrand`, `brandEffect`); modify `data/npc-suspend-brand.json` (the Brand row), `scripts/iwr-adjustments.mjs` (**only if #2746 has not added** the effect-carried `iwrAdjustments` read), `scripts/dungeon-combat.mjs` (deps and candidate-family lines). Test: `tests/brand-of-impenitent.test.mjs`; regression `tests/iwr-adjustments*.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** print the hash (expect `1e6e0df55038ce`), the pack effect's id and rules, the #1817 once-per-day flag shape, and whether `adjustmentsFor` already reads effect-carried `iwrAdjustments` (merged #2746) or not; paste on #2766.
- [ ] **Step 2: Write the failing tests:** each degree's duration (critical success none, success 1 round, failure 1 day, critical failure unlimited); the -1 and holy weakness come from the pack effect; with the effect all resistances fall by 2 for damage to that actor and not after it is deleted; once per day holds; unavailable without the toggle or outside 20 feet/reach or on an already-branded target. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/brand-of-impenitent.test.mjs tests/iwr-adjustments*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2766: Brand of the Impenitent`).

### Task 3: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/suspend-brand-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-2 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (two new `scripts/` files, a table, hooks, imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Quintessivore Suspends a dying PC (HP and dying frozen, a Heal rolls a new save); a Balisse Brands a PC after the toggle. Note results on the ticket. **Step 7: Commit** (`#2766: wire suspend soul and brand`).

---

## Gate

- **Architecture impact:** two new `scripts/` files, a table, hooks; Task 3 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Design points (review notes):** (1) magical healing is recognised by the roll's tradition or `magical` traits; (2) the repent attempt is a GM toggle; (3) Generate Sphere is left out (#2981); (4) the effect-carried IWR read is shared with #2746, whichever lands first adds it; (5) a Suspend Soul success applies nothing because the text has no degree table.
- **Ordering:** Task 1, then 2, then 3. `reaction-intercept.mjs`, `module.mjs` and `iwr-adjustments.mjs` seams overlap #2746 and #2763: run one at a time.
