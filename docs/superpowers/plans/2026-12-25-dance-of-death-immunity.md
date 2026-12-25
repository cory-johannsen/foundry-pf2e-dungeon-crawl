# Dance of Death: Auditory and Mental Immunity, and the Incapacitation Shift Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature immune to auditory (the Prelude) or to auditory or mental (the routine) is unaffected by the Dance of Death, and the Prelude's Will save carries the hazard's traits as roll options so the system applies its incapacitation degree shift, as the routine's save already does.

**Architecture:** A reviewed `immuneBy` field (an array of immunity types) on the Prelude entry in `data/hazard-reactions.json` (`["auditory"]`) and on the routine's save step in `data/hazard-routines.json` (`["auditory", "mental"]`); `firePrelude`/`handleHazardApproach` (`scripts/hazard-reaction-runtime.mjs`) and `runSaveStep` (`scripts/hazard-routine-save.mjs`) read it through a shared helper; the Prelude's `stat.roll` gets `extraRollOptions` from the item's traits.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-dance-of-death-immunity-design.md` (Refs #3682, #3450).

**Depends on:** nothing unmerged.

## Global Constraints

- **Traits (pf2e 8.7.2; read from the pack):** Prelude: auditory, incapacitation, occult (no mental). Routine: auditory, incapacitation, mental, occult (already on the routine step's `traits`). pf2e immunity types include `auditory` and `mental`; there is no `incapacitation` type, so a merely higher-level creature gets the degree shift and is never "unaffected".
- **`immuneBy`:** an optional array of non-empty immunity-type strings on a reaction entry and on a save step; the validators (`scripts/hazard-reactions.mjs`, `hazardRoutineProblems` in `scripts/hazard-routine-save.mjs`) accept it only as such an array; the Prelude row `dance-of-death-prelude` has `["auditory"]`, the routine step `["auditory", "mental"]`. The hash pins stay whole-or-nothing; no other hazard changes behaviour.
- **Reading immunity:** `immuneToAny(actor, types): string | null` (the first matching type) over `actor.system.attributes.immunities`, a plain Array of `{ type }` (not a Set), as `isImmuneToAffliction` reads it; a troop reads its troop actor (like `actorIsDeafened`, per-segment immunity is not modelled); unreadable is "not immune".
- **Prelude:** a creature immune to any `immuneBy` type is unaffected with no save: the latch records it, a GM whisper says why (the `CannotHearNote` pattern, a new `PF2EDC.Dungeon.Trap.Reaction.ImmuneNote` key: "{trap}: {name} is immune to {type}, so the Prelude does not affect them."), and the haunt still rolls initiative as for any approach (`joinOrNote`). Deafened keeps its own branch and note, checked first.
- **Routine:** an immune creature is dropped from the step's targets (with the Deafened filter) with one line on the card (`<name> is immune to <type> and is unaffected`), so it takes no save, count or 10d6.
- **Incapacitation:** the Prelude's `stat.roll` passes `extraRollOptions` built like `rollNpcAbilitySave` does (each trait `t` and `item:trait:t`); Task 1 checks whether the system derives `item:trait:incapacitation` from the passed `item`; if it does, the Prelude needs no code change and Task 2 adds only the pinning test.
- **Left out / told to the reporter:** a creature that gains the immunity while already dancing is not released (outside this ticket; File request when the dispatcher says).
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| immunities | `actor.system.attributes.immunities` a plain Array of `{ type, exceptions? }` | `system.attributes.immunities` the same array in the pack | afflictions.mjs:136 |
| prelude entry | `data/hazard-reactions.json` row `dance-of-death-prelude` (`trigger`, `resolve`, `notes`, `status`) | n/a | hazard-reaction-runtime.mjs:465 |
| routine step | `step { action: "save", traits, hearing, save, degrees }` | `data/hazard-routines.json` | hazard-routine-save.mjs:249 |
| roll options | `stat.roll({ ..., extraRollOptions })` Array of strings; the Check reads `incapacitation` from them | n/a | dungeon-combat.mjs rollNpcAbilitySave |
| troop | troop actor immunities (one actor per troop, #2530) | n/a | troop-segments.mjs |

## Review Focus

- A creature immune to auditory is unaffected by the Prelude (no save, a whisper) and by the routine (no save, count or damage); one immune to mental only is unaffected by the routine but still makes the Prelude save.
- A level 20 creature's Prelude Will save shifts one degree better via the roll options, a level 10 creature's does not; the routine keeps doing so.
- A creature with no immunity behaves exactly as before; a Deafened creature still gets the Deafened note, not the immunity one.
- A malformed `immuneBy` fails validation and disables the row (never silently ignored); a changed pack text disables each row.
- Immunity with an `exceptions` entry naming the hazard's trait does not count as immune (read `exceptions` if the live shape carries them, Task 1).

## File Structure

- Create `scripts/hazard-immunity.mjs` (`immuneToAny`), `tests/hazard-dance-of-death-immunity.test.mjs`.
- Modify `scripts/hazard-reaction-runtime.mjs`, `scripts/hazard-reactions.mjs`, `scripts/hazard-routine-save.mjs`, `data/hazard-reactions.json`, `data/hazard-routines.json`, `lang/en.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-reactions.test.mjs`, `tests/hazard-forced-actions.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only live check** (ops-verifier or read-only REST query, no writes): (a) with a scratch level 20 and level 10 creature, whether `stat.roll({ dc, origin: hazardActor, item, token })` without `extraRollOptions` produces `item:trait:incapacitation` in the roll's options and shifts the degree (read the chat message's `flags.pf2e.context.options`); (b) the live shape of an immunity entry with `exceptions` on a creature that has them; (c) that a troop actor's `system.attributes.immunities` is the one read for the troop.

### Task 2: Immunity in the Prelude and the routine

**Files:** Create `scripts/hazard-immunity.mjs`; Modify `scripts/hazard-reaction-runtime.mjs`, `scripts/hazard-reactions.mjs`, `scripts/hazard-routine-save.mjs`, `data/hazard-reactions.json`, `data/hazard-routines.json`, `lang/en.json`; Test `tests/hazard-dance-of-death-immunity.test.mjs`.

**Interfaces:**
- Produces: `immuneToAny(actor, types): string | null`; `immuneByProblems(value): string[]` (empty for a valid array); `preludeRollOptions(item): string[]` only if Task 1(a) shows the system does not derive it.

- [ ] **Step 1: Write the failing tests** (immunities as the system lists them, `[{ type: "auditory" }]`, a plain array; the real Dance Of Death hazard items from the pack): an auditory-immune creature gets no Prelude save and a whisper, and the latch is set; an auditory-immune creature takes no routine save, count or damage and the card line appears; a mental-only-immune creature still makes the Prelude save and is dropped from the routine; a level 20 creature's Prelude save shifts a degree better (the roll options carry the trait) and a level 10 creature's does not (a `stat.roll` spy reading `extraRollOptions`); no immunity behaves as before; Deafened keeps its note; the validators accept the two reviewed `immuneBy` arrays and reject a string, an empty string and a non-array; a changed pack text disables each row; `immuneToAny` returns the first matching type, `null` for an unreadable actor and respects `exceptions` (per Task 1).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-dance-of-death-immunity.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** the leaf and the two validator branches; the data fields; the Prelude check after the Deafened branch in `handleHazardApproach` and `extraRollOptions` in `firePrelude` only if Task 1 requires it; the routine filter in `runSaveStep` beside the `hearing` filter with its card line; the `ImmuneNote` language key.
- [ ] **Step 4: Run to verify pass:** the new file, `tests/hazard-reactions.test.mjs`, `tests/hazard-forced-actions.test.mjs`, `tests/hazard-routines-data.test.mjs`, the `lang/en.json` key guards, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3682): Dance of Death honours auditory and mental immunity"`.

### Task 3: Docs and the live check

**Files:** Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

- [ ] **Step 1: Architecture docs** via `update-architecture-docs`: `hazard-immunity.mjs` imported by the reaction runtime and the routine save; the #3450 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 2: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Dance Of Death with a scratch auditory-immune creature approaching: it posts the immunity note and the creature is not made to dance; a non-immune level 20 creature's Prelude save shifts as in Task 1; the routine skips the immune creature.
- [ ] **Step 3: Commit** `git commit -m "docs(#3682): document the Dance of Death immunity"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 2); the ticket goes to `verification`.

## Self-review

- Spec coverage: `immuneBy` on both rows (Task 2); Prelude immunity with the latch and whisper, initiative unchanged (Task 2); routine drop with a card line (Task 2); troop reads the troop actor (Task 1(c), Task 2); the incapacitation question first (Task 1(a)) with the roll options only if needed; the four spec tests (Task 2).
- Found beyond the spec: the Deafened branch runs first; an immunity's `exceptions` may need reading (Task 1(b)); the already-dancing case is left to a File request.
- Left to code reads at implementation: Task 1's three results and the pack text of both items.
- Types: `immuneBy`, `immuneToAny`, `immuneByProblems`, `preludeRollOptions`, `ImmuneNote` are named the same in every task.
