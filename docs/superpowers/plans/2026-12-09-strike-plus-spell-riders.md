# Strike Plus Spell Riders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let NPCs use Dispelling Strike (balor, leydroth, treerazer), Dimensional Ambush (katpaskir) and Drain Magic (vanyver) by casting their own innate Dispel Magic or Translocate around a Strike.

**Architecture:** Three new files: `scripts/npc-spell-riders.mjs` (pure reviewed-entry match and descriptors, backed by `data/npc-spell-riders.json`), `scripts/npc-dispel.mjs` (dispel target choice and the counteract step, pure with injected deps) and `scripts/npc-innate-cast.mjs` (resolve and cast a fixed innate spell). `scripts/npc-strike-shapes.mjs` consults the reviewed table before its grammar, so the abilities arrive as new Strike-plus shapes (`castThenStrike`, `lastActionDispel`) executed through `NPC_STRIKE_EXECUTORS`; Dispelling Strike is a post-hit rider inside the Strike seam, not a candidate.

**Tech Stack:** Foundry VTT 14, PF2e 8.5 (`spellcasting` entries, `entry.cast`), vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-strike-plus-spell-riders-design.md` (#1047; builds on #978, #933, #1021)

## Global Constraints

- All three abilities are in scope; recognition is exact-match reviewed (item name plus `descriptionHash` of the text); changed text disables the entry; every ability is all-or-nothing.
- Dispel target choice is deterministic: highest counteract rank among the target's beneficial spell effects and spell-created conditions, ties by remaining duration; never an effect the NPC's side applied; nothing dispellable means the Dispel is skipped and the Strike still happens, with no use spent.
- Dispel Magic resolves through `rollCounteract` and `counteractRank` (`scripts/counteract.mjs`); the effect is deleted only on `counteracted`; the result always reports the roll.
- Dimensional Ambush: Translocate, then a melee Strike with three extra damage dice (doubled on a critical like the rest) that counts as two attacks for MAP (`mapIncrement` advances by 2). A blocked destination aborts before the Strike with no action spent.
- Drain Magic: needs the last-action record (`lastAction.strike.hit` with the jaws limb); temp HP = 2 x the counteracted rank, never stacking beyond the higher value.
- A spell the creature lacks as an innate entry, or one the module cannot run, means the ability is not offered (decided at vocabulary time).
- Out of scope: other spell riders, prepared/spontaneous casting, Counterspell reactions (#1021).
- Foundry 14 only. Deployment impact: none. Architecture impact: three new `scripts/` files, so Task 7 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions (the spec left these to planning, or main has moved)

- **Executor path for spells with neither attack nor save (Dispel Magic, Translocate):** none of `castSpellAndApplySave`, `castAreaSpellAndApplySaves` or `castAttackSpellAndApplyRoll` fits. `castInnateSpell` has a `utility` path of its own: suppress the check and damage dialogs the way `castSpellAndApplySave` does, call `entry.cast(spell, { target: { document: target.token }, createMessage: true })` (this posts the spell card and lets pf2e spend an innate use), then return `{ cast, spell, rank, dc, attackMod }` and let the caller do the effect (`dispelEffect`, or the displace move). `entry.statistic.dc.value` is the DC and `entry.statistic.check.mod` the counteract modifier.
- **Translocate range and restrictions:** do not hardcode them. Read the cast spell item's own `system.range` (feet) and require the destination to be a free cell within that range and in the caster's line of sight (reuse the visibility and walkable helpers the #932 movement executors use). An unreadable range means the ability is not offered. The move is a displace move (`token.move({ x, y, action: "displace" })`, falling back to `token.update(..., { teleport: true })`, as `applyNpcCorpseMoveBlast` does).
- **"npcStrike with a riders list" becomes shapes:** current main dispatches on `descriptor.shape` through `NPC_STRIKE_EXECUTORS`, so Dimensional Ambush is shape `castThenStrike` and Drain Magic is shape `lastActionDispel`.
- **Three extra dice:** the katpaskir item already carries the rule (`RollOption` `power-attack`, toggleable, plus `DamageDice` x3 on `melee-strike-damage`). Switch that roll option on for the Strike (the `withMarkedToggle` pattern) and always off in `finally`, rather than building a bespoke damage effect.
- **Once per round (Dispelling Strike):** there is no shared frequency store, so record the round on the actor flag `dispelStrikeRound` (the `markedToggleUsedRound` pattern).
- **Temp HP:** there is no shared helper; write `system.attributes.hp.temp` as `max(current, 2 x rank)`.
- **Dispelling Strike's text is in no committed fixture** (only Dimensional Ambush and Drain Magic are, in `tests/fixtures/npc-strike-long-tail.json`). The worker copies the real items for the balor, leydroth and treerazer from the pf2e packs (Bestiary, Bestiary 2 or Monster Core; `PF2E_SYSTEM_PACKS_DIR`, or `foundry-rest` against the live world) and computes the hashes from them.

## Review Focus

- A Strike that misses, or hits a creature with nothing dispellable: no cast, no use spent, Strike result unchanged.
- A second hit in the same round with Dispelling Strike: no second cast.
- The NPC has the ability item but no innate Dispel Magic or Translocate entry: not offered, with a debug line.
- Dispel with a critical failure counteract roll or a target rank too high: effect stays, no temp HP.
- Translocate destination none or blocked at execution: ability aborts before the Strike and the action is not spent.
- Drain Magic when the last action was a miss or a non-jaws Strike: not offered.
- An effect the NPC's own side applied: never chosen as the dispel target.
- A player-owned effect: removed through GM-safe deletion (the active GM client).

---

### Task 1: Reviewed entries and the recognizer

**Files:**
- Create: `scripts/npc-spell-riders.mjs`
- Create: `data/npc-spell-riders.json`
- Create: `tests/fixtures/npc-spell-riders.json` (real items: Dispelling Strike for balor, leydroth and treerazer; Dimensional Ambush; Drain Magic; reuse the two already in `tests/fixtures/npc-strike-long-tail.json`)
- Modify: `scripts/npc-strike-shapes.mjs` (`parseUnsafe` consults the table first)
- Test: `tests/npc-spell-riders.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` from `scripts/npc-prose-table.mjs`.
- Produces: `findSpellRider(item, table): { shape, cost, frequency, requirement, params } | null` where `shape` is `"dispelRider" | "castThenStrike" | "lastActionDispel"` and `params` is `{ spellSlug, ... }` (`dispelRider`: `{ spellSlug: "dispel-magic", oncePerRound: true }`; `castThenStrike`: `{ spellSlug: "translocate", extraDice: 3, mapCount: 2 }`; `lastActionDispel`: `{ spellSlug: "dispel-magic", limb: "jaws", tempHpMultiplier: 2 }`); `loadSpellRiderTable()` (cached, never rejects, empty table disables the feature). `parseStrikePlusAbility` returns that descriptor for a reviewed item.

- [x] **Step 1: Write the failing tests:** every fixture item matches its entry and yields the shape and params above; a one-word text change, a renamed item, a missing item and a non-action item each return null; `parseStrikePlusAbility` on the reviewed Dimensional Ambush and Drain Magic returns the new shapes while still returning null for the unrelated oneOffRider items in `npc-strike-long-tail.json`; Dispelling Strike items are not returned as Strike candidates by `parseStrikePlusAbility` (they are riders, see Task 4).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-spell-riders.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** `data/npc-spell-riders.json`: `{ version, note, entries: [{ name, descriptionHash, shape, cost, requirement, params }] }`, one entry per distinct reviewed text. Hash computed from the fixture items. Wire `findSpellRider` into the top of `parseUnsafe` in `npc-strike-shapes.mjs` using the cached table (synchronous; table warmed at ready).
- [x] **Step 4: Run to verify pass:** `npx vitest run tests/npc-spell-riders.test.mjs tests/npc-strike-shapes.test.mjs` Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-spell-riders.mjs data/npc-spell-riders.json tests scripts/npc-strike-shapes.mjs
git commit -m "feat: reviewed spell-rider entries for Strike-plus abilities (Refs #1047)"
```

### Task 2: Dispel target choice and the counteract step

**Files:**
- Create: `scripts/npc-dispel.mjs`
- Test: `tests/npc-dispel.test.mjs`

**Interfaces:**
- Consumes: `counteractRank`, `rollCounteract` from `scripts/counteract.mjs`.
- Produces: `chooseDispelTarget(targetActor, { sideIds }): { effect, rank } | null` (spell effects and spell-origin conditions, `origin` from `system.context.origin` or `system.rank`; rank by `counteractRank({ rank })`, then longest remaining duration; excludes effects whose origin actor is in `sideIds`); `dispelEffect({ chosen, modifier, dc, spellRank }, deps = { rollCounteract, deleteEffect }): Promise<{ counteracted: boolean, counteractedRank: number|null, roll }>`. `dc` is the effect source's own DC.

- [x] **Step 1: Write the failing tests:** ranking by rank then duration; excluded own-side effect; non-spell effects ignored; no candidates returns null; `dispelEffect` with a stubbed `rollCounteract` returning `counteracted: true` calls `deleteEffect` once and reports the rank, with `false` deletes nothing; a throwing `deleteEffect` is reported without throwing.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-dispel.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** both functions as specified; objects use the item's magical rune effect if present, else null.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-dispel.mjs tests/npc-dispel.test.mjs
git commit -m "feat: deterministic dispel target choice and counteract (Refs #1047)"
```

### Task 3: `castInnateSpell`

**Files:**
- Create: `scripts/npc-innate-cast.mjs`
- Test: `tests/npc-innate-cast.test.mjs`

**Interfaces:**
- Produces: `findInnateSpell(actor, spellSlug): { entry, spell } | null` (an entry whose `system.prepared.value` is `"innate"` holding the spell by slug); `castInnateSpell({ combatant, spellSlug, target, mode = "utility" }, deps): Promise<{ cast: boolean, spell, rank, dc, attackMod }>`; for `mode: "utility"` it uses the path in "Planner decisions"; no spell or a spent use returns `{ cast: false }` and never throws.

- [x] **Step 1: Write the failing tests:** found and not-found cases (slug match, non-innate entry ignored); the cast calls `entry.cast` once with the target ref and dialogs suppressed then restored (also when `cast` throws); an exhausted innate use returns `cast:false` without calling `cast`; the result carries `rank`, `dc` and `attackMod` from the entry.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-innate-cast.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement**, taking the dialog-suppression shape from `castSpellAndApplySave` (`scripts/dungeon-combat.mjs`, search for `showCheckDialogs`).
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-innate-cast.mjs tests/npc-innate-cast.test.mjs
git commit -m "feat: cast a fixed innate spell from an ability executor (Refs #1047)"
```

### Task 4: Dispelling Strike post-hit rider

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`rollAndApplyStrikeAtVariant`, after the hit outcome is final and before `runPassiveEquipmentRiders`, around lines 16755-16830; a new `runDispellingStrikeRider(combat, combatant, target, outcome)`)
- Test: `tests/npc-dispelling-strike.test.mjs`

**Interfaces:**
- Consumes: `findSpellRider` (shape `dispelRider`), `chooseDispelTarget`, `dispelEffect`, `castInnateSpell`.

- [x] **Step 1: Write the failing tests:** a hit with a dispellable target effect casts once, deletes the effect on a counteract, posts a public line, and sets `dispelStrikeRound`; a miss casts nothing; a hit with nothing dispellable casts nothing and spends no use; a second hit the same round does nothing; a new round resets; the creature lacking innate Dispel Magic never casts; the rider runs for any Strike the creature makes (module-driven), and its result appears in the Strike's report line.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-dispelling-strike.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** `runDispellingStrikeRider` (never throws; logs and returns) and call it from the strike seam for hit outcomes (`success`, `criticalSuccess`).
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/npc-dispelling-strike.test.mjs
git commit -m "feat: Dispelling Strike rides on a hit (Refs #1047)"
```

### Task 5: Dimensional Ambush (`castThenStrike`)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`NPC_STRIKE_EXECUTORS` entry `castThenStrike: executeCastThenStrike`, `npcStrikeOptions` branch for the shape)
- Modify: `scripts/npc-strike-shapes.mjs` (`describeStrikePlus` case)
- Test: `tests/npc-dimensional-ambush.test.mjs`

**Interfaces:**
- Consumes: `castInnateSpell`, `findSpellRider`; the `withMarkedToggle` roll-option pattern; `executeTargetedStrikeFeat`'s `mapExtra` handling for MAP.

- [x] **Step 1: Write the failing tests:** `npcStrikeOptions` offers the shape only with an innate Translocate, a readable spell range and a free visible cell adjacent to a target within that range; none otherwise; the summary reads "Teleports next to the target and Strikes with +3 dice (counts as 2 attacks)"; execution casts, displaces the token to the chosen cell, toggles `power-attack` on for the Strike and off afterwards (also when the Strike throws), and returns `attacks: 2`-equivalent MAP advance (`mapIncrement` + 2); a destination blocked at execution aborts before the Strike with `performed: false` and no state change; a failed cast aborts before the Strike.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-dimensional-ambush.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** the destination search (nearest free cell within the target's reach, inside range and line of sight, deterministic tie-break by gy then gx) as a pure function in `scripts/npc-spell-riders.mjs` with the walkable/visible checks injected, and the executor per the sequence above.
- [x] **Step 4: Run to verify pass:** same command plus `tests/npc-strike-shapes.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests/npc-dimensional-ambush.test.mjs
git commit -m "feat: Dimensional Ambush casts Translocate then Strikes (Refs #1047)"
```

### Task 6: Drain Magic (`lastActionDispel`)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`NPC_STRIKE_EXECUTORS` entry `lastActionDispel: executeLastActionDispel`, option gating through the existing `lastActionSatisfies` machinery in `scripts/npc-strike-shapes.mjs:222`)
- Test: `tests/npc-drain-magic.test.mjs`

- [ ] **Step 1: Write the failing tests:** offered only when `lastAction.strike.hit` is true with limb `jaws`, and an innate Dispel Magic exists; not after a miss, a non-jaws Strike or a non-Strike action; on a successful counteract of rank R the vanyver's `hp.temp` becomes `max(current, 2R)`; no change on a failed counteract; with higher existing temp HP nothing is lowered; the dispel target is the same target as the jaws Strike (a creature target falls back to its best spell effect via `chooseDispelTarget`).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-drain-magic.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the executor and the gating.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests/npc-drain-magic.test.mjs
git commit -m "feat: Drain Magic dispels after a jaws Strike and grants temp HP (Refs #1047)"
```

### Task 7: Audit goldens, architecture docs, full suite, version bump

**Files:**
- Modify: audit goldens that list these abilities as `oneOffRider` (`tests/fixtures/npc-strike-long-tail.json` and its test), `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Update the long-tail audit expectations so Dimensional Ambush and Drain Magic now classify as recognized, and run `npx vitest run tests/npc-strike-long-tail.test.mjs` (adjust only those rows).
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `npc-spell-riders`, `npc-dispel`, `npc-innate-cast`) and commit the doc.
- [ ] **Step 3: Full suite:** `npx vitest run` Expected: PASS.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1047" (no closing keyword). The spec's live check is needed (a balor's Strike dispels a party buff; a katpaskir teleports next to a caster and Strikes), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open. #1105 depends on this ticket: when it closes or moves to `verification`, whoever merges checks #1105's `blocked`.

```bash
git add tests docs module.json
git commit -m "chore: audit goldens, architecture docs and version bump for #1047"
```
