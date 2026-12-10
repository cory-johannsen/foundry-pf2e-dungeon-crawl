# Stitch Skin Use Memory and Flay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Skitterstitch and Skinstitch use Flay (a blade Strike with a persistent-bleed rider) and then Stitch Skin (regain 8 HP), which is offered only after a successful Flay since its last use.

**Architecture:** A small per-combat memory store (`scripts/ability-memory.mjs`, a combat flag shaped like `abilityRecharge`), an `abilityUsedSince` requirement predicate, a reviewed `NPC_STRIKE_OVERRIDES` entry for Flay on a new Strike-plus shape `strikeWithBleedOnDamage`, and a reviewed requirement override that lets Stitch Skin parse as an ordinary `selfHeal`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-stitch-skin-use-memory-design.md` (#1672; tracker #1585)

## Global Constraints

- Flay text (pinned): "The <name> makes a blade Strike against an animal or humanoid. On a success, the <name> slices a long strip of flesh from the target; if the <name> dealt damage, it deals an additional 1d6 persistent bleed damage." 2 actions, Skitterstitch (Agents of Edgewatch) and Skinstitch (Bestiary 3). Stitch Skin: 1 action, manipulate; "hasn't used this ability since the last time it successfully used its Flay ability"; `@Damage[8[healing]]`.
- "Successfully used Flay" is a Strike that hits (success or critical success). A miss sets nothing. A creature that never used Flay successfully cannot use Stitch Skin.
- Stitch Skin clears the memory when used; the store clears at combat end. Other abilities named Flay stay out (Skinsaw Seamer, Wrent Dicaspiron).
- Foundry 14 only. Deployment impact: none (runtime code, no new hook registration). Architecture impact: one new `scripts/` file, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **The Strike-plus family cannot express Flay as it stands.** The only persistent-bleed rider is `equipmentStrike.bleedWhen`, tied to breaking armor (`npc-strike-shapes.mjs:926`, executed at `dungeon-combat.mjs:18132`). Flay needs "bleed if the Strike dealt damage", so the plan adds one new shape `strikeWithBleedOnDamage` through the reviewed override table (`NPC_STRIKE_OVERRIDES`, `findStrikeOverride` at `npc-strike-shapes.mjs:1016`: the override matches by name and a text substring, one entry per distinct text, the pattern Pull Apart and Twin Bites use). The spec's "leave Flay out and ticket" fallback is not needed.
- **"Dealt damage" is observable.** `rollAndApplyStrikeAtVariant` takes `extras.onDamage(roll, outcome)`; returning `true` means "I handled the damage" (armor redirect), so an observer must return `false` and only record that damage was rolled (`dungeon-combat.mjs:18833`, `runOnDamageRedirect`). A hit whose damage is fully resisted or immune still counts as "dealt damage" only when the applied total is above 0; the worker reads the applied amount from the same hook and the Strike result, and where the Strike path cannot report it, treats a rolled total above 0 as damage dealt and notes the approximation in the code comment.
- **Targets: animal or humanoid.** The candidate list filters on the target's actor traits (`animal` or `humanoid`), the same way `npcStrikeOptions` filters by reach (`dungeon-combat.mjs:17740`). The sample text is the full ability, so the filter is a field on the descriptor (`targetTraitsAny: ["animal","humanoid"]`), not parsed.
- **Persistent bleed application.** The repo has no helper that adds a persistent-damage condition to a target (only parsing, `npc-ability-parse.mjs:1152`). The worker creates the system's `persistent-damage` condition (`system.persistent: { damageType: "bleed", formula: "1d6", dc: 15 }`, flat check DC 15 by default) the same way the repo creates other conditions on an actor; if a shared helper exists after #1594/#1663 merge, it is reused.
- **Stitch Skin parses today except for its requirement.** It is a 1-action `selfHeal` with `@Damage[8[healing]]`; only `parseRequirementClause` (`npc-self-parse.mjs:192`) rejects "hasn't used this ability since the last time it successfully used its Flay ability". The plan adds the one phrasing to the grammar, producing `{ type: "abilityUsedSince", memory: "flay", state: "succeeded" }`, matched only when the clause names an ability ("its <Name> ability"); it is resolved against the store by `npcSelfRequirementHolds` (`dungeon-combat.mjs:8171`). The healing amount stays parsed from the item (cross-checked by the existing path), so no separate Stitch Skin table is built; the spec's "entry pinned by `descriptionHash`" is met by the audit test pinning the two rows' hashes. (Same deviation as #1671; reported to the specifier.)
- **Combat-end cleanup** goes beside the existing combat-end hooks (`dungeon-combat.mjs:22811`, where `endForms` runs); flags on the combat document are dropped with the combat, so the explicit clear is for a combat that is reused.

## Review Focus

- Flay on an animal and on a humanoid is offered; on a construct, undead or other target it is not.
- A hit that deals damage adds the 1d6 persistent bleed; a hit fully negated by immunity or resistance (no damage dealt) adds none yet still sets the memory; a miss adds nothing and sets no memory.
- A critical hit sets the memory once; two Flays set one memory.
- Stitch Skin: not offered before any Flay, after a miss, after it was used, or at full HP; offered after a successful Flay; clears the memory.
- Combat end clears the store; a creature defeated mid-combat leaves no stale record that matters.
- A changed Flay or Stitch Skin description is not served (the override matches text; the grammar rejects what it cannot read).

---

### Task 1: Memory store and predicate

**Files:**
- Create: `scripts/ability-memory.mjs`
- Modify: `scripts/npc-self-parse.mjs` (`parseRequirementClause`), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds`)
- Test: `tests/ability-memory.test.mjs` (new), `tests/npc-self-parse.test.mjs` (existing file or its requirement-test sibling)

**Interfaces:**
- Produces:
  - `getAbilityMemory(combat, combatantId, key): string | null`, `setAbilityMemory(combat, combatantId, key, value): Promise<void>`, `clearAbilityMemory(combat, combatantId, key): Promise<void>`, `clearAllAbilityMemory(combat): Promise<void>`; the flag is `abilityMemory`, shaped `{ [combatantId]: { [key]: value } }` (beside `abilityRecharge`, `dungeon-combat.mjs:3423`).
  - Predicate `{ type: "abilityUsedSince", memory: string, state: "succeeded" }` from the phrasing "<subject> hasn't used this ability since the last time it successfully used its <Name> ability" (memory = the slug of `<Name>`). `npcSelfRequirementHolds(predicate, actor, opponents)` needs the combat and combatant; the case reads `getAbilityMemory` through a `ctx` argument the evaluator already receives or gains (the worker threads `{ combat, combatantId }` the way the `corpseNear` case does) and returns `value === predicate.state`.

- [ ] **Step 1: Write failing tests:** the store round-trips, clears one key and all keys and does not touch another combatant; the exact Stitch Skin clause parses to the predicate for both creatures' wording, and a different "since" clause does not parse; the evaluator is true only when the memory equals `succeeded`, false when unset or cleared.
- [ ] **Step 2: Run** `npx vitest run tests/ability-memory.test.mjs tests/npc-self-parse*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the module, the grammar clause (before the generic `is`/`is not` branches) and the evaluator case.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1672: ability memory store and predicate`.

### Task 2: Stitch Skin

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcSelfCandidate` selfHeal branch at the existing heal path: clear the memory after the heal; combat-end clear beside `endForms`, line 22811)
- Test: `tests/stitch-skin.test.mjs` (new), `tests/npc-self-parse-coverage.test.mjs`, `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`)

**Interfaces:**
- The self entry carries `requirements: [abilityUsedSince(flay)]`; after the heal resolves, `clearAbilityMemory(combat, combatant.id, descriptor.requirements' memory key)` for any entry whose requirements include an `abilityUsedSince` (generic, not name-keyed).

- [ ] **Step 1: Write failing tests:** the two real rows parse as `selfHeal` 8 HP with the predicate; they are pinned by `descriptionHash` in the test; offered only with the memory set and HP missing; executing heals 8 (capped at max) and clears the memory so a second offer is absent; combat end clears the store; the coverage ratchet counts both rows as offered.
- [ ] **Step 2: Run** `npx vitest run tests/stitch-skin.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the clear and the combat-end call; regenerate the audit fixture; raise `MIN_OFFERED_COUNT` only as the regenerated audit says; comment on #1585 that the two `statefulResource` rows are modeled.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1672: Stitch Skin`.

### Task 3: Flay

**Files:**
- Modify: `scripts/npc-strike-shapes.mjs` (override entry plus the shape in the file's doc comment), `scripts/dungeon-combat.mjs` (`npcStrikeOptions` target filter, `executeStrikeWithBleedOnDamage`, `NPC_STRIKE_EXECUTORS` at line 18754)
- Test: `tests/flay.test.mjs` (new), `tests/npc-strike-shapes*.test.mjs` (existing stay green), the strike audit fixtures

**Interfaces:**
- Override: `{ name: "Flay", text: <the ability sentence with the "the skinstitch"/"the skitterstitch" subject normalized the way the existing overrides do>, review, descriptor: { shape: "strikeWithBleedOnDamage", params: { limb: "blade", targetTraitsAny: ["animal","humanoid"], bleed: { formula: "1d6[bleed]", dc: 15 }, setMemory: "flay" } } }`; both creatures' texts match (two entries if the subject word makes one substring insufficient).
- `executeStrikeWithBleedOnDamage(combat, combatant, item, descriptor, target)`: one Strike at the current MAP through `npcStrikeSeries` with an observing `onDamage` that returns `false`; on a hit sets the memory (`setAbilityMemory(..., "flay", "succeeded")`) and, when damage was dealt and the target is alive, adds the persistent bleed; returns the same result shape the other executors return.

- [ ] **Step 1: Write failing tests:** the Review Focus Flay cases (animal and humanoid offered; construct not; hit with damage adds the bleed and sets the memory; hit with zero damage sets the memory and adds no bleed; miss sets nothing; critical hit sets one memory); the override matches both real texts and not a changed text; Flay, then Stitch Skin end to end in one combat; the Skinsaw Seamer and Wrent Dicaspiron texts do not match the override.
- [ ] **Step 2: Run** `npx vitest run tests/flay.test.mjs tests/npc-strike-shapes*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per the findings (persistent condition creation as described there); update the strike audit entry for Flay from `oneOffRider` to modeled.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `#1672: Flay`.

### Task 4: Architecture and release

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new `ability-memory.mjs` imported by `dungeon-combat.mjs`); fetch `origin/main`; bump `module.json` (patch); commit `#1672: Stitch Skin memory and Flay (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1672` and `Refs #1585`, no closing keyword. No reload or restart needed. Live check by the verifier: a Skitterstitch Flays a humanoid (bleed appears on a damaging hit), then offers Stitch Skin and heals 8; it is not offered again until another successful Flay.
