# Equipment Damage Beyond Worn Armor and Shields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rust (vloriak) damages any metal item the target is wearing or holding (priority: armor, shield, held weapon, other worn/held metal), falls back to unattended metal items in reach, and automatically breaks a metal shield used to Shield Block its tongue Strike; the equipment applier gains held-weapon targeting and broken weapons stop being offered as Strikes.

**Architecture:** Extend the #979 pure model (`scripts/equipment-damage.mjs`) with `resolveEquipmentTargets(actor)` and `chooseEquipmentTarget(candidates, rule)`, extend `scripts/metal-items.mjs` with weapons/tools, generalize `applyEquipmentDamage` (`scripts/strike-equipment-riders.mjs`) to take an explicit candidate, rewrite the `Rust` passive rider on top of them, and thread a `shieldBlocked` flag from the module-owned Strike seams (`dungeon-combat.mjs`, where `resolveShieldBlockForHit` already runs) into `applyPassiveEquipmentRiders`'s context.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT + PF2e item system (`system.hp`, `system.hardness`, `isBroken`), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-extended-equipment-targeting-design.md`

## Global Constraints

- **Rust (compendium text, as read in #979/#1051):** on a successful tongue Strike or Disarm, `2d6` untyped damage (doubled on a critical hit) to a metal item the target is wearing or holding, **ignoring Hardness**; an unattended metal item takes it automatically; a metal shield used to Shield Block the tongue attack is **automatically broken** instead. One item per hit; a destroyed item is never replaced by the next candidate mid-resolution.
- **Fixed item priority** (Rust, `targeting: "metalItem"`): worn armor if metal, else held shield if metal (raised or not), else a held weapon if metal, else any other worn/held metal item (highest max HP first, ties by name ascending). Armor-targeting abilities keep armor only; Destructive Strike keeps armor/raised shield; the choice is a `targeting` parameter (`"armor" | "metalItem" | "weapon"`) on `applyEquipmentDamage`'s op.
- **Closed-world metal:** ambiguous items are not metal; `isMetalItem` keeps its current order (reviewed base-item table first, then explicit metal `material.type`); additions are base-item slugs only and the table is reviewed against the pf2e equipment pack (Task 1 step) -- never guessed.
- **Attended vs unattended:** "wearing or holding" = `carryType` `worn` or `held` (and worn armor / held shield via `wornArmor` / `heldShield`); items merely `carried`/stowed in a backpack are **not** targeted. Unattended = items belonging to a `loot`-type actor token (the module's corpse/loot tokens, `actor.type === "loot"`) within the attacker's reach on the scene; they take the damage automatically (no roll) and only when the target has no attended metal item.
- **Shield Block:** only module-owned Strike seams (AI attackers) run passive riders today, and those seams already know whether Shield Block was used (`resolveShieldBlockForHit` returns truthy); manual GM Strikes never ran passive riders and still do not, so the spec's "fallback via roll options" path is not needed and is not built (noted in the PR). A non-metal shield that blocked is not broken (Rust then damages another candidate normally); a metal shield that blocked is broken outright and **no other item is damaged** by that hit.
- Public announcement and GM numbers stay as #979's `applyEquipmentDamage` (public line + GM whisper); a Rust shield break reads "Rust: <attacker> breaks <owner>'s <shield> (broken)".
- No candidates: report `no metal item` (a short report string, no chat spam), nothing else affected. Item updates run on the GM client (module-owned Strikes already do).
- Broken held weapons are excluded from the owner's Strike vocabulary; destroyed weapons are removed by the system. Out of scope: Erosion Aura (#1052), repairing, non-metal materials.
- **Architecture impact:** none (no new files; `strike-equipment-riders.mjs` already imports `equipment-damage.mjs` and `metal-items.mjs`; `equipment-damage.mjs` gains no imports). Run the `update-architecture-docs` skill anyway and record "no graph change" (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.2 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A backpack-carried (not worn/held) steel item must never be chosen (Task 2 test).
- A non-metal shield that Shield Blocked a tongue Strike must not be broken, and Rust must then fall through to the next candidate (Task 4 test).
- A hit that Shield-Blocked with a metal shield damages **only** the shield (break), never also another item (Task 4 test).
- A critical hit doubles the 2d6 and Hardness never reduces it, on every candidate role (Task 4 test).
- An unattended loot item is damaged only when no attended metal item exists, and a loot actor's item outside reach is never touched (Task 3 test).

---

### Task 1: Metal detection for weapons and tools; candidate resolution and selection (pure)

**Files:**
- Modify: `scripts/metal-items.mjs`, `scripts/equipment-damage.mjs`
- Test: `tests/metal-items.test.mjs` (extend or create), `tests/equipment-damage.test.mjs` (extend)

**Interfaces:**
- `metal-items.mjs`: add to `METAL_BASE_ITEMS` the reviewed metallic weapon and tool base slugs. **Procedure (the list is data, not guessed):** read the pf2e equipment pack (`PF2E_DATA_PACKS_DIR/equipment`, plain JSON checkout, as `tools/audit-prose-abilities.mjs`) for `type: "weapon"` items and a set of tools; include a slug only when its base item is unambiguously metal (blades, metal-headed axes/hammers/maces, metal armor-like gear, thieves' tools); exclude bows, staves, clubs, wooden/leather items; write the final list into the table with a comment "reviewed against pf2e <version>" and store the decision rows in `tests/fixtures/metal-base-items-review.json` (`{ slug, type, metal: true|false, reason }`) so the test asserts every table entry has a `metal: true` row and every `metal: false` row is absent from the table. `isMetalItem(liveItem)` keeps its signature and order; it now also accepts a plain snapshot-like `{ system: {...} }` unchanged.
- `equipment-damage.mjs`:
  - `snapshotItem` unchanged. New `resolveEquipmentTargets(actor) -> Candidate[]` where `Candidate = { role: "armor" | "shield" | "weapon" | "other", snapshot }` (snapshot from `snapshotItem(live)`; items with no readable HP are skipped): worn armor (`actor.wornArmor`), held shield (`actor.heldShield`, raised or not), weapons with `system.equipped.carryType === "held"`, and other physical items (`type` in `equipment | consumable`-excluded -- use `equipment`, `weapon`, `armor`, `shield` item types) with `carryType` `worn` or `held` that are not one of the three already listed; a broken-or-destroyed item is still listed (the applier reports "already broken").
  - `chooseEquipmentTarget(candidates, { targeting, isMetal }) -> Candidate | null`: `targeting: "metalItem"` keeps only candidates whose `isMetal(snapshot.live)` holds, then the fixed priority armor > shield > weapon > other, ties inside a role by `snapshot.max` desc then `snapshot.live.name` asc; `"armor"` returns the armor candidate only; `"weapon"` the metal-agnostic best held weapon (highest max HP, then name); `isMetal` is injected so this file keeps no imports (callers pass `isMetalItem`).

- [x] **Step 1: Write failing tests**: `chooseEquipmentTarget` priority (armor beats everything, shield beats weapon, weapon beats other, non-metal skipped, all-non-metal -> `null`, ties by max HP then name), `"armor"` and `"weapon"` targeting; `resolveEquipmentTargets` with fake actors: includes worn armor, held shield (raised and lowered), a held weapon, a worn amulet-like item, and excludes a `carryType: "stowed"` item and an item with no HP; the metal table review fixture assertions described above.
- [x] **Step 2: Run** `npx vitest run tests/equipment-damage.test.mjs tests/metal-items.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; produce the review fixture from the packs.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/strike-equipment-riders-passive.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/metal-items.mjs scripts/equipment-damage.mjs tests/equipment-damage.test.mjs tests/metal-items.test.mjs tests/fixtures/metal-base-items-review.json
git commit -m "#1051: metal weapons/tools, equipment candidate resolution and selection"
```

---

### Task 2: Generalize `applyEquipmentDamage` and exclude broken weapons

**Files:**
- Modify: `scripts/strike-equipment-riders.mjs` (`applyEquipmentDamage`, line ~38), `scripts/dungeon-combat.mjs` (the ready-Strike filter)
- Test: `tests/equipment-damage-apply.test.mjs` (extend), `tests/dungeon-combat-npc-strike-equipment.test.mjs` (extend)

**Interfaces:**
- `applyEquipmentDamage(combat, attacker, target, op)` gains `op.candidate` (a `Candidate` from Task 1): when present, it is used instead of resolving armor/shield from `op.piece`; the report/chat wording uses `candidate.role` for the noun fallback ("weapon", "item"); `op.piece` (`"armor"` | `"shield"`) behavior and the returned shape (`{ report, applied, piece, noItem?, error?, result?, name?, wasBroken? }`) are unchanged, with `piece` echoing `candidate.role`. Everything else (Hardness reduction by an Erosion Aura, `itemDamage`/`itemBreak`, the public line + GM whisper) is reused untouched.
- Broken held weapons: first verify against the installed system whether a Strike's `ready` flag already turns false when its weapon `isBroken` (`grep -n "isBroken" <pf2e>/pf2e.mjs` near strike action construction); if not, add one shared predicate `strikeUsable(action) -> boolean` (`action.type === "strike" && action.ready !== false && action.item?.isBroken !== true && action.item?.isDestroyed !== true`) in `dungeon-combat.mjs` and use it at the sites that build the owner's Strike candidates/vocabulary (the `.filter((a) => a.type === "strike" && a.ready !== false ...)` sites at ~lines 2734, 6281, 6291, 6426, 6562, 9167, 9480); if the system already handles it, add only the test.

- [x] **Step 1: Write failing tests**: `op.candidate` with a `weapon` role damages that item exactly like armor (Hardness applies unless bypassed, broken threshold reported, update call with `system.hp.value`), a `noItem` report when `candidate` is `null` and no `piece`, backward compatibility of `piece: "armor"|"shield"` calls (existing tests untouched); a broken held weapon is excluded from the owner's ready Strikes and an intact one is included.
- [x] **Step 2: Run** `npx vitest run tests/equipment-damage-apply.test.mjs tests/dungeon-combat-npc-strike-equipment.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/equipment-damage*.test.mjs tests/strike-equipment-riders*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/strike-equipment-riders.mjs scripts/dungeon-combat.mjs tests
git commit -m "#1051: applyEquipmentDamage takes any candidate; broken weapons are not offered as Strikes"
```

---

### Task 3: Unattended metal items in reach

**Files:**
- Modify: `scripts/equipment-damage.mjs` (pure helper), `scripts/strike-equipment-riders.mjs` (Foundry side collector)
- Test: `tests/equipment-damage.test.mjs`, `tests/strike-equipment-riders-passive.test.mjs`

**Interfaces:**
- `unattendedCandidates(lootActors, { isMetal }) -> Candidate[]` (pure): for each loot actor's physical items with readable HP and `isMetal(item)`, a candidate `{ role: "other", snapshot, unattended: true }`, ordered by `snapshot.max` desc then name.
- `collectUnattendedMetalItems(combat, attacker, { reachSquares = 1, gridSize, gridDistanceFt }) -> Candidate[]` in `strike-equipment-riders.mjs`: loot tokens (`token.actor?.type === "loot"`) on `combat.scene` within `reachSquares` of the attacker's token (the module's existing `chebyshevSquares(tokenA, tokenB, gridSize)` helper -- import via a dependency parameter `distanceSquares` so this file still imports nothing from `dungeon-combat.mjs`), mapped through `unattendedCandidates`. The attacker's reach is the Rust Strike's reach (tongue Strike reach in feet / `gridDistanceFt`; fall back to 1 square).

- [ ] **Step 1: Write failing tests**: `unattendedCandidates` filters non-metal and HP-less items and orders deterministically; the collector returns only loot tokens within reach (a loot token two squares away with reach 1 excluded; a non-loot actor token excluded); an empty scene -> `[]`.
- [ ] **Step 2: Run** `npx vitest run tests/equipment-damage.test.mjs tests/strike-equipment-riders-passive.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/equipment-damage.mjs scripts/strike-equipment-riders.mjs tests
git commit -m "#1051: unattended metal items in reach as equipment candidates"
```

---

### Task 4: Rust on the extended targeting, with the Shield Block break

**Files:**
- Modify: `scripts/strike-equipment-riders.mjs` (`PASSIVE_EQUIPMENT_RIDERS.Rust`, `applyPassiveEquipmentRiders` context), `scripts/dungeon-combat.mjs` (`runPassiveEquipmentRiders` ~line 12832 and its callers at the module-owned Strike seams -- `rollAndApplyStrikeAtVariant` ~line 13050 and `rollAndApplyStrike` ~line 9254; the Disarm call ~line 14671 passes no `shieldBlocked`)
- Test: `tests/strike-equipment-riders-passive.test.mjs` (extend), `tests/dungeon-combat-equipment-seams.test.mjs` (extend)

**Interfaces:**
- `runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, damageRoll, report, { shieldBlocked = false } = {})` forwards `shieldBlocked` into `applyPassiveEquipmentRiders`'s `ctx`; the Strike seams pass `shieldBlocked: !!shieldBlock` (the value `resolveShieldBlockForHit` returned for that hit).
- New Rust `run(combat, combatant, target, outcome, ctx)`:
  1. `candidates = resolveEquipmentTargets(target.actor)`; `chosen = chooseEquipmentTarget(candidates, { targeting: "metalItem", isMetal: isMetalItem })`.
  2. **Shield Block break:** if `ctx.shieldBlocked` and the target's `heldShield` is metal (`isMetalItem(heldShield)`) -> `applyEquipmentDamage(..., { kind: "break", candidate: <that shield's candidate>, source: "Rust" })` (unlimited `maxHardness`, so Hardness never prevents it), return its report line, **stop** (no other item). A non-metal shield that blocked falls through to step 3 (it is simply not metal, so it is not chosen).
  3. Else if `chosen`: `amount = 2d6` (`rollPlain("2d6")`, existing helper), doubled on `isCritical(outcome)`; `applyEquipmentDamage(..., { kind: "damage", candidate: chosen, amount, bypassHardness: true, source: "Rust" })`.
  4. Else attended items found none: `unattended = collectUnattendedMetalItems(...)` (Task 3), `chooseEquipmentTarget(unattended, { targeting: "metalItem", isMetal: () => true })` (already metal-filtered) -> same damage path (no roll needed to hit).
  5. Else return `["Rust: no metal item"]`.
  The `applies` gate is unchanged (successful tongue Strike or Disarm).
- Disarm: `ctx.shieldBlocked` is `false`/absent; the rest is identical (existing test coverage of the Disarm trigger must still pass).

- [ ] **Step 1: Write failing tests** (fake target actors; spy `applyEquipmentDamage` through the `PASSIVE_EQUIPMENT_RIDERS.Rust.run` seam with injected `deps`, or via the existing test harness in `strike-equipment-riders-passive.test.mjs`): (a) armor metal -> armor chosen over a metal sword; non-metal armor + raised steel shield -> shield; no armor/shield + held steel sword -> sword; nothing but a worn steel amulet -> the amulet; (b) 2d6 doubled on a critical hit and `bypassHardness: true` in every case; (c) `shieldBlocked: true` + steel shield -> a `break` op on the shield and no damage op for any other item; (d) `shieldBlocked: true` + non-metal shield + metal armor -> armor damaged normally, shield untouched; (e) a stowed steel dagger is never chosen; (f) only loot-token steel in reach -> that item damaged; attended metal present + loot nearby -> attended chosen; (g) nothing -> `["Rust: no metal item"]`; (h) the seam passes `shieldBlocked` from `resolveShieldBlockForHit` (a seam test in `dungeon-combat-equipment-seams.test.mjs`: with Shield Block resolving true, the rider ctx carries `shieldBlocked: true`); (i) Disarm trigger path unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/strike-equipment-riders-passive.test.mjs tests/dungeon-combat-equipment-seams.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/strike-equipment*.test.mjs tests/equipment-damage*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/strike-equipment-riders.mjs scripts/dungeon-combat.mjs tests
git commit -m "#1051: Rust targets any metal item, unattended items and breaks a blocking metal shield"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md` (prose only), `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (expect "no graph change"); update the #979 equipment paragraph to mention extended targeting (candidates, priority, unattended items, Shield Block break).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1051: docs and version for extended equipment targeting"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A vloriak's tongue Strike hits a PC wearing leather armor and wielding a steel sword: the sword takes 2d6 ignoring Hardness (4d6 on a critical hit) and the public chat line names it. Against a PC with a raised steel shield that uses Shield Block on the tongue Strike: the shield ends up broken and nothing else is damaged. Against a PC with a wooden shield and no metal: "no metal item", no damage. With only a steel item on a loot token within reach (PCs carry nothing metal): the loot item is damaged. A broken held weapon no longer appears among that actor's Strike candidates.

## Self-review

- Spec coverage: metal detection incl. weapons/tools and ambiguity-as-not-metal (Task 1); target resolution/priority/ties and carried-not-worn exclusion (Task 1); held weapons + broken-weapon exclusion (Task 2); unattended items in reach (Task 3); Rust damage, crit doubling, Hardness bypass, Disarm path, no-item report, Shield Block break (Task 4); announcements reused from #979; testing groups all present; live verification listed.
- Deviations (planning-time): the Shield Block "fallback via roll options" is dropped because passive riders only run at module-owned Strike seams, which already know the Shield Block result; the metal base-item table is produced from the packs with a committed review fixture rather than listed here; unattended items are limited to `loot`-type actor tokens (the module's own loot/corpse tokens) because the module has no other notion of unattended items.
- Names consistent: `resolveEquipmentTargets`, `chooseEquipmentTarget`, `unattendedCandidates`, `collectUnattendedMetalItems`, `strikeUsable`, `shieldBlocked`, `op.candidate`.
