# Post-Save Immunity Actor Record Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** World-time post-save immunity ("temporarily immune for 1 minute / 1 day") survives the combat's deletion and can be read with no combat, by recording it on the target actor.

**Architecture:** A new small pure module `scripts/npc-ability-immunity-record.mjs` (key, read, write-with-prune over a plain flag object). `setNpcAbilityImmunityUntil` writes the actor flag in addition to the Combat flag; `getNpcAbilityImmunityUntil` (same signature, so the five gates need no edit) returns the later of the two expiries.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-post-save-immunity-actor-record-design.md` (#1817; follow-up of #1210)

## Global Constraints

- Actor flag `flags.pf2e-dungeon-crawl.npcAbilityImmunity` on the target: `{ "<source key>": { "<ability slug>": <worldTime expiry> } }`. Source key = the source's token document UUID, else its actor UUID. Ability slug = `actionItemSlug(item)` (`dungeon-combat.mjs:3413`), never the item id.
- Combat flag `npcAbilityImmunity` keeps being written (a running combat keeps working). Round/turn windows (`npcAbilityTurnImmunity`), #1056's `abilityImmunity` flag and the #1210 effect mirror are unchanged; the effect stays display-only.
- Reader returns the later expiry of the actor flag and the Combat flag. No actor: Combat flag only. A failed actor-flag write is logged and never blocks the Combat flag write. Expired entries are pruned on each write and ignored by the reader. Combat deletion does not touch the actor flag.
- Foundry 14 only. Deployment impact: runtime change in `scripts/` only (no new hook registration, no manifest or pack change). The GM client needs a world reload (F5) after the module updates, as for any `scripts/` change; no container or service restart. The worker bumps `module.json` `version` (fetch first, never reuse a number, patch bump, update `download` URL).
- Architecture impact: none. The new file imports nothing from `scripts/`, so `docs/architecture.md` gains one leaf node: run `update-architecture-docs` in the same pass to keep the graph check green.

## Review Focus

- Two copies of one creature (different token UUIDs, same actor) must not share an immunity: pinned in Task 1 and Task 2 tests.
- Combat deleted, or no combat at all: the gate still blocks (Task 2 read-without-combat test).
- Old Combat-flag immunity recorded before the update is still honoured (later-expiry-wins test).
- Synthetic actors whose item ids change between combats: the slug key survives (Task 1 test keys by slug, Task 2 writes via `actionItemSlug`).
- Expiry in the past: an entry at or before now is ignored by the reader and pruned on the next write (Task 2 pruning test); rewriting the same key replaces the value, as the Combat flag does (Task 1 test).

## Planner findings

- **The five gates need no edit.** Each calls `getNpcAbilityImmunityUntil(combat, item.id, target.id)` (`dungeon-combat.mjs:3540`, `:16297`, `:18345`, `:19661`, `:27334`, `:28637`; six sites today). Keeping that signature and making it the single reader delivers "one helper replaces the direct reads" with zero call-site churn. It resolves the target and source actors through `resolveImmunityContext` (`immunity-effect.mjs:72`), which today returns only actors; Task 2 extends it to also return `sourceKey` (token UUID of the owning combatant, else actor UUID) without changing its existing fields.
- **The getter is synchronous, flags are too.** `actor.getFlag` is synchronous, so the getter stays synchronous and the gates are unchanged.
- **Where the slug comes from.** The Combat flag is keyed by `item.id`; the actor flag by `actionItemSlug(item)`. Both are derivable from the `item` that `resolveImmunityContext` returns.
- **Unresolvable context** (target or owner not in the combat, as when the combat is gone): the getter falls back to the Combat flag only. The no-combat read is the pure helper `readActorImmunity(actor, sourceKey, slug)`, exported for callers that have no combat; no current gate has one, so nothing else calls it yet.

---

### Task 1: The pure record module

**Files:**
- Create: `scripts/npc-ability-immunity-record.mjs`
- Test: `tests/npc-ability-immunity-record.test.mjs`

**Interfaces:**
- Produces:
  - `immunitySourceKey(sourceActor, sourceTokenDoc): string | null` — `sourceTokenDoc?.uuid`, else `sourceActor?.uuid`, else `null`.
  - `readActorImmunity(targetActor, sourceKey, slug, moduleId = MODULE_ID): number` — expiry or `0`; reads `targetActor.getFlag(moduleId, "npcAbilityImmunity")`; any malformed or throwing read returns `0`.
  - `withImmunityEntry(record, sourceKey, slug, expiry, now): object` — returns a new record object with the entry set and every entry whose expiry is `<= now` removed (empty source objects dropped); pure, never mutates `record`; a non-object `record` is treated as `{}`.

- [ ] **Step 1: Write failing tests** (`npc-ability-immunity-record.test.mjs`):
  - `immunitySourceKey` prefers the token UUID, falls back to the actor UUID, null when neither.
  - `readActorImmunity` returns the stored expiry, `0` for an unknown source key, an unknown slug, a missing actor, a flag that is a string/array/null, and when `getFlag` throws.
  - Two source keys for the same slug are independent.
  - `withImmunityEntry` sets the entry, keeps unexpired others, drops `<= now` ones, drops an emptied source key, does not mutate its input, and replaces an existing entry for the same key and slug (a smaller expiry replaces a larger one).
- [ ] **Step 2: Run** `npx vitest run tests/npc-ability-immunity-record.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the three exports above in the new file (import `MODULE_ID` the way `scripts/immunity-effect.mjs` does; no other imports).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1817: pure actor-level post-save immunity record`.

### Task 2: Write and read through the record

**Files:**
- Modify: `scripts/immunity-effect.mjs` (`resolveImmunityContext` also returns `sourceKey`), `scripts/dungeon-combat.mjs` (`getNpcAbilityImmunityUntil` `:22632`, `setNpcAbilityImmunityUntil` `:22636`, import the new module), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/dungeon-combat-immunity-record.test.mjs` (new), plus the existing `tests/dungeon-combat-immunity-effect.test.mjs` and `tests/immunity-effect.test.mjs` must stay green.

**Interfaces:**
- Consumes: Task 1's three functions; `actionItemSlug(item)`.
- Produces:
  - `resolveImmunityContext(combat, itemId, targetId)` now returns `{ targetActor, sourceActor, item, sourceKey }` (`sourceKey` from `immunitySourceKey(owner.actor, owner.token ?? owner.tokenDocument)`; existing fields unchanged).
  - `getNpcAbilityImmunityUntil(combat, itemId, targetId): number` — same signature; returns `Math.max(combatFlagValue, actorFlagValue)`; actor part only when the context resolves.
  - `setNpcAbilityImmunityUntil(combat, itemId, targetId, expiry): Promise<void>` — same signature; writes the Combat flag first (unchanged), then, when the context resolves, `targetActor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(existing, sourceKey, actionItemSlug(item), expiry, now))` inside its own try/catch that logs `#1817:` and swallows; then the existing mirror call.

- [ ] **Step 1: Write failing tests** (in the new file, using the fake combat/actor style of `dungeon-combat-immunity-effect.test.mjs`):
  - after `setNpcAbilityImmunityUntil`, the target actor's flag holds the entry under `<token uuid>` and the ability's slug.
  - the getter returns the expiry after the combat's own flag is cleared (simulating deletion), and returns it from a fresh combat object whose roster has the same actors (same target actor, same source token).
  - a second token of the same creature (different token UUID, same actor name) reads `0`.
  - a Combat-flag-only legacy value (no actor flag) is returned; with both set, the larger wins (both orders).
  - target with no actor: the getter returns the Combat flag value and the setter writes the Combat flag without throwing.
  - `targetActor.setFlag` rejecting: the setter resolves, the Combat flag is written, and `console.error` is called once with a message containing `#1817`.
  - an expired entry (`<= now`) is pruned on the next write for a different ability, and the getter ignores an expired actor entry (returns the Combat value or `0`).
  - round/turn windows: `setNpcAbilityTurnImmunity`/`getNpcAbilityTurnImmunity` behave as before (existing tests cover; add one assertion that no actor flag is written).
  - one gate integration case: the `executeNpcAbilityCandidate` save gate (`:18345`) skips a target whose immunity exists only on the actor flag.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-immunity-record.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three changes above; keep the existing JSDoc, updating it to say the record is on the actor and the Combat flag is the in-fight copy.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat-immunity-record.test.mjs tests/dungeon-combat-immunity-effect.test.mjs tests/immunity-effect.test.mjs tests/dungeon-combat-npc-ability-execution.test.mjs tests/dungeon-combat-npc-ability-expiry.test.mjs tests/dungeon-combat-npc-ability-penalty-execution.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs`; fetch `origin/main`; bump `module.json` (patch, `download` URL); run `npx vitest run` once. Expected: PASS. Commit `#1817: keep post-save immunity on the target actor (vX.Y.Z)`.

### Gate

- `npx vitest run` green; `tests/module-manifests.test.mjs` green.
- Merge with `Refs #1817`, no closing keyword. GM client world reload after update (see Deployment impact). Live check by the verifier: apply a 1-minute-immunity ability to a PC, end and delete the combat, start a new one within the minute: the same source token's ability skips that PC; a second copy of the creature does not.
