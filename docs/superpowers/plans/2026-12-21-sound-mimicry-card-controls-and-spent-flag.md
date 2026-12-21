# Sound Mimicry and Luring Cry: Card Controls and the Spent Flag Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The `soundMimicry` record is deleted the moment it is spent (#3295), and the GM can correct an already-made roll from the chat card: +4 for a listener that has heard the imitated creature for 10 minutes, and -2 for a spoken name (#3294).

**Architecture:** Task 1 adds `spendSoundMimicry(combat, reason)` (`unsetFlag`, never `null`) and calls it from five defined triggers. Task 2 adds the pure rules in new `scripts/sound-mimicry-controls.mjs` and a GM-only `renderChatMessageHTML` button binding registered from `module.mjs`. The actor flags `soundMimicryListened` and `luringCrySpeaksNames` stay as the standing pre-use defaults. Nothing in `scripts/dungeon-combat.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-sound-mimicry-card-controls-and-spent-flag-design.md` (Refs #3294, #3295, #2765)

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): no edits. `sound-mimicry.mjs` never imports it (it receives the core as `core`).
- The record is combat flag `flags["pf2e-dungeon-crawl"].soundMimicry = { casterId, round, deceivedIds }`; actor flags `soundMimicryListened` (+4, `LISTENED_BONUS`) and `luringCrySpeaksNames` (-2 circumstance, the save is exactly DC +2: `entry.nameDcBonus`).
- A spent record is deleted with `unsetFlag`, leaving no `null`. v14 `unsetFlag` shows in update diffs as a truthy ForcedDeletion operator object; readers use `getFlag` (as `luringTargets` does), never the diff.
- The AI rolls the moment it acts, so the controls are CORRECTIONS that re-evaluate the roll already made; the module cannot pause an AI turn.
- GM only: the buttons render for the GM and the click re-checks `game.user.isGM`.
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the whole-`scripts/` scan guards (`grep -l readdirSync tests/*.test.mjs`, about 31 files).
- Live checks belong to the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`).

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| `combat.getFlag(MODULE_ID, "soundMimicry")` | object `{ casterId: string, round: number, deceivedIds: string[] }`; `undefined` once unset (today Luring Cry writes `null`) | n/a | `sound-mimicry.mjs:226`, `:249` |
| actor flags `soundMimicryListened`, `luringCrySpeaksNames` | boolean `true` on an UNLINKED token's synthetic actor | n/a | `flagOf(actor, ...)` in `sound-mimicry.mjs` |
| `rolled` from `core.rollSkillTotal` | `{ total: number, natural: number }` | n/a | `executeSoundMimicry` |
| listener Will DC | `actor.saves.will.dc.value` (live) else `system.saves.will.dc` (number or `{ value }`) | pack shape differs | `willDcOf` (`sound-mimicry.mjs:~150`) |
| `core.degreeVsDc(total, dc, natural)` | degree index `>= 2` is a success of the check | n/a | existing call |
| chat message flags | `message.flags["pf2e-dungeon-crawl"]` plain object | n/a | other card bindings (`ended-by-gm-card.mjs`) |
| Luring Cry record | an effect with `flags[MODULE_ID].ongoing` = the record, `grantedItemIds`, and the 24-hour immunity from `core.applyDegree` (`immuneSeconds`) | n/a | `executeLuringCry` |
| `combat.combatants` | Foundry Collection (`list(...)` helper in the file) | n/a | existing |

Fixtures: an unlinked synthetic-actor Leucrotta, the combat flag read through `getFlag`, the message flag carrying the stored rolls; a plain-Array case beside the Collection-like one.

## Review Focus

- A natural 20 or natural 1 with the +4: the degree still steps by the natural (use `degreeVsDc`, not a bare total comparison).
- A listener already deceived: the +4 button adds nobody twice.
- The record already spent (or a NEW Sound Mimicry has overwritten it): both buttons show "spent" and do nothing.
- The -2 button on a creature that already failed: nothing changes.
- A creature whose save flips to a failure after its immunity was written: the immunity is REMOVED and the failure applied exactly once.
- A second click on a used button, or two GMs clicking: one effect.
- A caster who acts with a Luring Cry right after Sound Mimicry: that action does NOT spend the record (the Luring Cry itself does, on resolution).

---

### Task 1: Spend the record on five triggers (#3295)

**Files:**
- Modify: `scripts/sound-mimicry.mjs` (add `spendSoundMimicry`, change the `null` write at ~249 and the write at ~226), `scripts/module.mjs` (turn end, defeat or removal, via `safeRegister` or the existing `updateCombat`/`updateCombatant`/`deleteCombatant` seams), and the creature-log append seam in `scripts/creature-events.mjs` (`appendEvent`, the seam `lastActionWas` reads; read it first)
- Test: `tests/sound-mimicry-spent.test.mjs`

**Interfaces:**
- Produces: `async spendSoundMimicry(combat, reason: string): boolean` unsets the combat flag when it exists (true when something was removed), never throws; `async onCasterAction(combat, combatantId, event): void` spends the record when the event is from the record's caster and is not Luring Cry; `async onCasterTurnEnd(combat, combatantId)`, `async onCasterGone(combat, combatantId)` spend it when `casterId` matches.
- Consumes: `SOUND_MIMICRY_FLAG`, `isObj`, the creature-event shape `buildEvent` makes (`{ kind: "ability", name }` is what `lastActionWas` matches).

- [ ] **Step 1: Write the failing tests** (`tests/sound-mimicry-spent.test.mjs`): (a) Luring Cry resolving leaves NO flag (`getFlag` is `undefined`, not `null`) and a spy on `unsetFlag` was called once; (b) the caster's next action being a Strike spends the record, being Luring Cry does not (the resolution does); (c) the caster's turn ending spends it; another creature's turn ending does not; (d) the caster defeated, and the caster's combatant deleted, each spend it; (e) a new Sound Mimicry that overwrites an existing record replaces it (one record, the new caster/round); (f) Sound Mimicry that deceives nobody writes NO record (`setFlag` never called) and one that deceives someone writes `deceivedIds` non-empty; (g) `spendSoundMimicry` on a combat with no record returns false and calls nothing.
- [ ] **Step 2: Run** `npx vitest run tests/sound-mimicry-spent.test.mjs tests/sound-mimicry.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `spendSoundMimicry` and the three handlers; `executeLuringCry` calls `spendSoundMimicry` instead of `setFlag(..., null)`; `executeSoundMimicry` skips the write when nobody is deceived. Wire `onCasterAction` at the creature-log append seam (one line; the log module must not import `sound-mimicry.mjs` if that makes a cycle: pass the handler through a registered callback instead), `onCasterTurnEnd` and `onCasterGone` from the module's existing combat hooks. Keep the round check and the combat-end cleanup as the safety net.
- [ ] **Step 4: Run** both files, `tests/dungeon-combat-sound-mimicry*.test.mjs` if present (`grep -l "sound-mimicry" tests/*.test.mjs`), the creature-events tests, every `dungeon-combat.mjs` source-pin test and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3295): the Sound Mimicry record is deleted when it is spent`.

### Task 2: The correction buttons on the cards (#3294)

**Files:**
- Create: `scripts/sound-mimicry-controls.mjs`
- Modify: `scripts/sound-mimicry.mjs` (each execute posts a small module card carrying the stored rolls in its message flag), `scripts/module.mjs` (one `renderChatMessageHTML` binding through `safeRegister`, pattern of `bindCurseSuppressCard` / `ended-by-gm-card.mjs`), `lang/en.json` (additive keys `PF2EDC.SoundMimicry.ListenedButton`, `.NameButton`, `.Spent`, `.Used`), `docs/architecture.md`
- Test: `tests/sound-mimicry-controls.test.mjs`

**Interfaces:**
- Produces (pure rules, no Foundry import):
  - `reevaluateListened({ total, natural, listeners: Array<{ id, dc }>, deceivedIds }, degreeVsDc): { addedIds: string[] }` re-runs `degreeVsDc(total + 4, dc, natural)` for every listener not yet deceived; `addedIds` are those now at degree >= 2.
  - `reevaluateName({ total, natural, dc }, degreeVsDc): { flips: boolean }` the save against `dc + nameDcBonus` (pass the bonus in): `flips` is true when the creature now fails (degree <= 1) where it succeeded at `dc`.
- Produces (cards): message flag `flags["pf2e-dungeon-crawl"].soundMimicryCard = { kind: "soundMimicry" | "luringCry", casterId, round, total, natural, listeners: [{ id, dc }], targets: [{ id, dc, outcome }], used: string[] }`; `bindSoundMimicryCard(message, html)` renders the buttons for the GM: one "+4: it has listened for at least 10 minutes" button on the Sound Mimicry card and one "name spoken: -2" button per deceived creature on the Luring Cry card (the `targets` array), each showing "used" after a click (`used` recorded back on the message) and "spent" with no action when the record is gone.
- Consumes: `spendSoundMimicry`'s record reader (Task 1), `core.degreeVsDc`, `core.applyDegree`, `core.createEffect`, `core.getNpcAbilityImmunityUntil` and the immunity writer the Luring Cry path already uses (read `executeLuringCry` ~273-330 for the exact calls).

- [ ] **Step 1: Write the failing tests** (`tests/sound-mimicry-controls.test.mjs`): (a) `reevaluateListened` with a listener at Will DC 5 over the total flips it only when the +4 reaches the DC; a natural 20 steps the degree up and a natural 1 down as `degreeVsDc` does; an already-deceived id is not re-added; (b) `reevaluateName` flips a success to a failure at the DC+2 boundary and does not flip a failure; (c) the Sound Mimicry button adds the newly deceived ids to the record (read back by `getFlag`), refuses (shows "spent") when the record is gone or a newer record has another caster/round; a non-GM click does nothing; a second click does nothing; (d) the Luring Cry name button, for a creature that succeeded and is now a failure, applies Fascinated and Off-Guard and the compulsion record through the same calls `executeLuringCry` uses and REMOVES the 24-hour immunity; for a creature that already failed it changes nothing; the button then reads "used"; (e) the cards carry the stored rolls, the Will DCs and the targets in their message flag; (f) the actor flags still add +4 and -2 before the roll (existing behaviour unchanged).
- [ ] **Step 2: Run** `npx vitest run tests/sound-mimicry-controls.test.mjs tests/sound-mimicry.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `sound-mimicry-controls.mjs` (the two pure rules, `bindSoundMimicryCard`, the click handlers taking `core` collaborators so the file never imports the combat core), the card posts in the two execute functions (stored rolls and DCs in the message flag), the lang keys, and register the binding in `module.mjs` via `safeRegister`.
- [ ] **Step 4: Run** the three sound-mimicry test files, the lang-key guards, every `dungeon-combat.mjs` source-pin test and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Architecture docs.** Run the `update-architecture-docs` skill: add a `#3294/#3295` paragraph to `docs/architecture.md` (new `sound-mimicry-controls.mjs`, imported by `sound-mimicry.mjs` and `module.mjs`; `spendSoundMimicry` and its five triggers) and update the `GROUPS` entry. The Mermaid block and `docs/dungeon-combat-clusters.md` are generated: never edit them.
- [ ] **Step 6: Commit** `feat(#3294): GM correction buttons on the Sound Mimicry and Luring Cry cards`.

## Gate

- Tests: the two new test files, `tests/sound-mimicry.test.mjs` and every whole-`scripts/` scan guard pass locally; CI `test` is green.
- Architecture: Task 2 Step 5 updates `docs/architecture.md`; the architecture-doc test and the `GROUPS` list stay in step with the new imports.
- Deployment impact: world reload.
- Live check (ops-verifier, zz scratch scope, `noRewards` + `holdAi`): a Leucrotta casts Sound Mimicry near two scratch listeners; the card's +4 button adds a listener within 4 of the DC; Luring Cry's name -2 button flips a succeeded listener to a failure, applying Fascinated and Off-Guard and clearing its immunity; after Luring Cry resolves the combat flag is absent (not `null`) and both cards read "spent".

## Self-review

- Spec coverage: five spent triggers and no empty record (Task 1); +4 re-evaluation, name -2 re-evaluation with immunity removal, used/spent states, GM only, actor flags kept (Task 2); architecture (Task 2).
- Left to the worker's reading, recorded in the PR: the creature-log seam for `onCasterAction` (a registered callback if a direct import would cycle).
- Types: `spendSoundMimicry`, `onCasterAction`, `onCasterTurnEnd`, `onCasterGone`, `reevaluateListened`, `reevaluateName`, `bindSoundMimicryCard` and the `soundMimicryCard` flag are named the same in every task.
