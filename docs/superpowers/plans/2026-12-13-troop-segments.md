# Troop Segments: HP and Immunity Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Troops (the `troop` trait with Troop Defenses) report their remaining segments from HP, cannot be healed back above a threshold they have dropped below, leave the fight at 0 HP with a GM note, and are never offered single-target non-damaging effects by the AI.

**Architecture:** A small pure module `scripts/troop-segments.mjs` with `troopSegments(actor)` reading the **pf2e system's own** `actor.system.attributes.hp.thresholds` (pf2e 8.7.2 already derives it for troops), a cap recorder and healing clamp on `preUpdateActor`/`updateActor` hooks, a 0-HP GM note, and an AI target filter applied where the candidate list is assembled. #2229's army code reads `troopSegments` instead of parsing the Troop Defenses text.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-troop-segments-design.md`. Related: #2229 (`docs/superpowers/plans/2026-12-13-giant-ant-army-grapple.md`, which this plan changes: see Planner findings).

## Global Constraints

- **Use the system's own threshold data (the project rule: prefer the PF2e system's implementation).** pf2e 8.7.2 (`pf2e.mjs` ~37900, NPC `prepareDerivedData`) sets `system.attributes.hp.thresholds` for an NPC with the `troop` trait and max HP of 3 or more to `[{ hp: max, segments: 4 }, { hp: floor(max * 2 / 3), segments: 3 }, { hp: floor(max / 3), segments: 2 }]`, otherwise `null`; its damage code (~33924) takes `thresholds.findLast((t) => t.hp >= value).segments` as the segment count and posts `PF2E.Actor.ApplyDamage.TroopThresholdReached` when it changes. The Giant Ant Army (HP 120) gives 80 and 40, equal to its stat block text, so the text parse the spec describes is a fallback only.
- `troopSegments(actor) => 4 | 3 | 2 | null`: null for a non-troop, a troop with `thresholds` null, or an unreadable HP. Rule: the segment count of the last threshold whose `hp >= current HP` (the system's own comparison), so **a troop at exactly 80 HP has 3 segments** ("at or below"). The spec says "drops below"; the Troop Defenses glossary says a troop "drops below" the threshold, but the installed system counts the segment at the threshold. This plan follows the system and puts the comparison in one constant so the owner can flip it (owner-review point 1); #2229's "at or below" wording then agrees with this helper.
- Fallback: when `thresholds` is null but the actor has the `troop` trait and a Troop Defenses item whose `descriptionHash` matches the pinned hash, the thresholds are parsed from the item's HP line ("HP 120 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)"); unreadable text: the troop is left alone and the audit/GM note says why. For the Giant Ant Army the pinned hash is `0b86c51adabafa`.
- Max-HP reset: the system does **not** lower a troop's maximum when it crosses a threshold, and it cannot be done with a max-HP modifier (the system recomputes `thresholds` from the modified max, which would shift them). The module therefore keeps a per-actor cap: an actor flag `pf2e-dungeon-crawl.troopHpCap` (a Number, the threshold HP the troop last dropped to). Rule: when an update lowers HP to a value strictly less than a threshold's `hp` that it was previously at or above (the same comparison the system uses for segments, i.e. the segment count falls), the cap becomes that threshold's `hp` (lower of the existing cap and it). A `preUpdateActor` handler clamps any update that raises `system.attributes.hp.value` above the cap to the cap; the clamp does not apply to a GM edit that also writes the cap (flag change in the same update) so the GM can restore it. The cap is cleared by a GM macro or by clearing the flag (no downtime tracking). Both hooks run on the active GM's client only for module combats' NPC troops; each troop segment actor shares HP through the system's own `otherSegments` sync, and the cap is written on the actor the update came from (the system's `fromTroop` copies carry the same HP, so the clamp is idempotent).
- 0 HP: when a troop reaches 0 HP a GM whisper says "<name> disperses: the survivors surrender, flee or are easily dispatched (your call)". No condition is applied; the system's own defeat (`actorsDeadAtZero`) is untouched.
- Immunity (AI only): `troopImmune(candidate, targetActor)` is true when the target is a troop (`thresholds` non-null or the `troop` trait) and the candidate is a single-target, non-damaging effect: the Demoralize maneuver, spells whose description names a single target and no damage and carries the `mental`/`incapacitation`... the worker implements the exact classification in Task 3 Step 1 from the candidate kinds (`buildDebuffSpellCandidates`, the `demoralize` maneuver, charm-type attack-less spells) and lists each in the tests; area, multi-target (5 or more targets) and damaging candidates are never filtered. A player aiming such an effect at a troop gets a GM note "troops are immune to single-target non-damaging effects" (a `preCreateChatMessage`-free note posted when the module's own roll helpers target a troop; if no module seam exists the note is dropped and the PR says so).
- GM's call (card note only): segment positions, flanking and cover from segment centres, per-segment area saves, whole-segment targeting, Troop Movement grouping.
- **Multi-token troops are not left out in the system:** pf2e itself spawns one token per remaining segment when a troop NPC token is created in a scene (flag `pf2e.troop` on each token, `token.segments`, `actor.otherSegments`, one combatant per troop). The spec's "one token stands for the troop" is not true for troops placed in a scene; the plan states this and takes no action beyond keeping `troopSegments` correct on any segment's actor (they share HP).
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2231, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

pf2e 8.7.2 read at `/srv/foundry/data/Data/systems/pf2e/pf2e.mjs` and its `lang/en.json`; the data clone only has the localization keys. Task 1 Step 1 and Task 3 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| troop trait | `system.traits.value` includes `"troop"` | an Array on the prepared NPC |
| thresholds | `system.attributes.hp.details` text only (no `thresholds` in the pack) | **derived** `system.attributes.hp.thresholds`: an Array of `{ hp: Number, segments: 4|3|2 }`, or `null` for non-troops and max HP below 3; recomputed on every prepare from the modified max |
| HP | `hp {value, max, details}` | `hp.value`/`hp.max` derived Numbers (max includes modifiers); the system's `otherSegments` sync copies `system.attributes.hp` to the other segments' actors |
| segment tokens | n/a | `token.flags.pf2e.troop { id, linked }`, `token.segments` (other segment tokens), `actor.otherSegments` (actors) or null |
| the Troop Defenses item | `type: "action"`, passive, description beginning "HP 120 (4 segments); Thresholds ..." | prepared action item; pinned by `descriptionHash` for the fallback only |
| the cap flag | n/a | `actor.getFlag(MODULE_ID, "troopHpCap")` Number or undefined |
| combat | n/a | one combatant per troop (`combatant.flags.pf2e.troop` is the troop id), `combatant.token` the first token |

Type branches: troop vs non-troop; `thresholds` present vs null (fallback parse vs left alone); HP above/at/below each threshold; healing above vs at the cap; GM clearing the cap; a segment actor vs the troop's first actor; each candidate kind in the immunity filter. Each is in the tests, with the live-derived `thresholds` array beside a compendium-shaped actor with only `hp.details`.

## Review Focus

- A troop at exactly the threshold HP reads the higher-threshold-below count the system uses (3 at 80), and one HP above reads 4 (Task 1).
- Healing cannot raise a troop above the threshold it dropped below, and a GM cap clear restores the ability to heal (Task 2).
- 0 HP posts the dispersal note once and applies no condition (Task 2).
- The AI is never offered Demoralize or a single-target non-damaging spell against a troop, and still gets damaging and area options and the same options against a non-troop (Task 3).
- A troop whose `thresholds` are null and whose text is unreadable is left alone with a stated reason (Task 1).

## Planner findings

- **The installed pf2e already implements troops natively:** derived `hp.thresholds`, segment tokens (one token per remaining segment, `otherSegments` HP sync) and a chat message when a threshold is reached. The spec's design (module-parsed thresholds, one token per troop) is superseded by that for everything but the max-HP reset, the 0-HP note and the immunity filter, which the system does not do. Reported to the specifier.
- **"Drops below" vs "at or below":** the system's comparison (`findLast(hp >= value)`) counts the lower segment count at exactly the threshold, so "at or below" is the live behaviour and matches #2229. The glossary text says "drops below". This plan follows the system; the constant is one line.
- **#2229's plan parses the Troop Defenses text itself** (`parseTroopThresholds`, `armySegments`). Once this plan lands, #2229 should call `troopSegments` instead, keeping only a text parse as the fallback; a patch to the merged #2229 plan was filed alongside this one.
- **The max-HP reset cannot ride on an HP modifier** (the system recomputes `thresholds` from the modified max, shifting them), so the module keeps its own cap flag and clamps healing in `preUpdateActor`.
- **The emanation in #2230 measures from `combatant.token`:** for a real multi-token troop that is the first segment token only; #2230's plan measures from the one token and the GM rules the rest (owner-review note for both).

---

### Task 1: `troopSegments`

**Files:**
- Create: `scripts/troop-segments.mjs`
- Test: `tests/troop-segments.test.mjs` (new)

**Interfaces:**
- Produces: `troopSegments(actor) => 4 | 3 | 2 | null`; `troopThresholds(actor) => [{ hp, segments }] | null` (system array, else the pinned-text fallback, else null); `parseTroopDefensesText(text) => [{ hp, segments }] | null`; `TROOP_DEFENSES_HASHES` (a Set holding `0b86c51adabafa`); `isTroop(actor) => boolean`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a placed Giant Ant Army's `actor.system.attributes.hp` (value, max, thresholds), `token.flags.pf2e.troop`, `actor.otherSegments?.length`, and a non-troop's `thresholds` (null); record on the ticket.
- [ ] **Step 2: Write the failing tests:** with `thresholds` `[{hp:120,segments:4},{hp:80,segments:3},{hp:40,segments:2}]`: HP 120 gives 4, 81 gives 4, 80 gives 3, 41 gives 3, 40 gives 2, 1 gives 2; HP 0 and negative HP give 2 (a defeated troop is not Segment-less; the caller checks 0 HP); a non-troop gives null; `thresholds` null with the pinned Troop Defenses text gives the parsed array; `thresholds` null with drifted or unreadable text gives null; an actor with no `system` gives null; the compendium-shaped fixture (only `hp.details`) and the live-derived one both pass.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/troop-segments.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2231): troopSegments reads the system's thresholds`.

---

### Task 2: The HP cap, healing clamp and 0-HP note

**Files:**
- Modify: `scripts/troop-segments.mjs` (`troopCapAfterDamage`, `clampTroopHealing`, `troopDispersalNote`), `scripts/module.mjs` (the two actor hooks, registered like the other `preUpdateActor`/`updateActor` hooks, e.g. `scripts/ostovite-chariot.mjs`'s)
- Test: `tests/troop-segments.test.mjs`

**Interfaces:**
- Produces: `troopCapAfterDamage({ thresholds, before, after, currentCap }) => number | null` (the new cap, the lower of `currentCap` and the threshold `hp` whose segment count the update lowered, else the unchanged cap); `clampTroopHealing({ cap, requestedHp, flagWritten }) => number` (the requested value, or the cap when it would exceed it and the update does not write the flag); the hook handlers `onPreUpdateTroop(actor, changes)` and `onUpdateTroop(actor, changes)` (active GM, NPC troops only, never throw).

- [ ] **Step 1: Write the failing tests:** damaging from 120 to 79 sets the cap to 80; to 39 sets it to 40 (not 80); damaging 120 to 100 sets none; healing from 79 to 120 clamps to 80; healing within the cap is untouched; healing above the cap in an update that also writes the flag is not clamped; clearing the flag removes the cap; a troop at 0 HP posts one dispersal whisper and no condition is created; a non-troop is never touched; a non-GM client does nothing; a throwing handler is logged and does not break the update; both segment actors of a real troop get the same cap (fixtures: the live-shaped `thresholds`, `otherSegments`).
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2231): troop maximum HP cap and 0 HP note`.

---

### Task 3: The AI immunity filter, architecture and version

**Files:**
- Modify: `scripts/troop-segments.mjs` (`troopImmune`), `scripts/dungeon-combat.mjs` (the point where the assembled candidate list is built and per-target candidates are filtered), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/troop-segments.test.mjs`, `tests/dungeon-combat-troop-immunity.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `troopImmune(candidate, targetActor) => boolean`; `filterTroopImmune(candidates, resolveTargetActor) => candidates` (pure, applied once to the final list).

- [ ] **Step 1 (live gate, worker, read-only):** with a Demoralize maneuver, a Charm-type spell candidate, a damaging single-target spell and an area spell against a placed troop, print the candidate kinds and slugs the builders emit (the worker greps `agent-candidates.mjs` builders and `dungeon-combat.mjs` ~25012 and ~27925 for Demoralize) and write the classification table into the PR; locate the single seam where the assembled list is returned.
- [ ] **Step 2: Write the failing tests:** a Demoralize maneuver and a single-target non-damaging spell candidate against a troop are removed; the same against a non-troop remain; a damaging single-target candidate, an area candidate and a spell with 5 or more targets against a troop remain; a Strike remains; a candidate with no resolvable target actor remains (fail open); the filter never mutates its input; a segment actor of a real troop is treated as a troop (fixtures: `thresholds` non-null, `otherSegments`).
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Implement,** then run `update-architecture-docs` (the new `troop-segments.mjs` and its import edges go into `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/troop-segments.test.mjs tests/dungeon-combat-troop-immunity.test.mjs` plus the candidate-builder tests (name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2231): troop segments, HP cap and immunity (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2231, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new module and its import edges; Task 3 updates `docs/architecture.md` through `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** place a Giant Ant Army; damage it to 80 and to 79 and read `troopSegments` (3 at 80, per the system) and the system's threshold message; heal it and confirm it stops at the threshold it dropped to; reduce it to 0 for the dispersal note; the AI never offers Demoralize against it.
- **Owner-review points:** (1) the "at or below" comparison follows the installed system and differs from the glossary's "drops below"; (2) the immunity is enforced for the AI only, a player gets a note where the module has a seam; (3) pf2e already spawns segment tokens, so "one token per troop" is not the live shape.
