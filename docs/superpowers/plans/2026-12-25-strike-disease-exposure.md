# Strike-Delivered Disease Exposure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A landed Strike whose attack effect names a reviewed affliction item (filth fever, 11 Strikes on 8 creatures) exposes the target through `applyExposure`, with the DC and stage track taken from the creature's own item.

**Architecture:** A new leaf `scripts/strike-exposure-rider.mjs` (`resolveStrikeExposureRider`) imports `scripts/afflictions.mjs` and is called beside `resolveAttachRider` at the two landed-Strike sites in `dungeon-combat.mjs` (7034, 10682); `postStrikeRiderReminder` stops whispering a reminder for a slug the rider handled. No new data table: #3562's hash-pinned `data/npc-afflictions.json` rows are the review.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-strike-disease-exposure-design.md` (Refs #3665, #3562, #3377, #3606).

**Depends on:** nothing unmerged (#3562's rows, `applyExposure`, the rider path are on `main`).

## Global Constraints

- **Creatures (8, 11 Strikes; pf2e 8.7.2, read from the pack):** Enormous Rat, Giant Rat (PFS 3-98), Vulture Rat, Zombie Snake, Carrion Golem (Jaws and Claw), Otyugh, Meat Guardian (Jaws and Claw), Injured Weak Otyugh. Each Strike's `system.attackEffects.value` holds `filth-fever`; each creature holds a passive `Filth Fever` item with its own DC (14, 19, 20, or 20 with the day-length stage 1). Other attack effects on the same Strikes (grab, knockdown, gnaw-bones) stay as they are.
- **When it fires:** on a hit that deals damage (success or critical success). A miss does not expose; nor does a hit whose damage is fully negated by resistance or immunity. A target immune to the affliction is skipped (`applyExposure` posts "is unaffected"); an already-infected target is `applyExposure`'s own check. A critical hit exposes once, with no change to the DC.
- **Resolution:** for each slug in the Strike's `attackEffects.value`, find the attacker's item by name (`findRiderAbilityItem`, `dungeon-strike-riders.mjs`), resolve it with `resolveAfflictionForItem(name, itemHtml, table, hashOf)`; only a hash-matched reviewed row exposes (a name-only fallback is not a review); anything else stays the GM reminder as today. The exposure is `applyExposure({ combatant, item, target, afflictions }, { affliction: item.name })`.
- **Left as GM cards (decided):** Sarcovalt's diseased water (`Befouled Body`, no Strike effect); Otari Ilvashti's `Infested Shadow` (a separate ability). Send the reporter a File request for Otari's Infested Shadow when the dispatcher says.
- `dungeon-combat.mjs` is frozen (#2388): only one call line at each of the two sites, plus the import; source-pin tests apply. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| attack effects | `strike.item.system.attackEffects.value` an Array of slugs (`["filth-fever", ...]`) | the same on the pack weapon/melee item | dungeon-strike-riders.mjs:112 |
| attacker item | `combatant.actor.items` an Array-like collection; the item named `Filth Fever` (description HTML in `system.description.value`) | the pack ability item | afflictions.mjs:434 |
| reviewed row | `table.entries` a Map of `slug -> def`; `resolveAfflictionForItem` matches by `descriptionHash` (variants `filth-fever-dc14/-dc19/-dc20/-dc20-day/-dc25`) | `data/npc-afflictions.json` | afflictions.mjs:128 |
| immunity | `actor.system.attributes.immunities` an Array of `{ type }` | n/a | afflictions.mjs:136 |
| outcome | `"success"`/`"criticalSuccess"` from the attack message at the call site | n/a | dungeon-combat.mjs:7028 |
| damage dealt | Task 1 reads which value at the call site says the target lost HP / was fully negated | n/a | Task 1 |

## Review Focus

- A hit that deals damage exposes once with the right DC; the Injured Weak Otyugh gets the day variant.
- A miss, a hit whose damage is fully absorbed by resistance or immunity, and an immune target expose nobody.
- An unreviewed item text (changed description, no hash match) exposes nobody and the GM reminder stays.
- Both Strikes of a Carrion Golem expose independently; a creature with no `Filth Fever` item exposes nobody (reminder shows the bare slug as today).
- The GM reminder no longer duplicates a handled slug, and still shows the other effects (grab, knockdown).
- A throw inside the exposure never aborts the Strike resolution (a GM whisper, the later riders still run).

## File Structure

- Create `scripts/strike-exposure-rider.mjs`, `tests/strike-exposure-rider.test.mjs`.
- Modify `scripts/dungeon-strike-riders.mjs` (`postStrikeRiderReminder` filter), `scripts/dungeon-combat.mjs` (import and two call lines), `data/npc-afflictions.json` only if Task 1 finds a variant hash missing, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Variant hashes and the damage seam

**Files:** Modify `data/npc-afflictions.json` (only if a hash is missing); Test `tests/strike-exposure-rider.test.mjs`.

- [ ] **Step 1: Write the failing test** `every carrier's Filth Fever item resolves to a reviewed row`: for each of the 8 creatures, read the real `Filth Fever` item from `~/pf2e-data/packs/pf2e` and assert `resolveAfflictionForItem("Filth Fever", html, table, descriptionHash)` returns a def whose `save.dc` equals the item's own DC (Injured Weak Otyugh: the `-dc20-day` slug; Zombie Snake: its own variant, "can't end or be reduced", `[[/r 1d4 #Stage 1]]`). Name-only fallbacks do not count: assert the def came from the hash match.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/strike-exposure-rider.test.mjs` Expected: FAIL for any carrier whose variant hash is not pinned (the Zombie Snake is the expected one).
- [ ] **Step 3: Add the missing hash** to the matching row's pinned alternates in `data/npc-afflictions.json`, computed from the pack text with a throwaway `descriptionHash` script (never typed), with the reviewer note naming the creature and this plan.
- [ ] **Step 4: Read the damage seam** (code read, no write): at the two call sites (7034, 10682), which value says the hit dealt damage to `target` (the damage roll runs after the rider calls, or the applied damage amount is on a returned value or the target's HP delta?). Record the finding in the PR body. If damage has not been applied when the riders run, the rider takes a `damageDealt` thunk resolved after the damage step, or runs from the damage-applied seam; the spec's "fully negated" rule decides which. Do not guess: if no seam gives the applied amount, expose on any damaging hit (a hit whose rolled damage is positive) and report the gap to the dispatcher.
- [ ] **Step 5: Run to verify pass**, then commit `git commit -m "test(#3665): every filth fever carrier resolves to a reviewed row"`.

### Task 2: The rider

**Files:** Create `scripts/strike-exposure-rider.mjs`; Modify `scripts/dungeon-strike-riders.mjs`; Test `tests/strike-exposure-rider.test.mjs`.

**Interfaces:**
- Produces: `exposureSlugsFor(strike, actorItems, table, hashOf): { slug, item, def }[]` (the slugs whose item hash-matches a reviewed row); `resolveStrikeExposureRider(combat, combatant, target, strike, outcome, deps): Promise<{ exposed: string[] } | null>` with `deps = { afflictions, applyExposure?, damaged? }` (`damaged`: the Task 1 seam, a boolean or thunk); `strikeExposureHandled(item, strike, table, hashOf): boolean` for the reminder filter.

- [ ] **Step 1: Write the failing tests** (unlinked Otyugh, Enormous Rat, Zombie Snake, Injured Weak Otyugh, Carrion Golem from the real pack items in the live shape, `attackEffects.value` Array, `items` an Array): a hit that deals damage exposes once with the creature's own DC; the day variant for the Injured Weak Otyugh; a miss, a fully negated hit, and an immune target expose nobody (the immune one through `applyExposure`'s own post); an item whose description changed exposes nobody and `strikeExposureHandled` is false so the reminder stays; the Carrion Golem's Jaws and Claw each expose; a throwing `applyExposure` is caught and whispered, returning `{ exposed: [] }`; `postStrikeRiderReminder` omits a handled slug and keeps the grab/knockdown ones.
- [ ] **Step 2: Run to verify failure:** the same file. Expected: FAIL.
- [ ] **Step 3: Implement** the three functions in `strike-exposure-rider.mjs` (imports `applyExposure`, `resolveAfflictionForItem` from `afflictions.mjs` and `findRiderAbilityItem` from `dungeon-strike-riders.mjs`; confirm no import cycle with the latter, otherwise take the finder through `deps`); `postStrikeRiderReminder` filters a slug when `strikeExposureHandled` is true, as it does for Drain Blood and Attach.
- [ ] **Step 4: Run to verify pass:** the same file, `tests/dungeon-strike-riders*.test.mjs`, `tests/afflictions*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3665): a landed Strike exposes the target to its reviewed affliction"`.

### Task 3: Wiring, docs and the live check

**Files:** Modify `scripts/dungeon-combat.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

- [ ] **Step 1: Wire** one line at each of the two sites beside `resolveAttachRider` (`await resolveStrikeExposureRider(combat, combatant, target, strike, outcome, { afflictions: await afflictionDeps(combat), damaged })`, with `damaged` per Task 1) and the import; nothing else in `dungeon-combat.mjs`.
- [ ] **Step 2: Run** the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs`, `tests/strike-exposure-rider.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 3: Architecture docs** via `update-architecture-docs`: `strike-exposure-rider.mjs` imports `afflictions.mjs`, called from the rider path; add to the affliction paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 4: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Otyugh's Jaws hits a scratch PC: a Filth Fever marker with the DC from its item and the initial save appear once; a miss leaves none; a disease-immune target is told it is unaffected.
- [ ] **Step 5: Commit** `git commit -m "feat(#3665): wire the Strike exposure rider and document it"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 4); the ticket goes to `verification`.

## Self-review

- Spec coverage: the Strike exposes through `applyExposure` by reviewed hash (Task 2); the firing rule and immunity (Tasks 1-2); 8 creatures and 11 Strikes (Tasks 1-2 tests); the Zombie Snake variant hash (Task 1); Sarcovalt and Otari left as cards (Global Constraints, File request noted); the five spec tests (Task 2).
- Found beyond the spec: the call sites run before the damage step may land, so "deals damage" needs the Task 1 Step 4 read; the reminder filter must also skip the handled slug so the GM is not told to do it by hand.
- Left to code reads at implementation: the damage seam, the Zombie Snake hash, and each creature's DC from its pack item.
- Types: `exposureSlugsFor`, `resolveStrikeExposureRider`, `strikeExposureHandled`, `damaged` are named the same in every task.
