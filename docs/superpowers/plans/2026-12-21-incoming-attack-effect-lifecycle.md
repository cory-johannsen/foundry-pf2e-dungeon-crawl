# Effect Lifecycle: End on the Next Incoming Attack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A defender-side effect that says "the next Strike/attack made against them" (Create Opening, Sythi: Nervous Retreat, Distracting Halfling, Threatening Dance) is stamped when the module applies it and deleted by one `createChatMessage` handler after the next matching incoming attack.

**Architecture:** A hash-pinned whole-or-nothing table `data/effect-incoming-attack-ends.json`; a new leaf `scripts/incoming-attack-lifecycle.mjs` with a pure matcher, a stamp function applied at the one place the module creates a linked effect on a target (the same seam as #3356's next-roll patch), and an active-GM-only `createChatMessage` handler registered from `module.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-incoming-attack-effect-lifecycle-design.md` (Refs #3599, #3356, #3268, #3154).

**Depends on:** nothing blocking. #3356's patch seam (`effect-next-roll-patches`) is planned, not merged: this plan adds its own stamp call at the effect-creation point and rebases onto #3356's call if that merges first (both are one line in the same place).

## Global Constraints

- **Row shape (spec):** `{ effectSlug, descriptionHash, attackKinds: ["strike"] | ["strike", "spell"], attacker: "any" | "notSource", ends: "afterAnyOutcome" }`, hash-pinned with `descriptionHash` of the pack effect's description; a changed text disables the row. First batch: Create Opening (`["strike"]`, "any"), Sythi: Nervous Retreat (`["strike","spell"]`, any attack including spell attacks), Distracting Halfling (`["strike","spell"]`), Threatening Dance (`attacker: "notSource"`). Slugs, hashes and the attack-kind wording are read from the pack effect and ability text, never from memory.
- **Create Opening** (Chelaxian Fighter and Weaponmaster, 1 action, Requirements: their last action was a Strike that hit): "-2 status penalty to their AC against the next Strike made against them before the start of the Chelaxian weaponmaster's next turn." `Effect: Create Opening` is a plain -2 status FlatModifier on `ac`, `turn-start` 1 round: keep that duration.
- **The handler:** active GM only (`game.users?.activeGM?.isSelf ?? game.user?.isGM`); reads `message.flags.pf2e.context` (`type: "attack-roll"`, `action`, `target.token` a token UUID on a scene, `outcome`); the **target comes from the context, not the speaker** (#3154: an unlinked actor has no `speaker.token`). A match: the target is the effect's bearer, the attack kind is allowed, the attacker passes the filter. It deletes the stamped effect **after** the roll (the message exists after the roll, so the modifier applied to the triggering Strike). **Either outcome ends it** (a miss or critical miss too). Idempotent: deleting a missing effect is a no-op.
- The stamp is a module flag on the created effect item: `flags[MODULE_ID].endsOnIncomingAttack = { attackKinds, attacker, sourceId }` (`sourceId` the actor id of the effect's source). An effect with no incoming attack lapses on its own expiry.
- **Out of scope:** Create Opening's extra Reactive Strike rider (separate capability, left to the audit and the reporter); the ally-bound abilities (Pent-Up Taunt, Pragmatic Aid, Coordinated Distraction, I'll Get You into Position) and the attacker-side ones (Baffling Bluff, Counter Feint, Focus Hatred and others) are listed in the audit as "not covered" with reasons. #3268 (Marks) is attacker-side and does not overlap.
- `dungeon-combat.mjs` is frozen (#2388); the handler registers from `module.mjs`. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| attack message | `message.flags.pf2e.context = { type: "attack-roll", action: "strike", outcome, target: { token: "Scene.<id>.Token.<id>", actor } }`; no `speaker.token` for an unlinked attacker | n/a | dungeon-combat.mjs:3808-3817 |
| target resolution | `context.target.token.split(".").pop()` to a token id; `combatantForTokenId(combat, id)` (troop-aware, #3495) | n/a | troop-combatants.mjs |
| spell attack | context `type: "spell-attack-roll"` (the implementer confirms the live value; a Strike is `attack-roll` with `action: "strike"`) | n/a | read pf2e 8.7.2 system source |
| stamped effect | an embedded `effect` item on the bearer actor, flag under `flags[MODULE_ID]` | pack effect JSON has no module flags | module convention |

## Review Focus

- The first Strike against the bearer ends the effect whether it hits or misses; the Strike that triggers it still got the -2 (the effect is deleted after the roll).
- A Strike against someone else, a skill check, or a save does not end it.
- A spell attack ends the Sythi row's effect but not Create Opening's; the Threatening Dance row ignores an attack by its own source.
- A duplicate or replayed message deletes nothing twice and never throws; a message with no target or an unreadable context does nothing.
- An unlinked-actor attacker (no `speaker.token`) still ends the effect, and a troop-segment bearer matches through `combatantForTokenId`.
- A changed pack text disables the row (no stamp, the effect behaves as shipped).

## File Structure

- Create `data/effect-incoming-attack-ends.json`, `scripts/incoming-attack-lifecycle.mjs`, `tests/incoming-attack-lifecycle.test.mjs`.
- Modify the effect-creation seam (Task 2), `scripts/module.mjs` (one `safeRegister` line), `tools/generate-architecture-graph.mjs` GROUPS, `docs/architecture.md`.

---

### Task 1: The table, the matcher and the handler

**Files:** Create `data/effect-incoming-attack-ends.json`, `scripts/incoming-attack-lifecycle.mjs`; Test `tests/incoming-attack-lifecycle.test.mjs`.

**Interfaces:**
- Produces: `validateIncomingEndsTable(raw)` (`{ entries, problems }`, a bad or duplicate row dropped); `loadIncomingEndsTable()`, `getIncomingEndsTable()`, `setIncomingEndsTable(entries)`; `incomingEndsFor(effectSource, table): { attackKinds, attacker } | null` (slug + `descriptionHash` match); `attackMatches(stamp, context, { attackerActorId }): boolean` (pure: attack kind allowed; `attacker: "notSource"` rejects `attackerActorId === stamp.sourceId`); `endedEffectsFor(actor, context, attackerActorId): Item[]`; `registerIncomingAttackLifecycle(hooks, deps)` (the `createChatMessage` handler; `deps` default to the live world).

- [ ] **Step 1: Write the failing tests** (live-shaped: an `Effect: Create Opening` item on a live-shaped target actor carrying the stamp, and attack-roll messages with `flags.pf2e.context` as pf2e writes them): the first Strike ends it on a hit and on a miss and a critical miss, deleted after the roll; a Strike against another token, a skill check and a save do not; a spell attack ends a `["strike","spell"]` stamp and not a `["strike"]` one; `notSource` ignores the source's own attack; a replayed message deletes nothing the second time and does not throw; a context with no target does nothing; an unlinked attacker (no `speaker.token`) still matches; the table loader drops a row whose hash is stale.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/incoming-attack-lifecycle.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the module with the signatures above, shaped like `npc-nearby-creature.mjs`'s table loader (read its `validateNearbyTable`/`loadNearbyTable`) and the handler guard of `handleAttackRollForOtherReactions` (`dungeon-combat.mjs:3808`); rows' hashes are computed from the pack effect descriptions by `npc-prose-table.mjs descriptionHash` with a throwaway script, never typed.
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3599): an effect lifecycle that ends on the next incoming attack"`.

### Task 2: Stamping, the registration, docs and the audit

**Files:** Modify the effect-creation seam, `scripts/module.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test extend `tests/incoming-attack-lifecycle.test.mjs`.

- [ ] **Step 1: Write the failing tests:** an effect source created from the pack `Effect: Create Opening` through the seam carries the stamp; an unlisted effect or a changed-text effect does not; the registration runs through `safeRegister` and registers one `createChatMessage` handler.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/incoming-attack-lifecycle.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the stamp at the seam where the module builds a linked bestiary effect for creation on a target (the same call point #3356 patches: `grep -n "createEffect\|effectUuid" scripts/npc-ally-area-apply.mjs scripts/npc-ally-single-table.mjs scripts/npc-nearby-creature-apply.mjs scripts/dungeon-combat.mjs`); `incomingEndsFor` then sets the flag with `sourceId` the applying actor's id. **Create Opening has no offering row today** (the self-ability audit lists it as a `strikeRider` with no family) and **Distracting Halfling is prose-only with no linked effect** (`tests/fixtures/npc-ally-buff-audit.json`): for each of the four rows the implementer checks whether a creation seam already applies the effect, stamps those that do, and records in the PR body, per row, "stamped" or "no applier yet" (those rows stay in the table, inert, and are the follow-up to the strike-rider offering and the prose-only effect, filed as File requests below). Register the handler from `module.mjs` beside the other `ready` registrations. Write the audit as a comment block or a `LEFT_OUT` export in the new module listing the not-covered abilities with their reasons (the spec's three groups).
- [ ] **Step 4: Run to verify pass:** the file, the effect-creation tests of the seam touched, the module registration tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `incoming-attack-lifecycle.mjs` imported by `module.mjs` and the seam; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** apply Create Opening to a scratch target (by the module's seam if an applier exists, else by creating the stamped effect from the pack with the flag): the first Strike against it lands with the -2 AC and the effect is then gone; a second Strike has no penalty.
- [ ] **Step 7: Commit** `git commit -m "feat(#3599): stamp incoming-attack effects, registration, architecture docs"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`. After the merge, File requests to the reporter, when the dispatcher says: an offering row for the Chelaxian Create Opening strike rider (with its extra Reactive Strike rider), and a linked effect for Krell's prose-only Distracting Halfling.

## Self-review

- Spec coverage: the table and row shape (Task 1); the stamp (Task 2); the single GM-only handler, target from the context, after-the-roll deletion, either outcome (Task 1); the kind and attacker filters (Task 1); duration kept (constraint); the rider out of scope; the audit of the ally-bound and attacker-side abilities (Task 2); the six spec tests (Task 1).
- Found beyond the spec: Create Opening has no offering row and Distracting Halfling has no linked effect, so two of the four rows can be inert until an applier exists; stated in Task 2 and as follow-up File requests.
- Left to code reads at implementation: the live spell-attack context type, the exact effect-creation seam, and each effect's slug.
- Types: `validateIncomingEndsTable`, `incomingEndsFor`, `attackMatches`, `endedEffectsFor`, `registerIncomingAttackLifecycle`, the `endsOnIncomingAttack` flag shape are named the same in every task.
