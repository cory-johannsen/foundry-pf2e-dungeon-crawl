# Undying Myth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A mythic NPC with Undying Myth (13 variants) that would die and has at least 1 Mythic Point spends all its points, stays standing and conscious, and recovers a fixed amount or half its maximum HP.

**Architecture:** A reviewed table `data/npc-undying-myth.json` (pinned per item by `descriptionHash`) and a small pure module `scripts/undying-myth.mjs` (validate, match, heal amount, NPC Mythic Point read/spend). The defeat is cancelled in the existing #959 death-reaction seam (`applyDeathReactionsAtSeam`), as a new free-action step that runs BEFORE the reaction-based Ferocity step and does not touch the reaction budget.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-undying-myth-design.md` (#1675; tracker #1585)

## Global Constraints

- Free action. Cost: all the creature's Mythic Points. Gate: at least 1 point. Effect: points spent, HP raised by the entry's amount (never above max), defeat cancelled; the creature stays standing and conscious. If the amount cannot be resolved the entry is not offered.
- Amount shapes: `fixed` (Areelu Vorlesh 200, Risen Runelord Alaznist 193, Belimarius 175, Lythazossa 140; cross-checked against the item's `@Damage[N[healing]]`) or `halfMax` (`floor(max HP / 2)`, for the literal "50% of maximum Hit Points" wording and the `floor(@actor.system.attributes.hp.max/2)` formula: Baolen, Xanderghul, the Ancient One and Ashen Man, Verex-That-Was, the Oliphaunt of Jandelay, Amnerion and the unnamed "creature" variants).
- Variants read as the same effect: Lythazossa's "would be destroyed ... remains active", the Ancient One's "remains conscious", Xanderghul's text with no Trigger line. Each distinct text gets its own hash-pinned entry.
- NPCs with a table entry only. Player Mythic Points are untouched.
- Free action: does not mark the creature's reaction used. Undying Myth runs first; Ferocity and the other death reactions stay available for a later drop.
- `maybeRunDeathReactionAfterSystemDefeat` covers it.
- Foundry 14 only. Deployment impact: none. Architecture impact: one new `scripts/` file (`undying-myth.mjs`), so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **The module's Mythic Point helpers reject NPCs.** `mythicPoints(actor)` returns `null` unless `actor.type === "character"` (`scripts/mythic-points.mjs:16`), so the spec's `canSpendMythic` gate would never pass for an NPC. In pf2e 8.7.2 an NPC gets a derived `system.resources.mythicPoints` of `{ value: stored ?? 3, max: 3 if the actor has the "mythic" trait else 0 }` (`pf2e.mjs:37858`). The plan adds NPC-aware helpers in `undying-myth.mjs` (`npcMythicPoints(actor)`, `spendAllNpcMythic(actor)`) rather than loosening the character-only helper (its existing callers rely on that). **Risk for the worker, checked first (Task 1):** whether a write to `system.resources.mythicPoints.value` persists on an NPC (the NPC data schema may not declare the field and the derived value could snap back to 3 each prepare). If it does not persist, the store falls back to a module flag `flags.pf2e-dungeon-crawl.mythicSpent` that `npcMythicPoints` subtracts from the derived value (reset at combat end and by a rest); the helper hides which store is used.
- **The seam as it stands cannot run a free action.** `collectDeathReactionOptions` (`dungeon-combat.mjs:12139`) returns nothing once the reactor's reaction is used this round; `runDeathReactions` (`:13220`) keeps a per-combatant-per-round idempotence set (`deathHandledRounds`) and runs at most one option through `resolveReactions`, which also skips a reactor with a used reaction (`:4548`); and `executeDeathReaction` (`:12238`) calls `markReactionUsed` first. Putting Undying Myth through that path would both consume the reaction and be blocked by a prior one. So the plan adds a separate step, `runFreeDeathCancels(combat, target)`, called at the top of `applyDeathReactionsAtSeam` (`:13243`, inside its existing in-flight guard so concurrent callers still wait) and in `maybeRunDeathReactionAfterSystemDefeat` (`:13263`). It has no round idempotence of its own: spending all points makes a repeat impossible, and the in-flight guard covers concurrency.
- **Order and "both on one drop".** The spec says Undying Myth and Ferocity can both run on one drop. When Undying Myth cancels the defeat the creature no longer dies, so Ferocity (which answers a death) is not run for that drop and the reaction stays unused for a later one; the plan does exactly that. Reported to the specifier as a clarification.
- **Not in the self-ability candidate list.** The abilities are free-action triggers with no self-ability grammar; the six audit rows (`statefulResource`) are covered by the new reaction, so the audit moves them to modeled through a reviewed name in `tests/npc-self-parse-coverage.test.mjs`'s modeled list.
- **The reaction definition** follows the Ferocity entry in `npc-reactions.mjs:303`: id `undying-myth`, `match: /^Undying Myth\b/i`, `triggers: ["reducedToZero"]`, `kind: "cancelDefeat"`, `policy: always`. Because `kind: "cancelDefeat"` is currently hard-wired to Ferocity in `collectDeathReactionOptions` (`:12150`) and `executeDeathReaction` (`:12241`), the new definition gets `kind: "freeCancelDefeat"` instead so Ferocity's branches are untouched; `reactionItemsFor` still finds the item.
- **The variants' texts** (13 items, 12 distinct texts) are in the pf2e packs under `revenge-of-the-runelords-bestiary` (Baolen, Areelu, Alaznist, Belimarius, Xanderghul, Lythazossa, the Ancient One variants and the Ashen Man) and `war-of-immortals-bestiary` (Verex-That-Was, Oliphaunt of Jandelay), `myth-speaker-bestiary` (Amnerion); the self-ability slice has only 6. Task 2 builds `tests/fixtures/npc-undying-myth-slice.json` from the packs.

## Review Focus

- 1 or more points: offered; 0 points: not; a non-mythic NPC (no points, max 0) with the ability: not offered.
- Spends all points (not 1), heals the right amount per shape, an odd maximum floored, HP never above max, defeat cancelled and the creature not marked defeated; a second drop later finds 0 points and the creature dies normally, and Ferocity still runs then.
- The reaction is not consumed: after Undying Myth, the creature's reaction is still available for another reaction that round (e.g. a defensive reaction).
- Damage applied outside the module's seam (system defeat): the fallback undoes the defeat and runs it.
- Two concurrent damage applications on one creature: Undying Myth runs once; the second waits and sees the cancel.
- A creature with Undying Myth and Ferocity: Undying Myth wins; a creature with Undying Myth and Final Spite drops at 0 points: only the dying strike runs.
- A changed description disables its entry; an unreviewed variant fails the audit test.
- A heal that cannot be resolved (missing max HP): not offered, creature dies normally.

---

### Task 1: NPC Mythic Point helpers and the persistence check

**Files:**
- Create: `scripts/undying-myth.mjs`
- Test: `tests/undying-myth-points.test.mjs` (new)

**Interfaces:**
- Produces: `npcMythicPoints(actor): { value, max } | null` (NPC with `system.resources.mythicPoints.max > 0`, minus any `mythicSpent` flag when the fallback store is used; null for characters, which keep `mythic-points.mjs`); `canSpendAllNpcMythic(actor): boolean` (value at least 1); `spendAllNpcMythic(actor): Promise<{ before, after } | null>` (writes `system.resources.mythicPoints.value = 0`; when the verified write does not persist, writes the flag store); `resetNpcMythicSpent(combat)` for the fallback store at combat end.

- [x] **Step 1: Write failing tests:** NPC with max 3 and value 3 reads 3; max 0 reads null; a character reads null here; `spendAllNpcMythic` writes 0 and returns before/after; an actor whose field write is rejected spends through the flag and reads 0 afterwards; a second spend returns null.
- [x] **Step 2: Run** `npx vitest run tests/undying-myth-points.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.** Check against the live world (foundry-rest skill, read-only) that writing `system.resources.mythicPoints.value` on a Verex-That-Was actor survives a reload; record the result in the PR and in a code comment, and keep only the store that works (drop the flag fallback if the field persists).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1675: NPC mythic point helpers`.

### Task 2: Heal table and slice

**Files:**
- Create: `data/npc-undying-myth.json`, `data/schema/npc-undying-myth.schema.json` (copy the shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-undying-myth-slice.json`
- Modify: `scripts/undying-myth.mjs`
- Test: `tests/undying-myth-table.test.mjs` (new)

**Interfaces:**
- Entry: `{ key, name: "Undying Myth", descriptionHash, heal: { shape: "fixed", amount } | { shape: "halfMax" }, reviewer }`; `key` is `undying-myth|<creature-slug>`.
- Produces: `validateUndyingMythTable(raw)`, `loadUndyingMythTable()`, `getUndyingMythTable()`, `setUndyingMythTable(entries)`, `undyingMythEntryFor(item, table): entry | null`, `undyingMythHeal(entry, actor): number | null` (`fixed`: the amount; `halfMax`: `floor(max / 2)`, null without a positive max HP).

- [x] **Step 1: Write failing tests:** every real item in the slice (13) matches exactly one entry and a one-word text change does not; Xanderghul's text (no Trigger line), Lythazossa's and the Ancient One's match their own entries; each `fixed` amount equals the item's `@Damage[N[healing]]`; `undyingMythHeal` for fixed, halfMax with odd max (floored) and no max; the validator rejects an unknown shape and a missing hash; an unreviewed variant (an extra item in a test fixture) fails the audit test.
- [x] **Step 2: Run** `npx vitest run tests/undying-myth-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the loader and build the slice from the pack JSON; hand-enter the entries by reading each real text (`halfMax` for both the literal 50% and the floor formula).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1675: Undying Myth heal table`.

### Task 3: The free defeat cancel in the seam

**Files:**
- Modify: `scripts/npc-reactions.mjs` (the `undying-myth` definition), `scripts/dungeon-combat.mjs` (`runFreeDeathCancels`, `applyDeathReactionsAtSeam` at `:13243`, `maybeRunDeathReactionAfterSystemDefeat` at `:13263`), `scripts/undying-myth.mjs`
- Test: `tests/undying-myth-seam.test.mjs` (new), `tests/npc-reactions.test.mjs` and the #959 death-reaction tests (stay green)

**Interfaces:**
- `runFreeDeathCancels(combat, target): Promise<{ cancelled: boolean }>`: for an agent-controlled NPC (the same gates as `collectDeathReactionOptions`, minus the reaction-used check), with an `undying-myth` item (`reactionItemsFor`) whose table entry resolves: spend all points, raise HP to `min(max, current + amount)` (a creature at 0 HP gets the amount), post one chat line, return `{ cancelled: true }`; never throws, never marks the reaction used, never touches `deathHandledRounds`.
- `applyDeathReactionsAtSeam` calls it first and returns true when it cancelled; `maybeRunDeathReactionAfterSystemDefeat` also treats a creature with an offerable Undying Myth as having something to run (undo the system defeat, then reapply through the seam).

- [x] **Step 1: Write failing tests:** the Review Focus seam cases (cancel and stand, all points spent, reaction not consumed, later drop dies and Ferocity still runs, Undying Myth beats Ferocity on one drop, concurrent callers run it once, the system-defeat fallback, non-agent and player characters unaffected, an unresolvable heal falls through).
- [x] **Step 2: Run** `npx vitest run tests/undying-myth-seam.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per the findings; keep Ferocity's branches in `collectDeathReactionOptions` and `executeDeathReaction` untouched (the new `freeCancelDefeat` kind is not listed in `triggers` handling there).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat*death*.test.mjs tests/npc-reactions.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1675: Undying Myth cancels the defeat`.

### Task 4: Audit, architecture, release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`), `tests/npc-self-parse-coverage.test.mjs`, `docs/architecture.md`, `module.json`

- [ ] **Step 1: Write failing test:** the coverage ratchet expects the six Undying Myth rows modeled (`statefulResource` lowered by six) and the table covering every variant in the slice.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Regenerate the audit; comment on #1585 that the six rows are modeled.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs` (new `undying-myth.mjs` imported by `dungeon-combat.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1675: Undying Myth (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1675` and `Refs #1585`, no closing keyword. No reload or restart needed. Live check by the verifier: Verex-That-Was (or Areelu) dropped to 0 HP stays up at half max (or 200) HP with 0 Mythic Points and no defeat, and a second drop kills it; record whether the Mythic Point write persisted across a reload.
