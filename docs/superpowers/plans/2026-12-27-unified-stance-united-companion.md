# Unified Stance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve "your united companion" for Unified Stance: a `unitedCompanionWithin` stance predicate through #3985's pair flag, Unified Stance moved out of `NOT_ENFORCEABLE_STANCES` (7 to 6) into a hash-pinned requirement entry, and a restricted-Quickened companion effect while the stance lasts.

**Architecture:** `unitedCompanionOf(actor, scene)` is added to `scripts/united-companions.mjs` (merged, #3985: `pairOf`, `unitedPartnerIds`, `UNITED_FLAG`). `scripts/stance-requirements.mjs` gains the predicate (`STANCE_PREDICATE_FIELDS`, the `PREDICATES` table) reading it. A new leaf `scripts/unified-stance.mjs` creates and removes the companion's effect with the stance's own item hooks (the `stance-guard.mjs` createItem seam) and feeds the extra action through #2960's merged-seeds leaf (`restricted-quickened-merge.mjs`: `permitsCandidate`, `mergeExtraActionSeeds`, `grantExtraAction`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-unified-stance-united-companion-design.md` (Refs #4015, #3985, #2960, #3129).

**Depends on:** #3985 and #2960: both code sets are on `main` already (`united-companions.mjs`, `restricted-quickened-merge.mjs`), so nothing blocks.

## Global Constraints

- **Text (pf2e 8.7.2):** Unified Stance (1-action stance): "You and your united companion are within 15 feet of each other"; on entry the companion gains Quickened and "when Commanded, can use the extra action to Stride or Strike".
- **Predicate:** `unitedCompanionWithin` with field `feet` added to `STANCE_PREDICATE_FIELDS`; the validator, the JSON schema (`data/schema/`) and the `PREDICATES` table change together. Unified Stance leaves `NOT_ENFORCEABLE_STANCES` (hash `0a701b045d8f67`; 7 becomes 6) into `data/stance-requirements.json` with the hash computed by a throwaway script from the pack text, never typed; the "7 of the 45" counts in the file comments and `tests/stance-requirements.test.mjs` become "6".
- **Resolving the companion:** `unitedCompanionOf(actor, scene): { ok: true, token } | { ok: false, why } | { ok: null }` reads the pair flag on the stance's actor and finds the companion's token by the recorded `tokenId` first (an unlinked token's actor id does not match the base actor's), then by `actorId` when exactly one token matches. Both flag directions must agree: a one-sided flag, or two tokens of the same actor, is `ok: null` ("check it by hand").
- **Verdicts:** no pair recorded is `ok: false` ("no united companion is recorded") so the stance stays not offered; a companion on another scene, dead or unconscious is `ok: false`; distance is edge to edge between their spaces, at most 3 squares (15 feet), measured with `footprintGapSquares`.
- **Effect:** entering the stance creates a module-built effect on the companion carrying a restricted Quickened extra action (Stride or Strike only; `restrictTo: ["stride","strike"]`) merged through #2960's leaf. It ends when the stance ends; the stance item's removal clears it. A flag clear on an unlinked token's synthetic actor uses the empty-form write, never `actor.unsetFlag`.
- **AI:** offers the stance only when the verdict is true; no reason to enter it is added beyond the existing stance policy.
- **Specifier's calls, flagged for the owner:** "when Commanded" has no Command action in the module, so the extra action is used on the companion's own turn for a Stride or Strike (a named reading); ending a stance whose requirement later fails stays #3129.
- **Left out:** Defend Our Union (a separate ticket through the reporter); every other beast-lord feat (recorded not modelled); the AI choosing to move within 15 feet.
- Tests use made-up names. `dungeon-combat.mjs` frozen (#2388): not touched. New `module.mjs` hook lines obey the module-load test (no `game` or socket reads at load, `safeRegister`). Agents never bump `module.json`.
- Architecture impact: none beyond #3985's leaf, plus the new leaf `unified-stance.mjs` and its importers: refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| pair flag | `flags.pf2e-dungeon-crawl.unitedCompanion = { actorId, tokenId? }` on both actors, linked and unlinked | Task 1 |
| token-to-actor ids | an unlinked token's `actor.id` is not the base actor's id; `token.id` is the stable key | Task 1 |
| other scene | whether a companion token on another scene is findable from `game.scenes` | Task 1 |
| stance effect | the item the system creates on entering the stance (`stance-guard.mjs` ~81) | Task 1 |
| extra-action seed | how a module effect becomes a restricted seed on a combatant's turn (`grantExtraAction`, `grantStrikeBuffExtraAction`) | Task 1 |

## Review Focus

- No pair: refused with the reason; a pair within 15 feet: entered and the companion gets restricted Quickened; at 20 feet, on another scene, or unconscious: refused.
- A one-sided flag or two tokens of one actor: "check it by hand" (not refused, noted).
- Linked and unlinked companion tokens both resolve; ending the stance removes the companion's effect and only it.
- The companion's extra action admits Stride or Strike and nothing else, and merges with another restricted Quickened source into one extra action (#2960).
- The count test passes at 6 of 45; the other stances' entries are unchanged.

## File Structure

- Create `scripts/unified-stance.mjs`, `tests/unified-stance.test.mjs`.
- Modify `scripts/united-companions.mjs` (`unitedCompanionOf`), `scripts/stance-requirements.mjs` and `scripts/stance-requirement-watch.mjs` only as the count needs, `data/stance-requirements.json`, its schema in `data/schema/`, `tests/stance-requirements.test.mjs`, `scripts/module.mjs` (hook lines), `docs/architecture.md`.

---

### Task 1: Live reads (read-only; the live part by the ops-verifier in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** Read how a real companion token and its actor carry the flag, linked and unlinked; the live token-to-actor id relationship; whether a companion on another scene is findable.
- [ ] **Step 2:** Read the stance entry and exit seam (`stance-guard.mjs` createItem, the deleteItem counterpart) and how a module effect turns into a restricted seed (`grep -n "grantExtraAction\|grantStrikeBuffExtraAction\|extraAction" scripts/*.mjs`); name the call sites Task 2 uses.

### Task 2: The predicate, the resolver, the effect

**Files:** the Create and Modify lists above.

**Interfaces:**
- Produces: `unitedCompanionOf(actor, scene): { ok: true, token } | { ok: false, why } | { ok: null }` (in `united-companions.mjs`); predicate `unitedCompanionWithin { feet }` in `PREDICATES`; `unifiedStanceEffectSource(pin): object`; `onUnifiedStanceEntered(item): Promise<void>` and `onUnifiedStanceEnded(item): Promise<void>`.
- Consumes: `pairOf`, `footprintGapSquares`, `permitsCandidate`, `mergeExtraActionSeeds`.

- [ ] **Step 1: Write the failing tests** (live-shaped character and companion tokens, linked and unlinked, made-up names): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/unified-stance.test.mjs tests/stance-requirements.test.mjs tests/united-companions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the resolver, the predicate (validator, schema, `PREDICATES`), the hash-pinned entry moved out of `NOT_ENFORCEABLE_STANCES`, the effect leaf and its two hooks through `safeRegister`.
- [ ] **Step 4: Run to verify pass:** the same files plus `grep -ln "stance-requirement\|restricted-quickened\|stance-guard" tests/*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Beast Lord and paired companion within 15 feet enter Unified Stance; the companion gets the effect and its Stride or Strike extra action; the stance ending removes it; at 20 feet the stance is refused.
- [ ] **Step 7: Commit** `git commit -m "feat(#4015): Unified Stance resolves the united companion"`.

## Gate

- Targeted tests, module-load and cycle tests, and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the predicate, count change and hash pin; resolver and verdicts; the effect and its ending; AI policy (existing); tests (Review Focus); Task 1's reads.
- Found beyond the spec: #3985 and #2960 are already merged so no `blocked`; `pairOf` returns `{ actorId, tokenId }` already but no function resolves the companion token, so `unitedCompanionOf` is new; the schema file changes with the validator.
- Left to the live read: the stance entry hook and seed call sites.
- Types: `unitedCompanionOf`, `unitedCompanionWithin`, `unifiedStanceEffectSource`, `onUnifiedStanceEntered`, `onUnifiedStanceEnded` named the same in every task.
