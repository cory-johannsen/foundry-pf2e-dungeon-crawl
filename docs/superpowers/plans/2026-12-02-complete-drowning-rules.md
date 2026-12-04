# Complete PF2e Drowning Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish Player Core's *Drowning and Suffocating* on top of #987: lose 1 round of air on a critical hit or a critical save failure against a damaging effect, lose all air on a spell cast or a GM "Spoke" action, GM-confirmed suffocation saves for player characters (setting `suffocationConfirm`), Breath Control's air multiplier, and restoring air ("Breathes again", expiry).

**Architecture:** A new pure module `scripts/breath-math.mjs` (max air with extension factor, subtraction clamp, end-of-turn loss, DC/damage progression) used by `scripts/save-outcome-hooks.mjs` and `scripts/save-outcome-effects.mjs`; a new thin hook module `scripts/breath-hooks.mjs` (critical-hit/critical-failure/spell-cast chat-message listeners, the `Remaining Air` context-menu actions, the GM confirmation card handler); the existing turn-end `suffocationCheck` gains a player-character branch that posts the confirmation card (or rolls straight away with the setting off).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-complete-drowning-rules-design.md`

## Global Constraints

- **Existing facts (verified in the repo):** the air effect is the system's `Effect: Remaining Air` created by `ensureRemainingAir` (`save-outcome-effects.mjs`) with `system.badge = { type: "counter", value, max }` and `flags.pf2e-dungeon-crawl.saveOutcome.kind = "remainingAir"`; `tickAir` (end-of-turn loss 1, or 2 if `deps.attackedOrCast`) deletes the effect at 0 and calls `deps.startSuffocating(combatant)`; `suffocationCheck` rolls `deps.rollSave(combatant, { save: "fortitude", dc })` only when `isAgentControlled || actor.type !== "character"` and otherwise just announces the DC (the branch this plan replaces); counters live in `saveOutcome.checks`; `suffocationDc(checks) = 20 + 5*checks`, `suffocationDamageFormula(checks) = (checks+1)d10`; `deps` come from `saveOutcomeDeps()` in `dungeon-combat.mjs`; turn hooks `runSaveOutcomeTurnEnd` (pf2e.endTurn) and `runSaveOutcomeTurnStart` run on the active GM only.
- **Critical air loss (decision 1):** subtract exactly 1 round (clamp 0) per source, for AI and player creatures alike: (a) **hit side**: a `createChatMessage` attack-roll card (`flags.pf2e.context.type === "attack-roll"`, `outcome === "criticalSuccess"`) whose target token's actor has a `remainingAir` effect (read the target from `context.target.token` like `reaction-intercept.mjs` does); (b) **save side**: a saving-throw card (`context.type === "saving-throw"`, `outcome === "criticalFailure"`) by an actor with `remainingAir` whose origin is **damaging** (`context.options` contain a `damaging-effect` entry, **discover** the exact option/trait the system emits, or `message.item?.system?.damage`/`damageRolls` non-empty). **Discover** the exact message flags against real cards (capture fixtures in `tests/fixtures/breath-message-shapes.json`; `foundry-rest` skill for a live capture if no fixture exists). One subtraction per message id (a `Set` of handled ids; a multi-target area cast posts one save card per creature, so each creature loses 1). A drop to 0 transitions **exactly once** (the shared `dropToZero` path below). Run on the active GM client only (`isActiveGmClient`), never block the message, errors logged.
- **Speaking/casting (decision 2):** a `createChatMessage` spell-cast card (`flags.pf2e.origin.type === "spell"`, context type `spell-cast` or absent) from a speaker token whose actor has `remainingAir` sets air to 0 via `dropToZero`; the effect's GM context-menu entry **"Spoke (lose all air)"** does the same, and **"Breathes again"** is the restore action (below). **Discover** how to add an entry to an effect item's context menu in v14 (`getItemContextOptions`-style hooks on the actor sheet or `getChatMessageContextOptions` do not apply); if the sheet exposes no hook, fall back to a GM-only chat card with two buttons posted by a macro-free "Air" button on the effect's whisper card (state which in the PR). Do not edit system files.
- **`dropToZero(combatant|actor)`** (shared; lives in `breath-hooks.mjs`): deletes the air effect, calls `deps.startSuffocating`, announces "runs out of air, falls unconscious and begins suffocating" -- the same three calls `tickAir` makes today (refactor `tickAir` to use it); idempotent (no air effect -> no-op, so a second source in the same turn does nothing).
- **Player-character suffocation saves (decision 3):** in `suffocationCheck`, for a `character` that is not agent-controlled: compute `dc`/damage from `checks`; if setting `suffocationConfirm` is true (world, default true, registered in `module.mjs`'s settings block): whisper the GM a card "Roll `<name>`'s DC `<n>` Fortitude save vs suffocation -- [Roll] [Skip]" carrying `flags.pf2e-dungeon-crawl.suffocationCard = { actorId, tokenId, combatId, checks, dc }`; the GM's click handler (GM client, `renderChatMessage` listener) on **Roll** runs the same outcome path as the automatic branch (`rollSave` -> failure applies `suffocationDamageFormula(checks)` as untyped damage via `deps.applyDamage`, critical failure `deps.kill`, success keeps going, `checks + 1` written) and then posts the result card; on **Skip** nothing rolls, `checks` is **not** advanced, and a public note "`<name>`'s suffocation save was skipped (GM to resolve)" is posted; a failed roll keeps the card with "Roll again". A card is single-use per `(checks)` value (stale card clicks do nothing). With the setting off the flow is identical to monsters'. Factor the outcome path out of `suffocationCheck` into `resolveSuffocationRoll(combatant, effect, deps, name)` used by both entry points.
- **Breath Control (decision 4):** `breathMath.maxAirRounds({ conMod, extensionFactor })` = `(5 + conMod) * extensionFactor` (min 1). `extensionFactor(actor)`: **discover** how the installed PF2e system represents Breath Control (feat slug `breath-control` in `actor.itemTypes.feat`, or a rule-element/flag; the spec says 25x) and read it by slug; unknown -> 1. Used in `ensureRemainingAir` at creation only (no retroactive resize).
- **Restoring air (decision 4):** `restoreAir(actor, deps)`: delete the `remainingAir` effect and the `suffocating` marker; if the actor is Unconscious (condition `unconscious`) **and** HP > 0, remove the Unconscious condition (via `actor.toggleStatusEffect("unconscious", { active: false })` / the system's condition API, **discover**), else leave it (a 0-HP creature stays Unconscious). Triggers: the GM "Breathes again" action; the effect's own expiry (`deleteItem` hook for an effect with `saveOutcome.kind` `remainingAir` or `suffocating` that was **not** deleted by `dropToZero`/tick -- guard with a short-lived `Set` of module-initiated deletions); #987's escape success path is unchanged. No position-based detection (#1201).
- **Never throw / never block:** a missing degree is "no event"; hook failures are logged; air arithmetic clamps at 0; the unconscious/suffocating transition happens once per drop.
- **Out of scope:** underwater regions (#1201), player air display (#1202), position-based "reached air", speech detection beyond spell casts, #1094's action enforcement.
- **Architecture impact:** new modules `scripts/breath-math.mjs`, `scripts/breath-hooks.mjs` (imports from `save-outcome-hooks.mjs`/`save-outcome-effects.mjs`, registered from `module.mjs`); run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.24 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A critical hit on a creature that is **not** holding its breath, a non-critical hit, and a critical failure against a **non-damaging** effect all do nothing (Task 2 tests).
- Two sources dropping the same creature to 0 in one turn (a critical hit then a spell cast) start suffocating once and announce once (Task 2 test).
- A player character at 0 HP and suffocating: Breathes again removes the air state but leaves Unconscious (Task 4 test).
- A skipped save never advances `checks` and is announced; clicking a stale card does nothing; a roll that throws leaves the card usable (Task 3 tests).
- A character with Con -5 or an unreadable Constitution still gets at least 1 round, and a character without Breath Control is unchanged (Task 1/4 tests).

---

### Task 1: Pure breath math and the air extension factor

**Files:**
- Create: `scripts/breath-math.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (`ensureRemainingAir` uses `maxAirRounds` and `extensionFactor`), `scripts/save-outcome-hooks.mjs` (re-export `suffocationDc`/`suffocationDamageFormula` from `breath-math.mjs`, unchanged names)
- Test: `tests/breath-math.test.mjs` (new), `tests/save-outcome-effects*.test.mjs` (extend the Remaining Air case)

**Interfaces:**
- `maxAirRounds({ conMod, extensionFactor = 1 }) -> number` (`max(1, (5 + conMod) * extensionFactor)`), `subtractAir(current, loss) -> number` (clamp 0), `endOfTurnLoss(attackedOrCast) -> 1 | 2`, `suffocationDc(checks)`, `suffocationDamageFormula(checks)` (moved here, behavior identical), `extensionFactor(actor) -> number` (feat slug `breath-control` -> 25; unknown -> 1; never throws).

- [x] **Step 1: Discovery**: find how Breath Control appears on a real PF2e actor (slug in the system's feats pack, `pf2e.feats-srd`; confirm it exists and its rule text, noting the multiplier in a comment).
- [x] **Step 2: Write failing tests**: max air for Con +2, 0 and -5 (floor 1), with factor 25; `subtractAir` clamp; end-of-turn loss; DC/damage progression for checks 0..3 (`20/25/30/35`, `1d10/2d10/3d10/4d10`); `extensionFactor` with and without the feat and with a malformed actor; `ensureRemainingAir` creates `max` rounds including the factor (and an existing effect is untouched).
- [x] **Step 3: Run** `npx vitest run tests/breath-math.test.mjs tests/save-outcome-effects*.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces (move, don't copy, the two suffocation helpers; keep old imports working).
- [x] **Step 5: Run** `npx vitest run tests/breath-math.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1095: breath math module and Breath Control air extension"
```

---

### Task 2: Critical air loss, casting and the shared drop-to-zero path

**Files:**
- Create: `scripts/breath-hooks.mjs`, `tests/fixtures/breath-message-shapes.json`
- Modify: `scripts/save-outcome-hooks.mjs` (`tickAir` calls `dropToZero`), `scripts/module.mjs` (register the `createChatMessage` listener), `scripts/dungeon-combat.mjs` (export the deps accessor `saveOutcomeDeps` for the hooks, or a thin `runBreathMessage(message)` wrapper beside `runSaveOutcomeTurnEnd`)
- Test: `tests/breath-hooks.test.mjs` (new)

**Interfaces:**
- `classifyBreathMessage(message) -> { kind: "criticalHit" | "criticalSaveFailure" | "spellCast" | null, actorId?, tokenId? }` (pure, never throws, uses the fixtures).
- `loseAirRound(actor, deps) -> Promise<"decremented" | "dropped" | "none">`, `dropToZero(combatant, deps) -> Promise<boolean>`, `handleBreathMessage(message, deps) -> Promise<void>` (GM client only, de-duplicated by message id).

- [x] **Step 1: Discovery**: capture the three message shapes (Strike critical hit card, critical-failure saving-throw card vs a damaging spell, spell-cast card) into the fixture file, recording the exact flag paths used for target token, outcome and "damaging" in a comment in `breath-hooks.mjs`.
- [x] **Step 2: Write failing tests**: each fixture classifies as stated; critical hit on a breath-holder subtracts 1 and a normal hit, a non-holder and a missing outcome do nothing; critical save failure vs damaging subtracts 1, vs non-damaging nothing; one subtraction per message id (replay does nothing); a drop to 0 runs `dropToZero` exactly once and a second source in the same turn is a no-op; a spell-cast card zeros the air and starts suffocating once; non-GM clients ignore; a thrown error is caught and logged.
- [x] **Step 3: Run** `npx vitest run tests/breath-hooks.test.mjs tests/save-outcome-hooks*.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces; refactor `tickAir`'s zero path to `dropToZero`.
- [x] **Step 5: Run** `npx vitest run tests/breath-hooks.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1095: lose air on critical hits, critical save failures and spell casts"
```

---

### Task 3: Player-character suffocation saves with GM confirmation

**Files:**
- Modify: `scripts/save-outcome-hooks.mjs` (`suffocationCheck` branch; extract `resolveSuffocationRoll`), `scripts/breath-hooks.mjs` (card builder, `renderChatMessage` button handler), `scripts/module.mjs` (register the `suffocationConfirm` world setting, default `true`; register the render listener), `lang/en.json` (setting name/hint)
- Test: `tests/suffocation-player-saves.test.mjs` (new; reuse the #987 turn-end test helpers: `grep -ln onCombatantTurnEnd tests`)

**Interfaces:**
- `buildSuffocationCard({ name, dc, checks, ids }) -> html` (the two buttons carry `data-action="roll|skip"`), `onSuffocationCardClick({ action, message, deps }) -> Promise<"rolled" | "skipped" | "stale" | "retry">` (GM only).
- `suffocationCheck` for a non-agent character: setting on -> whisper the card and return; setting off -> `resolveSuffocationRoll` immediately; `resolveSuffocationRoll(combatant, effect, deps, name)` holds the existing monster outcome path unchanged (success/escape, critical failure kill, failure damage, `checks + 1`).

- [x] **Step 1: Write failing tests**: with the setting on, a player's suffocation check posts exactly one GM whisper and rolls nothing; with it off the roll happens at once exactly as for a monster; Roll applies `(checks+1)d10` damage on failure and advances `checks`; critical failure marks dead; success without escape just advances; Skip does not advance `checks` and posts the public note; a second click on the same card and a card for an older `checks` value are `stale`; a throwing `rollSave` returns `retry` and keeps the card; **regression**: monster/NPC suffocation unchanged.
- [x] **Step 2: Run** `npx vitest run tests/suffocation-player-saves.test.mjs tests/save-outcome*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1095: GM-confirmed suffocation saves for player characters"
```

---

### Task 4: "Spoke" and "Breathes again" actions and air restoration

**Files:**
- Modify: `scripts/breath-hooks.mjs` (`restoreAir`, the two GM actions, the `deleteItem` expiry listener), `scripts/module.mjs` (register the context-menu/hook entry discovered per Global Constraints)
- Test: `tests/breath-restore.test.mjs` (new)

**Interfaces:**
- `restoreAir(actor, deps) -> Promise<{ restored: boolean, unconsciousRemoved: boolean }>` (deletes air + suffocating markers, removes Unconscious only when HP > 0; idempotent), `registerAirActions()` adding **"Spoke (lose all air)"** (calls `dropToZero`) and **"Breathes again"** (calls `restoreAir`) for GMs on a `Remaining Air` / suffocating effect.

- [x] **Step 1: Discovery**: confirm how a v14 effect item exposes a GM context action (see Global Constraints) and the condition-removal call; record the decision in the PR description.
- [x] **Step 2: Write failing tests**: Breathes again clears both markers and removes Unconscious at HP > 0, keeps it at HP 0; no markers -> `restored: false`; Spoke zeros air once; the expiry listener restores on natural expiry but not on module-initiated deletions (`dropToZero`, escape success); non-GM sees no actions.
- [x] **Step 3: Run** `npx vitest run tests/breath-restore.test.mjs tests/breath-hooks.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces.
- [x] **Step 5: Run** `npx vitest run tests/breath*.test.mjs tests/suffocation-player-saves.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1095: Spoke and Breathes again actions, restore air on expiry"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [x] **Step 1:** Run the `update-architecture-docs` skill (new `breath-math.mjs`, `breath-hooks.mjs` and their imports); add one sentence on the complete drowning rules to the save-outcome paragraph.
- [x] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1095: docs and version for the complete drowning rules"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A player character holding its breath (Drown, or add the effect by hand) that is critically hit loses a round; a spell cast zeros the air and starts suffocation; at the end of the suffocating character's turn the GM gets the confirmation card and Roll applies the damage (Skip does not advance the counters); with `suffocationConfirm` off it rolls automatically; a Breath Control character starts with 25x air; "Breathes again" clears suffocation (and Unconscious unless at 0 HP).

## Self-review

- Spec coverage: critical hit/failure air loss, once per source and once per drop (Task 2); speaking/casting and "Spoke" (Tasks 2, 4); player suffocation saves, setting, skip semantics, retry (Task 3); Breath Control factor at creation only (Task 1); restoring air with the 0-HP Unconscious rule and the three triggers (Task 4); error handling and #987 regression (all tasks); docs (Task 5).
- Deviations (planning-time): the hit and save events are read from the chat cards (`createChatMessage`) rather than a damage-applied hook, because the card carries the outcome and target and runs once per roll; the context-menu mechanism has a documented fallback (GM card buttons) if the v14 sheet exposes no hook; `suffocationConfirm` is a world setting registered in `module.mjs`.
- Names consistent: `breath-math.mjs`, `maxAirRounds`, `subtractAir`, `endOfTurnLoss`, `extensionFactor`, `breath-hooks.mjs`, `classifyBreathMessage`, `loseAirRound`, `dropToZero`, `handleBreathMessage`, `resolveSuffocationRoll`, `buildSuffocationCard`, `onSuffocationCardClick`, `restoreAir`, `registerAirActions`, `suffocationConfirm`.
