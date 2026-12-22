# Marshal Stance Riders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automate the two riders pf2e leaves as text: Devrin's Cunning Stance (an enemy struck while Off-Guard cannot react until its next turn) and Strategist Stance (a successful Recall Knowledge makes the target Off-Guard to the next attack by the marshal or an aura ally).

**Architecture:** One new leaf module `scripts/marshal-stance-riders.mjs` with two handlers on `createChatMessage`, both on the active GM client. Devrin's reads the attack card's own `target:condition:off-guard` option and calls `markReactionUsed`. Strategist reads pf2e's Recall Knowledge card and builds per-attacker Off-Guard `EphemeralEffect` effects of the `executeTargetEffectFeat` shape (#947).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-marshal-stance-riders-design.md` (Refs #3326, #3215, #3266, #1760).

**Depends on:** nothing unmerged (#3215 and #3266 are merged).

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): no edit there. The new module never imports it (import `markReactionUsed` and `runRecallKnowledge` from `combat-leaves.mjs`, helpers from `combat-primitives.mjs`).
- Agents never bump `module.json`; the PR is a code PR and gets its version from the release job.
- Both riders run on the active GM client only (`isActiveGmClient()`), once per message id (a module-level processed `Set`).
- Foundry 14 only; hooks register through `safeRegister("registerMarshalStanceHooks", ...)` in `scripts/module.mjs`, next to `registerMonsterHunterHooks` (line 1897).
- Read the stance by item name or slug, never by compendium order: a carrier holds `Effect: Devrin's Cunning Stance` / `Effect: Strategist Stance` (slug `effect-devrins-cunning-stance` / `effect-strategist-stance`; the pack JSON has no `system.slug`, pf2e derives it). The aura source holds `Stance: <name>` (`kyrvZfZfzKK1vx9b`, `z6oLNlBs724PCcR6`).
- PF2e rules are the source of truth: "to gain information" is the GM's call, so any successful Recall Knowledge about an enemy triggers (recorded in the spec).

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| attack card outcome | `message.flags.pf2e.context.outcome` string `"success"` / `"criticalSuccess"` | n/a | the #1102 reader `handleAttackEndsCompulsion` (combat-leaves-4.mjs:5387) reads the same context |
| attack card options | `context.options` is an **Array** on a created message (a Set only on an in-memory context); holds `target:condition:off-guard` | n/a | `attackSawOffGuard` (npc-own-event.mjs:59) |
| attacker / victim | attacker via `findCombatantForSpeaker(message.speaker, [combat])` (no `speaker.token` for an unlinked NPC, #3154); victim token id `context.target.token.split(".").pop()` into `combatantForTokenId` | n/a | combat-leaves-4.mjs:5393-5401 |
| Strike test | `isStrikeAttackContext(context)` (combat-primitives.mjs:1013) | n/a | #1880 |
| carrier effects | `actor.itemTypes.effect`; an aura-granted copy has `flags.pf2e.aura = { slug: "marshals-aura", origin: <marshal actor uuid> }` | stance effect carries `Aura` rule, `affects: "allies"`, radius from the `auraRadius` ChoiceSet (15 or 20) | combat-leaves-2.mjs:1126; pack `stance-*.json` |
| Recall Knowledge card | `context.type === "skill-check"`, options hold `action:recall-knowledge`; **`context.target` is null** (a hidden numeric DC builds no target context) | n/a | `isRecallKnowledgeCard` and the doc on `FREE_CHECK_OPTION` in monster-hunter.mjs:29 (read live v0.134.343) |
| combat reaction flag | `combat.getFlag(MODULE_ID, "reactionUsed")` = `{ [combatantId]: round }` | n/a | `markReactionUsed` (combat-leaves.mjs:1028) |

The Recall Knowledge target is the field the spec assumes and the live card does not carry. Task 2 Step 1 settles it live before any code relies on it.

## Review Focus

- A Strike that hits a target Off-Guard only from the module's own AI roll (no player card): the AI's attack also posts a pf2e card with the same options, so the handler must fire exactly once (processed-id set), not once per hook.
- A spell attack or a Recall Knowledge card from an aura ally must not trigger Devrin's (Strike only).
- A hit that kills the enemy (defeated combatant): marking reaction-used on a defeated combatant must be a no-op, not an error.
- A marshal who leaves the stance, drops to 0 HP or has the combat ended while a Strategist mark is pending: the marks must be gone, never left on an ally permanently.
- Two Recall Knowledge successes in one turn (a second marshal, or a re-roll): the second must not stack a second mark, and a different marshal's own counter is independent.
- An enemy that is a player's character: only a GM whisper, no combat-flag write and no claim the reaction is blocked.

## File Structure

- Create `scripts/marshal-stance-riders.mjs`: pure rules (`holdsDevrins`, `holdsStrategist`, `devrinsTrigger`, `strategistTrigger`, `turnKey`) plus the two hook handlers and `registerMarshalStanceHooks`.
- Modify `scripts/combat-leaves.mjs` (`runRecallKnowledge`): add the target roll option (Task 2).
- Modify `scripts/module.mjs`: one import and one `safeRegister` line.
- Create `tests/marshal-stance-riders.test.mjs`.
- Modify `docs/architecture.md` and the `GROUPS` list entry in `tools/generate-architecture-graph.mjs` (Task 2).

---

### Task 1: Devrin's Cunning Stance rider

**Files:**
- Create: `scripts/marshal-stance-riders.mjs`
- Modify: `scripts/module.mjs` (import near line 287, `safeRegister` near line 1897)
- Test: `tests/marshal-stance-riders.test.mjs`

**Interfaces:**
- Consumes: `markReactionUsed(combat, combatantId, round)` (combat-leaves.mjs:1028); `isStrikeAttackContext(context)` (combat-primitives.mjs:1013); `isActiveGmClient()` (combat-primitives.mjs:2891); `findCombatantForSpeaker(speaker, combats)` (save-speaker-combatant.mjs:28); `combatantForTokenId(combat, tokenId)` (troop-combatants.mjs:68); `isModuleCombat(combat)`.
- Produces: `holdsDevrins(actor): boolean`; `devrinsTrigger(message): { victimTokenId: string } | null` (null unless a Strike, outcome success or criticalSuccess, options include `target:condition:off-guard`); `onDevrinsAttack(message, deps?): Promise<boolean>` (true when a reaction was locked); `registerMarshalStanceHooks(): void`.

- [ ] **Step 1: Write the failing tests** in `tests/marshal-stance-riders.test.mjs`, with fixtures of the live shape (options an Array, `itemTypes.effect` items with `slug`, the speaker an unlinked NPC with no `speaker.token`) and one compendium-shaped effect (name only, no slug) for `holdsDevrins`:
  - `devrinsTrigger` returns `{ victimTokenId }` for a Strike success with the off-guard option, and `null` for: a miss, a failure, a non-Strike attack roll, a hit without the option.
  - `onDevrinsAttack` with a NPC marshal's ally attacker holding `Effect: Devrin's Cunning Stance` and a hit on an off-guard NPC enemy calls `markReactionUsed` once with `(combat, victim.id, combat.round)`, and a second call with the same message id calls it zero further times.
  - An attacker without the effect: `markReactionUsed` not called. A defeated victim: not called.
  - A player-character victim (`actor.type === "character"`): `markReactionUsed` not called and exactly one GM whisper posted.
  - A non-GM client (`isActiveGmClient` false): nothing happens.

- [ ] **Step 2: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/marshal-stance-riders.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `scripts/marshal-stance-riders.mjs`.** Header comment cites #3326 and the pf2e text of both stances. `holdsDevrins(actor)` is true when an effect in `actor.itemTypes.effect` has slug `effect-devrins-cunning-stance` or name `Effect: Devrin's Cunning Stance`, or the actor itself holds `Stance: Devrin's Cunning Stance` (the marshal, in case the aura skips its source: Step 6 settles which). `onDevrinsAttack(message, deps)` follows the shape of `handleAttackEndsCompulsion`: gate on `isActiveGmClient`, processed-id set, find the module combat for `message.speaker.scene`, attacker through `findCombatantForSpeaker`, victim through `combatantForTokenId`. A victim that is defeated, or whose actor type is `character`, is not locked (the character case posts one GM whisper naming the enemy and "cannot use reactions until the start of its next turn"). Otherwise lock with `markReactionUsed` and post one card line "<enemy> struck while Off-Guard: no reactions until the start of its next turn (Devrin's Cunning Stance)". `deps` injects `markReactionUsed`, `post`, `whisperGm`, `isGm` for tests; defaults import the real ones. Never throws (log with the `MODULE_ID |` prefix).

- [ ] **Step 4: Register.** `registerMarshalStanceHooks()` does `Hooks.on("createChatMessage", (m) => onDevrinsAttack(m))`; `module.mjs` imports it and adds `safeRegister("registerMarshalStanceHooks", () => registerMarshalStanceHooks()); // #3326` beside the Monster Hunter line.

- [ ] **Step 5: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/marshal-stance-riders.test.mjs tests/mark-reaction-used-callers.test.mjs tests/scripts-parse.test.mjs`
Expected: PASS. `mark-reaction-used-callers.test.mjs` is a scan guard on `markReactionUsed` callers: if it lists callers by file, add the new module to its list in the same step.

- [ ] **Step 6: Ops-verifier live check (not the worker).** In the zz scratch scope with `noRewards` and `holdAi`: report whether the marshal itself holds `Effect: Devrin's Cunning Stance` or only the `Stance:` item, and what `flags.pf2e.aura` the aura copy carries. The worker adjusts `holdsDevrins` to the answer.

- [ ] **Step 7: Commit**

```bash
git add scripts/marshal-stance-riders.mjs scripts/module.mjs tests/marshal-stance-riders.test.mjs
git commit -m "feat(#3326): Devrin's Cunning Stance locks the reactions of a struck Off-Guard enemy"
```

---

### Task 2: Strategist Stance rider, the Recall Knowledge target, docs

**Files:**
- Modify: `scripts/marshal-stance-riders.mjs`
- Modify: `scripts/combat-leaves.mjs` (`runRecallKnowledge`, line ~4254)
- Modify: `docs/architecture.md`, `tools/generate-architecture-graph.mjs` (GROUPS entry)
- Test: `tests/marshal-stance-riders.test.mjs`

**Interfaces:**
- Consumes: Task 1's processed-set and hook registration; `OFF_GUARD_CONDITION_UUID` (feat-action-shapes.mjs:67); `combatantAllies(combat, combatant)` (combat-primitives.mjs:413); `isRecallKnowledgeCard(message)` (monster-hunter.mjs:133).
- Produces: `RECALL_TARGET_OPTION = "pf2e-dungeon-crawl:recall-target"` (roll option `pf2e-dungeon-crawl:recall-target:<token uuid>`); `holdsStrategist(actor)`; `recallTarget(message, deps): string | null` (token uuid); `turnKey(combat): string` (`"<round>:<turn>"`); `onStrategistRecall(message, deps?): Promise<boolean>`; `consumeStrategist(combat, attackerCombatantId|null, victimTokenUuid)`.

- [ ] **Step 1: Settle the target live (ops-verifier, read-only).** Roll one Recall Knowledge by the aura marshal at one targeted enemy, and report the card's `flags.pf2e.context` (`target`, `options`, `outcome`) and `message.author.targets` at that moment. If `context.target` is set, `recallTarget` reads it. If it is null (the documented live shape), `recallTarget` reads in this order: the `RECALL_TARGET_OPTION` suffix in `context.options`; else the message author's current targets when exactly one hostile token; else no target and a one-line GM whisper "Strategist Stance: no single Recall Knowledge target, mark it by hand". Record the finding as a comment on #3326.

- [ ] **Step 2: Write the failing tests** (live shapes as in Task 1):
  - `recallTarget` returns the option suffix for a card with `context.target: null`; the context target when present; null with two targets and no option.
  - A marshal's success and critical success create effects on the marshal and on each aura ally (`flags.pf2e.aura.origin` equal to the marshal's uuid) and on none outside the aura; a failure or critical failure creates none.
  - The created source has: a `TokenMark` rule with `uuid` the target's token uuid and slug `strategist-<target token id>`; an `EphemeralEffect` rule with `affects: "target"`, `selectors: ["attack-roll"]`, `uuid: OFF_GUARD_CONDITION_UUID`, predicate `["self:mark:strategist-<target token id>"]` (the `self:mark:` form is the live-confirmed one, combat-leaves-2.mjs:3363); flags `{ marshalStrategist: { marshalCombatantId, targetTokenUuid }, endsWithCombat: true }` and no `agentSelfEffect`.
  - A second success in the same `turnKey` by the same marshal creates nothing; the same marshal on a later turn, or another marshal in the same turn, does.
  - `consumeStrategist` after an attack message by the marshal or by an ally holding the mark against the target deletes every mark effect for that target; an attack by a stranger against it, and an attack by the marshal against a different creature, delete nothing.
  - Deleting the marshal's `Stance: Strategist Stance` item deletes its marks. `combat-end-effect-guard.test.mjs` still passes with the new effect.
  - An ally outside the aura at the check is not covered, and the card text says so.

- [ ] **Step 3: Run to verify failure**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/marshal-stance-riders.test.mjs`
Expected: new cases FAIL.

- [ ] **Step 4: Add the target option to the module's own runner.** In `runRecallKnowledge` (combat-leaves.mjs) append `${RECALL_TARGET_OPTION}:${target.token?.uuid}` to the `rollOptions` passed to `action.use` when the target has a token. This covers #3266's check-first abilities without a second seam: the module's own check posts the same pf2e card, so the single `createChatMessage` handler sees it (no separate runner hook, no double count). Export the constant from `marshal-stance-riders.mjs`'s sibling `monster-hunter`-style location only if `combat-leaves.mjs` cannot import the new module without a cycle; otherwise define it in `combat-primitives.mjs` and import it in both.

- [ ] **Step 5: Implement the Strategist handler.** `onStrategistRecall(message, deps)`: GM client and processed-id gates; `isRecallKnowledgeCard`; outcome `success` or `criticalSuccess`; attacker combatant holds `holdsStrategist`; target from `recallTarget` and an enemy of the marshal (`combatantOpponents`, never an ally); the once-per-turn counter is a combat flag `marshalStrategist` = `{ [marshalCombatantId]: turnKey }`, compared and written through `combat.getFlag` / `setFlag` (a `getFlag` read, never a diff, so v14's ForcedDeletion cannot matter). Recipients are the marshal plus each `combatantAllies` member whose actor holds the aura copy with `flags.pf2e.aura.origin` equal to the marshal's actor uuid. Create one effect per recipient with `actor.createEmbeddedDocuments("Item", [source])` (the `executeTargetEffectFeat` shape, combat-leaves-2.mjs:3315-3380; context origin the marshal, duration the `encounter` unit). Post one card line "<target> is Off-Guard to the next attack by <marshal> or an ally in the aura (Strategist Stance); an ally who enters the aura later is not covered". Extend the existing `createChatMessage` handler to also call `consumeStrategist` on every attack-roll message after its own resolution, and register `deleteItem` for the stance effect and `deleteCombat` cleanup alongside.

- [ ] **Step 6: Run to verify pass**

Run: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/marshal-stance-riders.test.mjs tests/combat-end-effect-guard.test.mjs tests/scripts-parse.test.mjs tests/side-comparison-guard.test.mjs tests/strike-damage-guard.test.mjs tests/mark-reaction-used-callers.test.mjs tests/socket-registration-ready.test.mjs`
Expected: PASS. Then the whole-`scripts/` scan guards through the shared lock (the `readdirSync` tests, about 31 files: list them with `grep -ln readdirSync tests/*.test.mjs`), and `tests/monster-hunter.test.mjs` for the `runRecallKnowledge` edit.

- [ ] **Step 7: Architecture docs.** Run the `update-architecture-docs` skill: add a paragraph to `docs/architecture.md` for `marshal-stance-riders.mjs` (never imports `dungeon-combat.mjs`; imports `combat-leaves.mjs`'s `markReactionUsed`, `combat-primitives.mjs`, `troop-combatants.mjs`, `save-speaker-combatant.mjs`, `monster-hunter.mjs`'s `isRecallKnowledgeCard`, `feat-action-shapes.mjs`'s `OFF_GUARD_CONDITION_UUID`) and add the file to its group in the `GROUPS` list. The Mermaid block is regenerated after merge: do not edit it.

- [ ] **Step 8: Ops-verifier live check, in the zz scratch scope (`noRewards`, `holdAi`).** One Devrin's marshal and ally strike an off-guard NPC (reaction flag set for its combatant); one Strategist Recall Knowledge success creates the marks on the marshal and the in-aura ally, a second the same turn creates none, the ally's first Strike consumes them.

- [ ] **Step 9: Commit**

```bash
git add scripts/marshal-stance-riders.mjs scripts/combat-leaves.mjs docs/architecture.md tools/generate-architecture-graph.mjs tests/marshal-stance-riders.test.mjs
git commit -m "feat(#3326): Strategist Stance makes a Recall Knowledge target Off-Guard to the next attack"
```

## Gate

- The targeted tests above plus the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload (the spec's own); no container restart.
- Live check by the ops-verifier (Task 1 Step 6, Task 2 Steps 1 and 8) before the ticket closes; the ticket goes to `verification`.
- Architecture: `docs/architecture.md` and the `GROUPS` list updated in the same PR (spec's Architecture impact).

## Self-review

- Spec coverage: Devrin's trigger, effect and PC whisper (Task 1); Strategist trigger, once-per-turn counter, markers, consumption on first attack, stance end and combat end (Task 2); recorded limits in the card text; tests in both tasks.
- Spec deviation, stated: the spec reads the Recall Knowledge "target" from the message; the live card has `context.target: null`. The plan adds a roll-option marker for the module's own checks and the author's single target for player rolls, and falls back to a GM whisper. A separate "module runner" seam is dropped because the module's check posts the same pf2e card.
- Types: `turnKey`, `RECALL_TARGET_OPTION`, `holdsDevrins`/`holdsStrategist` are named once in Interfaces and reused unchanged.
