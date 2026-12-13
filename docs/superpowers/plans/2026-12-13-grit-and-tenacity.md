# Grit and Tenacity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger who fails (or critically fails) a Fortitude or Will save can use Grit and Tenacity (level 8 reaction, fortune, once per hour): reroll the save with a +2 circumstance bonus and **use the second result**, even when it is worse.

**Architecture:** One registry row in `scripts/npc-reactions.mjs` (name plus description-hash pin, flagged `characterDerived` so a character reactor is offered it), a new `adjustGritAndTenacity` in `scripts/npc-reactions-saves.mjs` joined to `REROLL_DEF_IDS`, a `bonus` argument on the reroll helper `saveRerollFor` so the second roll carries +2, and a module-side hourly refill of the feat's frequency.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-grit-and-tenacity-design.md`; builds on #960/#1035 (`runSaveReaction`, `REROLL_DEF_IDS`, `saveRerollFor`, `commitSaveRerollReaction`), #1031 (`characterDerived` defs) and #1880's per-feat-item flag; the description-hash pin field is added by the #2288 plan (`docs/superpowers/plans/2026-12-13-gunslinger-ally-reactions.md`, Task 1), and this plan creates it identically if #2288 has not landed.

## Global Constraints

- **Pin:** the row matches the name **and** the description hash of `feats/class/gunslinger/level-8/grit-and-tenacity.json` (`94PGauGdzrVARMLc`): `descriptionHash` `04bf0a0332039f` (the module's function on the 8.7.2 pack text; the worker re-prints it). `actionType` **reaction**, traits **fortune** and gunslinger, level 8, `system.frequency { max: 1, per: "PT1H" }`. The trigger text is "You fail a Fortitude or Will save." A changed text disables the row.
- **The row:** `{ id: "grit-and-tenacity", label: "Grit and Tenacity", match: /^Grit and Tenacity\b/i, descriptionHash: "04bf0a0332039f", triggers: ["saveRolled"], kind: "ownSaveAdjust", characterDerived: true, priority: 7, policy: always }`. **`characterDerived: true` is required:** `collectSaveReactionOptions` (`dungeon-combat.mjs` ~14236) skips a `character` reactor's row unless `def.characterDerived`; Cat's Luck is an NPC row and carries no such flag.
- **Trigger clause:** `saveReactionApplies("grit-and-tenacity", event)` is `(saveSlug === "fortitude" || saveSlug === "will") && isFailureOutcome(outcome)` (`isFailureOutcome` covers failure and critical failure); not on Reflex or a success.
- **The reroll:** through `deps.reroll` in `runSaveReaction` with `"grit-and-tenacity"` added to `REROLL_DEF_IDS`; `saveRerollFor(saver, saveSlug, dc, rollArgs)` gains an optional `bonus` (a circumstance `Modifier` `{ label: "Grit and Tenacity", modifier: 2, type: "circumstance" }` passed in `statistic.roll({ modifiers })`; the system applies it and the chat card shows it). The call that builds the reroll (`saveRerollFor(...)` in the save-intercept paths, `reaction-intercept.mjs`) passes the bonus when the chosen def is `grit-and-tenacity`: the worker finds each call site (`grep -n "saveRerollFor" scripts/`) and threads `def.rerollBonus` (a new row field, `2`) through.
- **The adjuster:** `adjustGritAndTenacity(event, rolls) => { outcome, newRoll, note } | null`: eligible only when `saveReactionApplies`; returns the **second** outcome unconditionally (`outcomeOfRoll(rolls.reroll, event.dc)`), even when worse; the note names both results ("Grit and Tenacity: rerolled with +2 (<first total> -> <second total>); the second result is used"). Defense in depth: `null` without a reroll or for another save. Owner-review point: the reaction can make a save worse (the rule text).
- **Once per hour:** the feat carries `frequency { max: 1, per: "PT1H", value }`; `spendSaveReactionEconomy` already decrements `value`. PF2e refills a frequency only at daily preparation or rest, never hourly, and the module has no hourly refill (the planner grepped `PT1H`: it appears only as a label map at `dungeon-combat.mjs` ~8442). So the plan adds a **module refill**: `spendSaveReactionEconomy` also stamps `flags.pf2e-dungeon-crawl.frequencyRefillAt = worldTime + 3600` on the item for a `PT1H` frequency (a generic reviewed behaviour for per-hour reaction frequencies: `perSeconds(per)` maps `PT1H` to 3600 and unknown values to null, so only hourly rows are affected), and the collector (`collectSaveReactionOptions`, where it checks `frequency.value > 0`) calls `refillFrequencyIfDue(item, worldTime)` first: when `frequencyRefillAt <= worldTime` it sets `value` back to `max` and clears the flag (a write on a feat item by the active GM; a non-GM collector only reads and treats a due refill as available). The use is refused inside the hour and allowed an hour later. Task 1 Step 1 confirms the live `frequency` shape (`value`, `max`, `per`).
- **Hybrid decision:** the AI uses it whenever a Fortitude or Will save failed and the reaction is free (`policy: always`: a +2 reroll beats the failed roll in expectation; the AI rule is the spec's call). `collectSaveReactionOptions` requires `reactor.getFlag(MODULE_ID, "agentControlled")`; a **player** Gunslinger's saves arrive through the check-roll intercept (`reaction-intercept.mjs`, `check-roll-intercept.mjs`, #1035's `saveRerollReaction` card flag), which offers Use/Decline (#1386): Task 1 Step 1 reads which collector the player path uses and confirms `characterDerived` rows reach it; the plan assumes the same `collectSaveReactionOptions` and says so in the test header.
- The card: the save, the original roll, the reroll with the +2 and the result applied.
- Left out: saves the module does not see (a player's sheet-rolled save outside the intercept path).
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2289, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "reaction"`, `frequency { max: 1, per: "PT1H" }`, traits fortune/gunslinger | prepared feat item; `system.frequency { value, max, per }`; `isReactionActionItem` accepts it |
| save event | n/a | `{ outcome, total, natural, dc, saveSlug, traits, owned }` built from the save's chat message (`summarizeSaveRoll`), `saveSlug` one of `fortitude`, `reflex`, `will` |
| the reroll | n/a | `actor.saves[saveSlug].roll({ dc: { value }, createMessage: true, skipDialog: true, modifiers })` returns a roll whose message carries the outcome; `summarizeSaveRoll(roll)` gives `{ total, natural, outcome }` |
| the modifier | n/a | a PF2e `Modifier` `{ label, modifier: 2, type: "circumstance" }` |
| the refill stamp | n/a | an item flag `frequencyRefillAt` (world seconds) set at use; `game.time.worldTime` is the clock |

Type branches: Fortitude vs Will vs Reflex; failure vs critical failure vs success; a better, equal and worse second result; frequency 1 vs 0 vs a due refill; an AI vs a player reactor. Each is in the tests, with live-shaped events and a live-shaped frequency object.

## Review Focus

- The row is offered only to a character with the matching name and hash, on a Fort or Will failure, never Reflex or a success (Task 1).
- The second result is used even when worse, with both results in the note (Task 1).
- The reroll carries a +2 circumstance modifier (Task 1).
- A second use inside the hour is refused; one after an hour is allowed (Task 2).
- A changed pack text disables the row (Task 1).

## Planner findings

- **Character reactors need `characterDerived: true`:** the save collector skips a `character` reactor's curated row without it (Cat's Luck is an NPC row).
- **The system never refills an hourly frequency;** the plan adds a module refill stamp (`frequencyRefillAt`) rather than relying on rest.
- **The reroll bonus needs plumbing:** `saveRerollFor` currently rolls with no modifiers, so a `rerollBonus` field on the row threads a +2 circumstance modifier through the reroll call sites.
- **Shares the description-hash pin field with #2288;** whichever plan lands first adds it, the other uses it.

---

### Task 1: The row, the adjuster and the reroll bonus

**Files:**
- Modify: `scripts/npc-reactions.mjs` (the row; the `descriptionHash` check in `reactionItemsFor` if #2288 has not added it), `scripts/npc-reactions-saves.mjs` (`saveReactionApplies` case, `adjustGritAndTenacity`, `REROLL_DEF_IDS`, `runSaveReaction` branch), `scripts/dungeon-combat.mjs` (`saveRerollFor` `bonus`), `scripts/reaction-intercept.mjs` and any other `saveRerollFor` caller (thread `def.rerollBonus`)
- Test: `tests/npc-reactions.test.mjs`, `tests/npc-reactions-saves.test.mjs`, the save-reaction collector tests (`grep -ln "collectSaveReactionOptions" tests/`)

**Interfaces:**
- Produces: the row above; `adjustGritAndTenacity(event, { reroll }) => { outcome, newRoll, note } | null`; `saveRerollFor(saver, saveSlug, dc, rollArgs, bonus?: { label, modifier, type })`.

- [ ] **Step 1 (live gate, worker, read-only):** re-print the description hash; on the live world print a Gunslinger's Grit and Tenacity item (`frequency` shape) and how a player Gunslinger's save reaches the intercept (the collector it uses and whether a `characterDerived` row appears); record on the ticket.
- [ ] **Step 2: Write the failing tests:** the row matches the name and hash and a drifted text disables it, and no other row newly matches; `saveReactionApplies` is true for a failed or critically failed Fortitude or Will save and false for Reflex, a success and a missing outcome; `adjustGritAndTenacity` returns the second outcome when it is better, equal and worse, with both totals in the note, `null` without a reroll or for Reflex; `runSaveReaction("grit-and-tenacity", ...)` calls `deps.reroll` once; the reroll call carries the +2 circumstance modifier (assert the `statistic.roll` arguments); the collector offers the row to a character reactor (`characterDerived`) on a Fort/Will failure and not on Reflex. Fixtures use live-shaped events and items.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-reactions.test.mjs tests/npc-reactions-saves.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass, then the neighbours** (the Cat's Luck, Shift Fate and Distracting Frolic tests unchanged). PASS.
- [ ] **Step 6: Commit** `feat(#2289): Grit and Tenacity reaction and reroll bonus`.

---

### Task 2: The hourly frequency, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`spendSaveReactionEconomy` stamp, `refillFrequencyIfDue`, the collector's frequency check), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-save-reaction-frequency.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `perSeconds(per) => number | null` (`PT1H` is 3600, `PT24H` and unknown are null: only hourly stamps); `refillFrequencyIfDue(item, worldTime) => Promise<boolean>` (true when a refill happened; never throws).

- [ ] **Step 1: Write the failing tests:** using Grit and Tenacity writes `value` 0 and a `frequencyRefillAt` of worldTime + 3600; a second use before that time is refused (the collector offers nothing); at or after it the collector refills `value` to `max` and offers the reaction; Cat's Luck (a per-day frequency) is unaffected (no stamp); a non-hourly or missing frequency is untouched; a failed item update logs and does not throw. Fixtures use live-shaped frequency objects.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-save-reaction-frequency.test.mjs` FAIL.
- [ ] **Step 3: Implement.** Run `update-architecture-docs` (expected no change: no new file; confirm with `git diff --stat`).
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-reactions.test.mjs tests/npc-reactions-saves.test.mjs tests/dungeon-combat-save-reaction-frequency.test.mjs` plus the collector and reaction-intercept tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2289): hourly frequency for Grit and Tenacity (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2289, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI Gunslinger fails a Fortitude save: the card shows a reroll with +2 and the second result applies (try until a worse reroll occurs, or force one in a scratch combat); a second failed Will save inside an hour is not rerolled; after an hour of world time it is; a Reflex failure is never rerolled; a player Gunslinger gets the Use/Decline card.
- **Owner-review points:** (1) the second result is mandatory, so the reaction can make a save worse; (2) the AI uses it on every Fort/Will failure while it is free; (3) the module adds an hourly frequency refill (the system has none).
