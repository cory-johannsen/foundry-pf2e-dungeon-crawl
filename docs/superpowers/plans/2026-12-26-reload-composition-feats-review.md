# Reload-Composition Feats Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model four of the seven Gunslinger reload-composition feats (Clear a Path, Raconteur's Reload, Covered Reload's Hide branch, Spinning Crush) as new `GUNSLINGER_FEATS` kinds, and record the other three (Thoughtful Reload, Quick Draw, Black Powder Boost) as never offered with reasons in the review fixture.

**Architecture:** Four new rows in `GUNSLINGER_FEATS` (`scripts/firearm-state.mjs:285`: `kind`, `verifiedText`, `reviewer`), each re-reading its pinned text. Following the Ostentatious Reload precedent (`scripts/ostentatious-reload.mjs`, #2277), the four executors live in a new leaf `scripts/reload-composition-feats.mjs` that never imports `dungeon-combat.mjs` or the combat leaves: what still lives in the core (`reloadOneInteract` is exported from `combat-leaves.mjs:4295` and imported at `dungeon-combat.mjs:1250`; the Shove, Hide and Demoralize executors) arrives as a `core` object, handed in by one dispatch line per kind in `executeGunslingerFeat` (`dungeon-combat.mjs:15160`, the `ostentatiousReload` line at 15166 is the model). The candidate builder (`combat-leaves-4.mjs` ~1390-1610, the `kind` branches such as `warningShot` and `ostentatiousReload`) gains the four kinds.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-reload-composition-feats-review-design.md` (Refs #3164, #3148, #2240, #1390).

**Depends on:** nothing unmerged (#3148's review record has landed). Shares `tests/fixtures/magus-gunslinger-review.json`, `firearm-state.mjs` and the `executeGunslingerFeat` dispatch with #3163 and #3165: rebase after whichever merges first.

## Global Constraints

- **The seven feats:** Covered Reload, Raconteur's Reload, Thoughtful Reload, Quick Draw, Spinning Crush, Clear a Path, Black Powder Boost. Texts are read from pf2e 8.7.2 (`actions/class/gunslinger` for five; the feats pack for Black Powder Boost and Quick Draw); the implementer copies each `verifiedText` from the pack, never retypes from this plan.
- **Modelled (4), new kinds:** `clearAPath` (wielding a two-handed firearm or crossbow: Athletics Shove an opponent within reach with the weapon, no free hand, add the weapon's item bonus on attack rolls; if the last action this round included a ranged Strike with it, use that Strike's MAP, and the Shove still counts toward MAP; then `reloadOneInteract`); `raconteursReload` (`reloadOneInteract`, then the existing Demoralize executor); `coveredReload` (the Hide branch through the existing Hide executor, then `reloadOneInteract`); `spinningCrush` (wielding a loaded firearm or crossbow, 3 actions: every adjacent creature takes 4d6 + Strength modifier bludgeoning, 6d6 / 8d6 / 10d6 with a striking / greater / major striking rune, no other damage increases, basic Reflex against the class DC with options `area-effect, forced-movement`; a failure is also pushed 10 feet directly away through `pushTokenAway` (takes SQUARES, so 2); spends one round from the firearm and one round of the actor's actions).
- **Requirements re-read at execution:** each executor re-reads the feat's text, requirements, weapon, ammunition and target and returns `performed: false` without spending anything when one fails (unloaded; one-handed for Clear a Path); a failed first part still reloads where the text says "then Interact".
- **Specifier's readings (flagged for the owner in the PR body):** Covered Reload models only the Hide choice (if Task 1 finds the Hide executor does not accept a gunslinger NPC, Covered Reload moves to never offered); Raconteur's Reload models only Demoralize (no Create a Diversion executor for an actor's own actions); Spinning Crush spends one round from the firearm as Warning Shot does; Spinning Crush sits in this route because it fires.
- **Recorded never offered (3):** Thoughtful Reload (a Recall Knowledge check has no usable effect; a plain reload already exists), Quick Draw (no NPC weapon-draw state; shared with Ranger and Rogue), Black Powder Boost (no jump-distance model).
- **Misfire rule:** where the weapon can misfire, follow the owner-pinned misfire handling of the neighbouring Gunslinger feats (`gunslinger-misfire*.test.mjs`); a text with no misfire needs none (as Ostentatious Reload).
- `dungeon-combat.mjs` gets only one dispatch line per kind and the `core` object (#2388); the source-pin tests that read it run after any edit. Agents never bump `module.json`. Deployment impact: world reload (module code and data).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| actor traits | `actor.system.traits.value`: Array of slugs | live query by the ops-verifier (Task 1) |
| firearm | a weapon item (one-handed and two-handed), loaded state through `loadedRounds` / `ammoLoaded` of `firearm-state.mjs` | firearm-state.mjs:56-70 |
| striking rune | `weapon.system.runes.striking` (a number or a string slug: Task 1 confirms against a live weapon; compendium and live differ) | Task 1 |
| candidate | `{ kind: "gunslinger", feat kind, weaponId, ... }` built in combat-leaves-4.mjs | combat-leaves-4.mjs:1492-1610 |
| review fixture | `{ source, entries: [{ slug, name, outcome, route, shape, reason }] }` | magus-gunslinger-review.json |

## Review Focus

- An unloaded or wrong-handed weapon returns `performed: false` with nothing spent.
- Clear a Path uses the last ranged Strike's MAP, adds the item bonus and still ends with a reload; Raconteur's Reload reloads first, then Demoralizes; a failed first part still reloads where the text says so.
- Spinning Crush damage scales with the rune (4d6 / 6d6 / 8d6 / 10d6 + Strength modifier), never other damage increases; a failure pushes 10 feet (2 squares) directly away and does not push a creature that cannot be moved.
- All seven entries carry an outcome and a reason; each modelled entry names its kind; the three never-offered feats are never offered.

## File Structure

- Create `scripts/reload-composition-feats.mjs`, `tests/reload-composition-feats.test.mjs`.
- Modify `scripts/firearm-state.mjs` (four rows), `scripts/combat-leaves-4.mjs` (candidate branches), `scripts/dungeon-combat.mjs` (the `core` object and one dispatch line per kind), `tests/fixtures/magus-gunslinger-review.json`, `tests/magus-gunslinger-review.test.mjs`, `tests/gunslinger-feats.test.mjs`, `docs/architecture.md` / `GROUPS` if imports change.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Re-read the seven feats' texts in pf2e 8.7.2 and write each fixture `reason`; read `executeGunslingerFeat` (`dungeon-combat.mjs:15160-15300`), `executeOstentatiousReload` and `reloadOneInteract` for the dispatch and `core` pattern; find the existing Shove, Hide and Demoralize executors (`grep -n "executeNpcShove\|hide\|demoralize" scripts/*.mjs`) and confirm the Hide executor accepts a gunslinger NPC (else Covered Reload becomes never offered, with that reason); read the last-action / MAP source for "the last action included a ranged Strike" (`lastAction`, #978); with the ops-verifier (read-only) confirm the live shape of a striking rune and of a two-handed firearm item.

### Task 2: The four kinds

**Files:** Create and modify the files above.

**Interfaces:**
- Produces: kinds `clearAPath`, `raconteursReload`, `coveredReload`, `spinningCrush`; `executeReloadCompositionFeat(combat, combatant, candidate, now, core): Promise<result>` and `spinningCrushDamage(weapon, strengthMod): { formula, ... }` in `scripts/reload-composition-feats.mjs`.

- [ ] **Step 1: Write the failing tests** (a live-shaped actor, a real loaded one-handed and two-handed firearm item, through `executeGunslingerFeat`): each feat re-reads requirements and returns `performed: false` with nothing spent when one fails (unloaded; one-handed for Clear a Path); Clear a Path applies the last ranged Strike's MAP and the item bonus and ends with a reload; Raconteur's Reload reloads then Demoralizes; Covered Reload Hides then reloads; Spinning Crush damage for no rune, striking, greater and major striking, a basic Reflex save per adjacent creature, a failure pushes 2 squares away, one round spent; a failed first part still reloads; the fixture test: seven entries each with an outcome and a reason, four modelled names a kind that exists in `GUNSLINGER_FEATS`, three never-offered slugs absent from it.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/reload-composition-feats.test.mjs tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/magus-gunslinger-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the four rows (pinned text copied from the pack), the leaf (imports no combat core, #2388), the candidate branches, the `core` object and dispatch lines, and the fixture entries.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/gunslinger-misfire*.test.mjs`, `tests/gunslinger-shot-feats-exec.test.mjs`, the source-pin tests that read `dungeon-combat.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and its imports, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch gunslinger with a loaded two-handed firearm and an adjacent scratch target: Clear a Path Shoves then reloads; Spinning Crush damages adjacent scratch creatures by the rune and pushes a failure 10 feet; an unloaded weapon is not offered.
- [ ] **Step 7: Commit** `git commit -m "feat(#3164): model four reload-composition feats, record three as not offered"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: four kinds with requirement re-reads (Task 2); three recorded never offered (fixture, Task 1 reasons); the four flagged readings (PR body, Task 1's Hide check with its fallback); the review record and ratchet (Task 2).
- Found beyond the spec: `executeGunslingerFeat` is in frozen `dungeon-combat.mjs`; the precedent `ostentatious-reload.mjs` keeps executors in a leaf with a `core` handed in by one dispatch line, so the plan does the same; Spinning Crush's push distance is 10 feet = 2 squares for `pushTokenAway`.
- Left to code reads at implementation: Task 1's executor names, the Hide check and the live rune shape.
- Types: `executeReloadCompositionFeat`, `spinningCrushDamage` and the four kind names are the same in every task.
