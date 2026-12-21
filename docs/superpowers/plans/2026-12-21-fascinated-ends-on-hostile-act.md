# Fascinated Ends on a Hostile Act Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In combat, the native Fascinated condition (any source) ends when a creature makes an attack roll against, or deals damage to, the Fascinated creature or one of its allies (#3297).

**Architecture:** New `scripts/fascinated-ends.mjs` holds one handler, `endFascinatedOnHostile`, run from the attack-roll message seam (where #1102's `handleAttackEndsCompulsion` already runs) and, if a damage origin is available, the damage seam. #1102's handler is folded into it so nothing is processed twice. Luring Cry's own attacks keep the entry's specific `attacked` rule.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-fascinated-ends-on-hostile-act-design.md` (Refs #3297, #2765, #2764, #1102)

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): no edits. `combat-leaves-4.mjs` imports the new file; the new file imports nothing from the combat core (deps are injected).
- RAW (pf2e `conditions/fascinated.json` 8.7.2): "This condition ends if a creature uses hostile actions against you or any of your allies." pf2e automates none of the ending. "Hostile action" for this rule is exactly: (1) an attack roll (Strike or spell attack) by a creature against the Fascinated creature or an ally; (2) damage dealt to them by a creature's action, with a known origin creature. Persistent damage, falling and hazards have no origin creature and do not count. Anything else is the GM's call, said in one line on the Fascinated card.
- Allies are `combatantAllies(combat, c)` (the helper `handleAttackEndsCompulsion` already passes; it respects a controlled creature's side). A creature never hostile-acts on itself. Literal reading: a creature attacking an ally of the Fascinated creature counts even if the attacker is also one of its allies.
- Luring Cry (specific over general): the leucrotta's own attacks follow its record's `attacked` rule (the condition ends only for the creature attacked); every other creature's hostile acts use the general rule.
- Combat only; out of combat the GM adjudicates.
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the whole-`scripts/` scan guards (`grep -l readdirSync tests/*.test.mjs`, about 31 files).
- Live checks belong to the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`).

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| native Fascinated | a condition ITEM on the actor, `actor.getCondition("fascinated")` (`system.slug`), carries only a `FlatModifier` | `conditions/fascinated.json` | the pack text; `handleAttackEndsCompulsion` removes it with `decreaseCondition("fascinated", { forceRemove: true })` |
| attack-roll message | `message.flags.pf2e.context = { type: "attack-roll", target: { token: "Scene.x.Token.y" } }`; the attacker is found by `findCombatantForSpeaker(message.speaker, [combat])` (no `speaker.token` for an unlinked token, #3154) | n/a | `combat-leaves-4.mjs:5385` |
| victim combatant | `combatantForTokenId(combat, tokenId)` (#3495: a troop's combatant is token-less) | n/a | existing |
| a module-record Fascinated | an effect with `flags[MODULE_ID].ongoing` = `{ key, sourceAbility, sourceCombatantId, grantedItemIds, outcome, ... }` (Luring Cry's record carries `attacked: { failure: "free", ... }`) | n/a | `executeLuringCry` in `sound-mimicry.mjs` |
| damage seam | `updateActor` with `options.damageTaken > 0` (signed; healing negative); NO attacker in `options` | n/a | `ongoing-schedule.mjs` `registerOngoingHooks`, `damage-taken-record.mjs` header |
| `combat.combatants` | Foundry Collection (`list(...)`) | n/a | existing |

Fixtures: an unlinked synthetic-actor creature carrying the native condition item (read live through `getCondition`), message flags as above, Collection-like combatants beside a plain Array.

## Review Focus

- Fascinated applied by the GM (no module record): still ends on the first hostile act.
- The leucrotta attacks a DIFFERENT Luring Cry victim: this creature stays Fascinated; another creature attacking it ends it.
- A sustained-effect Fascinated (#1102): processed ONCE (the effect ends through its own path and the condition is removed once).
- Persistent damage, falling and a hazard: never end it; damage with a known origin creature does.
- The attacker is itself fascinated or the victim's ally: still counts against a third ally; never counts against itself.
- A troop victim (token-less combatant): the victim still resolves and its allies are found.
- An attack message with no speaker match (the attacker cannot be found): ends the condition for the victim and its allies on the attack signal alone; it never throws.

---

### Task 1: The general rule on the attack-roll seam, #1102 folded in, Luring Cry exempt

**Files:**
- Create: `scripts/fascinated-ends.mjs`
- Modify: `scripts/combat-leaves-4.mjs` (`handleAttackEndsCompulsion`, ~5385), `scripts/module.mjs` (no new hook: the existing `createChatMessage` registration stays)
- Test: `tests/fascinated-ends.test.mjs`

**Interfaces:**
- Produces:
  - `async endFascinatedOnHostile(combat, victim, attackerId, deps): { endedIds: string[] }` for every combatant that carries the native Fascinated condition AND is the victim or has the victim among `deps.alliesOf(carrier)`, and is not `attackerId`: unless `isLuringCrySource(carrier, attackerId)` (below), remove the condition (`deps.removeFascinated(actor)`), and when a module record granted it end it through `deps.endRecord(carrier, record)` (the `endOngoing` path), once. Never throws; returns the ids it ended.
  - `isLuringCrySource(carrier, attackerId, deps): boolean` true when the carrier holds a module ongoing record whose `sourceCombatantId === attackerId` and whose entry has an `attacked` rule (the specific rule then applies: `onAttacked` in `ongoing-schedule.mjs` still runs for it).
  - `fascinatedCardLine: string` the one-line GM note: "Fascinated ends when a creature attacks it or an ally or damages it; other hostile acts are the GM's call."
- Consumes: `combatantAllies(combat, c)`, `combatantForTokenId`, `findCombatantForSpeaker`, `isActiveGmClient`, `isModuleCombat` (already used by `handleAttackEndsCompulsion`); `recordsOf`, `endOngoing`, `handleOngoingAttack` (`ongoing-schedule.mjs`).

- [ ] **Step 1: Write the failing tests** (`tests/fascinated-ends.test.mjs`): (a) an attack on the Fascinated creature ends the condition; (b) an attack on an ally of the Fascinated creature ends it; (c) an attack on an unrelated creature does not; (d) the Fascinated creature attacking an ally of its own does not end its OWN condition (never against itself); (e) a GM-applied Fascinated (no record) ends; (f) the leucrotta's attack on a DIFFERENT Luring Cry victim leaves this creature Fascinated and its record intact, and another creature's attack on it ends both condition and record; (g) a sustained-effect Fascinated (the #1102 case, an `entriesEndedByAttack` hit) is processed once: `decreaseCondition` called exactly once for the victim; (h) an attack message whose speaker cannot be matched still ends the victim's and allies' Fascinated and never throws; (i) a troop victim (token-less combatant) resolves; (j) `handleOngoingAttack` (the `onAttacked`, `onAttackedByAnyone` records) still runs for the attacker after the general handler.
- [ ] **Step 2: Run** `npx vitest run tests/fascinated-ends.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `fascinated-ends.mjs`. In `handleAttackEndsCompulsion` replace the inline `decreaseCondition("fascinated", ...)` with one call to `endFascinatedOnHostile` after the `entriesEndedByAttack` loop (the loop keeps ending the sustained effects; the condition removal moves into the handler so it happens once), passing deps `{ alliesOf, removeFascinated, endRecord }`. Keep the existing `handleOngoingAttack` call and its order.
- [ ] **Step 4: Run** the file, `tests/sound-mimicry.test.mjs`, the ongoing-schedule tests (`grep -l "ongoing-schedule" tests/*.test.mjs`), the #1102 tests (`grep -l handleAttackEndsCompulsion tests/*.test.mjs`), every `dungeon-combat.mjs` source-pin test and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3297): Fascinated ends on an attack against the creature or an ally`.

### Task 2: The damage seam, the Fascinated card line and architecture docs

**Files:**
- Modify: `scripts/fascinated-ends.mjs` (add `damageOriginOf`, `handleDamageEndsFascinated`), `scripts/module.mjs` (register through `safeRegister`), the Fascinated card/GM note site (find where the module posts a Fascinated result, e.g. `sound-mimicry.mjs` and the compulsion sources; append `fascinatedCardLine`), `docs/architecture.md`
- Test: `tests/fascinated-ends-damage.test.mjs`

**Interfaces:**
- Produces: `damageOriginOf(options, deps): string | null` returns the origin creature's COMBATANT id for a damage update, or null when none is known (persistent damage, falling, hazards, a direct HP edit); `async handleDamageEndsFascinated(actor, changes, options, deps): void` runs `endFascinatedOnHostile(combat, victim, origin, deps)` when `options.damageTaken > 0` and an origin is known, active GM only, combat only, never throws.
- Consumes: Task 1's `endFascinatedOnHostile`.

- [ ] **Step 1: Resolve the origin first (read, then record).** `updateActor` carries NO attacker in `options` (see the Live data shape). Find what IS known at the moments a creature's damage is applied, in this order: (a) pf2e's applied-damage record on the damage-roll chat message (`flags.pf2e.appliedDamage`, with the message's `flags.pf2e.origin`/speaker naming the attacker; read pf2e 8.7.2 `applyDamage` and the chat-card damage button to confirm the field names), via an `updateChatMessage` hook; (b) the module's own damage-application seams for the AI's Strikes and save damage (`strike-damage-dealt.mjs`, `applyBasicSaveDamage`): a one-argument call that stamps `{ actorUuid, originCombatantId, at }` into a short-lived in-memory map the handler reads. Write the finding (which of (a)/(b)/neither, with the line) in the PR description. If neither gives an origin for a given damage path, that path is NOT wired and the card line (Step 4) says damage from other sources is the GM's call.
- [ ] **Step 2: Write the failing tests** (`tests/fascinated-ends-damage.test.mjs`): damage from a creature (origin known) ends it; damage to an ally from a creature ends it; persistent damage, falling damage and a direct HP edit (no origin) do not; healing (`damageTaken < 0`) does not; a non-GM client does nothing; out of combat does nothing; the same attack's attack-roll message and its damage do not double-process (the second finds nothing to end).
- [ ] **Step 3: Run** the file. Expected: FAIL.
- [ ] **Step 4: Implement** `damageOriginOf` and `handleDamageEndsFascinated` per Step 1's finding; register the `updateActor` (or `updateChatMessage`) hook from `module.mjs` through `safeRegister`; append `fascinatedCardLine` to the module's Fascinated notes.
- [ ] **Step 5: Run** both new files, the Task 1 files, `tests/damage-taken-record*.test.mjs`, every `dungeon-combat.mjs` source-pin test and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 6: Architecture docs.** Run the `update-architecture-docs` skill: add a `#3297` paragraph to `docs/architecture.md` (new `fascinated-ends.mjs`, imported by `combat-leaves-4.mjs` and `module.mjs`; #1102's handler now calls it) and update the `GROUPS` entry. The Mermaid block and `docs/dungeon-combat-clusters.md` are generated: never edit them.
- [ ] **Step 7: Commit** `feat(#3297): Fascinated ends on damage from a creature, card line, architecture docs`.

## Gate

- Tests: the two new test files, the #1102, ongoing-schedule and sound-mimicry suites and every whole-`scripts/` scan guard pass locally; CI `test` is green.
- Architecture: Task 2 Step 6 updates `docs/architecture.md`; the architecture-doc test and the `GROUPS` list stay in step with the new imports.
- Deployment impact: world reload.
- Live check (ops-verifier, zz scratch scope, `noRewards` + `holdAi`): a GM-applied Fascinated on a scratch creature ends when an enemy attacks it and when an enemy attacks its ally; a Luring Cry victim stays Fascinated when the leucrotta attacks a different victim and loses it when another creature attacks it; the ops-verifier also reads the `updateActor` or `updateChatMessage` payload of one creature-dealt damage to confirm Task 2 Step 1's finding.

## Self-review

- Spec coverage: the general rule and its two signals (Tasks 1, 2), allies via `combatantAllies` (Task 1), Luring Cry exemption (Task 1), #1102 folded and processed once (Task 1), GM card line (Task 2), combat only (Global Constraints), architecture (Task 2).
- Honest gap, stated: the spec's "damage with a known origin creature" depends on a payload the code does not show (`updateActor` carries no attacker); Task 2 Step 1 resolves it by reading pf2e and the module's damage seams and records the result, and an unresolved path is left to the GM with the card line rather than guessed.
- Types: `endFascinatedOnHostile`, `isLuringCrySource`, `fascinatedCardLine`, `damageOriginOf`, `handleDamageEndsFascinated` are named the same in every task.
