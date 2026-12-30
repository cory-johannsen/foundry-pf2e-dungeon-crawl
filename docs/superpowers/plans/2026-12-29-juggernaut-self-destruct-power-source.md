# Juggernaut Self-Destruct Arms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Juggernaut's Self-Destruct arms (#4348): the parser reads `@Template[type:emanation|distance:30]` and the `[@actor.flags.system.powerSource]` damage placeholder, and the damage type is read from the live actor flag before the blast is armed.

**Architecture:** `parseDelayedBlast` (`scripts/npc-reactions-death.mjs` 96) returns `damageType: null, damageTypeFrom: "powerSource"` for the placeholder and accepts both template shapes. A pure `resolveBlastDamageType(params, actor)` in the same file turns that into a literal type. `collectDeathReactionOptions` (`scripts/combat-leaves-4.mjs` ~2340) calls it before building the option, so the pending-blast record stores a literal type. No timing change (`nextTurnStartOf` already matches).

**Tech Stack:** Vanilla ES modules, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-juggernaut-self-destruct-power-source-design.md`

**Deployment impact:** none (module code only). **Architecture impact:** none (no new file or import).

## Global Constraints

- Do not edit `module.json` (#2386). `scripts/dungeon-combat.mjs` is frozen and not touched.
- The literal-type texts (Clockwork Spy, Dragon, Serpent Spy) parse exactly as today: their expected objects in `tests/self-destruct-pack-texts.test.mjs` stay unmodified (no new key on them, so `toEqual` still holds).
- Allowed power-source values: `cold`, `electricity`, `fire`, `poison`. A missing, empty or other value does not arm and the existing one-time #4343 warning fires, naming the flag. No default to cold (spec; owner may overrule).
- Out of scope: the Clockwork Sphinx's Self-Destruct, the Juggernaut's Energy Projector (same flag; a reporter ticket, not this plan).
- Live world checks belong to the ops-verifier in the "zz scratch scope" (`noRewards`, `holdAi`), never the worker.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). `combat-leaves-4.mjs` is read by source-pin tests: run `grep -ln "combat-leaves-4" tests/*.test.mjs` and include them.

## Live data shape

| Field | Live shape | Compendium shape | How checked | Fixture |
|---|---|---|---|---|
| Power source | `actor.flags.system.powerSource` is a plain string, `"cold"` on the compendium Juggernaut (first suboption, the default), next to roll option `power-source:cold` | the Power Source item's rules: a `RollOption` with four suboptions and an `ActiveEffectLike` writing `flags.system.powerSource` | spec: read-only compendium query | one fixture actor with the flag set as a string; one with the flag absent; one with the item's rules only (no flag), which must NOT arm |
| Self-Destruct text | the item's `system.description.value` html (`@Damage[10d6[@actor.flags.system.powerSource]|options:area-damage]`, `@Template[type:emanation|distance:30]`, `@Check[reflex|dc:33|basic|options:area-effect]`, `[[/act disable-device dc=33]]`) | same | `pathfinder-npc-core/engineer/juggernaut` in `~/pf2e-data` | the real pack text, read like `tests/self-destruct-pack-texts.test.mjs` does |

## Review Focus

- **A Juggernaut with no `powerSource` flag must not arm** and warns once (no silent cold).
- **An unknown flag value** (`"acid"`, `""`, a number) does not arm.
- **The pending record stores a literal type** (the blast fires after the creature has collapsed; no actor read at detonation).
- **The literal-type texts and the unreadable-text warning are unchanged.**
- **Case:** `"Fire"` from a hand-edited actor: lower-case it before the allow-list check.

---

## File Structure

- Modify `scripts/npc-reactions-death.mjs`: `parseDelayedBlast`, new `resolveBlastDamageType`, `POWER_SOURCE_TYPES`.
- Modify `scripts/combat-leaves-4.mjs`: `collectDeathReactionOptions` (~2357) and the warning text (~2330).
- Modify `tests/self-destruct-pack-texts.test.mjs`, `tests/dungeon-combat-death-reactions.test.mjs`.

### Task 1: The parser

**Files:** Modify `scripts/npc-reactions-death.mjs`; Test `tests/self-destruct-pack-texts.test.mjs`.

**Interfaces:**
- Produces: `parseDelayedBlast(item)` returns, for the placeholder form, `{ damageFormula: "10d6", damageType: null, damageTypeFrom: "powerSource", distanceFeet: 30, save: "reflex", dc: 33, cancel: { statistic: "thievery", dc: 33 } }`; literal forms unchanged (no `damageTypeFrom` key).

- [ ] **Step 1: Write the failing tests.** In `tests/self-destruct-pack-texts.test.mjs`: the Juggernaut's real text (`pathfinder-npc-core/engineer/juggernaut.json`, its Self-Destruct item) parses to exactly the object above; a synthetic text with `@Template[type:emanation|distance:15]` and a literal `[fire]` type parses with `damageType: "fire"` and no `damageTypeFrom`; `@Template[emanation|distance:N]` still parses; a text with the placeholder but no template still returns null. Change the sweep test "every pack REACTION named Self-Destruct…" so `failed` is now `[]` (remove the Juggernaut exception and its stale comment, replacing it with one line naming #4348).
- [ ] **Step 2:** Run `npx vitest run tests/self-destruct-pack-texts.test.mjs`. Expected: FAIL (Juggernaut returns null).
- [ ] **Step 3: Implement.** In `parseDelayedBlast`: the damage regex also accepts `\[@actor\.flags\.system\.powerSource\]` as the type (capture it separately; `damageType: null`, `damageTypeFrom: "powerSource"`); the template regex accepts `@Template[(?:type:)?emanation|distance:N]`. Keep the existing literal capture first so literal texts take the same path.
- [ ] **Step 4:** Run the Step 2 command. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 2: Resolve the type from the actor and arm

**Files:** Modify `scripts/npc-reactions-death.mjs`, `scripts/combat-leaves-4.mjs`; Test `tests/dungeon-combat-death-reactions.test.mjs`, `tests/self-destruct-pack-texts.test.mjs`.

**Interfaces:**
- Consumes: Task 1's `damageTypeFrom`.
- Produces: `resolveBlastDamageType(params, actor): params | null` — returns `params` unchanged when `damageTypeFrom` is absent; otherwise a copy with `damageType` set to the lower-cased `actor.flags?.system?.powerSource` when it is one of `cold|electricity|fire|poison`, and `damageTypeFrom` removed; null when missing or invalid.

- [ ] **Step 1: Write the failing tests.** Resolver unit tests: each of the four types resolves (also `"Fire"`); missing flag, `""`, `"acid"`, `7` return null; params without `damageTypeFrom` come back identical (same object). In `tests/dungeon-combat-death-reactions.test.mjs`, a describe "#4348 Juggernaut Self-Destruct arms" reusing the #4343 `setup(html)` helper with the Juggernaut's real text and an actor whose `flags.system.powerSource` is set: `cold` → the defeat records `combat.flags.pendingBlasts[0]` with `params: { damageType: "cold", distanceFeet: 30, dc: 33 }` and `detonateAt: { round: 1, turn: 1 }` (the reactor's next turn); `fire` → `damageType: "fire"`; no flag → `hasPendingBlasts(combat)` false and exactly one #4343 console line naming the power-source flag, again only one after a second `collectDeathReactionOptions`. Add the item-rules-only fixture (compendium shape, no flag) and assert it does not arm.
- [ ] **Step 2:** Run `npx vitest run tests/dungeon-combat-death-reactions.test.mjs tests/self-destruct-pack-texts.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `resolveBlastDamageType` and, in `collectDeathReactionOptions`, resolve `params` against `reactor.actor` before the `if (params)` push: arm with the resolved params; on null call `warnUnreadableSelfDestruct` (extend its message with a clause that a power-source flag may be missing, still containing "#4343").
- [ ] **Step 4:** Run the Step 2 command plus `grep -ln "combat-leaves-4\|npc-reactions-death" tests/*.test.mjs` results (source pins) and the scan guards. Expected: PASS; the existing #4343 cases stay green unmodified.
- [ ] **Step 5: Commit.**

## Gate

- Targeted tests green; literal-text expectations unmodified; the Juggernaut is no longer an exception in the #4347 sweep.
- **Deployment impact:** none. **Architecture impact:** none, no doc task.
- **Verifier (ops-verifier, zz scratch scope, scratch actors only, `noRewards`, `holdAi`):** in a held scratch combat, a scratch Juggernaut (exact pack name) dies: the blast arms with `cold` and a 30 ft emanation and detonates at its next turn; a second scratch actor with the flag set to `fire` deals fire damage; one with no flag does not arm. A missing capability goes to the dispatcher as a gap for the reporter.

## Self-review

- **Spec coverage:** parser shapes (Task 1), resolver and arming (Task 2), missing flag does not arm plus warning (Task 2), no timing change (a test asserts the existing next-turn `detonateAt`), sweep flipped (Task 1 Step 1), real driver (Gate, ops-verifier), Energy Projector left out (Global Constraints).
- **Type consistency:** `damageTypeFrom` is set by Task 1 and consumed by Task 2 only; resolved params never carry it.
- **Proportion:** two tasks; bodies left to the implementer.
