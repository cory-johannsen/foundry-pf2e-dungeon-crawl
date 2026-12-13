# Panic the Dead Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a Cleric with Panic the Dead damages an undead with the Heal spell, an undead that fails its basic Fortitude save is also Frightened 1, and one that critically fails also gains Fleeing until the start of the Cleric's next turn, mindless undead included.

**Architecture:** One pure rider (`panicTheDeadRider`) in a new `scripts/panic-the-dead.mjs`, called from the two places a Heal save result is known: the module's own save seam `rollSaveWithReactions` (`dungeon-combat.mjs` ~14472, the AI's casts) and the chat-card hook `handleSaveRollForReactions` (~14664, a player's sheet cast).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-panic-the-dead-design.md` (#2590, from the #2569 audit).

## Global Constraints

- Pin: feat `Panic the Dead` (`feats/class/cleric/level-2/panic-the-dead.json`, traits cleric, emotion, fear, mental; rule elements a `Note` only) `descriptionHash` `1182c62910557a` (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints it in Task 1 Step 1). A changed text disables the rider and whispers the GM once. Lookup by the per-feat-item flag (a class feat). A rider, not an action: no cost, no candidate.
- Only the Heal spell (`spells/spells/rank-1/heal.json`, slug `heal`): matched by the spell's slug `heal` (the `origin:item:slug:heal` roll option on a card, `spell.slug` on the AI's cast), never other vitality spells. Only when the caster has the feat and the saving creature has the `undead` trait. Only a Fortitude save outcome of `failure` or `criticalFailure` does anything.
- Frightened 1 uses the system's condition; Fleeing is a timed effect from the Cleric lasting until the start of the Cleric's next turn (`duration { unit: "rounds", value: 1, expiry: "turn-start" }` on an effect whose origin is the Cleric, granting the `fleeing` condition), tagged `flags.pf2e-dungeon-crawl.panicTheDead = true`.
- Mindless undead are not immune "due to being mindless": the rider must not be stopped by the mindless mental immunity, but every other immunity (a specific fear or condition immunity) still applies. Task 2 Step 1 settles how the system refuses a condition on a mindless creature and the rider's application goes through the way that does not.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2590, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat | `type: "feat"`, `system.traits.value`, `rules: [Note]` | prepared item on `actor.itemTypes.feat`; printed live in Task 1 Step 1 |
| save card | n/a | `message.flags.pf2e.context { type: "saving-throw", outcome, domains, options }` and `message.flags.pf2e.origin { type: "spell", uuid, actor, rollOptions: ["origin:item:slug:heal", ...] }`; confirm live in Step 1 (the owner-review point on origin) |
| caster | n/a | the origin actor resolved from `origin.actor` (a UUID); on the AI path the `caster` combatant's `actor` |
| undead | n/a | `actor.traits` (a Set of slugs, prepared) contains `undead`; mindless is `mindless` in the same set; never read from `system.traits.value` of a compendium actor alone |
| conditions | condition items | `actor.increaseCondition("frightened", { value: 1 })`; `actor.itemTypes.condition`; live behaviour on a mindless creature checked in Task 2 Step 1 |
| Heal on the AI path | n/a | `rollSaveWithReactions(combat, caster, target, "fortitude", dc, { spell })` returns the outcome string; `spell.slug` |

Type branches: failure vs critical failure vs success vs critical success; undead vs living; mindless vs not; Heal vs another vitality spell; a Cleric with and without the feat; a player's sheet cast vs the AI's cast. Each is in the tests, with live-shaped message flags beside the pack shape.

## Review Focus

- A success or critical success, a living target, a non-Heal spell or a caster without the feat applies nothing (Task 1).
- A failure gives Frightened 1; a critical failure also gives Fleeing until the Cleric's next turn starts (Task 1).
- A mindless undead is affected; another specific immunity still blocks it (Task 2).
- Both a player's sheet cast and the AI's cast trigger it, once per save (Task 2).
- A drifted text disables the rider (Task 1).

## Planner findings

- The AI's saves do not reach `handleSaveRollForReactions` (`moduleSaveRollDepth > 0` returns early at ~14666), so the chat hook covers a player's cast only; the AI's casts are caught inside `rollSaveWithReactions`, which already holds the caster, the spell, the target and the final outcome. Two call sites, one pure function, and a per-message `handledSaveMessages`-style guard so a save is never handled twice.
- Whether the AI casts Heal against undead at all (as damage with a basic Fortitude save) is not known from the code; Task 2 Step 1 reads it live and records it. If it does not, only the player path is exercised and the AI path ships tested but dormant.

---

### Task 1: The rider

**Files:**
- Create: `scripts/panic-the-dead.mjs` (`PANIC_THE_DEAD = { name, descriptionHash: "1182c62910557a" }`, `isPanicTheDead(item)`, `panicTheDeadRider({ outcome, spellSlug, casterActor, targetActor }) => { frightened: 1, fleeing: boolean } | null`, `fleeingEffectSource(casterActor, targetActor)`, `applyPanicTheDead(rider, casterActor, targetActor, deps?)`)
- Test: `tests/panic-the-dead.test.mjs` (new)

**Interfaces:**
- Produces: `panicTheDeadRider` returns null unless the spell slug is `heal`, the caster has an unmodified Panic the Dead, the target has the `undead` trait and the outcome is `failure` (frightened 1) or `criticalFailure` (frightened 1 and fleeing); `applyPanicTheDead` applies the condition and the effect and posts one short card naming the undead, the save result and the conditions.

- [ ] **Step 1 (live gate, worker, read-only):** re-print the hash; on the live world print Father Threepwood's feat item, one real Heal save card's `origin` and `context`, and an undead's `traits`; record on the ticket.
- [ ] **Step 2: Write the failing tests:** `isPanicTheDead` true for the real text and false for a one-word change; the rider for each outcome with an undead target; null for a living target, a non-Heal slug (another vitality spell), a caster without the feat and a success; `fleeingEffectSource` has the one-round turn-start duration and the module flag; `applyPanicTheDead` adds Frightened 1 and, on a critical failure, the fleeing effect. Fixtures carry the live shapes (`traits` as a Set, message flags) beside the pack shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/panic-the-dead.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2590): Panic the Dead rider`.

---

### Task 2: The two seams, mindless undead, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`rollSaveWithReactions` ~14472: call the rider after the final outcome for `options.spell` with slug `heal`; `handleSaveRollForReactions` ~14664: for a card whose `origin` is a Heal spell, resolve the caster actor and call the rider before the reaction collection; both guarded so a save is handled once), `scripts/panic-the-dead.mjs` (the immunity-bypassing application), `docs/architecture.md` (via `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/panic-the-dead-seams.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: no new public names beyond the application path; both seams call `applyPanicTheDead` at most once per save.

- [ ] **Step 1 (live gate, worker, read-only):** on a scratch scene with a mindless undead and a non-mindless undead: create a Frightened condition with `increaseCondition` and note whether the mindless one refuses it; try creating the condition item directly (`createEmbeddedDocuments("Item", [conditionSource])`) and a `GrantItem` effect; record which one succeeds on the mindless creature and still refuses a specific fear immunity; read whether the AI casts Heal against undead; record on the ticket and use the working path in Step 4.
- [ ] **Step 2: Write the failing tests:** a failed Fortitude save card for a Heal cast from the Cleric's sheet applies Frightened 1 once; a critical failure also applies Fleeing; the AI's `rollSaveWithReactions` for a `heal` spell applies it from the returned outcome; a mindless undead is affected; a creature with a fear immunity is not (the immunity still applies); a re-delivered card or a second call for the same save does nothing more; a non-Heal vitality spell and a caster without the feat apply nothing. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/panic-the-dead-seams.test.mjs` FAIL.
- [ ] **Step 4: Implement** both call sites and the mindless-safe application.
- [ ] **Step 5: Run to verify they pass,** then `npx vitest run tests/panic-the-dead.test.mjs tests/panic-the-dead-seams.test.mjs tests/module-manifests.test.mjs` plus the neighbours of the save seam (`ls tests | grep -i "save-react\|reaction-save"`). PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md`.
- [ ] **Step 7: Commit** `feat(#2590): Panic the Dead on Heal saves (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2590, stays open").

---

## Gate

- **Architecture impact:** a new `scripts/panic-the-dead.mjs` called from `dungeon-combat.mjs`; Task 2 runs `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Father Threepwood casts Heal on a skeleton (mindless undead) and a ghoul: a failed save gives Frightened 1, a critical failure also Fleeing until his next turn; a success gives nothing; Heal on a living ally and another vitality spell give nothing.
- **Owner-review points:** (1) how the mindless immunity is bypassed (Task 2 Step 1 reports the working path); (2) whether the AI's Heal cast posts a save for undead at all, which decides whether the AI path is live or dormant.
