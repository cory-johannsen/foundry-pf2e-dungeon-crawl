# AI Actors: Path-Damage Gaps (Dance of Burning War, Candidate Counts, Enemy-vs-Ally Ordering)

**Issue:** #1388, deferred from #1037 (PR #1382).

**Builds on:** `docs/superpowers/specs/2026-10-09-ai-npc-path-damage-movement-design.md` (#1037), #932 (`planNpcMove`, `computeNpcMoveEntries`), #1038 (`runStrideStrikes`, `executeStrideStrikes`), #909 (candidates).

**Status:** Approved by the owner in a foreground design dialogue on 2026-12-03 (see "Resolved decisions").

## Summary

#1037 built Flaming Strafe and Spine Rake but left out three things its spec called for:

1. **Dance of Burning War** (caldera oni): a Stride-and-Strike chain with a shared save at the end.
2. **Enemy and ally counts** in the candidate summary of a path-damage move.
3. **An enemy-versus-ally preference** between options.

This spec finishes all three. The model still chooses the ability and the target. The module shows it what each option would hit, and orders the options so the best ones are seen first.

## Investigation findings

- **The #1037 spec and the shipped code differ.**
  - The spec describes `scripts/npc-move-path.mjs`, a `pathLog`, and a path planner that enumerates destinations. None of that was built.
  - What exists: `parsePathDamage` and `affectedCreaturesAlongPath` in `scripts/npc-move-parse.mjs`; `applyPathDamage` in `scripts/dungeon-combat.mjs`; `plan.pathDamage` on the parsed ability.
  - `planNpcMove` makes one `planPostureWalk` toward the chosen target, so the only variation between options is the target and the posture (approach or retreat).
- **Damage is rolled once, each creature rolls its own save.** `applyPathDamage` rolls one `DamageRoll`, then calls `rollSaveWithReactions` per creature and `applyBasicSaveDamage`. Dance's final save reuses this shape.
- **The candidate summary is built by `describeNpcMove`** (`npc-move-parse.mjs`), called from `buildNpcMoveVocabulary` (`agent-candidates.mjs`) through the `describe` callback in `dungeon-combat.mjs`. It prints the rider ("6d6 fire to every creature within 20 ft of its path") but no counts.
- **Options are ranked inside `buildNpcMoveVocabulary`** by their index within each entry's option list (`rank`), then truncated at `NPC_MOVE_VOCABULARY_CAP`. Any ordering by score has to be in place before the truncation, or the best options could be cut.
- **`validPostures` is only computed in scenes with terrain** (or for `strideStrikes`). A path-damage plain move in a terrain-free scene gets the unconditional entry, which has no per-option plan to count over.
- **#1038's `runStrideStrikes` pre-plans and splits all Strides before moving.** It can't stop on a miss, so it can't be extended to Dance of Burning War.

## Resolved decisions

1. **Enemy-vs-ally preference is advisory.** The model sees counts per option and the options are ordered by score; the module does not pick the target or the route. Planning does not change.
2. **Counts per target.** Each (target, posture) option of a path-damage move carries its own counts.
3. **Dance of Burning War picks follow-up targets itself:** the nearest living, detectable enemy reachable with a Stride and a Strike from where the dance stands. Never a creature reachable only through allies. If none, the dance ends.
4. **Dance gets a dedicated chain loop** (approach A), not an extension of #1038's `strideStrikes` and not a hand-written override for one creature.

## Design

### 1. Counts and ordering for path-damage moves

**Counting (pure, `scripts/npc-move-parse.mjs`).** `scorePathHits(affected, isEnemy)` takes the creatures `affectedCreaturesAlongPath` returned and a predicate, and returns `{ enemies, allies }`. Enemies are creatures hostile to the mover. Everything else that the path would hit counts under `allies`, neutrals included (my call: the rules say "each creature", so neutrals are damaged too, and the number is for the model to weigh).

**Computing the options (`computeNpcMoveEntries`, `dungeon-combat.mjs`).** For a plain move whose plan carries `pathDamage`, the entry always computes `validPostures`, even in a scene with no terrain. Each valid (posture, target) option also carries `hits: { enemies, allies }`, computed from that option's `planNpcMove` walk (`[walk.start, ...walk.waypoint.steps]`) through `affectedCreaturesAlongPath` at the current positions.

**Vocabulary (`buildNpcMoveVocabulary`, `agent-candidates.mjs`).**
- For an entry whose options carry `hits`, options are sorted by `enemies - allies` descending, ties keeping their existing order, **before** `rank` is assigned. The cap therefore keeps the best options.
- `describe` receives `hits`; `describeNpcMove(plan, { ..., hits })` appends `; ≈3 enemies, 1 ally` to the path-damage rider (singular/plural, `0 enemies` printed as "no enemies"). Without `hits` (every other ability) the summary is unchanged.

**Estimates.** The counts use positions at planning time. Execution is unchanged: `applyPathDamage` already recomputes who is hit from the path actually walked.

### 2. Dance of Burning War

A 3-action ability with a frequency (once per minute). **Read from the live world** (`pf2e.pathfinder-monster-core`, Caldera Oni, via the REST relay on 2026-12-03), verbatim:

> **Frequency** once per minute
> **Effect** The oni's heat becomes overwhelming, causing them to breathe out superheated ash and dance across the battlefield. The caldera oni Strides, then makes a melee Strike. If the Strike hits, the oni can Stride again and Strike again, repeating this until they have either missed with a Strike or made three Strikes total.
> The oni then finishes the dance by calling down volcanic lightning through the cloud of ash. Each creature hit by a Strike during the dance takes `@Damage[3d6[fire],3d6[electricity]]` with a `@Check[reflex|dc:34|basic]` save.

Item facts: `type: action`, 3 actions, no traits, `frequency: { value: 1, max: 1, per: "PT1M" }`.

**Parse (`npc-move-parse.mjs`).** `parseMovementAbility` returns a plan with `strideStrikeChain: { maxStrikes: 3, damage: [{ formula, type }, ...], save, dc }`, from a dedicated recognizer for the three sentences: the leading "Strides, then makes a melee Strike" sentence, the repeat sentence ("Stride again and Strike again ... three Strikes total"), and the damage-and-save sentence. All-or-nothing, like the other recognizers: anything that does not match fully yields no plan. The flavor lead-in sentence is dropped, as `PATH_DAMAGE_LEAD_IN` does for Flaming Strafe.

Two parser facts the real text forces:
- **The damage enricher has two comma-separated parts in one `@Damage[...]`.** The current flattening regex (`@Damage\[\(?([^\[\]()]+)\)?\[(\w+)\]\]`) matches one part only, and the "any other enricher" guard then rejects the whole item. The flattening must handle a multi-part enricher for this ability to parse at all, and must keep rejecting multi-part enrichers for every other ability unless the recognizer claims them.
- **The `@Check` enricher is `@Check[reflex|dc:34|basic]`,** the same form the path-damage save regex already reads; the save regex is reused.

The existing guard (`strideStrikes` excludes other riders) gets a sibling: `strideStrikeChain` excludes `strike`, `strideStrikes`, `postMoveSave`, `pathDamage`.

A fixture test pins this exact text (including the two-part enricher) so a compendium wording change fails loudly.

**Loop (`scripts/npc-move-trailing.mjs`).** New `runStrideStrikeChain({ firstTarget, maxStrikes }, deps)`, in the style of `runStrideStrikes` with every Foundry-facing part injected:
- `deps.nextTarget(cell, excludeIds?)` returns the nearest living detectable enemy reachable with a Stride and a Strike from `cell`, or null. The first round uses `firstTarget`.
- `deps.strideTo(target)` plans and walks one Stride (budget: the creature's land Speed) and returns `{ disrupted, cell }`. The Stride is skipped when the creature is already in reach (my call: the text says "Strides, then makes a melee Strike", and a zero-square Stride would be pointless). The text says the oni "can" Stride and Strike again after a hit; the module always continues while a target is reachable and the Strike count is under three.
- `deps.strike(target)` makes the melee Strike and returns the outcome. Each Strike is an ordinary Strike in the sequence, so the multiple attack penalty accumulates.
- `deps.isDown()` ends the loop when the mover can no longer act.

Each round: pick the target, Stride, Strike. A miss (failure or critical failure) ends the dance. A hit records the target in `hits` and continues up to `maxStrikes`. A disrupted Stride ends the dance. Returns `{ attacks, strikeOutcomes, strikeRecords, hits, moveStatus, ended }`.

**Executor (`dungeon-combat.mjs`).** `executeStrideStrikeChain`, called from `executeNpcMoveCandidate` the way `executeStrideStrikes` is. The frequency is spent when the first Stride begins (the existing frequency update at the top of `executeNpcMoveCandidate`), including for an interrupted dance. After the loop:
- Distinct creatures in `hits` (a creature hit twice counts once) are the affected set.
- One `DamageRoll` is rolled for the dance with the fire and electricity parts typed separately, so resistances apply per type. Each creature in the set rolls its own save through `rollSaveWithReactions` and takes its degree's share through `applyBasicSaveDamage`. This is the loop body of `applyPathDamage`; the plan factors it into a shared helper rather than copying it.
- The result carries `attacks`, `strikeOutcomes`, `strikeRecords` and a rider line ("N Strikes at A, B; Reflex save: A full damage, B half"), so the AI turn card and the strike record handling at `dungeon-combat.mjs` (`candidate.type === "npcMove"` with `strikeRecords`) work unchanged.

**Offering and summary (`computeNpcMoveEntries`, `describeNpcMove`).**
- Offered when the creature has the 3 actions, a ready frequency use, a ready melee Strike, and the first Stride and Strike is feasible against the target (the same check a `strike` entry uses: reachable and in reach at the end of one Stride). Otherwise not offered, so a dance that could not even begin is never spent.
- Per-target options use the `approach` posture. The entry is `kind: "move"` with `validPostures`, like `strideStrikes`.
- Summary: `Stride and Strike up to 3 times toward <target>, ending on a miss; 3d6 fire + 3d6 electricity to each creature hit (basic Reflex DC 34)`. No enemy or ally counts: only creatures the oni Strikes are hit, and it only Strikes enemies.

### Error handling

- No creature to Strike after a hit: the dance ends with the hits so far; they take the save.
- First Stride cannot begin when the move executes (board changed): `{ performed: false }`, nothing spent (the existing re-resolve-at-execution rule).
- Damage roll fails: a GM note lists the creatures to resolve by hand, as `applyPathDamage` does.
- A creature that leaves the scene mid-dance is skipped.

## Approaches considered

- **Enemy-vs-ally preference.** (a) The module picks the target and route; (b) the model sees counts and chooses. The owner picked (b): counts per target, options ordered by score. Planning is untouched, and the model keeps the final call.
- **Dance of Burning War.**
  - **A (chosen): a dedicated chain loop** next to `runStrideStrikes`, injected deps, and a parser for the text shape. It is the only option that stops on a miss, plans each Stride from where the creature actually is, and handles the shared save.
  - B: extend #1038's `strideStrikes`. It pre-plans every Stride before moving, so a miss on the first Strike would still walk the other two Strides. Rejected.
  - C: a hand-written override entry for the caldera oni. Cheap, but it is fragile to any wording change and helps no other creature. Rejected.

## Constraints and non-goals

- Rules as written: every creature the path hits is damaged, allies included. No house rule excluding allies.
- Non-goals: changing which route a path-damage walk takes; counts for Dance; other abilities that share Dance's shape but not its text; excluding allies.
- **Anti-goal:** a dance that walks Strides after a miss, or a summary that hides that a Strafe will hit allies.

## Testing

- **Counts:** `scorePathHits` with allies, neutrals, enemies, empty set; singular and plural wording.
- **Ordering:** options sorted by score, ties keep order, and the best option survives the vocabulary cap when it would otherwise have been cut; non-path-damage entries untouched.
- **Entries:** a path-damage move in a terrain-free scene now has `validPostures` with `hits`.
- **Parser:** Dance's verbatim text (quoted above) parses to the plan, including the two-part `@Damage` enricher; partial matches and other riders are rejected; a multi-part `@Damage` on any other ability is still rejected.
- **Chain loop (injected deps):** stops on a miss; stops at three Strikes; a disrupted Stride ends it; a hit target twice appears once in the affected set; follow-up targets nearest-first; no target ends it; Stride skipped when already in reach; MAP accumulates.
- **Executor (mocked Foundry):** one damage roll, per-creature saves with degrees, per-type damage, frequency spent on an interrupted dance, nothing spent when the first Stride can't begin.
- **Live verification:** a phoenix shows counts in its candidate summaries and the options are ordered by score; a caldera oni's dance stops on a miss and burns only the creatures it hit.

## Architecture impact

None. The changes are inside existing modules (`npc-move-parse.mjs`, `npc-move-trailing.mjs`, `agent-candidates.mjs`, `dungeon-combat.mjs`); no file's imports change. If the plan factors the shared damage-and-save helper into a new file, the plan must run `update-architecture-docs`.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

- How a typed two-part damage roll is built so resistances apply per type (a grouped `DamageRoll`, `{(3d6)[fire],(3d6)[electricity]}`, or two terms); confirm against the system's own roll for this item.
- Where the shared damage-and-save helper lives, and the exact name for `hits` on an option.
- How the reachability check for "the nearest enemy reachable with a Stride and a Strike" reuses `planPostureWalk` and `npcMoveStrikeFrom`.
