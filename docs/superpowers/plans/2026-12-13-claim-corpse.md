# Claim Corpse and Wisp Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A corpselight in wisp form can use Claim Corpse (1 action) on an adjacent unclaimed Medium or Small corpse: it takes the corpse's place, regains 3d6 Hit Points and gains `Effect: Claim Corpse - Fleshy` or `- Skeletal`; at 0 Hit Points while merged it collapses to 1 Hit Point and emerges in wisp form; in wisp form it can only Claim Corpse or Fly and risks losing 1 Hit Point each turn.

**Architecture:** A new reviewed `claim` effect kind in the corpse table (`data/npc-corpse-abilities.json`, `scripts/npc-corpse-table.mjs`) for Claim Corpse, with a new `maxSize` corpse filter; a small new module `scripts/corpselight.mjs` for the pure state (merge flag, wisp form, effect choice, sunlight read, collapse and wisp-loss decisions) with the Foundry-touching execution in `dungeon-combat.mjs`; the existing corpse-consumed record carries the 24-hour claim stamp; Wisp Form is a reviewed passive pinned by hash.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-claim-corpse-design.md`; builds on #1685 (`scripts/corpse-cleanup.mjs` `corpseAbilitiesOf`, `scripts/npc-corpse-table.mjs`, `scripts/corpses.mjs` records, `recordCorpseConsumed`) and the gated corpse execution path in `dungeon-combat.mjs` (~27395).

## Global Constraints

- **Pins (name and description hash, the corpse-table mechanism):** Corpselight (`abomination-vaults-bestiary/book-1-ruins-of-gauntlight/corpselight.json`, traits chaotic evil undead unholy, size **tiny**, 40 HP): **Claim Corpse** (`Y0gOm1Uz3dMu6Q4W`, action, `actions.value` 1) `009712f552bc1c`; **Wisp Form** (`NBuJOqDORlJbI3m9`, passive) `0f8df79461b614`; **Sunlight Powerlessness** (`khhjOlnkRw4wzweC`, passive) `1f5b84b8e1baa8` (not modelled as a state: the sunlight check below is a prerequisite only). A changed text disables each. Hashes computed by the planner with `descriptionHash` on the 8.7.2 pack; the worker re-prints them in Task 1 Step 1. Claim Corpse's text: "Prerequisites The corpselight is in wisp form and is adjacent to a Medium or Small corpse that hasn't been claimed by a corpselight in the past 24 hours Effect The corpselight merges with the corpse, causes the corpse to Stand, and regains 3d6 Hit Points."
- **The pack effects (corrected from the spec's loose wording):** `Effect: Claim Corpse - Fleshy` (`bestiary-effects`, `auJ02rr1Jr88oD3Z`) = `CreatureSize medium` and **Weakness 5 slashing**; `Effect: Claim Corpse - Skeletal` (`3np7EyJ8pyrVlpie`) = `CreatureSize medium` and **Weakness 5 bludgeoning**; both unlimited duration, no choice sets. The corpselight's base size is already tiny, so removing the effect makes it Tiny again with no extra step.
- **Wisp form is the absence of a merge:** `flags.pf2e-dungeon-crawl.corpselightMerge { corpseTokenId, corpseActorId?, effectKind: "fleshy" | "skeletal", effectItemId, claimedAt }` on the corpselight **actor** (the actor, not the token: the module's own state, matched by the combatant's actor). Wisp form = a corpselight actor (identified by the pinned Wisp Form item) with no merge flag. `isWispForm(actor)` and `isMerged(actor)` are pure readers in `scripts/corpselight.mjs`.
- **Claim Corpse (entry):** a table entry `{ key: "claim-corpse", name: "Claim Corpse", descriptionHash: "009712f552bc1c", cost: 1, corpse: { maxAgeSeconds: 86400, maxSize: "med", oncePerCorpse: true, adjacentOnly: true, foeOnly: false }, effect: { kind: "claim", heal: "3d6", fleshyUuid: "Compendium.pf2e.bestiary-effects.Item.auJ02rr1Jr88oD3Z", skeletalUuid: "Compendium.pf2e.bestiary-effects.Item.3np7EyJ8pyrVlpie" }, destroysCorpse: false, reviewer: "#2301 planner, read against pf2e 8.7.2 corpselight" }`. **Once per corpse within 24 hours is the existing `consumedBy` mechanism with a time:** `markConsumed`/`isConsumedBy` (`corpses.mjs` ~195) record `(eaterUuid, abilitySlug)` only; the 24-hour "by a corpselight" window needs the claim time, so the plan adds `claimedAt` on the **corpse record** (`record.claimedByCorpselightAt` world seconds) written by the execution, and the eligibility filter refuses a corpse whose `claimedByCorpselightAt` is within 24 hours of now (any corpselight, not just the same one). New corpse filter `maxSize` joins `minSize` in `corpsesNear`/`validateCorpseTable`/`descriptorFromCorpseEntry` (`record.size` against `SIZE_ORDER`; a record without a known size never passes, as `minSize` does) and the `claim` kind joins `EFFECT_KINDS` and its `effectProblems` (heal formula, two bestiary-effects uuids).
- **Prerequisites at execution (re-read; a candidate that no longer holds returns `performed: false`, nothing spent):** wisp form (`isWispForm`), the corpse token adjacent (within one square, `corpsesNear(... adjacent: true)`), size Medium or Small from the record (`maxSize: "med"`), no `claimedByCorpselightAt` within 24 hours, **not exposed to sunlight:** `sceneIsSunlit(scene)` in `scripts/corpselight.mjs`: true when the scene's environment is globally lit at darkness 0: `scene.environment.globalLight.enabled === true` **and** `scene.environment.darknessLevel` within the global light's `darkness {min, max}` (exactly the test `light-adapter.mjs` `baselineSource` already makes, ~80-88), which the dungeon scenes use only for outdoor or sunlit maps; **when the module cannot tell (no environment object) the claim is allowed and the card carries a note** ("Sunlight Powerlessness: confirm the corpselight is not in sunlight"). Owner-review point: the sunlight read is the baseline-globally-lit test only (a token light or a Region of daylight is not read).
- **The claim (execution, Foundry-touching):** (1) the corpselight token moves to the corpse's cell (`token.update({ x, y }, { teleport: true })`, the module's own forced-placement idiom), (2) heals `3d6` (`applyHealing`, the module's healing path used by `applyNpcSelfHeal`), (3) creates the chosen effect from its compendium uuid on the corpselight (`createEmbeddedDocuments("Item", [source])`, the same copy-from-uuid path `applyNpcCorpseTempHp` uses for `effectUuid`): **Skeletal** when the corpse record's traits include `skeleton` or the corpse is a skeletal undead (`traits` includes `skeleton` or the name matches `/skeleton|skeletal/i`), otherwise **Fleshy** (owner-review point: the spec's reading), (4) hides the corpse token (`corpseToken.update({ hidden: true })`; **not deleted**, its loot actor and record stay), (5) writes `corpselightMerge` on the corpselight actor and `claimedByCorpselightAt` on the corpse record. Order: effect and flag first (they are what a failure must undo), then the move, then the heal, then hiding; a failure at any step logs, undoes the merge flag and effect, restores the token position and returns `performed: false` with a GM note. The corpse token being hidden while merged means `isCorpseUsable`/`isRemovableCorpse` and the cleanup sweeps must **not delete a hidden claimed corpse**: Task 2 adds `hidden claimed` to the guards (`isRemovableCorpse` returns false while any corpselight merge references the token).
- **Collapse (merged, 0 HP):** the module's defeat step (`applyDefeatIfReducedToZero`, the single seam; the planner read it at its call sites) checks first: if the actor is merged, set HP to **1**, remove the effect (`effectItemId`), clear the merge flag, move the token back to the corpse cell if it moved (it stands where the corpse was), unhide the corpse token (`hidden: false`), post "the corpse collapses and the corpselight emerges in wisp form", and **do not** defeat the combatant. **In wisp form** at 0 HP the normal defeat applies (destroyed). Task 2 pins this ordering with a test at the seam, because a defeat that already ran (the combatant marked defeated) would be wrong.
- **Wisp loss:** "A corpselight that starts its turn in wisp form must attempt a flat DC 16 check at the end of its turn": the module's end-of-turn effect hook (the worker names it in Task 3 Step 1, e.g. the one that runs end-of-turn persistent effects) calls `wispEndOfTurn(combat, combatant)` for a wisp-form corpselight that **started its turn in wisp form** (record `wispAtTurnStart` at turn start; a corpselight that claimed during the turn did not end in wisp form and is skipped): rolls a flat 1d20 against DC 16 (a posted check), `1 HP` damage on a failure (`applyDamage`, void/untyped damage per the pack: "loses 1 Hit Point" is HP loss, not damage; the module applies it as a direct HP reduction through `actor.update({ "system.attributes.hp.value": ... })` so resistances and weaknesses do not apply; at 0 the normal wisp-form destruction), nothing on a success.
- **The AI in wisp form:** only **Claim Corpse and Fly** are offered. A corpselight in wisp form has no other actions ("can take no actions other than Claim Corpse or Fly"): `wispFormAllows(candidate)` filters the candidate list in the AI vocabulary builder for a wisp-form corpselight (Stride is not offered; Fly is): the filter lives where the vocabulary is assembled (the worker names the function in Task 2 Step 1). Preference: Claim Corpse when an eligible corpse is adjacent or reachable by Flying this turn and the scene is not sunlit; otherwise Fly toward the nearest eligible corpse.
- The card: the corpse, the effect applied, the healing.
- Left out (spec): Death Light and the rest of the stat block (existing candidates or #1589), a second standing-corpse token.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2301, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 3 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| Claim Corpse, Wisp Form | NPC action items (`actionType.value` action / passive), `actions.value` 1 / null | prepared NPC items; `descriptionHash` of `system.description.value` |
| corpse record | n/a | `token.getFlag("pf2e-dungeon-crawl", "corpse")` `{ diedAtWorldTime, size, traits: string[], name, consumedBy, ... }`; `size` a short slug (`med`, `sm`) from `system.traits.size.value` |
| effects | `bestiary-effects` effect items with `CreatureSize` and `Weakness` rules | copied from the uuid onto the actor; prepared `actor.itemTypes.effect` entries |
| merge state | n/a | a module flag on the corpselight actor (Object) |
| scene lighting | n/a | `scene.environment { darknessLevel, globalLight { enabled, darkness { min, max } } }` (`light-adapter.mjs` ~80) |
| HP | `system.attributes.hp.value` | the same Number on the prepared actor; direct update for the 1 HP loss |
| tokens | n/a | `token.update({ x, y }, { teleport: true })`, `hidden` Boolean on the token document |

Type branches: a Medium vs Small vs Large corpse; a skeleton-trait vs fleshy corpse; claimed 1 hour ago vs 25 hours ago; wisp vs merged; sunlit vs not vs unknown; collapse vs wisp-form defeat. Each is in the tests, with live-shaped records (size slug, traits Array) and scenes beside the compendium shape.

## Review Focus

- A Large corpse, an already claimed one (within 24 hours), a non-adjacent one, a merged corpselight and a sunlit scene all refuse the claim, spending nothing (Tasks 1-2).
- The merge heals 3d6, applies exactly one of Fleshy or Skeletal by the corpse's traits, hides (not deletes) the corpse and stamps it (Task 2).
- A hidden claimed corpse is never swept or removed while merged (Task 2).
- Collapse at 0 HP while merged leaves 1 HP, removes the effect, clears the flag and unhides the corpse; wisp-form 0 HP destroys (Task 2).
- In wisp form only Claim Corpse and Fly are offered and the end-of-turn flat DC 16 costs 1 HP on a failure (Task 3).

## Planner findings

- **The pack's Fleshy effect is slashing and the Skeletal one bludgeoning** (the spec wrote "bludgeoning or slashing"); both already set size Medium, and the corpselight's own size is Tiny, so wisp form needs no size handling.
- **The corpse table has no max-size filter and no claim-time record:** the plan adds `maxSize` and a `claimedByCorpselightAt` stamp on the corpse record (the existing `consumedBy` list records no time).
- **No sunlight reader exists;** the closest is the baseline-globally-lit test in `light-adapter.mjs`, which the plan reuses, with a card note when unreadable.
- **Cleanup must spare a hidden claimed corpse:** `isRemovableCorpse`/the sweeps otherwise delete an emptied corpse.
- **Defeat ordering is the risk:** the collapse must run before the module marks the corpselight defeated.

---

### Task 1: The table entry, the filter and the pure state

**Files:**
- Create: `scripts/corpselight.mjs` (`isWispForm`, `isMerged`, `chooseClaimEffect`, `sceneIsSunlit`, `claimWindowOpen`, `wispFormAllows`, `collapseOutcome`)
- Modify: `scripts/npc-corpse-table.mjs` (`claim` effect kind, `maxSize`, `adjacentOnly`), `scripts/corpses.mjs` (`corpsesNear` `maxSize`), `data/npc-corpse-abilities.json` (the entry), `scripts/corpse-cleanup.mjs` (`corpseAbilitiesOf` carries the 24 h window for Claim Corpse)
- Test: `tests/corpselight.test.mjs` (new), `tests/npc-corpse-table.test.mjs`, `tests/corpses.test.mjs`, `tests/corpse-cleanup.test.mjs`

**Interfaces:**
- Produces: `chooseClaimEffect(record) => "skeletal" | "fleshy"`; `claimWindowOpen(record, now) => boolean` (no `claimedByCorpselightAt` within 86400 s); `sceneIsSunlit(scene) => true | false | null` (null = cannot tell); `wispFormAllows(candidate) => boolean` (Claim Corpse and Fly only); `collapseOutcome(actor) => { hp: 1, effectItemId } | null` (null when not merged); the table entry and filter above.

- [ ] **Step 1 (live gate, worker, read-only):** re-print the three hashes with `descriptionHash`; print a live corpselight's items (Wisp Form, Claim Corpse), a corpse record's `size` and `traits`, and a scene's `environment.globalLight`; record on the ticket.
- [ ] **Step 2: Write the failing tests:** the entry validates (cost 1, `claim` kind, two uuids, `maxSize`) and a drifted description hash drops it; `corpsesNear` with `maxSize: "med"` keeps Small and Medium and refuses Large and an unknown-size record; `chooseClaimEffect` returns skeletal for a `skeleton` trait or a "Skeleton" name and fleshy otherwise; `claimWindowOpen` for never claimed, 1 hour ago, exactly 24 hours and 25 hours; `sceneIsSunlit` true for a globally lit scene at darkness 0, false for a dark one, null without an environment; `wispFormAllows` accepts Claim Corpse and Fly and refuses Stride and a Strike; `collapseOutcome` returns 1 HP for a merged actor and null otherwise; `isWispForm` needs the Wisp Form item and no merge flag. Fixtures carry live-shaped records (size slug, traits Array) beside the compendium shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/corpselight.test.mjs tests/npc-corpse-table.test.mjs tests/corpses.test.mjs tests/corpse-cleanup.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2301): Claim Corpse table entry, max-size filter and corpselight state`.

---

### Task 2: The claim, the collapse and the cleanup guard

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcClaimCorpse` and its dispatch beside `applyNpcCorpseTempHp` ~27413, the collapse check in `applyDefeatIfReducedToZero`), `scripts/corpse-cleanup.mjs` (`isRemovableCorpse` guard), `scripts/dungeon-scene.mjs` (`sweepLooseNpcActors` spares a hidden claimed corpse token while merged, if it would delete it: the worker checks), `docs/architecture.md`
- Test: `tests/dungeon-combat-claim-corpse.test.mjs` (new), `tests/corpse-cleanup.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `applyNpcClaimCorpse(combat, combatant, item, descriptor, candidate) => Promise<{ performed, text, gmNote? }>` (never throws; undoes a partial claim); the collapse branch in `applyDefeatIfReducedToZero(combatant)`.

- [ ] **Step 1 (live gate, worker, read-only):** with the owner's agreement, on a scratch scene confirm a token `update({ hidden: true })` hides the corpse and its loot sheet stays reachable; read `applyDefeatIfReducedToZero`'s call sites to place the collapse branch before the defeat is recorded; record on the ticket.
- [ ] **Step 2: Write the failing tests:** claiming heals 3d6 (assert the healing call), creates exactly one of the two effects by the corpse's traits, moves the corpselight to the corpse's cell, hides (not deletes) the corpse token, writes the merge flag and the corpse's `claimedByCorpselightAt`; a second claim of the same corpse within 24 hours is refused and one after 24 hours is allowed; a Large corpse, a non-adjacent one, a merged claimant, a sunlit scene refuse with nothing spent (and an unreadable scene allows with the note); a failure creating the effect undoes the flag and returns `performed: false`; collapse sets 1 HP, removes the effect, clears the flag, unhides the corpse token and does not defeat the combatant; a wisp-form corpselight at 0 HP is defeated normally; `isRemovableCorpse` and the sweeps do not delete a hidden claimed corpse while the merge flag references it and do once it collapses. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-claim-corpse.test.mjs tests/corpse-cleanup.test.mjs` FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (the new `scripts/corpselight.mjs` and its imports go into `docs/architecture.md` in the same PR).
- [ ] **Step 5: Run to verify they pass, then the neighbours** (the corpse ability, Extract Bones and defeat tests; name the real files). PASS.
- [ ] **Step 6: Commit** `feat(#2301): Claim Corpse execution, collapse and the hidden-corpse guard`.

---

### Task 3: Wisp-form behaviour, the end-of-turn loss and the version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`wispEndOfTurn`, the wisp-form candidate filter in the AI vocabulary, the turn-start `wispAtTurnStart` record), `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-wisp-form.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `wispEndOfTurn(combat, combatant) => Promise<string | null>` (the card line, null when it did not apply; never throws).

- [ ] **Step 1 (live gate, worker, read-only):** name the end-of-turn hook the module uses for end-of-turn effects and the AI vocabulary assembly point where the wisp filter goes; record on the ticket.
- [ ] **Step 2: Write the failing tests:** a wisp-form corpselight that started its turn in wisp form rolls a flat check at DC 16 at turn end and loses 1 HP on a failure and nothing on a success; one that claimed during the turn (merged at turn end) is skipped; at 0 HP in wisp form it is destroyed; the AI vocabulary for a wisp-form corpselight holds only Claim Corpse and Fly (no Stride, no Strike, no Death Light) and a merged corpselight keeps its normal vocabulary; Claim Corpse is preferred when an eligible corpse is adjacent and the scene is not sunlit. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-wisp-form.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/corpselight.test.mjs tests/dungeon-combat-claim-corpse.test.mjs tests/dungeon-combat-wisp-form.test.mjs tests/npc-corpse-table.test.mjs tests/corpses.test.mjs tests/corpse-cleanup.test.mjs` plus the existing corpse-ability tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2301): wisp form (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2301, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** yes: a new `scripts/corpselight.mjs`; Task 2 refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a corpselight in wisp form beside a fresh Medium humanoid corpse uses Claim Corpse: it moves into the corpse's cell, heals, shows the Fleshy effect (Skeletal beside a skeleton), the corpse token is hidden; it takes damage to 0 and collapses to 1 HP in wisp form with the corpse back; a second claim of that corpse inside 24 hours is refused; in wisp form it is offered only Claim Corpse and Fly and may lose 1 HP at turn end; a sunlit scene refuses.
- **Owner-review points:** (1) the Fleshy-vs-Skeletal rule is the spec's reading (skeleton trait or name); (2) the sunlight read is only the baseline globally-lit test, with a note when unreadable; (3) wisp loss is a direct 1 HP reduction (no resistances); (4) the claim stamp is per corpse for any corpselight (24 hours).
