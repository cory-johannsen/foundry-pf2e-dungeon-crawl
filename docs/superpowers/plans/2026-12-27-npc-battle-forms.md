# NPC Battle Forms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An NPC caster that casts a battle-form spell takes the form: one generic translator turns the #3958 table rows into `assumeForm` records for NPCs (pf2e's own BattleForm rule element skips every non-`character` actor), with a ratchet and #3958's offer policy reused.

**Architecture:** A new leaf `scripts/npc-battle-form.mjs` builds the form effect's rules (size, Speeds, AC, temporary HP, Strikes, senses and resistances) and the `assumeForm` record (`form-state.mjs`, #1077) from `data/battle-form-spells.json` rows (`battle-form-spells.mjs`: `findBattleFormRow`, `chooseForm`, `tierAt`, `castRankOf`, `formOfferRefusal`); it applies through the same path an NPC prose `assumeForm` step uses (`npc-prose-execute.mjs` ~446-500: `formSpeedRules`, `createTimedEffectFromRules`, `enterForm`). #3958's character-only gates (`formOfferRefusal` `actor.type !== "character"`, `executeBattleFormSpell`) get an NPC branch that calls the leaf; the character path is unchanged.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-npc-battle-forms-design.md` (Refs #4013, #3958, #3316, #1077, #1931; follows `2026-12-26-battle-form-spells-design.md`).

**Depends on:** #3958 and #3316 landing: both are on `main` already (`scripts/battle-form-spells.mjs`, `scripts/battle-form.mjs`, `data/battle-form-spells.json`), so nothing blocks; Task 1 confirms the exports below.

## Global Constraints

- **Rules (pf2e 8.7.2):** the spell text has no NPC exception: an NPC that casts Animal Form gets the same statistics as a character ("AC = 16 + your level", 5 temporary Hit Points, the form's unarmed attacks as the only Strikes, attack modifier +9 and damage bonus +1 "if your unarmed attack bonus is higher, you can use it instead", Athletics +9 "unless your own modifier is higher"). The system skips NPCs by actor type only (`BattleFormRuleElement`, `pf2e.mjs:43990`).
- **No per-spell mapping:** the table already holds per spell and form: Speeds, `usable`, and per cast-rank tier the size, AC formula (`"16 + @actor.level"`), temporary HP and each Strike's modifier, damage and traits (17 spells, 71 forms). Use the highest tier whose `from` is at or below the NPC's cast rank. A form with `usable: false` or an unreadable tier is never offered, with the reason.
- **The NPC gets:** the form's size and Speeds (forced where it drops its own, as `formSpeedRules` does); AC = the form's formula with the NPC's level; the form's temporary HP; the form's Strikes (the form's modifier, or the NPC's own best melee Strike modifier if higher; the same for Athletics); the senses and resistances the effect lists. **It keeps** its own HP, saves, other skills and non-attack abilities. **Its own Strikes are hidden** (`replacesStrikes: "all"`) and, unless the form says `canCast`, spellcasting and item activation are blocked (`restricts`).
- **Ending:** duration expiry or Dismiss (cost 1); the form record restores everything. A Huge form is offered only when the footprint fits (`hugeFootprintFits`, #3316) with `originalFootprint` kept (#1972). The form ends if the NPC is knocked unconscious (`endsOnUnconscious`, the Fold Form precedent).
- **Offer policy is #3958's:** no ready spell candidate this turn, no form already active, at least 2 actions, and the form's best Strike beats the NPC's own (`ownBestStrikeDamage`). The slot or use is spent through the NPC's own spellcasting entry.
- **Specifier's calls, flagged for the owner:** "your unarmed attack bonus is higher" has no NPC equivalent, so it is read as the NPC's own best melee Strike modifier; AC is an override of the NPC's base AC if the live data allows, otherwise a computed difference modifier (Task 1 decides).
- **Ratchet:** `tests/fixtures/npc-battle-form-review.json`: each of the 17 spells recorded as translated or never offered with a reason; fails on a new pack spell or a changed `descriptionHash`.
- **Who casts them (local pack data, re-counted in Task 1):** 23 creatures (34 spell entries) carry 7 of the spells: Elemental Form 12, Insect Form 8, Aerial Form 6, Animal Form 3, Sacred Form 2, Plant Form 2, Dinosaur Form 1. Pest Form and Dragon Form were not found on NPCs by those names (Dragon Form is recorded never offered).
- **Left out:** Pest Form and Dragon Form on NPCs; the ten spells the AI never casts.
- Tests and fixtures use made-up creature names. `dungeon-combat.mjs` frozen (#2388): not touched (one-line call site only if the NPC offer needs it; source-pin tests then). A form clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`. New `module.mjs` lines obey the module-load test. Agents never bump `module.json`.
- Architecture impact: a new leaf; refresh `docs/architecture.md`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| NPC AC | `system.attributes.ac.value` / base (derived vs source) | Task 1 |
| NPC temp HP | `system.attributes.hp.temp`; settable by a rule element? | Task 1 |
| NPC Speeds, size | `system.movement.speeds`, `system.traits.size.value` (Set vs Array, derived vs source) | Task 1 |
| spellcasting entries | `actor.spellcasting.contents[].spells.contents[]`; NPC entry ids | Task 1 |
| melee items | the NPC's `melee` items its Strikes come from (`ownBestStrikeDamage`) | Task 1 |
| table row | `data/battle-form-spells.json` entries (`rank`, `actions`, `effects[].forms[].tiers`) | merged #3958 |

## Review Focus

- An NPC casting Elemental Form gets the form's size, Speeds, AC, temporary HP and Strikes at its cast rank (three ranks tested); its own Strikes are hidden and come back on Dismiss and on expiry.
- Spellcasting is blocked in form (unless `canCast`); a `usable: false` form is refused; the higher own modifier wins.
- The NPC offer obeys #3958's policy; the character path is unchanged; the ratchet fails on an unlisted spell.
- A Huge form is refused where the footprint does not fit, and the token returns to its size.

## File Structure

- Create `scripts/npc-battle-form.mjs`, `tests/npc-battle-form.test.mjs`, `tests/fixtures/npc-battle-form-review.json`, `tests/npc-battle-form-review.test.mjs`.
- Modify `scripts/battle-form-spells.mjs` (the actor-type gates get an NPC branch), the NPC candidate pipeline site Task 1 names, `docs/architecture.md`.

---

### Task 1: Live reads (read-only; the ops-verifier runs the live part in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** Confirm the exports named in the Architecture paragraph exist on `main`. Read an NPC's real shape for the Live data shape table (AC base, temporary HP through a rule element on an NPC, Speeds and size, spellcasting entries, melee items); decide AC override versus difference modifier from the result.
- [ ] **Step 2:** Find where NPC spell candidates are built and whether `battleFormOfferFor` already runs for NPCs (`grep -n "battleFormOfferFor\|castBattleForm" scripts/*.mjs`); name the NPC offer and execute sites. Re-count the casters.

### Task 2: The translator, the NPC branch and the ratchet

**Files:** the Create and Modify lists above.

**Interfaces:**
- Produces: `battleFormRecord(row, form, castRank, actor): { rules, record } | { refused: string }` (the effect rules and the `assumeForm` record); `npcFormRefusal(actor, row, form, castRank): string | null`; `applyNpcBattleForm(combat, combatant, candidate, deps): Promise<{performed, text, tone}>`.
- Consumes: `tierAt`, `chooseForm`, `findBattleFormRow`, `castRankOf`, `ownBestStrikeDamage`, `hugeFootprintFits`, `formSpeedRules`, `actorSpeedsOf`, `enterForm`.

- [ ] **Step 1: Write the failing tests** (live-shaped NPC actors with made-up names, one with its own melee Strikes, three cast ranks): the Review Focus lines; plus the ratchet test over `data/battle-form-spells.json`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-battle-form.test.mjs tests/npc-battle-form-review.test.mjs tests/battle-form-spells.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above in the leaf; generate `npc-battle-form-review.json` by a throwaway script from the table (never typed), one entry per spell: `translated` or `never` with a reason; add the NPC branch at the two #3958 gates and the Task 1 pipeline site.
- [ ] **Step 4: Run to verify pass:** the same files plus `grep -ln "battle-form\|form-state\|npc-prose-execute" tests/*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch NPC with a made-up name and an Elemental Form entry casts it: form statistics apply, its Strikes are hidden, Dismiss restores it.
- [ ] **Step 7: Commit** `git commit -m "feat(#4013): NPC battle forms from the #3958 table"`.

## Gate

- Targeted tests, module-load, cycle tests and whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: translator and what the NPC gets/keeps/loses (Task 2); ending and Huge fit (Task 2); offer policy reused (Task 2); ratchet (Task 2); live reads (Task 1); six spec tests (Review Focus, Task 2).
- Found beyond the spec: #3958 and #3316 are already merged, so no `blocked`; `formOfferRefusal` and `executeBattleFormSpell` are both hard-gated to `character`, so the NPC branch touches both; the spec's caster counts are re-counted in Task 1.
- Left to the live read: AC override versus modifier, temporary HP on an NPC, the NPC offer site.
- Types: `battleFormRecord`, `npcFormRefusal`, `applyNpcBattleForm` named the same in every task.
