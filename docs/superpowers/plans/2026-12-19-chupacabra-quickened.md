# Chupacabra Suck Blood and Chupar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses Suck Blood (Chupacabra, Amphibious Chupacabra, Winged Chupacabra) and Chupar (False Devil) against a creature it holds Grabbed: the victim is Drained 1 until healed, and the user is Quickened for 1 minute with an extra action usable only for Strike and Stride, seeded every turn of the minute.

**Architecture:** Two new entries in the #2367 blood-drain table (`data/npc-grab-save-abilities.json`, `ability: "bloodDrain"`, `requires: "heldGrabbed"`, `untilHealed.when: "always"`, no damage, no save) with one new optional field `quickenedMinute` that the validator knows and `applyBloodDrain` (`npc-blood-drain-apply.mjs`) runs. A new pure `scripts/quickened-minute.mjs` builds the recurring restricted-Quickened effect source from `restrictedQuickenedSource` and the existing recurring flag shape (#1967, `seedRestrictedExtraActions` already seeds a `recurring` flag every turn). `dungeon-combat.mjs` changes are deps-bag lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-chupacabra-quickened-design.md`. Refs #2739, #2367, #2023, #2369, #1574, #1967.

## Global Constraints

- **Pack texts (8.7.2, 1 action), quoted, with the plain-text `descriptionHash` (printed by the planner; the worker re-prints them in Task 1 Step 1):** Suck Blood `1213d56b4d56cd` (Chupacabra, Amphibious Chupacabra, Winged Chupacabra) and Chupar `068bdbfa36fbbb` (False Devil): "Requirements The chupacabra has a creature Grabbed Effect The chupacabra sucks blood from the grabbed creature. The chupacabra gains the Quickened condition for 1 minute and can use the extra action only for Strike and Stride actions. A chupacabra can't Suck Blood [Chupar: use Chupar] again while it is quickened in this way. A creature that has its blood drained by a chupacabra is Drained 1 until it receives healing (of any kind or amount)." No save, no damage. (The same name "Suck Blood" on the Giant Flea `16b5fc1c141609` and Flea Swarm `1b25ea24adb6a4` is a different text and stays out.)
- **Entries (spec 1):** `{ key: "grab-save|suck-blood-1213d5", ability: "bloodDrain", name: "Suck Blood", descriptionHash: "1213d56b4d56cd", requires: "heldGrabbed", untilHealed: { value: 1, when: "always" }, quickenedMinute: { restrictTo: ["strike", "stride"], minutes: 1 }, reviewer, fixture }` and the same for Chupar (`068bdbfa36fbbb`, key `grab-save|chupar-068bdb`). No `save`, `damage` or `tempHp`. `validateGrabSaveTable` (`npc-grab-save.mjs` ~40) accepts `quickenedMinute` only on `bloodDrain` with exactly `restrictTo` `["strike","stride"]` and `minutes` 1; any other value or the field on another ability is rejected. A changed text drops the entry (existing pin).
- **Requirement (spec 2):** the target is Grabbed by this creature (`heldGrabbed`: `currentGrabTargets` live record and a still-present `grabbed` condition, `npc-grab-save.mjs` ~291); Restrained is not enough (the text says Grabbed).
- **Target effect (spec 3):** Drained 1 until healed through #2367's `applyUntilHealed` (`until-healed.mjs`), `when: "always"` (no damage to gate on, as Feed on Blood); a source that already has it on the target leaves it (`"present"`, not raised).
- **Quickened (spec 4):** one effect on the user built by `quickenedMinuteSource({ name, abilityName, abilityKey, restrictTo, minutes })` in `scripts/quickened-minute.mjs`: `restrictedQuickenedSource` (`hear-and-understand.mjs` ~55) with `system.duration = { value: 1, unit: "minutes", expiry: "turn-start", sustained: false }` (the Chaotic Spawning shape, 10 rounds of the same world-time minute), the in-memory Quickened `GrantItem`, and the flag `flags[MODULE_ID].restrictedQuickened = { restrictTo: ["strike","stride"], recurring: true }` (no `round`; `seedRestrictedExtraActions`, `combat-leaves.mjs` ~2049, seeds one extra action every turn while the effect exists, and `extraActionPermits` ~147 limits it to Strike and Stride candidates by `restrictTo`) plus `flags[MODULE_ID].quickenedBy = <entry key>` and `agentSelfEffect: true`, `endsWithCombat: true` (as the source builder sets). **The extra action starts the creature's next turn** (Quickened gained mid-turn grants its extra action at the start of its next turn), matching the Middenworm precedent (#2370).
- **No stacking (spec 4), a NAMED LIMIT:** if the user already carries a `restrictedQuickened` effect of any source or the plain `quickened` condition, no second effect is created and the card says so; Drained still applies. **RAW (Quickened condition, Player Core / Archives of Nethys; as relayed by the dispatcher, not fetched directly):** a creature quickened from more than one source uses the extra action only once, but may use it for whichever source's allowed actions fit. The ideal behavior is therefore a coexisting restricted Quickened. The module cannot do that today: `seedRestrictedExtraActions` (`combat-leaves.mjs` ~2049) seeds **one extra action per restricted-Quickened effect**, so a second effect would grant two extra actions, which breaks "only once". The plan therefore keeps the blocking, and names the loss: while another restricted Quickened exists, a Strike or Stride that only this ability's source would have allowed is not granted. A follow-up (merge the seeds so overlapping sources share one action and union their `restrictTo`) would remove the limit; it is not part of this ticket (record it on #2739 and let the dispatcher file it).
- **Not again while quickened (spec 5):** the candidate builder skips an entry with `quickenedMinute` while the user carries an effect flagged `quickenedBy === entry.key`; the guard is the effect itself and ends with it (duration end or combat end).
- **Independent lifetimes (spec 6):** an HP rise on the target ends the Drained only (the existing `until-healed` hook only deletes `untilHealed`-flagged effects); the chupacabra's Quickened is untouched.
- **Display (spec 7):** the card names `Drained 1 until healed` and `Quickened for 1 minute (Strike or Stride only)` or `already Quickened (not stacked)`.
- **Left out (spec 8):** creatures whose Quickened is shaped differently.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2739, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| NPC ability item | `type: "action"`, `actions.value` 1 | the same item on a live Chupacabra; Task 1 Step 1 prints `descriptionHash(renderPlain(html))` |
| recurring flag | n/a | `effect.flags[MODULE_ID].restrictedQuickened` object `{ restrictTo: string[], recurring: true }`; read by `seedRestrictedExtraActions` from `actor.itemTypes.effect`; the turn state's `extraActions` entry is `{ count: 1, restrictTo, expiresAt: { round, turn } }` |
| duration | effect `system.duration` | `{ value: 1, unit: "minutes", expiry: "turn-start", sustained: false }`; Task 1 Step 1 confirms the minutes unit expires on a live effect by reading the Chaotic Spawning pack effect's shape (no write) |
| grab record | n/a | `currentGrabTargets(combat, user)` `{ record, target }`, target carrying `grabbed` |
| Quickened condition | n/a | `actor.conditions` with slug `quickened` (the `GrantItem` is in memory, so the live check is the effect flag, not an item) |

Type branches: Grabbed versus Restrained target; already Quickened by an effect, by a condition, not at all; the effect present versus expired; an HP rise on the target.

## Review Focus

- Offered only against a creature this one holds Grabbed, and not while its own quickened effect exists (Task 1).
- A second use cannot stack Quickened; a Quickened from another source blocks the grant but not the Drained (Task 2).
- The extra action is seeded every turn of the minute and permits only Strike and Stride (Task 2).
- A heal of the target ends Drained and leaves the Quickened; the Quickened ends with the duration or the combat (Task 2).
- A changed text disables its entry (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's wiring test loads the real table, builds a live-shaped chupacabra holding a Grabbed PC, runs the real candidate builder, executor and `seedRestrictedExtraActions` for three turns; it must **fail** while the entries, the apply branch or the guard is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** dropping `recurring` from the flag (Task 2: the second-turn seeding); offering the ability while the effect exists (Task 1); letting `restrictTo` include another kind (Task 2); stacking a second effect (Task 2); changing a pinned hash (Task 1).

---

### Task 1: The entries, the validator and the offer guard

**Files:**
- Modify: `scripts/npc-grab-save.mjs` (`entryProblems` ~40: the `quickenedMinute` field and its fence; the candidate builder ~253-300 skips an entry with `quickenedMinute` while `hasQuickenedBy(user.actor, entry.key)`), `data/npc-grab-save-abilities.json` (two entries)
- Create: `scripts/quickened-minute.mjs` (`quickenedMinuteSource`, `hasQuickenedBy`, `alreadyQuickened`)
- Test: `tests/npc-chupacabra-table.test.mjs`, `tests/quickened-minute.test.mjs`, fixture `tests/fixtures/npc-chupacabra-8.7.2.json` (the Suck Blood and Chupar items from the pack); regression `tests/npc-grab-save-table.test.mjs`, `tests/npc-blood-drain-table.test.mjs`, `tests/npc-grab-save-offer.test.mjs` (`ls tests | grep grab-save`) unchanged

**Interfaces:**
- Produces: `quickenedMinuteSource({ name, abilityName, abilityKey, restrictTo, minutes }) -> effect source` (pure; flags as in Global Constraints); `hasQuickenedBy(actor, abilityKey) -> boolean` (an effect on `actor.itemTypes.effect`, or the plain items list, with `flags[MODULE_ID].quickenedBy === abilityKey`); `alreadyQuickened(actor) -> boolean` (any effect with a `restrictedQuickened` flag, or the `quickened` condition via `actor.conditions`).

- [x] **Step 1 (live gate, worker, read-only):** on a live Chupacabra print Suck Blood's hash (expect `1213d56b4d56cd`; Chupar on a False Devil `068bdbfa36fbbb`; otherwise stop and tell the dispatcher) and cost; print the Chaotic Spawning pack effect's `system.duration` and confirm the minutes shape; paste on #2739. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (live-shaped actor with `itemTypes.effect` and `conditions`, and the compendium-shaped item list): both entries validate; `quickenedMinute` with other `restrictTo` or `minutes`, on a non-`bloodDrain` ability, or with a `save`/`damage` is rejected; a changed text drops the entry; `quickenedMinuteSource` has the minutes duration, the in-memory Quickened grant, `recurring: true`, no `round`, `restrictTo ["strike","stride"]`, `quickenedBy`, `agentSelfEffect`, `endsWithCombat`; `hasQuickenedBy` true only for the matching key; candidates: offered against a creature held Grabbed by this user, not against a Restrained-only one or a creature held by another, not while `hasQuickenedBy`, offered again once the effect is gone. FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run:** `npx vitest run tests/npc-chupacabra-table.test.mjs tests/quickened-minute.test.mjs tests/npc-grab-save-table.test.mjs tests/npc-blood-drain-table.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2739: Suck Blood and Chupar entries`).

### Task 2: Applying Drained and the recurring Quickened

**Files:**
- Modify: `scripts/npc-blood-drain-apply.mjs` (`applyBloodDrain`: after the until-healed step, `if (entry.quickenedMinute) { ... }` calling `deps.alreadyQuickened(combatant.actor)` and `deps.createEffect(combatant.actor, quickenedMinuteSource({...}))`; a failing create is a GM note and Drained stands), `scripts/dungeon-combat.mjs` (**deps-bag lines only** in the blood-drain deps (~13455-13470): `alreadyQuickened`, `createEffect` if not already present)
- Test: `tests/npc-chupacabra-apply.test.mjs`; regression `tests/npc-blood-drain-apply.test.mjs`, `tests/npc-blood-drain-wiring.test.mjs` unchanged

**Interfaces:**
- Consumes: Task 1.
- Produces: `applyBloodDrain` returns `{ performed: true, tone, text }` whose text names Drained 1 and the Quickened or "already Quickened (not stacked)".

- [x] **Step 1: Write the failing tests:** Drained 1 until healed applied through `applyUntilHealed` with the user's source; the Quickened effect created once with the Task 1 source; an already-Quickened user (effect flag, then the condition) gets no second effect and the text says so, Drained still applies; a throwing `createEffect` leaves Drained applied and adds a GM note; `seedRestrictedExtraActions` for the effect's carrier seeds one extra action `{ restrictTo: ["strike","stride"] }` on each of three successive turns and `extraActionPermits` allows a Strike candidate and a Stride candidate and refuses a cost-1 `cast` and a cost-2 candidate; an HP rise on the target (the `until-healed` handler) deletes the Drained and leaves the Quickened; the effect is removed with the combat (`endsWithCombat`, the existing cleanup). FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run:** `npx vitest run tests/npc-chupacabra-apply.test.mjs tests/npc-blood-drain-apply.test.mjs tests/npc-blood-drain-wiring.test.mjs tests/until-healed.test.mjs` and the seeding tests (`ls tests | grep -i "restricted\|extra-action"`). PASS.
- [x] **Step 4: Commit** (`#2739: Suck Blood and Chupar apply`).

### Task 3: Wiring, architecture and live check

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/npc-chupacabra-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see Wiring-red): FAIL while any wiring is absent.
- [x] **Step 2: Fix any wiring gap the test finds.**
- [x] **Step 3: Run:** `npx vitest run tests/npc-chupacabra-wiring.test.mjs tests/npc-chupacabra-apply.test.mjs tests/quickened-minute.test.mjs tests/npc-chupacabra-table.test.mjs`, the whole-scripts scan guards (the dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket. (done by hand, table in the worker report; the ticket note is left to the dispatcher)
- [x] **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file and imports); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** a Chupacabra with a PC Grabbed uses Suck Blood: the PC is Drained 1 until healed, the chupacabra shows a Quickened effect for 1 minute, and on each of its next turns the AI takes one extra Strike or Stride (never a third action of another kind); Suck Blood is not offered again while the effect lasts; healing the PC by 1 HP removes Drained and leaves the Quickened. Note results on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** (`#2739: wire Suck Blood and Chupar`).

---

## Gate

- **Architecture impact:** one new `scripts/` file and imports in `npc-grab-save.mjs` and `npc-blood-drain-apply.mjs`; Task 3 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Design points (review notes, no owner approval needed for the rows):** (1) the extra action is seeded at every turn of the minute, from the next turn on (the recurring form, matching "for 1 minute" and the Middenworm precedent); (2) Quickened from another source blocks the grant and the Drained still applies (a named limit with the rule cited in Global Constraints); (3) the "can't use again while quickened in this way" guard is the module effect itself, so it ends with the minute or the combat; (4) the extra action is limited by `restrictTo` kinds (`strike`, `stride`), not by action names, since Strike candidates carry varying names.
- **Ordering:** Task 1, then 2, then 3. The `npc-blood-drain-apply.mjs` and `npc-grab-save.mjs` edits overlap #2730 (Gnaw) and #2738 (attached drains): run those one at a time.
