# Song of the Skies as an Ally-Area Row Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Warden of Peaks and Skies' Song of the Skies runs as a reviewed ally-area row granting all allies within 60 feet, for one minute, a fly Speed of 60 feet, Unfettered Movement and the airborne Off-Guard benefit; Living Shields stays never-offered with a sharper reason.

**Architecture:** `data/npc-ally-area-effects.json` gains the row; the entry shape (`scripts/npc-ally-area-table.mjs`) gains `effectUuids` (an ordered list; a single `effectUuid` keeps working) and `moduleEffect` (one authored effect item built from the row, the Off-Guard benefit as an `EphemeralEffect` rule, the encoding `Stance: Divine Presence` uses); the applier (`scripts/npc-ally-area-apply.mjs`) applies both.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-song-of-the-skies-ally-area-design.md` (Refs #1945, #1758, #3042, #3044).

**Depends on:** nothing unmerged.

## Global Constraints

- **Rules text (pack, `howl-of-the-wild-bestiary/warden-of-peaks-and-skies.json`, 1 action; air, auditory, primal):** "granting a boon to all allies within 60 feet … For the next minute, affected allies gain Unfettered Movement, a fly speed of 60 feet, and treat creatures on the ground as Off-Guard when they are airborne." The linked `Effect: Song of the Skies` carries only `BaseSpeed fly 60`.
- **Row:** name "Song of the Skies", `descriptionHash` computed by a throwaway script from the real item (never typed), `cost 1`, `distanceFeet 60`, allies (the `includeSelf` and `audience` values read from the text), `effectUuids` = [`Effect: Song of the Skies`, `Spell Effect: Unfettered Movement`] by pack uuid (no rule text copied), `moduleEffect` for Off-Guard, `durationOverride { value: 1, unit: "minutes" }` on every linked and authored effect (the real Unfettered Movement effect's own duration is longer). Changed text switches the row off. **Remove "Song of the Skies" from `LEFT_OUT`** (`npc-ally-area-table.mjs:18`; a vocabulary test checks no row is also left out).
- **`effectUuids`:** validator accepts a non-empty list of items each passing `EFFECT_UUID_RE` (the `Spell Effect` item lives in a spell-effects pack, so the regex gains that pack; Task 1 reads the exact uuid), rejects mixing `effectUuid` and `effectUuids`; "needs an effectUuid, effectUuids, moduleEffect or a heal". Every existing single-`effectUuid` row behaves unchanged (`descriptorFromEntry`, `:255`, carries a list internally).
- **`moduleEffect`:** validated shape (name, img optional, rules limited to `EphemeralEffect` with `selectors`, `predicate`, `uuid` of the Off-Guard condition); built at apply time as an effect item; its predicate is Task 1's choice ("the ally is airborne, the target is on the ground"), matching the shape of Divine Presence's rule.
- **Unfettered Movement's Escape half** (flagged for the owner): the card gets one GM-note line ("allies auto-succeed Escapes against these effects"); the only part not automated, stated plainly.
- **Living Shields:** unchanged behaviour (never offered, the owner's decision, #3042); only its `LEFT_OUT` reason is sharpened to say the +2 AC and the end-on-leaving could be expressed but the Archon's Aegis redirect has no model.
- **Left out:** the Living Shields AC half and the Aegis redirect. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| entry | `{ key, name, descriptionHash, cost, distanceFeet, includeSelf, audience, filters, effectUuid(s), ... }` | data/npc-ally-area-effects.json |
| linked effects | pack items `Effect: Song of the Skies` (BaseSpeed fly 60), `Spell Effect: Unfettered Movement` (AdjustModifier) | pack read |
| Off-Guard model | `EphemeralEffect` rule on `strike-attack-roll` with a predicate, as `Stance: Divine Presence` | pf2e 8.7.2 pack |
| applier | `applyAllyArea(ctx, deps)` creating effect items on each ally | npc-ally-area-apply.mjs:30 |

## Review Focus

- Both linked effects and the authored one land on each ally within 60 ft; none on an ally outside it.
- All three expire at 1 minute (not the Unfettered Movement effect's own duration).
- A re-cast does not stack duplicates (Task 1 reads what the applier does with two effects).
- Every single-`effectUuid` row and `LEFT_OUT`'s other entries are unchanged.

## File Structure

- Modify `scripts/npc-ally-area-table.mjs`, `scripts/npc-ally-area-apply.mjs`, `data/npc-ally-area-effects.json`; tests `tests/npc-ally-area-*.test.mjs`, and a new `tests/npc-ally-area-song-of-the-skies.test.mjs`.

---

### Task 1: Two reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1: The Off-Guard predicate:** read pf2e 8.7.2's `Stance: Divine Presence` rule and the real roll options (`self:flying`/`self:condition:...`, `target:...`, the `airborne`/elevation options pf2e emits) and state the predicate for "the ally is airborne and the target is on the ground" and its selector; if pf2e has no airborne option, state the closest and say what part is not expressible (flagged, in the GM-note line).
- [ ] **Step 2: Two effects in the applier:** read `applyAllyArea` and its helpers: how a single `effectUuid` becomes one effect and one chat line, how a re-cast removes or refreshes the old effect, how `durationOverride` is applied; state what must change for a list (one chat line, both removed on re-cast). Read the exact uuids of the two linked effects and the real item text and hash.

### Task 2: The shape, the applier and the row

**Files:** Modify the table validator/descriptor, applier, data and `LEFT_OUT`; Test the ally-area tests.

**Interfaces:**
- Produces: entry fields `effectUuids`, `moduleEffect`, `durationOverride`; `descriptorFromEntry` params `effectUuids`.

- [ ] **Step 1: Write the failing tests** (an unlinked Warden of Peaks and Skies with its real item and two allies, live-shaped): both linked effects and the authored one land on each ally within 60 ft and on none outside; all three carry a 1-minute duration; the authored Off-Guard rule matches Divine Presence's shape; the card has the one GM-note line; a re-cast replaces rather than stacks; a changed text switches the row off; the validator accepts `effectUuids` and `moduleEffect` and rejects an empty list, mixed forms and a bad rule; Song of the Skies is no longer in `LEFT_OUT` and Living Shields' reason is the sharpened one; every existing single-`effectUuid` row is unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-ally-area-*.test.mjs tests/dungeon-combat-ally-area-*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator and descriptor fields, the applier's list and authored-effect handling, the data row with the Task 1 hash and uuids, and the `LEFT_OUT` edits.
- [ ] **Step 4: Run to verify pass:** the same files and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Warden of Peaks and Skies uses Song of the Skies with a scratch ally in and one outside 60 ft: the ally in range gains the fly Speed, Unfettered Movement and the Off-Guard effect for a minute; the other gets nothing.
- [ ] **Step 6: Commit** `git commit -m "feat(#1945): Song of the Skies"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none (no new files or imports).
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: the row, `effectUuids`, `moduleEffect` and the duration override (Task 2); the Escape GM note (Task 2); Living Shields unchanged with its reason sharpened (Task 2); Task 1's predicate and applier reads; the spec tests (Task 2).
- Found beyond the spec: Song of the Skies is currently in `LEFT_OUT` and must come out; the `EFFECT_UUID_RE` covers the bestiary and equipment effect packs, so the spell-effect pack needs adding.
- Left to code reads at implementation: Task 1's predicate and applier answers.
- Types: `effectUuids`, `moduleEffect`, `durationOverride` are named the same in every task.
