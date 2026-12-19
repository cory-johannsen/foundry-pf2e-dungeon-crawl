# Attach Record and the Attached Blood Drain Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Strike carrying the `attach` effect that hits a larger target attaches its user to the target (an attach record, Off-Guard, moving with the host, Escape, persistent bleed 1 when a draining attacher is killed or pushed away), and the eight reviewed drain abilities that need an attached host (Blood Drain, Drain Water, Drain Fat) are offered only against it.

**Architecture:** A new `scripts/attach-record.mjs` (pure record logic plus the Combat-flag store), `scripts/attach-rider.mjs` (the on-hit rider, the Off-Guard effects, following the host, the bleed, the escape) and a reviewed table `data/npc-attach-abilities.json`. The drain abilities reuse #2367's grab-save table and `applyBloodDrain` with one new requirement kind `attachedTo`. `dungeon-combat.mjs`, `combat-leaves-4.mjs` and `module.mjs` get call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-attach-record-design.md`. Refs #2738, #2367, #2023, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted; plain-text `descriptionHash` of each (printed by the planner; the worker re-prints them in Task 1 Step 1).**
  - **Attach** (passive, `actions` null): Glass River Midge and Elite `01eb1d8c8e1d6d`; Bloodseeker, Shrouded and Enraged Shrouded Bloodseeker `02b3c80c4c9efc`; Barbed Bloodseeker `1440eeb03caca3`; Giant Tick `0adb912b5e320f`; Hyacinth Lamprey `177a0b2179f443`; Bee Borer `038fa3700e9105`. Common wording: "When a <creature> hits a target larger than itself, its <legs> attach it to that creature. This is similar to Grabbing the creature, but the <creature> moves with that creature rather than holding it in place. The <creature> is Off-Guard while attached. If the <creature> is killed or pushed away while attached to a creature it has drained blood from, that creature takes 1 bleed damage. Escaping the attach or removing the <creature> in other ways doesn't cause bleed damage." (the Giant Tick says "Strikes a creature larger than itself" and "on which it has used Blood Drain"; the Lamprey says "drained water from"). **Bee Borer (different):** "When a bee borer hits a target larger than itself, its legs attach it to that creature. While attached, the bee borer moves with the creature. The bee borer and the creature it's attached to are both Off-Guard. The borer remains attached until the creature dies or Escapes (DC 19)." No bleed rule.
  - **Drain abilities (1 action, no save, "Requirements: <it> is attached to a creature"):** Blood Drain `08eaf390997c12` (Shrouded and Enraged Shrouded Bloodseeker, 1d8 untyped), `0c677fc206e35b` (Glass River Midge, 1d4), `0d578a2937b1f2` (Bloodseeker, 1d4), `178e46afc24d21` (Giant Tick, 1d4), `1a12f945ddfa27` (Elite Glass River Midge, (1d4+2)), `1f1f468603ed4a` (Barbed Bloodseeker, 1d6): "This deals <damage> untyped damage, and <it> gains temporary Hit Points equal to the damage dealt. A creature that has its blood drained by <it> is Drained 1 until it receives healing (of any kind or amount)." Drain Water `1b9df8b0401331` (Hyacinth Lamprey, 1d4 untyped, same temp HP and Drained 1 until healed). Drain Fat `1b9aa846b16296` (Bee Borer, "attached to a **living** creature", (1d8+4) untyped, **no** temporary Hit Points, Drained 1 until healed).
  - **Count:** the spec says nine entries; the pack has **eight** distinct drain texts (six Blood Drain, Drain Water, Drain Fat). The plan builds the eight; the dispatcher is told (an owner-review point). The Gluttonous Geode, Grindylow (Clinging Suckers, grab-based), Shadow Wisp and Soulrider attach texts differ and are left out (spec 10).
- **Deviation from the spec (planner's reading, owner-review):** the spec stores the attach as an `attached: true` entry in the existing grab record. Reading the code, every grab reader (`grabRecordOf` takes the first entry, `storeGrab` with `single` replaces the others, `currentGrabTargets` requires a Grabbed or Restrained condition the host does not have, carry and release code walk the list) would then see an entry that is not a hold. The plan keeps the **same lifecycle and the same clearing points** but stores the attach in its own Combat flag (`attachRecord`, `{ [attackerId]: entry }`, one per attacher) in `attach-record.mjs`, and clears it where `clearGrabsInvolving` is called (the defeat path, `dungeon-combat.mjs` ~5905) plus combat end. Behavior is as the spec describes.
- **Reviewed attach table (new `data/npc-attach-abilities.json`):** entries `{ key: "attach|<slug>", name: "Attach", descriptionHash, strike: "<melee item slug>", offGuard: "attacker" | "both", escapeDc: null | 19, bleedOnEnd: true | false, drain: "Blood Drain" | "Drain Water" | "Drain Fat", reviewer, fixture: { name, descriptionHash } }` pinned by hash; validator, load/get/set and matcher after `npc-drain.mjs` (`drainEntryFor`). The Strike is the melee item whose `attackEffects` contain `attach` (Barbed Leg, Hypostome, Mandibles, Chelicerae); a changed text drops the entry.
- **Setting the attach (spec 2, 3):** a hit (`success` or `criticalSuccess`) by a Strike whose item carries `attach` in `system.attackEffects.value`, by a creature that owns the matching reviewed Attach item, on a target **strictly larger** (`sizeRank(host) > sizeRank(attacker)`, `area-move.mjs` ~25) sets the record `{ attackerId, hostId, hostActorUuid, limb, escapeDc, drained: false, round, bleedOnEnd }`; an equal or smaller target sets nothing. One attach per attacher: a new record replaces the old (Off-Guard and the record are cleared first, no bleed). The host gets **no** Grabbed or Restrained and moves freely. The rider is called beside `resolveDrainBloodRider` at both Strike seams (`dungeon-combat.mjs` ~6936 and ~10512) as `await resolveAttachRider(combat, combatant, target, strike, outcome, attachRiderDeps(combat, combatant));` and also from Angry Barbs' Strike (no extra work: it uses the same Strike seam).
- **Off-Guard (spec 4):** a module effect on the attacker (`flags[MODULE_ID].attachOffGuard = { attackerId }`), granting Off-Guard in memory (the `untilHealedEffect` GrantItem pattern, `until-healed.mjs` ~39); Bee Borer entries (`offGuard: "both"`) also put one on the host. Removed with the record.
- **Moving with the host (spec 5):** `updateToken` (active GM), a host token's `x`/`y` change moves the attacher's token (`{ teleport: true }`, no animation race, per #141/#87) to the free square adjacent to the host's new footprint nearest the attacker's old square (`fallbackLanding` / the free-cell helper of `combat-leaves.mjs` ~2320; Task 2 Step 1 confirms its signature); no free square: the record stands and the GM gets a note. A large host's footprint is read from the token's `width`/`height`.
- **Escape (spec 6):** the host's Escape is Athletics or Acrobatics against the entry's `escapeDc` (Bee Borer 19) else `grabEscapeDc(attacker, record)` (`combat-primitives.mjs` ~1037, the attacker's Athletics DC). **AI host:** a new candidate `escapeAttach` (1 action) built like `swallowEscapeCandidates` (`combat-leaves-3.mjs` ~2209: a player character gets none), dispatched like `escapeSwallow` (`dungeon-combat.mjs` ~16578) through `executeAttachEscape`. **Player host:** the GM adjudicates as for a swallow, and the escape card is also read: `handleAttachEscape(message)` on `createChatMessage` (the `handleEscapeCritFail` shape, `dungeon-combat.mjs` ~3363: `context.type === "skill-check"`, option `action:escape`, `outcome` success or critical success, the roller is a host with a record) clears it. Escape clears the attach and causes **no** bleed.
- **Bleed (spec 7):** `bleedOnEnd` entries only. If the record's `drained` is true and the attacker is **killed** (the defeat path) or **pushed away** (`pushTokenAway`, `combat-leaves-4.mjs` ~1990, a one-line call-through when the pushed creature is an attacher) while attached, the host takes **1 persistent bleed damage**. **RAW (checked, #2738 review):** bleed damage is persistent damage by rule (Core Rulebook p. 452 as quoted at https://paizo.com/threads/rzs42oza: "bleed damage... This is persistent damage that represents loss of blood"; secondary source, the Archives of Nethys entry was not reached); the Lamprey's and Geode's own text reads "takes 1 persistent bleed damage"; and the installed pf2e 8.7.2 system treats every damage instance of type bleed as persistent (`pf2e.mjs` `DamageInstance`: `this.persistent = i.includes("persistent") || i.includes("bleed")`, ~1425), so the pack formula `1[bleed]` already yields persistent bleed 1. The plan therefore applies a `1[bleed]` `DamageRoll` through `target.actor.applyDamage`, which makes the system create the `persistent-damage` condition (flat DC 15 recovery, Medicine, ends at full HP; a bleed immunity or an existing stronger bleed follows the system's rules). It is **not** an immediate flat 1 damage. Task 2 Step 1 reads the system source (no live write) to confirm `applyDamage` of a persistent bleed instance creates the condition, and notes any gap. Other endings (Escape, removal, the host leaving or being defeated, combat end) cause none. Bee Borer: never.
- **`drained` (spec 7):** set true by the successful Blood Drain, Drain Water or Drain Fat (`applyBloodDrain` returned `landed`), through `markDrained(combat, attackerId)` from the drain executor branch.
- **Drain abilities (spec 8):** eight entries in `data/npc-grab-save-abilities.json` (`ability: "bloodDrain"`, `requires: "attachedTo"`, `untilHealed: { value: 1, when: "damaged" }`, `damage: { formula, type: "untyped" }`, `tempHp: { when: "always" }` for the seven that give temp HP, none for Drain Fat; Drain Fat `livingTarget: true`, which the validator already knows). `REQUIRES` and `BLOOD_DRAIN_REQUIRES` (`npc-grab-save.mjs` ~16, ~21) gain `attachedTo`; the candidate builder (~253-300) honours it through `attachedHostOf(combat, user.id)` returning the host combatant (alive, in the combat, record still current), so the ability is offered only against the creature it is attached to and no other.
- **Display (spec 9):** the card names the attach, the Off-Guard and the bleed (when it ends: killed or pushed).
- **Left out (spec 10):** attachers whose text differs; attaching to a target not larger.
- **Live shapes** are in the table below. Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). New code outside `dungeon-combat.mjs` (#2388). Refs #2738, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Strike `attackEffects` | `melee` item `system.attackEffects.value` Array of slugs | the same Array on the live item (`strike.item.system.attackEffects.value`, as `resolveDrainBloodRider` reads it, ~59); Task 2 Step 1 prints it for a live Bloodseeker |
| token size | `system.traits.size.value` (`"tiny"`, `"med"`, `"lg"`, `"huge"`, `"grg"`) | `actor.system.traits.size.value`; the module reads it through `actorSizeOf` (`combat-primitives.mjs` ~2638); a Medium PC against a Tiny midge |
| attach record | n/a | `combat.getFlag(MODULE_ID, "attachRecord")` plain object keyed by attacker combatant id; written with `forcesWriteValue` as the grab flag is (`dungeon-strike-riders.mjs` ~375), so deletions persist |
| token move | n/a | `updateToken` `changes.x`/`changes.y` numbers (pixels) with `tokenDoc.width`/`height` in grid squares and `scene.grid.size` |
| Escape card | n/a | `message.flags.pf2e.context` `{ type: "skill-check", options (Array), outcome }`, `message.speaker.token` (as `handleEscapeCritFail` reads) |
| effect item | n/a | embedded `effect` with `flags[MODULE_ID]`, `GrantItem` `inMemoryOnly` of the Off-Guard condition (the `untilHealedEffect` shape) |

Type branches: equal, smaller and larger hosts; Strike hit, critical hit, miss; Bee Borer versus the bleed attachers; drained and undrained killed attacker; pushed attacker; host defeated, attacker defeated; AI and player host Escape; free and no free adjacent square; attached host versus any other creature for the drain offer.

## Review Focus

- A hit on an equal or smaller target never attaches; a miss never attaches (Task 2).
- The drain abilities are offered only against the host this creature is attached to, never against another creature in reach (Task 3).
- A drained attacker killed or pushed away gives the host persistent bleed 1; an undrained one, an escaped one and a Bee Borer never do (Task 2).
- The attacker follows the host and, with no free adjacent square, the record stands with a GM note (Task 2).
- One attach per attacher; either creature leaving or being defeated, and combat end, clear the record and its Off-Guard effects (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test sets a live-shaped Bloodseeker with a hit on a Medium host through the real Strike seam, checks the record and Off-Guard, then the real candidate builder offers Blood Drain only against the host, then the real defeat and push seams bleed the host; it must **fail** while the table, the rider call, the `attachedTo` requirement or either seam line is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** attaching to an equal-size target (Task 2); bleeding on Escape (Task 2); bleeding an undrained attacker (Task 2); offering Blood Drain against a non-host (Task 3); dropping the follow-the-host hook (Task 2); changing a pinned hash (Tasks 2 and 3).

---

### Task 1: The record and the reviewed attach table

**Files:**
- Create: `scripts/attach-record.mjs` (`ATTACH_FLAG`, `readAttaches`, `attachOf`, `attachedHostOf(combat, attackerId)`, `setAttach`, `markDrained`, `clearAttach`, `clearAttachesInvolving(combat, combatantId) -> removed[]`, `isLarger(attackerActor, hostActor)`), `data/npc-attach-abilities.json` (six entries, one per Attach hash in Global Constraints; the Bloodseeker family shares `02b3c80c4c9efc`)
- Create: `scripts/npc-attach.mjs` (`validateAttachTable`, `loadAttachTable`, `getAttachTable`, `setAttachTable`, `attachEntryFor(item, table)`)
- Test: `tests/attach-record.test.mjs`, `tests/npc-attach-table.test.mjs`, fixture `tests/fixtures/npc-attach-8.7.2.json` (the Attach items and the eight drain items from the pack)

**Interfaces:**
- Produces: `setAttach(combat, attacker, host, { limb, escapeDc, bleedOnEnd, offGuard }) -> Promise<void>` (replaces the attacker's old record); `attachedHostOf(combat, attackerId) -> combatant | null` (the host in the combat, not defeated, with an actor; null for a stale record); `clearAttach(combat, attackerId) -> Promise<entry | null>` returns the removed entry; `clearAttachesInvolving(combat, combatantId) -> Promise<entry[]>` removes records where the id is attacker or host and returns them; `isLarger(a, h) -> boolean` (strict size rank).

- [x] **Step 1 (live gate, worker, read-only):** on a live Bloodseeker and a live Bee Borer print each Attach and drain item's `descriptionHash(renderPlain(html))` (expect the hashes in Global Constraints; if any differs, stop and tell the dispatcher) and the `attackEffects` of its Strike; paste on #2738. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** table: each entry validates; a changed text, a missing `strike`, `escapeDc` on a non-Bee entry or `bleedOnEnd` true on the Bee Borer is rejected; `attachEntryFor` matches by hash and drops a changed text; record: `setAttach` stores one record per attacher, a second replaces the first; `attachedHostOf` is null when the host is defeated, missing, or the record is absent; `clearAttachesInvolving` removes records where the id is the attacker or the host and returns them; `markDrained` sets only that record; `isLarger` is false for equal and smaller sizes, true for Medium against Tiny, and false for an unreadable size (fail closed); the flag write goes through `forcesWriteValue` so a cleared key persists. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/attach-record.test.mjs tests/npc-attach-table.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2738: attach record and table`).

### Task 2: The rider, following, escape and bleed

**Files:**
- Create: `scripts/attach-rider.mjs` (`resolveAttachRider`, `attachOffGuardEffect`, `followHost`, `endAttach`, `bleedHost`, `escapeAttachCandidates`, `executeAttachEscape`, `handleAttachEscape`, `registerAttachHooks`)
- Modify: `scripts/dungeon-combat.mjs` (**call-through only:** the rider line beside both `resolveDrainBloodRider` calls (~6936, ~10512); in the defeat path (~5905) `await endAttachesOnDefeat(combat, target, attachRiderDeps(combat, combatant))` after `clearGrabsInvolving`; the `escapeAttach` dispatch branch beside `escapeSwallow` (~16578); `attachRiderDeps`; the `escapeAttach` entry in the vocabulary entries line, the candidate dispatch line and `form-state.mjs` as `buildFeatVocabulary` requires, the same four places used for a new candidate kind), `scripts/combat-leaves-4.mjs` (`pushTokenAway` ~1990: one line `await attachOnPushed(combat, target, deps)` when the pushed creature is an attacher), `scripts/module.mjs` (`registerAttachHooks` through `safeRegister`: `updateToken` for following, `createChatMessage` for `handleAttachEscape`, and `deleteCombat`/`combatEnd` clearing)
- Test: `tests/attach-rider.test.mjs`, `tests/attach-escape.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `resolveAttachRider(combat, combatant, target, strike, outcome, deps) -> Promise<{ attached: boolean, note?: string } | null>` (null when the rider does not apply: a miss, no `attach` effect, no reviewed Attach item, or not larger); `endAttach(combat, attackerId, cause, deps) -> Promise<{ bled: boolean }>` with `cause` one of `killed`, `pushed`, `escaped`, `removed`, bleeding only for `killed` and `pushed` when `record.drained && record.bleedOnEnd`; `deps = { createEffect, deleteEffects, applyDamage(target, formula, type) , moveToken(combatant, cell), freeAdjacentCell(combat, host, from), whisper(html), rollEscape(combatant, dc) }`; never throws (a failing step is a GM note and the earlier steps stand).

- [x] **Step 1 (live gate, worker):** read the installed system (`pf2e.mjs` `DamageInstance` ~1425 and the actor `applyDamage` path) and confirm that applying a `1[bleed]` DamageRoll creates the `persistent-damage` condition with `system.persistent.damageType` `bleed` (no live write; note any gap on #2738); confirm `fallbackLanding`'s signature in `combat-leaves.mjs` ~2320 and how it reports no free square; print a live `updateToken` `changes` for a host drag and the Escape card context for a player host (`message.flags.pf2e.context`); a throwaway-actor write is **not** needed and is not made. Paste on #2738. (system source read locally, no live write; the live prints are skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (live-shaped combat, tokens, actors and the compendium shapes): hit and critical hit on a larger target set the record and create the Off-Guard effect (the host's too for the Bee Borer); a miss, an equal or smaller target, a Strike without `attach`, an unreviewed text and a missing Attach item set nothing; a second attach replaces the first and clears its effects; the host's token moving moves the attacher to a free adjacent square, with none free the record stays and a GM whisper is sent, and a move by an unrelated token does nothing; `endAttach` applies persistent bleed 1 for `killed` and `pushed` when drained, never for `escaped`, `removed`, an undrained attacker or the Bee Borer; the defeat path (attacker killed) bleeds, the host defeated clears with no bleed; `pushTokenAway` of an attacher bleeds; the AI host gets `escapeAttach` only when attached, not a player character, rolls Athletics or Acrobatics (the better) against `escapeDc` 19 for the Bee Borer and the attacker's Athletics DC for the others; success clears with no bleed, failure leaves it; a player's Escape card of success clears, a critical failure or an unrelated roller does not and the card is handled once. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/attach-rider.test.mjs tests/attach-escape.test.mjs tests/attach-record.test.mjs`, neighbours `tests/dungeon-strike-riders*.test.mjs`, `tests/drain-blood-rider*.test.mjs` unchanged. PASS.
- [x] **Step 5: Commit** (`#2738: attach rider, following, escape and bleed`).

### Task 3: The attached drain abilities

**Files:**
- Modify: `scripts/npc-grab-save.mjs` (`REQUIRES`, `BLOOD_DRAIN_REQUIRES` + `attachedTo`; the candidate builder honours it through `attachedHostOf`), `data/npc-grab-save-abilities.json` (eight entries), `scripts/dungeon-combat.mjs` (**call-through only:** in the blood-drain execute branch (~13426-13455) after a landed drain, `if (entry.requires === "attachedTo") await markDrained(combat, combatant.id);`)
- Test: `tests/npc-attached-drain-table.test.mjs`, `tests/npc-attached-drain-apply.test.mjs`; regression `tests/npc-blood-drain-table.test.mjs`, `tests/npc-blood-drain-apply.test.mjs`, `tests/npc-blood-drain-wiring.test.mjs`, `tests/npc-grab-save-table.test.mjs` unchanged

**Interfaces:**
- Consumes: Task 1's `attachedHostOf`, `markDrained`; #2367's `applyBloodDrain`.
- Produces: the eight reviewed entries, each with `requires: "attachedTo"`.

- [x] **Step 1: Write the failing tests:** table: the eight entries validate, damage formulas match the texts (1d4, 1d4, 1d4, (1d4+2) as `1d4+2`, 1d6, 1d8, 1d4, `1d8+4`), temp HP for seven and none for Drain Fat, Drain Fat `livingTarget`; `attachedTo` is rejected on a non-`bloodDrain` ability; a changed text drops its entry; candidates: offered for an attached creature against its host only, not against another creature in reach, not when unattached, not when the record is stale (host defeated), Drain Fat not against a non-living host (undead or construct, `isLivingActor`); apply: damage, temp HP equal to the damage dealt, Drained 1 until healed (#2367), the record marked `drained` after a landed drain and not after a failed one. FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run:** `npx vitest run tests/npc-attached-drain-table.test.mjs tests/npc-attached-drain-apply.test.mjs tests/npc-blood-drain-table.test.mjs tests/npc-blood-drain-apply.test.mjs tests/npc-blood-drain-wiring.test.mjs tests/npc-grab-save-table.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#2738: attached drain abilities`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/attach-record-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see Wiring-red): FAIL while any wiring is absent.
- [x] **Step 2: Fix any wiring gap the test finds** (the call-through lines and hook registrations were added in Tasks 2 and 3).
- [x] **Step 3: Run:** `npx vitest run tests/attach-record-wiring.test.mjs tests/attach-rider.test.mjs tests/attach-escape.test.mjs tests/attach-record.test.mjs tests/npc-attach-table.test.mjs tests/npc-attached-drain-apply.test.mjs`, the whole-scripts scan guards (the dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [x] **Step 5: Architecture:** `update-architecture-docs` (three new `scripts/` files, new imports and hook registrations); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** a Bloodseeker hits a Medium PC: Off-Guard on the bloodseeker, no condition on the PC; the PC walks and the bloodseeker follows to an adjacent square; Blood Drain is offered only against the PC and gives Drained 1 until healed and temp HP; killing the bloodseeker bleeds the PC for 1 (an undrained one bleeds nothing); a Bee Borer on a PC puts Off-Guard on both and the PC's Escape (DC 19) clears it with no bleed; an AI host escapes the same way. Note results on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** (`#2738: wire the attach record`).

---

## Gate

- **Architecture impact:** three new `scripts/` files, a new reviewed table, new hooks and a new candidate kind; Task 4 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) the attach is stored in its own Combat flag, not as an entry of the grab record (the spec's wording), because every grab reader would otherwise read a host that is not Grabbed as held; same lifecycle and clearing points; (2) eight distinct drain texts exist, the spec says nine; (3) the module places the attacher in a free square adjacent to the host's new position (the rules say only that it moves with the host); (4) the bleed is persistent bleed 1 (RAW checked and cited in Global Constraints; the earlier flat reading was withdrawn); (5) "pushed away" is detected only for the module's own push (`pushTokenAway`); a push by hand is a GM adjudication; (6) a player host's Escape is read from the Escape card, and the GM may also clear it.
- **Ordering:** Task 1, then 2, then 3; Task 3 needs only Task 1. `dungeon-combat.mjs`, `combat-leaves-4.mjs` and `module.mjs` seams overlap other open plans (#2730's hook registration, #2162, #2163): run one at a time.
