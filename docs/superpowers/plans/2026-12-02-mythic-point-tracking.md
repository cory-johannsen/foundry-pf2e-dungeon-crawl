# Mythic Point Tracking and Mythic Feat Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI mythic characters read and spend the PF2e system's own `system.resources.mythicPoints` so point-spending mythic feats can be offered (one candidate per affordable spend level), Rewrite Fate rerolls fail-forward saves and checks made at mythic proficiency, calling-specific gain triggers grant points, the module's rest flow refills points, and the AI history shows points spent.

**Architecture:** A pure-plus-thin `scripts/mythic-points.mjs` (`mythicPoints`, `canSpendMythic`, `spendMythic`, `gainMythic`, refund idempotence); the #998 allowlist (`feat-action-allowlist.mjs`) gains metadata (`mythicCost`, `extraSpend`) and its gate is relaxed for allowlisted slugs; the vocabulary/execution of feat actions (`feat-action-shapes.mjs`, `targeted-feat-actions.mjs`, `applyAgentDecision` in `dungeon-combat.mjs`) gain spend levels and spend-before-effect/refund-on-failure; Rewrite Fate plugs into the #1034/#1035 `rerollDeciderFor` seam (`check-roll-intercept.mjs`); a reviewed `data/mythic-point-gains.json` and a check/save outcome hook handle gains; `restPartyForTheNight` (`dungeon-scene.mjs`) refills.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-mythic-point-tracking-design.md`

## Global Constraints

- **Existing facts (verified):** `ARCHETYPE_MYTHIC_ALLOWLIST` (`scripts/feat-action-allowlist.mjs`) is a `Set([])` -- empty today -- and `spendsMythicPoints(description)` (`/\bmythic points?\b/i` over stripped text) is the #998 gate; `tools/audit-archetype-feats.mjs` classifies `mythicPointExcluded` **first** (56 rows in `tests/fixtures/archetype-mythic-feat-audit.json`) and its `GROUPS["archetype-mythic"]` population is feats with `archetype`/`mythic` traits that are actions/free actions without a `selfEffect`; `tests/feat-action-allowlist.test.mjs` enforces that each slug classifies `parses`; `restPartyForTheNight()` (`dungeon-scene.mjs` ~line 1552) calls `game.pf2e.actions.restForTheNight({ actors: partyMembers, skipDialog: true })` and the system's rest does **not** restore mythic points; the reroll plumbing is `rerollDeciderFor(combat, { collectOptions, reserve, randomId })` and `rollWithReaction(...)` in `check-roll-intercept.mjs` (#1035: roll twice, decision picks winner, one chat message; `DEFAULT_HOLD_TIMEOUT_MS = 3000`); AI history records are built beside `ai-history-pages.mjs`/`ai-action-log-view.mjs` (#953).
- **System counter (spec decision 1):** `actor.system.resources.mythicPoints = { value, max }`; `max` is 3 for an actor with the `mythic` trait and 0 otherwise. No module-owned counter. `mythicPoints(actor) -> { value, max } | null` (null unless a **character** actor whose `max > 0`), `canSpendMythic(actor, n)`, `spendMythic(actor, n, { reason, useId }) -> Promise<{ before, after }>` and `gainMythic(actor, n, { reason, useId }) -> Promise<{ before, after }>` write `system.resources.mythicPoints.value` through `actor.update`, **clamped to 0..max**; no-ops for non-mythic/NPC actors; **refund idempotence**: `gainMythic` with a `useId` already refunded (an in-memory `Set` keyed by `useId`) is ignored; a failed write throws to the caller, which leaves the action unspent and reports to the GM (no partial spend).
- **Audit extension (spec):** the audit gains a `spendsMythicPoints` column and, per such feat, `mythicCost` (base) and `extraSpend` `{ max, per }` parsed from the closed phrases `Spend a Mythic Point`, `Spend 1 Mythic Point` and `spend one or more additional Mythic Points`; rows those phrases do not consume stay `unsupported`; the ranked list (by how many feats/creatures...) is written to `tests/fixtures/archetype-mythic-feat-audit.json` with the new fields. **Owner checkpoint (the allowlist is "owner-approved", spec decision 3):** after the audit runs, the worker posts the ranked point-spending rows on the issue and waits for the owner to approve slugs (comment on #1117); until approved, the allowlist remains the **empty** set and every other task still ships (the machinery is tested with fixture slugs). Do not pick slugs unilaterally.
- **Allowlist metadata:** `ARCHETYPE_MYTHIC_ALLOWLIST` becomes a `Map` (or keeps the `Set` plus a parallel `MYTHIC_FEAT_META = { slug: { mythicCost, extraSpend? } }`; choose the smaller change to the existing `has(...)` callers -- grep `ARCHETYPE_MYTHIC_ALLOWLIST` -- and keep `.has(slug)` working). The #998 gate becomes: point-referencing text is **not offered unless the slug is allowlisted with `mythicCost`**; the allowlist test asserts every slug parses and carries `mythicCost`; a point-referencing, non-allowlisted feat stays not offered (regression).
- **Vocabulary:** for an allowlisted feat, the candidate list has one entry per affordable spend level `k` from `mythicCost` to `min(pointsOnHand, mythicCost + extraSpend.max)`: ids `feat:<slug>:<targetId>:spend<k>`, deterministic summaries naming points ("Telling Blow (2 Mythic Points): mythic-proficiency Strike, +1 extra damage die"); dropped when `canSpendMythic` fails; non-mythic actors never see mythic candidates.
- **Execution:** `applyAgentDecision` validates the id by **literal membership**, re-checks `canSpendMythic(actor, k)` (rejects and does not spend the action when it fails -- a reaction may have spent a point since the list was built), **spends before the effect** (a failed effect refunds with `gainMythic` and does not spend the action, matching #998's failure path), runs the feat through its #947 shape with `extra: k - mythicCost` extra-spend units (e.g. extra damage dice via the shape's `extraDice` input -- **discover** the shape input names in `feat-action-shapes.mjs`), and reports `{ spent: k, before, after }` in the result descriptor (#925).
- **Rewrite Fate (spec):** `decideRewriteFate(rollContext, actor) -> boolean`: eligible when the actor is a mythic character with `value >= 1`, **owns the Rewrite Fate ability item** (feat/action slug `rewrite-fate`; **discover** the exact slug), and the roll was made **at mythic proficiency** (**discover** how the roll context exposes it: the proficiency rank of the statistic, a `+10` proficiency modifier in `context.modifiers`, or a roll option `proficiency:mythic`; record fixtures in `tests/fixtures/mythic-roll-shapes.json`); accepts when the roll failed and matters (a save against a damaging/incapacitating effect, or a check whose failure would waste a resource) and **always** on a critical failure; never twice per roll; on accept `commit` spends one point via `spendMythic` and rerolls through the #1035 path with the system's mythic-point resource (`Check.rerollFromMessage(message, { resource: "mythic-points" })` -- **discover** the exact call shape against the installed system; the second roll keeps the system's own keep-higher/lower semantics); the hold uses `DEFAULT_HOLD_TIMEOUT_MS`; a decider error/timeout posts the original roll (existing behavior). Integration point: extend `rerollDeciderFor`'s option collection with a Rewrite Fate option rather than adding a second wrapper.
- **Gain triggers:** `data/mythic-point-gains.json` (+ schema) lists `{ slug, trigger, amount, kind }` entries; seeded with **only** the entries the audit/owner approve (planning decision: ship with `avenger-of-envy` `{ trigger: "firstCritFailPerDay", amount: 1, kind: "check|save" }` as the one reviewed example **if** its real text matches -- verify against the system feats pack and drop it otherwise); a `createChatMessage` hook (GM client) reads the outcome of check/save messages for mythic actors that have a table slug and calls `gainMythic` once per trigger window; per-day windows are tracked in an actor flag `flags.pf2e-dungeon-crawl.mythicGainUsed = { [slug]: <rest-epoch> }` cleared by the rest flow; unknown slugs are ignored; gains clamp at `max`.
- **Daily refill:** after `restForTheNight` in `restPartyForTheNight` (and only for mythic party members): restore points to the **starting value the calling grants** -- read from the calling item's rules/flag when present (**discover** where PF2e 8.5 stores it, e.g. a `ResourceRule`/`flags.pf2e.resource`), else to `max` (3), noting the fallback to the GM; clear the `mythicGainUsed` flags; non-mythic actors untouched; a rest failure does not run the refill (the existing "caller decides" contract is kept).
- **AI history (#953):** the action record gains `{ mythicSpent, mythicBefore, mythicAfter }` for any action that spent or gained points (feats, Rewrite Fate, gains); the formatter appends "(spent N mythic points, M left)" and the GM page shows the full record (public pages must not expose GM-only data -- test that the public line only shows what is public today).
- **Errors:** hooks never throw into the combat turn; a calling item that cannot be read falls back to `max` and says so; a forged id fails literal membership.
- **Out of scope:** mythic point use by human players beyond the system's own controls, #1118 (archetype overrides), #1120 (kinetic/spellshape), mythic proficiency math, other calling features.
- **Architecture impact:** new `scripts/mythic-points.mjs` and `data/mythic-point-gains.json`, imported by `dungeon-combat.mjs`, `check-roll-intercept.mjs`, `dungeon-scene.mjs`, `module.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.32 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A non-mythic character, an NPC, or a mythic character at 0 points is never offered mythic candidates, and a forged candidate id fails literal membership (Task 2 tests).
- Points are spent **before** the effect and refunded exactly once when the shape fails before resolving; a double refund is ignored (Task 2 test).
- A candidate affordable at list time but not at execution (a reaction used the last point) is rejected without spending the action (Task 2 test).
- Rewrite Fate rerolls at most once per roll, never without a point, never off a non-mythic-proficiency roll, and a hold timeout posts the original result (Task 3 tests).
- Rest refills only mythic party members (to the calling's start value, else `max`), clears the per-day gain windows, and a failed rest does not refill (Task 5 test).

---

### Task 1: Mythic point helpers

**Files:**
- Create: `scripts/mythic-points.mjs`
- Test: `tests/mythic-points.test.mjs` (new)

**Interfaces:**
- `mythicPoints`, `canSpendMythic`, `spendMythic`, `gainMythic` (as in Global Constraints), `isMythicCharacter(actor) -> boolean`.

- [x] **Step 1: Write failing tests**: read value/max for a mythic character; null for NPCs, non-mythic characters and `max === 0`; spend clamps at 0 and rejects overspend (`canSpendMythic` false); gain clamps at `max`; write failure throws and leaves the value unchanged in the caller's view; refund idempotence by `useId`; no-op for non-mythic actors.
- [x] **Step 2: Run** `npx vitest run tests/mythic-points.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/mythic-points.mjs tests/mythic-points.test.mjs
git commit -m "#1117: mythic point read/spend/gain helpers over the system resource"
```

---

### Task 2: Audit, allowlist metadata, vocabulary and execution of point-spending feats

**Files:**
- Modify: `tools/audit-archetype-feats.mjs` (`spendsMythicPoints` column, `mythicCost`, `extraSpend`), `tests/fixtures/archetype-mythic-feat-audit.json` (regenerated), `scripts/feat-action-allowlist.mjs` (metadata, relaxed gate), `scripts/feat-action-shapes.mjs` / `scripts/targeted-feat-actions.mjs` (spend levels in the vocabulary; `extra` units into the shape), `scripts/dungeon-combat.mjs` (`applyAgentDecision`: validate, spend-before-effect, refund, descriptor)
- Test: `tests/feat-action-allowlist.test.mjs` (extend), `tests/audit-archetype-feats*.test.mjs` (extend), `tests/mythic-feat-actions.test.mjs` (new)

**Interfaces:**
- `parseMythicSpend(description) -> { mythicCost, extraSpend? } | null`, `mythicSpendLevels({ meta, points }) -> number[]`, candidate id `feat:<slug>:<targetId>:spend<k>`.

- [x] **Step 1: Write failing tests**: `parseMythicSpend` on the three closed phrases (a base cost, a base plus "one or more additional" with its extra effect) and `null` for anything else; the allowlist test asserts every slug (fixture slugs in the test) parses and carries `mythicCost`; a point-referencing non-allowlisted feat stays not offered; one candidate per affordable level, none when unaffordable, summaries naming points; execution with mocked Foundry: points spent before the effect, refunded on shape failure with the action unspent, extra units applied to the shape, descriptor `{ spent, before, after }`, rejected when no longer affordable; **regression**: non-mythic feats unchanged.
- [x] **Step 2: Run** `npx vitest run tests/feat-action-allowlist.test.mjs tests/mythic-feat-actions.test.mjs tests/audit-archetype-feats*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; run the audit (`PF2E_SYSTEM_PACKS_DIR=... node tools/audit-archetype-feats.mjs archetype-mythic`), then **post the ranked point-spending rows on #1117 and stop for the owner's slug approval** (Global Constraints); add approved slugs to the allowlist only after approval.
- [x] **Step 4: Run** `npx vitest run tests/feat-action*.test.mjs tests/mythic*.test.mjs tests/dungeon-combat*.test.mjs tests/audit*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tools tests
git commit -m "#1117: offer point-spending mythic feats per affordable spend level"
```

---

### Task 3: Rewrite Fate rerolls

**Files:**
- Modify: `scripts/check-roll-intercept.mjs` (`rerollDeciderFor` collects a Rewrite Fate option), `scripts/mythic-points.mjs` (`decideRewriteFate`, `rewriteFateEligible`), `scripts/check-roll-install.mjs` (only if the commit callback needs wiring)
- Create: `tests/fixtures/mythic-roll-shapes.json`
- Test: `tests/mythic-rewrite-fate.test.mjs` (new), `tests/check-roll-intercept*.test.mjs` (extend)

**Interfaces:**
- `rewriteFateEligible({ actor, rollContext }) -> boolean`, `decideRewriteFate(rollContext, actor) -> boolean`, `commitRewriteFate({ actor, message, deps }) -> Promise<{ rerolled }>`.

- [x] **Step 1: Discovery**: capture a mythic-proficiency save/check message (fixture) and the system's mythic-point reroll call; note the fields used.
- [x] **Step 2: Write failing tests**: eligibility matrix (mythic character, points, Rewrite Fate item, mythic proficiency; each missing piece blocks); accept on a critical failure always, on a failure only when it matters, never on a success; one reroll per roll; commit spends exactly one point and calls the system reroll with the mythic resource; timeout/decider error posts the original roll; **regression**: hero-point and reaction-reroll paths and AC-bonus interception unchanged.
- [x] **Step 3: Run** `npx vitest run tests/mythic-rewrite-fate.test.mjs tests/check-roll-intercept*.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces.
- [x] **Step 5: Run** `npx vitest run tests/mythic*.test.mjs tests/check-roll*.test.mjs tests/reaction*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1117: Rewrite Fate rerolls for AI mythic actors"
```

---

### Task 4: Calling-specific point gains

**Files:**
- Create: `data/mythic-point-gains.json`, `data/schema/mythic-point-gains.schema.json`
- Modify: `scripts/mythic-points.mjs` (`evaluateGain`, `handleOutcomeMessage`), `scripts/module.mjs` (register the `createChatMessage` listener, GM client)
- Test: `tests/mythic-point-gains.test.mjs` (new)

**Interfaces:**
- `loadGainTable(raw) -> entries` (validates), `evaluateGain({ actor, message, table, now }) -> { slug, amount } | null`, `handleOutcomeMessage(message, deps) -> Promise<void>` (never throws).

- [x] **Step 1: Write failing tests**: a first critical failure of the day grants 1 point (clamped at max), a second the same day does not (window flag), the window clears via the rest flag; a different slug or a non-matching degree or `kind` is ignored; an actor without the feat is ignored; a malformed table entry is rejected; the hook never throws; the seeded table validates against the schema.
- [x] **Step 2: Run** `npx vitest run tests/mythic-point-gains.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (verify the seed entry's text against the system feats pack first).
- [x] **Step 4: Run** `npx vitest run tests/mythic*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts data tests
git commit -m "#1117: table-driven mythic point gain triggers"
```

---

### Task 5: Daily refill and AI history

**Files:**
- Modify: `scripts/dungeon-scene.mjs` (`restPartyForTheNight` calls `refillMythicPoints`), `scripts/mythic-points.mjs` (`refillMythicPoints`, `callingStartValue`), the AI history record builder and formatters (`scripts/ai-history-pages.mjs`, `scripts/ui/ai-action-log-view.mjs`, the action-record site in `dungeon-combat.mjs`)
- Test: `tests/mythic-refill.test.mjs` (new), `tests/ai-history*.test.mjs` (extend), `tests/dungeon-scene*.test.mjs` (extend for the rest path)

**Interfaces:**
- `callingStartValue(actor) -> { value, source: "calling" | "max" }`, `refillMythicPoints(actors, deps) -> Promise<{ refilled, notes }>`.

- [x] **Step 1: Write failing tests**: refill restores to the calling's start value when readable, else to `max` with a GM note; clears the gain-window flags; leaves non-mythic actors alone; not run when `restForTheNight` rejects; AI-history record fields `{ mythicSpent, mythicBefore, mythicAfter }` and the formatter clause "(spent N mythic points, M left)"; public pages unchanged for records without points; **regression**: existing rest tests.
- [x] **Step 2: Run** `npx vitest run tests/mythic-refill.test.mjs tests/ai-history*.test.mjs tests/dungeon-scene*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (run the calling-data discovery).
- [x] **Step 4: Run** `npx vitest run tests/mythic*.test.mjs tests/ai-history*.test.mjs tests/dungeon-scene*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1117: refill mythic points on rest and record spends in the AI history"
```

---

### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [x] **Step 1:** Run the `update-architecture-docs` skill (new `mythic-points.mjs`, data table, and the changed imports); add one sentence on mythic point tracking to the feat-action paragraph.
- [x] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1117: docs and version for mythic point tracking"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). An AI mythic character spends points on an allowlisted mythic feat at two spend levels (sheet and chat show the counts), rerolls a failed save with Rewrite Fate, gains a point from a trigger, and refills after the party rests.

## Self-review

- Spec coverage: counter helpers (Task 1); audit, allowlist metadata, relaxed gate, spend-level vocabulary, spend-before-effect/refund (Task 2); Rewrite Fate (Task 3); gain triggers (Task 4); daily refill and AI history (Task 5); error handling in every task.
- Deviations (planning-time): the allowlist stays **empty until the owner approves slugs** from the audit (explicit checkpoint in Task 2; the machinery ships tested with fixture slugs); the seeded gain table holds at most one entry, verified against the system text; Rewrite Fate extends `rerollDeciderFor` rather than adding a second wrapper.
- Names consistent: `mythic-points.mjs`, `mythicPoints`, `canSpendMythic`, `spendMythic`, `gainMythic`, `isMythicCharacter`, `parseMythicSpend`, `mythicSpendLevels`, `mythicCost`, `extraSpend`, `rewriteFateEligible`, `decideRewriteFate`, `commitRewriteFate`, `loadGainTable`, `evaluateGain`, `handleOutcomeMessage`, `callingStartValue`, `refillMythicPoints`, `mythicGainUsed`, `mythicSpent/mythicBefore/mythicAfter`.

## Implementation notes (deviations)

- Owner checkpoint: the point-spending feat allowlist (`MYTHIC_FEAT_META`) ships EMPTY; machinery is tested with fixture slugs only. Ranked audit rows were delivered out of band.
- Daily refill restores to the pool maximum (pf2e stores no per-calling start value; the GM Screen journal says "3 at the start of a session, 3 maximum").
- Rewrite Fate runs through the #1035 held-roll path (roll twice, new roll wins), not the system's `rerollFromMessage`.
- Needs live verification: second roll honours the mutated proficiency modifier; damaging-save roll options; DamageDice extra-die effect uses the weapon die; real AI roll contexts; reroll vs hero-point interaction for the Avenger gain; `agentControlled` gating.
