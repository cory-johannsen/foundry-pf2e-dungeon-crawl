# Mortal Reflection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Imperfect Automaton's Mortal Reflection gives it the system's `Effect: Mortal Reflection` (+5 ft status bonus to Speed for 1 minute) and, when the grabbed or restrained creature has a mental or emotion effect of counteract rank 4 or lower that the module recorded, a 1-minute copy of the highest-rank one.

**Architecture:** One entry in #2023's grab-save table (name and hash pin only; the text has no check or damage), resolved by a new `scripts/mortal-reflection.mjs` (validate, match, offer, apply) behind one-line delegations in each grab-save file, as #2369 and #2371 do. The candidate effects come from #1956's `recordedEffectsOn` (`scripts/npc-counteract-targets.mjs`); the Speed effect is created with `agentSelfEffectSource` (`combat-leaves.mjs` ~3494).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-mortal-reflection-design.md` (#2372); builds on `docs/superpowers/plans/2026-12-12-grab-save-drain.md` (#2023) and the counteract records of #1105 and #1956.

## Global Constraints

- Entry (pf2e 8.7.2, Imperfect Automaton, lost-omens-bestiary `monsters-of-myth`, level 6, trait `emotion`; hash computed from the real item): name `Mortal Reflection`, `descriptionHash` `02feeedad03c79`, 1 action, no frequency. The system effect is `Compendium.pf2e.bestiary-effects.Item.vUFIbQ74jz22rOXw` (`Effect: Mortal Reflection`, 1 minute, `turn-start` expiry, rule `FlatModifier` `land-speed` status +5); the item text links it by name.
- Requirement: the user holds a Grabbed or Restrained opponent (#2023's `heldGrabbedOrRestrained`).
- Speed bonus: created on the automaton (target of the effect = the user) with `agentSelfEffectSource(combatant, item, effect, combatant)`, the system's own 1-minute duration; an existing Mortal Reflection effect on it is deleted first and the new one created (refreshed, never stacked; status bonuses do not stack).
- Copy: among the target's effects with trait `mental` or `emotion` and a **recorded** counteract rank of 4 or lower (`recordedEffectsOn(target.actor)`), the automaton copies the one of the highest rank (ties: the first by name); an effect with no recorded rank is not copied and the card lists it for the GM; the target keeps its own effect. The copy is the effect's `toObject()` with `_id: null`, `system.duration` = `timedEffectDuration(60)` (1 minute, `turn-start`), `system.context.target` = the automaton, and `flags["pf2e-dungeon-crawl"].mortalReflectionCopy = { sourceEffectId, sourceActorUuid, name }`; the original's `saveOutcome` record is kept, so a counteract against the copy uses the original's DC and rank. An effect flagged `mortalReflectionCopy` is never a candidate, and the automaton never holds two copies of the same source effect (a repeat refreshes the first).
- AI: offered against a held Grabbed or Restrained opponent, listed first when it carries a copyable effect; the AI always takes the copy when one exists (the spec's call).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2372, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| effect traits | `system.traits.value` Array | an effect item's `traits` is a `Set` (`pf2e.mjs` ~33410); the code reads `effect.traits` (Set) first and `system.traits.value` (Array) only as the fallback for a plain object. **Effects the module creates have `traits: { value: [] }`** (`createTimedEffectFromRules`, `save-outcome-effects.mjs` ~87), so their own traits are empty; the origin's traits are read as the fallback (below). Task 1 Step 1 prints both for a real Charm effect |
| origin traits | n/a | `effect.system.context.origin.item` is an item uuid (`save-outcome-effects.mjs` ~92); `fromUuidSync(uuid)?.traits` (a Set) when it resolves; null when it does not |
| recorded rank | n/a | `flags["pf2e-dungeon-crawl"].saveOutcome { counteractDC, counteractRank \| counteractLevel }` or a curse record; read only through `recordedEffectsOn(actor)` which returns `[{ effect, dc, rank, sourceActorUuid }]` (`npc-counteract-targets.mjs` ~64) |
| Speed effect | pack item | `effect` with `system.duration { value: 1, unit: "minutes", expiry: "turn-start" }`, one `FlatModifier` (`land-speed`, status, 5); the created copy's `system.start { value, initiative }` is filled by `agentSelfEffectSource` from the user's initiative |
| table entry | `data/npc-grab-save-abilities.json` | `{ key, ability: "mortalReflection", name, descriptionHash, requires: "heldGrabbedOrRestrained", effectUuid, copy: { traits: ["mental","emotion"], maxRank: 4, durationSeconds: 60 }, reviewer, fixture }` |

Type branches: a target with no effects, with a copyable effect, with several (highest rank), with a rank-5 effect, with a mental effect and no recorded rank, with an effect that is itself a copy; an automaton that already has the Speed effect or already holds the copy; traits on the effect vs only on its origin.

## Review Focus

- A rank-5 or unrecorded effect is never copied, and the unrecorded one is named on the card (Task 1).
- The highest rank wins when several qualify (Task 1).
- A second use refreshes the Speed effect and the copy, never stacks or duplicates (Task 1).
- The target keeps its own effect (Task 1).
- A copy is never a candidate for another copy (Task 1).
- A module-created effect with empty own traits but a mental origin is still found (Task 1).

## Planner findings

- **The spec's trait test under-matches module effects.** The spec reads "effects carrying the `mental` or `emotion` trait", but effects the module itself creates carry no traits; the only effects with recorded ranks are the module's own. So the plan reads the effect's own traits and, when they hold neither, the traits of its origin item (a spell or ability) through `fromUuidSync`. Please confirm with the owner or tell me to restrict to own traits (which would copy almost nothing).
- **Speed bonus via the system effect's own duration,** counted from the automaton's initiative by `agentSelfEffectSource`, like other module-applied pack effects; no new expiry code.
- **No check, no damage:** the matcher pins name and hash only (no `@Check`, no `@Damage`).
- **Copy fidelity:** the clone keeps the original's rules and its counteract record; its duration is replaced with 1 minute. Rules that reference the original holder (`@actor`) resolve against the automaton, which is the text's "gain a copy".
- **Placement and ordering:** same grab-save files as #2367 to #2371; delegations beside theirs; one at a time.

---

### Task 1: The entry, the resolution and the audit

**Files:**
- Create: `scripts/mortal-reflection.mjs` (`reflectionProblems(entry)`, `reflectionMatches(item, entry)`, `reflectionTargets({ combatant, entry, pool, deps })`, `copyableEffects(actor, { maxRank, traits, originTraits })`, `describeReflectionOffer(entry, targetName)`, `applyMortalReflection(ctx, deps)`)
- Modify: `scripts/npc-grab-save.mjs` (`ABILITIES` + `"mortalReflection"` and one delegation in each of `entryProblems`, `grabSaveEntryFor`, `grabSaveTargets`, `describeGrabSaveOffer`), `scripts/npc-grab-save-apply.mjs` (delegate), `scripts/dungeon-combat.mjs` (`applyNpcGrabSave` ~13190: the deps `createSpeedEffect`, `createCopy`, `recordedEffects`, `originTraits`; one line each), `data/npc-grab-save-abilities.json` (the entry), `tests/fixtures/npc-self-ability-audit.json` and `tests/npc-self-parse-coverage.test.mjs` (the Mortal Reflection row and counts), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/mortal-reflection.test.mjs` (new), `tests/npc-grab-save-table.test.mjs` and `tests/npc-grab-save-offer.test.mjs` (extend)

**Interfaces:**
- Consumes: `recordedEffectsOn` (`npc-counteract-targets.mjs`), `agentSelfEffectSource`, `timedEffectDuration` (`save-outcome-effects.mjs`).
- Produces: `copyableEffects(actor, opts) -> { copyable: [{ effect, rank }], unrecorded: effect[] }` (copyable sorted highest rank first, then by name; `unrecorded` are mental or emotion effects with no recorded rank); `applyMortalReflection({ combatant, item, entry, target }, deps) -> { performed, text?, tone?, target?, gmNote? }` (never throws; no save is rolled so it is always performed). `deps`: `createSpeedEffect(effectUuid) -> boolean` (deletes an existing one first), `createCopy(source, effect) -> boolean`, `recordedEffects(actor)`, `originTraits(effect) -> Set`, `existingCopy(actor, effectId) -> effect | null`. The card names the Speed bonus and either the copied effect with its rank or why nothing was copied.

- [ ] **Step 1 (live gate, worker, read-only; ATTEMPTED 2026-12-13, no effect with a recorded counteract or a module origin existed on any live actor, so the Charm-effect traits and origin-uuid resolution are UNVERIFIED live):** read the real Imperfect Automaton item and confirm hash `02feeedad03c79`; on a creature carrying a module-applied Charm effect print the effect's own `traits`, `system.context.origin.item`, `fromUuidSync(origin)?.traits` and its `flags["pf2e-dungeon-crawl"].saveOutcome` (rank and DC); record on the ticket.
- [x] **Step 2: Write the failing tests.** The entry loads, matches the real item and drops on a changed text; offered against a held Grabbed or Restrained opponent, the one with a copyable effect first, not against a free Grabbed creature or an ally; `copyableEffects`: rank 3 and rank 4 copyable (rank 4 wins), rank 5 not, a mental effect with no recorded rank is listed unrecorded, an effect with own empty traits and a mental origin is copyable, an effect flagged `mortalReflectionCopy` is skipped, a non-mental effect is skipped; resolution: the Speed effect is created and an existing one is replaced (one exists after), the copy is created with a 1-minute duration and the flag and the target's effect is untouched, a repeat refreshes the first copy (never two), nothing copyable gives the Speed bonus and a card line saying why, an unrecorded effect is named for the GM; a failing step is a GM note and the other stands. Fixtures use the live shapes (`traits` a `Set`, the recorded flag, `system.duration`). Run `npx vitest run tests/mortal-reflection.test.mjs`: FAIL.
- [x] **Step 3: Implement** the module, the delegations, the deps and the entry (`limitations`: only module-recorded ranks are read; the copy keeps the original's counteract record; the Speed duration is the system effect's own).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/mortal-reflection.test.mjs tests/npc-grab-save-table.test.mjs tests/npc-grab-save-offer.test.mjs tests/npc-grab-save-apply.test.mjs tests/npc-self-parse-coverage.test.mjs`. PASS; one run of every touched file before the PR.
- [x] **Step 5: Update the audit row and counts and refresh `docs/architecture.md`** with `update-architecture-docs` (`scripts/mortal-reflection.mjs`). Do not hand-bump `module.json`.
- [ ] **Step 6 (SKIPPED by the worker: live writes; for the verifier) (live gate, worker, owner-confirmed for any Foundry write):** an Imperfect Automaton grabs a PC carrying a module-applied Charm effect: Mortal Reflection gives the automaton +5 ft Speed and a 1-minute copy of the Charm effect; a second use refreshes both; a PC with no such effect only gives the Speed bonus. Record on the ticket.
- [x] **Step 7: Commit (committed locally, no PR opened by the worker)** `feat(#2372): Mortal Reflection`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2372, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/mortal-reflection.mjs` imported by `npc-grab-save*.mjs` and `dungeon-combat.mjs`; Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Step 6.
- **Owner-review points:** (1) always taking the copy and preferring the highest rank (the spec's calls); (2) only module-recorded ranks are read; (3) the trait test falls back to the effect's origin item because module-created effects carry no traits; (4) the copy keeps the original's counteract record.
- **Ordering:** edits the grab-save files shared with #2367 to #2371; one at a time.
