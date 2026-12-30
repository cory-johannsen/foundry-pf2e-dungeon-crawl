# Troops Immune to Single-Target Maneuvers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI never offers Disarm, Trip, Grapple or Shove against a troop (Troop Defenses: typically immune to non-damaging effects that target a single creature), and the Disarm (Success) verdict row records that the live check is unreachable by rule.

**Architecture:** One predicate change in `singleCreatureNonDamaging` (`scripts/troop-segments.mjs`): every `maneuver` candidate is single-target non-damaging, not only `demoralize`. The header comment and the verdict row's reason text are rewritten. A short read-only task first finds why no Disarm is offered today and re-reads the troops for exceptions.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-troop-immune-single-target-maneuvers-design.md` (#4276, PR #4279).

## Global Constraints

- Rule (Troop Defenses, pf2e glossary `PF2E.NPC.Abilities.Glossary.TroopDefenses`): "Troops are typically immune to non-damaging effects that target a single creature, such as a Charm spell or the Demoralize action. An ability that can target 5 or more creatures can target an entire segment ...". Disarm, Trip, Grapple and Shove each target one creature and deal no damage, so a troop target gets none of them. A troop as the maneuver's USER is unchanged and still offers maneuvers against a non-troop. Strikes, damaging spells, area and 5+-target abilities and every other candidate type are unchanged.
- The immunity applies to every troop in the packs unless Task 1 finds a troop whose own text says otherwise; if one exists, it is recorded on #4276 and the dispatcher decides before Task 2 proceeds for that troop (no per-troop exception is invented).
- No fixture hook is built (it would test a situation the rules prevent). The #4191 item "Disarm (Success) against a troop" is recorded as unreachable by rule with this evidence for the verifier to close (the verifier, not this plan, edits the ticket status).
- Behaviour change (flagged): the AI no longer tries Trip, Grapple or Shove on troops; the header's earlier "the other maneuvers stay the GM's call" (#2231) is replaced.
- `scripts/troop-segments.mjs` imports stay as they are; `scripts/dungeon-combat.mjs` is not edited. Foundry 14 only; agents never bump `module.json`. Fixtures use the live shape.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Maneuver candidate | `{ type: "maneuver", slug: "disarm"\|"trip"\|"grapple"\|"shove"\|"demoralize", targetId: <combatant id>, skill? }` from `buildManeuverVocabulary` (`agent-candidates.mjs` ~1255) | read |
| Troop actor | `type: "npc"`, `system.traits.value` includes `"troop"`, `system.attributes.hp.thresholds` (and `flags.pf2e.troop` on live actors) | `isTroop` in `troop-segments.mjs`; `tests/dungeon-combat-troop-immunity.test.mjs` fixtures |
| Pipeline | `dropTroopImmune(candidates, combat)` in `combat-agent-turn.mjs` ~1088; a candidate's `targetId` is a combatant id and `combat.combatants` an EmbeddedCollection (iterable of documents) or an Array | read |
| Verdict row | `row("applyBaseManeuverOutcome (Disarm effect)", ..., "wire", "<reason>")` in `troop-effect-verdicts.mjs` | read |

## Review Focus

- A troop target gets no Disarm, Trip, Grapple or Shove, and still gets Strikes (Task 2).
- A troop as ATTACKER still offers maneuvers against a non-troop (Task 2).
- Demoralize against a troop is still dropped, as before (Task 2).
- A non-troop target's maneuver candidates are unchanged (Task 2).
- The pipeline still fails open (the list returned unchanged) on an error (existing test stays green).

## File Structure

- Modify `scripts/troop-segments.mjs` (`singleCreatureNonDamaging`, the header comment near ~660).
- Modify `scripts/troop-effect-verdicts.mjs` (the Disarm row's reason text only).
- Modify `tests/dungeon-combat-troop-immunity.test.mjs` (the two assertions that keep Trip offered: lines ~58, ~89, ~114) and the verdict tests; add `tests/troop-immune-maneuvers.test.mjs`.

### Task 1: Why no Disarm is offered today, and any troop exceptions (read-only, recorded)

- [ ] **Step 1: The missing offer.** Read `buildManeuverVocabulary` (`agent-candidates.mjs` ~1255), `holdsAnItem` (`combat-agent-turn.mjs` ~278) and the attacker eligibility (`computeManeuverAttackerProfile`, `combat-leaves.mjs`) for a troop attacker against a troop target: which of eligibility (`maneuvers.disarm.eligible`: Athletics, free hand or a Disarm weapon), `sizeOk`, `holdsItem === false` (a troop actor holds no wielded item) or reach explains it. Record the cause on #4276. If it is an incidental filter, the immunity rule makes it moot.
- [ ] **Step 2: Exceptions.** Re-read the troop NPCs in the packs for any whose own text grants a single-target weakness or says it is not immune: `grep -l '"troop"' ~/pf2e-data/packs/pf2e/*/*.json` (the 163 read for the spec) and search each `description` for "single creature", "immune" and "Troop Defenses" variants. Record the count read and any exception (none expected) on #4276.

### Task 2: The rule, the verdict text and the tests

**Files:**
- Modify: `scripts/troop-segments.mjs`, `scripts/troop-effect-verdicts.mjs`, `tests/dungeon-combat-troop-immunity.test.mjs`
- Test: `tests/troop-immune-maneuvers.test.mjs`

- [ ] **Step 1: Write the failing tests** (`tests/troop-immune-maneuvers.test.mjs`, fixtures as the existing troop-immunity test: a troop actor with `traits.value` including `troop` and `thresholds`, a plain character, a Set of combatants): `troopImmune` is true for `disarm`, `trip`, `grapple`, `shove` and `demoralize` against a troop and false against a non-troop; `dropTroopImmune` removes every maneuver candidate aimed at a troop and keeps Strikes and a damaging spell; it keeps maneuvers aimed at a non-troop in the same list; candidates built by the real `buildManeuverVocabulary` for a troop attacker against a troop and a character: the troop-aimed ones are gone after the drop, the character-aimed ones stay; the Disarm row's reason mentions the Troop Defenses immunity (pinned by the substring "Troop Defenses") and its verdict is still `wire`; update the existing assertions in `tests/dungeon-combat-troop-immunity.test.mjs` that expect Trip against a troop to expect it dropped (lines ~58, ~89, ~114: change the expected value and the test names that say "leaves the other maneuvers ... to the GM").
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/troop-immune-maneuvers.test.mjs tests/dungeon-combat-troop-immunity.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `singleCreatureNonDamaging` change `if (c.type === "maneuver") return c.slug === "demoralize";` to `if (c.type === "maneuver") return true;` (every maneuver slug the vocabulary can emit); rewrite the header comment (~660-672) to name the decision and quote the glossary sentence, deleting "the other maneuvers ... stay the GM's call"; amend the Disarm row's reason to add that a troop target is typically immune (Troop Defenses), so this effect is reachable only if a troop lacks the immunity (none of the troops read, #4276), and the row stays as a defensive record. Check other `troopImmune` / `filterTroopImmune` callers (`grep -n "troopImmune\|filterTroopImmune" scripts/*.mjs`) so a player-side or note path that assumed "Demoralize only" still reads correctly (the GM note text mentions Demoralize and Charm; leave it).
- [ ] **Step 4: Run** the two test files, `tests/troop-effect-creators-verdicts.test.mjs`, `tests/troop-effect-creators-wiring.test.mjs`, `tests/troop-check-filter.test.mjs`, the source-pin tests that read `troop-segments.mjs` or `combat-agent-turn.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming them) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(#4276): a troop is immune to single-target maneuvers`.

## Gate

- All the test files above pass; the source-pin tests and scan guards pass.
- **Architecture impact:** none (edits inside `troop-segments.mjs`; no new imports).
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4276, stays open").
- **Live check (ops-verifier, scratch scope):** a Skeleton Infantry troop's vocabulary against another troop shows no maneuver and still shows its Strikes; against a character it shows maneuvers as before. The #4191 "Disarm (Success) against a troop" item is closed as unreachable by rule with Task 1's evidence.

## Self-review

- **Spec coverage:** every maneuver dropped against a troop (Task 2 Step 3); header rewritten (Step 3); cause of the missing offer found and recorded (Task 1 Step 1); troops re-read for exceptions (Task 1 Step 2); no fixture hook, verdict row text amended, row kept (Constraints, Step 3); #4191 item recorded as unreachable (Constraints, Gate); behaviour change flagged (Constraints); tests as listed.
- **Decisions beyond the spec:** the drop covers every maneuver slug rather than a named list so a future maneuver is covered; existing tests that pinned the old "GM's call" behaviour are updated, not deleted; an exception found in Task 1 pauses that troop for the dispatcher instead of adding an ad hoc list.
- **Type consistency:** `singleCreatureNonDamaging`, `troopImmune`, `dropTroopImmune`, `TROOP_EFFECT_VERDICTS` are used as exported.
- **Proportion:** two tasks (a read-only check, one rule change with tests).
