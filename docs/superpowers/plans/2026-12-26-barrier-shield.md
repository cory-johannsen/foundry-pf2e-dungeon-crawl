# Barrier Shield Implementation Plan (patched: player-cast Shields)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Barrier Shield (Spell Trickster) for a PLAYER-cast Shield: a caster-held effect that acts as Take Cover's feature (standard cover only, never greater alone), ends with the Shield, and withholds Shield Block while it is up. The AI casting Shield is a separate ticket (A, below); the AI policy is deferred to it.

**Architecture:** A new leaf `scripts/barrier-shield.mjs` (the hash-pinned feat check, the roll-option read, the effect creation, the `barrierShieldActive(actor)` reader, the cover tagging and cleanup), modelled on `scripts/shield-wall.mjs` (`tools/gen-shield-wall-pin.mjs`, `data/shield-wall-pin.json`). `take-cover-level.mjs` (merged, #3339, 26e36fe18) reads the leaf directly, as it already reads `shieldWallCoverLevel`: the leaf must not import `take-cover*`. No spellshape kind: Barrier Shield is passive, and pf2e gives the feat its own roll option.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-barrier-shield-design.md` (Refs #3984, #3339). Supersedes the first version of this plan (PR #3999), whose premises worker-1's Task 1 read found wrong.

**Depends on:** nothing unresolved: #3339's code is merged (`takeCoverLevel`, `opts.extraNearFeatures`). The ticket's `blocked` label is removed when this patch merges.

## What the first plan got wrong (worker-1 Task 1, read-only)

1. **The AI never casts Shield today.** Shield has an empty target and range, so `isBuffSpellInScope` (`combat-leaves.mjs:965`, target `^1\b`) rejects it; `castBuffSpellAndApply` (`dungeon-combat.mjs:11487`) is ally-targeted only. So "the AI modifies Shield only when it cannot Shield Block" has nothing to hook. **Split by the dispatcher:** (A) a new ticket, "AI: cast the Shield cantrip" (the reporter files it); (B) this ticket, scoped to player-cast Shields. The AI policy moves to A.
2. **Spellshape does not fit.** It models 1-action feats that modify the NEXT cast (`classifySpellshape` rejects `entry.actions !== 1`); Barrier Shield is passive. The pack gives the feat a toggleable RollOption (`spell-trickster`, suboption `barrier-shield`) and an ItemAlteration predicated on `spell-trickster:barrier-shield` with `item:slug:shield`: that roll option on the caster is the system's own marker of a modified cast. No `MODIFICATION_KINDS` change.
3. **Take Cover passes no opts.** `executeTakeCover`/`takeCoverEntry` (`take-cover.mjs`) call `takeCoverLevel(actor, combat)` with none, so the barrier is read through the leaf inside `takeCoverLevel` (preferred, mirrors `shieldWallCoverLevel`), not by changing the call sites.

## Global Constraints

- **Text (pf2e 8.7.2):** Barrier Shield (Spell Trickster archetype feat 4, passive, 0 actions): "When you cast Shield, you can modify the spell to create a solid barrier you can use for Cover, but not for blocking. You can't use the Shield Block reaction when the spell is modified in this way, but you (and only you) can spend an action to Take Cover to gain standard cover from it."
- **No token, wall or Region** (spec): `coverCells` would give cover to everyone, contradicting "only you". The barrier is a caster-held module effect "Barrier Shield" (no rule elements), flagged `barrierShield: true`, with the Shield effect's duration.
- **Take Cover level (#3339 contract):** the barrier is a cover FEATURE, so it makes Take Cover eligible and gives "standard", never "greater" by itself; with real standard cover from elsewhere the level steps up as usual; a creature already wearing an Effect: Cover is refused as before.
- **Cover tagging:** the Cover effect Take Cover creates while the barrier is up is also tagged `flags[MODULE_ID].fromBarrierShield = true` (beside the `takeCover { level, group }` flag) and is removed when the Barrier Shield effect ends.
- **Shield Block:** `collectDefensiveReactionOptions` (`combat-leaves-4.mjs:482`; the damageReduction branch at ~506, which needs `actor.attributes.shield.raised`) refuses the Shield Block reaction while `barrierShieldActive(actor)`: one condition in that file, nothing in `dungeon-combat.mjs`.
- **Live facts to settle first (Task 1):** Spell Effect: Shield has no `system.slug`, duration `{unit: rounds, value: 1, expiry: turn-start}`, so its live slug is expected to be `spell-effect-shield` (unverified); the roll option `spell-trickster:barrier-shield` on an actor that has the feat.
- **Hash pin:** the feat's `descriptionHash` (14 hex) from a throwaway script over the pack text via `tools/gen-barrier-shield-pin.mjs` into `data/barrier-shield-pin.json`, never typed; a drifted text is ignored.
- **Left out:** the AI casting Shield and any AI policy (ticket A); barrier hit points or destruction; a barrier visible on the map.
- New `module.mjs` hook lines (the `createItem` and `deleteItem` hooks) obey the module-load test: no `game` or socket reads at load, registration through `safeRegister`. A flag/effect clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`. `dungeon-combat.mjs` frozen (#2388): not touched. Agents never bump `module.json`.
- Architecture impact: a new leaf imported by `take-cover-level.mjs`, `combat-leaves-4.mjs` and `module.mjs`; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Shield effect | item type `effect`, name "Spell Effect: Shield", expected slug `spell-effect-shield`, `system.duration` rounds 1 / `turn-start`; `origin.actor` is the caster | Task 1 live read |
| roll option | `actor.rollOptions.all["spell-trickster:barrier-shield"]` (boolean) on an actor with the feat | Task 1 live read |
| take cover opts | `takeCoverLevel(actor, combat, opts)`, `opts.extraNearFeatures` count or boolean | `take-cover-level.mjs:130-146` (merged) |
| cover flag | `flags[MODULE_ID].takeCover = { level, group }` on each Take Cover effect | `take-cover.mjs` |

## Review Focus

- A player-cast Shield with the roll option on (and the pinned feat) creates the Barrier Shield effect with the Shield effect's duration; with the option off, or without the feat, or with a drifted feat text, it does not.
- Take Cover next to no other feature is offered with the barrier up and gives standard cover (never greater from the barrier alone); with real standard cover too it is greater; with no barrier it is refused as before.
- The cover is tagged `fromBarrierShield` and is deleted when the barrier effect ends (expiry, deletion), and only that cover.
- Shield Block is refused while the barrier is up and offered as before without it; a non-barrier Shield is unchanged.

## File Structure

- Create `scripts/barrier-shield.mjs`, `tools/gen-barrier-shield-pin.mjs`, `data/barrier-shield-pin.json`, `tests/barrier-shield.test.mjs`.
- Modify `scripts/take-cover-level.mjs` (read the leaf), `scripts/take-cover.mjs` (tag `fromBarrierShield`), `scripts/combat-leaves-4.mjs` (the Shield Block refusal), `scripts/module.mjs` (the two hooks), `docs/architecture.md`.

---

### Task 1: Live reads (read-only; the ops-verifier runs them in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** On a scratch actor with the Barrier Shield feat, read `rollOptions.all["spell-trickster:barrier-shield"]` with the option on and off, and the Shield effect created by a cast: its live `slug`, `system.duration` and `origin`. Record the real values; if the slug is not `spell-effect-shield`, Task 2 uses the live one.

### Task 2: The leaf, the hooks, the gate and the refusal

**Files:** the Create and Modify lists above.

**Interfaces:**
- Produces: `BARRIER_SHIELD_FLAG = "barrierShield"`; `FROM_BARRIER_SHIELD_FLAG = "fromBarrierShield"`; `hasBarrierShieldFeat(actor): boolean` (hash-pinned); `barrierShieldActive(actor): boolean`; `barrierShieldFeature(actor): boolean` (what `takeCoverLevel` passes as an extra near feature); `onShieldEffectCreated(item): Promise<void>` (creates the Barrier Shield effect when the caster has the feat and the roll option); `onBarrierShieldDeleted(item): Promise<void>` (deletes the tagged cover).
- Consumes: `takeCoverLevel`'s `extraNearFeatures` contract; `shield-wall.mjs` as the structural precedent.

- [ ] **Step 1: Write the failing tests** (live-shaped actor, items, flags; real feat text and pin): the four Review Focus groups, plus `hasBarrierShieldFeat` false on a drifted hash.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/barrier-shield.test.mjs tests/take-cover-level.test.mjs tests/shield-wall.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf and pin generator; the `takeCoverLevel` read (`barrierShieldFeature(actor)` joins `extraNearFeatures`); the `fromBarrierShield` tag in `take-cover.mjs`; the `combat-leaves-4.mjs` refusal; the `createItem` (Shield effect) and `deleteItem` (Barrier Shield effect) hooks through `safeRegister`.
- [ ] **Step 4: Run to verify pass:** the same files plus `grep -ln "take-cover\|combat-leaves-4\|collectDefensiveReactionOptions" tests/*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs`, the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and its importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Spell Trickster casts Shield with the option on: the Barrier Shield effect appears, Take Cover gives standard cover, Shield Block is not offered, and both the effect and the cover go at the start of its next turn.
- [ ] **Step 7: Commit** `git commit -m "feat(#3984): Barrier Shield for player-cast Shields"`.

## Gate

- Targeted tests, module-load, cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.
- Follow-up ticket A, "AI: cast the Shield cantrip", carries the AI policy ("modify Shield only when the caster cannot Shield Block anyway"); the dispatcher asks the reporter to file it.

## Self-review

- Spec coverage: the effect and duration, the Take Cover feature gate (standard only), cover tagging and removal, Shield Block withheld, the hash pin (Task 2); the live unknowns (Task 1). The spec's AI policy and its spellshape modification are deliberately out: replaced by the roll option and by ticket A.
- Found beyond the spec: the AI cannot cast Shield; spellshape does not model passive feats; `take-cover.mjs` call sites pass no opts.
- Types: `barrierShieldActive`, `barrierShieldFeature`, `hasBarrierShieldFeat`, `barrierShield`, `fromBarrierShield` named the same in every task.
