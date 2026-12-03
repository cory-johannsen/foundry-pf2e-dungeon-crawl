# Champion Reactions With an Enemy Choice or an Ally Rescue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI-controlled champion characters can use **Glimpse of Redemption**, **Iron Command** and **Liberating Step**, with the damaging enemy's Repent/Refuse/Kneel choice decided by a deterministic policy (AI enemies, and the fallback for everyone) or a two-button chat card (human-controlled enemies).

**Architecture:** The three reactions are new rows in `REACTION_DEFS` (`scripts/npc-reactions.mjs`) resolved at the *existing* #962 damage seam: `resolveAllyProtection(combat, attacker, target)` (awaited before the damage is applied at four module call sites and in `reaction-intercept.mjs`'s `applyDamage` wrapper). That seam's return grows from `{ resistance }` to `{ resistance, negate, after }`, applied by one new helper `applyDamageWithProtection` that replaces `applyDamageWithAllyResistance` at all five sites. A new pure `scripts/enemy-choice.mjs` holds the policy tables; the human-choice card reuses #1386's prompt registry and chat-card/click/socket relay. Liberating Step's grab/restrain trigger hooks `recordGrab` through a small observer registry.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e system API, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-character-champion-choice-reactions-design.md`

## Global Constraints

- RAW (compendium, `actions/class/champion/`): Glimpse of Redemption -- Repent: the ally is unharmed by the triggering damage; Refuse: ally resistance to all damage vs the triggering damage `2 + champion level` and, after the damage applies, the enemy is Enfeebled 2 until the end of its next turn; a mindless enemy or one unable to repent Refuses. Iron Command -- Kneel: drop Prone (free); Refuse: mental damage `1d6` (level 1-4), `2d6` (5-8), `3d6` (9-11), `4d6` (12-15), `5d6` (16-18), `6d6` (19+); either way the champion's Strikes against that enemy deal extra spirit damage 1 (2 at level 9+, 3 at level 16+) until the end of the champion's next turn. Liberating Step -- the ally is freed (resistance `2 + level` if the trigger was damage; a new save against one grabbing/restraining/immobilizing/paralyzing effect that allows a save, or Escape from one effect as a free action; then a free Step if the ally can move).
- Only `agentControlled` party **characters** react through these rows (#962's gate: `reactor.actor.type === "character"`, `isReactionActor`, not downed, reaction unused via `getReactionUsed`/`markReactionUsed`, enemy observed). Both champion and ally must be in the champion's aura: `championAuraFeet(actor)` (read from the Aura rule element, 15 ft default) vs `pf2eDistanceFeet`; an unreadable aura means the reaction is not offered.
- Resistances to the same damage do not stack: only the first damage-seam reaction that runs applies (existing #962 rule); Glimpse/Liberating Step compete in that same slot by `priority` (Glimpse 7, Retributive Strike 6, Flash of Grandeur 5, Liberating Step 4). Iron Command is a different trigger and does not compete for the slot.
- Resolution order interpretation (documented, not a house rule): Glimpse and Liberating Step resolve **before** the damage is applied (they change it); Iron Command resolves **after** the damage is applied (RAW: "an enemy damages you"; nothing about it changes the damage), via `protection.after`.
- A creature that cannot choose (`mindless` trait, or `unconscious`/`paralyzed`/`dead` condition) takes the second listed option (Refuse). Iron Command is silent on this; the module applies the same default and says so in a code comment.
- Policy constants live in one frozen table with a comment per constant: `ENEMY_CHOICE_SCORES = { glimpseEnfeeblePenalty: 6, ironCommandKneelPenalty: 5 }`; expected mental damage = `dice * 3.5`, halved if the enemy has mental resistance, `0` if immune to mental (use `actor.isImmuneTo?.("mental")` / resistance lookup the way the immunity check near line 2577 of `dungeon-combat.mjs` does).
- Human-controlled enemy: whispered card with two buttons through #1386's `createPromptRegistry` / `playerReactionRegistry`; owners via `livePlayerReactionOwners`; timeout from the existing `playerReactionTimeoutSeconds` setting (default 30 s); timeout, decline, cancel, no live owner, or GM-less mode (`isGmLessRunState`) => policy with `source: "policy"`. No new setting.
- Escape/save/Step failure still spends the reaction and is reported; a re-entrant reaction caused by damage a reaction dealt (Iron Command's mental damage) must not trigger another champion reaction (apply it with `actor.applyDamage` without `item`, which the #963 wrapper ignores).
- Reporting: each reaction posts one chat note through the existing `reactionGmNoteHtml(reactionDecisionNote(...))` path including `choice` and `source` (public line: "<enemy> refuses (auto)" / "repents").
- **Architecture impact:** new file `scripts/enemy-choice.mjs` (no imports); `dungeon-combat.mjs` imports it; `dungeon-strike-riders.mjs` gains an observer registry that `dungeon-combat.mjs` registers into (no new import edge from strike-riders). Run the `update-architecture-docs` skill in the same PR (Task 7).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.129.17 when this plan was written; recheck). Never reuse a number.
- PF2e rules are the source of truth; prefer the system's own implementation. Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Repent must negate the triggering damage even when the damage reaches the wrapper through the human `applyDamage` path (`reaction-intercept.mjs`) -- the original `applyDamage` is skipped, not called with zero (Task 4 test).
- Glimpse's Enfeebled 2 is applied only after a Refuse **and** only after the damage actually applied; if the damage call throws, no Enfeebled is applied and the reaction is still spent once (Task 4 test).
- A human-controlled enemy who never answers must not stall the combat past the timeout, and a combat deletion while the card is open cancels it (policy result, no throw) (Task 3 test).
- Liberating Step with nothing to free and nothing to step from must not burn the champion's reaction (its policy requires a freeable ally) (Task 6 test).
- Iron Command's mental-damage Refuse against an enemy immune to mental takes 0 and the policy never picks Refuse-for-damage-reasons then; the Extra Damage effect is created either way and expires at the end of the champion's next turn (Task 5 test).

---

### Task 1: `scripts/enemy-choice.mjs` -- pure policy and tables

**Files:**
- Create: `scripts/enemy-choice.mjs`
- Test: `tests/enemy-choice.test.mjs` (new)

**Interfaces:** (pure, no imports, no Foundry globals)
- `ENEMY_CHOICE_SCORES` (frozen, see Global Constraints).
- `unableToChoose(enemy) -> boolean`: `enemy` is a plain `{ traits: string[], conditions: string[] }` snapshot (the caller builds it); true when `traits` includes `"mindless"` or `conditions` includes any of `"unconscious"`, `"paralyzed"`, `"dead"`.
- `ironCommandDice(level) -> number` per the RAW table above (non-finite/<1 level -> 1); `ironCommandExtraSpiritDamage(level) -> 1|2|3` (>=16 -> 3, >=9 -> 2, else 1).
- `glimpseEnemyPolicy({ forfeitedDamage, unable }) -> "repent"|"refuse"`: `unable` -> `"refuse"`; else `"repent"` iff `forfeitedDamage < ENEMY_CHOICE_SCORES.glimpseEnfeeblePenalty`, else `"refuse"` (`forfeitedDamage` = the triggering damage capped by the ally's remaining HP, computed by the caller).
- `ironCommandEnemyPolicy({ level, mentalImmune, mentalResistant, unable }) -> "kneel"|"refuse"`: `unable` -> `"refuse"`; expected = `ironCommandDice(level) * 3.5` (halved if resistant, 0 if immune); `"kneel"` iff expected > `ENEMY_CHOICE_SCORES.ironCommandKneelPenalty`, else `"refuse"`.
- `chooseEnemyOutcomeByPolicy({ reaction, ...inputs }) -> { choice, source: "policy" }` dispatching on `reaction` (`"glimpse-of-redemption"` | `"iron-command"`).

- [x] **Step 1: Write failing tests** with exact values: `unableToChoose` for mindless trait, each of the three conditions, and a normal enemy; `ironCommandDice` for levels 1, 4, 5, 8, 9, 11, 12, 15, 16, 18, 19, 20 and junk; extra damage for 1, 8, 9, 15, 16, 20; Glimpse: damage 5 -> repent, 6 -> refuse (boundary), unable -> refuse; Iron Command: level 1 (3.5 expected) -> refuse (3.5 <= 5), level 5 (7) -> kneel, level 5 resistant (3.5) -> refuse, level 5 immune (0) -> refuse, level 19 -> kneel, unable -> refuse; `chooseEnemyOutcomeByPolicy` returns `{choice, source:"policy"}` for both reactions and throws nothing on an unknown reaction (returns `{ choice: "refuse", source: "policy" }`).
- [x] **Step 2: Run** `npx vitest run tests/enemy-choice.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** it. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/enemy-choice.mjs tests/enemy-choice.test.mjs
git commit -m "#1030: enemy-choice policy tables for champion choice reactions"
```

---

### Task 2: Registry rows and collector

**Files:**
- Modify: `scripts/npc-reactions.mjs` (`REACTION_DEFS`, after the Flash of Grandeur row ~line 192, plus any trigger-name validation list the file keeps), `scripts/dungeon-combat.mjs` (`collectAllyProtectionOptions` ~line 3752)
- Test: `tests/npc-reactions-champion-choice.test.mjs` (new; model it on the existing `#962` reaction tests -- find them with `grep -l "retributive-strike" tests/*.mjs`)

**Interfaces:**
- Produces three frozen rows in `REACTION_DEFS`:
  - `{ id: "glimpse-of-redemption", label: "Glimpse of Redemption", match: /^Glimpse of Redemption\b/i, triggers: ["enemyDamagesAlly"], kind: "allyProtectChoice", enemyChoice: "glimpse", priority: 7, policy: always }`
  - `{ id: "iron-command", label: "Iron Command", match: /^Iron Command\b/i, triggers: ["enemyDamagesSelf"], kind: "selfChoice", enemyChoice: "ironCommand", priority: 6, policy: always }`
  - `{ id: "liberating-step", label: "Liberating Step", match: /^Liberating Step\b/i, triggers: ["enemyDamagesAlly", "enemyGrabsAlly"], kind: "allyFree", priority: 4, policy: (ctx) => ctx.allyFreeable === true }`
- `collectAllyProtectionOptions(combat, attacker, target, opts)` changes: (a) the reactor loop no longer skips `reactor.id === target.id` outright -- the target itself is a candidate **only** for rows whose `def.triggers` include `"enemyDamagesSelf"`, and every other reactor only for rows with `"enemyDamagesAlly"` (rows are filtered per case); (b) for the self case the aura test is `allyInChampionAura(pf2eDistanceFeet(attacker.token, reactor.token, ...), championAuraFeet(reactor.actor))` (the *enemy* must be in the champion's aura); (c) every option's `ctx` gains `allyFreeable` (`true` when the damaged ally has any of `grabbed`, `restrained`, `immobilized`, `paralyzed` -- via `actorHasAnyCondition`) and `trigger` (`"damage"`). Existing Retributive Strike / Flash of Grandeur options are unchanged.
- Add `collectAllyGrabOptions(combat, grabber, target, opts)`: same gates, rows with `"enemyGrabsAlly"` only, `ctx.trigger = "grab"`, `ctx.allyFreeable = true`.

- [x] **Step 1: Write failing tests**: (a) `reactionItemsFor` finds the three rows for an actor with items named exactly as the compendium; (b) collector: a champion with Glimpse and an ally in aura -> one Glimpse option; ally out of aura -> none; champion defeated/downed/reaction used/not agent-controlled/NPC type -> none; (c) self-damage: champion damaged by an enemy within aura -> Iron Command option, enemy outside aura -> none, and Iron Command is *not* offered when an ally (not the champion) is damaged; (d) Liberating Step policy false while the ally has no grab/restrain/immobilized/paralyzed condition, true with one; (e) `collectAllyGrabOptions` offers only Liberating Step; (f) `priority` ordering: with Retributive Strike and Glimpse both present `resolveReactions` chooses Glimpse first.
- [x] **Step 2: Run** `npx vitest run tests/npc-reactions-champion-choice.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** it plus the existing #962 reaction tests (`npx vitest run tests/npc-reactions*.test.mjs tests/dungeon-combat-ally-protection*.test.mjs`; use the real file names found by grep). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-reactions.mjs scripts/dungeon-combat.mjs tests/npc-reactions-champion-choice.test.mjs
git commit -m "#1030: champion choice-reaction rows and collector"
```

---

### Task 3: The enemy-choice orchestrator (policy or human card)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (next to `requestPlayerReactionDecision`, ~line 3100), `lang/en.json`
- Test: `tests/dungeon-combat-enemy-choice.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; `playerReactionRegistry`, `livePlayerReactionOwners`, `playerReactionTimeoutMs`, `isGmLessRunState`.
- Produces: `chooseEnemyOutcome({ combat, reaction, reactor, enemy, ally = null, options, inputs }, deps = {}) -> Promise<{ choice: string, source: "policy"|"player" }>` where `reaction` is `"glimpse-of-redemption"|"iron-command"`, `options` is `[{ id, label }]` (`repent`/`refuse` or `kneel`/`refuse`), `inputs` are the policy inputs for Task 1 (`forfeitedDamage`, `level`, `mentalImmune`, `mentalResistant`, built by the caller), and `deps` overrides `owners`, `gmLess`, `request` for tests. Flow: `unableToChoose` snapshot -> policy result immediately (never ask a creature that cannot choose); AI enemy (agentControlled) -> policy; otherwise `owners = livePlayerReactionOwners(enemy, { sourceIsAi: false })`; none, or GM-less -> policy; else `requestEnemyChoiceCard(...)`: opens `playerReactionRegistry.open({ combatId, reactorId: enemy.id, ownerIds, optionIds: options.map(o => o.id), timeoutMs })`, posts a whispered card (owners + GMs) with `reactionPromptHtml`-style buttons labelled with `options[].label` and header `PF2EDC.AiActionLog`-independent lang text `PF2EDC.Dungeon.Combat.EnemyChoiceCard` ("{reactor} invokes {reaction}! {enemy}, choose:"), flagged `flags.pf2e-dungeon-crawl.reactionPrompt` so #1386's existing click binding and `reaction-prompt-answer` socket relay answer it unchanged; awaits; a `choiceId` that is one of the options -> `{ choice, source: "player" }`, anything else (timeout/decline/cancel/error) -> policy. Always posts a public line "<enemy> repents/refuses/kneels" with `(auto)` when `source === "policy"` (`PF2EDC.Dungeon.Combat.EnemyChoiceResult`). Never throws; any failure -> policy.
- New lang keys (alphabetical, under `PF2EDC.Dungeon.Combat`): `EnemyChoiceCard`, `EnemyChoiceResult`, `EnemyChoiceRepent` "Repent", `EnemyChoiceRefuse` "Refuse", `EnemyChoiceKneel` "Kneel".

- [x] **Step 1: Write failing tests** (inject `owners`, `gmLess`, `request`): (a) a mindless enemy -> `{choice:"refuse", source:"policy"}` and `request` never called; (b) AI-controlled enemy -> policy result per Task 1 inputs, no card; (c) human enemy with one owner and a `request` resolving `{ choiceId: "repent", source: "player" }` -> `{choice:"repent", source:"player"}`; (d) `request` resolving `{ choiceId: null, source: "timeout" }` -> policy; (e) a `choiceId` not among the option ids -> policy; (f) `gmLess: true` -> policy without calling `request`; (g) `request` throwing -> policy; (h) the result line is posted once with/without `(auto)` (spy on the chat creator dep); (i) lang keys exist and `lang/en.json` parses.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-enemy-choice.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; export `chooseEnemyOutcome` (not the card function).
- [x] **Step 4: Run** it plus `npx vitest run tests/dungeon-combat*.test.mjs tests/player-reactions*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs lang/en.json tests/dungeon-combat-enemy-choice.test.mjs
git commit -m "#1030: enemy-choice orchestrator with a human chat card and policy fallback"
```

---

### Task 4: Protection result `{ resistance, negate, after }` and Glimpse of Redemption

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeAllyProtection` ~3830, `resolveAllyProtection` ~3872, `applyDamageWithAllyResistance` ~3905 and its call sites at ~4204, ~8590, ~12301), `scripts/reaction-intercept.mjs` (~lines 479-525)
- Test: `tests/dungeon-combat-glimpse-of-redemption.test.mjs` (new), existing ally-protection and intercept tests updated for the new return shape

**Interfaces:**
- `resolveAllyProtection(...)` now returns `{ resistance: number, negate: boolean, after: null | (() => Promise<void>) }` (`{ resistance: 0, negate: false, after: null }` when nothing reacted or on error). `executeAllyProtection` returns the same shape; for `def.kind === "allyProtect"` (Retributive Strike, Flash of Grandeur) behavior is unchanged.
- New `applyDamageWithProtection(actor, args, protection) -> Promise<unknown>`: if `protection.negate` skips the damage entirely (returns `undefined`) -- `after` is **not** run; else `applyDamageWithAllyResistance(actor, args, protection.resistance)` and then, only if that resolved without throwing, `await protection.after?.()` (errors from `after` are logged `#1030:` and swallowed). Replaces the direct `applyDamageWithAllyResistance` calls at the three module sites. `applyDamageWithAllyResistance` stays exported unchanged.
- `reaction-intercept.mjs`: `adjusted.__allyResistance` becomes `adjusted.__allyProtection` (the whole protection object, only when `resistance || negate || after`); the wrapper strips it and returns `applyDamageWithProtection({ ...actor shim, applyDamage: (a) => original.call(this, a, ...rest) }, clean, protection)`; the `negate` case never calls `original`.
- Glimpse branch in `executeAllyProtection` for `def.kind === "allyProtectChoice"`: `markReactionUsed` first; build the choice inputs (`forfeitedDamage` = `Math.min(incomingDamage, ally current HP)`; add `incomingDamage` to the options' `ctx` in `collectAllyProtectionOptions` -- callers pass it through a new optional `{ incomingDamage }` in `resolveAllyProtection`'s options, which each of the four call sites already knows as the damage total; unknown -> `0`, which the policy treats as Repent; add a code comment that this only happens on a seam that cannot supply the total); call `chooseEnemyOutcome({ reaction: "glimpse-of-redemption", options: [{id:"repent",label}, {id:"refuse",label}], ... })`; **repent** -> `{ resistance: 0, negate: true, after: null }`; **refuse** -> `{ resistance: championAllyResistance(level), negate: false, after }` where `after` applies Enfeebled 2 to the enemy until the end of its next turn through the #935 timed-condition helpers (`increaseCondition("enfeebled")` once more to reach 2 if needed, plus `scheduleConditionRemoval(combat, enemy, "enfeebled", { until: "end", ... })` / `buildConditionRemovalEntry(..., { endOfNextTurn: true })` from `scripts/condition-timers.mjs`); post the standard reaction chat note with `choice`/`source`.

- [x] **Step 1: Write failing tests**: (a) Repent: `applyDamageWithProtection` never calls `actor.applyDamage` and does not run `after`; (b) Refuse: `applyDamage` is called with the resistance effect in force (existing `applyDamageWithAllyResistance` behavior) and `after` runs once afterward and applies Enfeebled 2 with a removal entry for the end of the enemy's next turn; (c) `applyDamage` throwing -> `after` not run, no Enfeebled, error propagates as before; (d) a mindless enemy Refuses with `source:"policy"`; (e) Glimpse with 3 forfeited damage Repents and with 20 Refuses (policy, AI enemy); (f) the interceptor wrapper: Repent -> `original` never called and the marker never reaches it; Refuse -> `original` called with the clean args; no `__allyProtection` key leaks; (g) Retributive Strike / Flash of Grandeur results are `{resistance:N, negate:false, after:null}` and behave as before (existing tests updated only for the extra keys); (h) only one protector runs per damage even when Glimpse and Retributive Strike are both available (Glimpse first).
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-glimpse-of-redemption.test.mjs tests/reaction-intercept*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; update the three module call sites and the interceptor.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/reaction-intercept*.test.mjs tests/npc-reactions*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/reaction-intercept.mjs tests/
git commit -m "#1030: Glimpse of Redemption and the protection result shape"
```

---

### Task 5: Iron Command

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeAllyProtection`: add the `def.kind === "selfChoice"` branch)
- Test: `tests/dungeon-combat-iron-command.test.mjs` (new)

**Interfaces:** the `selfChoice` branch marks the reaction used, then returns `{ resistance: 0, negate: false, after }` where `after` (runs after the champion's damage was applied; skipped when the champion is then defeated/downed -- check `isDownedCharacter(reactor)` / `reactor.isDefeated`) does, in order:
1. `chooseEnemyOutcome({ reaction: "iron-command", options: [kneel, refuse], inputs: { level, mentalImmune, mentalResistant } })` (level = the champion's level).
2. **Kneel:** `await enemy.actor.increaseCondition("prone")` (free action; no-op if already prone).
3. **Refuse:** roll `ironCommandDice(level)d6` mental damage with the pattern at the `dealDamage` of `executeElectricReflexesReaction` (`CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll")`, formula `"${n}d6[mental]"`), `await enemy.actor.applyDamage({ damage: roll, token: enemy.token })`, then `applyDefeatIfReducedToZero(enemy)`; no saving throw.
4. Either way: `applyIronCommandExtraDamage(reactor, enemy, item)` creates a timed effect on the champion (duration `1`, unit `rounds`, expiry `turn-end`, like `applyRevealingLight`) with two rule elements: `{ key: "TokenMark", slug: "iron-command", uuid: <enemy.token.uuid> }` (the system's own marked-target rule, the same mechanism #946/#922 use via `bindTokenMarkEffect`) and `{ key: "FlatModifier", selector: "strike-damage", damageType: "spirit", value: ironCommandExtraSpiritDamage(level), predicate: ["target:mark:iron-command"] }`; flagged `flags.pf2e-dungeon-crawl.ironCommandEffect: true`. Returns whether it was created; failure is reported in the chat note ("apply the extra damage manually") and never aborts the rest.
5. Post the chat note with `choice`/`source` and the damage dealt.
`resolveAllyProtection` runs the `selfChoice` option **in addition to** (not instead of) the single allyProtect slot: collect with `enemyDamagesSelf` returns Iron Command rows only when the damaged target is the champion itself, so no extra bookkeeping beyond merging its returned `after` into the protection result (when both an allyProtect result and a selfChoice result exist, `after` runs both in order).

- [x] **Step 1: Write failing tests**: (a) Kneel -> prone applied, no damage to the enemy; (b) Refuse -> `applyDamage` called on the enemy with a `DamageRoll` whose formula is `Nd6[mental]` for levels 1, 5, 9, 12, 16, 19 (assert N from the table); (c) an enemy immune to mental under the policy picks Refuse and the roll still goes through `applyDamage` (PF2e applies immunity), no throw; (d) the Extra Damage effect source has the `TokenMark` and `FlatModifier` rules with value 1 (level 8), 2 (level 9), 3 (level 16), `expiry: "turn-end"`; (e) a champion reduced to 0 HP by the triggering damage does not react (`after` returns early, reaction not consumed twice); (f) the effect-creation failure path still performs Kneel/Refuse and mentions the manual step; (g) `after` ordering with a simultaneous allyProtect result.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-iron-command.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces. Before coding the rule elements, verify them against the local pf2e install's Iron Command / Hunt Prey effect JSON (`PF2E_SYSTEM_PACKS_DIR`, see README): if the compendium's own Iron Command effect carries a ready `TokenMark`-based rule, create the effect from that item (`fromUuid`) bound with `bindTokenMarkEffect(source, "iron-command", ...)` instead of the hand-built source; keep the same flags and duration.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-iron-command.test.mjs
git commit -m "#1030: Iron Command"
```

---

### Task 6: Liberating Step (damage and grab triggers)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeAllyProtection` `allyFree` branch; new `executeLiberatingStep`, `attemptEscapeFromGrab`; register the grab observer), `scripts/dungeon-strike-riders.mjs` (`recordGrab` ~line 327: observer registry)
- Test: `tests/dungeon-combat-liberating-step.test.mjs` (new), `tests/dungeon-strike-riders*.test.mjs` (observer assertions)

**Interfaces:**
- `dungeon-strike-riders.mjs`: `onGrabRecorded(fn) -> () => void` (registers an async `(combat, grabber, target) => void` observer, returns an unsubscribe) and `recordGrab` awaiting every observer **after** the record is stored, each in its own try/catch (`#1030:` console.error), never altering `recordGrab`'s return.
- Escape reality check (the spec assumed an Escape executor exists; grep found none for characters -- `executeEscapeMove` is an NPC reaction move): this task adds `attemptEscapeFromGrab(combat, ally, grab) -> Promise<{ freed: boolean, text: string }>` where `grab = grabRecordOf(combat, grabberId)`: roll the better of Athletics and Acrobatics (`ally.actor.skills`) as a free action against `grab.escapeDc ?? <grabber's Athletics DC (10 + modifier)>`; success/critical success -> release exactly that grab (`releaseGrab`-style: `clearGrab` + decrease the grabbed/restrained conditions) via `dungeon-strike-riders` helpers; failure -> nothing changes. (A "new save" branch applies only when the immobilizing effect is one the module itself recorded with a save descriptor in the save-outcome store used by `runSaveOutcomeTurnStart`; the worker reads that store's shape and, if an entry exists for the ally, re-rolls the save with `rollSaveWithReactions(combat, source, ally, slug, dc)` and on success removes that entry and its condition; with no such entry the Escape path is used; with neither, no freeing is attempted and the note says so.)
- `executeLiberatingStep(combat, chosen, attacker, target, decision, trigger)`: `markReactionUsed`; if `trigger === "damage"` the result carries `resistance: championAllyResistance(level)`; free the ally per the rule above (one effect, save-first then Escape); then, if the ally can move (not `immobilized`/`paralyzed`/`restrained`/`grabbed` after freeing, speed > 0 via `moverSpeedsOf`), Step 1 square (5 ft) as a free action with `strideByPosture(combat, ally, "retreat", attacker, { maxSquares: 1, suppressReactions: true })` (the same retreat policy `executeEscapeMove` uses: ends farthest from the enemy; no legal square -> stays); post the chat note with each result. Returns `{ resistance, negate: false, after: null }`.
- Grab trigger: at `ready`/module init, `onGrabRecorded(async (combat, grabber, target) => { const options = collectAllyGrabOptions(combat, grabber, target); if (options.length) await resolveReactions(combat, { trigger: "enemyGrabsAlly", mover: grabber, options }, (chosen, decision) => executeLiberatingStep(combat, chosen, grabber, target, decision, "grab")); })`, guarded so a reaction caused during an existing reaction does not recurse (reuse the `inIntercept`-style flag: a module-level `inChampionReaction` boolean).

- [x] **Step 1: Write failing tests**: (a) damage trigger with a grabbed ally and a successful Escape: result `resistance === 2 + level`, the grab record cleared and `grabbed` removed, a retreat Step requested with `maxSquares: 1` and `suppressReactions: true`; (b) failed Escape: ally still grabbed, no Step (cannot move), reaction still spent, failure reported; (c) grab trigger (`trigger:"grab"`): resistance 0 (no damage), Escape attempted against the fresh grab; (d) ally not freeable -> Liberating Step is not offered (Task 2 policy) so the reaction is not spent; (e) stored-save path: an entry in the save-outcome store is re-rolled and removed on success (fake store); (f) no legal Step square -> stays, no throw; (g) `onGrabRecorded`: observers run after storing, an observer throwing does not break `recordGrab`, unsubscribe works; (h) re-entrancy: a Liberating Step triggered while another champion reaction is resolving does not recurse.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-liberating-step.test.mjs tests/dungeon-strike-riders*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/dungeon-strike-riders*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/dungeon-strike-riders.mjs tests/
git commit -m "#1030: Liberating Step"
```

---

### Task 7: Architecture docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill: regenerate the import graph (`npm run architecture:graph`) so `enemy-choice.mjs` and the new import edge into `dungeon-combat.mjs` appear, and extend the #962 champion-reactions prose to mention the three new reactions, the enemy-choice policy/card, and the `{ resistance, negate, after }` protection result.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1030: architecture docs and version for champion choice reactions"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). With an AI-controlled champion (Glimpse, Iron Command, Liberating Step) and an AI ally: a goblin hits the ally -- Glimpse resolves with the goblin's policy choice (small hit Repents and the ally is unharmed; large hit Refuses, the ally resists `2 + level`, goblin gets Enfeebled 2 after); the goblin hits the champion -- Iron Command (Kneel or mental damage) and the champion's Strikes against it get the extra spirit damage until the champion's next turn ends; a Grab on the ally triggers Liberating Step (Escape roll, free Step). Repeat the Glimpse hit with a human-controlled enemy PC: the whispered Repent/Refuse card appears, a click resolves immediately, and ignoring it applies the policy after the timeout.

## Self-review

- Spec coverage: enemy-choice mechanism (policy Task 1; human card + timeout + GM-less Task 3); Glimpse (Task 4); Iron Command incl. level tables and Extra Damage effect (Task 5); Liberating Step incl. damage branch, save-or-Escape, Step policy, grab trigger (Task 6); damage held while a human choice is pending (the seam is awaited before damage at every site -- Tasks 3-4, Review Focus 3); mindless/unable rule (Task 1); aura from class feature (Task 2); reporting with `choice`/`source` (Tasks 3-6); re-entrancy guard (Task 6, Task 5 note); testing groups all covered.
- Spec corrections found while planning: the module has **no** Escape executor for characters (added in Task 6); Iron Command resolves after the damage (Task 5) while Glimpse/Liberating Step resolve before; the "damage held" requirement needs no new hold mechanism because every damage site already awaits `resolveAllyProtection`.
- Names consistent: `ENEMY_CHOICE_SCORES`, `unableToChoose`, `chooseEnemyOutcome`, `chooseEnemyOutcomeByPolicy`, `applyDamageWithProtection`, `collectAllyGrabOptions`, `onGrabRecorded`, `attemptEscapeFromGrab`, `executeLiberatingStep`, `applyIronCommandExtraDamage`.
