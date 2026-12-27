# We Are One Shared Space Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A shared-space model for a Beast Lord and its united companion (We Are One): a pair record, adjacency while sharing, Lesser cover to one another, Off-Guard on each creature's first Strike per round, and an occupancy exemption. No AI positioning policy.

**Architecture:** A new leaf `scripts/united-companions.mjs` (the pair record, `sharingSpace`, auto-pairing) with four readers: the adjacency check; `coverInputFor` (`combat-leaves-3.mjs` ~2013) passing the partner as an extra cover creature (`sharedWith`) to `coverBetween` (`scripts/cover-calc.mjs:61`); a hash-pinned `we-are-one` row in #3352's first-attack toggle driver (`scripts/first-attack-toggle.mjs`, `data/npc-first-attack-toggles.json`) flipping the feat's own `we-are-one` toggle; and an occupancy exemption in the AI pathing and placement checks. The one shared-space precedent is `scripts/mount.mjs` (`activeMountOf`, `mountPartnerIds`, `findMountSpot`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-we-are-one-shared-space-design.md` (Refs #3985, #3339, #3352; follows `2026-12-26-take-cover-derived-level-design.md`).

**Depends on:** #3352's driver (`first-attack-toggle.mjs`; plan PR #3986, code unmerged) for the Off-Guard reader only. The ticket also carries `blocked` until that code merges.

## Global Constraints

- **Text (pf2e 8.7.2):** We Are One (mythic Beast Lord feat 14, passive): "You and your united companion can share each other's spaces. When you do so, both you and your united companion provide Lesser Cover to one another. You and your united companion also count as being adjacent to one another when sharing each other's spaces. A target is automatically Off-Guard against the first Strike each round each of you and your united companion make while sharing one another's spaces; this benefit also applies if you are mounted on your united companion."
- **Pack (found in the spec):** the feat's own rules are a toggleable roll option `we-are-one` (domain `strike-attack-roll`) plus an `EphemeralEffect` Off-Guard predicated on it: no rule to write; the Off-Guard half is the same "flip a toggleable option around a Strike" shape as #3352. Beast Lord Dedication has no rule elements, so "the united companion" is recorded nowhere.
- **Pair record:** actor flag `unitedCompanion { actorId }` written on BOTH creatures; set automatically when a character with the Beast Lord Dedication has exactly one companion on the scene, otherwise by a GM control (the mark-control pattern), because the text makes it a choice. A mount partner who is the united companion counts as sharing space.
- **`sharingSpace(combat, a, b)`:** pure; true for a united pair whose token footprints overlap, or who are rider and mount.
- **Readers:** (1) adjacency: overlapping footprints measure zero distance (Task 1 verifies `footprintGapSquares`; the pair gets an explicit `true` if not); (2) cover: Lesser cover to either one when its partner shares its cell (Lesser counts for AC only, as cover-calc says; today cover-calc judges only creatures strictly between attacker and target); (3) Off-Guard: a hash-pinned row (hash by throwaway script from the pack text, never typed) flips `we-are-one` around the first Strike each round for each of the pair while sharing space, spent only on a hit, per creature (the specifier's reading); (4) occupancy: AI pathing and placement allow a united pair to end in each other's cell, and still refuse every other creature's cell.
- **No positioning policy (the specifier's call, flagged for the owner):** the AI does not deliberately move into its companion's space; seeking it out is a separate ticket.
- **Left out:** the other Beast Lord feats (Chosen Ward, Unified Stance, Defend Our Union, ...); the AI choosing the shared square.
- **Flag clears** on an unlinked token's synthetic actor use the empty-form write, never `actor.unsetFlag`. `dungeon-combat.mjs` frozen (#2388): none expected; a one-line call only if an occupancy check lives there (source-pin tests then). New `module.mjs` lines (a GM control, if registered there) obey the module-load test. Agents never bump `module.json`.
- Architecture impact: new leaf; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| companions | `actor.companions` (animal-companion and construct-companion cases) | Task 1 |
| footprints | token documents with `x`, `y`, `width`, `height`; `footprintGapSquares` | Task 1 |
| cover input | `coverInputFor`'s `creatures` list (`{id, gx, gy, size, cells?}`) plus the new `sharedWith` | cover-calc.mjs:55-61 |
| pair flag | `flags.pf2e-dungeon-crawl.unitedCompanion = { actorId }` on both actors | this plan |

## Review Focus

- The auto-pair finds the single companion and a GM control sets another; apart tokens are not "sharing".
- Overlapping tokens are adjacent; cover gives Lesser to the target sharing a cell (an attacker's AC bonus is 1); no cover change for non-united pairs.
- Off-Guard applies to the first Strike each round per creature, not the second, and a miss does not spend it; a mounted pair counts.
- Pathing lets the pair end together and still refuses other creatures' cells; a non-united pair is refused as before.

## File Structure

- Create `scripts/united-companions.mjs`, `tests/united-companions.test.mjs`.
- Modify `scripts/combat-leaves-3.mjs` (`coverInputFor`), `scripts/cover-calc.mjs` (`sharedWith`), the occupancy checks (Task 1 names them: `area-move.mjs`, `carry-landing.mjs`, `combat-leaves*.mjs` pathing), `data/npc-first-attack-toggles.json` and its ratchet fixture (the new row), `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read live how the system identifies companions on an actor (`actor.companions`; the animal-companion and construct-companion cases); `footprintGapSquares` for overlapping tokens; how pathing refuses an occupied destination (every occupancy check); `coverInputFor`'s creature list; confirm #3352's driver and table have merged and what a row needs.

### Task 2: The pair, the readers and the row

**Files:** create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `pairOf(actor): string | null` (the partner's actor id); `pairUnited(a, b): Promise<void>` (writes both flags); `sharingSpace(combat, a, b): boolean`; `autoPairBeastLord(actor, scene): Promise<boolean>`; cover input field `sharedWith`.

- [ ] **Step 1: Write the failing tests** (live character and companion tokens, overlapping and apart, one case mounted): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/united-companions.test.mjs` (plus `grep -ln "cover-calc\|coverInputFor\|mount" tests/*.test.mjs` and #3352's tests). Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the cover `sharedWith` input, the occupancy exemption, the driver row and its ratchet entry, and the GM control.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Beast Lord and companion placed in one cell: Lesser cover shows for a scratch attacker, the first Strike each is Off-Guard, a third scratch creature cannot enter the cell.
- [ ] **Step 7: Commit** `git commit -m "feat(#3985): We Are One shared space"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`. A worker starts only after #3352's code merges.

## Self-review

- Spec coverage: pair record and auto-pair (Task 2); `sharingSpace` (Task 2); four readers (Task 2); no positioning policy; the six spec tests (Task 2); Task 1's reads.
- Found beyond the spec: #3352's driver is unmerged so the ticket is `blocked`; `cover-calc` ignores a creature in the target's own cell, so `sharedWith` is a change to the pure calculator's input, not only its caller; occupancy checks are spread over several files, so Task 1 must list them all or the AI will still refuse the shared cell.
- Left to code reads at implementation: Task 1's companion shape and occupancy sites.
- Types: `pairOf`, `sharingSpace`, `autoPairBeastLord`, `sharedWith`, `unitedCompanion` named the same in every task.

## Corrections found in Task 1

Task 1's reads (pf2e 8.7.2 and the source) overturned four premises above; the implementation follows these, not the text above:

1. **No `actor.companions`.** pf2e 8.7.2 has no such accessor. An animal companion is an NPC actor with traits `[animal, minion]`, and Beast Lord Dedication has `rules: []`, so the pair is found by the minion trait on the scene and recorded by the module (flag `unitedCompanion {actorId, tokenId}` on both actors; the token id is preferred because unlinked duplicates share `actor.id`).
2. **#3352's table row is not usable.** Its driver is mark-gated (a row fires only for a target the actor marked), its option vocabulary is closed (`TOGGLE_OPTIONS`) and its first-hit options are spent only on a hit. We Are One has no mark, a different option and no hit condition, so there is no row; a dedicated wrapper `withWeAreOneToggle` (in `united-companions.mjs`, composed in `withMarkedToggle`) flips the feat's own `we-are-one` toggle, pinned to the feat's description hash (`data/united-companion-we-are-one.json`, written by `tools/gen-we-are-one-pin.mjs`). #3352's rows and its mark-gated design are untouched.
3. **The companion has no feat item**, so there is nothing to flip on it. It gets a module-owned effect carrying the feat's two rules (copied from the pin), tagged `flags.pf2e-dungeon-crawl.unitedCompanionEffect`, created when paired and removed when unpaired and when either token is deleted (`handleUnitedTokenDeleted` on `deleteToken`).
4. **"Spent only on a hit" is wrong for this feat.** The text says "the first Strike each round each of you ... make" with no hit condition, so the benefit is spent on the ATTEMPT, per creature per round, and only on a Strike made while sharing space.

Design chosen: auto-pair only when exactly one non-summoned minion NPC on the lord's disposition is on the scene (otherwise the GM token-HUD button chooses; ambiguity pairs nothing); the pair may end in each other's cell at the three occupancy checks plus the carry blockers; Lesser cover comes from a pure `sharedWith` key read outside `cover-calc`'s "between" gate (AC only). Named limits: token-only placement helpers (`placeReturningToken`, bond lifecycle) are not changed; no AI positioning policy; Unified Stance is a separate ticket.
