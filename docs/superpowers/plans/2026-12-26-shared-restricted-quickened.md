# Shared Restricted Quickened Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A combatant quickened by several module-seeded restricted sources gets ONE extra action per turn that any one source's restriction may admit (Quickened: "any single action allowed by any of the effects that made you quickened"), and the #2739 Chupacabra "not stacked with another Quickened" limit is lifted.

**Architecture:** A new pure leaf `scripts/restricted-quickened-merge.mjs` (`mergeExtraActionSeeds(seeds)`, `permitsCandidate(extra, candidate)`), imported by `seedRestrictedExtraActions` (`scripts/combat-leaves.mjs:2067`) and `extraActionPermits` (`scripts/agent-candidates.mjs:155`). The seeds of one turn merge into one entry `{ count: 1, permits: [ { restrictTo, restrictToActions? }, ... ], expiresAt }`; an entry with no `permits` behaves exactly as today.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-shared-restricted-quickened-design.md` (Refs #2960, #2739, #1772, #1967).

**Depends on:** nothing unmerged (#2739 / PR #3051 is live-verified).

## Global Constraints

- **Rules text (Quickened, pf2e 8.7.2):** "If you become quickened from multiple sources, you can use the extra action you've been granted for any single action allowed by any of the effects that made you quickened."
- **Merge at seeding:** all seeds of a turn become one entry. `permits` is a per-source list, NOT a union of the two fields: each source's checks are an AND (kind and name), and a union would admit a Strike named by one source's `restrictToActions` through another source's `restrictTo`. `extraActionPermits` reads `permits` when present: permitted if ANY one source's own check permits (that check is the existing one: `restrictToActions` includes the candidate's name AND `restrictTo` includes its kind; cost-1 only; Fly postures refused as today, `agent-candidates.mjs:157`). A single source seeds byte-for-byte as today (no `permits`); stored turn state without `permits` keeps working.
- **Lifting the #2739 limit:** the Chupacabra Suck Blood and Chupar entries are offered while the user carries another module-restricted Quickened (`alreadyQuickened` in `quickened-minute.mjs` and its callers, found by Task 1, no longer refuse); the "not again while quickened in this way" guard on its own effect (`hasQuickenedBy`) STAYS; the header comment of `quickened-minute.mjs` stops calling it a named limit.
- **Independent lapse:** seeding reads the effects present at each turn, so a source that ends drops out of the next merge.
- **Left out (flagged for the owner; a separate gap for the reporter):** a Quickened from a source the module does not seed (a real Haste on an NPC, which the AI turn loop does not read) is still not modelled, so Suck Blood is still refused when only that kind is present.
- **Found in the code (Task 1 settles):** extra actions are also created outside seeding: `dungeon-combat.mjs:10253` pushes `{ count: 1, restrictTo: [...buff.restrictTo], expiresAt }` directly (an ally-buff), and `extraActionPermits` is used at `agent-candidates.mjs` ~2294 (offer filter) and ~2374 (`spendAt`, the spend). The merge covers entries made by `seedRestrictedExtraActions`; an extra pushed elsewhere stays its own entry unless Task 1 finds it must join the merge.
- **No combat-core import in the leaf (#2388);** `dungeon-combat.mjs` is edited only if Task 1 finds the direct push (10253) must route through the leaf: then one line. Agents never bump `module.json`. Deployment impact: world reload (module code under `scripts/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| effect flag | `effect.flags["pf2e-dungeon-crawl"].restrictedQuickened = { restrictTo: string[], restrictToActions?: string[], round? , recurring? }` on effects in `actor.itemTypes.effect` | combat-leaves.mjs:2071; hear-and-understand.mjs:55-69 |
| extra action | `{ count: 1, restrictTo, restrictToActions?, expiresAt: { round, turn }, permits? }` in `turnState.extraActions` | combat-leaves.mjs:2076 |
| candidate | `{ cost, type, kind?, name, posture? }` | agent-candidates.mjs:155 |
| persisted turn state | the combatant's stored turn state record; Task 1 confirms `permits` survives a round-trip | Task 1 |

## Review Focus

- Two sources seed ONE entry with two permits; a Strike admitted only by source A and a Stride admitted only by source B each spend the single extra action, and a second action then costs a normal action.
- One source's name restriction never leaks into the other's kind check (source A: Strike named "Ravenous Bites"; source B: Stride: a plain Strike is refused).
- A one-shot flag for another round is ignored; a single source gives today's exact entry; old stored turn state (no `permits`) works.
- Suck Blood is offered with another module Quickened present and refused with its own.

## File Structure

- Create `scripts/restricted-quickened-merge.mjs`, `tests/restricted-quickened-merge.test.mjs`.
- Modify `scripts/combat-leaves.mjs` (`seedRestrictedExtraActions`), `scripts/agent-candidates.mjs` (`extraActionPermits`), `scripts/quickened-minute.mjs` (the limit and its comment) and its callers, the existing tests of those, `docs/architecture.md` / `GROUPS`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Confirm the persisted turn state round-trips `permits` (find where `extraActions` is stored and rehydrated; a JSON round-trip test); list every reader of `extra.restrictTo`, `restrictToActions` and `extraActions` (`grep -rn "extraActions\|restrictTo" scripts/*.mjs`) so none reads the old fields of a merged entry; read the direct push at `dungeon-combat.mjs:10253` and decide whether it joins the merge; find every user of `alreadyQuickened` (`quickened-minute.mjs` and the Chupacabra apply path `npc-blood-drain-apply.mjs`) to lift.

### Task 2: The merge, the permit check and the lifted limit

**Files:** Create the leaf and test; modify the files above.

**Interfaces:**
- Produces: `mergeExtraActionSeeds(seeds: Extra[]): Extra[]` (zero seeds: `[]`; one: the same entry unchanged; two or more: one entry `{ count: 1, permits, expiresAt }`); `permitsCandidate(extra, candidate): boolean` (the per-source AND check, used for each permit and for a plain entry).

- [ ] **Step 1: Write the failing tests** (a combatant actor with real effect items in `itemTypes.effect` carrying the `restrictedQuickened` flag, a combat with a round and turn): two sources seed one entry with two permits; a Strike admitted only by A and a Stride admitted only by B both spend the single extra action and a second action costs a normal action; A's name restriction does not leak into B's kind check; a one-shot flag for another round is ignored; a single source produces today's exact entry (deep-equal); a stored entry with no `permits` works; a JSON round-trip of a merged entry keeps `permits`; a source that ended drops out of the next turn's merge; Suck Blood and Chupar are offered with another module Quickened present and refused when its own effect is present.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/restricted-quickened-merge.test.mjs tests/quickened-minute.test.mjs` Expected: FAIL (add the existing seed, permit and Chupacabra test files, `grep -ln "extraActionPermits\|seedRestrictedExtraActions\|quickenedMinute" tests/*.test.mjs`).
- [ ] **Step 3: Implement** the leaf, the two call sites, the lifted limit and the comment update.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests that read `dungeon-combat.mjs` (only if touched), the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (the new leaf imported by `combat-leaves.mjs` and `agent-candidates.mjs`, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch creature with two restricted Quickened effects (for example a Strike-only and a Stride-only) takes its turn: one extra action in total, spendable on either kind; remove one effect and the next turn restricts to the other.
- [ ] **Step 7: Commit** `git commit -m "feat(#2960): one shared extra action for overlapping restricted Quickened"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: merge at seeding with per-source `permits` (Task 2); `extraActionPermits` any-source rule and unchanged old entries (Task 2); single source byte-identical (Task 2 test); the leaf (Task 2); the Chupacabra limit lifted with its own-effect guard kept (Task 2); independent lapse (Task 2 test); Task 1's round-trip and reader check; the six spec tests (Task 2).
- Found beyond the spec: an extra action is also pushed directly at `dungeon-combat.mjs:10253` (an ally buff), outside seeding, and `extraActionPermits` is used at both the offer filter and the spend (`spendAt`), so a merged entry must be read the same way in both; Task 1 decides whether the direct push joins the merge.
- Left to code reads at implementation: Task 1's reader list and round-trip.
- Types: `mergeExtraActionSeeds`, `permitsCandidate`, the `permits` field are named the same in every task.
