# AI Target of a Player's Spell Save Rolls Automatically Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a player casts a spell with a save at an AI-controlled creature in a module combat, that creature's save rolls automatically (with cover, the `area-effect` option and the save reactions), once per card, with no GM click.

**Architecture:** `interceptSpellMessage` (`preCreateChatMessage`, player's client) also stamps the live targets, the DC and the save slug on the card under `flags.pf2e-dungeon-crawl.spellSave`. A new `createChatMessage` handler `rollAiSpellSaves` in `scripts/reaction-intercept.mjs` (registered beside `commitInterceptedSpell`), on the client that already acts for the AI (`isActiveGmClient()`), reads the stamp and calls `rollSaveWithReactions` per eligible AI target. A pure helper in a new leaf `scripts/spell-save-auto.mjs` builds the stamp and picks the targets, so the rules are testable without Foundry.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-ai-target-spell-save-auto-roll-design.md` (#4259, PR #4260).

## Global Constraints

- Trigger filter = `interceptSpellMessage`'s: spell origin, `context.type` absent or `spell-cast`, the caster human-driven (`isExcludedFromAutoPlay(caster, partyActorIds())`) in a module combat, caster not defeated; plus `spell.system.defense.save` present. Setting `interceptionEnabled("spellCast")` gates the stamp as today.
- Handler runs only where `isActiveGmClient()` is true (the client that runs the AI and commits #1391 reactions; a GM-less run uses that same client), never on a player's client. Idempotent per message: an in-memory `Set` of message ids plus the persisted flag `flags.pf2e-dungeon-crawl.aiSavesRolled` (target ids) written with `message.setFlag`, so a repeated `createChatMessage`, re-render or client reload never rolls twice.
- Rolled for: AI-controlled targets only (`!isExcludedFromAutoPlay`), alive, in the module combat, not the caster, having `actor.saves[slug]`. A player-controlled target keeps clicking its own button; a defeated one is skipped.
- The roll: `rollSaveWithReactions(combat, casterCombatant, targetCombatant, saveSlug, dc, { spell, area, intercepted: { cancelledCasting: false, cancelledFor: new Set() } })`: `intercepted` is pre-filled with no cancellations because #1391 already committed counterspell-style reactions (no second counteract); `area` is the same area descriptor the AI caster's path passes for that spell (found in Task 2); `rollSaveWithReactions` already adds `area-effect`, cover and the save reactions. The save card posts publicly. The module's own roll sets `enterModuleSaveRoll`, so `interceptSaveMessage` and `handleSaveRollForReactions` skip it (no double handling).
- Also post one GM-only whisper per card: "<target>'s <Save> save was rolled automatically; do not click the card's button" (pf2e's card button cannot be removed; a later click rolls a second save as a new message, a named limit).
- Not in scope: applying damage or conditions from the result, saves from other cards (feats, actions, traps), spells with no save. `scripts/dungeon-combat.mjs` is not edited (#2388); new `module.mjs` lines (none expected: registration is inside `registerReactionInterception`) obey the module-load test. Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `game.user.targets` | a `Set` of `Token` objects (`t.document.id`), the casting user's live targets; readable only on the creating client | `interceptSpellMessage` |
| Cast card | `message.flags.pf2e.origin.type === "spell"`, `context.type` `"spell-cast"` (or absent), `message.item` the spell, `spell.system.defense.save` `{ statistic, basic }`, `spell.spellcasting.statistic.dc.value` | same function |
| Combatants | unlinked tokens: match with `combatantForTokenId(combat, tokenId)` (#3495), not by actor id | same function |
| Stamp | `flags["pf2e-dungeon-crawl"].spellSave = { combatId, casterId, round, targetIds: [combatant ids], dc, save, slug }` written with `message.updateSource`, merged with any existing `spellReaction` stamp (never overwriting it) | new |
| Idempotency | `flags["pf2e-dungeon-crawl"].aiSavesRolled: [combatant ids]` | new |

Fixtures use the live shapes: `targets` as a Set of Token-like objects, combatants for unlinked tokens, the card flags above.

## Review Focus

- A card with no save, a non-module combat, or an AI caster stamps and rolls nothing (Tasks 2, 3).
- Two `createChatMessage` calls for one card roll once; a reload with `aiSavesRolled` set rolls nothing (Task 3).
- A defeated or player-controlled target is not rolled for (Task 3).
- The existing `spellReaction` stamp and commit still work on the same card (Task 2).
- The handler on a player's client does nothing (Task 3).

## File Structure

- Create `scripts/spell-save-auto.mjs` (pure: `buildSpellSaveStamp`, `aiSaveTargets`).
- Modify `scripts/reaction-intercept.mjs`: stamp in `interceptSpellMessage`, `rollAiSpellSaves`, one `Hooks.on("createChatMessage", rollAiSpellSaves)` in `registerReactionInterception`.
- Tests: `tests/spell-save-auto.test.mjs`, `tests/reaction-intercept-spell-save.test.mjs`.
- Docs: `docs/architecture.md` and `GROUPS` via `update-architecture-docs`.

### Task 1: Confirm the live facts (ops-verifier, read-only)

- [ ] **Step 1:** In the hosted GM-less scratch run (the #4184 setup, `zz scratch` scope, `noRewards`, `holdAi`), read which client runs the AI turns and commits #1391 reactions (the one for which `isActiveGmClient()` is true) and confirm it is the client that receives the player's `createChatMessage`.
- [ ] **Step 2:** From a player's Frostbite cast card, read `message.flags.pf2e` for the target data (pf2e 8.7.2: `context.target`, `origin`, `target`) and record whether it names the targeted tokens. If it does, the handler may use it as a fallback when the stamp is missing; if not, the stamp is the only source. Post both findings on #4259 (read-only; no writes to the live world).

### Task 2: The pure helper and the stamp

**Files:**
- Create: `scripts/spell-save-auto.mjs`
- Modify: `scripts/reaction-intercept.mjs`
- Test: `tests/spell-save-auto.test.mjs`, `tests/reaction-intercept-spell-save.test.mjs`

**Interfaces:**
- Produces: `buildSpellSaveStamp({ combat, caster, targets, spell, dc }): object | null` (null when the spell has no `defense.save` or no targets) giving the stamp above; `aiSaveTargets(combat, stamp, { isAi, alreadyRolled }): Combatant[]` (alive, not the caster, AI-controlled, has `actor.saves[stamp.slug]`, id not in `alreadyRolled`).

- [ ] **Step 1: Write the failing tests:** the stamp for a Frostbite-shaped fixture (`save: "fortitude"`, `basic: true`, DC from the spellcasting statistic); null with no save and with no targets; `aiSaveTargets` excludes a player-controlled, a defeated, the caster and an already-rolled target; `interceptSpellMessage` writes `spellSave` AND leaves a `spellReaction` stamp intact when both apply; a spell with a save but no eligible reactor still gets the `spellSave` stamp (today the function returns early when `options` is empty: restructure so the save stamp is written independently); an AI caster, a non-module combat and `interceptionEnabled` off write nothing.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-save-auto.test.mjs tests/reaction-intercept-spell-save.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports nothing) and the stamp in `interceptSpellMessage`: compute the stamp after the filter and `targets`, merge it into the single `message.updateSource({ flags: { [MODULE_ID]: {...} } })` write together with `marked.flags[MODULE_ID]` (one write, never two overwriting each other). Find how the AI caster's path builds the `area` argument for `rollSaveWithReactions` (`grep -n "rollSaveWithReactions" scripts/combat-spell-executors.mjs`) and store the same descriptor inputs (area type, size) in the stamp so the handler can rebuild it.
- [ ] **Step 4: Run** the two tests and `tests/reaction-intercept-spell.test.mjs`, `tests/reaction-intercept-core.test.mjs`, `tests/reaction-intercept.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4259): stamp a player's spell cast with its save targets`.

### Task 3: The handler

**Files:**
- Modify: `scripts/reaction-intercept.mjs`, `docs/architecture.md`
- Test: extend `tests/reaction-intercept-spell-save.test.mjs`

**Interfaces:**
- Produces: `rollAiSpellSaves(message): Promise<void>` (never throws; logs `#4259` on failure).

- [ ] **Step 1: Write the failing tests** (spies on `rollSaveWithReactions` through the same seam the existing handlers use, `isActiveGmClient` stubbed): one roll per AI target with the right `(combat, caster, target, slug, dc, options)` arguments incl. `intercepted` pre-filled and `area` for an area spell; none for a player target or a defeated target; a second call with the same message id rolls nothing and so does a card whose `aiSavesRolled` already lists the target; `aiSavesRolled` is set after the rolls; a stale round or missing combat rolls nothing; not the acting client: nothing; one GM whisper naming each rolled target; a throwing roll for one target does not stop the next target and logs; the pf2e target fallback is used only when Task 1 found it exists (else not).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/reaction-intercept-spell-save.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `rollAiSpellSaves` and register it in `registerReactionInterception` after `commitInterceptedSpell` (so the #1391 commit is added to `committedIds` first; if both read the same card they do not depend on each other, but the order keeps a counterspell's announcement first). Roll targets sequentially, not in parallel (the roll helper uses a module-wide `enterModuleSaveRoll` flag).
- [ ] **Step 4: Docs.** Run `update-architecture-docs`: one sentence for `spell-save-auto.mjs` (imported by `reaction-intercept.mjs`; imports nothing) and its `GROUPS` entry; do not edit the generated graph.
- [ ] **Step 5: Run** the tests, `tests/reaction-intercept-*.test.mjs`, `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs`, the source-pin tests that read `reaction-intercept.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `fix(#4259): an AI target of a player's spell rolls its save automatically`.

## Gate

- All the test files above pass; the source-pin tests, cycle test, module-load test and scan guards pass.
- **Architecture impact:** one new leaf (`spell-save-auto.mjs`) imported by `reaction-intercept.mjs`; Task 3 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4259, stays open").
- **Live check (ops-verifier, scratch scope; owner confirmation):** a player's Frostbite at an AI Gold Dragon in the hosted GM-less scratch run (#4184 setup): the dragon's Fortitude save posts once, with the right DC, with no click; a second cast rolls once more; a player-controlled target is not rolled for; nothing posts twice after a reload.

## Self-review

- **Spec coverage:** trigger and acting client (Constraints, Task 3); live confirmation of the client and pf2e target data (Task 1); stamp of targets, DC and save (Task 2); AI-only targets (Task 2 `aiSaveTargets`); the roll with `intercepted`, `area`, cover (Task 3); idempotency and the GM line (Task 3); scope limits (Constraints); tests as listed.
- **Decisions beyond the spec:** the save stamp is written independently of the reaction stamp (the current function returns early when no reactor is eligible, which would skip saves for the common case) and both go in one `updateSource`; targets roll sequentially because `enterModuleSaveRoll` is a module-wide flag; the persisted `aiSavesRolled` flag backs the in-memory set across reloads.
- **Type consistency:** `spellSave` stamp, `aiSavesRolled`, `buildSpellSaveStamp`, `aiSaveTargets`, `rollAiSpellSaves` named the same throughout.
- **Proportion:** three tasks (one live read-only, one pure helper and stamp, one handler).
