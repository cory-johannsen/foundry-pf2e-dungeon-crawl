# Apply Damage and Conditions for AI Targets of a Player's Spell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4259's code (`scripts/spell-save-auto.mjs` with `buildSpellSaveStamp`, `aiSaveTargets`, `areaFor`; `rollAiSpellSaves` and the `aiSavesRolled` flag in `scripts/reaction-intercept.mjs`; PR #4267, open when this plan was written; plan `docs/superpowers/plans/2026-12-29-ai-target-spell-save-auto-roll.md`). Every task edits those files, so the ticket carries `blocked` until #4267 is on `main`; Task 1's live read can run earlier.

**Goal:** After #4259 rolls an AI target's save for a player's spell, the module also applies the player's own damage roll to that target (scaled by the save degree) and the degree's conditions, and gives a placed burst the same cover as an AI caster's, so a GM-less run needs no clicks.

**Architecture:** `rollAiSpellSaves` records each AI target's save outcome on the cast card (`flags.pf2e-dungeon-crawl.aiSaveOutcomes`). A new `createChatMessage` handler `applyAiSpellDamage` (in `reaction-intercept.mjs`, beside `rollAiSpellSaves`; pure helpers in `spell-save-auto.mjs`) finds the caster's `damage-roll` card tied to a stamped cast card and applies that card's roll to each recorded AI target through `applyBasicSaveDamage`, once per damage card (`aiDamageApplied`). Conditions and spellshape effects apply at save time through the helpers Task 1 names.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-ai-target-spell-damage-apply-design.md` (#4268, PR #4269).

## Global Constraints

- Never roll a second damage: the module does NOT call `spell.rollDamage` for a player's cast (the player's own Damage click would double it). It applies `message.rolls[0]` of the caster's damage card.
- Damage: `applyBasicSaveDamage(roll, outcome, target, caster, { rollOptions: areaDamageOptionsFor({ item: spell, area }) })` (`combat-spell-executors.mjs` ~795): full on failure, half on success, none on critical success, double on critical failure; `rollOptions` as the AI-caster path passes (#3385, area-damage). One damage card is applied once (`flags.pf2e-dungeon-crawl.aiDamageApplied: [combatant ids]` persisted with `setFlag`, plus an in-memory Set of message ids). A damage card from another spell or another caster is ignored. A player-controlled, defeated or unrecorded target is untouched. Runs only on the acting client (`isActiveGmClient()`).
- Link (confirmed live, v0.134.722): the spell damage card has NO `origin.messageId` (null) and no top-level `flags.pf2e.messageId`; only `origin.uuid` and the speaker link it. `damageCardLink` therefore picks the stamped cast card with the same `origin.uuid` and speaker actor, for the combat's live round, that still has a recorded AI outcome whose damage is not applied (`aiDamageApplied` on the CAST card). Exactly one candidate links; none applies nothing; two (two casts of the spell in flight) apply to neither and send one GM whisper. `origin.messageId` is never read.
- Conditions: at save time, through the helpers the AI-caster path uses (Task 1 names them from `castAreaSpellAndApplySavesMarked`, `combat-npc-abilities.mjs` ~397, and `applySaveSpellOutcome`); no damage roll needed. A spell whose conditions cannot be applied that way goes to a GM-only note naming the target and degree (a named limit).
- The card's button is not removed. After the module applies damage, #4259's GM-only note changes to "damage applied automatically; do not click Apply on the card" (edit the existing whisper text; do not post a second line per target).
- Burst cover (NAMED LIMIT, follow-up #4297; not implemented in #4268): the placed area is a REGION (`flags.pf2e.messageId` = the cast card id, `areaShape`), created only after the player places it, i.e. after the save has rolled; the handler never waits, and cover at damage time is too late for the Reflex save bonus. The specifier decides between delaying the save until the Region exists (with a timeout) and keeping the limit. Meanwhile a player-cast burst has no cover origin.
- Scope: spells with a save from a human-driven caster, as #4259. Not here: saves from other cards, spells with no save. `scripts/dungeon-combat.mjs` is not edited (#2388); source-pin tests that read `reaction-intercept.mjs` or `combat-spell-executors.mjs` run after edits. Foundry 14 only; agents never bump `module.json`. Live shapes only in fixtures.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Cast card stamp | `flags["pf2e-dungeon-crawl"].spellSave = { combatId, casterId, round, targetIds, dc, save, slug, area }` and `aiSavesRolled` (from #4259) | #4259's plan |
| Damage card | `message.flags.pf2e.context.type === "damage-roll"`, `message.flags.pf2e.origin` (`type: "spell"`, `uuid`; `messageId` is NULL live), `message.rolls[0]` a `DamageRoll` (has `alter`, `total`), `message.speaker` | Task 1 read it live (pf2e 8.7.2, v0.134.722) |
| Region (not a MeasuredTemplate) | `RegionDocument`: `flags.pf2e.messageId` (the cast card id), `areaShape`, one circle shape for a burst; created after placement | Task 1 (live) |
| Outcome record | `flags["pf2e-dungeon-crawl"].aiSaveOutcomes = { <combatantId>: "success" | ... }` (new) | Task 2 |

Fixtures use these live shapes (unlinked tokens, `DamageRoll`-like object with `alter`).

## Review Focus

- A second `createChatMessage` for the same damage card applies nothing (Task 2).
- Critical success applies no damage; critical failure doubles (Task 2).
- A damage card from another spell, or from a different caster, is ignored (Task 2).
- No template yet: no cover, GM note says so, and the save still rolls (Task 3).
- A player-controlled target is untouched on every path (Tasks 2, 3).

## File Structure

- Modify `scripts/spell-save-auto.mjs`: `damageCardLink`, `aiDamageTargets`, `areaFromTemplate`.
- Modify `scripts/reaction-intercept.mjs`: record outcomes in `rollAiSpellSaves`, `applyAiSpellDamage`, hook registration, GM-note text.
- Modify `docs/architecture.md` only if an import edge is added.
- Tests: `tests/spell-save-auto-damage.test.mjs`, `tests/reaction-intercept-spell-damage.test.mjs`.

### Task 1: Live read (ops-verifier, read-only)

- [ ] **Step 1:** In the hosted GM-less scratch run (#4184 setup, scratch scope, no writes beyond casting in the scratch combat), cast Frostbite (and a burst such as Fireball, if available) from a player and read: (a) the damage card's `flags.pf2e.origin` and `context` (does `messageId` name the cast card, and is the `rolls[0]` unscaled?), (b) the placed `MeasuredTemplate`'s flags (which key links it to the cast card, and does it exist before or after the save would roll), (c) `message.rolls[0]` class and `alter`. Post the shapes on #4268.
- [ ] **Step 2 (read from code):** Name the condition helpers: from `castAreaSpellAndApplySavesMarked` (`combat-npc-abilities.mjs` ~397) and `applySaveSpellOutcome` (`combat-self-and-casts.mjs`, via `combat-agent-loop.mjs` ~70): the function(s) that apply a spell's conditions for a degree (`applySpellshapeEffects`, `applyDegree`-style helpers) and what each needs (`combatant`, `spell`, `outcome`, `kind`). Record the names and signatures on #4268; later tasks use them.

### Task 2: Apply the player's damage roll

**Files:**
- Modify: `scripts/spell-save-auto.mjs`, `scripts/reaction-intercept.mjs`
- Test: `tests/spell-save-auto-damage.test.mjs`, `tests/reaction-intercept-spell-damage.test.mjs`

**Interfaces:**
- Produces: `damageCardLink(damageMessage, castMessages): castMessage | null`; `aiDamageTargets(castMessage, { alreadyApplied }): Array<{ combatantId, outcome }>`; `applyAiSpellDamage(message): Promise<void>` (never throws; logs `#4268`).

- [ ] **Step 1: Write the failing tests:** a failure outcome applies the full roll once via `applyBasicSaveDamage` (spy), success half (`alter(0.5, 0)`), critical failure double, critical success none; `rollOptions` carries the spell rule; the second `createChatMessage` for the same card applies nothing and so does a card whose `aiDamageApplied` lists the target; a card from another spell or caster is ignored; `damageCardLink` uses `origin.messageId` first and the same caster+spell+round fallback only when it is absent; a target not recorded in `aiSaveOutcomes` or player-controlled or defeated is untouched; not the acting client: nothing; the GM note text becomes the "damage applied automatically" line; `rollAiSpellSaves` now records `aiSaveOutcomes`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-save-auto-damage.test.mjs tests/reaction-intercept-spell-damage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the handler, register `Hooks.on("createChatMessage", applyAiSpellDamage)` after `rollAiSpellSaves` in `registerReactionInterception`. Apply per target sequentially. `applyBasicSaveDamage` is reached through the same seam `reaction-intercept.mjs` already uses for combat functions (do not import a combat module into a leaf; keep the pure helpers in `spell-save-auto.mjs` and inject the applier).
- [ ] **Step 4: Run** the two tests, #4259's tests (`tests/spell-save-auto.test.mjs`, `tests/reaction-intercept-spell-save.test.mjs`), `tests/reaction-intercept-*.test.mjs`, the source-pin tests of the edited files (`grep -ln "readFileSync" tests/*.test.mjs` naming them), `tests/module-load-safety.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4268): apply a player's damage roll to AI targets of the spell`.

### Task 3: Conditions at save time and burst cover (NOT BUILT: both halves are named limits)

> **Outcome (#4268 PR #4291):** Task 1 showed no helper applies a plain spell's own text conditions (only `applySpellshapeEffects`, spellshape casts) and that the burst Region exists only after the save rolled. Neither half was written; each is a named limit with a follow-up ticket: burst cover #4297, conditions from a plain spell's save outcome #4298. The steps below are kept as the original intent.

**Files:**
- Modify: `scripts/reaction-intercept.mjs`, `scripts/spell-save-auto.mjs`
- Test: extend the two test files above

- [ ] **Step 1: Write the failing tests:** after the save is rolled for an AI target, the condition helper(s) named in Task 1 Step 2 are called with the degree and the spell (spy), once; a spell with no conditions calls none; a spell whose conditions cannot be applied that way posts the GM-only note naming the target and degree; with a placed template the `area` argument of `rollSaveWithReactions` has its origin (cover applies, `areaFor` result differs from the no-template one), with none no `area` origin and the GM note says "no cover: the burst was not placed yet"; the save is never delayed waiting for a template (the handler returns without polling).
- [ ] **Step 2: Run to verify failure:** same command as Task 2 Step 2 for the extended files. Expected: FAIL.
- [ ] **Step 3: Implement** the condition call inside `rollAiSpellSaves`' per-target loop (after the roll, before recording the outcome) and `areaFromTemplate(templates, castMessage)` feeding `areaFor`.
- [ ] **Step 4: Docs.** If an import edge was added, run `update-architecture-docs`; else record "no import change" in the PR.
- [ ] **Step 5: Run** the Task 2 Step 4 set. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4268): conditions and burst cover for AI targets of a player's spell`.

## Gate

- All the test files above pass; source-pin tests, cycle test, module-load test and scan guards pass.
- **Architecture impact:** none expected (handlers beside `rollAiSpellSaves`; helpers in an existing leaf); Task 3 Step 4 confirms or updates.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4268, stays open").
- **Live check (ops-verifier, scratch scope, owner confirmation):** a player's Frostbite at an AI Gold Dragon in the hosted GM-less scratch run: the save rolls (#4259), then after the player's Damage click the dragon takes the scaled damage once, with no second click and no double damage; a burst with a placed template shows cover; no template shows the no-cover note.

## Self-review

- **Spec coverage:** apply the player's roll with `applyBasicSaveDamage`, never a second roll (Task 2); link by spell uuid, speaker, round and an unapplied recorded outcome, never by `messageId` (null live), ambiguity applies to neither (Task 1, Task 2); conditions at save time with the helpers named (Tasks 1, 3); the button stays, GM note text changes (Task 2); burst cover from the placed template, never waiting (Task 3); scope and tests as listed; live check (Gate).
- **Decisions beyond the spec:** outcomes are recorded on the cast card so the later damage card can scale per target; the live read replaced the template with a Region and removed the `messageId` link (see the Link and Burst cover constraints); the pure helpers stay in the leaf with the applier injected so the leaf imports no combat module (#2388).
- **Type consistency:** `aiSaveOutcomes`, `aiDamageApplied`, `damageCardLink`, `aiDamageTargets`, `applyAiSpellDamage`, `areaFromTemplate` named the same throughout.
- **Proportion:** three tasks (live read, damage, conditions and cover).
