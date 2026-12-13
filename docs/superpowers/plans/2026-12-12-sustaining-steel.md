# Sustaining Steel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI magus below maximum HP, or suffering persistent void damage, who casts a spell with a spell slot regains HP equal to the spell's rank (double in Arcane Cascade, capped at maximum HP) and rolls to end persistent void damage; a vitality or void spell ends persistent vitality and void damage automatically.

**Architecture:** One `REACTION_DEFS` row (`kind: "sustainingSteel"`, a free own-event row on `ownSpellCast`, pinned to the 8.7.2 text by `descriptionHash`), the cast context extended with the spell, its rank and whether a slot paid for it, a pure planner in a new `scripts/sustaining-steel.mjs`, and an executor beside `executeDivineWeapon` that heals and rolls the persistent-damage flat checks.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-sustaining-steel-design.md`

## Global Constraints

- The pin is `descriptionHash` `01a55d8c0ed2c7`, computed with `descriptionHash` (`scripts/npc-prose-table.mjs:51`) over the real 8.7.2 item `feats/class/magus/level-10/sustaining-steel.json`; a changed text disables the row.
- Only a spell cast with a spell slot triggers it: a prepared or spontaneous entry, not a cantrip, not a focus spell; a staff or item cast, an innate cast and a ritual do not. The rank is the rank the spell was cast at.
- Healing is the rank, doubled while the actor carries the `Stance: Arcane Cascade` effect (slug `stance-arcane-cascade`); if the stance cannot be read, the entry is not offered. Healing never exceeds maximum HP.
- Not modelled, recorded in the row's reviewer note: changing Arcane Cascade's damage type to vitality or void.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1872, stays open". The ticket goes to `verification` after merge (a live AI magus below full HP casting a slot spell, in and out of the stance).

## Review Focus

- A cantrip, a focus spell, a staff cast and an innate cast must not offer it; a slot cast at a heightened rank heals the cast rank, not the spell's base rank (Task 1).
- At full HP with no persistent void damage it is not offered, but a vitality or void spell with only persistent vitality damage is (Task 1).
- Persistent void damage with two instances (for example one assisted, DC 10, one DC 15): each gets its own flat check against its own DC, and only a success removes that instance (Task 2).
- A vitality or void spell removes every persistent vitality and void condition with no check, and leaves other persistent damage alone (Task 2).
- Healing at 1 HP below max heals exactly 1; the heal and the persistent step are independent (a failed heal roll never skips the flat checks) (Task 2).
- The stance effect present but the actor's rank unreadable, or the stance effect unreadable: not offered, never an error (Task 1).
- A feat-type item named like another registry row must not newly match that row (Task 1).

## Planner findings

- **Sustaining Steel is a free action, not a reaction.** In 8.7.2 the item's `actionType` is `free` with a Trigger line and `actions: null`; the spec's "one reaction per round" does not apply. It is a `feat` item, and `isFreeActionItem` (`npc-reactions.mjs:813`) only accepts `action`-type items, so `reactionItemsFor` can never find it today. The row therefore carries a new `featItem: true` flag that lets `reactionItemsFor` look at `feat`-type items with `actionType` `free` for that row only, so no other row changes. A free own-event row spends no reaction (`executeOwnEventReaction`, `dungeon-combat.mjs:~13160`).
- **Every AI cast already reaches the hook.** All slot and cantrip casts go through `castSpellEntry` (`dungeon-combat.mjs:13253`), including the Spellstrike cast (`:28400`); it calls `emitOwnSpellCast(combatant, { divineSlot })` with no spell. Task 2 extends that call to pass `{ spell, entry }` and derive `spellRank` and `slotCast` once, in one place, using a new `isSlotCast(entry, spell)` beside `isDivineSlotCast` (`agent-feature-state.mjs:234`). The three innate-cast sites (`:20613, :20656, :20929`) keep calling it without a spell, so they never offer it (no slot).
- **Persistent damage.** The module has `recoverFromPersistent` (`dungeon-combat.mjs:~26306`, #1744) that flat-checks the first condition of the first listed type. This ticket needs every instance of void, and each condition's own DC (`system.persistent.dc`, 15, or 10 once assisted), so Task 2 extracts the per-condition roll into `rollPersistentRecovery(actor, condition, label)` and `recoverFromPersistent` calls it, behavior unchanged.
- **Arcane Cascade.** No module code reads the stance by name today. #1871 (Devastating and Overwhelming Spellstrike, plan `2026-12-12-devastating-and-overwhelming-spellstrike.md`) also reads it. Task 1 defines `inArcaneCascade(actor)`; if #1871 has merged first, the worker reuses its effect-slug constant instead of repeating the string. The stance effect's `system.slug` is absent in the pack JSON, so the item's computed slug (from its name `Stance: Arcane Cascade`) is the slug; a gate step confirms it on a live actor.
- **Vocabulary/decision.** A free own-event row is offered through `collectOwnEventOptions` and resolved by `resolveReactions`; the offer gate (below max HP or persistent void) is the policy, so the hybrid decision has nothing to decide beyond it.

---

### Task 1: The row, the offer gate and the pure planner

**Files:**
- Create: `scripts/sustaining-steel.mjs`
- Modify: `scripts/npc-reactions.mjs` (`REACTION_DEFS`, `reactionItemsFor` ~821), `scripts/npc-own-event.mjs` (`collectOwnEventOptions` ~150), `scripts/agent-feature-state.mjs` (`isSlotCast`)
- Test: `tests/sustaining-steel.test.mjs` (new), `tests/npc-reactions-trigger-abilities.test.mjs`, `tests/dungeon-combat-own-event-reactions.test.mjs`

**Interfaces:**
- Produces: `SUSTAINING_STEEL_HASH = "01a55d8c0ed2c7"`; `isSlotCast(entry, spell): boolean` (true only for a `prepared` or `spontaneous` entry and a spell that is not a cantrip or focus spell; missing data false); `inArcaneCascade(actor): boolean | null` (true when an effect item with slug `stance-arcane-cascade` exists, false when `actor.itemTypes.effect` is readable and has none, null when unreadable); `sustainingSteelPlan({ actor, item, spell, rank, slotCast }): null | { heal, doubled, persistent: { rollTypes: ["void"], autoTypes: [] | ["vitality","void"] } }`: null unless the item's hash matches the pin, `slotCast` is true, the stance is readable, and there is something to do (HP below max, or a persistent void condition, or, for a vitality or void trait spell, a persistent vitality condition); `heal` is `rank` doubled in the stance. A `REACTION_DEFS` row `{ id: "sustaining-steel", match: /^Sustaining Steel\b/i, triggers: ["ownSpellCast"], kind: "sustainingSteel", priority: 10, policy: always, free: true, featItem: true }`; `collectOwnEventOptions` offers it with `ctx: { ...ctx, trigger, item, plan }`.

- [x] (hash and item facts confirmed against the pack JSON; the live-actor stance slug check is skipped: live gate, left to the ops-verifier) **Step 1 (gate): confirm the item facts.** Read `~/pf2e-data/packs/pf2e/feats/class/magus/level-10/sustaining-steel.json`: record in a test comment that it is a `feat`, `actionType` `free`, trigger "You Cast a Spell using a spell slot", and recompute the hash with `node -e` against `descriptionHash` (expected `01a55d8c0ed2c7`). On a live AI magus (read-only through the `foundry-rest` skill) record that the stance effect's computed slug is `stance-arcane-cascade`; if it differs, use the live slug and say so in the PR.
- [x] **Step 2: Write the failing tests** in `tests/sustaining-steel.test.mjs` using the real item JSON as the fixture: `isSlotCast` true for a prepared entry with a rank-3 spell, false for a cantrip, a focus spell, an innate entry, a `charges` (staff) entry and missing data; `inArcaneCascade` true, false and null cases; `sustainingSteelPlan`: heal equals the cast rank (rank 4 cast of a rank-2 spell heals 4), doubles in the stance, null at full HP with nothing persistent, offered at full HP with a persistent void condition, offered for a vitality-trait spell with only persistent vitality damage (auto-end set), null when `slotCast` is false, null when the stance is unreadable, null when the item's text has drifted (hash mismatch); in `dungeon-combat-own-event-reactions.test.mjs` style, a free feat-type `Sustaining Steel` on an agent-controlled magus is found by `reactionItemsFor` and offered on `ownSpellCast`, and a feat-type item named `Warded Casting` is not matched by that other row (the `featItem` flag is per row).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/sustaining-steel.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs` FAIL.
- [x] **Step 4: Implement** the module, the row, the `featItem` lookup in `reactionItemsFor` (a second list of `feat`-type items with `actionType` `free`, searched only by rows with `featItem`) and the `collectOwnEventOptions` branch for `kind === "sustainingSteel"` beside `divineWeapon`.
- [x] **Step 5: Run to verify they pass, then the neighbours.** `npx vitest run tests/sustaining-steel.test.mjs tests/npc-reactions-trigger-abilities.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs tests/npc-trigger-abilities-table.test.mjs` PASS (any test that counts or snapshots `REACTION_DEFS` is updated for the new row).
- [x] **Step 6: Commit** `feat(#1872): Sustaining Steel free-action row and planner`.

---

### Task 2: Emit the spell context, execute, version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`emitOwnSpellCast` ~13243, `castSpellEntry` ~13253, `executeOwnEventReaction` ~13160, `recoverFromPersistent` ~26306, new `executeSustainingSteel`), `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-own-event-reactions.test.mjs`, `tests/sustaining-steel-execute.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's `isSlotCast`, `sustainingSteelPlan`, `SUSTAINING_STEEL_HASH`.
- Produces: `emitOwnSpellCast(combatant, { divineSlot, spell, entry })` puts `spell`, `spellRank` (`spell.rank ?? spellstrikeSpellRank(spell)`) and `slotCast: isSlotCast(entry, spell)` into the own-event ctx; `castSpellEntry` passes `spell` and `entry`; `executeSustainingSteel(combat, { reactor, ctx })` re-plans now (`sustainingSteelPlan` against the live actor), heals through `actor.applyDamage({ damage: -heal, token })` (the pattern in `applyNpcSelfHeal`, `:24308`), rolls one flat check per persistent void condition via `rollPersistentRecovery(actor, condition, label) -> { removed, total, dc }`, deletes persistent vitality and void conditions with no roll when the spell had the vitality or void trait, posts the usage card (`postNpcSelfUsage`), and returns `{ performed, text }`; `executeOwnEventReaction` dispatches `chosen.def.kind === "sustainingSteel"` to it.

- [x] **Step 1: Write the failing tests** (`tests/sustaining-steel-execute.test.mjs`, the shared `feat-execution-fixture.mjs` helpers): casting a rank-3 slot spell with the row present heals 3 and posts one card; 6 in the stance; 1 when 1 HP below max; a cantrip, a focus spell and a spell cast from a staff entry heal nothing and offer nothing; a Spellstrike's slot spell triggers it once; two persistent void conditions (DC 15 and DC 10) each get a flat check at their own DC, only a success deletes that one (stub the roll), the other stays; a vitality-trait spell deletes persistent vitality and void conditions with no roll and leaves persistent fire alone; a free action spends no reaction (`getReactionUsed` unchanged); the hash drifting after the offer returns `{ performed: false }` and heals nothing; a throwing heal roll does not skip the persistent step; `recoverFromPersistent`'s existing #1744 tests still pass unchanged; the three innate-cast `emitOwnSpellCast(combatant)` sites still emit with no spell and offer nothing.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sustaining-steel-execute.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs` FAIL.
- [x] **Step 3: Implement** the context, the executor, the `rollPersistentRecovery` extraction and the dispatch.
- [x] (skipped: dispatcher instruction not to bump module.json; the integrator bumps at merge) **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 5: Run the neighbours.** `npx vitest run tests/sustaining-steel.test.mjs tests/sustaining-steel-execute.test.mjs tests/dungeon-combat-own-event-reactions.test.mjs tests/npc-reactions-trigger-abilities.test.mjs tests/npc-trigger-abilities-execute.test.mjs tests/npc-trigger-abilities-execute-wiring.test.mjs tests/dungeon-combat-spellstrike.test.mjs tests/module-manifests.test.mjs` plus the #1744 Wallow test file (`grep -ln "recoverFromPersistent\|Wallow" tests/`) PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#1872): Sustaining Steel heals on a slot cast and ends persistent damage (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1872, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** one new file, `scripts/sustaining-steel.mjs`, imported by `npc-own-event.mjs` and `dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a level-10+ AI magus below full HP casts a slot spell inside and outside Arcane Cascade (heals the rank, double in the stance), a cantrip (no heal), and, with persistent void damage, a vitality spell (the damage ends).
- **Owner review points:** (1) the spec calls it a reaction but 8.7.2 makes it a free action on a `feat` item, so it spends no reaction and needs the new `featItem` lookup; (2) the stance is read by the effect's computed slug and the row is not offered if it cannot be read; (3) one flat check per persistent void instance at that instance's own DC, where the text says "roll to end any persistent void damage".
