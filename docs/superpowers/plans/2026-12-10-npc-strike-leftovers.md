# NPC Strike Leftovers: Surgical Rend and Sixfold Flurry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** NPCs use Sixfold Flurry (Calikang) and Surgical Rend (Interlocutor).

**Architecture:** Sixfold Flurry is a reviewed `NPC_STRIKE_OVERRIDES` entry (`scripts/npc-strike-shapes.mjs:948`) on `multiStrikeVariant`, extended with `limbCaps`, an "up to" count and an `acBonusEffect` rider; `multiStrikeVariantActions`, the target planner (`dungeon-combat.mjs:17843`) and `executeMultiStrikeVariant` (`:18494`) learn the new params. Surgical Rend runs as Rend through the existing `rend` shape, with a wound rider (a flagged system effect on the target) and a `createChatMessage` damage handler that adds the +1d6 precision from any attacker. No new scripts file is required for the Flurry; the wound logic lives in a new pure module `scripts/surgical-wound.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-strike-leftovers-design.md` (#1763; builds on #978, #933, #922)

## Global Constraints

- **Sixfold Flurry:** up to two longsword and four fist Strikes, each at a different target, counting toward the multiple attack penalty without increasing it until all are made; for 1 round, a circumstance bonus to AC equal to the Strikes not taken, to a maximum of +4. One vocabulary entry per legal total, from 2 up to the number of distinct targets in reach, capped at 6; longswords first, each against a different target, best-ranked targets first. Every Strike rolls at the current MAP (`deferredIncrease`), which rises once after all are made. AC bonus `min(4, max(0, 6 - taken))` through the system's Sixfold Flurry effect with its `ChoiceSet` pre-filled (#922), duration 1 round. Hungry Flurry and Pull Apart are unchanged.
- **Surgical Rend:** works as Rend (the `rend` shape); if the target is a living creature with organs and muscle (not undead, not a construct, not an ooze, plant, fungus, elemental or incorporeal creature; the trait list lives in the entry and is flagged for owner review), it gets a wound: the system's Surgical Rend effect on the target with its own flag, so it outlives combat. Until restored to maximum Hit Points, Strikes against it deal an additional 1d6 precision damage. The wound is removed when the target's HP reaches its maximum (an `updateActor` check) or when the effect is deleted; it stays if the source is defeated.
- **The 1d6** must reach PC-rolled Strikes. The plan's first task confirms the hook (below); if none works, the wound half is left out under the completeness rule, Surgical Rend works as plain Rend, and the audit lists the missing part with a ticket.
- Both entries pinned by `descriptionHash`; the audit fixture fails on a new unreviewed variant; both rows leave the `oneOffRider` group.
- Foundry 14 only. Deployment impact: a `createChatMessage` hook is a runtime change; no world reload beyond the normal module update (registered in `module.mjs` with the other `createChatMessage` hooks, lines 1366-1378). Architecture impact: new `scripts/surgical-wound.mjs`, so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Damage hook chosen (to be confirmed in Task 1):** the module already reacts to PF2e chat cards from every client through `createChatMessage` (`handleAttackRollForOtherReactions`, `dungeon-combat.mjs:5654`, reads `message.flags.pf2e.context` for type, target token and outcome). A sibling handler `handleDamageRollForWound(message)` reads the damage-roll card (`context.type === "damage-roll"`, `context.target.token`, `context.outcome`), and when the target actor carries the wound flag, applies a SEPARATE follow-up of 1d6 precision damage (doubled on a critical hit, damage type = the card's first damage type) through `target.actor.applyDamage`, posting a short card. This reaches player- and NPC-rolled Strikes alike and does not edit the original roll (a pf2e `DamageDice` rule element on the TARGET does not apply to an attacker's roll, so no rule element can do this). Residual: the +1d6 is a second damage application, so weaknesses and resistances apply to it on their own; the PR records that.
- **Task 1 confirms the hook** by reading the damage card's flags in the installed pf2e (`context.type`, `context.target`, `context.outcome`, `rolls[].options.damage`) and recording them; if the damage card carries no target token, the plan's fallback applies.
- **Wound flag:** `flags.pf2e-dungeon-crawl.surgicalWound = { sourceId }` on the effect item, which is NOT tagged `agentSelfEffect` (it outlives combat; the #1249 lesson).
- **Removal at max HP:** `updateActor` handler (the same registration style as the #1156 damage detector) deletes wound effects when `hp.value >= hp.max`.
- **limbCaps expansion:** `multiStrikeVariantActions` gains the `limbCaps` branch returning `[{ action, limb }]` ordered longswords first; the "up to" total `n` takes the first `n` Strikes obeying each cap, so totals 2..6 are legal when there are enough distinct targets.
- **Legal totals:** one candidate per total `n` in `2..min(6, targetsInReach)`, with the group built as the existing "different" mode does (best-ranked targets, `byHpThenId`).

## Review Focus

- A single target in reach: no Flurry entry; two targets: totals 2 only; seven targets: totals capped at 6; one longsword only: totals bounded by the caps.
- AC bonus at 2, 4 and 6 Strikes: +4, +2, +0; never above +4; applied once per use and gone after the next turn start.
- MAP rises exactly once after all Strikes (not per Strike).
- A Strike that kills a target mid-sequence: the remaining Strikes continue on their own targets.
- Surgical Rend on an undead, construct, ooze, plant, fungus, elemental or incorporeal creature: no wound; on a living creature: wound on a hit only (not a miss).
- Any attacker (PC, NPC, minion) hitting a wounded target: +1d6 precision once per damage roll; critical hit doubles it; a missed attack adds nothing.
- Healing to max HP removes the wound; healing to just under max keeps it; the source being defeated keeps it.
- Hungry Flurry, Pull Apart and plain Rend behave exactly as before.

---

### Task 1: Confirm the damage hook and the effects

**Files:**
- Create: `scripts/surgical-wound.mjs`, `tests/fixtures/pf2e-damage-card.json`
- Test: `tests/surgical-wound-card.test.mjs` (new; uses the fixture of a real pf2e damage chat card)

- [x] **Step 1:** Read a real damage-roll chat message from a live world (the `foundry-rest` skill, or a card captured to `tests/fixtures/pf2e-damage-card.json`) and record `flags.pf2e.context.type`, `.target`, `.outcome` and the damage types. If the card has no target token or no outcome, mark the hook unusable: skip Tasks 3-4's wound half, ship Task 2 and Surgical Rend as plain Rend (still pinned by hash), and tell the dispatcher so a ticket can be filed.
- [x] **Step 2: Write failing test:** the pure `parseDamageCard(message): { targetTokenId, outcome, damageTypes } | null` on the fixture.
- [x] **Step 3: Run to verify failure:** `npx vitest run tests/surgical-wound-card.test.mjs` Expected: FAIL.
- [x] **Step 4: Implement** `parseDamageCard` in the new `scripts/surgical-wound.mjs`.
- [x] **Step 5: Run to verify pass:** same command. Expected: PASS. Commit:
```bash
git add scripts/surgical-wound.mjs tests
git commit -m "feat: read the PF2e damage card for wound follow-ups (Refs #1763)"
```

### Task 2: Sixfold Flurry

**Files:**
- Modify: `scripts/npc-strike-shapes.mjs` (the reviewed `NPC_STRIKE_OVERRIDES` entry: `limbCaps: { longsword: 2, fist: 4 }`, `upTo: 6`, `minCount: 2`, `targetMode: "different"`, `acBonusEffect`; the vocabulary description at `:1197`), `scripts/dungeon-combat.mjs` (`multiStrikeVariantActions`, the multiStrikeVariant candidate branch at `:17843` for `upTo`, `executeMultiStrikeVariant` for `limbCaps` and the AC effect)
- Test: `tests/dungeon-combat-sixfold-flurry.test.mjs` (new)

**Interfaces:**
- Produces: `multiStrikeVariantActions(actor, params, gridDistanceFt)` returns `[{ action, limb }]` ordered by cap order when `params.limbCaps` is set (unchanged shape otherwise); candidates carry `count` (the legal total).

- [x] **Step 1: Write failing tests:** the Review Focus Flurry cases (legal totals, caps, different targets, one MAP step, +4/+2/+0 AC bonus via the pre-filled system effect with duration 1 round); Hungry Flurry and Pull Apart snapshots unchanged.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-sixfold-flurry.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** The effect uuid and its `ChoiceSet` come from the pf2e pack (pinned 8.7.2; see #1909) and are applied with the existing `applyChoice`/`legalChoices` helpers the #922 path uses.
- [x] **Step 4: Run to verify pass:** same command plus `tests/npc-strike-shapes*.test.mjs`, `tests/dungeon-combat-multi-strike*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: NPCs use Sixfold Flurry (Refs #1763)"
```

### Task 3: Surgical Rend wound

**Files:**
- Modify: `scripts/surgical-wound.mjs` (`hasOrgansAndMuscle(actor, excludedTraits)`, `woundShouldRemain(hp)`), `scripts/npc-strike-shapes.mjs` (the `rend` descriptor for Surgical Rend carries `wound: { effectUuid, excludedTraits }` via a reviewed override entry), `scripts/dungeon-combat.mjs` (the rend executor applies the wound after a successful Rend; `updateActor` removal)
- Test: `tests/surgical-wound.test.mjs`, `tests/dungeon-combat-surgical-rend.test.mjs` (new)

- [x] **Step 1: Write failing tests:** `hasOrgansAndMuscle` for each excluded trait (undead, construct, ooze, plant, fungus, elemental, incorporeal) and a living creature; Rend plus the wound on a hit only; the wound effect carries the flag and not `agentSelfEffect`; healing to max removes it, just under keeps it; the source's defeat keeps it.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/surgical-wound.test.mjs tests/dungeon-combat-surgical-rend.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus the existing Rend tests (`tests/dungeon-combat-rend*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Surgical Rend wounds a living target (Refs #1763)"
```

### Task 4: The +1d6 from any attacker

**Files:**
- Modify: `scripts/surgical-wound.mjs` (`woundFollowUp(card, targetActor): { formula, damageType } | null`), `scripts/dungeon-combat.mjs` (`handleDamageRollForWound(message)`), `scripts/module.mjs` (`Hooks.on("createChatMessage", handleDamageRollForWound)` beside the existing handlers, GM-only like them)
- Test: `tests/surgical-wound-damage.test.mjs` (new)

- [x] **Step 1: Write failing tests:** a damage card against a wounded target yields `1d6` precision of the card's damage type once; critical outcome doubles to `2d6`; an unwounded target, a card with no target, and a non-damage message yield nothing; the handler runs only on the active GM and applies the damage once per card (guard against double hooks by message id).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/surgical-wound-damage.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Skip this task if Task 1 marked the hook unusable.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: wounded targets take +1d6 precision from any attacker (Refs #1763)"
```

### Task 5: Audit, architecture, version, PR

- [ ] **Step 1:** Add both abilities to the reviewed-override slice and regenerate the self-ability audit fixture rows (they leave `oneOffRider`; if the hook was unusable, Surgical Rend's wound is listed with the missing part) and review the diff. Add a vocabulary test that each entry is described to the model (the Flurry's legal total and AC bonus; Surgical Rend's wound).
- [ ] **Step 2:** Run `update-architecture-docs` (new `scripts/surgical-wound.mjs`, imported by `dungeon-combat.mjs`) and commit its output.
- [ ] **Step 3:** `npx vitest run` Expected: PASS.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1763" (no closing keyword), records the damage-card findings and flags the excluded-trait list for owner review. It needs a live check (a Calikang Flurry on four foes; a PC hitting a wounded target), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts tests module.json
git commit -m "feat: strike leftovers audit rows and architecture; bump version for #1763"
```
