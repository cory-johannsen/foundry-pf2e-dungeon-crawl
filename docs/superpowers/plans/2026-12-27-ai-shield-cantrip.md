# The AI Casts the Shield Cantrip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI casts the Shield cantrip on itself as a last-action filler, the spell ends and its 10-minute immunity applies after a Shield Block, and a Barrier Shield holder without Shield Block modifies the cast (the AI policy deferred from #3984).

**Architecture:** A new leaf `scripts/shield-cantrip.mjs` (pinned spell check, candidate, offer closure, execute, post-block immunity), in the style of #3958's self-cast route (`battleFormOfferFor`, `executeBattleFormSpell`, `BATTLE_FORM_SPELL_CORE` in `combat-spell-executors.mjs`). `buildCandidateList` (`scripts/agent-candidates.mjs` ~2358) gains one offer-closure parameter; `dungeon-combat.mjs` gets exactly two one-line call sites (the offer closure at ~3095 beside `battleFormOffer`, the execute branch at ~3572 beside `castBattleForm`). `isBuffSpellInScope` (`combat-leaves.mjs:964`) is not touched. The Shield Block collector (`combat-leaves-4.mjs`) needs no change: it already reads `attributes.shield`, which the effect sets.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-ai-shield-cantrip-design.md` (Refs #4026, #3984; follows `2026-12-26-barrier-shield-design.md`).

**Depends on:** nothing unresolved: #3984's code is on `main` (`scripts/barrier-shield.mjs`: `BARRIER_OPTION`, `hasBarrierShieldFeat`, `isShieldEffect`, `onShieldEffectCreated`).

## Global Constraints

- **Facts (pf2e 8.7.2):** Shield is a 1-action cantrip with empty target and range (so `isBuffSpellInScope` rejects it and the AI never casts it today). "Spell Effect: Shield" has three rules: it overrides `system.attributes.shield` (`raised: true`, `ac: 1`, hardness `5*ceil(@item.level/2)`) and sets the `self:shield:equipped` roll option. "After you use Shield Block, the spell ends and you can't cast it again for 10 minutes." Nothing in `scripts/` handles that end today.
- **Casting makes no effect** (`barrier-shield.mjs` header, live-checked): the AI path creates the effect copy itself, as `castBuffSpellAndApply` does: cast the entry on the caster with the check dialogs off (restored after), then create a copy of the linked effect on the caster's own actor with `system.level.value` set to the CAST rank so hardness heightens.
- **Pin:** Shield pinned by name and `descriptionHash` (hash by a throwaway script from the pack text, never typed; a drifted text turns the offer off): `isShieldCantrip(spell): boolean`.
- **Offer policy (the specifier's call, flagged for the owner):** offered when no shield is raised, "Spell Effect: Shield" is not on the caster, "Effect: Shield Immunity" is not on the caster, and the caster cannot raise a real shield (none equipped, or its hands are full), because Raise a Shield costs the same action, is not consumed by a block, and a spell shield would be strictly worse. It ranks as a LAST-ACTION FILLER: considered only after the caster's Strikes and its attack, debuff and heal spells, so it never replaces an attack (insert it last, as `battleFormOffer` does with `candidates.splice(candidates.length - 1, ...)`, and only when no candidate of those kinds remains).
- **Shield Block closes the loop:** after a Shield Block that used the spell's shield (`attributes.shield.itemId` equals the Spell Effect: Shield id) the module deletes that effect and creates "Effect: Shield Immunity" (10 minutes). It applies in the module's own Shield Block resolution (`executeShieldBlock`, `combat-leaves-2.mjs:833`) for AI and players alike; Task 1 finds where a player's block executes.
- **Barrier Shield policy (#3984):** a caster holding the feat (`hasBarrierShieldFeat`) that has no Shield Block reaction sets the roll option `spell-trickster:barrier-shield` before the effect copy is created and clears it right after (the option is read when the effect is CREATED, not at the cast: `barrier-shield.mjs` header), so `onShieldEffectCreated` makes the Barrier Shield effect. The clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`. A caster with Shield Block keeps the default. The active GM client creates the Barrier Shield effect, so a non-GM acting client waits for it (Task 1 checks the timing).
- **Left out:** Shield cast on an ally (self-only); a player's own cast (stays manual).
- Tests and fixtures use made-up names. `dungeon-combat.mjs` frozen (#2388): only the two one-line call sites; the source-pin tests that `readFileSync` it run after the edit (`grep -l "dungeon-combat.mjs" tests/*.test.mjs` names them). Hooks obey the module-load test. Agents never bump `module.json`.
- Architecture impact: a new leaf; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| Shield effect | name "Spell Effect: Shield" (no pack `system.slug`; live slug expected `spell-effect-shield`), pack id `Jemq5UknGdMO7b73` | Task 1 |
| Shield Immunity | name "Effect: Shield Immunity", no pack slug | Task 1 |
| shield attributes | `actor.attributes.shield` (`raised`, `hardness`, `itemId`) on a character and an NPC once the effect exists | Task 1 |
| heightening | whether the copy's `system.level.value` heightens hardness | Task 1 |
| candidate wiring | `battleFormOffer` param and the `castBattleForm` branch | `dungeon-combat.mjs:3095, 3572` |

## Review Focus

- Offered with no shield; refused with a raised shield, Shield Immunity, Spell Effect: Shield already up, or a real shield equipped; never ahead of a Strike or attack/debuff/heal spell.
- The cast creates the effect at the cast rank; the Shield Block collector then sees hardness 5 (10 at rank 3); one slot or use is spent, none for a cantrip.
- A block deletes the effect and creates the immunity; a recast is refused for 10 minutes; a block with a real shield (itemId differs) does neither.
- A drifted spell text is ignored; a Barrier Shield holder without Shield Block sets the toggle for the effect creation and clears it; one with Shield Block does not.

## File Structure

- Create `scripts/shield-cantrip.mjs`, `tools/gen-shield-cantrip-pin.mjs`, `data/shield-cantrip-pin.json`, `tests/shield-cantrip.test.mjs`.
- Modify `scripts/agent-candidates.mjs` (the offer parameter), `scripts/dungeon-combat.mjs` (two one-line sites), `scripts/combat-leaves-2.mjs` (the post-block call), `scripts/form-state.mjs`/`scripts/agent-action-display.mjs` (the candidate type's kind and label, as `castBattleForm`), `docs/architecture.md`.

---

### Task 1: Live reads (read-only; the live part by the ops-verifier in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** Check the live slugs and ids of "Spell Effect: Shield" and "Effect: Shield Immunity"; `attributes.shield` on a character and an NPC once the effect exists; whether the copy's `system.level.value` heightens hardness.
- [ ] **Step 2:** Find where the module resolves a Shield Block for AI and for players (`grep -n "executeShieldBlock\|shieldBlockRequest" scripts/*.mjs`); name the post-block call site and how a player's block is observed (a chat-message or item hook).

### Task 2: The leaf, the call sites and the post-block immunity

**Files:** the Create and Modify lists above.

**Interfaces:**
- Produces: `isShieldCantrip(spell): boolean`; `SHIELD_CANDIDATE_TYPE = "castShield"`; `shieldOfferFor(combatant): (candidates, actionsRemaining) => candidate[]`; `executeShieldCantrip(combat, combatant, candidate, core): Promise<{ performed, attacks: 0, text, tone }>`; `afterShieldBlock(actor, deps): Promise<boolean>`; `shieldOfferRefusal(actor): string | null`.
- Consumes: `BATTLE_FORM_SPELL_CORE`-style `core` (`castSpellEntry`, `fromUuid`, `user`); `hasBarrierShieldFeat`, `BARRIER_OPTION`, `isShieldEffect`.

- [ ] **Step 1: Write the failing tests** (live-shaped character and NPC with real Shield spell items and effects): the four Review Focus groups.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/shield-cantrip.test.mjs tests/barrier-shield.test.mjs tests/battle-form-spells.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above; the pin generator and file; the two one-line `dungeon-combat.mjs` sites and the `buildCandidateList` parameter; the post-block call at the Task 1 site; the type's display label and kind mapping.
- [ ] **Step 4: Run to verify pass:** the same files plus the source-pin tests that read `dungeon-combat.mjs`, `grep -ln "agent-candidates\|combat-leaves-2\|executeShieldBlock" tests/*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch caster with Shield and no real shield casts it as its last action; a block ends the spell and the immunity appears; a scratch Barrier Shield holder without Shield Block gets the Barrier Shield effect.
- [ ] **Step 7: Commit** `git commit -m "feat(#4026): the AI casts Shield"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests, module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: pinned leaf and candidate; cast plus effect copy at cast rank; offer policy and filler ranking; block ends the spell plus immunity; Barrier Shield policy; tests (Review Focus); Task 1's reads.
- Found beyond the spec: #3984 is merged, so the policy can be wired now; the roll option is read at effect creation, so the toggle must span the effect copy's creation, not only the cast; the spec's "no collector code needed" holds only for the AI collector, a player's block path is a Task 1 read; the candidate needs two one-line sites in the frozen `dungeon-combat.mjs`.
- Left to the live read: the live slugs and ids, heightening, the player block site.
- Types: `isShieldCantrip`, `shieldOfferFor`, `executeShieldCantrip`, `afterShieldBlock`, `shieldOfferRefusal`, `castShield` named the same in every task.
