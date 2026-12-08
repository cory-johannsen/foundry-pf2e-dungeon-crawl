# Immunity Effect List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wherever the module records a post-save immunity, also create an informational "Immune: <ability>" effect on the target so the PF2e effects list shows when it can be affected again. Gating is unchanged (display only; the persistence gap is #1817).

**Architecture:** A new pure builder `buildImmunityEffectSource(...)` and a small injectable `mirrorImmunity(...)` live in a new file `scripts/immunity-effect.mjs` (imports only `save-outcome-effects.mjs`'s `timedEffectDuration`). `setNpcAbilityImmunityUntil` and `setNpcAbilityTurnImmunity` in `dungeon-combat.mjs` call it after writing their flag, and the #1056 `abilityImmunity` write in `applyNpcAllyHeal` calls it too. Every call is wrapped so a failure is logged and never blocks the immunity.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-immunity-effect-list-design.md` (#1210)

## Global Constraints

- The three recording points: `setNpcAbilityImmunityUntil(combat, itemId, targetId, worldTimeExpiry)` (`dungeon-combat.mjs` ~18469), `setNpcAbilityTurnImmunity(combat, itemId, targetId, roundTurn)` (~18484), and the `abilityImmunity` actor flag write in `applyNpcAllyHeal` (~19222, window `rider.durationSeconds`). The five existing call sites of the first two stay unchanged.
- Effect: type `effect`, name `Immune: <ability name>`, `system.duration` from the window, description naming the source creature and saying the target cannot be affected by that ability again until the window ends, flags `{ agentSelfEffect: true, endsWithCombat: true, immunityMirror: { key } }` where `key = "<sourceActorId>:<itemId or slug>"` (the source is part of the identity); a re-application inside a window updates the existing effect with the same key (never a duplicate); two sources on one target keep separate effects.
- Windows: a worldTime expiry maps to the remaining seconds via `timedEffectDuration` (days/hours/minutes else rounds); a `{ round, turn }` window ("until the start of the source's next turn") maps to `{ value: 1, unit: "rounds", expiry: "turn-start" }` with the source actor as the effect's origin; EVERY mirror (worldTime windows too) carries `endsWithCombat: true`, so `cleanupAgentSelfEffectsPass` removes them all at combat end. Reason (specifier, owner-approved): the gating flags live on the Combat document and vanish when it is deleted, so a mirror that outlived the fight would say "immune" while nothing enforces it; letting a long window survive is #1817's job.
- A failure to create or update the effect is logged and never blocks or reorders the immunity write; a target with no actor is skipped; the gating reads (`getNpcAbilityImmunityUntil`, `isNpcAbilityTurnImmune`, `abilityImmunity`) are untouched.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code only; no `tools/agent-service/` change, no `ops` ticket. The effect list display needs a live look, so the worker moves #1210 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1210".

## Architecture impact

New file `scripts/immunity-effect.mjs` (imports `save-outcome-effects.mjs`; imported by `dungeon-combat.mjs`). Task 3 refreshes `docs/architecture.md` via the `update-architecture-docs` skill.

## Planner decisions

- **The spec's `applyTimedEffect` does not exist** under that name; the shared builder is `createTimedEffectFromRules(combatant, item, target, rules, durationSeconds, opts)` in `save-outcome-effects.mjs`, which creates an effect but cannot update one. The mirror therefore builds its own source via `buildImmunityEffectSource` (reusing `timedEffectDuration`) and creates or updates through the actor's embedded-document API, so the refresh path is one `effect.update`.
- **Ability name and source from the two flag setters:** they receive only ids. `resolveImmunityContext(combat, itemId, targetId)` finds the target combatant (`combat.combatants.get(targetId)`) and the source by searching `combat.combatants` for the actor whose `items.get(itemId)` exists; returns `{ targetActor, sourceActor, item }` or null (then nothing is mirrored).
- **Remaining seconds** for a worldTime window: `max(1, expiry - game.time.worldTime)`; a non-positive result mirrors nothing.
- **Refresh key lookup:** `targetActor.itemTypes.effect.find((e) => e.flags?.["pf2e-dungeon-crawl"]?.immunityMirror?.key === key)`.
- **Icon:** the ability item's own `img`, falling back to `icons/svg/shield.svg`.

## Review Focus

- A re-application inside the window: one effect, updated duration (Task 2 test).
- Two different source actors with the same ability name: two effects (Task 2 test).
- `createEmbeddedDocuments` / `update` throwing: the flag write still happened and no error escapes (Task 3 test).
- A target combatant with no actor, or an item id no combatant owns: nothing mirrored, no throw (Task 2 test).
- A 1-day mirror is removed at combat end like a turn-window one (Task 3 test).
- Immunity gating results (`getNpcAbilityImmunityUntil`, `isNpcAbilityTurnImmune`) are identical with and without the mirror (Task 3 test).

### Task 1: Effect builder (pure)

**Files:**
- Create: `scripts/immunity-effect.mjs`
- Test: `tests/immunity-effect.test.mjs`

**Interfaces:**
- Produces:
  - `immunityKey(sourceActor, item): string` — `"<sourceActor.id>:<item.id ?? item.slug ?? item.name>"`.
  - `buildImmunityEffectSource({ abilityName, sourceName, sourceActor, item, window, key }): object|null` where `window` is `{ kind: "seconds", seconds }` or `{ kind: "untilSourceTurn" }`; returns the effect source per Global Constraints (name, img, description with `esc`-escaped names, `duration`, `context.origin.actor` = `sourceActor?.uuid`, flags) or null for a non-positive `seconds`.

- [ ] **Step 1: Write the failing tests:** name `Immune: Curse of Darkness`; 60 s → `{ value: 1, unit: "minutes", expiry: "turn-start" }`; 86400 s → days; 18 s → 3 rounds; `untilSourceTurn` → `{ value: 1, unit: "rounds", expiry: "turn-start" }`, and `endsWithCombat: true` for both window kinds; both carry `agentSelfEffect: true` and `immunityMirror.key`; HTML in names is escaped in the description; the description names the source and the ability; seconds `0` or `-5` → null; `immunityKey` fallbacks (id, slug, name).
- [ ] **Step 2: Run** `npx vitest run tests/immunity-effect.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1210: immunity effect builder"`

### Task 2: Mirror with refresh

**Files:**
- Modify: `scripts/immunity-effect.mjs`
- Test: `tests/immunity-effect.test.mjs`

**Interfaces:**
- Produces: `async function mirrorImmunity({ targetActor, sourceActor, item, window, now = () => game.time.worldTime }): Promise<"created"|"updated"|"skipped"|"failed">` — returns `"skipped"` for a missing target actor/item or a null source from the builder; finds an existing effect by key and `update`s its `system.duration` and description (`"updated"`), else `createEmbeddedDocuments("Item", [source])` (`"created"`); catches everything, logs `#1210: ...` and returns `"failed"`; `resolveImmunityContext(combat, itemId, targetId): { targetActor, sourceActor, item } | null` per Planner decisions; `secondsWindow(worldTimeExpiry, now)` helper returning `{ kind: "seconds", seconds }`.

- [ ] **Step 1: Write the failing tests** (fake actors with `itemTypes.effect`, spies for `createEmbeddedDocuments` and `update`): first call creates; second call with the same key updates and does not create; a different source actor creates a second effect; no target actor → `"skipped"`; throwing create → `"failed"` with no throw; `resolveImmunityContext` finds target and source in a fake combat and returns null for an unknown item id and for a missing target combatant.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1210: mirror immunity effects with refresh"`

### Task 3: Wire the three recording points, docs, version, gate

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`setNpcAbilityImmunityUntil`, `setNpcAbilityTurnImmunity`, `applyNpcAllyHeal`), `docs/architecture.md`, `module.json`
- Test: `tests/dungeon-combat-immunity-effect.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: each setter keeps writing its flag first, then (in its own try/catch) calls `resolveImmunityContext` and `mirrorImmunity` with `secondsWindow(worldTimeExpiry)` or `{ kind: "untilSourceTurn" }`; `applyNpcAllyHeal` calls `mirrorImmunity` with `secondsWindow(now + rider.durationSeconds)` for the healed target after the flag write, inside its existing try/catch behaviour (a mirror failure never sets `effectFailed`).

- [ ] **Step 1: Write the failing tests** (fake `combat` with `getFlag`/`setFlag`, combatants, real `immunity-effect.mjs`); also run the real `cleanupAgentSelfEffectsPass` over a fake combat holding a 1-day mirror and a turn-window mirror and assert both are deleted while an unrelated untagged effect stays: `setNpcAbilityImmunityUntil` still writes the same flag shape and one effect appears on the target actor with the ability name and a minutes duration; `setNpcAbilityTurnImmunity` writes its flag and creates the `untilSourceTurn` effect with `endsWithCombat`; calling either twice leaves one effect; with `createEmbeddedDocuments` rejecting, the flag is still written and the setter resolves; `getNpcAbilityImmunityUntil` and `isNpcAbilityTurnImmune`-based gating return what they did before; the `applyNpcAllyHeal` path (existing test file for #1056, add a case) leaves `abilityImmunity` as before and adds the mirror.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-immunity-effect.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** that file plus the existing immunity tests (`npx vitest run -t immun`) → PASS.
- [ ] **Step 5:** Run the `update-architecture-docs` skill: add `immunity-effect.mjs` to the graph with a one-sentence note (an informational "Immune: <ability>" effect mirrored from the three post-save immunity recording points; display only, gating unchanged, #1817).
- [ ] **Step 6:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.166 when planned).
- [ ] **Step 7: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 8: Commit** `git add -A && git commit -m "#1210: mirror post-save immunity as an effect"`; open the PR "Refs #1210"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
