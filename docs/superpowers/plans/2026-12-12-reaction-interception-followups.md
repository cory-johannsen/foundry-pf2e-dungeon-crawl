# Reaction interception follow-ups (re-baselined) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three items #963 deferred to #1392 against what `main` has today: deterministic save-outcome interception for system-rolled saves, ally-resistance damage reduction at the `applyDamage` seam for every identifiable damage source, and the player-client commit relay (`commitReaction`) where a player client can actually originate a decision.

**Architecture:** Each item starts with a short evidence gate that decides what is left to build, because later tickets (#962, #1030, #1034, #1035, #1391, #1612) built parts of this layer after the October plan. What remains is built in the existing files: pure decisions in `scripts/reaction-intercept-core.mjs`, hooks and commits in `scripts/reaction-intercept.mjs`, the relay in `scripts/dungeon-remote.mjs` and `scripts/dungeon-permissions.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-10-09-ai-reaction-interception-design.md` (the October design; no new spec). The October plan `docs/superpowers/plans/2026-10-09-ai-reaction-interception.md` is superseded by this one for #1392 (its Task 6 relay text was never built).

## Global Constraints

- Interception stays fail-open and behind the existing kill switch (`reactionInterception` setting, `interceptionEnabled(phase)` in `reaction-intercept.mjs:86`) and the verified-version list (`VERIFIED_INTERCEPT_PF2E_VERSIONS`, currently 8.5.0 and 8.7.2). Every new phase has its own phase name so a repeated error disables only that phase.
- Decisions in intercepted flows are deterministic; no agent-service call. Reroll and two-roll reactions stay on #1035's path (`check-roll-intercept.mjs`), not here.
- A commit is idempotent on `commitId` (`committedIds`) and re-checks the authoritative reaction-used state on the GM client; a rejected commit posts a GM note and the adjustment already shown stands.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1392, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge (a live human-GM run and a GM-less run).

## Review Focus

- A save the system rolled for an AI saver whose reaction adjusts the degree: the card is created already corrected (flag and visible markup), one public note, one commit, never two cards (Task 2).
- A save card the module rolled itself (`moduleSaveRollDepth > 0`) or a card a reroll already shaped (`saveRerollReaction`, `unveilSecretReveal`) must not be adjusted twice (Task 2).
- The reaction already spent, the reactor defeated or unable to see the saver: no adjustment (Task 2).
- Damage whose source cannot be identified (no `item`, an item with no actor, a trap or hazard): no ally-resistance reduction and no error (Task 1).
- Ally resistance never makes damage negative, never applies twice to one roll, and is not applied when the protector is the damaged creature (Task 1).
- A commit arriving from a non-host player client is executed once on the GM client, rejected when the reaction is already spent, and never throws into the sender (Task 3).
- The kill switch off: no hook, wrapper or relay handler changes anything (all tasks).

## Planner findings

- **Item 2, ally-resistance damage reduction, is largely built.** `interceptDamage` (`reaction-intercept.mjs:525`) already runs `resolveAllyProtection` (`dungeon-combat.mjs:6491`) for a human-driven attacker's identified weapon or spell item and carries the result as `__allyProtection`, which the wrapper applies through `applyDamageWithProtection` (champion Retributive Strike, Flash of Grandeur, Glimpse of Redemption, Liberating Step, #962/#1030). What October called "ally resistance" for NPC protectors (#961's `enemyDamagesAlly` rows: Archon's Protection and similar) overlaps #1887 ("reactions that act before the hit or damage resolves"), which is open and unplanned. This plan therefore pins the shipped behaviour with tests and closes the real gap only: damage with no `args.item`, which `interceptDamage` rejects at `:531-532`; Task 1 decides per case whether the source is recoverable (a spell card's `item`, a roll's `options.origin`) or stays unprotected on purpose.
- **Item 1, save-outcome interception, is still open.** `handleSaveRollForReactions` (`dungeon-combat.mjs:13745`) works after the card exists (#960): it announces the adjustment, records `reactionAdjustedOutcome` on the message and never rewrites `flags.pf2e.context`, because "whether the system's own spell/damage cards honor an edited outcome is unverified". Task 2 starts with the gate that answers that from the 8.7.2 source and only then builds the pre-card path. The reroll-type reactions already shape the card before it exists through the `Check.roll` wrapper (`check-roll-intercept.mjs`, #1035), so this task covers only the deterministic ones (the adjustments `saveReactionApplies` and the pure helpers in `npc-reactions-saves.mjs` decide: improve or worsen one degree, a recomputed +bonus).
- **Item 3, the relay, mostly is not needed.** The attack, spell, save-reroll and Unveil Secret commits already ride a flag on the message the player's own client creates, and the active GM's `createChatMessage` handler commits it (`reaction-intercept.mjs:241, :362, :385, :410`): any party-character owner's client already works. What stays GM-client-only is `preCreateItem` condition negation (`interceptCreateItem`, `:433`) and the `applyDamage` wrapper (`onReady`, `:676`, installed only when `game.user.isGM`). Task 3's gate establishes whether a non-GM client can originate either (the document is created or damaged from a player's client, so the `preCreate` hook and the wrapper would run there). Only if it can does Task 3 add a `commitReaction` relay action; otherwise the item closes with a recorded finding and a regression test, and the October Task 6 is retired.
- **Stale October assumptions to ignore:** `commitReaction` in `WIDENED_ACTIONS`/`DUNGEON_ACTIONS` does not exist (`grep commitReaction scripts/` is empty); the "Task 5 wrapper" is the existing `installApplyDamageWrapper`; the kill switch and version allowlist exist.
- #1392 is a dependency of #1574 (the 1.0 release tag). #1887 overlaps item 2 and touches `interceptDamage` too: serialize with it.

---

### Task 1: Pin and close the ally-resistance gap

**Files:**
- Modify (only if the gate finds a recoverable source): `scripts/reaction-intercept.mjs` (`interceptDamage` `:525`)
- Test: `tests/reaction-intercept-damage.test.mjs` (new; or extend the existing interception tests, `grep -ln "interceptDamage" tests/`)

**Interfaces:**
- Produces: a documented, tested contract for `interceptDamage(actor, args)`: which `args` shapes yield `__allyProtection`. If a recoverable source is found, a pure `damageSourceActor(args) -> actor | null` helper (item actor first, then the roll's `options.origin.actor` uuid resolved through `fromUuidSync`, else null) used in place of `item?.actor`.

- [x] **Step 1 (gate): list what reaches `applyDamage` today.** In a test, build the arg shapes the system's Apply button passes for (a) a Strike damage card, (b) a spell damage card, (c) a basic-save spell damage card, (d) a persistent-damage tick, (e) a trap or hazard damage card, (f) the module's own `applyDamage` calls. For each, record in a table in the test file's header whether `args.item?.actor` is present (read `pf2e.mjs` 8.7.2 damage-roll `context.origin` and `item` handling via `gh api repos/foundryvtt/pf2e/contents/src/module/system/damage/helpers.ts` and the chat-message damage buttons; cite the files). Decide: recoverable sources get a helper in Step 3; the rest stay unprotected by design and the table says so.
- [x] **Step 2: Write the failing/characterization tests:** a human-driven attacker's Strike on an AI ally with an unused Retributive Strike champion in range gets `__allyProtection` with the resistance; a spell damage card does too (if gate says recoverable) and a damage with no source does not and does not throw; the protected damage is reduced by the resistance and never below zero; a second application of the same roll does not reduce twice (the `WeakSet`-style once-per-roll guard the wrapper uses, or add one); the damaged creature being the champion itself is the self-trigger row only; the kill switch off returns null; a defeated champion or a spent reaction gives no protection.
- [x] **Step 3: Run, then implement only what the failing tests demand.** `npx vitest run tests/reaction-intercept-damage.test.mjs` (expected: characterization tests pass, new-source tests fail until the helper exists). **Done 2026-12-12: gate found no recoverable source (see the header of `tests/reaction-intercept-damage.test.mjs`); all 11 tests are characterization pins that pass on today's code; no helper built, so there was no red run for Task 1.**
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/reaction-intercept-damage.test.mjs` plus the existing interception and ally-protection tests (`grep -ln "interceptDamage\|resolveAllyProtection\|applyDamageWithProtection" tests/`) PASS.
- [x] **Step 5: Commit** `test(#1392): pin ally-resistance interception; recover the spell damage source` (Refs #1392, stays open).

---

### Task 2: Save-outcome interception before the card

**Files:**
- Modify: `scripts/reaction-intercept-core.mjs` (new `decideSaveAdjustment`), `scripts/reaction-intercept.mjs` (new `interceptSaveMessage`, `commitInterceptedSave`, registration in `registerReactionInterception`), `scripts/dungeon-combat.mjs` (`handleSaveRollForReactions` skips a card already intercepted)
- Test: `tests/reaction-intercept-save.test.mjs` (new), `tests/reaction-intercept-core.test.mjs`

**Interfaces:**
- Consumes: `collectSaveReactionOptions(combat, saver, event)` and `saveReactionApplies` (`npc-reactions-saves.mjs`), `better`/`worse`/`degreeFor`, `patchDegreeInFlavor` (`reaction-intercept-html.mjs:22`), `committedIds`, `spentLocally`.
- Produces: `decideSaveAdjustment(options, event) -> { option, newDegree } | null` (pure; highest-priority eligible deterministic option whose result changes the degree in the saver's favour, never a reroll def); `interceptSaveMessage(message, data)` (synchronous, never throws, phase `"saveCard"`): for a `saving-throw` card of an AI-controlled saver in a module combat, calls `message.updateSource` with `flags.pf2e.context.outcome`, `flags.<module>.reactionIntercept` (a commit record with `kind: "save"`) and the patched flavor; `commitInterceptedSave(message)` on the active GM's `createChatMessage`: re-checks the reaction is unused, runs the reaction's own effects through `executeSaveReaction`, whispers on rejection.

- [x] **Step 1 (gate): does the system honor an edited save outcome?** Read the 8.7.2 source (`gh api` for `src/module/system/check/` and the spell/damage chat-card handlers) for what reads `flags.pf2e.context.outcome` of a `saving-throw` message after creation (the Apply-damage buttons on a basic-save spell card, the "re-roll" and "reveal" handlers). Record the finding in the `interceptSaveMessage` header. If a consumer re-derives the degree from the roll total and DC instead, the flag edit changes the card only and the module's own damage paths must read `reactionAdjustedOutcome` (they already do for attack cards: reuse `reactionAttackMisses`-style skipping); write that as the documented limit. If nothing consumes the flag, stop and message the planner.
- [x] **Step 2: Write the failing tests.** Pure: `decideSaveAdjustment` picks the improve-one-degree reaction when it changes the degree, none when the degree cannot improve (a critical success), ignores reroll defs, prefers the higher priority, returns null for an empty list or a spent reactor. Hook (mocked Foundry as in the existing interception tests): a `saving-throw` card of an AI saver with an eligible reaction is updated (outcome flag, commit record, flavor) and a second card for the same `commitId` is not; a card from the module's own roll (`moduleSaveRollDepth`), one carrying `saveRerollReaction` or `unveilSecretReveal`, a card of a player-controlled saver, and an unreadable context are left alone; the hook never throws on malformed data and never returns a value; the kill switch off does nothing. Commit: runs once on the active GM, is idempotent, rejects with a whisper when the reaction is spent, and does nothing on a non-GM client. `handleSaveRollForReactions` skips a message that carries the new commit flag (no double adjustment).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/reaction-intercept-save.test.mjs tests/reaction-intercept-core.test.mjs` FAIL.
- [x] **Step 4: Implement** the pure decision, the hook branch and the commit, and register both beside the existing ones (`Hooks.on("preCreateChatMessage", ...)` extends the existing callback; `Hooks.on("createChatMessage", commitInterceptedSave)`).
- [x] **Step 5: Run to verify they pass, then the neighbours.** `npx vitest run tests/reaction-intercept-save.test.mjs tests/reaction-intercept-core.test.mjs` plus the #960/#1035 save-reaction tests (`grep -ln "handleSaveRollForReactions\|saveReactionApplies\|commitSaveReroll" tests/`) PASS.
- [x] **Step 6: Commit** `feat(#1392): deterministic save-outcome interception before the card`. **Done 2026-12-12. Deviations: the commit flag is `saveReactionIntercept` (not `reactionIntercept`, whose key `commitInterceptedAttack` consumes); the commit helper is `commitSaveAdjustmentReaction` in `dungeon-combat.mjs`; the "spent reactor" case is tested at the hook (collector filter and `spentLocally`), since `decideSaveAdjustment` is pure; gate verdict is in the header of `reaction-intercept.mjs`; red run saved as red-task2.txt.**

---

### Task 3: The commit relay, only where a player client can originate it; version bump

**Files:**
- Modify (conditional on the gate): `scripts/dungeon-permissions.mjs` (`WIDENED_ACTIONS` `:92`), `scripts/dungeon-remote.mjs` (`DUNGEON_ACTIONS` `:60`, the relay handler `:242`), `scripts/reaction-intercept.mjs` (`interceptCreateItem` `:433`, `onReady` `:676`)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/reaction-intercept-relay.test.mjs` (new), `tests/dungeon-remote.test.mjs`, `tests/dungeon-permissions.test.mjs`

**Interfaces:**
- Produces (if the gate says a non-GM client can originate): a relay action `commitReaction` whose payload is the commit record `{ commitId, combatId, reactorId, defId, round, ... }` plus a `kind` (`"condition"` or `"damage"`); `WIDENED_ACTIONS` contains it so any party-character owner may send it; the GM handler re-validates (combat exists, reactor is an agent-controlled combatant, reaction unused, round matches) and runs the existing commit for that kind, idempotent on `commitId`. `interceptCreateItem` and the wrapper then run their synchronous decision on any client and relay the commit instead of committing locally.

- [x] **Step 1 (gate, decisive): which client runs the hooks.** From the 8.7.2 source and the Foundry 14 document lifecycle, establish for (a) a harmful condition applied to an AI NPC by a player's spell or effect and (b) an Apply-damage click on an AI NPC by a player: does `preCreateItem` / `actor.applyDamage` run on the player's client, or does the system/Foundry route the write to a GM client before any hook? Evidence: the pf2e socket handlers (`gh api repos/foundryvtt/pf2e/contents/src/module/system/socket.ts` or equivalent) and Foundry's permission rules for creating embedded documents on a non-owned actor. Write the verdict in the header of `reaction-intercept.mjs` (one paragraph per case). **Done: both cases are GM-only (no player-client origin); verdict in the header, evidence in `tests/reaction-intercept-relay.test.mjs`.**
- [x] **Step 2: Write the tests for the verdict.**
  - **If both cases are GM-routed (no player-client origin):** add `tests/reaction-intercept-relay.test.mjs` pinning that `interceptCreateItem` and the wrapper do nothing on a non-GM client and that no `commitReaction` action exists in `WIDENED_ACTIONS`; do Step 3 and Step 4 as no-ops, record the finding on the ticket, and skip to Step 5.
  - **If a case can originate on a player client:** failing tests that a player-originated condition negation decides locally, cancels creation, and sends exactly one `commitReaction`; the GM handler commits once, rejects a spent reaction with a GM note, ignores an unknown `commitId` replay, refuses a reactor that is not an agent-controlled combatant, and a sender that is not a party-character owner is refused by the relay's own permission rule (`dungeon-permissions.mjs`); the same for a damage commit; the kill switch off sends nothing; a GM client commits directly with no relay.
- [x] **Step 3 (skipped: no relay branch; the pins in Step 2 pass on today's code, so there is no red run for Task 3): Run to verify they fail** (relay branch only). `npx vitest run tests/reaction-intercept-relay.test.mjs tests/dungeon-remote.test.mjs tests/dungeon-permissions.test.mjs` FAIL.
- [x] **Step 4 (skipped: no relay branch): Implement** the action and the non-GM decision paths (relay branch only), keeping the GM-client behaviour unchanged.
- [x] **Step 5 (skipped by instruction: the dispatcher bumps `module.json` at merge time; a bump must be above `origin/main` then): Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 6: Run the neighbours.** `npx vitest run tests/reaction-intercept-relay.test.mjs tests/reaction-intercept-save.test.mjs tests/reaction-intercept-damage.test.mjs tests/reaction-intercept-core.test.mjs tests/dungeon-remote.test.mjs tests/dungeon-permissions.test.mjs` plus every existing interception test (`ls tests | grep -i "intercept"`) PASS; one full suite on the branch before the PR.
- [x] **Step 7: Commit** `feat(#1392): commitReaction relay where a player client originates the decision (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1392, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** a possible new import edge in `dungeon-remote.mjs` (relay branch only); run `update-architecture-docs` in the same PR if so.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** (1) a player's spell forces a save on an AI saver with an improve-a-degree reaction, in a human-GM run and a GM-less run: the card appears already corrected; (2) a player's Strike damages an AI ally next to an AI champion: the damage is reduced; (3) a condition cast on a Slough Skin creature from a non-host player's client (only if Task 3's gate found that path); then flip the kill switch and confirm the retroactive fallback.
- **Owner review points:** (1) item 2 is mostly shipped by #962/#1030 and overlaps #1887, so this ticket pins it and closes only the recoverable damage sources; (2) the October relay design is retired unless Task 3's gate finds a player-client origin; (3) a save-card flag edit may change the card only, with module-side damage reading `reactionAdjustedOutcome` (Task 2's gate decides).
