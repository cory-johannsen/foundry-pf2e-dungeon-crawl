# Flanking by a troop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A troop's Strike gets flanking (and its cover) measured from the centre of whichever segment the rules let it use, instead of always from its first segment.

**Architecture:** A new import-free leaf `scripts/troop-attacker-segment.mjs` picks one segment (flanking first, then least cover, then the first). The Strike path rolls that segment's own actor's matching Strike, so pf2e's own `CheckContext` takes that segment's token as the origin, and passes a segment view as the attacker to `withCoverBonus`, so flanking and cover share one centre. One short call site in `combat-strike-executors.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-troop-attacker-segment-design.md (issue #4384; refs #4384, #2530, #619, #2938, stays open as the tracker)`

## Global Constraints

- Rules text: Troop Defenses (NPC Core, pf2e 8.7.2): "You can measure flanking, cover, and the like using the center of any segment."
- `COVER_PICK = "leastCover"` (`troop-cover.mjs`) is reused unchanged; flanking is NOT reopened (#2938) and the cover pick is NOT edited (#2530).
- Flanking is preferred over least cover (off-guard, -2 AC); the first segment is the fallback (today's behaviour). One segment supplies both flanking and cover for one attack.
- Non-troops and one-segment troops are untouched. No area effect changes. `scripts/dungeon-combat.mjs` is frozen (#2388): not edited.
- `troop-attacker-segment.mjs` is an import-free leaf; no `game` or socket read at load. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: none (module code only). Architecture impact: new leaf in the troop group; `docs/architecture.md` prose and `GROUPS` updated (Task 4); the Mermaid block and `docs/dungeon-combat-clusters.md` are generated, a PR never edits them.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| `troopTokens(combatant)` | Array of TokenDocuments, de-duplicated by id; `[combatant.token]` for a non-troop or a one-segment troop | `troop-segments.mjs` ~66 | segments as separate token objects with their own `actor` |
| segment actor | each segment is an unlinked token with its OWN synthetic NPC actor and its own items (`troop-segments.mjs` ~130 comment, pf2e.mjs ~28960) | pf2e source + #3047 live probe | a second actor object with its own `system.actions` |
| strike `variants[i].roll(params)` | pf2e builds `CheckContext({ origin: { actor, statistic, item }, target: { token: params.target.document } })`: there is NO `token` parameter; the origin token is the roll's actor's own active token (pf2e.mjs ~20374; `CheckContext` ~14671) | read in pf2e.mjs while planning | the roll mock records which actor's strike was rolled |
| flanking test | `Token#isFlanking(target, { reach })` on the Token placeable (`token.object`), counting allied placeables on the layer (pf2e.mjs ~28403); a `TokenDocument` has no `isFlanking` | pf2e source | `isFlankingFrom` is an injected function, never called on a document |
| segment view | `segmentViews(combatant)` Proxy: `token`, `actor`, `segmentTokenId` are the segment's, all else reads through | `troop-segments.mjs` ~90 | the real `segmentViews` on plain-object fixtures |

## Review Focus

1. A troop whose second segment flanks while its first does not: the attack is rolled by the second segment's actor and the card shows flanking (Task 3).
2. Neither flanking nor any cover change applies: the first segment is used and nothing differs from today (Tasks 2 and 3).
3. A segment whose actor has no matching Strike (data drift): fall back to the combatant's own Strike, never skip the attack (Task 3).
4. Damage and riders still resolve from the combatant's own Strike and HP pool (`DAMAGE_VIA_SEGMENT_ACTOR` stays false): only the attack roll moves (Task 3).
5. A target that is itself a troop: the target is still one segment (`target.token`); only the attacker side is picked (Task 2).

---

## File Structure

- Create `scripts/troop-attacker-segment.mjs`: pure picker.
- Modify `scripts/combat-strike-executors.mjs` (~195-198): one call site.
- Modify `scripts/combat-spell-executors.mjs` (~658) only if Task 1 lists it as a troop path.
- Create tests `tests/troop-attacker-segment-sites.test.mjs`, `tests/troop-attacker-segment.test.mjs`, `tests/troop-attacker-segment-wiring.test.mjs`.
- Modify `docs/architecture.md` and the `GROUPS` list (Task 4).

---

### Task 1: Inventory every strike call site that rolls for a troop

**Files:** Create `tests/troop-attacker-segment-sites.test.mjs`.

**Interfaces:** Produces the pinned site table Tasks 3 and 4 read. No production code.

The spec asks the first task to count the call sites. Found while planning (re-verify):

| Site | Rolls for | Verdict |
|---|---|---|
| `combat-strike-executors.mjs:198` `rollAndApplyStrikeMarked` | any NPC combatant, troops included | pick |
| `combat-spell-executors.mjs:658` (strike-spell variant roll) | NPC casting a Strike-like spell | pick only if the actor can be a troop; decide here |
| `gunslinger-ally-reactions.mjs:292` | a player character | not a troop |
| `trap-combat.mjs`, `trap-mechanics.mjs` | hazards | not a troop |
| `hat-toss.mjs:204`, `blast-attack-parity.mjs` | `withCoverBonus` users that roll a spell or toss attack | measure from the same attacker view if they take a combatant |

- [ ] **Step 1: Write the failing test** `strike roll sites (#4384)`: read every `scripts/*.mjs` with `readdirSync`, collect each file with a strike `variants[...]` roll call, and assert the set of files equals the table's pinned set (a new site fails the test until the table is updated, with the message naming #4384). The test also pins, as constants with the pf2e.mjs line they came from, that the strike variant `roll` takes no `token` parameter.
- [ ] **Step 2: Run** `npx vitest run tests/troop-attacker-segment-sites.test.mjs`. Expected: FAIL until the pinned set is written from the grep (`grep -n "variants\[" scripts/*.mjs`).
- [ ] **Step 3: Fill the pinned table** from the grep; for the spell executor at ~658 read its caller to decide "pick" or "not a troop" and record the reason as a comment in the test.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `test(#4384): pin the strike roll sites`.

### Task 2: The pure picker `pickAttackerSegment`

**Files:** Create `scripts/troop-attacker-segment.mjs`; Test `tests/troop-attacker-segment.test.mjs`.

**Interfaces:**
- Consumes: nothing imported (leaf). `COVER_PICK` is passed in as `pick` by the caller from `troop-cover.mjs`.
- Produces: `export function pickAttackerSegment(segmentTokens, target, { isFlankingFrom, coverRankFrom, pick = "leastCover" } = {}): { token, reason }` where `reason` is `"flanking" | "cover" | "first" | "only"`. `isFlankingFrom(token, target): boolean` and `coverRankFrom(token, target): number` are caller callbacks; a throw or a non-finite rank means "no line" exactly as `pickCoverSegments` treats it.

- [ ] **Step 1: Write the failing tests**, plain-object fixtures with the live shape above: (a) one segment returns `{ token: only, reason: "only" }` without calling either callback; (b) the second segment flanks, the first does not: `{ token: second, reason: "flanking" }`; (c) two flanking segments: the one with the lower cover rank, first on ties; (d) none flanks, ranks 2/0/4: the rank-0 segment, `"cover"`; (e) `pick: "mostCover"` picks rank 4; (f) `isFlankingFrom` throws for the first only: the second still wins; (g) every callback throws or is non-finite: the first segment, `"first"`; (h) empty or null `segmentTokens`: `{ token: undefined, reason: "first" }`; (i) an ally not opposite any segment (every `isFlankingFrom` false) grants no flank.
- [ ] **Step 2: Run** `npx vitest run tests/troop-attacker-segment.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `pickAttackerSegment` in the new leaf: flanking candidates first, then the cover rank over the candidates (the flanking ones if any, else all), first on ties.
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4384): pickAttackerSegment leaf`.

### Task 3: Wire the strike path

**Files:** Modify `scripts/combat-strike-executors.mjs` (~195-198) and, if Task 1 says so, `combat-spell-executors.mjs` (~658); Test `tests/troop-attacker-segment-wiring.test.mjs`.

**Interfaces:**
- Consumes: `pickAttackerSegment` (Task 2), `troopTokens` and `segmentViews` (`troop-segments.mjs`), `COVER_PICK` (`troop-cover.mjs`), `coverInputFor`/`coverBetween` for the rank.
- Produces: in `combat-strike-executors.mjs` a small helper `strikeOrigin(combat, combatant, target, strike)` returning `{ attacker, strike }`: the segment view and the segment actor's matching Strike (matched by `strike.slug`, else `item.name`), or `{ attacker: combatant, strike }` unchanged for a non-troop, a one-segment troop, no pick, or no matching Strike. It lives in a new import-light helper file if `combat-strike-executors.mjs` would otherwise grow.

- [ ] **Step 1: Write the failing tests**: (a) a two-segment troop, second flanking: the roll mock is called on the SECOND segment actor's Strike, and `withCoverBonus` receives the segment view whose `segmentTokenId` is the second token; (b) a non-troop: the combatant's own Strike and the combatant itself, as today; (c) the second segment's actor has no matching Strike: the combatant's own Strike is rolled, the cover view is still the picked segment; (d) `rollStrikeDamage` is called with the ORIGINAL strike (damage stays on the combatant's pool); (e) a source scan: `combat-strike-executors.mjs` contains one call to `strikeOrigin(` before the `variants[0].roll` line, and `troop-attacker-segment.mjs` has no `import`.
- [ ] **Step 2: Run** `npx vitest run tests/troop-attacker-segment-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `strikeOrigin` and change the line-198 roll to `origin.strike.variants[0].roll(...)` and the `withCoverBonus` attacker argument to `origin.attacker`; everything after the roll keeps using `combatant`/`strike`. `isFlankingFrom(token, target)` calls `token.object?.isFlanking?.(target.token?.object, { reach })` with `reach` from the segment actor's `getReach({ action: "attack", weapon })`, false when there is no placeable; `coverRankFrom` reuses `coverBetween(coverInputFor(combat, segmentViewOf(token), target)).bonus`.
- [ ] **Step 4: Run** the new test and `tests/troop-cover-input.test.mjs tests/troop-cover.test.mjs tests/troop-segments.test.mjs tests/troop-flankable.test.mjs`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4384): a troop strikes from the segment that flanks`.

### Task 4: Architecture docs

**Files:** Modify `docs/architecture.md` (troop group prose) and the `GROUPS` list (the file the `update-architecture-docs` skill names).

- [ ] **Step 1: Run** the `update-architecture-docs` skill: add `troop-attacker-segment.mjs` to the troop group and the strike path's new import. Do not edit the Mermaid block or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 2: Run** the architecture-doc tests named by the skill. Expected: PASS.
- [ ] **Step 3: Commit** `docs(#4384): troop attacker segment in the architecture`.

## Gate

- Targeted tests: the three test files above, the troop tests named in Task 3 and the ~31 whole-`scripts/` scan guards.
- Live check by the ops-verifier on a scratch scene under the zz scratch scope (`noRewards`, `holdAi`): a scratch troop and a PC on opposite sides of a foe, the troop's second segment opposite the PC; the troop's attack card shows flanking (off-guard) and the cover on the card matches the picked segment. Also read whether a Strike rolled by the segment actor posts its damage and applies HP to the troop's one pool.
- Deployment impact: none. Architecture impact: Task 4 keeps `docs/architecture.md` and `GROUPS` in step with the new leaf.

## Self-review

- Spec coverage: leaf (Task 2), where it applies and the call-site count (Tasks 1 and 3), non-goals untouched (global constraints), tests (Tasks 2-3, live in the gate), architecture (Task 4).
- Departure from the spec, for the specifier: "the strike roll is made with the chosen segment as the origin token" cannot be done with a token argument: pf2e's strike `roll` has no `token` parameter and takes the origin from the rolling actor's own active token. The plan rolls the picked segment's own actor's matching Strike instead (each segment has its own actor and items), and keeps damage on the combatant's Strike.
- Types: `pickAttackerSegment` returns `{ token, reason }` everywhere; `strikeOrigin` returns `{ attacker, strike }` everywhere.
- Proportion: bodies are signatures and assertions; the only algorithm described is the pick order.
