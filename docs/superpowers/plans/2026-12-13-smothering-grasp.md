# Smothering Grasp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Omox Slime Pool's Smothering Grasp blinds a grabbed or restrained creature that fails its Fortitude save and makes it hold its breath (then suffocate), all of it ending when the grab or restraint ends.

**Architecture:** One entry in #2023's grab-save table; a new `scripts/smothering-grasp.mjs` validates, matches and resolves it (one delegation line in each grab-save file, as #2369 does for its variants). The breath half is the existing `createRemainingAir(actor, { whileGrabbed: true })`; the Blinded half is a module-managed effect carrying the same flag. A new `scripts/while-grabbed.mjs` sweeps every `whileGrabbed` effect when the last Grabbed or Restrained condition goes, because today only the turn-end air tick checks it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-smothering-grasp-design.md` (#2371); builds on `docs/superpowers/plans/2026-12-12-grab-save-drain.md` (#2023) and the breath work in `scripts/save-outcome-effects.mjs` / `save-outcome-hooks.mjs` / `breath-hooks.mjs`.

## Global Constraints

- Entry (pf2e 8.7.2, Omox Slime Pool, battlecry-bestiary, level 17; hash computed from the real item; the matcher also checks `@Check[fortitude|dc:38]`, which is **not** basic): name `Smothering Grasp`, `descriptionHash` `17e8dc22e85cf2`, 1 action, no frequency.
- Requirement: the user holds a Grabbed or Restrained opponent (#2023's `heldGrabbedOrRestrained`: the live grab record plus a still-present Grabbed or Restrained condition) that does not already carry this ability's Blinded effect.
- Resolution: Fortitude DC 38 (not basic) through `deps.rollSave`; success: nothing. Failure and critical failure (the text has no worse degree): (a) the Blinded effect, (b) `createRemainingAir(target.actor, { whileGrabbed: true })` (the system's own `Effect: Remaining Air`, `5 + Con mod` rounds, unless the creature already tracks air, then its counter is kept) unless `actorDoesNotBreathe(actor)` (`npc-ability-parse.mjs` ~1157), in which case it is Blinded only. When the air runs out the existing `dropToZero` starts suffocation.
- Blinded effect: type `effect`, name `Effect: Smothering Grasp (Blinded)`, rules `[{ key: "GrantItem", uuid: conditionItemUuid("blinded"), inMemoryOnly: true }]` (the `combat-leaves.mjs` ~4250 pattern), no duration, `flags["pf2e-dungeon-crawl"] = { agentSelfEffect: true, saveOutcome: { kind: "smotheringBlind", whileGrabbed: true, sourceActorId } }` (the same `saveOutcome.whileGrabbed` flag the air effect carries, so `findSaveOutcomeEffects(actor, "smotheringBlind")` finds it).
- End of the hold: when the creature has neither Grabbed nor Restrained, every effect on it whose `saveOutcome.whileGrabbed` is true is deleted: the Blinded effect (and its granted condition), the Remaining Air effect and a suffocation marker that began from this air. The Unconscious that suffocation applied is a condition and stays (the GM wakes it); the card says so. A creature held by anyone else still Grabbed keeps the effects (the existing check reads any Grabbed or Restrained; the plural "omoxes" model is #1917's and out of scope).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2371, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| Remaining Air | pack `Effect: Remaining Air` | `effect` item, `system.badge { type: "counter", value, max }`, `flags["pf2e-dungeon-crawl"].saveOutcome = { kind: "remainingAir", whileGrabbed, submerged? }` (`createRemainingAir`, `save-outcome-effects.mjs` ~260); Task 2 Step 1 prints one on a real creature |
| suffocation marker | n/a | `effect` named `Suffocating (<ability>)`, `saveOutcome { kind: "suffocating", checks, escape }` (`startSuffocating`, ~233); the Unconscious is a separate condition |
| Grabbed / Restrained | n/a | `actor.getCondition("grabbed")` / `("restrained")` (a condition item or null) as `tickAir` reads them; the condition item deletion fires `deleteItem` with `item.type === "condition"`, `item.slug`, `item.actor` (`deleteItem` fires after the item is gone, `module.mjs` ~1641); Task 1 Step 1 confirms with a real release |
| does not breathe | n/a | `actorDoesNotBreathe(actor)` reads the `no-breath` item or a suffocation immunity from `actor.items` and `system.attributes.immunities` |
| Con modifier | `system.abilities.con.mod` | `actor.abilities.con.mod` (live prepared), already read by `createRemainingAir` |
| table entry | `data/npc-grab-save-abilities.json` | `{ key, ability: "smotheringGrasp", name, descriptionHash, requires: "heldGrabbedOrRestrained", save: "fortitude", dc: 38, blinded: { whileGrabbed: true }, holdBreath: { whileGrabbed: true }, reviewer, fixture }` |

Type branches: success, failure, critical failure; a creature that breathes vs one that does not; one already tracking air; one already Blinded by this ability; released by being freed, by the grabber's death, by the escape check; Grabbed by another creature too.

## Review Focus

- A success applies nothing; a critical failure is the same as a failure (Task 2).
- A creature that does not breathe is Blinded and gets no Remaining Air (Task 2).
- A creature already tracking air keeps its counter; a second use on a Blinded creature is not offered (Task 2).
- Releasing the creature ends Blinded and the air at once, not at the next turn end, and ends an already started suffocation marker (Task 1).
- Another effect of the creature's that is not flagged `whileGrabbed` (a different Blinded, a Drown air effect) is never touched (Task 1).
- Running out of air still starts suffocation as for other abilities (Task 1).

## Planner findings

- **`whileGrabbed` is wired for one effect only, and nothing sets it yet.** Its sole reader is `tickAir` (a turn-end check on Remaining Air, `save-outcome-hooks.mjs` ~274); no parsed ability sets `effect.whileGrabbed`, so Smothering Grasp is its first user. The spec says the check "already ends a whileGrabbed effect" and "suffocation already started ends with the hold, as for other grab-based breath effects": neither is true today (no suffocation marker carries the flag, and Blinded would wait for the victim's turn end). The plan adds the immediate sweep and carries the flag onto the suffocation marker in `dropToZero`.
- **`dropToZero` change (`breath-hooks.mjs` ~100):** before it deletes the air effects it reads whether any has `saveOutcome.whileGrabbed`; after `startSuffocating` it sets the same flag on the new `suffocating` marker. One small edit; a suffocation from any other source is unchanged.
- **The Unconscious stays** after the hold ends (RAW: suffocation drops the creature unconscious, and waking is not part of the grapple); the card tells the GM.
- **Placement:** a new small module and one-line delegations, not a new table. If #2369 has merged, put the delegations beside its variant ones.
- Ordering: edits the same grab-save files as #2367, #2368, #2369 and #2370; one at a time.

---

### Task 1: The while-grabbed sweep

**Files:**
- Create: `scripts/while-grabbed.mjs` (`sweepWhileGrabbed(actor, deps) -> { removed: number }`, `registerWhileGrabbedHooks(hooks, deps)`)
- Modify: `scripts/breath-hooks.mjs` (`dropToZero`: carry the flag to the suffocation marker), `scripts/save-outcome-hooks.mjs` (`tickAir`: call the sweep instead of its own inline check), `scripts/module.mjs` (one `safeRegister` beside the other `deleteItem` handlers ~1650)
- Test: `tests/while-grabbed.test.mjs` (new), `tests/breath-hooks.test.mjs` and `tests/save-outcome-hooks.test.mjs` (neighbours; `ls tests | grep -i "breath-hooks\|save-outcome-hooks"`)

**Interfaces:**
- Produces: `sweepWhileGrabbed(actor, { deleteEffects, announce })`: when the actor has neither Grabbed nor Restrained, deletes every effect with `flags["pf2e-dungeon-crawl"].saveOutcome.whileGrabbed === true` through `actor.deleteEmbeddedDocuments("Item", ids)` (marking them with `markModuleDeletion` so the air-restore hook ignores them, as `dropToZero` does), announces once, returns the count; a creature still Grabbed or Restrained, or with no flagged effect, is a no-op. `registerWhileGrabbedHooks` listens on `deleteItem` for a condition item with slug `grabbed` or `restrained`, active GM only, and sweeps the item's actor after one tick (`setTimeout(…, 0)`, as `devoted-guardian.mjs` defers its rechecks) so a swap from Grabbed to Restrained is not treated as a release.

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch creature with a grab and a flagged effect, release the grab and print the `deleteItem` payload for the condition (`type`, `slug`, `parent`); confirm a Grabbed-to-Restrained swap fires a delete then a create; record on the ticket. *(SKIPPED, worker 2371: no actor in the live world carries Grabbed or Restrained and a release is a write; the `deleteItem` payload shape (`type`, `slug`, `actor`/`parent`) is taken from the module's own `handleGrabConditionRemoved`, and the owner must confirm a real release live.)*
- [x] **Step 2: Write the failing tests.** `sweepWhileGrabbed` deletes a flagged Blinded effect, a flagged Remaining Air and a flagged suffocation marker when neither condition is present and leaves unflagged effects; no-op while Grabbed or Restrained; the deferral keeps a Grabbed-to-Restrained swap; `dropToZero` leaves the suffocation marker flagged when the expiring air was flagged and unflagged otherwise; `tickAir` still deletes a flagged air effect after release. Fixtures carry the live `deleteItem` shape (a condition item with `slug` and `parent`) and the flags shape. Run `npx vitest run tests/while-grabbed.test.mjs`: FAIL.
- [x] **Step 3: Implement** the module, the two small edits and the registration.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/while-grabbed.test.mjs tests/breath-hooks.test.mjs tests/save-outcome-hooks.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2371): end whileGrabbed effects when the hold ends`. *(committed; no PR opened by the worker.)*

---

### Task 2: The entry, the resolution and the live check

**Files:**
- Create: `scripts/smothering-grasp.mjs` (`graspProblems(entry)`, `graspMatches(item, entry)`, `graspTargets({ combatant, entry, pool, deps })`, `describeGraspOffer(entry, targetName)`, `applySmotheringGrasp(ctx, deps)`, `smotheringBlindSource({ sourceActor, itemName })`)
- Modify: `scripts/npc-grab-save.mjs` (`ABILITIES` + `"smotheringGrasp"` and one delegation in each of `entryProblems`, `grabSaveEntryFor`, `grabSaveTargets`, `describeGrabSaveOffer`), `scripts/npc-grab-save-apply.mjs` (delegate), `scripts/dungeon-combat.mjs` (`applyNpcGrabSave` ~13190: the deps `createBlinded`, `createAir`, `breathes`; one line each), `data/npc-grab-save-abilities.json` (the entry), `tests/fixtures/npc-self-ability-audit.json` and `tests/npc-self-parse-coverage.test.mjs` (the Smothering Grasp row and counts), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/smothering-grasp.test.mjs` (new), `tests/npc-grab-save-table.test.mjs` and `tests/npc-grab-save-offer.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 1; `createRemainingAir`, `findSaveOutcomeEffects` (`save-outcome-effects.mjs`), `actorDoesNotBreathe`, `conditionItemUuid`.
- Produces: `applySmotheringGrasp({ combatant, item, entry, target }, deps) -> { performed, text?, tone?, target?, gmNote? }` (never throws; `performed: false` only when no save could be rolled). `deps`: `rollSave(dc)`, `createBlinded(target, source) -> boolean`, `createAir(target) -> { created, rounds? } | { created: false, reason }`, `breathes(actor) -> boolean`, `hasBlindEffect(actor) -> boolean`. The card names the save, "Blinded", the air count or "does not breathe", and "ends when the hold ends".

- [x] **Step 1 (live gate, worker, read-only):** read the Omox Slime Pool's real Smothering Grasp and confirm hash `17e8dc22e85cf2` and DC 38; create `Effect: Remaining Air` through `createRemainingAir` on a scratch creature and print its flags and badge; record on the ticket. *(read-only query done 2026-12-13: live pf2e 8.7.2, the Omox Slime Pool item has 1 action, no frequency, `@Check[fortitude|dc:38]`; its text (live-processed form with ids and labels) hashes to 17e8dc22e85cf2, the same as the pack JSON; the live `Effect: Remaining Air` is an `effect` with a counter badge (min 1, max 600). The `createRemainingAir` flags on a scratch creature were not printed (a write). Live module version was 0.134.248, behind main.)*
- [x] **Step 2: Write the failing tests.** The entry loads, matches the real item and drops on a changed text or DC; offered against a held Grabbed or Restrained opponent not already Blinded by this ability and not against one that is, a free Grabbed one or an ally; resolution: success applies nothing; failure and critical failure create the Blinded effect and the air (`5 + Con mod` rounds); a creature that does not breathe is Blinded only; a creature already tracking air keeps its counter and the card says so; a failing step is a GM note and the other stands; the Blinded source has the `GrantItem` rule, no duration and the `saveOutcome.whileGrabbed` flag. Fixtures use the live Remaining Air flags and badge. Run `npx vitest run tests/smothering-grasp.test.mjs`: FAIL.
- [x] **Step 3: Implement** the module, the delegations, the deps and the entry (`limitations`: the plural omoxes are not modelled; the hold ends when no Grabbed or Restrained remains; a critical failure is read as a failure).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/smothering-grasp.test.mjs tests/while-grabbed.test.mjs tests/npc-grab-save-table.test.mjs tests/npc-grab-save-offer.test.mjs tests/npc-grab-save-apply.test.mjs tests/npc-self-parse-coverage.test.mjs`. PASS; one run of every touched file before the PR.
- [x] **Step 5: Update the audit row and counts and refresh `docs/architecture.md`** with `update-architecture-docs` (`scripts/while-grabbed.mjs`, `scripts/smothering-grasp.mjs`). Do not hand-bump `module.json`.
- [ ] **Step 6 (live gate, worker, owner-confirmed for any Foundry write):** an Omox Slime Pool grabs a PC and uses Smothering Grasp: on a failed save the PC is Blinded and gets Remaining Air; releasing the PC ends both at once; letting the air run out starts suffocation and releasing then ends the marker; a PC that does not breathe is only Blinded. Record on the ticket. *(SKIPPED, worker 2371: needs Foundry writes.)*
- [x] **Step 7: Commit** `feat(#2371): Smothering Grasp`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2371, stays open"). *(committed; no PR opened by the worker.)*

---

## Gate

- **Architecture impact:** two new small `scripts/` modules (`while-grabbed.mjs`, `smothering-grasp.mjs`); Task 2 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 6.
- **Owner-review points:** (1) hold first, then suffocate when the air runs out (the spec's reading); (2) a critical failure is read as a failure; (3) the Unconscious from suffocation stays after the hold ends; (4) the hold is "any Grabbed or Restrained", not specifically the omox's (#1917).
- **Ordering:** edits the grab-save files shared with #2367, #2368, #2369, #2370; one at a time. `breath-hooks.mjs` and `save-outcome-hooks.mjs` edits are small and local.
