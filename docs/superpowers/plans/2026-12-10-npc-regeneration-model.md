# NPC Regeneration Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** NPCs with fast healing or regeneration heal at the start of their turn, regeneration deactivates when listed damage lands and returns after the creature's next turn, Dying is capped at 3 while regeneration is active, and Forced Regeneration (4 rows) is offered only while it is.

**Architecture:** A new pure-plus-handlers module `scripts/npc-regeneration.mjs` recognizes the PF2e `FastHealing` rule element's turn-start chat card for NPCs and applies it; the existing `applyDamage` wrapper (`scripts/reaction-intercept.mjs:626`) marks regeneration deactivated before listed damage lands; module dying handling consults a cap. `regenerationActive` joins the self-ability requirement grammar and evaluator, which lets Forced Regeneration parse as an ordinary `selfHeal`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-regeneration-model-design.md` (#1671; tracker #1585)

## Global Constraints

- PF2e regeneration glossary: regains the listed HP at the start of its turn; its Dying never increases beyond Dying 3 while regeneration is active; if it takes damage of a type in the entry's `deactivatedBy`, regeneration deactivates until the end of its next turn and must be deactivated before the damage is applied.
- NPCs only (`actor.type === "npc"`). A player-owned or character actor keeps the system's card and applies it by hand.
- A non-`ignored` rule only (`rule.ignored` is the #1556 suspension and the system's own validity flag); honors the rule's own predicate through the system card (the system posts the card only when `test()` passes).
- The card is applied exactly once and its apply buttons are suppressed afterwards, so a click cannot heal twice.
- Foundry 14 only. Deployment impact: a runtime change with new hooks; see "World reload" below. Architecture impact: new `scripts/npc-regeneration.mjs`, so the last task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number). Minor bump: it changes the behavior of every existing regenerating or fast-healing NPC.

## Planner findings (verified in the installed pf2e 8.7.2 source and the repo)

- **The system card has no marker flag.** `FastHealingRuleElement#onUpdateEncounter` (`/srv/foundry/data/Data/systems/pf2e/pf2e.mjs:45176`) posts `ChatMessagePF2e.create({ flavor, speaker, rolls: [r] })` with `flavor = "<div>" + localize("PF2E.Encounter.Broadcast.FastHealing.<type>.ReceivedMessage") + "</div><div data-visibility=\"owner\">...</div>"` and a single `{(value)[healing]}` roll; no `flags` of its own. Recognition is therefore by flavor, which is language-agnostic because the handler compares against the same `game.i18n.localize` of both keys: a card is a fast-healing card when `message.flavor` starts with `<div>${localize(key)}</div>` for `type` in `fast-healing`, `regeneration`, the speaker resolves to an NPC actor, `message.rolls.length === 1` and the roll's terms are healing damage. This is reliable enough, so **the direct-evaluation fallback is not built**; if the live verification sees an unrecognized card, that is a bug to file. (The spec's fallback would double-heal a card a GM clicks.)
- **Suppressing a second heal:** the system omits the apply buttons when `flags.pf2e.suppressDamageButtons` is set (`applyDamage` in `pf2e.mjs` uses it for its own cards). After applying, the handler updates the message with `{"flags.pf2e.suppressDamageButtons": true, "flags.pf2e-dungeon-crawl.regenApplied": true}` and a repeat card event with `regenApplied` is ignored. The worker confirms the buttons disappear on re-render.
- **Pre-damage seam exists.** `installApplyDamageWrapper` (`reaction-intercept.mjs:626`) wraps `ActorPF2e#applyDamage` for every module and system damage application (verified pf2e versions 8.5.0 and 8.7.2 only); `wrapped` runs `interceptDamage(this, args)` before `callOriginal`. The deactivation mark is written there, before the original runs, from the damage roll's instance types (`args.damage.instances[].type`; a bare number damage has none and never deactivates). On other system versions the wrapper is not installed, so deactivation is not tracked there and regeneration stays active: recorded as a known limit.
- **NPCs never reach Dying in this module.** `applyDefeatIfReducedToZero` (`dungeon-combat.mjs:12031`) defeats an NPC at 0 HP with `toggleDefeated`; only `character` actors get `increaseCondition("dying")` (lines 12051 and 13205). The Dying cap therefore matters only for a character actor carrying a regeneration rule (rare), and is implemented as the spec says at those two module sites; it never changes NPC behavior. Said on the ticket.
- **Turn lifecycle.** `pf2e.startTurn` and `pf2e.endTurn` fire for the combatant (`pf2e.mjs:27374`, `:27394`); the module already listens to `pf2e.endTurn` in `module.mjs:1481`. A deactivation mark has two phases: `pending` (damage taken; the next turn has not started) and `turn` (that turn started; regeneration's card is skipped), and it clears at that turn's end. Damage taken during the creature's own turn therefore lasts until the end of its following turn, as "its next turn" reads.
- **The requirement grammar is the right home for Forced Regeneration.** The four rows ("The ravenile's regeneration is currently active"; "The troll king's regeneration is not currently deactivated"; "Effect ... regains @Damage[N[healing]] HP", N = 15, 20, 20, 25) fail only at `parseRequirementClause` (`npc-self-parse.mjs:192`), so the existing `selfHeal` parse reads the amount from the item. **Deviation from the spec's per-creature table:** the plan adds the predicate to the grammar instead of a hand-entered table, because the amount already comes from the item and a table would duplicate it and drift; the completeness rule is kept by an audit test that pins the four rows by `descriptionHash`. (Reported to the specifier.)
- **World reload.** The change adds `createChatMessage` and `pf2e.startTurn`/`pf2e.endTurn` listeners registered in `module.mjs` and new script files: connected clients must reload (browser refresh) after the update so the new module code loads; the active GM client is the one that applies healing. No server restart.

## Review Focus

- A fast-healing NPC and a regenerating NPC each heal once at turn start; a second event for the same card, or a GM clicking the (now suppressed) card, heals nothing more.
- A player-owned character's card is untouched; an NPC whose rule is `ignored` (a #1556 form) has no card and nothing is applied.
- Listed damage (fire or acid for a troll) marks regeneration deactivated before the damage is applied; unlisted damage and a bare-number damage do not; a second listed hit does not extend the mark; the mark expires at the end of the creature's next turn and healing resumes the turn after.
- A creature killed by the same listed hit that deactivates it is defeated normally (no resurrection from the mark).
- A deactivated regeneration's turn-start card is skipped with a one-line note naming why; fast healing (no `deactivatedBy`) never deactivates.
- A character actor with active regeneration at Dying 3 is not raised to Dying 4; with regeneration deactivated it is raised normally.
- Forced Regeneration: offered at full HP? No (the self-heal rule needs missing HP); offered when active and hurt; not offered when deactivated, `ignored`, or for a creature with no regeneration rule.
- A changed Forced Regeneration description is not served (the grammar rejects what it cannot read) and the audit pin fails.

---

### Task 1: Pure helpers

**Files:**
- Create: `scripts/npc-regeneration.mjs`
- Test: `tests/npc-regeneration.test.mjs`

**Interfaces:**
- Produces:
  - `FLAG = "regeneration"` (actor flag `flags.pf2e-dungeon-crawl.regeneration`, `{ phase: "pending" | "turn" }` or absent).
  - `fastHealingRules(actor): Rule[]`: `actor.rules` entries with `key === "FastHealing"` and not `ignored`.
  - `regenerationRule(actor): Rule | null`: the first such rule with `type === "regeneration"`.
  - `isRegenerationActive(actor): boolean`: a regeneration rule exists, is not `ignored`, and the flag is absent.
  - `deactivatesOn(rule, damage): boolean`: true when `rule.deactivatedBy` has a type that appears in `damage.instances` (`instance.type`; `damage` may be a number, which never matches).
  - `isFastHealingCard(message, { localize }): { type: "fast-healing" | "regeneration" } | null`: per the recognition rule in the findings.
  - `dyingCap(actor): number | null`: `3` when `isRegenerationActive(actor)`, else `null`.

- [ ] **Step 1: Write failing tests:** the helpers for the Review Focus cases with stub actors and a card built from the system source's exact flavor (both `type`s) and from a plain chat message; `deactivatesOn` for listed, unlisted, bare number and no `deactivatedBy`; `dyingCap` 3 and null.
- [ ] **Step 2: Run** `npx vitest run tests/npc-regeneration.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers (no Foundry imports; `localize` injected).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1671: regeneration helpers`.

### Task 2: Apply the turn-start card

**Files:**
- Modify: `scripts/npc-regeneration.mjs` (`onFastHealingCard`), `scripts/module.mjs` (the `createChatMessage` registration)
- Test: `tests/npc-regeneration-card.test.mjs` (new)

**Interfaces:**
- Produces: `onFastHealingCard(message, deps): Promise<"applied" | "skipped" | "ignored">` with `deps = { isActiveGm, localize, heal(actor, token, roll), note(html) }`. It returns `"ignored"` unless `isActiveGm()`, the card is recognized, the speaker is an NPC and `flags.pf2e-dungeon-crawl.regenApplied` is unset; `"skipped"` (with `note`) when `type === "regeneration"` and the actor's flag is set; otherwise heals with `message.rolls[0]` through `deps.heal` (the module's normal healing path: `actor.applyDamage({ damage: roll, token })`, which the system treats as healing for a healing roll) and updates the message flags as in the findings.

- [ ] **Step 1: Write failing tests:** apply once and never twice (same message id, a second event, an update event); a player-owned card is ignored; a non-active-GM client ignores it; a deactivated regeneration skips with the note and heals nothing; a failed heal leaves `regenApplied` unset and logs; the message update suppresses the buttons.
- [ ] **Step 2: Run** `npx vitest run tests/npc-regeneration-card.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** and register `Hooks.on("createChatMessage", (m) => onFastHealingCard(m, liveDeps()))` in `module.mjs` beside the other GM chat hooks.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1671: NPCs apply their fast healing and regeneration`.

### Task 3: Deactivation before listed damage, and its expiry

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`wrapped`, before `callOriginal`), `scripts/npc-regeneration.mjs` (`markDeactivated`, `advanceDeactivation`), `scripts/module.mjs` (`pf2e.startTurn` and the existing `pf2e.endTurn` handler)
- Test: `tests/npc-regeneration-deactivation.test.mjs` (new), `tests/reaction-intercept*.test.mjs` (existing stay green)

**Interfaces:**
- `markDeactivated(actor, damage): Promise<boolean>`: when the actor is an NPC, regeneration is active and `deactivatesOn(rule, damage)`, sets `{ phase: "pending" }` on the flag and returns true; otherwise false; never throws. Called in `wrapped` before the original runs, inside the `try` that already protects interception (a failure falls through to the original unchanged).
- `advanceDeactivation(actor, event: "startTurn" | "endTurn"): Promise<void>`: `startTurn` moves `pending` to `turn`; `endTurn` clears `turn`. Wired to the combatant's actor in `module.mjs` (active GM only).

- [ ] **Step 1: Write failing tests:** the mark is written before the original `applyDamage` is called (assert call order), for fire damage on a troll stub and not for bludgeoning; a second hit while marked changes nothing; `pending` then `startTurn` then `endTurn` clears; damage on the creature's own turn clears at the end of its next turn; a bare number never marks; a throw in `markDeactivated` still lets the damage apply.
- [ ] **Step 2: Run** `npx vitest run tests/npc-regeneration-deactivation.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** and wire the hooks.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/reaction-intercept*.test.mjs tests/npc-regeneration-card.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1671: listed damage deactivates regeneration`.

### Task 4: Dying cap

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the two `increaseCondition("dying")` sites near 12051 and 13205), `scripts/npc-regeneration.mjs`
- Test: `tests/npc-regeneration-dying.test.mjs` (new)

**Interfaces:**
- `raiseDyingCapped(actor): Promise<void>`: `increaseCondition("dying")` unless `dyingCap(actor)` is set and the current Dying value is already at or above it. Both sites call it instead of `increaseCondition("dying")` directly.

- [ ] **Step 1: Write failing tests:** a character with active regeneration at Dying 3 stays at 3 and at Dying 2 rises to 3; deactivated regeneration or no rule raises normally; an NPC defeat path is unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/npc-regeneration-dying.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1671: regeneration caps Dying at 3`.

### Task 5: `regenerationActive` and Forced Regeneration

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (`parseRequirementClause`, the predicate list comment), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` case), `tests/fixtures/npc-self-ability-audit.json` (regenerate with `node tools/npc-self-audit.mjs`), `tests/npc-self-parse-coverage.test.mjs`
- Test: `tests/npc-self-regeneration.test.mjs` (new)

**Interfaces:**
- Predicate `{ type: "regenerationActive" }` from exactly two phrasings (case-insensitive, after the optional subject "the <name>'s" or a possessive): "regeneration is currently active" and "regeneration is not currently deactivated". `npcSelfRequirementHolds` returns `isRegenerationActive(actor)` for it. Any other regeneration wording stays unparsed.

- [ ] **Step 1: Write failing tests:** the four real rows (Troll Guard 20, Troll King 15, Misbegotten Troll 25, Ravenile Rager 20) parse as `selfHeal` with the amount from the item and the new predicate; a different regeneration phrasing does not parse; the four rows are pinned by `descriptionHash` in the test; the evaluator returns true for an active regenerator and false when deactivated, `ignored` or without the rule; the coverage ratchet counts the four rows as offered, with `statefulResource` lowered by four and `MIN_OFFERED_COUNT` raised only as the regenerated audit says.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-regeneration.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the grammar clause (before the generic `is`/`is not` branches), the evaluator case, regenerate the audit fixture, and update the #1585 and #1671 pointers (a comment on #1585).
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `#1671: Forced Regeneration`.

### Task 6: Architecture and release

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new `npc-regeneration.mjs`; imports from `npc-self-parse.mjs`' sibling modules, imported by `module.mjs`, `reaction-intercept.mjs` and `dungeon-combat.mjs`); fetch `origin/main`; bump `module.json` (minor); commit `#1671: NPC regeneration model (vX.Y.0)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1671` and `Refs #1585`, no closing keyword. After the update every connected client reloads. Live check by the verifier: a troll's turn start heals it once and the card shows no apply buttons; fire damage deactivates its regeneration (no heal next turn, a note appears) and it returns after its following turn; Forced Regeneration appears on a hurt troll guard and not after fire damage; a captured real FastHealing card is recognized (if not, file a bug with the card's flavor).
