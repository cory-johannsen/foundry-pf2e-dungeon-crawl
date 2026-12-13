# Battle Medicine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Battle Medicine works for a human (the system's Treat Wounds roll, plus a toolkit/immunity pre-check and the 1-day immunity applied after) and for an AI-controlled character (its own candidate: Medicine check at the highest DC its rank allows, healing by degree, immunity applied), never removing wounded.

**Architecture:** A new `scripts/battle-medicine.mjs` holds the pure rules (DC ladder, healing by degree, ward target choice, immunity check) and the Foundry half (pre-check card, immunity effect). The player path hooks the feat card and the system's Treat Wounds result on the acting client, as Defensive Advance does (`scripts/defensive-advance.mjs`); the AI path is a reviewed character candidate that rolls through `rollSkillAgainstDc` (`dungeon-combat.mjs` ~26304).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-battle-medicine-design.md` (#2588, from the #2569 audit); builds on #1278 and `scripts/npc-check-heal.mjs` (the check-then-heal pattern).

## Global Constraints

- Pin: feat `Battle Medicine` (`feats/skill/level-1/battle-medicine.json`, general and skill, `system.actions.value` 1, prerequisite "trained in Medicine", no rule elements), `descriptionHash` `0a50ad572830ee` (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints it in Task 1 Step 1). A changed text disables the entry and whispers the GM once. Cost read with `featActionCost(item)`. Lookup by the per-feat-item flag (a general/skill feat, not a class feat).
- Treat Wounds numbers come from the system's macro (`treatWoundsMacroCallback`, `pf2e.mjs` ~13870): DC 15 trained, 20 expert, 30 master, 40 legendary; success 2d8, critical success 4d8, plus 10, 30 or 50 at the higher DCs; critical failure 1d8 (untyped damage; the macro posts it without `[healing]`). Magic Hands (2d10 / 4d10) applies to a human's macro roll and is read by the system; the AI path uses the plain dice (Risky Surgery and Magic Hands for the AI are left out, as the spec says). The plan restates the dice table in `BATTLE_MEDICINE_TABLE` and a test pins it against the macro's constants read in the worker's Step 1.
- Immunity: the pack's `Effect: Battle Medicine Immunity` (`feat-effects/effect-battle-medicine-immunity.json`, 1 day, no rule elements), put on the target with `flags.pf2e-dungeon-crawl.battleMedicine = { healerActorId }`. Immune to **that healer's** Battle Medicine only; **never** `Effect: Treat Wounds Immunity` and never blocked by it.
- The wounded condition is never removed (the feat text says so). The system's macro callback only rolls and posts the healing (it never touches wounded); Task 2 Step 1 confirms on the live result card and, if a card button offers to remove wounded, the card gets a note.
- A healer's toolkit worn or held: an inventory item with `system.slug` `healers-toolkit` or `healers-toolkit-expanded`, carried and not stowed (`system.equipped.carryType` `held` or `worn`).
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2588, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat item | `type: "feat"`, `system.actions.value: 1`, `system.prerequisites.value: [{ value: "trained in Medicine" }]` | prepared item on `actor.itemTypes.feat`; printed live in Task 1 Step 1 |
| Medicine proficiency | n/a | `actor.skills.medicine.rank` (0-4, derived), `actor.skills.medicine.roll(...)` (the call `rollSkillAgainstDc` uses) |
| toolkit | equipment item, `system.slug: "healers-toolkit"` | `actor.itemTypes.equipment`, `system.equipped.carryType` (`worn`/`held`/`stowed`); printed live in Step 1 |
| target HP | n/a | `actor.system.attributes.hp.value/max` (derived on prepared data; wounded is a condition item `actor.itemTypes.condition`, `slug: "wounded"`) |
| immunity | effect item, `system.slug` `effect-battle-medicine-immunity`, `system.duration { unit: "days", value: 1 }` | `actor.itemTypes.effect`; the healer id read from the module flag, never from `system.context.origin` (origin may be absent) |
| feat card | chat message with `flags.pf2e.origin { type: "feat", rollOptions: ["origin:item:slug:battle-medicine", ...] }` | same pattern as `isDefensiveAdvanceMessage` |

Type branches: a healer holding vs stowing the toolkit; a target with this healer's immunity, another healer's immunity and Treat Wounds immunity; each degree; an AI with and without an eligible ally; proficiency ranks 1-4. Each is in the tests, with live-shaped actors beside the pack shape.

## Review Focus

- A missing, stowed toolkit or an already-immune (to this healer) target gets a card message, not a roll (Tasks 1, 2).
- A second use by the same healer is refused; another healer's use is allowed; Treat Wounds immunity neither blocks nor is applied (Task 1).
- The AI heals only the most-hurt adjacent non-immune ally below half HP, at the highest DC its rank allows, and never removes wounded (Task 3).
- A critical failure deals 1d8 untyped damage to the target (Task 3).
- A drifted feat text disables the entry (Task 1).

## Planner findings

- The system's Treat Wounds callback only rolls dice and posts a card; it neither applies the healing nor touches wounded, so the module's "does not remove wounded" worry is a card note at most; the worker checks the live card.
- A human's healing is applied by the player from the card; the module applies the immunity after the check, from the outcome of the Treat Wounds roll message (`flags.pf2e.origin.messageId` points back to the feat card), so it needs the player's Medicine check result before the immunity is added (a critical failure still applies the immunity; the text says "the target is then immune", not "on a success").
- Risky Surgery and Magic Hands are the system's for a human and left out for the AI (spec).

---

### Task 1: Rules, pin and immunity

**Files:**
- Create: `scripts/battle-medicine.mjs`
- Test: `tests/battle-medicine.test.mjs` (new)

**Interfaces:**
- Produces: `BATTLE_MEDICINE = { name: "Battle Medicine", descriptionHash: "0a50ad572830ee" }`; `isBattleMedicine(item)`; `hasHealersToolkit(actor)`; `dcForRank(rank) => { dc, bonus } | null` (rank 1 trained 15/+0, 2 expert 20/+10, 3 master 30/+30, 4 legendary 40/+50; rank 0 null); `healingFor(outcome, bonus, { magicHands = false }) => { formula, kind: "heal" | "damage" | null }`; `isImmuneToHealer(targetActor, healerActorId) => boolean`; `applyImmunity(targetActor, healerActor, deps?)` (the pack effect via its UUID, flagged with the healer id; falls back to a hand-built 1-day effect if the UUID will not resolve).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** re-print the hash; on the live world print the feat item on Griffith VanMercer, his toolkit's `carryType`, `skills.medicine.rank`, the pack effect, and one real Treat Wounds result card's buttons (does it offer a wounded removal?); read the macro's dice from `treatWoundsMacroCallback`; record on the ticket.
- [x] **Step 2: Write the failing tests:** `isBattleMedicine` true for the real text, false for a one-word change; `dcForRank` for ranks 0-4; `healingFor` for each outcome (2d8, 4d8, 1d8 damage, none) with the +10/+30/+50 bonuses and with Magic Hands; `hasHealersToolkit` true for held or worn toolkit (either slug), false when stowed or absent; `isImmuneToHealer` true only for an effect flagged with that healer id (another healer's, and Treat Wounds immunity, do not count); `applyImmunity` adds the flagged effect once and never the Treat Wounds immunity. Fixtures use live shapes (prepared items, flags) beside the pack shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/battle-medicine.test.mjs` FAIL.
- [x] **Step 4: Implement.**$
- [x] **Step 5: Run to verify they pass.** PASS.$
- [x] **Step 6: Commit** `feat(#2588): Battle Medicine rules and immunity`.

---

### Task 2: The player path

**Files:**
- Modify: `scripts/battle-medicine.mjs` (`onBattleMedicineCard(message, deps?)`, `onTreatWoundsResult(message, deps?)`, `registerBattleMedicineHooks`), `scripts/module.mjs` (register beside line 1564), `lang/en.json`
- Test: `tests/battle-medicine-player.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: the feat-card hook (acting client only: author is the user, not agent-controlled): posts a card message when the toolkit is not worn/held or the single targeted token is immune to this healer (the player decides; nothing is blocked); the Treat Wounds result hook (the system's result message whose `flags.pf2e.origin.messageId` is the feat card): applies the immunity to the card's target once, whatever the degree.

- [x] **Step 1: Write the failing tests:** card with no toolkit posts the message; card with an immune target posts it; a clean card posts nothing; the result message applies the immunity once (a re-delivered message does not duplicate); a message from another user's client is ignored; the wounded note appears only if Task 1 Step 1 found a removal button (otherwise no note, asserted).
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/battle-medicine-player.test.mjs` FAIL.
- [x] **Step 3: Implement** (the matcher mirrors `isDefensiveAdvanceMessage`: `origin.rollOptions` contains `origin:item:slug:battle-medicine`, then the hash check).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2588): Battle Medicine pre-check and immunity for players`.

---

### Task 3: The AI candidate, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the character candidate beside the other reviewed feat candidates, after reading `computeCompositeVocabularyEntries` ~12096; `executeBattleMedicine`), `scripts/battle-medicine.mjs` (`chooseBattleMedicineTarget(candidates)`), `docs/architecture.md` (via `update-architecture-docs` if the import graph changed), `module.json` (`version`, `download`)
- Test: `tests/battle-medicine-ai.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `chooseBattleMedicineTarget(adjacentAllies) => ally | null` (below half HP, not immune to this healer, most-hurt first by missing HP, then lowest id); `executeBattleMedicine(combat, combatant, target)`: rolls `rollSkillAgainstDc(actor, "medicine", dc)`, applies `healingFor(degree, bonus)` (healing through the actor's HP update clamped to max; a critical failure as 1d8 untyped damage to the target), then `applyImmunity`; the card names the healer, target, DC, degree, HP and the immunity; wounded is never touched.

- [x] **Step 1: Write the failing tests:** not offered with no toolkit, rank 0 Medicine, no adjacent ally, or only healthy or immune allies; the most-hurt adjacent ally below half HP is chosen; the DC is the highest the rank allows (15/20/30/40) and the dice by degree; healing is clamped to max HP; a critical failure deals 1d8 untyped to the target; wounded is unchanged in every case; the immunity is applied after every degree and a second use is refused; an enemy is never chosen. Fixtures use live shapes.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/battle-medicine-ai.test.mjs` FAIL.
- [x] **Step 3: Implement** the candidate (cost from `featActionCost`; weight by missing HP share) and the executor.
- [x] **Step 4: Run to verify they pass,** then `npx vitest run tests/battle-medicine.test.mjs tests/battle-medicine-player.test.mjs tests/battle-medicine-ai.test.mjs tests/module-manifests.test.mjs` plus the neighbours of the composite-feat vocabulary (`ls tests | grep -i "composite\|feat-action"`). PASS; one full suite on the branch before the PR.
- [x] (skipped: versions are assigned at merge, #2386; architecture refreshed) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md` if the import graph changed.
- [x] **Step 6: Commit** `feat(#2588): Battle Medicine AI candidate (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2588, stays open").

---

## Gate

- **Architecture impact:** none expected beyond one new `scripts/` file; Task 3 runs `update-architecture-docs` and commits any change in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Griffith VanMercer uses Battle Medicine on an adjacent ally without a toolkit (card message), then with one: the roll and healing come from the system, the ally gets the 1-day immunity; a second use is warned; Treat Wounds still works on the same ally; an AI-controlled Father Threepwood heals the most-hurt adjacent ally below half HP and gains no wounded removal.
- **Owner-review points:** (1) the AI target rule (most-hurt adjacent ally below half HP) is the spec's call; (2) the AI uses plain dice (no Magic Hands, no Risky Surgery); (3) the human immunity is applied from the Treat Wounds result message, so a player who rolls from outside the card gets no immunity.
