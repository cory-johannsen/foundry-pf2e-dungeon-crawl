# Clear as Air Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI-controlled kineticist character can use Clear as Air: a module-owned effect applies the system's Invisible (or, on a reuse within 10 world-minutes, Concealed) until the end of their next turn, and the effect follows the three level tiers for hostile actions.

**Architecture:** Follow the Elemental Transformation (#1857) pattern: a reviewed allowlist entry (`kineticist`, `FEAT_STATE_META["clear-as-air"]` with a new `conditionSelf` shape) pinned by the feat's description hash, a vocabulary entry `computeClearAsAirEntries`, an executor `executeClearAsAirFeat` creating an effect item whose rule is an in-memory `GrantItem` of the condition (the precedent in `hear-and-understand.mjs`), a pure module `scripts/clear-as-air.mjs` for tier, reuse window and hostile-action handling, and a `createChatMessage` handler that ends or weakens the effect on a hostile action.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-clear-as-air-design.md`; builds on #1857 (`scripts/kinetic-state.mjs`, `scripts/feat-action-allowlist.mjs`), `scripts/antagonize.mjs` (`isHostileCheckContext`, `hostileTargetIdsOf`) and #2490 for Sustain.

## Global Constraints

- Pinned feat (`descriptionHash` of the 8.7.2 text): Clear as Air **`08e33095d4f6be`** (kineticist level 6, traits air/illusion/impulse/kineticist/overflow/primal). A changed text disables the entry. **The pack item is a 2-action impulse (`actions.value: 2`), not the 1 action the spec states; the plan uses the item's own cost** (an owner-review point and a spec correction).
- Scope: AI-controlled characters (`actor.type === "character"`, as `computeElementalTransformationEntries`). No NPC in the 8.7.2 packs has this impulse; "kineticist NPCs" in the spec means agent-controlled kineticists.
- Offered when `kineticState(actor).isKineticist`, the actor has the feat, the cost fits `turnState.actionsRemaining`, and the actor has no active Clear as Air effect (a second use while active is Sustain, #2490's job).
- The effect: module-built effect item `Effect: Clear as Air` (slug `effect-clear-as-air`), `rules: [{ key: "GrantItem", uuid: Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML (Invisible) | ...DmAIPqOBomZ7H95W (Concealed), inMemoryOnly: true }]`, `duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }`, flags `pf2e-dungeon-crawl.clearAsAir = { level, appliedWorldTime }`. The module deletes the effect itself on end.
- Reuse: the actor flag `pf2e-dungeon-crawl.clearAsAirLastUse` holds the world time of the previous use (`game.time.worldTime`, seconds). A use with `now - last < 600` applies Concealed instead of Invisible; the flag is written on every use.
- Hostile actions by the actor's level `L`: `L < 10`: the effect is deleted after the hostile action completes; `10 <= L < 16`: an Invisible effect is replaced by a Concealed one lasting until the start of the actor's next turn (`expiry: "turn-start"`), a Concealed one is unchanged; `L >= 16`: nothing. A hostile action is `isHostileCheckContext(message.flags.pf2e.context)` for a roll message by the actor, or an AI candidate for which `hostileTargetIdsOf(candidate).length > 0`. Healing, buffs and movement are not hostile.
- The aura clause is a card note only: "Your kinetic aura's elements are concealed; its special effects can still give away your location."
- Sustain: **not built here.** #2490 records impulse uses so Sustain can find them; this plan exports `extendClearAsAir(actor, { combat })` (re-sets the effect's duration to the end of the next turn) as the one function #2490 calls, and leaves the Sustain candidate to that ticket. A GM hand-editing the effect can override the module-owned lifecycle (an owner-review point).
- Left out: invisibility visuals, the player-character version, #2168-#2170.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2167, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (the feat JSON, condition ids `zJxUflt9np0q4yML` and `DmAIPqOBomZ7H95W`); Task 2 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| the feat | `system.actionType.value: "action"`, `system.actions.value: 2`, `system.selfEffect: null`, `rules: []` | a prepared `FeatPF2e` on `actor.itemTypes.feat`; `item.slug === "clear-as-air"`; cost `item.system.actions.value` |
| level tier | n/a | `actor.level` a Number (derived `system.details.level.value`) |
| conditions | condition items `invisible`, `concealed` | `actor.hasCondition("invisible")`; a condition granted by an in-memory GrantItem is a live condition item with `slug`; an effect item `actor.itemTypes.effect` with `slug === "effect-clear-as-air"` |
| world time | n/a | `game.time.worldTime` Number of seconds |
| roll messages | n/a | `message.flags.pf2e.context = { type, options: [...], actor, target? }` with `options` an **Array** of strings; `message.speaker.actor` the roller's actor id |
| turn state | n/a | `turnState.actionsRemaining` Number |

Type branches: first use vs a reuse inside vs after 600 seconds; level 6, 10 and 16; Invisible vs Concealed effect; hostile vs non-hostile rolls and candidates; a changed feat text; an NPC actor (never offered). Each is in the tests.

## Review Focus

- A reuse inside 10 world-minutes gives Concealed, not Invisible, and at exactly 600 s Invisible again (Task 1).
- Tier boundaries 9/10/15/16 behave as stated (Task 1).
- Healing, movement and a Seek are not hostile (Task 3).
- A changed text offers nothing; an NPC is never offered it (Task 2).
- The effect is created first, so a failure spends no action (Task 2).

## Planner findings

- **The feat costs 2 actions** in 8.7.2 (the spec says 1). The plan reads the cost from the item.
- **Sustain cannot find the effect today:** `sustaining` records exist only for #1102's NPC save abilities (#2490 is filed to record impulse uses). The plan builds the effect and the extension function and leaves the Sustain candidate to #2490.
- **No NPC has this impulse**, so the work goes through the character feat path (allowlist and `FEAT_STATE_META`), like Elemental Transformation, not the NPC trigger table the spec's "reviewed table entry" language suggests. The pin is the same: name plus description hash.
- **No system effect exists for it** (no `feat-effects` item), so the module builds the effect; the condition arrives through an in-memory `GrantItem`, as Quickened does for Hear and Understand.

---

### Task 1: The pure module

**Files:**
- Create: `scripts/clear-as-air.mjs`
- Test: `tests/clear-as-air.test.mjs` (new)

**Interfaces:**
- Produces: `CLEAR_AS_AIR_SLUG = "clear-as-air"`, `CLEAR_AS_AIR_HASH = "08e33095d4f6be"`, `REUSE_WINDOW_SECONDS = 600`; `conditionForUse({ lastUse, now }) => "invisible" | "concealed"`; `tierOf(level) => "ends" | "weakens" | "none"`; `onHostileAction({ level, current }) => { action: "end" | "replaceConcealed" | "none" }`; `clearAsAirEffectSource({ condition, expiry, level, now, name }) => itemSource`; `clearAsAirNote() => string`.

- [x] **Step 1: Write the failing tests:** `conditionForUse` gives invisible with no last use, concealed at 599 s, invisible at 600 s and later; `tierOf` 6 and 9 `"ends"`, 10 and 15 `"weakens"`, 16 and 20 `"none"`; `onHostileAction` ends for level 6 whatever the condition, replaces an Invisible effect for level 10 and leaves a Concealed one, does nothing for level 16; the effect source has the in-memory GrantItem rule with the right condition uuid, `slug: "effect-clear-as-air"`, and the flag.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/clear-as-air.test.mjs` FAIL.
- [x] **Step 3: Implement.** Pure, no Foundry globals.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2167): Clear as Air rules`.

---

### Task 2: The reviewed entry, the vocabulary and the executor

**Files:**
- Modify: `scripts/feat-action-allowlist.mjs` (`kineticist` set and `FEAT_STATE_META["clear-as-air"]` with `conditionSelf: { hash }`), `scripts/dungeon-combat.mjs` (`computeClearAsAirEntries`, `executeClearAsAirFeat`, the `executeFeatCandidate` branch, the vocabulary wiring), `scripts/agent-candidates.mjs` (`buildFeatVocabulary` entry kind `clearAsAir`), `scripts/kinetic-state.mjs` (remove the `clear-as-air` reason from `IMPULSE_STATE_REASONS`), `tests/fixtures/kineticist-feat-audit.json` (regenerated; the row leaves `impulse-state`)
- Test: `tests/dungeon-combat-clear-as-air.test.mjs` (new), `tests/feat-action-allowlist.test.mjs`, `tests/audit-kinetic-spellshape.test.mjs`

**Interfaces:**
- Produces: `computeClearAsAirEntries(actor, turnState) => entry[]` (`{ kind: "clearAsAir", itemId, slug, name, cost, traits, effectSummary }`, 0 or 1); `executeClearAsAirFeat(combat, combatant, candidate) => { performed, attacks: 0, text, tone }` creating the effect first, writing `clearAsAirLastUse`, posting the card and the aura note; `extendClearAsAir(actor, { combat }) => Promise<boolean>`.
- Consumes: Task 1; `kineticState`, `findFeatItem`, `featGatingTraits`.

- [x] **Step 1 (live gate, worker, read-only):** on the live world print a kineticist character's Clear as Air item (`system.actions.value`, `system.rules`) and whether an in-memory `GrantItem` of Invisible on an effect item yields a live `invisible` condition (check with an existing Quickened-granting effect); record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** an entry is offered to a character kineticist with the feat and enough actions, with the item's own cost; not to an NPC, with a drifted description, with too few actions or with an active effect; the executor creates the Invisible effect on first use and Concealed 300 s later and Invisible 700 s later (world time injected); the flag is written; a failing `createEmbeddedDocuments` spends nothing and writes no flag; `extendClearAsAir` resets the duration to the next turn's end; the audit fixture no longer lists `clear-as-air` as `impulse-state` (the `impulse-state` count drops by one) and the allowlist test still holds. Fixtures carry the live shapes in the table above as well as the compendium shape.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement,** regenerating the fixture with `PF2E_SYSTEM_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-archetype-feats.mjs kineticist` (diff touches only the row, the counts and date lines).
- [x] **Step 5: Run to verify they pass,** plus `tests/feat-action-allowlist.test.mjs`, `tests/agent-candidates.test.mjs` and the existing Elemental Transformation tests (name the real files). PASS.
- [x] **Step 6: Commit** `feat(#2167): Clear as Air impulse`.

---

### Task 3: Hostile actions end or weaken it

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (a `createChatMessage` handler `handleHostileActionForClearAsAir` registered beside the other `Hooks.on("createChatMessage", ...)` lines; the post-execution step for hostile AI candidates)
- Test: `tests/dungeon-combat-clear-as-air.test.mjs`

**Interfaces:**
- Consumes: `isHostileCheckContext`, `hostileTargetIdsOf`, `onHostileAction`.
- Produces: `handleHostileActionForClearAsAir(message)` (GM client only, never throws): for a roll message by an actor with an `effect-clear-as-air` effect whose context is hostile, applies `onHostileAction` (deleting the effect, or replacing it with a Concealed `turn-start` effect).

- [x] **Step 1: Write the failing tests:** at level 6 a hostile attack roll deletes the effect once and a heal roll does not; at level 10 an Invisible effect becomes a Concealed effect lasting to the next turn start and a second hostile roll leaves it; at level 16 nothing changes; a roll by another actor does nothing; a non-GM client does nothing; a handler error is logged, not thrown; `context.options` as an Array.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2167): hostile actions and Clear as Air`.

---

### Task 4: Architecture docs and version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Run `update-architecture-docs`** (the new `scripts/clear-as-air.mjs` imported by `dungeon-combat.mjs`) and commit the refreshed `docs/architecture.md`.
- [x] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/clear-as-air.test.mjs tests/dungeon-combat-clear-as-air.test.mjs tests/feat-action-allowlist.test.mjs tests/audit-kinetic-spellshape.test.mjs`; PASS; one full suite on the branch before the PR. (version bump skipped: versions are assigned at merge; the targeted tests ran)
- [x] **Step 3: Commit** `feat(#2167): Clear as Air (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2167, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new script and a dungeon-combat import; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/` (the regenerated fixture is a test file): world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI kineticist uses Clear as Air and gains Invisible until its next turn ends; using it again within 10 world-minutes gives Concealed; at level 6 a hostile action ends it; the Sustain behaviour waits for #2490.
- **Owner-review points:** (1) the impulse costs 2 actions in 8.7.2, not 1; (2) Sustain is left to #2490, so the effect lasts one turn until then; (3) the 10-minute window counts world time; (4) a GM hand-editing the effect can override the module-owned lifecycle.
