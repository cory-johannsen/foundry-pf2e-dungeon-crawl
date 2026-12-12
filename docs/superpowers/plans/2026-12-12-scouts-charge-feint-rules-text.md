# Scout's Charge: Feint matches the rules text Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scout's Charge's Feint applies the real Feint outcomes: the success Off-Guard is against the Scout's next melee attack this turn, both successes are off-guard only against the Scout's melee attacks, and a critical failure makes the Scout off-guard against the target's melee attacks until the end of the Scout's next turn.

**Architecture:** The `skillCheck` step gains an `offGuardAgainst` block (per degree) that replaces `onSuccess`/`onCriticalSuccess` conditions for Feint. A pure builder makes a timed effect item whose single rule is a -2 circumstance `ac` FlatModifier predicated on the effect's origin and on a melee attack. The executor creates it on the target (successes) or the Scout (critical failure). The success effect is removed after the sequence's own Strike.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-scouts-charge-feint-rules-text-design.md` (Refs #1860, stays open).

## Global Constraints

- PF2e rules as written (CLAUDE.md). Feint text, pf2e 8.7.2 `actions/skill/feint.json`:
  - Critical Success: off-guard "against melee attacks that you attempt against it until the end of your next turn."
  - Success: off-guard "against the next melee attack that you attempt against it before the end of your current turn."
  - Critical Failure: "You are off-guard against melee attacks the target attempts against you until the end of your next turn."
- Off-Guard is a -2 circumstance penalty to AC (the condition's own value).
- Unchanged: Stride, the Stealth alternate, the Strike step, the flourish limit, the reviewer record.
- Foundry 14 only. Runtime change: world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1860, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- A Scout's second melee attack after a plain-success Feint gets no Off-Guard (Task 2).
- An ally's melee attack, and a ranged attack by the Scout, never benefit (Task 2: the predicate).
- Success effect with no Strike (the Strike step fails to start): it still ends with the turn (Task 2: duration `turn-end`, 0 rounds).
- Critical failure: the target's melee attacks against the Scout benefit, a third party's do not, and it ends after the Scout's next turn (Task 2).
- An immune target (`immuneTo`) and a defeated or gone target must not get or throw on the effect (Task 2).
- Distracting Spellstrike reuses this Feint step (`spellstrikeFeint`, `dungeon-combat.mjs:~28339`); it must still work and its Strike also ends the success effect (Task 2).

## Planner findings

- The Feint outcome text lives in the system action item (`actions/skill/feint.json`, id `QNAVeNKtHA0EUw4X`), not in the Scout's Charge feat, and `findFeatActionOverride` pins only the feat's own text synchronously (`feat-action-overrides.mjs:~190`). The spec's "verifiedText extended" is met by pinning the three Feint outcome sentences in a golden test fixture that reads the 8.7.2 pack when `PF2E_SYSTEM_PACKS_DIR`/`~/pf2e-data` is present (skipped, not failed, otherwise), and by adding to the entry's own `verifiedText` the feat sentence that names the Feint. Flagged for the specifier: a runtime pin of a second item needs an async lookup that the sync gate cannot do.
- Dist. Spellstrike's Feint copies `SCOUTS_CHARGE_PARAMS.steps[1]` (`spellstrikeFeint`), so it inherits the new behaviour, which is the rule (Distracting Spellstrike says "Feint"). Its Strike is the next melee attack, so it ends the success effect the same way.
- `removeAfterRoll` cannot be used: it removes after a roll by the effect's owner, and the Off-Guard is the defender's AC. The module removes the success effect itself after the Strike (Task 2).
- Existing pattern to follow for an inline effect item: `applyRevealingLight` (`dungeon-combat.mjs:~5886`), `duration: { value, unit: "rounds", expiry: "turn-end", sustained: false }`. `value: 0` with `turn-end` is "end of the current turn" (`effect-pointed-question.json`); `value: 1` is the end of the next turn.
- The origin-tied predicate exists in the system for the defender's AC: `spell-effect-touch-of-the-void.json` uses `selector: "ac"` with `self:signature:{item|origin.signature}`; `effect-goading-feint.json` uses `target:signature:{item|origin.signature}` for the attacker's roll. For the defender's AC the attacker is `origin:`, so the rule is `origin:signature:{item|origin.signature}` (used for will/saves in `effect-air-of-authority.json`). Task 2 Step 1 is the gate that confirms it and the melee option.

---

### Task 1: The `offGuardAgainst` step field, the table entry and the audit

**Files:**
- Modify: `scripts/feat-action-sequences.mjs:128-144` (skillCheck validation), `:~220-275` (`summarizeSequence` text)
- Modify: `scripts/feat-action-overrides.mjs:23-45` (`SCOUTS_CHARGE_PARAMS` and its comment), `:117-123` (`verifiedText`)
- Modify: `tests/fixtures/sequence-fixture-entries.mjs` (the `SCOUTS_CHARGE_PARAMS` copy), `tests/fixtures/feat-action-override-audit.json`
- Test: `tests/feat-action-sequences.test.mjs`, `tests/feat-action-overrides.test.mjs:95-104`

**Interfaces:**
- Produces: a skillCheck step field `offGuardAgainst: { criticalSuccess?: Spec, success?: Spec, criticalFailure?: Spec }` where `Spec = { on: "target" | "actor", until: "actorNextTurnEnd" | "nextMeleeOrTurnEnd" }`. `validateSequence` accepts it on a `skillCheck`; `onSuccess` becomes optional when `offGuardAgainst` is present. `SCOUTS_CHARGE_PARAMS.steps[1]` becomes `{ ..., offGuardAgainst: { criticalSuccess: { on: "target", until: "actorNextTurnEnd" }, success: { on: "target", until: "nextMeleeOrTurnEnd" }, criticalFailure: { on: "actor", until: "actorNextTurnEnd" } } }` with no `onSuccess`/`onCriticalSuccess`, and no `onCriticalFailure.approximate`.

- [ ] **Step 1: Write the failing tests**
  - In `feat-action-sequences.test.mjs`: `offGuardAgainst` with all three degrees validates `ok`; an unknown degree key, `on: "ally"` and `until: "forever"` each fail with a message naming the field; a skillCheck with neither `onSuccess` nor `offGuardAgainst` still fails; `onCriticalFailure.approximate` together with an `offGuardAgainst.criticalFailure` fails (no double handling). `summarizeSequence(SCOUTS_CHARGE_PARAMS, "Goblin")` still equals `"Stride, Feint Goblin, Strike Goblin"` (the summary must not change; the fixture file carries the new params).
  - In `feat-action-overrides.test.mjs:95`: rename to "Scout's Charge: Feint follows the rules text" and assert the three `offGuardAgainst` specs above `toEqual`, `feint.onSuccess` and `feint.onCriticalSuccess` `toBeUndefined()`, `feint.onCriticalFailure` `toBeUndefined()`.
  - The audit golden: `scouts-charge` row's `approximate` stays `false` and `verifiedTextCount` rises by the number of pins added in Step 3.
- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run tests/feat-action-sequences.test.mjs tests/feat-action-overrides.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement.** Validator: add `"offGuardAgainst"` to the skillCheck `allowedKeys`; a helper `checkOffGuardAgainst(block, where)` (object; keys only from `DEGREES`'s `criticalSuccess|success|criticalFailure`; each spec `on ∈ {target, actor}`, `until ∈ {actorNextTurnEnd, nextMeleeOrTurnEnd}`; `nextMeleeOrTurnEnd` only valid for `success` and `on: "target"`); relax `checkConditions(step.onSuccess)` to run only when `onSuccess` is defined or `offGuardAgainst` is absent. Update `SCOUTS_CHARGE_PARAMS` and its comment to "matches the Feint rules text (#1860); no owner deviation remains". Add one `verifiedText` pin: the feat's own sentence containing "Feint against that opponent" is already there; add the Feint wording only in the fixture test (see Planner findings), not here.
- [ ] **Step 4: Regenerate the audit** with the repo's regenerate switch for this fixture (look in `tests/feat-action-overrides.test.mjs` for the `UPDATE_*` env it uses, same as `UPDATE_NPC_SELF_AUDIT=1`), and review that only the `scouts-charge` row (if anything) changed.
- [ ] **Step 5: Add the pack pin test** `tests/scouts-charge-feint-text.test.mjs`: reads `actions/skill/feint.json` from the pf2e packs dir (`process.env.PF2E_SYSTEM_PACKS_DIR` or `~/pf2e-data/packs/pf2e`); when absent, `it.skip` with a reason; asserts the description text (HTML stripped) contains each of the three outcome sentences quoted in Global Constraints, so a changed Feint text fails the test and prompts a re-review.
- [ ] **Step 6: Run to verify they pass.** `npx vitest run tests/feat-action-sequences.test.mjs tests/feat-action-overrides.test.mjs tests/scouts-charge-feint-text.test.mjs` PASS.
- [ ] **Step 7: Commit** `feat(#1860): skillCheck offGuardAgainst and Scout's Charge Feint params` (Refs #1860, stays open).

---

### Task 2: The conditional Off-Guard effect, the executor and the removal

**Files:**
- Create: `scripts/feint-off-guard-effect.mjs` (pure builder)
- Modify: `scripts/dungeon-combat.mjs` `sequenceStepExecutors` `skillCheck` (`:27711-27745`) and `strike` (`:27747`), and `executeSpellstrike` after its Strike (`:~28370+`)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/feint-off-guard-effect.test.mjs` (new), `tests/feat-action-overrides.test.mjs` (executor behaviour), `tests/dungeon-combat-spellstrike*.test.mjs` (the Spellstrike path)

**Interfaces:**
- Consumes: `step.offGuardAgainst` from Task 1; `applyRevealingLight`'s effect-item shape (`dungeon-combat.mjs:~5886`).
- Produces: `buildFeintOffGuardEffect({ spec, originActor, targetActor, sourceName, level }) -> object` (an effect item source): `type: "effect"`, `name: "Effect: Feint (off-guard)"`, `system.slug: "effect-feint-off-guard"`, `system.duration` is `{ value: 0, unit: "rounds", expiry: "turn-end", sustained: false }` for `nextMeleeOrTurnEnd` and `{ value: 1, ... }` for `actorNextTurnEnd`, `system.rules` is exactly one rule `{ key: "FlatModifier", selector: "ac", type: "circumstance", value: -2, slug: "feint-off-guard", predicate: <PREDICATE> }`, `system.context.origin.actor` is the actor whose melee attacks benefit, `flags[MODULE_ID].feintOffGuard: true`. And `endFeintOffGuard(actor)`: deletes this module's `feintOffGuard` effects whose `until` is `nextMeleeOrTurnEnd` (a flag `until` is stored on the item).

- [ ] **Step 1 (gate): confirm the predicate against 8.7.2.** Read the pf2e system code or pack rules (`~/pf2e-data/packs/pf2e`, and the installed system if present) for (a) that `origin:signature:{item|origin.signature}` is in the roll options of an attack made against the effect's bearer when the effect `context.origin.actor` is the attacker, and (b) the roll option that marks a melee attack (candidates `item:melee`, `melee`; grep AC rules such as `selector: "ac"` with a melee predicate). Record the verified predicate array in the builder's header comment. If (a) or (b) cannot be confirmed from the system, stop and message the planner/specifier; do not guess.
- [ ] **Step 2: Write the failing tests** (`tests/feint-off-guard-effect.test.mjs`): builder output for each of the three specs (duration, the single rule, the origin actor, `on` picks which actor is the bearer), no extra rules, `level` clamped to a number. Executor tests with the shared fixture (`tests/helpers/feat-execution-fixture.mjs`) and a stubbed effect creator: Success creates one effect on the target with the `nextMeleeOrTurnEnd` spec; Critical Success creates `actorNextTurnEnd` on the target; Critical Failure creates it on the actor with the target as origin and returns a text mentioning the backfire (the old GM note is gone); Failure creates nothing; an immune target (`immuneTo`) gets none and reports "immune"; creation throwing is caught and reported as "could not apply", never thrown; after the sequence's Strike step runs, the success effect is deleted (a second Strike finds none) and a critical-success effect is kept; a Strike that fails to start leaves the success effect (it ends with the turn). Spellstrike: `spellstrikeFeint` still returns `{ started, ... }` and `executeSpellstrike`'s Strike ends the success effect.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/feint-off-guard-effect.test.mjs tests/feat-action-overrides.test.mjs` FAIL.
- [ ] **Step 4: Implement** the builder in the new file; in the `skillCheck` executor, when `step.offGuardAgainst` exists, pick the spec by `outcome`, create the effect on `spec.on === "target" ? target : combatant` via the same effect-creation call `applyRevealingLight` uses (`createEmbeddedDocuments("Item", [source])`), keep the `immuneTo` check for target effects, and return the text (`Feint: success (off-guard against your next melee attack)`); drop the `onCriticalFailure.approximate` GM-note path for entries that use `offGuardAgainst`. In the `strike` executor and in `executeSpellstrike` after the Strike resolves, call `endFeintOffGuard(combatant.actor)`.
- [ ] **Step 5: Run to verify they pass, then the neighbours**
  Run: `npx vitest run tests/feint-off-guard-effect.test.mjs tests/feat-action-overrides.test.mjs tests/feat-action-sequences.test.mjs tests/dungeon-combat-spellstrike.test.mjs tests/scouts-charge-feint-text.test.mjs`
  Expected: PASS.
- [ ] **Step 6: Bump the version.** `git fetch`; take the next patch above `origin/main`'s `module.json` and any released tag, never reusing one; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 7: Commit** `fix(#1860): Scout's Charge Feint matches the rules text (v<version>)`. Open the PR, `--auto`, explicit `--subject/--body` with "Refs #1860, stays open", then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none expected; the new `scripts/feint-off-guard-effect.mjs` is imported only by `dungeon-combat.mjs`. Because a file is added, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI scout and an ally attack the same target after a Scout's Charge Feint success: only the Scout's Strike has Off-Guard; after a critical success every Scout melee attack up to the end of its next turn does, and the ally's never does.
- **Owner review points:** (1) Distracting Spellstrike inherits the corrected Feint; (2) the Feint outcome text is pinned by a pack-reading test, not at runtime.
