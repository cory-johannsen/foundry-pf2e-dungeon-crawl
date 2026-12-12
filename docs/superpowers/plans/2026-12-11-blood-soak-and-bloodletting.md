# Blood Soak and Bloodletting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redcaps and Carl the Cobbler use Blood Soak (+4 status bonus to damage for 1 minute after a recently slain foe they helped kill) and Father Skinsaw uses Bloodletting (40 temporary Hit Points for 1 minute when a creature within 5 feet takes persistent bleed damage).

**Architecture:** Blood Soak joins #1685's reviewed corpse table (`data/npc-corpse-abilities.json`) as a new `selfEffect` effect kind, fed by two new corpse filters (`helpedKillBy`, a foe check) and a per-combat damagers record written at the tracked-damage seam and copied into the corpse record as `helpedKillBy`. Bloodletting is a #1699 trigger-table entry with a new trigger kind, `nearbyPersistentBleed`, emitted from the system's persistent-damage message, gated on a plan-time check of that message's data.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-blood-soak-and-bloodletting-design.md` (#2088; refs #1699 and #1688; Icy Protection is #2149)

## Global Constraints

- Real texts (8.7.2, each variant its own pinned hash, computed from the real items): Blood Soak, 1 manipulate action, "dips their/its cap in the blood of a slain foe. The foe must have died in the last minute, and the redcap must have helped kill it. ... a +4 status bonus to damage rolls for 1 minute", linked `Effect: Blood Soak` (rules: `FlatModifier` selector `damage`, type `status`, value 4; duration 1 minute). Two texts cover every holder: "their" (Redcap in hellbreakers-bestiary and Monster Core, Shankfingers) and "its" (Carl the Cobbler, Redcap Cavalry); the worker confirms the exact hashes and that each of those four-plus items matches one entry. The Redcap Brigade's Blood Soak (a free-action trigger with a scaling bonus) is a different text and stays left out.
- Bloodletting (Father Skinsaw, curtain-call-bestiary; free action; frequency once per round): "Trigger: adjacent to a creature that takes persistent bleed damage ... 40 temporary Hit Points for 1 minute" with linked `Effect: Bloodletting` (rule `TempHP` 40; duration 1 minute). The other eight Bloodletting texts (Sea Devil, Hamatula, Witch's Eye and Gaze, Naptha) are different abilities and stay unmodeled.
- Corpse filters: `maxAgeSeconds: 60` (inclusive, as `corpsesNear` does), adjacent to the user (the specifier's reading of the text's silence on reach, flagged for the owner), the slain creature a foe of the user (hostile to it), and `helpedKillBySelf`: the corpse record's `helpedKillBy` lists the user's combatant id.
- Damagers record: Combat flag `flags.pf2e-dungeon-crawl.damagers = { "<damaged combatant id>": ["<attacker combatant id>", ...] }`, appended (de-duplicated) when tracked damage removes HP, before the defeat step runs, so the killing blow counts. At death `writeCorpseRecord` copies the target's list into the corpse record as `helpedKillBy`. It lives and dies with the combat; a write failure is logged and never blocks damage.
- Temporary HP never lowers an existing larger value (the module's `writeLargerTempHp`); Bloodletting's effect is applied through the linked-effect path, whose `TempHP` rule the system applies as the larger of the two.
- Foundry 14 only. Deployment impact: `scripts/`, `data/`: world reload on the GM client after the update, no restart. Architecture impact: edits to existing files only. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).

## Review Focus

- A foe killed 30 seconds ago by the user is eligible; 90 seconds ago is not (inclusive at 60); a foe the user never damaged is not; a foe the user damaged but another creature killed is (Task 1 and 2 tests).
- A corpse of an ally or of a creature the user did not fight is never offered, even if the user damaged it (a charmed ally): the foe check, Task 2 test.
- The killing blow's attacker is in `helpedKillBy` (the record is written before the defeat step): Task 1 order test.
- The Redcap cannot stack the bonus by dipping twice: not offered while `Effect: Blood Soak` is active (the existing `actorAlreadyHasEffectFrom` gate; Task 2 test).
- Bloodletting fires once per round, only for a creature within 5 feet of the user (footprint-aware), only for bleed, only for persistent damage (a direct bleed hit does not), never for the user's own bleed ticks if the text excludes them ("adjacent to a creature": the user is not adjacent to itself, so its own ticks do not trigger; pin it in Task 3).

## Planner findings

- **Existing seams.** `beginOwnDamage`/`applyTrackedDamage`/`finishOwnDamage` (`npc-own-event.mjs:212-274`) already carry attacker and target for every module-driven damage; `applyTrackedDamage`'s `finally` measures `t.damaged` before the defeat handling runs (the call sites wrap damage, defeat and finish in `withOwnDamage`), so the damagers write goes there (`t.damaged > 0`, `combat = t.attacker.parent ?? t.target.parent`), not in `finishOwnDamage` which runs after the corpse is written. Damage the module does not track (persistent ticks, player-rolled damage, a system-defeated creature) is not recorded; a Redcap then simply has no kill to dip in, the safe direction (stated in the entries' reviewer notes).
- **Corpse family fit.** `descriptorFromCorpseEntry` (`npc-corpse-table.mjs`) maps an effect kind to a descriptor family (`selfHeal`, `corpseTempHp`, `corpseExtractBones`); the new kind `selfEffect { effectUuid }` maps to a new family `corpseSelfEffect` executed like `corpseTempHp` without temporary HP (`applyNpcCorpseTempHp`, `dungeon-combat.mjs:25360`; the worker mirrors it). The eligibility call is `eligibleCorpsesFor` (`:8908`), which passes filters to `corpsesNear`; the two new filters join there.
- **Reaction framework.** The #1699 trigger table (`data/npc-trigger-abilities.json`, `TRIGGERS` in `npc-trigger-abilities.mjs:17`) has no trigger for another creature's damage; `emitOwnEvent` serves the reactor's own events. The new trigger `nearbyPersistentBleed` needs its own emitter that finds every reactor within 5 feet of the damaged creature, then goes through the same table-driven reaction path as `reducedToZero`; the worker reads how `reducedToZero`'s emitter (`applyDefeatIfReducedToZero` seam / `maybeRunDeathReactionAfterSystemDefeat`) hands a reactor its entry and copies that shape.
- **Plan-time check (Task 3, Step 1) before anything is built:** the system's damage-taken message for a persistent tick must carry that it is persistent and its damage type. PF2e's persistent-damage message is a DamageRoll chat message created at the end of the afflicted creature's turn; the worker reads one from the live world (read-only; the foundry-rest skill's read calls, no mutation) or from the owner's chat history and records which field carries persistence (`flags.pf2e.context.options` entry such as `damage:category:persistent`, or `message.rolls[0].instances[].persistent`) and the type (`instances[].type` or `damage:type:bleed`). If neither field is readable, Task 3 stops: Bloodletting is left out, listed in `LEFT_OUT` with that reason, and the PR says so (the spec's fallback).
- **Audit.** `tools/npc-self-audit.mjs:198-199` map Blood Soak to 1699 and Bloodletting to 1688 and the `unmodeledTarget` group (`:142-143`) lists Blood Soak and Icy Protection; Task 4 re-points: Blood Soak and Bloodletting served (or Bloodletting left out with its reason), Icy Protection to #2149, and removes Blood Soak from the unmodeled-target list; the `npc-trigger-abilities.mjs:19` comment is updated.

---

### Task 1: The damagers record and `helpedKillBy`

**Files:**
- Modify: `scripts/corpses.mjs` (`withDamager(record, targetId, attackerId)`, `buildCorpseRecord` takes `helpedKillBy`, `writeCorpseRecord` reads the combat's list, `corpsesNear` option `helpedKillBy: <combatantId>`), `scripts/npc-own-event.mjs` (`applyTrackedDamage`: record the attacker when `t.damaged > 0`)
- Test: `tests/corpses-helped-kill.test.mjs` (new), `tests/npc-own-event.test.mjs` (extend)

**Interfaces:**
- Produces: `withDamager(record: object, targetId: string, attackerId: string): object` (pure, de-duplicating, never mutating); the corpse record gains `helpedKillBy: string[]` (empty when unknown); `corpsesNear(..., { helpedKillBy })` keeps only corpses whose record lists that combatant id; `recordDamager(combat, targetCombatant, attackerCombatant): Promise<void>` (Foundry half, in `npc-own-event.mjs`, best-effort).

- [ ] **Step 1: Write failing tests:** `withDamager` adds, de-duplicates and does not mutate; `corpsesNear` with `helpedKillBy` keeps a record listing the id and drops one that does not or has none; `buildCorpseRecord` stores the list; `applyTrackedDamage` with damage removing HP records the attacker before the defeat step runs (call-order assertion against a fake combat flag) and records nothing when no HP was lost or when the attacker is missing; a failing flag write is logged and the damage result still returns.
- [ ] **Step 2: Run** `npx vitest run tests/corpses-helped-kill.test.mjs tests/npc-own-event.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the seam call.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/corpses.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#2088: record who damaged a creature and copy it to its corpse`.

### Task 2: Blood Soak in the corpse table

**Files:**
- Modify: `scripts/npc-corpse-table.mjs` (effect kind `selfEffect { effectUuid }`, corpse fields `helpedKillBySelf`, `foeOnly`, descriptor mapping to family `corpseSelfEffect`), `scripts/dungeon-combat.mjs` (`eligibleCorpsesFor` passes `helpedKillBy` and the foe filter; the new family's executor beside `corpseTempHp`, and the vocabulary offer), `data/npc-corpse-abilities.json` (two entries), `data/schema/` corpse schema, `tests/npc-corpse-table.test.mjs`
- Test: `tests/dungeon-combat-blood-soak.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: validator accepts `corpse.helpedKillBySelf: true`, `corpse.foeOnly: true` and `effect: { kind: "selfEffect", effectUuid }` (bestiary-effects uuid) and rejects a `selfEffect` without a uuid; entries `blood-soak|their` and `blood-soak|its` (names "Blood Soak", cost 1, `corpse { maxAgeSeconds: 60, oncePerCorpse: false, helpedKillBySelf: true, foeOnly: true }`, `destroysCorpse: false`, effect `selfEffect` with the real `Effect: Blood Soak` uuid, hashes computed from the real items, reviewer notes naming the holders, the adjacency reading and the untracked-damage limit).

- [ ] **Step 1: Write failing tests:** the validator cases; both entries match their real items (Redcap and Shankfingers on the "their" entry; Carl and Redcap Cavalry on the "its" entry; the Redcap Brigade item matches neither); with fake corpses: a foe killed 30 s ago and helped by the user is offered, 90 s ago is not, a foe the user never damaged is not, one another creature killed but the user helped is offered, a non-adjacent corpse is not, an ally's corpse is not; executing applies the linked effect (+4 status to damage, 1 minute) and spends the action; not offered while the effect is active; a changed description (hash) disables it.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-blood-soak.test.mjs tests/npc-corpse-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** as listed (the executor creates the effect through the existing self-effect helper `agentSelfEffectSource`, as `corpseTempHp` does for its linked effect).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-corpse*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#2088: Blood Soak`.

### Task 3: Bloodletting (gated on the message check)

**Files:**
- Modify: `scripts/npc-trigger-abilities.mjs` (`TRIGGERS` gains `nearbyPersistentBleed`; `LEFT_OUT` comment), `scripts/dungeon-combat.mjs` (the emitter and its registration at the module's existing `createChatMessage` wiring, active-GM only), `data/npc-trigger-abilities.json` (entry `bloodletting|father-skinsaw`), the trigger schema, `scripts/npc-reactions.mjs` only if the framework needs a def for the new trigger
- Test: `tests/npc-trigger-abilities-bloodletting.test.mjs` (new), `tests/dungeon-combat-bloodletting.test.mjs` (new)

**Interfaces:**
- Produces: pure `persistentBleedFrom(message): { targetActorId, amount } | null` reading the fields Step 1 confirms; `nearbyReactors(combat, damagedCombatant, withinFeet): combatant[]`; the entry `{ trigger: "nearbyPersistentBleed", when: { withinFeet: 5, damageType: "bleed" }, effects: [{ uuid: <Effect: Bloodletting>, to: "self" }], frequencyKind: "item" }` with the real hash.

- [ ] **Step 1: The plan-time check (do first, record the result in the PR).** Read one real persistent-damage chat message (see Planner findings) and record the persistence and damage-type fields. If either is unreadable, skip Steps 2-4: add Bloodletting (Father Skinsaw) to `LEFT_OUT` with the reason, go to Task 4, and say so in the PR and on #2088.
- [ ] **Step 2: Write failing tests:** `persistentBleedFrom` on fixture messages of persistent bleed (matches), persistent fire (null), a direct bleed hit (null) and an unrelated message (null); a persistent bleed tick on a creature 5 feet from Father Skinsaw grants the effect (40 temporary HP, 1 minute) once, a second tick in the same round does nothing, the next round again; a tick on a creature 10 feet away or a non-bleed tick does nothing; the user's own bleed tick does nothing; existing larger temporary HP is not lowered; the entry matches the real item by hash and a changed text disables it.
- [ ] **Step 3: Implement** the pure reader, the emitter and the entry; frequency uses the item's own once-per-round.
- [ ] **Step 4: Run** `npx vitest run tests/npc-trigger-abilities-bloodletting.test.mjs tests/dungeon-combat-bloodletting.test.mjs tests/npc-trigger-abilities.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#2088: Bloodletting`.

### Task 4: Audit rows and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`:142-143` drop Blood Soak from the unmodeled-target list, `:198-199` re-point; Icy Protection to #2149), `tests/fixtures/npc-self-ability-audit.json` (regenerate with `UPDATE_NPC_SELF_AUDIT=1`), `tests/npc-self-parse-coverage.test.mjs` (counts with a `// #2088` comment), `module.json`

- [ ] **Step 1:** Run `npx vitest run`; fix only failures this change causes (audit counts, the unmodeled-target group size, the coverage ratchet).
- [ ] **Step 2:** Re-point the audit, regenerate the fixture, review the diff: only Blood Soak (and Bloodletting if built), Icy Protection's pointer and the totals change.
- [ ] **Step 3: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 4:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#2088: Blood Soak and Bloodletting (vX.Y.Z)`; merge with `Refs #2088`, `Refs #1699` and `Refs #1688`, no closing keyword; list the adjacency reading (owner review) and the untracked-damage limit in the PR.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: a Redcap kills a foe (or helps another creature kill it), steps next to the corpse and uses Blood Soak within the minute (+4 status to damage, 1 minute); after 90 seconds of world time or on a foe it never hurt it is not offered; a Father Skinsaw beside a creature that takes persistent bleed gains 40 temporary HP once per round (if built).
