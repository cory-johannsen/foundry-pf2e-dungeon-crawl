# Vomit Stolen Items on Claiming an Extradimensional Item Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the Nalfeshnee's Claim Wealth claims an item that has the `extradimensional` trait, the demon vomits up everything it holds, the triggering item included, as one vomit loot token at its own square.

**Architecture:** `claimItems` (`scripts/stolen-items.mjs`) stores the claim as today and also reports which claimed items carry the trait; `runClaimWealth` (`scripts/npc-prose-execute.mjs` ~597) then calls `releaseStolenItems` with a new reason `extradimensional` through a dependency. `releaseStolenItems` gains a reason string and an optional `triggeredBy` item name for the GM whisper; nothing else in it changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-vomit-on-extradimensional-claim-design.md` (#2355); builds on `docs/superpowers/plans/2026-12-12-claim-wealth.md` (#1979) and `docs/superpowers/plans/2026-12-13-regurgitate-stolen-items.md` (#2354).

## Global Constraints

- Trigger: a claimed item, or any item inside a claimed container (`contents`), whose traits include `extradimensional`. Read as `item.traits.has("extradimensional")` on a live item (a `Set`, `pf2e.mjs` ~33410), else `system.traits.value.includes("extradimensional")` (the written Array, also what the stored record data holds). 45 pf2e items carry it; nothing else counts (a container with extradimensional text but no trait is left out, per the spec).
- Release: after `claimItems` has stored the claim, `releaseStolenItems(actor, token, { reason: "extradimensional", triggeredBy: <item name> })` at the demon's own square (no `at`), so the vomit loot actor holds every stored item, the new one included, with data unchanged, and the record is cleared. Claiming an item without the trait stores it and releases nothing.
- Reason table `REASON_TEXT` gains `extradimensional: "consumes an extradimensional space"`; the chat line reads "<demon> consumes an extradimensional space and vomits up everything it stole: <names>" (the existing wording); the GM whisper names the triggering item. A failed release leaves the record intact and is a GM note ("could not vomit; use Regurgitate all"), never a throw.
- One release per claim action: if several claimed items carry the trait, one vomit names the first as the trigger.
- The AI's item choice (`collectFlaggedItems`, #1979) is unchanged: it does not avoid such items. Death and teleport release as before.
- Foundry 14 only. `scripts/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2355, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| item traits | `system.traits.value` Array of strings (e.g. Horn of Plenty `['divine','extradimensional']`) | prepared item: `system.traits.value` the same Array; `item.traits` a `Set` built from it (`pf2e.mjs` ~33410, `new Set(this.system.traits?.value)`). A claimed entry's `item` is a live item (`collectFlaggedItems` reads `actor.items`); the stored record holds `toObject()` data (Array only) |
| claim entries | n/a | `{ lootActor, tokenId, item, contents }` with `contents` an Array of live items (`collectFlaggedItems`, `stolen-items.mjs` ~93) |
| claim result | n/a | `claimItems` returns `{ claimed: [names], failed: [names] }`; this plan adds `extradimensional: [names]` |
| stolen record | n/a | `actor.getFlag(MODULE_ID, "stolenItems")` an Array of `{ item, contents, from, claimedAt }` (`readRecord`) |
| demon token | n/a | `combatant.token` the token document with `parent` the scene, `x`/`y`/`elevation`, as `releaseStolenItems` reads it |

Type branches: Set vs Array traits (both fixtures); the trait on the claimed item vs on a content item vs absent; one claim with several trait items; a claim where `claimItems` stored nothing (all failed); a failed release.

## Review Focus

- A claim without the trait never releases, and a failed claim of a trait item (nothing stored) never releases (Task 1).
- The triggering item is in the vomit with everything else, and the record is empty afterwards (Task 1).
- A trait item nested in a claimed container triggers (Task 1).
- Death and teleport reason texts and behaviour are unchanged (Task 1).
- The GM whisper names the triggering item (Task 1).

## Planner findings

- **`claimItems` knows the live items; the record does not.** Reading the trait before the item leaves the loot actor is cheaper than re-reading stored data, so `claimItems` computes `extradimensional` names itself (Set first, Array fallback) and the caller only reads the result.
- **A nested bag counts.** The spec says "an item whose traits include `extradimensional`"; a bag of holding inside a claimed chest is also taken into the demon's space, so contents are checked (the plan's reading, an owner-review point).
- **Shared file with #2354.** #2354's plan factors a builder out of `releaseStolenItems` and adds `releaseSelected` in the same file; this change touches only `REASON_TEXT`, the `triggeredBy` option and `announceRelease`, so the two merge in either order, but a worker should not take both in one batch.
- **No version, architecture or HUD work:** edits to existing files only.

---

### Task 1: The trigger and the reason

**Files:**
- Modify: `scripts/stolen-items.mjs` (`isExtradimensional(itemLike)`, `claimItems` result gains `extradimensional`, `REASON_TEXT`, `releaseStolenItems` option `triggeredBy`, `announceRelease` whisper), `scripts/npc-prose-execute.mjs` (`runClaimWealth`: the release call), `scripts/combat-leaves-4.mjs` (~4679 deps: `releaseStolenItems`)
- Test: `tests/stolen-items-extradimensional.test.mjs` (new), `tests/npc-prose-claim-wealth.test.mjs` (extend), `tests/stolen-items-release.test.mjs` and `tests/stolen-items.test.mjs` (neighbours)

**Interfaces:**
- Produces: `isExtradimensional(itemLike) => boolean` (Set via `itemLike.traits.has`, else `system.traits.value` Array; never throws); `claimItems(...)` returns `{ claimed, failed, extradimensional: string[] }` (names of claimed items, or of claimed items' contents' owners' container, that carry the trait); `releaseStolenItems(actor, token, { reason, at, triggeredBy })`; dependency `deps.releaseStolenItems(actor, token, opts)`.

- [ ] **Step 1 (live gate, worker, read-only; UNVERIFIED: no live actor held an `extradimensional` item, so the Set/Array shapes are checked against pf2e source and the pack only):** on a scratch loot actor holding a bag of holding (a pack item with `extradimensional`) print `item.traits` (Set?) and `item.system.traits.value` (Array?); record on the ticket.
- [x] **Step 2: Write the failing tests.** `isExtradimensional` for a Set-bearing live item, an Array-only plain item and one without the trait; claiming a bag of holding stores it, then releases everything (one vomit loot actor holding every stored item with data unchanged, the bag included, a token on the demon's square), clears the record, and the chat and whisper name the demon and the bag; claiming a plain item stores it and releases nothing; a trait item whose claim failed (nothing stored) releases nothing; a trait item inside a claimed container triggers; two trait items release once; a failed release leaves the record and adds a GM note; the reason text for `extradimensional` is "consumes an extradimensional space" and `death`/`teleport` are unchanged. Fixtures carry the live Set and Array shapes and a Collection `items` beside plain ones. Run `npx vitest run tests/stolen-items-extradimensional.test.mjs`: FAIL.
- [x] **Step 3: Implement** the helper, the result field, the reason and option, and the call in `runClaimWealth` (after the claim summary is built: `if (result.extradimensional?.length) await deps.releaseStolenItems(combatant.actor, combatant.token, { reason: "extradimensional", triggeredBy: result.extradimensional[0] })`; the report text and a note say the demon vomited).
- [x] **Step 4: Run to verify they pass:** `npx vitest run tests/stolen-items-extradimensional.test.mjs tests/npc-prose-claim-wealth.test.mjs tests/stolen-items-release.test.mjs tests/stolen-items.test.mjs tests/stolen-items-teleport.test.mjs tests/dungeon-combat.claim-wealth-wiring.test.mjs`. PASS.
- [ ] **Step 5 (live gate; SKIPPED, live write not done: worker, owner-confirmed for any Foundry write):** a Nalfeshnee with a glowing bag of holding and a glowing sword beside it claims both: one vomit token appears at the demon's square holding both, the record is empty; record on the ticket.
- [x] **Step 6: Commit** `feat(#2355): vomit everything when Claim Wealth takes an extradimensional item`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2355, stays open").

---

## Gate

- **Architecture impact:** none; edits to existing files and no new imports.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Nalfeshnee claims a glowing bag of holding with other items already stored: one vomit loot token at its square holds every stored item and the bag, the record is empty, the chat line says it "consumes an extradimensional space", the GM whisper names the bag; claiming a plain item stores it without a vomit; death still vomits.
- **Owner-review points:** (1) the triggering item is vomited with the rest (the spec's reading); (2) "extradimensional space" is the `extradimensional` trait, checked on the claimed item and on items inside a claimed container (the container check is the plan's addition).
