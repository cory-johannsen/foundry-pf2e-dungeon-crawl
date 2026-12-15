# Share Life While Bonded Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While a guardian (Chakanaj, Tattoo Guardian, Thorn Guardian) is `bonded` with a host, the host takes half of the Hit Point damage it takes and the guardian takes the rest, with none of the guardian's resistances, weaknesses or immunities applied.

**Architecture:** A new module `scripts/share-life.mjs`: a pure `splitDamage` and a `preUpdateActor`/`updateActor` pair on the stashed-HP pattern of `scripts/fated-duel-guards.mjs`, registered with the bond hooks (`registerBondHooks`, `scripts/bond-lifecycle.mjs` ~429). After the system lands a hit on a bonded host, the host's HP is put back to what it would be after only its half and the guardian's HP is written down by the remainder; both writes carry an update option so the pair does not split its own writes. No system damage code is touched.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-guardian-share-life-design.md` (#2359); builds on `docs/superpowers/plans/2026-12-12-guardian-bond-lifecycle.md` (#2011) and #1673's `scripts/bond.mjs`.

## Global Constraints

- Acts only on the active GM's client, only when the damaged actor is the host of a guardian whose bond record is `state: "bonded"` with a live host token (`readBond`, `bondedWithHost`, `bondTargetToken`, `scripts/bond.mjs`), the guardian is alive (HP > 0 and its combatant not defeated), and the update is not one of this module's own writes (options `pf2edcShareLifeRevert`/`pf2edcShareLifeGuardian` absent). A `free` guardian, a defeated or deleted host (the guardian is already freed by #2011) and a guardian at 0 HP have no effect. There is no 10-minute duration and no 30-ft range (shared space).
- D = damage that landed on the host after its own resistances: `options.damageTaken` when it is a positive number (PF2e sets it to `totalApplied`, `pf2e.mjs` ~33929, temporary HP absorption included), else the net drop `(before.value + before.temp) - (after.value + after.temp)` from the stashed before-state; heals (`damageTaken <= 0` or a net rise) and non-HP updates are ignored. A single update with several sources is split once on that net D.
- Split: the host takes `floor(D / 2)` and the guardian takes `D - floor(D / 2)`. The host's half is applied to its pre-hit state, temporary HP first, `hp.value` not below 0; the host is written back to that state (`system.attributes.hp.value` and `.temp`). The guardian's remainder is a plain write on its actor, temporary HP first, `hp.value` not below 0, with no resistance, weakness or immunity applied.
- If the host or the guardian reaches 0 HP, that split is still resolved in full; later hits are not split (the guardian-alive check above, and #2011 frees the guardian when the host is defeated). The guardian's own HP loss is never split again (its actor is not a host; the option guards a guardian that is also a host).
- A GM-only chat line (whisper) names the host, the guardian, the damage and each share.
- Recorded deviation D1 (owner decision on #2359, 2026-12-14, option c): the split is of the damage that LANDED on the host after its own immunities, weaknesses and resistances (`options.damageTaken`, else the stashed net drop). RAW (Share Life: "The target takes half damage from all effects that deal Hit Point damage, and you take the remainder of the damage. When you take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage") and the pf2e order is halve FIRST, then the host's IWR. Example: the host has resistance 5 to fire and takes 20 fire damage. RAW: the host takes 10, resists 5 and loses 5; the guardian takes 10. This plan: 15 lands, the host loses 7 and the guardian 8. The two agree when no host IWR applies. A follow-up ticket covers the RAW order.
- Foundry 14 only. `scripts/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2359, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| HP | `system.attributes.hp { value, max, temp, ... }` | `actor.system.attributes.hp` numbers on the prepared actor (the fated-duel guard reads `.value` the same way); `temp` is a number (0 when none) |
| the change | n/a | `preUpdateActor(actor, changes, options)` / `updateActor(actor, changes, options)`: `changes.system.attributes.hp.value` (and `.temp`) are the new numbers; `options.damageTaken` is a number PF2e sets on a damage application (`pf2e.mjs` ~33929, `totalApplied`, positive for damage, negative for healing) |
| bond record | n/a | `guardian.actor.getFlag(MODULE_ID, "bond")` `{ hostTokenId, state: "bonded" \| "free" }` (`readBond`); the guardian's token is `hidden` while bonded |
| host to guardians | n/a | `guardiansBondedTo(scene, hostTokenId)` (`bond-lifecycle.mjs`, exported by this plan) returns the guardian token documents |
| combatant | n/a | `token.combatant?.isDefeated` boolean; `actor.statuses` a Set (`has("dead")`) |

Type branches: damage vs heal; `damageTaken` present vs absent (net drop); temporary HP on host and on guardian; odd vs even D; a bonded vs a free guardian; the host or the guardian reaching 0; a host with two bonded guardians (the split goes to the first live one only); a player-owned host vs an NPC host.

## Review Focus

- A heal, a non-HP update and a temp-HP-only gain are never split (Task 1).
- Odd damage: 5 damage gives the host 2 and the guardian 3; the shares always sum to D (Task 1).
- Temporary HP on the host and on the guardian are consumed first on each side (Task 1).
- The guardian's own write and the host's put-back never recurse (Task 2).
- A free guardian, a dead guardian or a defeated host changes nothing (Task 2).

## Planner findings

- **`options.damageTaken` is the clean D.** The system's own damage application sets it to the applied total, including the part temporary HP absorbed, so the plan uses it first and the stashed before-state only as a fallback (the fated-duel guard uses the same two sources).
- **Temporary HP matters for the put-back.** The fated duel guard restores only `hp.value`; Share Life must restore `value` and `temp` together or the host's temp HP would be lost, so the stash holds both and the split is computed on the pair.
- **`guardiansBondedTo` is private to `bond-lifecycle.mjs`;** Task 2 exports it (one word) rather than duplicating the scan.
- **Rounding is the spec's call:** the host takes the rounded-down half. Noted for the owner.
- No shipped entry text is pinned (Share Life is read from the table of bond abilities by #2011, not matched here), so no `descriptionHash` is added.

---

### Task 1: The split

**Files:**
- Create: `scripts/share-life.mjs` (`splitDamage`, `landedDamage`, `isSplitEligible`)
- Test: `tests/share-life.test.mjs` (new)

**Interfaces:**
- Produces: `landedDamage({ damageTaken, before, after }) => number` (0 for a heal or no HP change); `splitDamage({ damage, host: { value, temp }, guardian: { value, temp } }) => { host: { value, temp }, guardian: { value, temp }, hostTaken, guardianTaken, hostZero, guardianZero }` (host half `floor(damage / 2)` from the pre-hit host state, guardian remainder from its current state, temp first, never below 0); `isSplitEligible({ bondState, hostLive, guardianHp, guardianDefeated, ownWrite }) => boolean`.

- [x] **Step 1 (live gate, worker, read-only):** on a scratch bonded guardian and host print `host.system.attributes.hp` (with temp) before and after a damage application and `options.damageTaken` (via a `preUpdateActor`/`updateActor` probe or the system's chat card); record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests.** `splitDamage`: D 5 gives host 2 and guardian 3; D 4 gives 2 and 2; D 1 gives host 0 and guardian 1; temp HP: host `{value 20, temp 3}` taking half 4 loses 3 temp then 1 value, a guardian with temp 2 taking 3 loses 2 temp then 1 value; the guardian never goes below 0 and `guardianZero` is true at 0; the shares sum to D; `landedDamage`: `damageTaken` 7 gives 7, a negative `damageTaken` gives 0, a net drop from a stash `{value 10, temp 2}` to `{value 6, temp 0}` gives 6 when `damageTaken` is absent, a rise gives 0; `isSplitEligible` is false for a free bond, a gone host, a guardian at 0 HP, a defeated guardian and an own write. Fixtures carry the live HP object with `temp` beside plain numbers. Run `npx vitest run tests/share-life.test.mjs`: FAIL.
- [x] **Step 3: Implement** the three pure functions.
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/share-life.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2359): Share Life damage split`.

---

### Task 2: The hooks, the writes and the card

**Files:**
- Modify: `scripts/share-life.mjs` (`stashShareLifeHp(actor, changes, options)`, `handleShareLifeHpChange({ actor, changes, options, deps })`), `scripts/bond-lifecycle.mjs` (export `guardiansBondedTo`; `registerBondHooks` registers the pair), `scripts/module.mjs` only if the registration needs an ordering note (the pair registers after the fated duel pair, `module.mjs` ~1255)
- Test: `tests/share-life-hooks.test.mjs` (new), `tests/bond-lifecycle.test.mjs` (the registration test; `ls tests | grep -i bond`)

**Interfaces:**
- Consumes: Task 1, `readBond`/`bondedWithHost` (`bond.mjs`), `guardiansBondedTo`.
- Produces: `stashShareLifeHp(actor, changes, options)` (when `changes.system.attributes.hp` sets `value` or `temp` and the actor has a bonded guardian on its scene, stores `options.pf2edcShareLifeBefore = { value, temp }`); `handleShareLifeHpChange(...) => Promise<{ handled, split }>` (active GM only, never throws: resolves D, finds the first live bonded guardian of the host's token, writes the host back with `{ pf2edcShareLifeRevert: true }`, writes the guardian with `{ pf2edcShareLifeGuardian: true }`, whispers the card; a failed guardian write restores nothing and posts a GM note).

- [x] **Step 1: Write the failing tests.** A hit of 10 on a bonded host with a live guardian: the host is restored to take 5 and the guardian loses 5; a hit with `damageTaken` absent uses the stashed net drop; a heal is untouched; the host's put-back and the guardian's write (own options) are not split again; a free guardian, a guardian at 0 HP, a defeated host and a non-GM client change nothing; a hit that takes the host to 0 resolves the split and the next hit is not split (host defeated, guardian freed by #2011's hook); a hit that takes the guardian to 0 resolves and later hits are not split; two bonded guardians split to the first live one; a failed guardian write leaves the host put back and posts a GM note (never throws); the whisper names host, guardian and shares; `registerBondHooks` registers `preUpdateActor` and `updateActor`. Fixtures use the live HP-with-temp object and the Set `statuses`. Run: FAIL.
- [x] **Step 2: Implement** the pair, the export and the registration (the whisper uses `whisperGmContent` as `bond-lifecycle.mjs` already does).
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/share-life-hooks.test.mjs tests/share-life.test.mjs tests/bond-lifecycle.test.mjs` plus the bond neighbours (`ls tests | grep -i "bond"`) and `tests/fated-duel-guards.test.mjs` (the two actor-hook pairs must not interfere). PASS.
- [x] **Step 4 (live gate, worker, owner-confirmed for any Foundry write):** with a Chakanaj bonded to a scratch host, damage the host: the host keeps half, the guardian's HP drops by the rest, the GM gets the whisper; record on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 5: Commit** `feat(#2359): bonded guardians share the host's damage`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2359, stays open").

---

## Gate

- **Architecture impact:** one new `scripts/share-life.mjs` imported by `bond-lifecycle.mjs`; `docs/architecture.md` is refreshed in the same PR with `update-architecture-docs` (Task 2 Step 3 notes it; the import is a new edge).
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a bonded Chakanaj and its host: damage the host: it keeps half (rounded down), the guardian loses the rest with no resistances applied, temp HP first on each side, a GM whisper names the amounts; a heal is untouched; a free guardian has no effect; the host reaching 0 frees the guardian.
- **Owner-review points:** (1) the split is of the damage that landed after the host's own resistances; (2) the host takes the rounded-down half and the guardian the rest; (3) net drop per update when `damageTaken` is absent.
