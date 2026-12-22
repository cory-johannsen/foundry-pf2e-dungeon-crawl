# Hazard Capability F: A Hazard Casting a Spell (Wheel of Misery) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Wheel of Misery rolls its 1d6 face and casts that face's spell at the nearest creature through a synthetic proxy caster, or stays a GM card when the proxy cannot be proven.

**Architecture:** A hazard actor cannot host a spellcasting entry (pf2e's `HazardPF2e.allowedItemTypes` is only `action` and `melee` plus the base types), so a new leaf `scripts/hazard-cast.mjs` builds an unpersisted NPC proxy actor with one temporary arcane entry (DC 24, attack +14) holding the rolled spell, hands `{ actor: proxy, token: the hazard's token }` to the existing spell resolvers, then discards the proxy. Task 1 is a feasibility gate on Blindness; nothing else ships if it fails.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-casting-a-spell-design.md` (Refs #3449, #3251, #3028, #1748).

**Depends on:** nothing unmerged (capabilities A and B built, PR #3390). #3447 and #3448 also add step kinds to `hazard-turn.mjs`; whichever merges second rebases.

## Global Constraints

- Wheel Spin (2 actions): the first action spins; roll **1d6** for the segment; the second action replicates that segment's spell at **3rd rank, DC 24, spell attack modifier +14**, arcane, targeting the nearest creature in the area with range extended to **100 feet** if needed. Faces: 1 Sleep, 2 Paralyze, 3 Lightning Bolt (100-foot line), 4 Blindness, 5 Caustic Blast, 6 Enfeeble (spell uuids `Compendium.pf2e.spells-srd.Item.<Name>`, from the pack text at planning).
- Whole-or-nothing (#3251): if the proxy cannot resolve, the row stays a GM card and the plan's result is reported; nothing partial ships. The proxy never joins the combat and is always discarded (also on a throw).
- The d6 roll is the module's, shown on the card with the segment. The Wheel Spin reaction stays with the GM (reviewer note). Banshee's Symphony stays a GM card: it needs the Scream reaction's previous-turn failed saves, a creature wailing as the caster, and a drained value that increases instead of replacing; its audit reason says so.
- `dungeon-combat.mjs` is frozen (#2388): the resolvers are called, not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `system.details.routine` HTML containing the six face lines with `@UUID[Compendium.pf2e.spells-srd.Item.X]` | pack `hazards/wheel-of-misery.json` (item `Wheel Spin`, `type: "action"`) | the pack, read at planning |
| spell resolvers | take `combatant` with `combatant.actor.spellcasting.contents[].id` and `.spells.contents[].id`; DC read from the entry, save from the target | n/a | dungeon-combat.mjs:10920, 10975, 11207 |
| temporary entry | `temporaryEntrySource({ dc, adjustment, tradition })` and `temporarySpellSource(spellObject, entryId, rank)` from `npc-cast-with-ability.mjs` build the sources; the #1748 runtime embeds them on a real actor with `createEmbeddedDocuments` | n/a | npc-cast-with-ability-runtime.mjs:108-124 |

## Review Focus

- Each of the six faces resolves its spell at the nearest creature (a single target, a burst, a 100-foot line) with DC 24 and attack +14 exactly.
- The proxy never appears in `combat.combatants` and is discarded after a success, a refusal and a throw.
- A hazard whose cast cannot resolve (no creature, spell missing from the compendium, proxy build fails) stays a GM card, with nothing partially applied.
- The nearest creature is measured from the hazard's token and is not the hazard itself or a defeated creature.
- A changed routine text disables the row (hash pin).

## File Structure

- Create `scripts/hazard-cast.mjs`, `tests/hazard-cast.test.mjs`, `tests/hazard-turn-cast.test.mjs`.
- Modify `scripts/hazard-turn.mjs` (the `castSpell` step and its validation), `data/hazard-routines.json`, `tests/fixtures/hazard-routine-audit.json` (find the Wheel of Misery and Banshee's Symphony rows by name), `docs/architecture.md`, GROUPS.

---

### Task 1: The feasibility gate (proxy caster on Blindness)

**Files:** Create `scripts/hazard-cast.mjs` (the proxy builder only), `tests/hazard-cast.test.mjs`.

**Interfaces:**
- Produces: `buildProxyCaster({ name, dc, attack, tradition = "arcane", spellUuid, rank }): Promise<{ actor, entryId, spellId, discard: () => Promise<void> } | null>` (null with nothing left behind when the spell is missing or the host cannot be built); `proxyNumbers(proxy): { dc, attack }` (the DC and spell attack the resolvers will read).

- [x] **Step 1: Write the failing tests** (live-shaped: an `npc` actor-like object whose `spellcasting` is a Collection-like with `.contents`, an entry whose `.spells.contents` holds the spell, `system.spelldc`-style DC/attack): `buildProxyCaster` for Blindness returns an actor whose single entry holds the spell at rank 3 with `proxyNumbers` exactly `{ dc: 24, attack: 14 }`; a missing spell uuid returns null and leaves nothing; `discard` is idempotent and also runs when the caller throws.
- [x] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-cast.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** `buildProxyCaster`. Read first how the #1748 runtime embeds its temporary entry (`npc-cast-with-ability-runtime.mjs:108-124`) and reuse `temporaryEntrySource`/`temporarySpellSource`; build the host as an **unpersisted** NPC actor (`new CONFIG.Actor.documentClass({ type: "npc", name, items: [...] })`, embedded items given in the source data because an unpersisted actor cannot `createEmbeddedDocuments`), arcane tradition, spell DC 24 and attack +14 forced through the entry's `adjustment` the way #1748 forces its DC. If an unpersisted host cannot carry the entry, fall back to a short-lived world actor deleted in `discard`, and record which host won in the PR body.
- [ ] **Step 4: Gate the rest.** Run the live proof through the ops-verifier (zz scratch scope, `noRewards`, `holdAi`): build the proxy on Blindness, resolve it against a scratch creature with `castSpellAndApplySave`, confirm the save DC reads 24 and the attack reads +14. **If it fails, stop: ship only the audit reason update (Banshee's Symphony and the Wheel row stay GM cards with the new reason) and report to the dispatcher; Tasks 2-3 do not ship.**
- [x] **Step 5: Run to verify pass:** the same test file. Expected: PASS.
- [x] **Step 6: Commit** `git commit -m "feat(#3449): a proxy caster for a hazard's spell"`.

### Task 2: The `castSpell` step and the Wheel row

**Files:** Modify `scripts/hazard-turn.mjs`, `scripts/hazard-cast.mjs`, `data/hazard-routines.json`; Test `tests/hazard-turn-cast.test.mjs`.

**Interfaces:**
- Consumes: Task 1's `buildProxyCaster`; the spell resolvers (`castSpellAndApplySave`, `castAreaSpellAndApplySaves`, `castChainSpellAndApplySaves`, `castAttackSpellAndApplyRoll`) arrive in `deps.castCore` (set once from `module.mjs`, as `setHazardSaveCore` does, since `hazard-turn-runtime.mjs` cannot import `dungeon-combat.mjs`).
- Produces: step `{ action: "castSpell", table: "d6", faces: [{ face, spellUuid, kind: "single"|"area"|"line", save?: "will"|"fortitude"|"reflex" }...], rank: 3, dc: 24, attack: 14, rangeFeet: 100 }` accepted by `validateRoutineTable`; `nearestCreature(combat, combatant): combatant | null`; `runCastStep(combat, combatant, step, deps): Promise<number | null>` (null means GM card).

- [x] **Step 1: Write the failing tests** (live-shaped hazard `type: "hazard"`, tokens in a module room; the real Wheel row; a stubbed `castCore` that records which resolver ran with what): each face 1-6 drives the right resolver kind at the nearest creature with `dc 24`, `attack 14`, rank 3 (Sleep, Paralyze, Blindness, Enfeeble single save/attack as the spell says; Caustic Blast an area burst centred on the nearest creature; Lightning Bolt a 100-foot line through the nearest creature); the card shows the roll and the segment; the proxy is discarded on success, refusal and throw and never appears in `combat.combatants`; no creature, a missing spell or a null proxy returns null and the routine stays a GM card with nothing applied; a changed text matches no row; the validator rejects a face table that is not six distinct faces 1-6.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn-cast.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** `validateCastStep`, `nearestCreature` (grid distance between token footprints, ignoring hazards and defeated), `runCastStep` and the `runRoutine` branch (the whole routine is a GM card when this step returns null, as for a missing `hazardArea`, #3251). The row goes in `data/hazard-routines.json` with the hash computed from the pack text (never typed from memory): the first action is the spin line, the second a `castSpell` step. Wire `castCore` from `module.mjs` beside `setHazardSaveCore`.
- [x] **Step 4: Run to verify pass:** the new test, the existing hazard-turn, hazard-routine-save and audit tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "feat(#3449): the Wheel of Misery casts its face's spell"`.

### Task 3: Audit, architecture docs and the live check

**Files:** Modify `tests/fixtures/hazard-routine-audit.json`, `docs/architecture.md`, GROUPS.

- [x] **Step 1:** Flip the Wheel of Misery row to `entered` with its reason; rewrite Banshee's Symphony's reason (the Scream presence timer, a creature wailing as the caster, drained values that increase). If the audit fixture holds no row named for either, add it in the same shape.
- [x] **Step 2:** `update-architecture-docs`: `hazard-cast.mjs` imported by `hazard-turn.mjs`, `castCore` wired from `module.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 3: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Wheel of Misery in a module room with two creatures: the turn rolls the d6, casts the face at the nearer creature with DC 24, leaves no proxy in the combat or the actors directory, and a forced face 3 draws the 100-foot line.
- [x] **Step 4: Commit** `git commit -m "feat(#3449): audit the Wheel of Misery and record why Banshee's Symphony stays a GM card"`.

## Gate

- Task 1 Step 4's live proof passes (else Tasks 2-3 do not ship); targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 3); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `castSpell` step with a hash-pinned face table (Task 2); the proxy caster (Task 1); the feasibility gate with whole-or-nothing fallback (Task 1 Step 4); module-rolled d6 on the card (Task 2); Banshee's Symphony stays a GM card with its reason (Task 3); the audit flip (Task 3); the four spec tests (Tasks 1-2).
- Left to code reads at implementation: whether an unpersisted actor can carry the entry (Task 1 Step 3 has the world-actor fallback), how the resolvers take an area/line context for the burst and the line (`castAreaSpellAndApplySaves`'s `areaCtx`), and the exact `temporaryEntrySource` options that force DC 24 and +14.
- Types: `buildProxyCaster`, `proxyNumbers`, `nearestCreature`, `runCastStep`, `castCore` and the `castSpell` step are named the same in every task.
