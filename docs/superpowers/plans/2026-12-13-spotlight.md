# Spotlight (Blindheim and Theater Phantasm) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Blindheim and Throttled Blindheim can switch their token light on (bright 30 ft, dim 60 ft) and off, with each creature entering or standing in the bright light making a DC 18 Fortitude save once per hour; the Theater Phantasm can designate one other creature within 50 ft for +2 status to Performance and resistance 10 to mental for one minute, ending its previous designation.

**Architecture:** Two reviewed table entries. The Phantasm goes on the single-ally table (#1759) linking the compendium `Effect: Spotlight`, with one new optional field `replacesPrevious`. The Blindheim gets a small new module `scripts/blindheim-light.mjs` (pure table, hash match, immunity and save gates) with its executor and an `updateToken` entry check in `dungeon-combat.mjs`; the token light is written the way `scripts/fire-sources.mjs` writes and restores it (`restoreLight` flag); the save reuses `rollNpcAbilitySaveDetailed` and `applyConditionWithReactions`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-spotlight-design.md`; builds on #1759, `scripts/light-adapter.mjs` (token lights are already read by `tokenLightSource`, so a lit token lights the visibility model with no change), `scripts/fire-sources.mjs` (token-light restore precedent), #2145 (`docs/superpowers/plans/2026-12-12-aura-own-save.md`, the save and condition call shapes) and #1590.

## Global Constraints

- **Blindheim** pin: name "Spotlight", `descriptionHash` **`0e4c2f92a78f30`**, one table row covering both actors (Blindheim `pathfinder-bestiary-2/blindheim.json`, Throttled Blindheim `quest-for-the-frozen-flame-bestiary/.../throttled-blindheim.json`: identical text, hash identical); pack facts: `actionType` action, **`actions.value` 1**, traits concentrate and light, no rules, no frequency. Row: `key: "blindheim-light|spotlight"`, `cost` 1, `bright: 30`, `dim: 60`, `save: { type: "fortitude", dc: 18 }`, degrees: critical success none; success Dazzled for 1 round; failure Blinded for 1d4 rounds; critical failure Blinded for 1 hour; `immunitySeconds: 3600`; `reviewer` and `fixture { name, cost, descriptionHash }`. Stored in new `data/npc-blindheim-light.json` with schema `data/schema/npc-blindheim-light.schema.json`, loaded like the other reviewed tables (`loadBlindheimTable`, never rejecting, failures not cached).
- **The light:** the use toggles the actor's token. Off to on: save the prior `{ dim, bright }` on the token document flag `flags.pf2e-dungeon-crawl.blindheimLight { restoreLight: { dim, bright }, on: true }` and set `light.bright` 30 and `light.dim` 60 (the module writes only those two light fields, as `fire-sources.mjs` does; the token `light.negative` and others are left). On to off (a second use, the blindheim defeated, or its combat ended): restore `restoreLight` and clear the flag. The card says "the light is on" / "the light is dimmed". A second use is offered only while on (it is the "dim" use) and the first only while off; both cost 1.
- **The saves:** each creature (allies too, "each creature"; not the blindheim itself) whose token centre is within 30 ft (`pf2eDistanceFeet`, edge to edge) of the blindheim when the light is switched on, and each that enters 30 ft while it stays on (an `updateToken` hook on x/y/elevation change, active GM only, running after the move), makes the DC 18 Fortitude save once: `rollNpcAbilitySaveDetailed(blindheim, creature, item, { save: "fortitude", dc: 18, traits: ["concentrate", "light"], rollOptions: [], area: false })`; the degree is applied through `applyConditionWithReactions(combat, creature, { slug, value: null, durationSeconds, sourceFamily: "blindheimLight" }, { source: blindheimCombatant })` with Dazzled 6 s, Blinded `1d4 * 6` s (rolled once, shown on the card), Blinded 3600 s. Whatever the degree, the creature is then immune for 3600 s of world time: recorded per creature on the blindheim's token flag `flags.pf2e-dungeon-crawl.blindheimLight.immune { <creatureActorId>: <worldTimeUntil> }`; a creature inside its window is not rolled again; entries older than now are dropped on write. The check only runs while the light is on and the blindheim is not defeated; with no combat the hook still works (the active GM resolves it) but each creature rolls at most once per light-on.
- **Theater Phantasm** pin: name "Spotlight", `descriptionHash` **`1f55a51ae5ee7d`** (Theater Phantasm, `blood-lords-bestiary/book-5-a-taste-of-ashes/theater-phantasm.json`); pack facts: `actionType` **free**, `actions.value` null, `frequency { max: 1, per: "round" }`, traits emotion, light, occult; the text links `Effect: Spotlight`. Entry key `ally-single|spotlight-theater-phantasm`, `cost: 0`, `rangeFeet: 50`, `targetFilter: "creature"`, `effectUuid: "Compendium.pf2e.bestiary-effects.Item.irSKPLF5oLfnqUNW"` (1 minute, `expiry: "turn-start"`, rules `FlatModifier performance status +2` and `Resistance mental 10`), new field `replacesPrevious: true` (before creating the effect, the executor deletes every effect on the scene's actors that is linked to this effect uuid **and** carries `flags.pf2e-dungeon-crawl.spotlightSource` equal to this phantasm's actor id, then flags the new effect with it). Once per round: the item's frequency counter plus the recharge flag, as Wallow and Raise Swords!. Not self (the single-table's default excludes the actor). The AI designates an ally (the single-ally machinery already targets allies only); a player-run Phantasm picks any creature within 50 ft.
- The passive Spotlight on the Clockwork Handler and the Gold Tank Broker (hash `019ac7a6e278af`) stays never offered: a regression test pins that neither table matches it.
- The cards: Blindheim lists the light state and for each creature "<name>: Fortitude <total> vs DC 18, <degree>: <result>"; the Phantasm names the designated creature and, when replaced, the creature that lost its spotlight.
- Left out: dim-light sight effects beyond the visibility model; the passive Spotlight.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2271, stays open"; the ticket goes to `verification` after merge. The coverage audits change with the entries.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers (`fire-sources.mjs` for token light, `light-adapter.mjs` `tokenLightSource`). Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the items | Blindheim: `actions.value` 1, no frequency; Phantasm: `actionType.value: "free"`, `actions.value: null`, `frequency {1, round}` | prepared action items; `system.frequency.value` a Number (not restored for `per: "round"`) |
| token light | prototype token `light { bright, dim, ... }` | `tokenDocument.light` a data object (`bright`, `dim` Numbers in scene units, `negative` Boolean, colour, angle, animation); `doc.update({ "light.bright": n, "light.dim": n })` and `doc.getFlag`/`flags` for the restore record; `tokenLightSource` reads `bright`, `dim`, `hidden`, `negative` |
| creatures | n/a | `combatant.token` documents; `actor.id`; `pf2eDistanceFeet(a, b, gridSize, gridDistanceFt)` |
| the effect | `irSKPLF5oLfnqUNW` with `FlatModifier` and `Resistance` rules | effect items; source via `linkedEffectSourceOf`; the module flag `spotlightSource` is plain |
| conditions | `dazzled`, `blinded` condition items | `applyNpcAbilityCondition` reads `actor.getCondition(slug)` and calls `increaseCondition`; duration is carried by the module's condition-duration path (`durationSeconds`) as #2145 uses |
| world time | n/a | `game.time.worldTime` Number |

Type branches: light off vs on; prior light dark vs already set; creature inside vs outside 30 ft when switched on; entering by token move; already immune vs not; allies; the blindheim defeated or the combat ended; Blindheim vs Throttled Blindheim actors; replace on a new designation vs the first; the passive Spotlight. Each is in the tests, with the live token-light data shape beside the compendium shape.

## Review Focus

- The prior token light is restored exactly when the light goes out, including a GM-set light (a GM's own value is saved and returned, the owner-review point) (Task 1).
- A creature saves once per hour per blindheim, not on every move inside the light (Task 1).
- A creature that was inside when the light came on is rolled once even with no combat (Task 1).
- A new Phantasm designation ends the old effect and only the old one from this phantasm (Task 2).
- The passive Spotlight is never matched by either entry (Task 2).

## Planner findings

- **Token lights are already read by the visibility model** (`light-adapter.mjs` `tokenLightSource` reads bright and dim from the token), so switching the token light on is both the ability's state and the scene lighting, with nothing new for the model.
- **`fire-sources.mjs` already restores a token's light** with a `restoreLight` flag; the Blindheim uses the same pattern under its own flag.
- **The Phantasm fits the single-ally table** with one new optional field; a free action is `cost: 0` there and the effect is a pack effect.
- **`actions.value` is null for the free action**, so the cost is 0 from `actionType`, not from `actions.value`; the worker keeps the table's `cost: 0` and the item's `actionType.value === "free"` check.
- **The entering check is new:** #2145 left out auras that apply on entering; this is its first user, kept specific to the blindheim.

---

### Task 1: The Blindheim's light and saves

**Files:**
- Create: `scripts/blindheim-light.mjs`, `data/npc-blindheim-light.json`, `data/schema/npc-blindheim-light.schema.json`
- Modify: `scripts/dungeon-combat.mjs` (the vocabulary offer, `executeBlindheimLight`, the `updateToken` entry hook, defeat and combat-end light-out), `scripts/module.mjs` (hook registration), `docs/architecture.md` (new file)
- Test: `tests/blindheim-light.test.mjs` (new), `tests/dungeon-combat-blindheim-light.test.mjs` (new)

**Interfaces:**
- Produces: `validateBlindheimTable(raw) => { entries, problems }`, `loadBlindheimTable()`, `blindheimEntryFor(item, table)` (name + hash), `lightOnChanges(token, entry) => { changes, restoreLight }` and `lightOffChanges(flag) => changes` (pure), `isImmune(flag, creatureId, now) => boolean`, `recordImmunity(flag, creatureId, now, seconds) => flag`, `degreeEffect(degree, roll) => { slug, durationSeconds } | null`; `executeBlindheimLight(combat, combatant, candidate) => Promise<{ performed, attacks: 0, text }>`; `checkLightEntry(tokenDoc, changes) => Promise<void>` (active GM only, never throws).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a Blindheim token's `light` object and flags, and a creature token's position in grid units; record on the ticket.
- [x] **Step 2: Write the failing tests:** table validation (hash match for both actors; a changed hash disables it); first use sets bright 30 / dim 60 and saves the prior light (including an already-lit torch value) and the second use restores it exactly; light also goes out on defeat and on combat end; creatures within 30 ft when switched on each roll once (allies too, the blindheim itself never); a creature moving into 30 ft rolls, one moving within stays unrolled; immunity blocks a second roll for 3600 s and expires; each degree applies Dazzled 6 s / Blinded 1d4 rounds / Blinded 3600 s with `sourceFamily: "blindheimLight"` and none on a critical success; non-GM clients and a defeated blindheim do nothing; the passive Spotlight (hash `019ac7a6e278af`) is not matched. Fixtures use live token-light and flag shapes beside the compendium shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/blindheim-light.test.mjs tests/dungeon-combat-blindheim-light.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2271): Blindheim light and saves`.

---

### Task 2: The Theater Phantasm, architecture and version

**Files:**
- Modify: `scripts/npc-ally-single-table.mjs` (`replacesPrevious` field), `data/npc-ally-single-effects.json` (the entry), `data/schema/` ally-single schema, `scripts/dungeon-combat.mjs` (the single-ally executor: delete this phantasm's earlier linked effect first; the `spotlightSource` flag on creation), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/npc-ally-single-table.test.mjs`, `tests/dungeon-combat-spotlight.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: the `replacesPrevious: true` entry field (boolean only; validator rejects anything else); `previousSpotlightEffects(scene, effectUuid, sourceActorId) => [effect]` (pure over the scene's actors' effects).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a Theater Phantasm's `Spotlight` item (`actionType`, `actions`, `frequency`) and an ally's effects with `linkedEffectSourceOf`; record on the ticket.
- [x] **Step 2: Write the failing tests:** the Phantasm entry is offered (free, cost 0) once per round to designate an ally within 50 ft and not one at 55 ft or itself; the effect grants +2 status Performance and resistance 10 mental for one minute; designating a new ally removes the old target's spotlight (only this phantasm's; another phantasm's is kept) and flags the new one; a changed hash disables it; the passive Spotlight is never offered by either table; other single-ally entries unchanged. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (the new `scripts/blindheim-light.mjs` and its imports go into `docs/architecture.md` in the same PR).
- [x] (skipped: versions are assigned at merge) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/blindheim-light.test.mjs tests/dungeon-combat-blindheim-light.test.mjs tests/npc-ally-single-table.test.mjs tests/dungeon-combat-spotlight.test.mjs` plus the existing ally-single and fire-source tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2271): Theater Phantasm spotlight (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2271, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** yes: a new `scripts/blindheim-light.mjs` and its imports; Task 2 refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Blindheim uses Spotlight: its token shows bright 30 / dim 60 light, each creature in or entering the light makes one DC 18 Fortitude save and is then immune; using it again restores the token's earlier light; a Theater Phantasm designates an ally (+2 Performance, resistance 10 mental) and a new designation ends the old one.
- **Owner-review points:** (1) the light is a real token light the module sets and restores, so a GM's own change to that token's light while it is on is overwritten on restore; (2) the AI Phantasm designates allies only; (3) the entering check is specific to the blindheim.
