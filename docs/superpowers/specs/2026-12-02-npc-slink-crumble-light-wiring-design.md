# Wire Slink, Crumble and Overwhelming Light into Live Play

**Issue:** #1422 — wire the #1027 ability-invoking/moving reactions (Slink, Crumble, Overwhelming Light) into the live reaction-trigger flow. Follow-up filed at the owner's request: #1424 (general darkness/light handling).

**Builds on:** #1027 / PR #1423 (the registry rows `slink`, `crumble`, `overwhelming-light` and the executors `executeEscapeMove`, `executeCrumble`, `executeOverwhelmingLight` in `scripts/dungeon-combat.mjs`), #1344 (the `proximityEndTurn` emitters and `collectProximityReactionOptions` / `resolveProximityTurnReactions` / `runProximityTurnReactions`), #931 (`resolveReactions`, `markReactionUsed`, recharge store), #959 (damage seam, `autoDefeatZeroHpNpcs` and its `updateActor` fallback), #1021 (`rollCounteract`, `counteractRank` in `scripts/counteract.mjs`), #973 (`terrainAt` in `scripts/terrain.mjs`), and the original design `docs/superpowers/specs/2026-10-09-ai-npc-ability-invoking-reactions-design.md`.

**Status:** Draft for owner approval. Scope and the three design calls below were decided with the owner on 2026-12-02. Items marked *(my call)* are the specifier's and were not discussed.

## Summary

PR #1423 shipped the registry rows and executors for three reactions, but nothing fires them: `damagedAtopTerrain` and `enteredOrBeganInDarkness` have no emitter, and the Slink row has no offer path (#1344 only offers Strike-shaped reactions). This spec adds the event sources, the offer/resolve plumbing for the three new effect shapes (`escapeMove`, `burrowAway`, `counteractEffect`), and the two pieces of world knowledge the executors lack: whether a token stands on rock or earth, and whether a token is in a darkness spell's area. Crumble also gains automatic surfacing.

## Goals

- **Slink:** when a creature ends its turn or a Stride adjacent to an agent-controlled viper, the viper is offered Slink and, if a legal destination exists, retreats through the existing movement pipeline without triggering reactions.
- **Crumble:** when an agent-controlled creature with Crumble takes damage from a hostile source while atop rock or earth, it burrows (hidden), recharges 1d4 rounds, and surfaces automatically at the start of its next turn.
- **Overwhelming Light:** when an agent-controlled creature with the reaction enters, or begins its turn in, the area of a darkness-trait spell, it attempts to counteract that spell and the area is removed on success.
- Each spends the reaction only when its effect actually applies.

## Non-goals

- Fast Swallow (#1421) and every other damage-seam or save reaction (#1402) and grab/skill-check reaction (#1403).
- General darkness/light handling (vision, light level, GM-placed darkness Regions): #1424. Only the minimum recognition Overwhelming Light needs lives here.
- Player-controlled reactors (see #1386).
- Burrowed creatures moving underground, or being attacked while burrowed beyond "not targetable".

## Anti-goals

- Crumble firing on water, lava or chasm squares, or any square whose Region says it is not rock or earth.
- A reaction spent when nothing happened (no Slink destination, no darkness DC, failed write).
- Slink's movement provoking reactions, or Slink firing twice for one turn-end plus Stride-end pair (the #1344 per-turn dedupe stays authoritative).
- A burrowed creature stranded hidden forever if its surfacing square is blocked.

## Resolved decisions (owner)

1. **Scope:** all three reactions in this spec (the owner approved my recommendation: Slink fully; Crumble and Overwhelming Light specced as far as their prerequisites allow, with the missing prerequisites built here).
2. **"Atop rock or earth" (option B):** a `stone` or `rubble` terrain Region (#973) counts, and so does any square with **no** terrain Region at all (a dungeon floor is stone or earth by default). A `water`, `lava` or `chasm` Region, or any other Region kind, means no Crumble. A GM overrides a room by drawing a Region over it.
3. **"Magical darkness" (option A):** an area whose origin spell has the `darkness` trait (Darkness, Deeper Darkness and similar). The counteract rank comes from the spell, the DC from the caster's spell DC. GM-placed magical-darkness Regions are not recognized here (#1424).
4. **Design:** hook each trigger into the seam that already sees the event, reusing `resolveReactions`; no new event bus.

## Approaches

1. **Per-trigger emitters at existing seams, one shared offer/resolve path (chosen).** Slink rides #1344's emitters; Crumble rides the #959 damage seam plus its `updateActor` fallback; Overwhelming Light rides the movement-end and start-of-turn seams. All resolve through `resolveReactions` so the economy (one reaction per round, decline handling, decisions) is unchanged.
2. **A generic reaction event bus that every seam publishes to.** Rejected: duplicates `resolveReactions` and the reaction-used rules for three reactions and widens the diff across every seam.

## Design

### Shared: offer path for the three effect shapes

`collectProximityReactionOptions` currently skips any def that is not `derived` with a `limb`, and calls `strikeReactionAt`. Generalize collection by effect shape *(my call: add one collector per trigger family rather than overloading the Strike collector)*:

- `collectEscapeMoveOptions(combat, subject, event, …)` — Slink.
- `collectBurrowOptions(combat, target, event)` — Crumble.
- `collectDarknessCounteractOptions(combat, subject, event)` — Overwhelming Light.

Each applies the same gates as `collectProximityReactionOptions` (agent-controlled, not defeated/downed, reaction unused this round, detection state) and returns `[{ reactor, def, ctx }]`. Resolution goes through `resolveReactions(combat, { trigger, mover, options }, execute)` with an executor that dispatches on `def.kind` to `executeEscapeMove`, `executeCrumble`, `executeOverwhelmingLight`. The chosen option's reaction is spent inside the executor (as today), never by the dispatcher, so a no-op effect leaves it unspent.

### Slink

- **Trigger:** `proximityEndTurn` (already emitted from the turn-end handler at `dungeon-combat.mjs:2914`, and the Stride-end seams at ~6836 and ~9715, deduplicated by `proximityEndTurnOffered`). The collector accepts reactors whose def `kind` is `escapeMove` with the same adjacency test (Chebyshev ≤ 1 square) and line-of-sight gate as the Strike-shaped proximity reactions.
- **Dedupe:** `resolveProximityTurnReactions` already filters through `proximityEndTurnOffered`; Slink options join the same set so one reactor is offered once per subject per turn.
- **Policy:** `def.policy` is `always`; the decision is whether a legal destination exists. `executeEscapeMove` already returns `{ moved: false }` and leaves the reaction unspent when there is no Speed or no legal square. Slink options are therefore always offered; a non-moving execution is a no-op.
- **Execution:** `executeEscapeMove(combat, reactor, attacker, def)` with `attacker` = the subject. Movement uses `strideByPosture` with `suppressReactions: true` and `endFoeFreeSquares` (more than 5 ft from every foe).
- **Ordering with counter-Strikes:** if a reactor holds both a counter-Strike and Slink (not a case in current bestiary), `resolveReactions`'s existing priority applies.

### Crumble

- **Trigger event:** a new `damagedAtopTerrain` event emitted when an agent-controlled creature with a Crumble item loses HP from a hostile source.
  - **At the damage seam:** where the module itself applies damage (the same seam #959 uses for `reducedToZero`), the attacker is known; emit with `{ source }`.
  - **Fallback (system-applied damage):** in `autoDefeatZeroHpNpcs`'s caller path (`updateActor` in `module.mjs`), when `changes.system.attributes.hp.value` drops and the creature is a module-combat combatant, emit with no known source. *(my call)* Damage counts as hostile when its source is a non-ally, or — when the source cannot be identified — when the HP drop happens during a non-ally's turn.
  - A creature at 0 HP is not offered Crumble (it is defeated; the #959 death-reaction path owns that case). A second HP change in the same round with the reaction already spent does nothing.
- **Terrain test:** new pure helper `isAtopRockOrEarth(scene, token)` (in a small module, see Architecture impact) using `terrainAt(scene, point)` at the token's centre and elevation: eligible when `kinds` contains `stone` or `rubble`, or when `kinds` is empty **and** no Region at all contains the point; ineligible when `kinds` contains anything else. *(my call: "no Region at all" means `terrainAt` returned no kinds; a Region with only a difficulty/native movement behavior and no Terrain kind still counts as "no kind", i.e. eligible, since it does not say the floor is not rock.)*
- **Execution:** `executeCrumble(combat, reactor, item)` unchanged (depth from the item text via `parseCrumbleDepthFeet`, recharge via `abilityRecharge`, hides the token, flags `burrowed: { depthFeet, round }`, spends the reaction). The `isAbilityRecharged` gate already stops a re-trigger.
- **Surfacing *(my call; the original #1027 design, and the executor's own note says it is not yet modeled)*:** in the turn-start handler (`runProximityTurnReactions`'s `updateCombat` hook, before the AI turn plays), for the combatant whose turn begins and whose token carries `burrowed`, run `surfaceBurrowed(combat, combatant)`: place the token on the nearest unoccupied, legal square within its Speed of the burrow point, clear `hidden` and the `burrowed` flag, announce it. If no free square exists, keep it hidden one more turn and whisper the GM a note. It surfaces **before** its own start-of-turn proximity reactions are evaluated.
- **While burrowed:** `hidden: true` plus the `burrowed` flag excludes the token from the module's target selection and from reactors' proximity/darkness collectors (`collectProximityReactionOptions` already skips tokens it cannot target through detection; the spec's builder confirms `hidden` tokens are excluded and adds an explicit `burrowed` skip if not).

### Overwhelming Light

- **Trigger events:** `enteredOrBeganInDarkness`, emitted (a) when a creature's movement ends or passes into a square inside a darkness spell area, from the movement-end seam, and (b) at the start of a creature's turn, from the same turn-start handler. The reactor is the creature itself; the "subject" is the reactor. Only the reactor's own movement or turn counts (RAW: "enters... or begins its turn").
- **Recognizing the area:** new helper `findMagicalDarknessAt(scene, point)` returns `{ name, rank, dc, remove }` or `null`. It scans the scene's spell-area documents (Regions/MeasuredTemplates, whichever the installed PF2e uses for spell areas) whose origin data resolves to a spell with the `darkness` trait, and whose shape contains `point`.
  - **Rank:** the origin spell's counteract rank (`counteractRank({ rank | level })`, falling back to half the spell level rounded up).
  - **DC:** the origin actor's spell DC for that spell (the caster's spellcasting entry DC); when the origin actor or entry cannot be resolved, return `dc: null` and the executor does nothing (as `executeOverwhelmingLight` already does for a missing DC).
  - **`remove`:** deletes the area document; failure is reported to the GM by the executor (existing behavior).
- **Verification task (first in the plan):** the installed PF2e (`/srv/foundry/data/Data/systems/pf2e/pf2e.mjs`) creates spell areas as Regions with a Template behavior (`#createTemplateRegion`) and carries `flags.pf2e.origin`. Before coding the helper, confirm live (cast Darkness from an actor, inspect the placed document) exactly which document type and flags carry the origin spell, its rank and the caster. If the flags do not carry enough to recover rank and DC, fall back to the spell's own level and the caster's spell DC, and note the gap on #1424.
- **Execution:** `executeOverwhelmingLight(combat, reactor, { name, rank, dc }, { item, remove })`; rank and modifier come from the reactor's item text (`parseCounteractStats`), falling back to the registry row (rank 7, +23). The reaction is spent when a counteract is attempted (RAW: it attempts the counteract), not when it succeeds.

### Registry and trigger plumbing

- `escapeMove`, `burrowAway` and `counteractEffect` kinds are already on the three rows; the emitters above use the `proximityEndTurn`, `damagedAtopTerrain` and `enteredOrBeganInDarkness` triggers that already exist in `REACTION_TRIGGERS`. Update the comment at `npc-reactions.mjs:95-99` ("No emitter yet") to describe the emitters.
- The fixture audit (`tests/fixtures/npc-other-reaction-audit.json`, `tests/npc-reaction-other-coverage.test.mjs`) records offered/not-offered counts; add the three items and bump the offered count.

## Error handling

- Every collector and emitter is wrapped like `resolveProximityTurnReactions`: log and return `[]`, never throw into the combat flow.
- Slink with no legal square, Crumble on ineligible terrain or while recharging, Overwhelming Light with no recognized darkness or no DC: no option offered / no-op; the reaction is not spent.
- A failed token write in Crumble aborts before the reaction is marked used (existing executor behavior).
- Surfacing failures log and whisper the GM; the creature stays hidden one more turn rather than being lost.
- Only the active GM client runs the emitters (the existing guard), so each event fires once.

## Testing

- **Slink:** a viper adjacent to a creature that ends its turn → offered once; a Stride-end plus turn-end for the same subject → still once; no legal destination → not used and the reaction stays available; the moved token ends more than 5 ft from foes and no reaction is offered during the move.
- **Crumble:** terrain truth table (`stone`/`rubble` → eligible, no Region → eligible, `water`/`lava`/`chasm`/other kind → ineligible, a difficulty-only Region → eligible); hostile versus non-hostile and unidentified-source damage; recharge blocks a second Crumble; the token is hidden and flagged; surfacing at the start of its next turn onto a free square, the no-free-square case, and surfacing before the creature's own start-of-turn reactions.
- **Overwhelming Light:** recognition of a darkness-trait area versus a non-darkness spell area; rank and DC resolution including the missing-caster fallback; enter and begin-turn emission only for the reactor's own movement or turn; success removes the area, failure leaves it, removal failure notifies the GM; the reaction is spent on an attempt.
- **Audit fixture:** offered count rises by the three items; no other count changes.
- A live check in a real world for the Overwhelming Light origin-flag question and one end-to-end encounter per reaction (the issue's acceptance), recorded on #1422 under `verification`.

## Architecture impact

Adds two small modules, each imported from `scripts/dungeon-combat.mjs` and covered by `docs/architecture.md`: `scripts/rock-earth-terrain.mjs` (the `isAtopRockOrEarth` helper, importing `scripts/terrain.mjs`) and `scripts/magical-darkness.mjs` (`findMagicalDarknessAt`, importing `scripts/counteract.mjs`). The PR runs the `update-architecture-docs` skill in the same merge.

## Deployment impact

None beyond the module version bump in `module.json` (Foundry clients pick up the new module version; no `tools/agent-service/` change and no container rebuild). The merging worker bumps the version per `CLAUDE.md`.

## What is left to the builder

- Exact placement of the Crumble emitter at the damage seam (the function that applies module-driven damage to an NPC) and the `updateActor` fallback guard so one HP drop never emits twice.
- The exact PF2e document and flags for darkness spell areas (verification task above).
- Whether `hidden` tokens are already excluded from reactor collectors, and the explicit `burrowed` skip if not.
- The surfacing square search (reuse an existing "nearest free legal square" helper if there is one).
