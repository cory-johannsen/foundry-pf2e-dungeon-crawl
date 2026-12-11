# Triggered Frenzies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI NPCs with Blood Frenzy (Sea Devils, Bunyips) or Poison Frenzy (Poison Eater) are offered the frenzy, as a free action that keeps their reaction, when their trigger damage happens, and choose whether to take it.

**Architecture:** Five entries added to #1668's reviewed rage table (`data/npc-rage-abilities.json`, marked `triggered: true` so they are never offered as ordinary self actions). A new `frenzy` reaction row in `scripts/npc-reactions.mjs` on #1699's `ownDamageDealt` trigger, flagged `free: true` (#1699: no reaction spent) and `decision: true` (new: always a hybrid decision, fallback decline). Starting the frenzy reuses #1668's rage start code factored into `startRage`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-triggered-frenzies-design.md` (#1669; tracker #1584)

**Depends on:** #1668 (`docs/superpowers/plans/2026-12-10-npc-rage-frenzy-family.md`: `npc-rage.mjs`, the table, the marker, `endRage`) and #1699 (`docs/superpowers/plans/2026-12-10-trigger-abilities-reaction-framework.md`: `ownDamageDealt`, `emitOwnEvent`, `collectOwnEventOptions`, `noteDamageSource`, the `free` flag), both planned and not yet merged. The worker starts only after both have merged; the dispatcher holds this ticket until then.

## Global Constraints

- Entries (hand-entered, one per distinct item text, each pinned by `descriptionHash`, `triggered: true`, cost 0 (free action), `durationSeconds: 60`; every number from the item's own text, cross-checked against the item's rule elements where both carry it, a mismatch failing the test):
  - Sea Devil Baron, the Saboteur and Baron Utomo (levels 5-6): +1 status to attack rolls and +4 status to damage rolls with claws and jaws, 15 temporary HP, –2 status to AC, can't voluntarily stop, Fatigued after.
  - Sea Devil Invader, Brute, Impaler and Baron Utomo (levels 3-4): the same with 11 temporary HP.
  - Sea Devil Scout: the same with 7 temporary HP.
  - Bunyip and Saddleback Bunyip: +4 status to damage rolls with its jaws, no attack bonus, 8 temporary HP, –2 penalty to AC, no "can't voluntarily stop" and no "Fatigued after" in its text, so `noVoluntaryStop: false` and `fatiguedAfter: false`.
  - Poison Eater: +1 status to attack rolls and +4 status to damage rolls with melee Strikes, 20 temporary HP, –2 status to AC, can't voluntarily end, Fatigued after.
- Trigger: Blood Frenzy fires when a damage instance the creature dealt to a living creature carries the `bleed` damage type (the damage-source note's `damageTypes`, #1699); Poison Frenzy fires on any damage the creature dealt while the roll option `consume-poison` is on (`actor.rollOptions.all["consume-poison"] === true`, the check `rollOptionIsOn` in `npc-prose-toggle.mjs` makes). Requirement: the creature is not Fatigued and has no live `module-rage` marker (a frenzy in progress).
- Decision, not automatic: the AI is offered "Use <name>" and "Decline" described with its costs and benefits (–2 AC, can't stop where the text says so, Fatigued after where it says so; the damage, attack bonus and temporary HP). Any timeout, error, missing service or unknown answer declines.
- Free action: does not spend the creature's reaction (#1699's `free: true`).
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (rows in an existing table and registry, one small change in `decideReaction`). Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Persistent bleed is not attributed (decided: direct bleed only).** The damage-source note #1699 adds (`noteDamageSource(targetActorId, { attackerCombatantId, damageTypes, kind })`) is written by the executors that make a Strike, spell or ability damage; a persistent-bleed tick is applied by the system at the victim's turn end with no attacker in scope, and nothing else in the module records which creature caused a persistent condition. So Blood Frenzy fires on bleed damage dealt directly (a Strike or ability whose damage includes the `bleed` type), not on a tick of persistent bleed the creature caused earlier. This is noted in the entry's `reviewer`, in the code comment and on the ticket. A persistent-bleed rider's own initial hit (a Strike with bleed in its damage rolls) does fire it.
- **Today a single reaction option is decided by its policy alone.** `decideReaction` (`npc-reactions.mjs:~830`) returns `{ choice: policy ? only : null, source: "policy" }` when exactly one option is present and calls the agent service only for two or more; the "Decline" candidate exists only in that second branch. A frenzy must be a real model decision even though it is alone, and its timeout fallback must be "decline", but `fallbackReaction` picks the highest-priority option whose policy says yes, which would pick the frenzy. The plan therefore adds `decision: true` to the def: `decideReaction` takes the model branch for a `decision` def even with one option, and `fallbackReaction` skips `decision` defs (so every fallback path — timeout, error, no `requestDecision`, an unknown answer — declines). Rows without the flag behave exactly as before. The timeout default stays `REACTION_DECISION_TIMEOUT_MS` (5000). The player-controlled branch (`requestPlayerDecision`) is untouched: a party character never has this ability.
- **Candidate text.** `decideReaction` takes `describe(option)` for each candidate summary (`describe ? describe(o) : "Use <label>"`); the frenzy passes `describeFrenzy(entry)`, a pure function in `npc-rage.mjs` that states the benefits and costs from the entry's own fields, like the other rage entries' summaries.
- **Starting the frenzy reuses #1668.** #1668's Task 3 starts a rage inside `executeNpcSelfCandidate`; if it did not already factor that into a function, this plan's Task 2 does it as a behaviour-preserving refactor: `startRage(combat, combatant, item, entry): Promise<{ performed, record? }>` (temp HP by the max rule, marker through `createTimedEffectFromRules`, the recorded grant). `endRage`, the fatigue-after rider, the can't-voluntarily-stop rule (no Dismiss entry) and the end conditions are #1668's and are not re-implemented; `endsWhen` for these entries is `["duration", "unconscious", "combatEnd"]` (the 1-minute duration only; the texts have no "no perceived enemies" end).
- **The item's own rules.** The Bunyip's item carries `selfEffect: Effect: Blood Frenzy` (`Compendium.pf2e.bestiary-effects.Item.ScZ8tlV5zS0Jwnqn`); the sea devils' do not link one in their own text (they share that effect UUID elsewhere); Poison Eater links `Effect: Poison Frenzy` (`u2z1BgpZsxl7Zc2z`). The module uses #1668's own `module-rage` marker built from the table numbers (never the compendium effect, so the item's `self:effect` rules cannot fire twice); the cross-check compares the table to the compendium effect's rules.
- **Not in the self-ability list.** The five items are free actions with a Trigger; `rageCandidate` (#1668's offering) skips entries with `triggered: true`, so they only ever appear through the reaction.

## Review Focus

- Blood Frenzy: offered after the creature's Strike or ability dealt bleed damage to a living creature; not after fire or slashing-only damage, not when the target is a construct or undead (non-living), not for a tick of persistent bleed (documented gap), not while Fatigued or already frenzied.
- Poison Frenzy: offered after any damage dealt while `consume-poison` is on, not when it is off.
- An accept starts exactly one frenzy: marker with the entry's numbers, temp HP by the max rule (a larger existing value kept), 60 s; a decline, timeout, error or no agent service leaves nothing changed and the reaction available; the decision candidates are exactly "Use" and "Decline" with the costs and benefits in the use summary.
- The frenzy ends after 60 s, on unconscious and at combat end through `endRage`; it leaves Fatigued for the four entries whose text says so and not for the Bunyip; a creature in a frenzy that is not allowed to stop has no Dismiss entry and the Bunyip's has one.
- The free action does not spend the reaction: after taking the frenzy the creature can still react (Reactive Strike) that round.
- A creature with the frenzy and a second damage instance the same turn is not offered it twice (it is frenzied already); `decision` rows added no behaviour change to existing single-option reactions (their policy still decides).
- A changed description disables its entry (hash pin); the audit test fails for an unreviewed variant.

---

### Task 1: The decision flag in `decideReaction`

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`decideReaction`, `fallbackReaction`)
- Test: `tests/npc-reactions-decision.test.mjs` (new; existing `tests/npc-reactions*.test.mjs` stay green)

**Interfaces:**
- Produces: a def may carry `decision: true`. `decideReaction` with exactly one option whose def has `decision: true` goes through the model branch (candidates = that option plus `decline`); `fallbackReaction(options)` ignores options whose def has `decision: true`. Everything else is unchanged.

- [ ] **Step 1: Write failing tests:** a single `decision` option with a `requestDecision` returning its candidate id is chosen (`source: "model"`); returning `decline` declines; a timeout (a never-settling promise with a small `timeoutMs`), a rejection, a null answer, an unknown id and no `requestDecision` all give `choice: null` (`source: "fallback"`); a single option without the flag and a policy of `always` is still chosen by policy with no service call; two options where only one is a `decision` def still fall back to the other.
- [ ] **Step 2: Run** `npx vitest run tests/npc-reactions-decision.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two changes at the places named in the findings.
- [ ] **Step 4: Run** `npx vitest run tests/npc-reactions-decision.test.mjs tests/npc-reactions*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1669: decision-flagged reactions decline on fallback`.

### Task 2: Table entries and `startRage`

**Files:**
- Modify: `data/npc-rage-abilities.json` (five entries), `scripts/npc-rage.mjs` (`describeFrenzy`, the validator accepts `triggered: true`), `scripts/dungeon-combat.mjs` (factor `startRage` out of #1668's start code if it is not already a function; `rageCandidate` skips `triggered` entries), `tests/fixtures/npc-rage-slice.json` (the five items with their real `system.rules`, taken from the installed pf2e packs as #1668's Task 2 does)
- Test: `tests/npc-rage-triggered-table.test.mjs` (new), `tests/npc-rage-offer.test.mjs` (existing stays green)

**Interfaces:**
- Entry additions: `triggered: true`, `trigger: { kind: "ownDamageDealt", damageType?: "bleed", requiresRollOption?: "consume-poison", targetLiving?: true }`.
- Produces: `describeFrenzy(entry): string` (for example "Blood Frenzy: +1 attack and +4 damage with claws and jaws, 11 temporary HP for 1 minute; costs –2 AC, you cannot stop it, and you are Fatigued after"; built only from the entry's fields), `startRage(combat, combatant, item, entry): Promise<{ performed: boolean, record?: object }>`.

- [ ] **Step 1: Write failing tests:** each real item in the slice matches exactly its own entry and a one-word change matches none; each entry's numbers (temp HP 15 / 11 / 7 / 8 / 20, the bonuses, –2 AC, the limbs, `fatiguedAfter` and `noVoluntaryStop` per text) equal the item's text and the cross-check against the rules passes; the validator accepts `triggered`; `rageCandidate` returns null for a triggered entry; `describeFrenzy` mentions every cost and benefit the entry carries and nothing it does not (the Bunyip's mentions neither "cannot stop" nor "Fatigued"); `startRage` creates the marker and grants temp HP exactly as #1668's start did (the existing offer tests prove no regression).
- [ ] **Step 2: Run** `npx vitest run tests/npc-rage-triggered-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Enter the numbers by reading each item text from the slice; read the compendium `Effect: Blood Frenzy` and `Effect: Poison Frenzy` rules and record in each `reviewer` what they carry versus the text.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-rage*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1669: triggered frenzy table entries`.

### Task 3: The reaction row, offering and execution

**Files:**
- Modify: `scripts/npc-reactions.mjs` (a `frenzy` def: `id: "frenzy"`, `match: /^(Blood Frenzy|Poison Frenzy)\b/i`, `triggers: ["ownDamageDealt"]`, `kind: "frenzy"`, `priority: 5`, `policy: always`, `free: true`, `decision: true`), `scripts/dungeon-combat.mjs` (the `collectOwnEventOptions` branch for `kind: "frenzy"` and its executor)
- Test: `tests/dungeon-combat-frenzy-reaction.test.mjs` (new)

**Interfaces:**
- Consumes: #1699's `collectOwnEventOptions(combat, reactor, trigger, ctx)` with `ctx = { target, damageTypes, damaged, ... }`, `emitOwnEvent`; Task 1's flag; Task 2's entries, `describeFrenzy`, `startRage`.
- Produces: for a `frenzy` def the collector adds an option only when `rageEntryFor(item, table)` is a `triggered` entry, the entry's `trigger` matches the event (bleed type and a living target, or the roll option on), the reactor is not Fatigued and has no live `module-rage` marker and the frenzy is not on cooldown; its `ctx` carries `entry`; the executor re-checks those facts and runs `startRage`, returning `{ performed, text, tone }`; the resolver passes `describe: (o) => describeFrenzy(o.ctx.entry)` to `decideReaction`.

- [ ] **Step 1: Write failing tests** (stub combat as `dungeon-combat-own-event-reactions.test.mjs` from #1699 does): every Review Focus offer and not-offer case for both abilities; accept starts one frenzy and the reaction stays unused; decline, timeout and no service start nothing; the candidate summaries; a second damage instance after the frenzy started offers nothing.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-frenzy-reaction.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the def, the collector branch and the executor; the ticket gets a comment recording the persistent-bleed limitation.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-own-event-reactions.test.mjs tests/npc-rage*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1669: offer triggered frenzies as a free decision`.

### Task 4: Audit and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (the five rows leave `#1669`'s ticket list and classify handled elsewhere through #1668's `rage` parser extended with `triggered` entries), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the five rows (Blood Frenzy x4 texts, Poison Frenzy) classify `handledElsewhere`; #1584 stays the tracker.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edit; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and review the diff (only these rows move). Fetch `origin/main` and bump `module.json` past the highest version there. No architecture change expected; run the `update-architecture-docs` check anyway and apply its diff if it reports one.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests above).
- [ ] **Step 5: Commit** `#1669: audit rows and version bump`. Open the PR with "Refs #1669, stays open"; after merge the ticket moves to `verification` for a live playtest of a Sea Devil drawing blood and being offered the frenzy.
