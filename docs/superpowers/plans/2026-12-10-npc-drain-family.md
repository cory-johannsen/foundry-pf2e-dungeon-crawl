# NPC Drain Family Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs use Drink Blood (28 texts), Drink Essence (9) and Slurp Blood (2): drain a held or helpless victim, heal themselves with the excess as temporary HP, and kill a victim at Drained 5.

**Architecture:** A reviewed table `data/npc-drain-abilities.json` (pinned per item by `descriptionHash`) and a new module `scripts/npc-drain.mjs` with a pure part (validation, matching, the drain state machine, the heal split) and one executor. A `drainTargetInReach` requirement predicate gates the offer; `computeNpcSelfEntries` / `executeNpcSelfCandidate` in `scripts/dungeon-combat.mjs` carry the `drain` family beside `swallowWhole`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-drain-family-design.md` (#1684; tracker #1586; overlaps #1587)

## Global Constraints

- Targets: an opponent within the user's reach (footprint-aware, as `swallowCandidate` does) that satisfies the entry's `targetRule`. Willing creatures are not targeted (an AI NPC does not drain a willing victim). Never an ally, never itself.
- The check: `rollSkillAgainstDc(actor, "athletics", victimFortitudeDc)` (`dungeon-combat.mjs:21771`). Failure or critical failure applies nothing and the action is spent. Per `checkRule`: `grabbedOnly` (check only when the victim is Grabbed; other legal conditions are automatic), `always` (check regardless), `unlessGrabbed` (Asanbosam: automatic when Grabbed, check otherwise).
- First drain: the victim gets the entry's condition at its starting value (Drained 1 or 2; Drink Essence Drained 1 and Stupefied 1, in the text's own values); the user regains the entry's amount (`fixed`, or `percentMax` for Ezio Gaeta's 10% of maximum HP) through the heal path, the excess over max HP becomes temporary HP and never lowers existing temporary HP.
- Repeat: a victim already holding the condition gives no healing and its value rises by 1 (Drink Essence raises whichever of Drained and Stupefied is lower, Drained on a tie). A victim at Drained 5 dies (a character through the module's death path, an NPC defeated).
- Slurp Blood (`kind: "damage"`): piercing damage `(1d6+1)` or `(1d8+3)` to the victim, then the user heals 3 or 4 HP the same way (no condition).
- A text with any other user benefit is left out and listed (completeness rule): Vikandian's panache is such a benefit. Victim-side recovery paragraphs (drained drops 1 a week, Blood Transfusion) do not block an entry.
- Calls kept from the spec: the Blood Hag's 1-hour temp HP lasts until used or the encounter ends; a failed check spends the action.
- Drain Thoughts, the save-and-damage rows (Suck Innards, Drain Blood, Blood Drain and the others) and Drain Qi stay unmodeled and listed against their follow-up ticket (a comment on #1684 names what to file).
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-drain.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Drain Qi is unmodelable: decided.** Spec section 7 asks whether spell data can identify qi spells. It cannot: no spell in the pf2e 8.7.2 packs carries a `qi` or `ki` trait (checked across `spells/**`), and the text says "ki spells" (an unrelated spelling of the same idea). Drain Qi (3 rows) stays unmodeled and listed; no prompt is built.
- **The 39 texts are four shapes, not one.** Counting the slice: (A) the standard text, requirement "a Grabbed, Paralyzed, Restrained, Unconscious or willing creature is within reach", check only when Grabbed: Drink Blood 17, Drink Essence 9, Slurp Blood 2; the Asanbosam text is (A') the same targets with the check polarity reversed (automatic when Grabbed, a check otherwise); (B) "a bleeding creature is within reach" with a check always (the Dancing Lady, Baobhan Sith; 2); (D) "your last action was a successful fangs Strike" with the check always against that Strike's target (Vrykolakas, Nosferatu; 7). The table's `targetRule` is `helpless` (A/A'), `bleeding` (B) or `lastFangsStrike` (D) and `checkRule` is per the constraints, so all four are table entries and none is skipped. This is wider than the spec's "the attack is an Athletics check if the victim is Grabbed" and is reported to the specifier.
- **Variant D reads the last action.** `getAgentTurnState(combat, id).lastAction` plus `lastActionSatisfies(last, [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: "fangs" }])` (`npc-strike-shapes.mjs:223`, used the same way at `dungeon-combat.mjs:17826`); the target is `lastAction.strike.targetId`, which must still be alive and in reach.
- **Existing machinery used:** `swallowCandidate`/`applyNpcSwallowWhole` (`dungeon-combat.mjs:15660`) as the shape to copy (re-resolve live, check, usage card, outcome object); `currentGrabTarget` for the Grabbed test; condition application with reactions (`applyConditionWithReactions`, `dungeon-combat.mjs:12000s`, as the #979 executor uses it) for Drained/Stupefied; `applyNpcSelfHeal` (`:21680`) for healing; the kill: reuse `deps.killTarget` from #1666's plan if merged, otherwise the worker applies the module's existing death path for a character and the defeat path (`applyDefeatIfReducedToZero`, `:12031`) for an NPC.
- **Heal split.** `applyNpcSelfHeal` heals through `applyDamage(-total)`, which caps at max HP; the temp HP is computed by the pure `splitHeal(current, max, amount, existingTemp)` returning `{ heal, temp }` (`temp = max(existingTemp, max(0, current + amount - max))`), and the executor writes `system.attributes.hp.temp` the way `dungeon-combat.mjs:18736` does.

## Review Focus

- A free creature, one out of reach, a friendly one, a willing one: not offered. Each of Grabbed, Paralyzed, Restrained, Unconscious: offered; a bleeding creature (B) offered only for the bleeding texts; variant D offered only after a hit with the fangs Strike and only against that Strike's target.
- Grabbed victim, check fails: nothing applied, action spent; Paralyzed (A): no check. B and D: the check always happens. The Asanbosam text: automatic when Grabbed, a check otherwise.
- First drain: right starting values, heal amount (fixed and 10% of max for Ezio Gaeta), excess as temp HP; an actor with larger existing temp HP keeps it. Repeat: no healing, value +1; Drink Essence raises the lower of Drained and Stupefied (Drained on a tie). Drained 5: a character dies, an NPC is defeated.
- Slurp Blood damages then heals; a victim killed by the damage still heals the user.
- User at full HP: the entire heal is temp HP; the victim defeated mid-ability stops cleanly.
- Panache text (Vikandian) is not served and is listed; a changed description disables its entry; a new unreviewed variant fails the audit test.

---

### Task 1: Pure module

**Files:**
- Create: `scripts/npc-drain.mjs`, `data/schema/npc-drain-abilities.schema.json` (copy the shape of `data/schema/npc-swallow-whole.schema.json`)
- Test: `tests/npc-drain.test.mjs`

**Interfaces:**
- Entry: `{ key, ability: "drinkBlood" | "drinkEssence" | "slurpBlood", name, descriptionHash, targetRule: "helpless" | "bleeding" | "lastFangsStrike", checkRule: "grabbedOnly" | "always" | "unlessGrabbed", kind: "condition" | "damage", conditions: Array<{ slug: "drained" | "stupefied", start: number }>, damage: { formula, type } | null, heal: { shape: "fixed", amount } | { shape: "percentMax", percent }, reviewer }`.
- Produces:
  - `validateDrainTable(raw): { entries, problems }`, `loadDrainTable()`, `getDrainTable()`, `setDrainTable(entries)`, `drainEntryFor(item, table): entry | null`.
  - `drainStep(entry, victimValues: { drained, stupefied }): { kind: "first" | "repeat" | "kill", set: { drained?, stupefied? }, heals: boolean }` (pure: first gives the starting values and heals; repeat raises one value by 1 (Essence: the lesser, Drained on a tie) and does not heal; any value that would reach 5 gives `kill`).
  - `drainHealAmount(entry, actor): number | null` (`percentMax` floors; null when the max HP is unreadable); `splitHeal(current, max, amount, existingTemp): { heal, temp }`.
  - `drainCheckNeeded(entry, victimGrabbed): boolean`.

- [x] **Step 1: Write failing tests:** `drainStep` for first, repeat (Blood: +1; Essence: lesser value, tie to Drained), kill at 5, and Essence where Stupefied is lower; `splitHeal` with room, with excess, with larger existing temp; `drainHealAmount` fixed and percentMax floored; `drainCheckNeeded` for each `checkRule`; the validator rejects a missing hash, an unknown rule, a condition entry without conditions and a damage entry without damage.
- [x] **Step 2: Run** `npx vitest run tests/npc-drain.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the pure module (no Foundry imports).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1684: drain module`.

### Task 2: The table, the slice and the cross-check

**Files:**
- Create: `data/npc-drain-abilities.json`, `tests/fixtures/npc-drain-slice.json` (every Drink Blood, Drink Essence and Slurp Blood item from the pf2e packs, with its `system.description`)
- Test: `tests/npc-drain-table.test.mjs` (new)

**Interfaces:**
- One entry per distinct text (the four shapes in the findings; many creatures share a text, so a text matches by hash and an entry may list its creatures in `reviewer`). Amounts are entered by hand from each text and cross-checked against the item's `@Damage[N[healing]]` (and the condition value from the `Drained N` link text) by the test. Left out and listed with the missing requirement: Vikandian's panache, Drain Qi, Drain Thoughts.

- [x] **Step 1: Write failing tests:** every slice item matches exactly one entry or is on the listed-out list with a reason; a one-word text change does not match; the healing amount and starting values equal what the item text states; the Asanbosam, Dancing Lady, Vrykolakas and Ezio Gaeta (percentMax) entries have their own rules; the three left-out abilities have no entry.
- [x] **Step 2: Run** `npx vitest run tests/npc-drain-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement:** build the slice from the pack JSON, then enter the table.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1684: reviewed drain table`.

### Task 3: Predicate, offer and executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`computeNpcSelfEntries` drain branch beside swallow; `executeNpcSelfCandidate`; a private `drainCandidates(combat, combatant, item)` and `applyNpcDrain`), `scripts/npc-self-parse.mjs` / `npcSelfRequirementHolds` (`dungeon-combat.mjs:8171`: the `drainTargetInReach` predicate for the table path), `scripts/npc-drain.mjs`
- Test: `tests/npc-drain-offer.test.mjs`, `tests/npc-drain-execute.test.mjs` (new)

**Interfaces:**
- `drainCandidates(combat, combatant, item): Array<{ target, grabbed }>`: empty unless the table has an entry for `item`; targets per `targetRule` (`helpless`: Grabbed/Paralyzed/Restrained/Unconscious opponent in reach, not willing; `bleeding`: opponent in reach holding persistent bleed or the bleeding condition marker the module already uses; `lastFangsStrike`: the last action's target), sorted most wounded first, one self entry per target (`family: "drain"`, cost 1).
- `applyNpcDrain(combat, combatant, item, descriptor, candidate)`: re-resolve the target live; check per `checkRule`; post the usage card; on success run `drainStep`, apply conditions, heal and temp HP (condition entries) or roll damage then heal (damage entries), kill on `kill`; returns the standard outcome object (`performed`, `text`, `tone`, `target`); an applied-condition failure leaves the heal off and returns a GM line.

- [ ] **Step 1: Write failing tests:** the Review Focus offer and execution cases (each targetRule, each checkRule, first/repeat/kill, temp HP rule, Slurp Blood, a target that vanished or was freed between offer and execution refuses with nothing spent).
- [ ] **Step 2: Run** `npx vitest run tests/npc-drain-offer.test.mjs tests/npc-drain-execute.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the branches, copying the `swallowWhole` shape.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1684: NPCs drain their victims`.

### Task 4: Audit, architecture, release

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`), `tests/npc-self-parse-coverage.test.mjs`, `docs/architecture.md`, `module.json`

- [ ] **Step 1: Write failing test:** the coverage ratchet expects the drink-shape rows modeled, Vikandian, Drain Qi and Drain Thoughts listed unmodeled with their reasons, and the save-and-damage rows still listed against the follow-up.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Regenerate the audit; comment on #1684 and #1586 naming the follow-up to file (the save-and-damage rows) and that Drain Qi is unmodelable (no qi or ki spell trait in the data).
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs` (new `npc-drain.mjs` imported by `dungeon-combat.mjs`); fetch `origin/main`; bump `module.json` (minor: about 39 rows, a new family); commit `#1684: NPC drain family (vX.Y.0)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1684`, `Refs #1586` and `Refs #1587`, no closing keyword. No reload or restart needed. Live check by the verifier: a vampire with a Paralyzed (or Grabbed) PC in reach drinks (Drained 2, heals, excess temp HP), drinks again (Drained 3, no heal), and the AI offers it only against a legal victim.
