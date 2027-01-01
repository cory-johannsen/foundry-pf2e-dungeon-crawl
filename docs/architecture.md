# Architecture

PF2e Dungeon Crawl is a GM-less-capable dungeon-crawl subsystem for
Pathfinder 2E: procedurally sequenced rooms, encounter generation, traps,
puzzles, skill challenges and combat AI, driven by a swappable generator
interface (`module.json`'s own description). This doc is a living view of
how the ~40 files under `scripts/` and `tools/agent-service/` relate to each
other — see "Keeping this current" below for how it stays that way. The
point-in-time feature specs under `docs/superpowers/specs/` remain useful
for *why* a given design was chosen, but they document history, not
today's shape; this doc documents today's shape.

## The pure-logic / Foundry-glue pairing convention

The single most important structural fact about this codebase: nearly
every room-kind mechanic is split into two files, repeated deliberately
across the module rather than being a one-off pattern:

- A **pure-logic** file with no Foundry dependency at all — plain
  functions over plain data, fully unit-testable without a live world.
  `dungeon-deck.mjs`, `trap-mechanics.mjs`, `puzzle-mechanics.mjs`,
  `skill-challenge-mechanics.mjs`, `treasure.mjs`, `room-feature-tokens.mjs`, `agent-candidates.mjs`, `setup-timing.mjs`,
  `maneuver-feat-modifiers.mjs`, `npc-ability-parse.mjs`, `npc-ability-overrides.mjs`, `npc-save-overrides-table.mjs`, `npc-aura-linked-abilities.mjs`, `aura-linked-save.mjs`, `npc-aura-save.mjs`, `npc-sustained-abilities.mjs`, `sustained-effects.mjs`, `sustained-effects-dialog.mjs`, `liquid-items.mjs`, `item-destruction-dialog.mjs`, `npc-area-move-abilities.mjs`, `area-move.mjs`, `npc-save-outcome-parse.mjs`, `npc-random-table.mjs`, `npc-spell-outcome.mjs`, `text-hash.mjs`, `condition-uuid.mjs`, `save-outcome-hooks.mjs`, `breath-math.mjs`, `breath-hooks.mjs`, `submerged-regions.mjs`, `curse.mjs`, `curse-panel.mjs`, `afflictions.mjs`, `npc-move-parse.mjs`, `npc-move-trailing.mjs`, `npc-opportune-dodge.mjs`, `npc-trample.mjs`, `npc-carry.mjs`, `npc-carry-rider.mjs`, `npc-swallow.mjs`, `npc-fire-abilities.mjs`, `npc-fungal-possession.mjs`, `npc-corpse-table.mjs`, `surgical-wound.mjs`, `npc-strike-shapes.mjs`, `npc-spell-riders.mjs`, `npc-dispel.mjs`, `npc-innate-cast.mjs`, `equipment-damage.mjs`, `metal-items.mjs`, `weapon-material.mjs`, `strike-equipment-riders.mjs`, `iwr-adjustments.mjs`, `form-state.mjs`, `form-strikes.mjs`, `fire-sources.mjs`, `aura-source.mjs`, `npc-self-parse.mjs`, `npc-ally-heal-parse.mjs`, `npc-hear-command-parse.mjs`, `hear-and-understand.mjs`, `npc-check-heal.mjs`, `npc-area-heal.mjs`, `npc-brain-collect.mjs`, `npc-corpse-targeting-parse.mjs`, `npc-dying-abilities.mjs`, `pack-links.mjs`, `soul-confirm.mjs`, `combatant-transform.mjs`, `npc-summon-parse.mjs`, `npc-summon.mjs`, `npc-summon-vocabulary.mjs`, `summon-derive.mjs`, `condition-timers.mjs`, `npc-prose-table.mjs`, `npc-prose-toggle.mjs`, `npc-prose-abilities.mjs`, `npc-prose-execute.mjs`, `stolen-items.mjs`, `arcane-consumption-item.mjs`, `mundane-item-restore.mjs`, `light-of-avarice.mjs`, `light-of-avarice-cast.mjs`, `light-of-avarice-conditions.mjs`, `light-of-avarice-retch.mjs`, `npc-counteract-targets.mjs`, `go-dark-reveal.mjs`, `prose-zones.mjs`, `terrain.mjs`, `terrain-modes.mjs`, `water-walking.mjs`, `mount-sink.mjs`, `lava-surface.mjs`, `mount-fall.mjs`, `terrain-balance.mjs`, `terrain-region-behavior.mjs`, `trigger-rune.mjs`, `trigger-region-behavior.mjs`, `corpses.mjs`, `inhabit-body.mjs`, `npc-timed-self-state.mjs`, `timed-setup-flags.mjs`, `npc-suspended-effects.mjs`, `npc-rage.mjs`, `npc-rage-execute.mjs`, `corpse-cleanup.mjs`, `loot-to-stash.mjs`, `self-effect-denylist.mjs`, `self-effect-summary.mjs`, `feat-effect-choices.mjs`, `choice-resolvers.mjs`, `hidden-choice-log.mjs`,
  `targeted-feat-actions.mjs`, `strategic-assessment.mjs`, `safe-register.mjs`, `magical-darkness.mjs`, `light-model.mjs`, `light-adapter.mjs`, `obscuring-zones.mjs`, `rock-earth-terrain.mjs`, `marked-target-requirements.mjs`, `marked-toggle-effects.mjs`, `feat-requirement-predicates.mjs`, `agent-feature-state.mjs`, `spellstrike.mjs`, `firearm-state.mjs`, `feat-action-shapes.mjs`, `feat-action-overrides.mjs`, `feat-action-sequences.mjs`, `imprison-turn.mjs`, `feat-action-allowlist.mjs`, `mythic-points.mjs`, `kinetic-requires.mjs`, `kinetic-state.mjs`, `spellshape-pending.mjs`, `spellshape-state.mjs`, `spellshape-extra-targets.mjs`, `chaotic-spell.mjs`, `antagonize.mjs`, `combatant-flag-guard.mjs`, `npc-reactions.mjs`, `player-reactions.mjs`, `player-initiative.mjs`, `player-initiative-hooks.mjs`, `npc-reactions-death.mjs`, `npc-reactions-other-death.mjs`, `ostovite-chariot.mjs`, `vool-stake-pick.mjs`, `npc-ambush.mjs`, `npc-reactions-bespoke.mjs`, `npc-reactions-saves.mjs`, `grit-and-tenacity.mjs`, `frequency-refill.mjs`, `npc-reactions-spells.mjs`, `npc-reactions-ally.mjs`, `spell-intercept.mjs`, `counteract.mjs`, `npc-reaction-triggers.mjs`, `npc-reaction-overrides.mjs`, `npc-reaction-text.mjs`, `npc-skill-reactions.mjs`, `npc-skill-reaction-rolls.mjs`, `combat-rewards.mjs`, `dungeon-follow-mechanics.mjs`, `cover-items.mjs`,
  `encounter-deck.mjs`, `dungeon-layout.mjs`, and `dungeon-retreat.mjs` are all this shape.
- A **Foundry-glue** file that touches `game`/`Actor`/`ChatMessage`/`Scene`
  and calls into its pure sibling for the actual decision logic.
  `dungeon-scene.mjs`, `trap-combat.mjs`, `puzzle.mjs`,
  `skill-challenge.mjs`, `dungeon-combat.mjs`, `foundry-api.mjs`,
  `dungeon-follow.mjs`, and `scripts/ui/dungeon-app.mjs` are this shape.

This split matters for anyone touching test coverage: the pure-logic half
of a pair is thoroughly unit-tested (dozens of `tests/*.test.mjs` files
exist for exactly these), while the Foundry-glue half generally has **no**
unit test coverage at all — `dungeon-scene.mjs`, `trap-combat.mjs`, and
`scripts/ui/dungeon-app.mjs` each have zero tests, confirmed while fixing
issues #56, #60, and #65 in this same repo. That's not an oversight to
fix; it's the accepted cost of the split. A change to glue-layer behavior
gets verified by direct code review and, where possible, against a live
Foundry world via the `foundry-rest` skill — not by adding a mock-heavy
unit test that would mostly just be testing the mock.

## Subsystems

**Dungeon generation / sequencing** (`dungeon-deck.mjs`,
`dungeon-layout.mjs`, `dungeon-reseed.mjs`, `dungeon-stub-oracle.mjs`, `dungeon-retreat.mjs`, `dungeon-levels.mjs`, `corridor-pieces.mjs`, `hallway-width.mjs`, `prng.mjs`) — the abstract room sequence (kind,
order, which setpiece each room draws) and the grid-unit room geometry,
both fully deterministic from a seed, both Foundry-free. (`dungeon-reseed.mjs`, #490, is the exception: it builds
each new run's layout and, if the goal is unreachable, retries seeds `<seed>~r1..r20` by checking a scratch scene
built with `dungeon-scene.mjs`; `dungeon-stub-oracle.mjs`, #427 Chunk 7, finds the edges that scene cannot walk and plans the
rubble stubs that replace them. A run stamped `topologyRouting` (#427, new v3 runs) also has its corridors routed around
each other by `routeEdgesTopologyAware`; the scene, the reseed and the stub/wall planner all read the one `routingForLayout`.
`corridor-pieces.mjs`, #823, is a pure lookup the scene reads: it picks each corridor cell's art piece (single / end / mid / corner)
from which of its sides continue to another cell of the same corridor, so joints and bends never draw a wall across an open corridor.
With the `widePieces` option (#4351) it also picks the fill (four open sides) and edge (three open, one wall) pieces of a swelling hallway.
`hallway-width.mjs`, #4351, is the pure plan of that swelling: from an edge's corridor segments it picks, per edge and seed, a width of 1 to 3
for each straight run of four or more cells, keeps a one-cell neck at both ends, refuses any strip that a room, another corridor, a stub or a wall
it cannot cut would touch, and returns the extra cells and the rewritten flank walls. It imports only `prng.mjs`; `dungeon-scene.mjs` reads it
behind the `HALLWAY_WIDENING_ENABLED` constant, which ships on since the owner accepted the two floor pieces (a rollback switch).)
Full-width hallways (#4357) extend it behind a second gate, `FULL_WIDTH_HALLWAYS_ENABLED` (ships off): a hallway keeps its seeded width of 1 to 3 door to door
instead of swelling mid-run. `hallway-width.mjs` gains `hallwayDraw`, `footprintCells` (the one-cell spine inflated to the width), `footprintFits`, `footprintPerimeter`
and `cutInnerEdges`; `dungeon-layout.mjs` imports it so the lane placer can reserve a footprint and a door can be `doorWidth` cells (`widenDoorWall`, the per-end slot check).
`hallwayPlansForState` in `dungeon-scene.mjs` takes each edge's seeded width where the footprint clears every room, stub and other edge (else the next width down), and
`routingFromState` overlays the accepted `width`/`side`/`doorWidth` on the router's own lanes, so a width never changes which edges route.

Generated quests (#4270) add `quests.mjs`, a pure leaf that imports only `prng.mjs`: `buildQuestPlan` turns a run's FINAL seed and rooms (an object keyed by room id once the layout is chosen; createRun's own rooms are discarded) into the plan stored once as `state.quests`, from its own `<seed>:quests` stream so existing room layouts do not change. `ui/dungeon-app.mjs` builds it in `startDungeonRun` right after the layout is chosen (`questStateFields`; a scratch run gets none) and `data-loader.mjs` loads `data/quest-templates.json` (reviewed flavour text). Detection (#4270 part 2): `quests.mjs` also holds the pure reducer `recordQuestEvent`; `dungeon-runner.mjs` imports it for `applyQuestEvent` (persist) and reports every room resolution from `markRoomOutcome` (and the boss as `bossDefeated`); `quest-foe.mjs` (imports `dungeon-runner.mjs`, `prng.mjs`) names one creature of a foe-quest room (`dungeon-scene.mjs`'s `populateSlotEncounter` calls it after the encounter is generated) and its `updateCombatant` hook body (registered in `module.mjs`) completes the goal when that creature is defeated; `ui/dungeon-app.mjs` reports a claimed treasure. Rewards (#4270 part 3): `quests.mjs` holds the pure `mainRewardGp` / `sideRewardGp`; `quest-rewards.mjs` (imports `dungeon-runner.mjs`, `quests.mjs`, `dungeon-deck.mjs`'s `lootGpForTreasureRoom`, `dungeon-levels.mjs` and `foundry-api.mjs`) pays them once, recording the claim before the coins move; `dungeon-runner.mjs` calls a handler registered through `setQuestChangeHandler` after `applyQuestEvent` saves (so the runner never imports the payer; `module.mjs` registers it). Panel and cards (#4270 part 4): `quests.mjs` also builds the public-safe `questPanelView`, `questTrackerContext` and `questCards`; `quest-cards.mjs` (imports `quests.mjs`) posts them; `quest-rewards.mjs` posts the clue and side-quest cards after paying, and `ui/dungeon-app.mjs` spreads `questTrackerContext(state)` into the tracker context and posts the quest-given card after storing a new run.

**Foundry scene building** (`dungeon-scene.mjs`, `foundry-api.mjs`,
`placement.mjs`, `data-loader.mjs`, `dungeon-sound.mjs`/`audio.mjs`) —
turns the abstract sequence into a real Foundry `Scene`: walls, floor art,
reveal doors, and (lazily, one room at a time as the party reaches each
door) each room's actual spawned content.

**Encounter generation** (`encounter-generator.mjs`, `encounter-deck.mjs`,
`encounter-roster.mjs`, `generator-registry.mjs`, `default-generator.mjs`,
`creature-art.mjs`, `art-module.mjs` (#1992: owner of the art module id, path prefix and active check; creature art URLs resolve through it), `art-module-migration.mjs` (#1992: one-time GM `ready` rewrite of old art paths), `trait-picker.mjs`, `cover-items.mjs`, `force-budget.mjs`,
`force-hostility.mjs`, `force-hostility-dialog.mjs`, `tracker-context-menu.mjs` (#1630: adapts legacy combat-tracker menu entries to the Foundry 14 hook and entry shape), `force-allied.mjs`, `encounter-forces-dialog.mjs`, `encounter-loot.mjs` (#1562: the pure GM-specified loot record for a Generate Encounter fight), `encounter-pins.mjs`,
`encounter-force-model.mjs`, `encounter-participants.mjs` (#3078), `force-presets.mjs`,
`creature-picker-dialog.mjs`, `environments.mjs` for the pure environment
vocabulary, adjacency and fit logic, #1272, `time-of-day.mjs` and
`time-of-day-chip.mjs`, #903) — the abstract
Encounter Deck (level-relative math, no bestiary knowledge) resolved
against the live PF2e bestiary into real creatures, behind a swappable
`generator-registry.mjs` contract so another module could supply its own
sequencing/roster logic without this one caring. Multi-force stand-alone
encounters (#1083) add three files: `force-budget.mjs` (pure share/budget
splitting, plus per-force tier budgets and the combined readout, #1226, via
`encounter-roster.mjs`'s `xpBudget`), `force-hostility.mjs` (pure force-vs-force hostility relation and
retaliation, consumed by `dungeon-combat.mjs`), and `encounter-forces-dialog.mjs`
(the force-editing dialog, used by `encounter-generator.mjs`). Mid-combat
hostility edits (#1224) add `force-hostility-dialog.mjs` (the GM's combat-tracker
"Force hostility..." dialog and its apply path: it imports `force-hostility.mjs`'s
pure `applyHostilityEdit`, `dungeon-combat.mjs`'s combat-end check and
`agent-seat.mjs`'s `seatDialog`, and is imported by `module.mjs`). "Allied with the
party" forces (#1443) add `force-allied.mjs` (flips a non-party force's tokens friendly
and restores them, and flips late joiners; it imports `force-hostility.mjs`'s pure
allied-table helpers, is imported by `force-hostility-dialog.mjs` for the editor's
"Allied with party" control, and is registered by `module.mjs`). Pinned
"required creatures" (#1222) add `encounter-pins.mjs` (pure pin model, budget
math via `xpFor`, and the merge into a force's roster, used by the dialog and
the generator) and `creature-picker-dialog.mjs` (the compendium search dialog
behind "Pick creature…", opened from the forces dialog). The Start Dungeon form's "Required enemies" (#4147) add three
files on top of the pins: `required-creatures.mjs` (a pure, seeded plan: each listed creature goes to the combat room with the
most XP headroom, the highest-level one to the boss room first, over-budget ones to the roomiest room, what fits nowhere is the
remainder; it imports `encounter-pins.mjs`, `encounter-roster.mjs` and `prng.mjs`), `required-creatures-run.mjs` (pure glue:
the generator's own room cap per combat room, the run-state fields `requiredByRoom` and `requiredRemainder`, and the two Start
notices) and `required-enemies-form.mjs` (the form group, reusing the pin rows and `creature-picker-dialog.mjs`). `startDungeonRun`
(in `ui/dungeon-app.mjs`) builds the plan after the layout is chosen and stores it on the run state; `dungeon-scene.mjs` hands a
room its pins, `encounter-generator.mjs` charges them to the room's cap on the single-force path, and `dungeon-stairs.mjs` passes
the remainder to the next level's `startDungeonRun`. Force presets (#1223) add
`encounter-force-model.mjs` (the force defaults, equal-share split and
`normalizeForce`, split out of the dialog so presets do not import it; the dialog
re-exports them) and `force-presets.mjs` (pure, tolerant per-world library of
named force sets: save, rename, delete, replace and append). The dialog imports
both for its Presets row; `module.mjs` registers the `encounterForcePresets`
world setting from `force-presets.mjs`. Battle-map
scenes (#1296) add `encounter-maps.mjs` (pure map catalogue lookup and
seeded map choice, fed by `data-loader.mjs`, also used by the dialog) and
`encounter-scene.mjs` (Foundry glue: temporary scene creation, party and
enemy edge placement, moving users, return and cleanup; #1928: it imports
`encounter-maps.mjs`'s `buildForbiddenRegionData` to create a map's forbidden-zone
Regions with the scene), called from
`encounter-generator.mjs` and from `dungeon-combat.mjs` at combat end.
`scene-level.mjs` (#1708, imports nothing from the module) pins every token
created on a scene to one of that scene's own levels (Foundry 14 draws only
those); `dungeon-scene.mjs`, `foundry-api.mjs`, `encounter-scene.mjs` and
`encounter-generator.mjs` use it.
Time of day (#903) adds `time-of-day.mjs` (the pure phase model, activity
weights and `pickWeighted`, plus the small Foundry-side clock and setting
readers; it imports nothing from the module, and `data-loader.mjs` imports its
`normalizeActivity` for `loadCreatureActivity`). `encounter-generator.mjs`
builds one weigher per force and passes it to `encounter-roster.mjs`, whose
`pickCreature` picks through `pickWeighted` (a soft bias; with no or a neutral
weigher the pick is exactly the unweighted one). `dungeon-customization-fulfillment.mjs`
adds the phase to the agent request, `time-of-day-chip.mjs` is the tracker's phase
chip (imported by `ui/dungeon-app.mjs`, hooked to `updateWorldTime` by `module.mjs`),
and `module.mjs` registers the `timeOfDayAffectsEncounters` world setting.

**Combat automation** (`dungeon-combat.mjs`, `stealth-detection.mjs`,
`combat-rewards.mjs`, `agent-candidates.mjs`, `setup-timing.mjs`, `agent-action-display.mjs`, `maneuver-feat-modifiers.mjs`,
`npc-ability-parse.mjs`, `npc-ability-overrides.mjs`, `npc-save-overrides-table.mjs`, `npc-aura-linked-abilities.mjs`, `aura-linked-save.mjs`, `npc-aura-save.mjs`, `npc-sustained-abilities.mjs`, `sustained-effects.mjs`, `sustained-effects-dialog.mjs`, `liquid-items.mjs`, `item-destruction-dialog.mjs`, `npc-area-move-abilities.mjs`, `area-move.mjs`, `npc-save-outcome-parse.mjs`, `npc-random-table.mjs`, `npc-spell-outcome.mjs`, `text-hash.mjs`, `condition-uuid.mjs`, `save-outcome-hooks.mjs`, `breath-math.mjs`, `breath-hooks.mjs`, `submerged-regions.mjs`, `curse.mjs`, `curse-panel.mjs`, `afflictions.mjs`, `npc-move-parse.mjs`, `npc-move-trailing.mjs`, `npc-opportune-dodge.mjs`, `npc-trample.mjs`, `npc-carry.mjs`, `npc-carry-rider.mjs`, `npc-swallow.mjs`, `npc-fire-abilities.mjs`, `npc-fungal-possession.mjs`, `npc-corpse-table.mjs`, `surgical-wound.mjs`, `npc-strike-shapes.mjs`, `npc-spell-riders.mjs`, `npc-dispel.mjs`, `npc-innate-cast.mjs`, `equipment-damage.mjs`, `metal-items.mjs`, `weapon-material.mjs`, `strike-equipment-riders.mjs`, `iwr-adjustments.mjs`, `form-state.mjs`, `form-strikes.mjs`, `fire-sources.mjs`, `aura-source.mjs`, `npc-self-parse.mjs`, `npc-ally-heal-parse.mjs`, `npc-hear-command-parse.mjs`, `hear-and-understand.mjs`, `npc-check-heal.mjs`, `npc-area-heal.mjs`, `npc-brain-collect.mjs`, `npc-corpse-targeting-parse.mjs`, `npc-dying-abilities.mjs`, `pack-links.mjs`, `soul-confirm.mjs`, `combatant-transform.mjs`, `npc-summon-parse.mjs`, `npc-summon.mjs`, `npc-summon-vocabulary.mjs`, `summon-derive.mjs`, `mount.mjs`, `condition-timers.mjs`, `npc-prose-table.mjs`, `npc-prose-toggle.mjs`, `npc-prose-abilities.mjs`, `npc-prose-execute.mjs`, `stolen-items.mjs`, `arcane-consumption-item.mjs`, `mundane-item-restore.mjs`, `light-of-avarice.mjs`, `light-of-avarice-cast.mjs`, `light-of-avarice-conditions.mjs`, `light-of-avarice-retch.mjs`, `npc-counteract-targets.mjs`, `go-dark-reveal.mjs`, `prose-zones.mjs`, `terrain.mjs`, `terrain-modes.mjs`, `water-walking.mjs`, `mount-sink.mjs`, `lava-surface.mjs`, `mount-fall.mjs`, `terrain-balance.mjs`, `terrain-region-behavior.mjs`, `trigger-rune.mjs`, `trigger-region-behavior.mjs`, `corpses.mjs`, `inhabit-body.mjs`, `npc-timed-self-state.mjs`, `timed-setup-flags.mjs`, `npc-suspended-effects.mjs`, `npc-rage.mjs`, `npc-rage-execute.mjs`, `corpse-cleanup.mjs`, `loot-to-stash.mjs`, `self-effect-denylist.mjs`, `self-effect-summary.mjs`, `feat-effect-choices.mjs`, `choice-resolvers.mjs`, `hidden-choice-log.mjs`,
`targeted-feat-actions.mjs`, `strategic-assessment.mjs`, `magical-darkness.mjs`, `obscuring-zones.mjs`, `rock-earth-terrain.mjs`, `marked-target-requirements.mjs`, `marked-toggle-effects.mjs`, `feat-requirement-predicates.mjs`, `agent-feature-state.mjs`, `spellstrike.mjs`, `firearm-state.mjs`, `feat-action-shapes.mjs`, `feat-action-overrides.mjs`, `feat-action-sequences.mjs`, `imprison-turn.mjs`, `feat-action-allowlist.mjs`, `mythic-points.mjs`, `kinetic-requires.mjs`, `kinetic-state.mjs`, `spellshape-pending.mjs`, `spellshape-state.mjs`, `spellshape-extra-targets.mjs`, `chaotic-spell.mjs`, `antagonize.mjs`, `combatant-flag-guard.mjs`, `npc-reactions.mjs`, `player-reactions.mjs`, `player-initiative.mjs`, `player-initiative-hooks.mjs`, `npc-reactions-death.mjs`, `npc-reactions-other-death.mjs`, `ostovite-chariot.mjs`, `vool-stake-pick.mjs`, `npc-ambush.mjs`, `npc-reactions-bespoke.mjs`, `npc-reactions-saves.mjs`, `npc-reactions-spells.mjs`, `npc-reactions-ally.mjs`, `spell-intercept.mjs`, `counteract.mjs`, `npc-reaction-triggers.mjs`, `npc-reaction-overrides.mjs`, `npc-reaction-text.mjs`, `dungeon-strike-riders.mjs`, `dungeon-critical-deck.mjs`,
`flanking-indicator.mjs`, `aura-overlay.mjs`, `dungeon-leveling.mjs`) — wires a spawned encounter into a real PF2e
`Combat`, and auto-applies whatever Critical Hit/Fumble Deck directives
parse cleanly. For an `agentControlled` combatant's turn,
`autoPlayCombatantTurnIfDue` races two things: `armAgentTimeout` (a pure
safety-net timeout, unchanged since before this subsystem existed) against
`runAgentDecisionLoop`, an in-process decide-apply loop that calls the
hosted agent service (below) directly over `fetch()`. If the service
doesn't answer in time, errors, or isn't configured, the timeout fires and
`playHeuristicTurn` (pure candidate-scoring logic, no LLM) takes the turn
instead — the module always has a working fallback with no hardcoded LLM
dependency of its own. `stealth-detection.mjs` (#616, pure) holds the PF2e
rules for Stealth initiative and per-hostile detection (unnoticed /
undetected / hidden / observed, Seek outcomes); `startCombat` stores the
resulting matrix on the Combat document and `combatantTargets` filters
hostile targeting through it. `antagonize.mjs` (#920, pure, reads the
same detection states) holds the Antagonize Frightened-floor rules that
`dungeon-combat.mjs`'s #943 end-of-turn Frightened decay consults; the
floors themselves live in an actor flag that chat-message, turn-change,
`deleteItem` and `deleteCombat` hooks create and clear. `combatant-flag-guard.mjs` (#1212, pure, imported by `module.mjs`'s `preUpdateCombatant` hook) keeps this module's combatant flags (`agentControlled`) when a third-party module's non-recursive update would replace the whole `flags` object. `combatant-write-relay.mjs` (#1254, imported by `module.mjs`) lets a player client's PF2E Automated Action Tracker queue-flag writes (`pendingDamageQueue`, `pendingAttackQueue`) reach the Combatant: a `preUpdateCombatant` hook, registered ahead of the #1212 guard, cancels the server-rejected update and relays it over the module socket to the active GM, who validates the authenticated sender id and actor ownership before `setFlag`. `defensive-advance-logic.mjs` (#1278, pure) and `defensive-advance.mjs` (Foundry glue, imported by `module.mjs`, which calls `registerDefensiveAdvanceHooks()`) automate the Defensive Advance feat for players: the feat chat card raises the shield and arms a per-token pending Strike, and the first qualifying `moveToken` of the armed token spends the pending Strike, and the Strike rolls (through the normal PF2e pipeline) only if the targeted enemy is then in melee reach; turn/round changes and `deleteCombat` clear unspent state. `vicious-swing-logic.mjs` (#1281, pure) and `vicious-swing.mjs` (Foundry glue, imported by `module.mjs`, which calls `registerViciousSwingHooks()`; reuses `defensive-advance-logic.mjs`'s helpers and `defensive-advance.mjs`'s tracker-wait and dialog-suppression helpers) automate the Vicious Swing feat for players: the feat chat card triggers a melee Strike whose damage roll carries the extra weapon dice (a short-lived Effect with a roll-option-gated `DamageDice` rule), and the tracker log is corrected through its GM-side `editAction` socket call so the swing costs 2 actions and counts as 2 attacks. `flurry-of-blows-logic.mjs` (#1718, pure; imports `defensive-advance-logic.mjs`'s helpers; imported by `flurry-of-blows.mjs` and `dungeon-combat.mjs`) and `flurry-of-blows.mjs` (Foundry glue, imported by `module.mjs`, which calls `registerFlurryOfBlowsHooks()`) automate the Monk's Flurry of Blows for players: the feat chat card rolls two unarmed Strikes at the one targeted enemy (second at the next MAP step) and, when both hit, posts their damage as one combined damage-roll message (one instance per damage type) so `handleManualStrikeDamage` applies it once and resistances/weaknesses count once. The AI path is the `twoUnarmedStrikes` shape in `feat-action-shapes.mjs` with `executeTwoUnarmedStrikes` in `dungeon-combat.mjs`, which holds each hit's damage via `rollAndApplyStrikeAtVariant`'s `onDamage` hook and applies the same combined roll. `stunning-blows.mjs` (#1751; imports `feat-action-sequences.mjs`'s `classDcOf`; imported by `flurry-of-blows.mjs` and `dungeon-combat.mjs`, and itself reaches `dungeon-combat.mjs` only through lazy `import()` in its default deps, so no import cycle) adds the Monk's Stunning Blows after a Flurry that dealt damage: a Fortitude save against the class DC with the incapacitation trait (rolled with the Monk as origin so pf2e applies its own level shift), then Stunned 1 or 3. A player client cannot update the target, so `flurry-of-blows.mjs` relays the request over the module socket to the GM client (`handleStunningBlowsRelay`, which checks the sender owns the Monk and it is the Monk's turn); the AI path calls it directly from `executeTwoUnarmedStrikes`. `strike-damage.mjs` (#1284, pure, zero imports; imported by `dungeon-combat.mjs`, `trap-combat.mjs`, `defensive-advance.mjs`) is the one place that rolls a Strike's damage: `rollStrikeDamage` calls `strike.critical()` on a critical hit and `strike.damage()` otherwise, never forwarding `outcome`, which PF2e ignores. `strike-damage-dealt.mjs` (#3058, pure, zero imports; imported by `dungeon-combat.mjs`) measures the damage a Strike really dealt: `applyAgentDecision` snapshots every combatant's hit points (`hp.value` + `hp.temp`) before the action and after it, and `annotateDamaged` marks each hit Strike record `damaged: false` when its target lost nothing (resistance or immunity absorbed it; temporary HP taking the damage still counts), so `recordLastAction`'s `strike.dealtDamage` and the creature event log's `damagedIds` (#1688) mean "damage dealt" while `strike.hit` keeps meaning "the Strike hit". `flanking-indicator.mjs` (#769) is separate from
that turn-taking path: a client-side, write-nothing "Flanked" badge drawn
on flanked tokens in a started combat, using PF2e's own `Token#isFlanking`.
`cover-calc.mjs` (#1441, pure; imports `cover-items.mjs`'s `lineCells`) is the one cover calculator (`coverBetween`: lesser/standard/greater/no-line-of-effect from creatures, cover items and a Take Cover effect), shared by `dungeon-combat.mjs`'s `withCoverBonus` (which applies the PF2e "Effect: Cover" at the computed level for one roll) and `cover-indicator.mjs` (client-side, write-nothing cover badges, registered by `module.mjs`), so the canvas and the AC never disagree. `aura-overlay.mjs` (#1709, imports `placement.mjs`'s `isPositionChange`; imported and registered by `module.mjs`) is a client-side, write-nothing overlay that draws each active pf2e Aura rule element (`actor.auras`) around every visible token at its true radius, behind the `alwaysShowAuras` world setting and a per-aura `hideAura` item flag; pf2e's own hover rendering is untouched. `air-counter.mjs` (#1202, imports `placement.mjs`'s `isPositionChange`; imported and registered by `module.mjs`) is the same shape: a per-client overlay on `refreshToken` that reads the `Effect: Remaining Air` badge and draws the rounds of air left beside the token, plus a coalesced public chat line from the active GM client when the count drops, both behind the `showAirCounters` world setting.
Every action `applyAgentDecision` executes is appended to the Combat's
`agentLog` flag and shown on one consolidated chat card per AI combatant
per round (#925): `agent-action-display.mjs` (pure) turns each executor's
own return value into the public row text and renders the card HTML, with
the model's rationale and other GM-only details in `data-visibility="gm"`
elements that PF2e strips for non-GM clients.
NPC reactions (#931, generalizing #202's Reactive Strike) are a registry:
`npc-reactions.mjs` (pure) holds `REACTION_DEFS` (Reactive Strike/Attack of
Opportunity, Twisting Tail, Wing Rebuff, Shield Block, Wing Deflection,
Ghost Dodge, Swat Projectile), the move-trigger and degree-of-success
arithmetic, and the hybrid decision (a creature's single eligible reaction
is decided by its policy; several go to the agent service's
`/v1/combat-decision` with a 5 s timeout, falling back to priority order).
`npc-reactions-death.mjs` (#959, pure) parses the `reducedToZero` family
(Ferocity and its rider, the Strike-before-dying limb, Self-Destruct's delayed
blast) and the blast's emanation geometry; `dungeon-combat.mjs` runs them at
`applyDefeatIfReducedToZero` and holds combat resolution while a blast is
pending. #1019 adds the subject model there (`subjectMatches`, which creature
a reaction answers) and `npc-reactions-other-death.mjs`, the executors for
reactions to ANOTHER creature dropping or dying (Soul Feast, Responsive
Recovery, Preserve Prey, Reawaken!, Material Leap); Foundry-facing actions are
injected from `dungeon-combat.mjs`, which owns the collector and the
`reducedToZero`/`died` seam calls. #1156 adds `ostovite-chariot.mjs` (reviewed
definition `data/ostovite-chariot.json` + rider table
`data/ostovite-rider-targeting.json`): the pure destroyed-chariot rule and Scuttle
Away cell scoring, plus the idempotent transition and the `preUpdateActor`/
`updateActor` damage detector that `dungeon-combat.mjs` wires (via `module.mjs`'s
hooks, ahead of the defeat work) and that emits the `chariotDestroyed` trigger
for the self-subject Scuttle Away row.
#2703 adds `timed-fatigued.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; it imports `condition-uuid.mjs` and `save-outcome-effects.mjs`'s `timedEffectDuration`, and only `combat-leaves-4.mjs` imports it): `applyFatiguedAfter` is the Fatigued a rage leaves behind. A rage entry's `fatiguedSeconds` (null when the feat text states no duration, the case for every rage but Scent of Blood) keeps the old indefinite `increaseCondition`; a stated one creates a pf2e effect whose duration is that long and whose single rule is an in-memory `GrantItem` of Fatigued, so the condition ends with the effect on world time. `rageDeps`'s `applyFatigued` is that function (one line in `combat-leaves-4.mjs`) and `endRage` in `npc-rage-execute.mjs` passes the entry's duration.

#4353: `power-source.mjs` is a pure, Foundry-free leaf that reads a Juggernaut's armor power source (`flags.system.powerSource`) and the four per-source variants of its Energy Projector text; `agent-candidates.mjs` (`parseBreathWeaponEffect(html, { actor })`) and `npc-reactions-death.mjs` (`resolveBlastDamageType`, the Self-Destruct type) import it, so both abilities share one reader.

#2834 adds `rage-temp-lockout.mjs` (never imports `dungeon-combat.mjs` or the combat leaves; it imports `npc-rage.mjs`'s slug and flag constants and `save-outcome-effects.mjs`'s `timedEffectDuration`, and only `combat-leaves-4.mjs` imports it): `applyTempHpLockout` is the Drunkard's "can't gain temporary HP from this action for 1 minute", a rule-less pf2e effect on world time that `endRage` creates for an entry with `tempHpLockoutSeconds` and that `grantedTempHp` (`npc-rage.mjs`, via `tempHpLockedOut`) reads. `rageDeps`'s `applyTempHpLockout` is that function (one line in `combat-leaves-4.mjs`).
#2833 adds `damage-taken-record.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; it imports nothing, and only `combat-leaves-3.mjs`, `share-life.mjs` and `module.mjs` import it): the per-combat "has taken damage" record. `module.mjs` registers `handleDamageTakenUpdate` once as an `updateActor` handler (active GM client only), which writes the actor flag `tookDamage = { combatId, round }` when the system's `damageTaken` option is positive (temp HP absorption included); `npcSelfRequirementHolds` (`combat-leaves-3.mjs`) reads it through `hasTakenDamage` for the rage table's `damageTaken` requirement (Fanatical Frenzy), `share-life.mjs` calls `recordDamageTakenFor` for the guardian's and the host's own shares (its direct HP writes carry no `damageTaken` option), and for the event-history table's `dealtDamageSince` predicate (Bully's Rage, `creature-events.mjs`) it reads the creature log (a damaged creature, or a creature a successful Trip knocked Prone: `knockedProneIds`). An event-history effect entry may carry `until: "endOfTurn"`: `agentSelfEffectSource` (`combat-leaves.mjs`) then gives the copied effect pf2e's own end-of-turn duration.

#3317 adds `damage-types-taken.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; it imports nothing, and `reaction-intercept.mjs`, `combat-leaves-2.mjs` and `combat-leaves-3.mjs` import it): the record of damage types taken in the last minute of world time (actor flag `damageTypesTaken`, `[{ type, at }]`). The `applyDamage` wrapper in `reaction-intercept.mjs` reads the actor's hit points before the original call and `recordAppliedDamage` records the roll's types when the total dropped; Null Field's `energyDamageTakenLastMinute` requirement (`combat-leaves-3.mjs`) and the offer's narrowing (`choicesFrom: "recentEnergyDamage"`, `feat-effect-choices.mjs`) read it. It sits beside, and does not touch, the #2833 `tookDamage` record. #3320 adds `parry-bonus.mjs` (imports only `firearm-state.mjs`; never `dungeon-combat.mjs`): `parryBonusFor(actor, feat)` returns 2 or 1 from the live wielded weapons' `parry` trait and the held hands, and `combat-leaves-2.mjs` passes it to `restrictChoices` as `ctx.parryBonus` for the allow-list entries marked `choicesFrom: "parryBonus"` (Extravagant Parry, Twin Parry, both Twinned Defenses). #3334 adds `multi-pick-choices.mjs` (imports `firearm-state.mjs`, `combat-primitives.mjs`, `submerged-regions.mjs` and `water-walking.mjs`; never `dungeon-combat.mjs`; only `combat-leaves-2.mjs` imports it): `multiPickCtx` reads the live facts behind the `choicesFrom` keys `ownedUnarmed` (Mineral Deposits: the claw, jaws or tail Strikes in `actor.system.actions`), `waterDivisor` (Shielding Wave: a submerged terrain Region at the token, or the turn state's `waterActionThisTurn`, which `agent-feature-state.mjs`'s `divineSlotCastRecorded` now also reports for a resolved water-trait cast, feat or action and `dungeon-combat.mjs` stores in one line) and `unloadedFirearm` (Exploding Bullet: the wielded firearms that one Interact reloads, which `executeSelfEffectFeat` then reloads with `reloadOneInteract` before creating the effect). An allow-list entry's `until: "endOfTurn"` (Mineral Deposits) gives the created effect pf2e's own end-of-turn duration through `agentSelfEffectSource`. #3337 adds `cast-derived-choices.mjs` (imports nothing; `agent-candidates.mjs` and `multi-pick-choices.mjs` import it, and `combat-leaves-2.mjs` for the execution gate): the facts of the turn's most recent cast, read from the turn state's `lastAction.spellCast` (`{cantrip, rank, types?}`: `agent-feature-state.mjs`'s `markLastActionSpellCast` now also stamps the cast spell's damage types, read through `spellFirstDamageType` of `spellstrike.mjs`). `choicesFrom: "castRank"` (Energy Ward) fixes the effect's `rank` ChoiceSet to the stamp's rank, `choicesFrom: "castInstead"` (Bespell Strikes) limits the damage-type set to the spell's own types without force (else force); the entries' `dealtEnergy` flag, beside `requiresLastActionCast` and `nonCantrip`, is checked by `buildFeatVocabulary` and again by `executeSelfEffectFeat`. The older `lastSpellCast` chat-card flag (Arcane Cascade) is untouched. `choice-resolvers.mjs` now also resolves the bare string `choices: "damageTypes"`.

#3318 adds two leaves (neither imports `dungeon-combat.mjs` or the combat leaves, #2388): `rage-rounds.mjs` (imports nothing; `rageRoundsRemaining` reads the rounds left from the live Rage effect's `remainingDuration`) and `furious-finish-steps.mjs` (imports `rage-rounds.mjs`, `feat-effect-choices.mjs`'s `selectChoice` and `timed-fatigued.mjs`'s `applyFatiguedAfter`; `dungeon-combat.mjs` imports it and hands in `agentSelfEffectSource` and `fromUuid`). Furious Finish is a reviewed `sequence` override in `feat-action-overrides.mjs`; `feat-action-sequences.mjs` gains the closed bookkeeping step kinds `selfEffect`, `endEffect` and `applyConditionUntilRest` (a result flagged `silent` does not count as the action happening, and an `endEffect` marked `always` still runs when an earlier step aborted the sequence), `combat-leaves-3.mjs`'s `sequenceVocabularyEntries` offers a rage-rounds sequence only while a running Rage can be read, and `feat-action-shapes.mjs` lets an override whose own `selfEffect` step applies the feat's effect through the selfEffect exclusion. #3319 adds two leaves: `trigger-timed-self-effects.mjs` (imports `frequency-refill.mjs`, `feat-effect-choices.mjs`'s `selectChoice`, `firearm-state.mjs` and `force-hostility.mjs`'s `areHostile`; the pure Guided by the Stars and Living Fortification steps) and `trigger-timed-live.mjs` (imports `combat-leaves.mjs`'s `agentSelfEffectSource` and `ambushChatDeps`, `npc-initiative-actions.mjs` and the pure leaf; never imports `dungeon-combat.mjs`). `dungeon-combat.mjs` imports it and makes two one-line calls: `guidedByTheStarsBeforeSave` just before `rollNpcAbilitySaveDetailed` rolls a save, and `livingFortificationAtInitiative` from `initiativeReactionDeps`; `npc-ambush.mjs`'s `applyInitiativeReactions` runs the new `livingFortification` dep (also for an AI-controlled party character), and `npc-initiative-actions.mjs` gains the `livingFortification` ability for the hash-pinned row in `data/npc-initiative-actions.json`. #3163 adds `sequence-strike-fields.mjs` (never imports `dungeon-combat.mjs`; it imports `combat-primitives.mjs`, `combat-leaves.mjs` and `firearm-state.mjs`): the semantics of the optional `strike` step fields (`hand`, `onlyIfPreviousHit`, `attackBonus`, `mapDeferred`, `mapFromLast`, `bothHitNote`, and the combination, ranged and one-handed weapon requirements) that `feat-action-sequences.mjs` validates; `dungeon-combat.mjs`'s sequence strike executor calls `sequenceStrikeFields` and passes the result to `executeTargetedStrikeFeat`, `combat-leaves-2.mjs` routes the `twoWeapons` and `lastStrikeFailed` predicates to it and `combat-leaves-3.mjs` uses `pickStrikeAction` at offer time. #3338 adds `sacred-defense.mjs` (Sacred Defense's two sequence steps `selfSkillCheck` and `applyEffectItem`, and `sacredDefenseDc`; it never imports `dungeon-combat.mjs` or the combat leaves): it imports `feat-effect-choices.mjs` (`applyChoice` bakes the effect's two ChoiceSets from the roll) and `frequency-refill.mjs` (`frequencyLockUpdate`, the one-day lock after a critical failure); `dungeon-combat.mjs` binds its executors beside `rageFinishExecutors`, `combat-leaves-3.mjs` offers the self entry, and `combat-primitives.mjs` and `combat-leaves.mjs` now read and spend an hourly frequency through `frequency-refill.mjs`.

#3316 adds `battle-form.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; it imports `marked-target-requirements.mjs` (`actorHasEffectSlug`), `pathfinding.mjs` and `placement.mjs`; `form-state.mjs`, `combat-leaves-2.mjs` and `combat-leaves-4.mjs` import it): the battle-form feats Spirit Guide Form and Worm Form, whose statistics the pf2e effect already applies. `inBattleForm` reads the system's `battle-form` roll option (or the Spirit Guide effect), `battleFormRestricts` gives the `cast-spell` restriction for a battle form without `canCast`, `spiritGuideBlocks` the archetype's other actions, and `hugeFootprintFits` Worm Form's 3x3 space guard (it also owns the one squares-per-size table, `SIZE_SQUARES`, #4012). `form-state.mjs`'s drop and execution refusal read the restriction through its new `restrictsOf` beside the module form record, so the existing skip place covers battle forms; the offer (`combat-leaves-4.mjs`) and the execution (`combat-leaves-2.mjs`) call `battleFormGuardRefuses` for the `noOtherBattleForm` and `needsSquares` allow-list flags.
#2217 adds `treasure-dive.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; `combat-leaves-4.mjs` imports it, so it imports only `npc-prose-table.mjs`, `npc-carry.mjs`, `npc-move-parse.mjs` (`affectedCreaturesAlongPath`), `npc-reactions-spells.mjs` (`regainSpontaneousSlot`), `scene-marker.mjs`, `pathfinding.mjs`, `placement.mjs` and `combat-primitives.mjs`), Treasure Dive for Distracted Zaluraak and the Fortune Dragons. Its five rows are `hoardDive` entries of `data/npc-carry-abilities.json` (validated by `npc-carry.mjs`, which also accepts the `inMarker` clause in `requires`). `hoardDiveDescriptor` is one link in `npcMoveDescriptorFor`'s chain in `combat-leaves-4.mjs` (the row gate `carryRowGates` is handed in, so the `hoard` Scene marker Region test is the existing `inMarker` predicate); `carryActionDescriptor` skips `hoardDive` rows. `finishHoardDive` runs from one line in `executeNpcMoveCandidate`, after the walk, with its collaborators `rollSaveWithReactions` and `pushTokenStraight` in the frozen `HOARD_DIVE_CORE`: it makes every creature the walked path crosses roll the row's Reflex save, pushes a failure 10 ft and a critical failure 20 ft and Prone, regains one spontaneous slot and sets the `coveredInRiches` combatant flag. The Stride must pass through the `hoard` Region ("Strides or Burrows through their hoard"): `planNpcMove` hands a `hoardDive` plan to `planHoardDiveMove`, which keeps the ordinary posture walk when it already crosses the Region and otherwise bends the path through the cheapest-to-reach Region squares within the Speed (the planner's own `movementBlockedEdges`, `buildMoverCellCost` and `otherCombatantFootprints` are passed in), or reports `no-hoard-path` so the dive is not offered.

#2020 adds `damage-delta.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; it imports nothing): `hasDamageSignal` and `damageTakenIn` read an actor update as damage, counting damage absorbed entirely by temp HP (pf2e's `options.damageTaken`, positive, with a diff holding only `hp.temp`). The five readers that gated on `hp.value` use it: Sleep (`npc-spell-outcome.mjs`), Swallow Whole's Rupture (`combat-leaves-4.mjs`), the Crumble fallback and reactor-damaged reactions (`dungeon-combat.mjs`, call-through lines) and the Fated Duel guard (`fated-duel-guards.mjs`, which also stashes and restores temp HP).

#2664 adds `hazard-turn.mjs` (never imports `dungeon-combat.mjs`, #2388; it imports `npc-prose-table.mjs` for `descriptionHash`): a complex hazard triggered in a module combat joins it (`joinHazard`, flag `hazardCombatant`, the system's Stealth initiative), leaves when disabled (`leaveHazard`), and takes a turn (`hazardTurn`: a routine row of `data/hazard-routines.json`, pinned by name and routine hash, runs the hazard's own `triggerTrap` at its targets; otherwise a GM card). #3251 adds `hazard-area.mjs` (pure, imports nothing; imported by `hazard-turn.mjs`): the `hazardArea` step target, the living non-hazard combatants whose token centre is in the module room the hazard's token stands in (the room is the scene Tile flagged `dungeonRoomBuilt`, read as data; a scene with no such room returns null and the whole routine stays a GM card). #3251 also adds `hazard-routine-save.mjs` (imports `condition-uuid.mjs`'s `CONDITION_IDS` for the condition slugs; imported by `hazard-turn.mjs`): a routine step `{ action: "save", targets, save, damage?, traits?, degrees }` is validated with the rest of its row (`validateSaveStep`, `validateDegrees`) and run by `runSaveStep`, which rolls the step's damage once, has each target roll its own save, applies the target's degree row (damage scaled through `applyBasicSaveDamage`, conditions, timed penalties and the temporary-immunity window through the degree applier), and skips a target still inside its immunity window. The combat core's save roller, degree applier, damage applier and immunity reader reach it as `saveCore`: `hazard-turn-runtime.mjs` keeps it (`setHazardSaveCore`) and `module.mjs` sets it once at load from `ENDED_BY_CORE`, `applyBasicSaveDamage` and `combat-leaves.mjs`'s `getNpcAbilityImmunityUntil`, so no hazard file imports `dungeon-combat.mjs`; a save step with no core wired stays a GM card. `hazard-turn-runtime.mjs` is the one call-through the turn dispatcher uses. #3447 adds `hazard-move.mjs` (pure; imports `pathfinding.mjs`'s wall-edge reader and `placement.mjs`'s `footprint`/`overlaps`; imported by `hazard-routine-move.mjs`): `planHazardMove` walks a straight move square by square and stops before a wall, another hazard or (unless the step sweeps creatures) a creature, `directionForRoll` maps a 1d4 onto north, east, south, west, `nearestDirection` heads for the nearest creature. #3447 also adds `hazard-routine-move.mjs` (imports `hazard-move.mjs` and `hazard-routine-save.mjs`; imported by `hazard-turn.mjs` and `hazard-turn-runtime.mjs`, never `dungeon-combat.mjs`): a routine step `{ action: "move", feet, direction: "randomCardinal" | "towardNearest", saveOnPath? }` is validated with its row (`validateMoveStep`) and run by `runMoveStep`, which rolls or picks the direction, moves the token (`{ teleport: true }`), posts one card line and runs `saveOnPath` through `runSaveStep` against the creatures the path crossed; the runtime hands `hazardTurn` the two Foundry defaults (`rollDirectionRoll`, `teleportToken`), and a row with a move step and no such dependency stays a GM card. A save degree row can also carry `persistent` damage and `increaseConditions` (Flensing Blades' bleed and Wounded). #3448 adds `hazard-room-state.mjs` (a leaf: imports nothing; imported by `hazard-routine-room.mjs` and `hazard-turn.mjs`): the room state a hazard keeps across rounds in flags on the hazard actor (`hazardRoomState` `{ kind: "water" | "lava", depthFeet, maxFeet, hardenedFeet }`, the module-owned `sinkSteps`, and the GM-set `disabledParts` and `channels`), the depth arithmetic (`raiseRoom`, `hardenLava`, `actionsFor`, `inLava`, `nextSinkStep`) and `footprintReadable` and `creaturesInFootprint`, the new `hazardFootprint` step target (a token whose footprint cannot be read keeps the routine a GM card). #3448 also adds `hazard-routine-room.mjs` (imports `hazard-routine-save.mjs`, `hazard-area.mjs`, `hazard-room-state.mjs`, `save-outcome-effects.mjs`'s `createRemainingAir` and `submerged-regions.mjs`'s `breathesAir`; imported by `hazard-turn.mjs` and `hazard-turn-runtime.mjs`, never `dungeon-combat.mjs`): the step kinds `raise` (one action: the water or lava rises, a lava action first spews a channel's 4d6 burst through `runSaveStep` at every living non-hazard combatant within 10 ft of the channel, in the module room or out of it (`hazard-turn.mjs` hands the step `combatTargets`); at full water the air-breathers on the pit's own footprint start Remaining Air), `startOfTurn` (last round's lava hardens) and `sink` (each creature on the patch sinks one step, step 3 starts Remaining Air), their validation (`validateRoomStep`, `roomRowProblems`), the gate that keeps a row a GM card (`roomStepsUnwired`: a `needsChannels` row without four channel points, a burst without a save core) and `applyLavaTurnStart`, the 8d6 fire and Immobilized of a creature that starts its turn in lava. `hazard-turn-runtime.mjs`'s `playHazardLavaTurnStart` is the call-through for it, called from `module.mjs`'s own `pf2e.startTurn` hook (`dungeon-combat.mjs` is not touched). #3446 adds `hazard-action-trigger.mjs` (imports `hazard-reactions.mjs`, `hazard-reaction-runtime.mjs`'s `fireHazardStrike`, `hazard-area.mjs`, `hazard-turn.mjs`, `trap-combat.mjs`, `afflictions.mjs`'s `applyExposure`, `save-speaker-combatant.mjs`, `combat-primitives.mjs` and (#3708) `hazard-trigger-diagnosis.mjs`; imported by `module.mjs`, `combat-leaves-2.mjs` and `hazard-turn-runtime.mjs`): the `actionFinished` trigger of the Poisoned Dart Gallery's Continuous Barrage (a free action, resolved by the `strike` kind with no multiple attack penalty). `combat-leaves-2.mjs`'s `recordAgentAction` calls `fireActionFinished` after an AI action (wrapped so a failure never reaches the turn); for a player character `onActionMessage` whispers the GM a one-click button (`bindBarrageButton`) and never fires by itself. `triggerHazardStrike` wraps `triggerTrap` for both the barrage and the routine's darts and starts the affliction named in the Strike's `attackEffects` through the reviewed table; the combat core's afflictions deps reach it by `setHazardAfflictionCore` (set in `module.mjs` from `dungeon-combat.mjs`'s `HAZARD_AFFLICTION_CORE`), so it never imports `dungeon-combat.mjs`. `combat-leaves.mjs` skips hazard combatants in the side check and the opponent list, and `trap-combat.mjs` / `hazard-reaction-runtime.mjs` call the join and leave helpers. #3682 adds `hazard-immunity.mjs` (a leaf: imports only `effect-trait-immunity.mjs`'s row reader, never `dungeon-combat.mjs`; imported by `hazard-reaction-runtime.mjs`, `hazard-reactions.mjs` and `hazard-routine-save.mjs`): `immuneToAny` reads a creature's immunity rows (type and exceptions) against a reviewed `immuneBy` list, so a creature immune to auditory is unaffected by the Prelude and one immune to auditory or mental by the routine, and an unreadable row never exempts it; `preludeRollOptions` gives the Prelude's Will save the item's traits as roll options. #3450 adds `forced-actions.mjs` (a leaf: imports `clear-flag.mjs`, `troop-segments.mjs` and `condition-uuid.mjs`, never `dungeon-combat.mjs`; imported by `hazard-routine-save.mjs`, `hazard-reaction-runtime.mjs`, `module.mjs` and, for one read, `dungeon-combat.mjs`): the per-creature `forcedActions` record (the Dance of Death's dancing count), the Off-Guard effect the Prelude grants, and `spendDancingActions`, which an AI creature plays at the start of its turn as half-speed Strides (the combat core's `stepToward`, the nearest opponent, the turn-state read and write and `markReactionUsed` arrive through `setForcedActionsCore`, called once from `module.mjs`; a player character gets a card instead). `module.mjs`'s `updateCombat` turn-start chain awaits `startTurnDancing` before the AI turn is played, and `playHeuristicTurn` plans with the actions `dancingActionsUsed` says are left. `hazard-reactions.mjs` gains the `approachesWithin` trigger and the `forcedActions` resolve kind (`hazard-reaction-runtime.mjs`'s `handleHazardApproach`, from `module.mjs`'s `updateToken` hook, runs the Prelude save), `hazard-routine-save.mjs` a `count` degree field plus the step's `hearing` and `overload` (a count above `actionsAvailable` takes the routine's damage), and `trap-combat.mjs` an `onHazardDisabled` hook that releases the dancers (the record also clears when the hazard is destroyed and at combat end). #3452 adds `hazard-reset.mjs` (a leaf: imports `heal-args.mjs` and `npc-prose-table.mjs`, never `hazard-turn.mjs` or `dungeon-combat.mjs`; imported by `hazard-turn.mjs`, `hazard-routine-save.mjs`, `hazard-reaction-runtime.mjs` and `hazard-damage-seam.mjs`): the `heal` routine step's validator and heal (Self-Repair, through `healApplyArgs`), the immunity (#3700: `addHazardImmunity` turns on the prison's own Energy Immunity roll-option toggle `energy-immunity-<type>` through pf2e's `toggleRollOption` and reads it back, resolving `{ ok, reason }`; an effect item cannot do it, because the prison's own custom Immunity makes it immune to effects and pf2e drops the item silently) and `resetHazard`, which turns the toggles back off, sweeps module immunity effects older builds left, and removes the hazard's combatant through the `leaveHazard` it is handed (so the leaf does not import `hazard-turn.mjs`, which imports it). `hazard-turn.mjs` runs a `heal` step as its own branch of `runRoutine` (a reset at maximum Hit Points ends the routine and removes the combatant after the turn has ended), skips a step flagged `requiresBelowMax` at maximum, and gains the `hazardEmanation` target; `hazard-routine-save.mjs` gains the `typeRoll` (a 1d4 mapped to a damage type, rolled and shown on the card) and `ability` (a pin on the hazard's own action item, whose text supplies the `area-damage` option through `areaDamageOptionsFor`) fields. `hazard-damage-seam.mjs` (a leaf: imports `hazard-reset.mjs`) is the one forward from `reaction-intercept.mjs`'s `afterDamageApplied`, after the damage has landed: it reads the energy types and amount from the `applyDamage` args' DamageRoll and hands them to the handler `hazard-reaction-runtime.mjs`'s `installHazardReactions` registers, so the wrapper never imports the trap modules. `hazard-reactions.mjs` gains the `takesDamage` trigger and the `lockdown` and `energyImmunity` resolve kinds (`onHazardDamaged` in the runtime; `setHazardReactionCore`, called once from `module.mjs`, hands it the save core and `markReactionUsed`). #3451 adds `hazard-parts.mjs` (imports `hazard-area.mjs`, which gains `roomTileOf`, and `hazard-routine-move.mjs`; `hazard-turn.mjs` imports it): several tokens of one hazard actor in the anchor's module room are the hazard's parts (`bindParts`, whole-or-nothing on the row's `parts.count`, anchor first then by token id), `isPartLive` reads a part's own token actor's Hit Points and the `hazardPartDisabled` token flag, and `runPerPart` runs a `perPart` step's nested `move` and `trigger` steps once per live part from that part's own token (Strike variant 0 then 1 per part, passed to `triggerTrap` as `deps.variant`). `hazard-turn.mjs` runs it as its own `perPart` branch of `runRoutine` and gains the `nearestAdjacentCreature` target. #3581 adds `hazard-part-state.mjs` (a leaf: it imports nothing; imported by `hazard-parts.mjs` and `hazard-turn.mjs`): the per-part token flag `hazardPartState` { extraDice, targetId, home } and the anchor's `hazardTargetSet`, the pure `growState`, `rebuildPart` (a cloud at 0 Hit Points is rebuilt, not lost: the row's `parts.lostWhen: "disabled"` makes `isPartLive` ignore 0 Hit Points), `designateTargets` and `isFarAway` (a target 1 mile away or defeated is replaced), and `setObjectsDice`, which selects the pack's own `objects-damage` roll option on the cloud's token actor (`toggleRollOption`) and reads it back before the Strike (a failed set is a GM card and the cloud does nothing). `runPerPart` dispatches the `rebuild` and `grow` steps and keeps one `setFlag` per part per turn; `hazard-turn.mjs` gains the `designated` target (within 5 ft after the move), `joinHazard` writes the target set and each part's initial state, and an empty set hands over to the #3452 reset. #3449 adds `hazard-cast.mjs` (a leaf: imports only `npc-cast-with-ability.mjs`'s `temporaryEntrySource` and `temporarySpellSource`; imported by `hazard-routine-cast.mjs`, never `dungeon-combat.mjs`): a hazard actor cannot host a spellcasting entry (pf2e's hazard allows only action and melee items), so `buildProxyCaster` builds an UNPERSISTED npc actor in memory carrying one temporary arcane entry that holds the spell at the given rank, with the spell DC and attack forced to the hazard's numbers, `proxyNumbers` reads back the DC and attack the resolvers will see, and `withProxyCaster` always discards it, also on a throw. #3449 also adds `hazard-routine-cast.mjs` (imports `hazard-cast.mjs`; imported by `hazard-turn.mjs` and `hazard-turn-runtime.mjs`, never `dungeon-combat.mjs`): a routine step `{ action: "castSpell", table: "d6", faces, rank, dc, attack, rangeFeet, tradition }` (the Wheel of Misery) is validated with its row (`validateCastStep`: six distinct faces 1-6) and run by `runCastStep`, which finds the nearest creature by token-footprint gap (`nearestCreature`; none within the range keeps the routine a GM card with no roll), rolls the 1d6 (`rollD6Roll`, posted to chat with the segment) and casts that face's spell through the proxy caster at the nearest creature; a `line` face (Lightning Bolt) targets the creatures a 100-foot line through the nearest creature touches, an `area` face (Caustic Blast) a burst on it, both through the combat core's `castAreaSpellAndApplySaves`, which reaches the runtime as `castCore` (`setHazardCastCore`, set once from `module.mjs`, so no hazard file imports `dungeon-combat.mjs`); a `degreeSpell` face (#3685: Sleep, Paralyze, Blindness, Enfeeble apply conditions with per-degree durations that no exported area resolver applies) is cast by `castSpellDegreeRow` of `spell-degree-cast.mjs` inside the same proxy, from the spell's reviewed row (a missing row, a spell text that changed since its review, or a face whose save or area disagrees with the row keeps the routine a GM card with the plain-words reason), and a `gmCard` face shows the roll and the segment and leaves the cast to the GM; a proxy that does not read exactly the step's DC and attack casts nothing (`castStepsUnwired` keeps a row with no cast core, roller or, for a degree face, spell-degree core a GM card). #3685 adds `spell-degree-cast.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash`, `npc-save-overrides-table.mjs`'s `degreeRowProblems` (the one degree validator, reused), `hazard-routine-save.mjs`'s `routineItemFor`, `troop-segments.mjs`'s `createCopiesOnEachSegment` and `troopCondition` (#3799) and the leaf `module-roll-marker.mjs`; imported by `hazard-routine-cast.mjs` and `module.mjs`, never `dungeon-combat.mjs`): the reviewed table `data/spell-degree-rows.json` (schema `data/schema/spell-degree-rows.schema.json`; one row per spell pinned to the pack text by `descriptionHash`, a changed text disables its row, the degree rows in the vocabulary `applyNpcAbilityDegree` applies) with `validateSpellDegreeTable`, `loadSpellDegreeTable` (at `ready`), `lookupSpellDegreeRow`, and `castSpellDegreeRow`, which casts the proxy's spell, rolls each target's own save and applies that target's degree through the combat core's `SPELL_DEGREE_CORE` (`castSpellEntry`, `rollSaveWithReactions`, `applyDegree`, `getImmunityUntil`; one frozen line of `dungeon-combat.mjs`, handed to the runtime by `module.mjs` as `castCore.spellDegreeCore`), attributing the degree to the real hazard combatant and a per-spell stand-in item whose id keys the temporary-immunity window. #3799: a degree row may carry `turnEndSave: { stat, reduceRounds }` (checked by `spellDegreeEntryProblems` itself, the shared degree validator is not widened; Paralyze's critical failure): after `applyDegree`, `writeTurnEndRecord` creates one effect on the target (every segment of a troop) holding a `turnEndSave` ongoing record with `turnEndReduceSeconds` (the caster's spell DC at cast time, the real hazard combatant as source, the granted condition ids), and `ongoing-schedule.mjs`'s `resolveTurnEndSave` gains a branch for a record with that field: at the end of the carrier's turn a success shortens `expiresAt` and the `npcAbilityExpiry` entries by it (one `setFlag` of the array), a critical success ends the effect, a failure changes nothing, a player character is whispered; records without the field are unchanged. #3683 adds `hazard-activity.mjs` (a leaf: imports nothing; imported by `hazard-reaction-runtime.mjs` and `hazard-turn.mjs`, never `dungeon-combat.mjs`): the hazard actor's `hazardActiveAt` stamp (world seconds, written when the Prelude fires and each time a routine runs for a hazard with an `approachesWithin` entry) and the pack's hour of retuning, applied lazily: `handleHazardApproach` calls `resetIfQuiet` before the latch check, and after 3600 s of quiet (or latches with no stamp, an old world) the entry's `approach` and `initiative` latch keys are written back as `false` (a flag write merges objects, so a key left out would survive) and the stamp restarts; inside the hour a re-approach never preludes twice. Every recorded approach latch, including a Deafened or immune one, is stamped if there is no stamp (`stampIfMissing`, never moved), so a latch with no stamp at all means an old world. #3452 adds `hazard-reset.mjs` (a leaf: imports `heal-args.mjs` and `npc-prose-table.mjs`, never `hazard-turn.mjs` or `dungeon-combat.mjs`; imported by `hazard-turn.mjs`, `hazard-routine-save.mjs`, `hazard-reaction-runtime.mjs` and `hazard-damage-seam.mjs`): the `heal` routine step's validator and heal (Self-Repair, through `healApplyArgs`), the immunity (#3700: `addHazardImmunity` turns on the prison's own Energy Immunity roll-option toggle `energy-immunity-<type>` through pf2e's `toggleRollOption` and reads it back, resolving `{ ok, reason }`; an effect item cannot do it, because the prison's own custom Immunity makes it immune to effects and pf2e drops the item silently) and `resetHazard`, which turns the toggles back off, sweeps module immunity effects older builds left, and removes the hazard's combatant through the `leaveHazard` it is handed (so the leaf does not import `hazard-turn.mjs`, which imports it). `hazard-turn.mjs` runs a `heal` step as its own branch of `runRoutine` (a reset at maximum Hit Points ends the routine and removes the combatant after the turn has ended), skips a step flagged `requiresBelowMax` at maximum, and gains the `hazardEmanation` target; `hazard-routine-save.mjs` gains the `typeRoll` (a 1d4 mapped to a damage type, rolled and shown on the card) and `ability` (a pin on the hazard's own action item, whose text supplies the `area-damage` option through `areaDamageOptionsFor`) fields. `hazard-damage-seam.mjs` (a leaf: imports `hazard-reset.mjs`) is the one forward from `reaction-intercept.mjs`'s `afterDamageApplied`, after the damage has landed: it reads the energy types and amount from the `applyDamage` args' DamageRoll and hands them to the handler `hazard-reaction-runtime.mjs`'s `installHazardReactions` registers, so the wrapper never imports the trap modules. `hazard-reactions.mjs` gains the `takesDamage` trigger and the `lockdown` and `energyImmunity` resolve kinds (`onHazardDamaged` in the runtime; `setHazardReactionCore`, called once from `module.mjs`, hands it the save core and `markReactionUsed`). #3451 adds `hazard-parts.mjs` (imports `hazard-area.mjs`, which gains `roomTileOf`, and `hazard-routine-move.mjs`; `hazard-turn.mjs` imports it): several tokens of one hazard actor in the anchor's module room are the hazard's parts (`bindParts`, whole-or-nothing on the row's `parts.count`, anchor first then by token id), `isPartLive` reads a part's own token actor's Hit Points and the `hazardPartDisabled` token flag, and `runPerPart` runs a `perPart` step's nested `move` and `trigger` steps once per live part from that part's own token (Strike variant 0 then 1 per part, passed to `triggerTrap` as `deps.variant`). `hazard-turn.mjs` runs it as its own `perPart` branch of `runRoutine` and gains the `nearestAdjacentCreature` target. #3581 adds `hazard-part-state.mjs` (a leaf: it imports nothing; imported by `hazard-parts.mjs` and `hazard-turn.mjs`): the per-part token flag `hazardPartState` { extraDice, targetId, home } and the anchor's `hazardTargetSet`, the pure `growState`, `rebuildPart` (a cloud at 0 Hit Points is rebuilt, not lost: the row's `parts.lostWhen: "disabled"` makes `isPartLive` ignore 0 Hit Points), `designateTargets` and `isFarAway` (a target 1 mile away or defeated is replaced), and `setObjectsDice`, which selects the pack's own `objects-damage` roll option on the cloud's token actor (`toggleRollOption`) and reads it back before the Strike (a failed set is a GM card and the cloud does nothing). `runPerPart` dispatches the `rebuild` and `grow` steps and keeps one `setFlag` per part per turn; `hazard-turn.mjs` gains the `designated` target (within 5 ft after the move), `joinHazard` writes the target set and each part's initial state, and an empty set hands over to the #3452 reset. #3449 adds `hazard-cast.mjs` (a leaf: imports only `npc-cast-with-ability.mjs`'s `temporaryEntrySource` and `temporarySpellSource`; imported by `hazard-routine-cast.mjs`, never `dungeon-combat.mjs`): a hazard actor cannot host a spellcasting entry (pf2e's hazard allows only action and melee items), so `buildProxyCaster` builds an UNPERSISTED npc actor in memory carrying one temporary arcane entry that holds the spell at the given rank, with the spell DC and attack forced to the hazard's numbers, `proxyNumbers` reads back the DC and attack the resolvers will see, and `withProxyCaster` always discards it, also on a throw. #3449 also adds `hazard-routine-cast.mjs` (imports `hazard-cast.mjs`; imported by `hazard-turn.mjs` and `hazard-turn-runtime.mjs`, never `dungeon-combat.mjs`): a routine step `{ action: "castSpell", table: "d6", faces, rank, dc, attack, rangeFeet, tradition }` (the Wheel of Misery) is validated with its row (`validateCastStep`: six distinct faces 1-6) and run by `runCastStep`, which finds the nearest creature by token-footprint gap (`nearestCreature`; none within the range keeps the routine a GM card with no roll), rolls the 1d6 (`rollD6Roll`, posted to chat with the segment) and casts that face's spell through the proxy caster at the nearest creature; a `line` face (Lightning Bolt) targets the creatures a 100-foot line through the nearest creature touches, an `area` face (Caustic Blast) a burst on it, both through the combat core's `castAreaSpellAndApplySaves`, which reaches the runtime as `castCore` (`setHazardCastCore`, set once from `module.mjs`, so no hazard file imports `dungeon-combat.mjs`); a `degreeSpell` face (#3685: Sleep, Paralyze, Blindness, Enfeeble apply conditions with per-degree durations that no exported area resolver applies) is cast by `castSpellDegreeRow` of `spell-degree-cast.mjs` inside the same proxy, from the spell's reviewed row (a missing row, a spell text that changed since its review, or a face whose save or area disagrees with the row keeps the routine a GM card with the plain-words reason), and a `gmCard` face shows the roll and the segment and leaves the cast to the GM; a proxy that does not read exactly the step's DC and attack casts nothing (`castStepsUnwired` keeps a row with no cast core, roller or, for a degree face, spell-degree core a GM card). #3685 adds `spell-degree-cast.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash`, `npc-save-overrides-table.mjs`'s `degreeRowProblems` (the one degree validator, reused), `hazard-routine-save.mjs`'s `routineItemFor`, `troop-segments.mjs`'s `createCopiesOnEachSegment` (#3799) and the leaf `module-roll-marker.mjs`; imported by `hazard-routine-cast.mjs` and `module.mjs`, never `dungeon-combat.mjs`): the reviewed table `data/spell-degree-rows.json` (schema `data/schema/spell-degree-rows.schema.json`; one row per spell pinned to the pack text by `descriptionHash`, a changed text disables its row, the degree rows in the vocabulary `applyNpcAbilityDegree` applies) with `validateSpellDegreeTable`, `loadSpellDegreeTable` (at `ready`), `lookupSpellDegreeRow`, and `castSpellDegreeRow`, which casts the proxy's spell, rolls each target's own save and applies that target's degree through the combat core's `SPELL_DEGREE_CORE` (`castSpellEntry`, `rollSaveWithReactions`, `applyDegree`, `getImmunityUntil`; one frozen line of `dungeon-combat.mjs`, handed to the runtime by `module.mjs` as `castCore.spellDegreeCore`), attributing the degree to the real hazard combatant and a per-spell stand-in item whose id keys the temporary-immunity window. #3708 adds the leaf `hazard-trigger-diagnosis.mjs` (imports `hazard-reactions.mjs`, `hazard-area.mjs` and `hazard-turn.mjs`'s `isHazardCombatant`; imported by `hazard-action-trigger.mjs` only; no cycle): the pure `whyBarrageSkipped` names a joined gallery's real setup problem (no token, disabled, destroyed, renamed, no module room) and `reportSkips` whispers each once per session per cause. `fireActionFinished` and `onActionMessage` call it after the `isGM` gate and the performed-action check; it never changes what `barrageSources` returns or what fires, and the changed-text case keeps its own drift whisper. #3688 adds the leaf `hazard-part-placement.mjs` (`placeHazardParts`, `missingPartCount`, `roomRectOf`, `siblingPartCombatant`, `partCountReason`; imports `placement.mjs`, `hazard-area.mjs`, `hazard-parts.mjs`, `hazard-part-state.mjs`, never the combat core): a parts hazard's full set of part tokens is created from the anchor's own world actor in its module room; `populateSlotTrap` (`dungeon-scene.mjs`, which now imports `routineFor` from `hazard-turn.mjs`) calls it at generation and `joinHazard` tops a short set up before the hazard joins and returns `already` for a sibling part token, so a hazard is one combatant. #3689 adds the leaf `hazard-part-hud.mjs` (`handlePartDisableHud`, `togglePartDisabled`, `partHudTitle`; imports `hazard-turn.mjs`, `hazard-parts.mjs` and `hazard-part-placement.mjs`, never the combat core), registered once in `module.mjs` on `renderTokenHUD`: a GM-only button on a part token of a parts hazard flips the `hazardPartDisabled` token flag and whispers the live-part count; it rolls nothing. #3900 adds `cast-debuff-degree-route.mjs` (imports only `spell-degree-cast.mjs`; imported by `dungeon-combat.mjs`, which hands it `SPELL_DEGREE_CORE` at call time, so the file never imports `dungeon-combat.mjs`, #2388): `castDebuffViaDegreeRow` is the one early return of `castDebuffSpellAndApplyCondition`, the NPC caster's single-target condition spell. A spell with a reviewed single-creature row whose save is the candidate's (Paralyze, Enfeeble) is cast through `castSpellDegreeRow` with the NPC combatant as the source and the target token in `castOptions` (the new `opts.castOptions` of that cast), so its reviewed durations and Paralyze's turn-end record apply; a spell with no row, a burst row, another save, a changed text or a table not yet loaded returns `{ handled: false }` and the legacy `parseConditionsByOutcome` path runs unchanged. #3924 adds 18 reviewed single-target rows to the same table (Mind Games, Magical Fetters, Confusion and the rest: each degree's modelled conditions, a `-10` `all-speeds` Speed penalty, Confusion's and Dominate's `turnEndSave`, and a per-degree `gmNote` for the rider the module does not model, whispered once per target) and adds the leaf `spell-never-offered.mjs` (imports only `npc-prose-table.mjs`'s `descriptionHash`; imported by `combat-primitives.mjs` and `module.mjs`, never `dungeon-combat.mjs`): the reviewed record `data/spell-never-offered.json` (schema `data/schema/spell-never-offered.schema.json`; rows pinned to the pack text by `descriptionHash`) is loaded once on `ready` by `loadSpellNeverOffered` into a module-level cache, like the fire table, and `isDebuffSpellInScope` (still one parameter) returns false first for a spell on it, so `dungeon-combat.mjs`'s `.filter(isDebuffSpellInScope)` never offers it and no slot is spent; a changed pack text reopens the spell, and an unloaded or unreadable table leaves the scope check unchanged. `tests/fixtures/debuff-spell-review.json` and `tests/debuff-spell-review.test.mjs` hold the ratchet over every in-scope pack spell (parses, row or never offered). #4228 adds `hazard-hp.mjs` (no imports): `hazardHasNoHp` (a hazard with 0 maximum HP, e.g. Blood Drain) and `clearHazardDefeated`; `combat-npc-abilities.mjs` (`autoDefeatZeroHpNpcs`) and `combat-death-and-movement.mjs` (`applyDefeatIfReducedToZero`) never defeat such a hazard, and `hazard-turn.mjs` clears a leftover dead status when it joins.

#3958 adds the leaf `battle-form-spells.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash`, `battle-form.mjs` (`inBattleForm`, `hugeFootprintFits`), `feat-effect-choices.mjs` (`applyChoice`, `weaponAverageDamage`) and `agent-candidates.mjs`'s slot/use readiness checks; imported by `module.mjs` (the loader) and `dungeon-combat.mjs` (the offer closure and the executor), never importing `dungeon-combat.mjs`; `agent-candidates.mjs` does NOT import it, `battle-form.mjs` already reaches that file, so the offer reaches `buildCandidateList` as an injected `battleFormOffer` closure): the reviewed table `data/battle-form-spells.json` (schema `data/schema/battle-form-spells.schema.json`) of the battle-form spells (Animal Form ... Primal Herd) the AI casts on itself, loaded once on `ready` by `loadBattleFormSpells` into a module-level cache and read through `findBattleFormRow` (name AND `descriptionHash`, so a changed pack text drops only its own row). A row is for an AI-controlled character-type actor only (pf2e's BattleForm rule element runs on characters), carries its spell-effect uuids explicitly and, per form, the speeds, whether the form has a land speed (`usable`) and the per-rank size and Strikes, all computed from the pack effect rules. The ratchet `tests/fixtures/battle-form-spells-review.json` lists every pack spell that says "battle form" as a row or as never offered with its reason (that record lives only there, not in `spell-never-offered.json`). The offer (`battleFormOfferFor`, Task 3) hands `buildCandidateList` a closure that is called with the candidates it has built: the one `castBattleForm` candidate per ready spell is offered only to a character-type actor, only outside a battle form, only with 2 actions left, only when no cast candidate (`READY_SPELL_CANDIDATE_TYPES`) is on the list and only when the best usable form that fits the token's space (Large 2x2, Huge 3x3, from the size bracket at the cast rank) beats the actor's own best Strike. `executeBattleFormSpell` casts the spell on its caster through the injected `BATTLE_FORM_SPELL_CORE` (`castSpellEntry`, `fromUuid`, `user`) and creates the chosen effect on the caster's own actor with the ChoiceSet pick baked in and `system.level.value` set to the cast rank; `dungeon-combat.mjs` carries the import, the core, one dispatch line and the one `battleFormOffer` argument.

#4013 adds the leaf `npc-battle-form.mjs` (imports `battle-form.mjs` (`inBattleForm`, `hugeFootprintFits`, `squaresOfSize`), `form-strikes.mjs` (`formSpeedRules`, `actorSpeedsOf`) and `form-state.mjs` (`currentForm`, `enterForm`); `save-outcome-effects.mjs` is loaded on first use, not imported; imported by `battle-form-spells.mjs` only, never importing `dungeon-combat.mjs`): pf2e's BattleForm rule runs on characters only, so an NPC that casts a battle-form spell takes the form through plain rule elements and the module's own form record. `battleFormRecord` turns a #3958 table form and tier into `CreatureSize`, `TempHP`, an AC `FlatModifier`, `formSpeedRules`, one `Strike` rule per form attack and the pack effect's senses, resistances and weaknesses, plus a `replacesStrikes: "all"` record that hides the NPC's own Strikes and restricts spells; `applyNpcBattleForm` creates the timed effect, records the form and grows the token for a Large or Huge form. `battle-form-spells.mjs` lets an NPC through its two character-only gates (`formOfferRefusal`, `executeBattleFormSpell`) and reads the NPC's own best Strike from its melee items. The ratchet `tests/fixtures/npc-battle-form-review.json` records the translator's output per table row.

#2288 adds `gunslinger-ally-reactions.mjs` (never imports `dungeon-combat.mjs`, #2388; the core hands it `rollAndApplyStrikeAtVariant` once through `installAllyReactions`; it imports `npc-reactions.mjs`, `firearm-state.mjs`, `cover-calc.mjs`, `stealth-detection.mjs` and the leaves `combat-primitives.mjs`, `combat-leaves.mjs`, `combat-leaves-2.mjs` and `combat-leaves-3.mjs`, none of which import it), the Gunslinger's Instant Return, Fake Out and Redirecting Shot. The module's Strike functions call two seams in it, one line each in `rollAndApplyStrike` and `rollAndApplyStrikeAtVariant`: `preAttackAssist` before the attack roll (Fake Out rolls to Aid and returns a circumstance modifier for `variant.roll`) and `applyAllyAssistReactions` after `applyOtherTriggeredReactions` (Instant Return loads the foe's round and Strikes back; Redirecting Shot discharges the weapon and re-resolves the ally's miss with the Gunslinger's d20). `recordFakeOutDamage` runs from `finishDamageBy` for Fake Out's damage memory. `npc-reactions.mjs` gains three pinned rows (`instant-return`, `fake-out`, `redirecting-shot`) and the triggers `targetedByAttackMiss`, `allyAttackIncoming` and `allyMissedRanged`.

#2213 adds `diabolic-impalement.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands it `actionItemSlug`, `featGatingTraits`, `rollSkillAgainstDc`, `getAgentTurnState`, `applyBasicSaveDamage` and `whisperGmContent` in the frozen `DIABOLIC_IMPALEMENT_CORE`; it imports `maneuver-feat-modifiers.mjs` (`maneuverMapPenalty`, the multiple attack penalty the Athletics check and the later MAP count take, since the action has the attack trait), `npc-carry.mjs` (the `athleticsCheck` row, `carryEntries`, `loadCarryTable`) and `dungeon-strike-riders.mjs` (`currentGrabTargets`, `carrierHasImpaled`, `convertToImpaled`)), the Diabolic Archdragon's Diabolic Impalement. `diabolicImpalementEntries` serves the offer (one npcSelf entry per creature Grabbed or Restrained in a claw, called from `computeNpcSelfEntries` beside Swallow Whole), `executeDiabolicImpalement` rolls Athletics against the Fortitude DC, deals the row's damage through `applyBasicSaveDamage` and converts the grab in place with `convertToImpaled` (dispatched from `executeNpcSelfCandidate`), and `applyImpaleTurnEnd` deals the end-of-turn spirit damage once per turn end (the `impaleTurnEnd` stamp), called from `runProximityTurnReactions`. `recordGrab`'s single-creature rule now keeps an impaled record.

#2277 adds `ostentatious-reload.mjs` and `dropped-weapon.mjs` (neither imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands `ostentatious-reload.mjs` its collaborator in the frozen `OSTENTATIOUS_RELOAD_CORE`), the Gunslinger's Ostentatious Reload and the loot token a dropped firearm becomes. `ostentatious-reload.mjs` imports `firearm-state.mjs` (`ostentatiousPair`, the weapon readers), `combat-primitives.mjs` (`rollSkillAgainstDc`, `reloadsWithOneInteract`), `skill-challenge-mechanics.mjs` (`easyDcForLevel`) and `dropped-weapon.mjs`; `ostentatiousOffer` and `ostentatiousSummary` serve the offer (called from `combat-leaves-4.mjs`'s Gunslinger vocabulary, one target-less entry carrying both weapons) and `executeOstentatiousReload` rolls Performance against the easy DC, reloads through the core's `reloadOneInteract` and drops through `dropWeaponsAt` (dispatched from `executeGunslingerFeat` before the target is read, since the feat has none). `dropped-weapon.mjs` imports `firearm-state.mjs`, `module-actor-folder.mjs` and `scene-level.mjs`: `dropPlan` picks the reloads and drops per degree, `buildDroppedWeaponActorData` and `droppedTokenSource` build the loot actor and token (the weapon's own image; the pattern of `room-feature-tokens.mjs`), `dropWeaponsAt` creates the actor and token, moves the weapon and round onto it and rolls back on a failure, and the pick-up half (`pickUpEntries`, `executePickUpDroppedWeapon`) is `agent-candidates.mjs`'s `droppedWeaponEntries` / `pickUpDroppedWeapon` feat kind, wired from `dungeon-combat.mjs`. `corpse-cleanup.mjs` imports `isDroppedWeaponToken` so an emptied dropped-weapon token is removed like an emptied corpse; the run-end `sweepLooseNpcActors` removes a never-recovered one. #3164 adds `reload-composition-feats.mjs` (Clear a Path, Raconteur's Reload and Spinning Crush; it never imports `dungeon-combat.mjs` or the combat leaves, #2388, and the core hands it its collaborators in the frozen `RELOAD_COMPOSITION_CORE`): it imports `firearm-state.mjs` (the weapon readers), `combat-primitives.mjs` (`reloadsWithOneInteract`, `sizeOkForManeuver`) and `area-damage-option.mjs`; `reloadCompositionOffers` serves the offers (called from `combat-leaves-4.mjs`'s Gunslinger vocabulary) and `executeReloadCompositionFeat` composes the reload with the core's Shove and Demoralize checks, or fires the round and rolls the shared damage and saves for Spinning Crush (dispatched from `executeGunslingerFeat`). #3165 adds `spellstrike-recharge-feats.mjs` (Running Recharge, Recharging Flurry, Spell Crash and the Sword-Light emanation; it never imports `dungeon-combat.mjs` or the combat leaves, #2388, and the core hands it its collaborators in the frozen `RECHARGE_FEAT_CORE`): it imports `prose-zones.mjs` (the cone geometry), `combat-primitives.mjs` (`tokenCenter`), `spellstrike.mjs` (`spellFirstDamageType`) and `area-damage-option.mjs`; `rechargeFeatOffers` serves the offers (called from `combat-leaves-4.mjs`'s Spellstrike vocabulary), `executeRechargeFeat` is dispatched from `executeSpellstrikeSupport` and `applySwordLightEmanation` from `executeSpellstrike`.

#2281 adds `called-shot.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands it its collaborators in the frozen `CALLED_SHOT_CORE`; it imports `firearm-state.mjs` (the pure `scoreCalledShotPart`/`calledShotParts`, `isHeadless`, the weapon readers), `form-strikes.mjs` (`actorSpeedsOf`, the fly Speed), `condition-uuid.mjs` and `stunning-blows.mjs` (`totalHitPoints`)), the Gunslinger's Called Shot. `calledShotWeapons`, `calledShotPartFor` and `calledShotSummary` serve the offer (called from `combat-leaves-4.mjs`'s Gunslinger vocabulary, one entry per foe at its scored part); `executeCalledShot` makes one Strike through `rollAndApplyStrikeAtVariant` and, when the hit took hit points off the target, creates the hand-built effect items from `calledShotEffectSources` on the target (arms Enfeebled, head Stupefied, legs a Speed penalty, plus the minute-long second effect on a critical hit; mirroring the pack's `Effect: Called Shot` values, which carry interactive choices and no wings) or, for wings, lowers a flying target's token elevation through `lowerFlyingTarget` (dispatched from `executeGunslingerFeat`).

#2284 adds `siegebreaker.mjs` (never imports `dungeon-combat.mjs`, #2388; the core hands it its collaborators in the frozen `SIEGEBREAKER_CORE`; it imports `firearm-state.mjs` (the weapon readers), `combat-leaves.mjs`'s `setStrikeToggle` and `condition-uuid.mjs`), the Gunslinger's Siegebreaker and Blast Tackle. `siegebreakerWeapons`, `landSpeedFeet` and the two summaries serve the offer (`combat-leaves-4.mjs`'s Gunslinger vocabulary); `executeSiegebreaker` Strides, switches the item's own `siegebreaker-damage` roll option on around one Strike and creates the hand-built `Effect: Siegebreaker` on the Gunslinger, and `executeBlastTackle` runs the Athletics Grapple and, on a success, the Strike with the feat's own `blast-tackle` option, each option cleared in a `finally`.

#2251 adds `trick-shot.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands it its collaborators in the frozen `TRICK_SHOT_CORE`; it imports `firearm-state.mjs` (the weapon readers), `scene-marker.mjs` (`markerRegionsOf`, `markerSlugsOf`) and `skill-challenge-mechanics.mjs` (`easyDcForLevel`)), the Gunslinger's Trick Shot (Explosive Barrel). `trickShotWeapons`, `trickShotObjectsOf` and `trickShotSummary` serve the offer (called from `combat-leaves-4.mjs`'s Gunslinger vocabulary, one target-less entry per weapon and per barrel cover token or `explosive` Scene Marker Region in sight and range; the core's turn builder passes `trickShotObjects` in the vocabulary context); `executeTrickShot` rolls the system's own Strike variant against a fixed easy DC (dispatched from `executeGunslingerFeat` before the target is read, since the Strike is at an object), then on a success destroys the object and bursts 20 feet through the core's `rollSharedDamageAndSaves` with the class DC.

#2276 adds `paired-shots.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands it its collaborators in the frozen `PAIRED_SHOTS_CORE`; it imports `firearm-state.mjs` (`twinShotPair`, `maxRangeFeet`, `misfireRulePinned`) and `flurry-of-blows-logic.mjs`), the Gunslinger's Paired Shots. `pairedShotsPair` names the two held weapons, each one's own Strike and the shorter range (read by the vocabulary branch in `combat-leaves-4.mjs`, which imports it); `executePairedShots` makes two Strikes through `rollAndApplyStrikeAtVariant`, each by its own action at the turn's current penalty, holds each hit's damage (`onDamage`), applies one combined roll through `buildCombinedDamageRoll` (resistances and weaknesses once, precision once via `keepPrecisionOnce`/`choosePrecisionHit` in `flurry-of-blows-logic.mjs`) and counts as two attacks (dispatched from `executeGunslingerFeat`). `gunslinger-shot-feats.mjs`'s `shotFeatRequirements` also bypasses the closed-set Requirements parse for it.

#2283 adds `penetrating-fire.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands it its collaborators in the frozen `PENETRATING_FIRE_CORE`; it imports `firearm-state.mjs`, `cover-calc.mjs`, `npc-reactions.mjs` (`degreeOfSuccess`), `dungeon-critical-deck.mjs` (`naturalD20`), `npc-move-trailing.mjs` (`doubleOnCrit`) and `strike-damage.mjs`), the Gunslinger's Penetrating Fire. `firearm-state.mjs`'s `penetratingFirePairs` finds the (nearer, farther) foe pairs, with `lesserCoverFromNear` reading the cover input `coverInputFor` builds (the core hands the vocabulary a `coverInputFor` closure in the Gunslinger context); `executePenetratingFire` makes one Strike through `rollAndApplyStrikeAtVariant` at the nearer foe, compares that one attack roll with the farther foe's AC (plus the cover it keeps once the nearer foe's is ignored, `farCoverIgnoringNear`), applies the one damage roll the Strike made to each foe hit, and counts as two attacks (dispatched from `executeGunslingerFeat`).

#2285 adds `gunslinger-shot-feats.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; the core hands it its collaborators in the frozen `SHOT_FEAT_CORE`; it imports `firearm-state.mjs` and `condition-uuid.mjs`), the Gunslinger's Smoke Curtain and Alchemical Shot: `shotFeatWeapons` and `shotFeatSummary` for the offer (called from `combat-leaves-4.mjs`'s Gunslinger vocabulary), and `executeShotFeat` for the pick (dispatched from `executeGunslingerFeat`). Smoke Curtain creates a `prose-zones.mjs` zone carrying an inline Concealed effect (`effect.source`, new beside `effect.uuid`); Alchemical Shot consumes the bomb `firearm-state.mjs`'s `alchemicalBombOf` finds and applies persistent damage through `applyDamage`. Both misfire through `applyMisfire`, so a misfire still offers Instant Backup.

#2096 adds `breath-multi-damage.mjs` (pure, imports nothing): `breathDamageRollFormula` builds the comma-joined typed-instance `DamageRoll` formula of a breath that deals more than one type (the Magma Dragons' Pyroclastic Breath). `agent-candidates.mjs`'s `parseBreathWeaponEffect` now returns the `damage` term list and accepts the save in either order; the core imports the helper for `castBreathWeaponAndApplyDamage`.

#2290 adds Instant Backup (Gunslinger class feat, reaction). `instant-backup.mjs` (never imports `dungeon-combat.mjs` or the combat leaves, #2388; imports `npc-reactions.mjs`'s `reactionItemsFor` and `firearm-state.mjs`'s `chooseBackupWeapon`, `handsHeldOf` and `handsOf`) holds `swapWeapons` (release the jammed firearm to the inventory, draw the backup) and `offerInstantBackup`. `combat-leaves.mjs`'s `applyMisfire` calls the offer after it sets the jam flag, so every misfire caller gets the reaction; because that leaf cannot import `resolveReactions` (`combat-leaves-3.mjs`), `dungeon-combat.mjs` hands the module `getReactionUsed`, `markReactionUsed` and `resolveReactions` once through `installInstantBackup`. `npc-reactions.mjs` gains the pinned `instant-backup` row (`misfired` trigger, `weaponSwap` kind, `characterDerived`).
#2734 adds `player-misfire-button.mjs` (imports `firearm-state.mjs`, `npc-reactions.mjs` and `instant-backup.mjs`'s `INSTANT_BACKUP_ID`, never `dungeon-combat.mjs` or the combat leaves): nothing watches a player's own Strike rolls, so applyMisfire never ran for a player Gunslinger. The leaf adds a "Firearm misfired" button (`renderChatMessageHTML`, registered through `safeRegister` from `module.mjs`) to a feat-holding character's firearm Strike card; the click calls the injected `applyMisfire` only (which offers Instant Backup itself, once). The click runs on the active GM client: a player's click sends the closed message `{ type: "player-misfire", messageId }` on the module socket (receiver registered at `ready` through `safeRegister`), the GM checks the sender owns the actor and runs the same click. `module.mjs` injects `applyMisfire`, `getReactionUsed` and the combat lookup.

#2317 adds `rocketing-strafe-pistol.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its collaborators in the frozen `PISTOL_CORE`; it imports `firearm-state.mjs`), the Rocketeer's Rocketing Strafe slide-pistol option. `npc-move-parse.mjs` leaves it on the same plan as `strideStrikes.pistolOption`; `computeNpcMoveEntries` appends `pistolMoveEntries` (a second move entry, `variant: "pistol"`, offered only with a loaded, working slide pistol and when the melee option cannot Strike two different creatures), `executeNpcMoveCandidate` runs it through `descriptorForCandidate` and `executeStrideStrikes` through the existing loop with `combat-leaves-2.mjs`'s `npcMoveStrikeActions(..., { ranged: true })`; `pistolStrafe` spends the one round when the roll does not.

#2159 adds `reposition-bonus-strides.mjs` (pure; imports nothing, so no cycle with the combat leaves, #2388), the `reposition` posture for a plain Stride-and-Strike that carries a `strikeDamageBonus` (Massive Rush). `combat-leaves-4.mjs`'s `planNpcMove` passes it the `planRepositionWalk` and `npcMoveStrikeFrom` collaborators and `computeNpcMoveEntries` takes its posture list from `bonusStridePostures`; `executeNpcMoveStrike` is unchanged (it already walks `planned.steps` and applies the bonus), and `describeNpcMove` words it.
#2231 adds `troop-segments.mjs` (Foundry-free rules plus hook handlers that take their dependencies as arguments; imports `npc-prose-table.mjs`'s `descriptionHash` for the pinned Troop Defenses fallback). It reads the pf2e system's own derived `hp.thresholds` for a `troop` NPC: `troopSegments`, a per-actor `troopHpCap` flag that holds healing at the threshold a troop dropped to (`preUpdateActor`), a GM note at 0 HP (`updateActor`), a GM note when a player Demoralizes a troop (`createChatMessage`), and `dropTroopImmune`, which `dungeon-combat.mjs`'s `buildPendingAgentTurn` applies to the AI's assembled candidate list so Demoralize and single-target non-damaging spells are never offered against a troop. `module.mjs` registers the three hooks. #2530 adds `troopTokens`/`segmentViews`/`segmentLabel`/`damageActorOf` here (a segment view is a Proxy over the combatant answering `token`, `actor` and `segmentTokenId` for one segment) and `troop-cover.mjs` (pure; picks the segment pair giving the attacker the least cover, `COVER_PICK`). `combat-leaves-2.mjs`'s `creaturesInEmanation`/`creaturesInShapeAt` measure from every segment of a troop and return one view per caught segment, `combat-leaves-3.mjs`'s `coverInputFor` uses `troop-cover.mjs`, and `dungeon-combat.mjs`'s area executors label each result with its segment. #3047/#3445 add `troopSegmentActors` (the combatant's own actor, then the pf2e NPC's `otherSegments` actors, which is the only way to reach the other segments because live `combatant.tokens` holds one entry), `createOnEachSegment`/`createCopiesOnEachSegment` and `deleteOnEachSegment`: a module-made effect on a troop is created on, and removed from, every segment actor (an attack reads the segment it hits). `save-outcome-effects.mjs` (`createTimedEffectFromRules`), `combat-leaves.mjs` (`applyBestiaryEffect`), `combat-leaves-2.mjs`, `combat-leaves-3.mjs` (the combat-end sweep too) and `combat-leaves-4.mjs` import them. #3479 extends that to the foe and victim effect creators: `deleteOnEachSegmentOf` (the same delete from an actor, for an item hook or a curse) and the creators for the grabbed victim's AC effect (`dungeon-combat.mjs`), Volcanic Purge and its removal (`combat-leaves-2.mjs`, `combat-leaves.mjs`), the Telepathic Ballad anthem (`npc-cast-with-ability-runtime.mjs`), the pack effect an ongoing ability grants (`npc-ongoing-execute.mjs`, removed by `ongoing-schedule.mjs` and `curse.mjs`), Called Shot (`called-shot.mjs`), Chaotic Spell's Speed effect (`chaotic-spell.mjs`), Dero Medicine's rider (`combat-leaves-3.mjs`) and the recipient mark (`combat-leaves.mjs`, `createNpcMarkEffect`, `removeMarksTargeting`); `called-shot.mjs`, `chaotic-spell.mjs`, `curse.mjs`, `ongoing-schedule.mjs`, `npc-ongoing-execute.mjs` and `npc-cast-with-ability-runtime.mjs` now import `troop-segments.mjs`. Since #3495 the module makes a troop ONE combatant (see below), but a combat built before that fix still has one combatant per flagged segment token, and those reach the same segment actors: the ally-recipient resolvers (`resolveAllyBuffTargets`, `resolveHearCommandTargets`) pass their list through `dedupeTroopCombatants` (one combatant per set of segment actors), and the ally-effect creators pass `skipPresent` to `createCopiesOnEachSegment`, which leaves an actor that already holds the same-named effect from the same origin alone (#3479 follow-up). #4190 adds `area-geometry-note.mjs` (imports `troop-segments.mjs` only; the measurement helpers are injected, so it imports no combat module): `describeAreaGeometry` and `cellLabel` turn an area a troop is on either side of (the finders' recorded measurements plus a re-measure of what was not caught) into GM-only note lines, and `geometryLines` is its never-throwing form. `combat-leaves-2.mjs` imports it for `areaGeometryNote`, which `combat-strike-executors.mjs` (`executeStrikeWithAreaSave`) and `combat-spell-executors.mjs` (`executePointAreaSave`) append to their `gmLines`; `creaturesInEmanation` and `creaturesInShapeAt` record the measurement on a non-enumerable `measures` Map (`measuresOf`). #4242 adds `describePlacement` and `summarisePlacement` to it: `computeAreaPlacements` (`combat-leaves.mjs`) records an optional per-placement `measure` (centre, radius, the inclusion `test`, per-token rows; a troop is tested per segment token by centre); `agent-candidates.mjs` (which now imports `area-geometry-note.mjs` for `summarisePlacement`) puts a `placementNote` (the chosen centre, up to 3 other centres, the chooser's rule `CHOOSER_WHY`) on the area candidate it picks, `npc-basic-burst-execute.mjs` does the same for a basic burst, and `recordAgentAction` (`combat-leaves-2.mjs`) renders it into the GM-only note of the AI action record. #4256 adds `area-inclusion.mjs` (no imports): `tokenInArea` tests every square of a token's footprint against a template shape (Player Core p. 428: a burst affects a creature when even one square of its space is within it); `computeAreaPlacements` and `computeConePlacements` (`combat-leaves.mjs`) and `templateAreaNote` (`guardian-defenses.mjs`) use it instead of the token's one centre point, and `measure.test` reports `"any square"`.

#3985 adds `united-companions.mjs` and `united-companion-hud.mjs` (never import `dungeon-combat.mjs`, #2388; the first imports `placement.mjs`, `mount.mjs` (`mountPartnerIds`), `clear-flag.mjs` and `npc-prose-table.mjs`'s `descriptionHash`, the second imports only `united-companions.mjs`): the We Are One pair record (actor flag `unitedCompanion {actorId, tokenId}` on both actors), `sharingSpace`, auto-pairing at combat start, and the companion's module-owned effect, pinned to `data/united-companion-we-are-one.json` (written by `tools/gen-we-are-one-pin.mjs`). Four importers, one line each: `combat-leaves.mjs` (`reportMoveOverlap`), `combat-leaves-2.mjs` (`hostileFootprints`, the carry blockers and the `withMarkedToggle` composition of `withWeAreOneToggle`) and `combat-leaves-3.mjs` (`otherCombatantFootprints`, `coverInputFor`'s `sharedWith`) drop a united partner from the occupancy checks beside `mountPartnerIds`; `cover-calc.mjs` reads the pure `sharedWith` key. `module.mjs` registers the hooks and the GM token-HUD button.

#4015 adds `unified-stance.mjs` (never imports `dungeon-combat.mjs`; imports `condition-uuid.mjs`, `stance-guard.mjs` (`isStanceEffect`, `stanceEntryOf`), `stance-requirements.mjs`, `mountain-stance.mjs` (`tokenDocOf`) and `united-companions.mjs`): Unified Stance's companion side, a module effect carrying the #1772 `restrictedQuickened` flag (Stride or Strike only) that `combat-leaves.mjs`'s `seedRestrictedExtraActions` already reads, created after the stance guard lets the stance stand and removed when the stance effect is deleted; `module.mjs` registers the two hook lines. `united-companions.mjs` gains `unitedCompanionOf(actor, scene, opts)` (the companion's token by recorded token id, with an edge-to-edge distance and a verdict, kept free of `combat-primitives.mjs` so the leaf stays out of the combat graph) and `stance-requirements.mjs` imports it for the new `unitedCompanionWithin` predicate; Unified Stance leaves `NOT_ENFORCEABLE_STANCES` (6 of the 45) for a hash-pinned row in `data/stance-requirements.json`.

#4113 makes a united minion companion (which has no combatant) reachable. `united-companions.mjs` gains `companionStandInFor(combat, token)` (the lord's combatant and the token stand-in `{ id, token, actor, name, isDefeated, tokenOnly }`, matched by the recorded `tokenId` both ways) and exports `standInOf`; `reaction-intercept.mjs` imports `companionStandInFor` so `moduleCombatFor` falls back to the lord's module combat with the stand-in as the target when no combatant holds the damaged token. The new leaf `command-companion.mjs` (imports `united-companions.mjs` and `unified-stance.mjs`, never a combat module; the primitives are injected) offers the lord's `commandCompanion` candidate: one lord action, then the companion's single Stride-or-Strike through `playMinionCommand` (now taking an `actions` option, default 2) and the stand-in. `agent-candidates.mjs` takes a `commandOffer` closure beside `shieldOffer`, `combat-agent-turn.mjs` builds it, `combat-agent-loop.mjs` dispatches it, and `form-state.mjs` and `agent-action-display.mjs` know the type.

#4089 adds the leaf `defend-our-union.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash` and `united-companions.mjs` (`unitedLordOf`, `unitedCompanionOf`); imported by `reaction-intercept.mjs` only, never importing a combat module: the Stride and Strike primitives are injected as `ALLY_REACTION_GRANT_CORE`, which `reaction-intercept.mjs` imports from `combat-death-and-movement.mjs`). The Beast Lord feat Defend Our Union is pinned by name and `descriptionHash` (`data/defend-our-union-pin.json`, written by `tools/gen-defend-our-union-pin.mjs`, loaded on first use). `interceptDamage` asks `defendOurUnionFor` after Shield Block and Energy Ward: the lord of the damaged united companion (found through the token, so a minion with no combatant works) Strides toward the attacker and Strikes at variant 0, and a successful Strike's reduction is `__allyProtection.reduction`, a fixed total kept apart from the `resistance` slot of the champion's Retributive Strike. #4159 adds the leaf `damage-reduction-allocation.mjs` (`allocateReduction`: imports nothing; imported by `combat-leaves.mjs` only, never `dungeon-combat.mjs`, #2388), which splits that total over the hit's per-type amounts (`damageAmountsOf`), largest first, so `allyResistanceEffectSource` writes one typed `Resistance` rule per share and pf2e's own per-instance resistance removes exactly the total; pf2e takes the highest resistance of a type, so an existing larger resistance of the same type is not added to. `united-companions.mjs` gains `unitedLordOf`, which `companionStandInFor` now uses.

#3495 adds `troop-combatants.mjs` (Foundry-free; imports nothing, so it adds no cycle): `groupTroopTokens` keeps the first token of each troop (pf2e's own `${troop.id}_${troop.linked || sceneId}` key), `troopFlagFor` gives the combatant its `flags.pf2e.troop` id string so pf2e's `combatant.tokens` reaches every segment, and `combatantForToken` finds a troop's one combatant from any segment token. `combat-leaves-2.mjs`'s `createCombat` and `npc-summon.mjs`'s `spawnSummonCreature` import it, so a troop is one combatant (one initiative, one turn) rather than one per segment; `dedupeTroopCombatants` stays for combats built before that. `troop-combatants.mjs` also holds `combatantForTokenId`, `mergeFlags`, `combatantCreationData` and `combatantTokenId(s)`. A troop's combatant is token-less like pf2e's own (`EncounterPF2e.createCombatants`: `{ sceneId, flags: { pf2e: { troop } } }`, no `tokenId`), so Foundry's token cascade can never delete it when one segment dies and pf2e deletes it only with the last segment; pf2e's `token`/`actor`/`tokens` getters resolve it, and code that needs a combatant's own token reads `combatant.token?.id ?? combatant.tokenId` (`combatantTokenId`), never `tokenId` alone. Every lookup that starts from a token that can be any segment (an attack or save target, a moved token, an aura-entry mover, a hook token) goes through `combatantForToken`/`combatantForTokenId` instead of `c.tokenId ===`: `combat-leaves.mjs`, `combat-leaves-2.mjs`, `combat-leaves-3.mjs`, `combat-leaves-4.mjs`, `combat-primitives.mjs`, `reaction-intercept.mjs`, `check-roll-intercept.mjs`, `vicious-swing.mjs`, `defensive-advance.mjs`, `flurry-of-blows-logic.mjs`, `remorseless-lash.mjs`, `attach-rider.mjs`, `npc-aura-enter.mjs`, `wall-of-fire-execute.mjs`, `blindheim-light.mjs`, `save-speaker-combatant.mjs`, `regurgitate-hud.mjs` and `light-of-avarice-cast.mjs` import it, and `dungeon-combat.mjs` has four one-line call-site swaps (#2388: no new logic there). Lookups keyed on a combatant's own token (corpses, hazards, swallow-delete, stored source ids) stay on `tokenId`. `module.mjs` imports `troop-combatants.mjs` and `hazard-turn.mjs`'s `moduleCombatOn` for the re-anchor hook.

#3512 adds `troop-movement.mjs`, the one place a troop's other segments follow the segment that moved (NPC Core `TroopMovement`: none moves farther than the mover, segments stay edge-contiguous). `planFollow`/`isContiguous` are pure; `followTroop` is an `updateToken` handler for the active GM in this module's combat: it reads the destination from the payload and the origin from `token-destination.mjs`'s `noteArrival`/`positionOf` (v14 fires at move start with the document still at the old square), finds the one combatant through `troop-combatants.mjs`'s `combatantForToken`, the live segments through `troop-segments.mjs`'s `troopTokens`, and the blocked cells from `combat-primitives.mjs` (`sceneWallBlockedEdges`, `sceneBounds`), then writes each follower with `{ teleport: true, fromTroopFollow: true }` (the flag stops re-entry). The AI's hop-by-hop `token.move` displace, a player's drag and a GM's drag all arrive as one segment token's update, so one hook covers every driver. An AI move arrives as `{ teleport: true, diff: false }` with the document already at the destination and no origin in the payload, so a GM-client `preUpdateToken` handler stashes the segment's pre-update position and the follow consumes it as the move's origin. The GM-only reshape toggle (token HUD button, combat flag `troopReshape`, cleared on a turn or round change) switches the follow off for one troop. `module.mjs` registers it from `ready` through `safeRegister`, injecting `isModuleCombat` so the file never imports `dungeon-combat.mjs`; it sits in the same `GROUPS` entry as `troop-combatants.mjs`.
#4383 adds `troop-area-fanout.mjs` (Foundry-free, imports nothing) and `troop-area-caught.mjs` (imports `combat-leaves-2.mjs`'s `creaturesInEmanation` and `creaturesInShapeAt`): an area against a troop saves once per caught segment (NPC Core `TroopDefenses`, "make any checks or saves separately for each segment"). A placement (`computeAreaPlacements`, `computeConePlacements` in `combat-leaves.mjs`) records `segmentTokenIds` on a troop entry it caught; a candidate carries them as `affectedSegments` (`affectedSegmentsOf`), and the area executors (`combat-agent-loop.mjs` for the AI spells and breath, `npc-basic-burst-execute.mjs`, `npc-area-degree-execute.mjs`) fan the troop out to one segment view per caught segment (`fanOutByTokenIds`, with `troop-segments.mjs`'s `segmentViews`). `executeNpcAbilityCandidate` fans out from the finders (`areaCaughtViews`, `fanOutSegments`) for an emanation or burst; `npc-aura-save.mjs` saves each segment in the aura by itself. Damage still lands on the combatant's own actor (the troop's one hit point pool), once per caught segment.

#4432 applies the same rule to path effects ("each creature whose space you enter"): `npc-move-parse.mjs`'s `affectedCreaturesAlongPath` (Treasure Dive, `applyPathDamage` and the move-and-save sets in `npc-move-save.mjs`), `pleroma-spheres.mjs` (Propel Sphere), `combat-leaves-2.mjs`'s `trampleParties` with `npc-trample.mjs`'s `trampleSegmentsAlong` (Trample) and `hazard-move.mjs` with `hazard-routine-move.mjs` (Flensing Blades) test every segment token of a troop (`troop-segments.mjs`'s `troopTokens`) and hand each entered segment on as its own view (`segmentViewOf`, `fanOutByTokenIds`), so each saves separately on the one hit point pool. #4431 does the same for the hazard routines that read their creatures from `hazard-turn.mjs`'s `routineTargets` (`segments: true` for the Wheel of Misery cast and the Lava Flume burst) and for `form-giggles.mjs` (Cloud of Giggles). The player feat explosions (Spinning Crush in `reload-composition-feats.mjs`, Scatter Blast's `explodeFirearm` in `combat-strike-reactions.mjs`, Trick Shot's `trickShotBurstVictims` in `trick-shot.mjs`) test every troop segment token through `troop-area-fanout.mjs`'s `creaturesBySegment`. The same file's `segmentStamp` and `entryActorOf` let an `npcAbilityExpiry` entry name the troop segment it was written for (#4431), so the expiry and the while-condition reads act on that segment's own actor; Warning Howl and the initiative Calm build their targets per segment with `creaturesBySegment`.

`move-save-route.mjs` (#4461, import-free) picks, for a move-and-save ability whose set is "path" (Choking Swoop), the walk that enters the most creatures: `planNpcMove` offers the planner's own route and the straight line through the target to it, because many equal-length routes exist and an arbitrary one often crossed none of the creatures "it passes through".

#4393 carries the same per-segment rule to the remaining area routes, with no new file: `hazard-turn.mjs`'s `routineTargets` takes a `segments` option (the hazard save step and Chromatic Eruption ask for it) and returns one segment view per troop segment for the room, footprint, emanation and all-creatures targets; `npc-aura-enter.mjs` judges and saves a troop segment by segment (inside records keyed by segment); `smoke-cone-execute.mjs`, `conflagration-walk-feat.mjs` and the shared-roll riders of `combat-spell-executors.mjs` (`target` on each result) read the segment view that rolled; a cone `npcAbility` candidate carries the placement's `affectedSegments`, which `troop-area-caught.mjs` turns into views. These add the edges `hazard-turn.mjs`, `npc-aura-enter.mjs` and `conflagration-walk-feat.mjs` to `troop-segments.mjs` (a leaf already imported by their neighbours), so no cycle.
#4384 adds `troop-attacker-segment.mjs` (an import-free leaf: `pickAttackerSegment` prefers a segment that flanks the target, then the least cover, then the first, per Troop Defenses "measure flanking, cover, and the like using the center of any segment") and `troop-strike-origin.mjs` (imports `troop-segments.mjs`, `troop-cover.mjs`, `cover-calc.mjs` and the picker): `strikeOrigin` returns the picked segment's view and that segment actor's own matching Strike, because pf2e takes a Strike's origin token from the rolling actor. `combat-strike-executors.mjs` (`rollAndApplyStrikeMarked`) and `combat-spell-executors.mjs` (`rollAndApplyStrikeAtVariantMarked`) each import it and pass `coverInputFor` in; damage and riders stay on the combatant's own Strike. `troop-segments.mjs` gains the `segmentViewOf` export.

#4431 adds `troop-far-edge.mjs` (an import-free leaf; the route's own distance function is injected): `farEdgeFeet` and `inEmanationReach`, the module's far-edge rule for an emanation or aura against a troop segment (NPC Core p. 231; #2530: a segment is caught only when fully within, any other creature by any part). `combat-leaves-2.mjs`'s `resolveAreaSegmentRecipients`, `combat-leaves-4.mjs`'s Briar's Hold, `blindheim-light.mjs`, `unsettling-movement.mjs`, `area-move.mjs`, `npc-ongoing-execute.mjs` and `sound-mimicry.mjs` (Luring Cry) import it.

#4431 also adds `troop-forced-moves.mjs` (an import-free leaf): `markForced`, `clearForced` and `isForced` name the troop segment tokens a forced move (Hurricane Blast's push, `area-move.mjs`) is moving right now, and `troop-movement.mjs`'s `followTroop` does not drag those segments along a second time.

#4485 adds `area-damage-once.mjs` (an import-free leaf): `onceRoll(make)` returns a function that runs `make` on its first call and hands every later caller the same result (a `make` that throws gives `null` to all), so an area route rolls its damage ONCE per cast or trigger (owner ruling 2026-12-30) and applies it to each creature through that creature's own save, halving, doubling and resistances. `unleash-psyche.mjs`, `combat-npc-abilities.mjs`, `combat-spell-executors.mjs`, `combat-strike-executors.mjs` and `npc-area-degree-execute.mjs` import it. The per-occurrence routes (end-of-turn auras, ongoing emanations) are not changed: see `docs/area-damage-one-roll-sweep.md`.

#4514 adds `explain-death-reactions.mjs` (a leaf: it imports nothing; `module.mjs` hands it the production functions through `deps`, so it never imports `dungeon-combat.mjs`): `module.api.explainDeathReactions({ combatId?, subjectId, killerId?, trigger? })` prints, read-only, why each other creature's `died` / `reducedToZero` reaction was or was not offered. It runs the SAME evaluator the offer uses: `combat-leaves-2.mjs` gains `evaluateOtherDeathReactors` (the loop body of `collectOtherDeathReactionOptions`, now one verdict per row with its first failing gate and the facts; the collector offers exactly its offered verdicts), and `npc-reactions-death.mjs` gains `firstFailingSubjectClause` (`subjectMatches` is now `firstFailingSubjectClause === null`). The killer is a parameter and the in-memory killer note is never read. `npc-trigger-abilities.mjs` exports `frequencySpent` and `combat-primitives.mjs` adds the read-only `isOtherDeathHandled` for the after-offer rows.

#4512 (kill-aura diagnostics) adds `death-not-offered-log.mjs` (imports only `offered-options-log.mjs`; imported by `combat-death-and-movement.mjs`, which also now imports `appendAgentActionRecord` / `renderAgentTurnCard` from `combat-leaves.mjs` for its writers): `runOtherDeathReactions` reads `collectOtherDeathReactionVerdicts` (`combat-leaves-2.mjs`, the evaluator's verdicts plus the killer the death saw; `collectOtherDeathReactionOptions` is its `options`) and writes one GM-only agent-log line per reactor row that passed the relation gate but failed another (the first failing gate and the killer). `npc-trigger-abilities.mjs` `emanationFeet` reads both `@Template` forms and the kill aura whispers the GM through the injected `deps.whisperGm` when its size is unreadable or its frequency spent.

#4435 adds `troop-reach.mjs` (a leaf: imports `troop-segments.mjs` only; the distance and sight tests are injected): `segmentTokensOf` (moved here from `troop-strike-origin.mjs`), `nearestSquares`, `anySegmentSees` and `segmentsInReach` measure a troop's reach, range and line of sight from the nearest segment on each end, one pair for a non-troop. `combat-agent-turn.mjs` builds its opponent, ally, maneuver and spell-range distances and sight through them, `combat-leaves-2.mjs`'s `inStrikeReach` and `strikeInReach` validate a Strike with them, and `strikeReachingTokens` (also `combat-leaves-2.mjs`) feeds `strikeOrigin`'s new `reachingTokens` dep, so a troop's Strike is rolled only from a segment that reaches the target.
#4441 (part 1) adds import edges from `combat-leaves-4.mjs`, `combat-npc-abilities.mjs`, `npc-ability-gates.mjs` and `combat-strike-executors.mjs` to `troop-reach.mjs` (none to `dungeon-combat.mjs`): the hidden-target and Spellstrike foe facts, the burst-origin gate, the split/whirlwind reach gate, the gunslinger feat target, the ability-gate printout and the unarmed-twin Strike measure distance, feet and sight from the nearest segment on each end through `nearestSquares` / `anySegmentSees`. #4450 adds `nearestSegmentToken` (`troop-reach.mjs`) and `strikeTargetToken` (`combat-leaves-2.mjs`); `strikeOrigin` returns the `targetToken` both strike executors roll against.
#4441 (part 2) adds `rollTargetToken` to `troop-reach.mjs` and an import edge to it from `flurry-of-blows.mjs`, `triangle-shot.mjs` and `defensive-advance.mjs` (none to `dungeon-combat.mjs`): the player-driven Flurry of Blows, Triangle Shot and Defensive Advance pick their Strike's reach from, and roll against, the nearest segment of a troop target.
#4441 (part 3) adds `nearestPair` to `troop-reach.mjs`; `combat-leaves-4.mjs` exports `npcBurstCenters` (an NPC burst with a stated range is centred on the nearest in-range, seen segment of a troop foe, not its primary), and `npc-two-strike.mjs` and `vicious-swing.mjs` gain import edges to `troop-reach.mjs` (none to `dungeon-combat.mjs`): the two-Strike offer gate and Vicious Swing measure from the nearest segment on each end.
#4441 (part 3b) adds no module; some thirty existing combat modules (the reaction, ally-buff, command, glide, sequence-step, reload-feat, siegebreaker, spellshape, gunslinger-reaction, NPC ended-by and ongoing executors among them) gain an import edge to `troop-reach.mjs` (none to `dungeon-combat.mjs`) so each "within N feet" / reach test reads the nearest segment on each end; `segmentTokensOf` treats a per-segment view as that one segment.
#4486 adds no module: `combat-leaves-4.mjs` exports `areaSpellCenters` (an AI-cast area spell's burst is centred on a foe's nearest in-range, seen segment, within the spell's own range), `combat-leaves-2.mjs` exports `spellTargetToken` (the segment a single-target spell is aimed at) and `saveAreaFor` reads a placement's `centerTokenId`; `combat-agent-turn.mjs`, `combat-self-and-casts.mjs`, `agent-candidates.mjs` and `combat-agent-loop.mjs` carry it. No new import edge to `dungeon-combat.mjs`.





#3859 audits every `updateToken` handler for a read of the token document's x/y (the old square until the move animation lands) and moves four onto `token-destination.mjs`'s `noteArrival`/`positionOf` (a leaf with no imports; each gains one import edge to it, none to `dungeon-combat.mjs`): `pleroma-spheres.mjs` (the sphere range check measures the owner at its destination), `npc-aura-enter.mjs` (`runAuraEntry` judges the mover at its destination; `npc-aura-enter-hooks.mjs` notes the arrival before it, as it already did before the heal-aura check), `blindheim-light.mjs` (the Spotlight entry check) and `submerged-regions.mjs` (the reconcile, which runs after its settle delay, reads the noted destination through `deps.pointOf(tokenDoc, at)`; `makeSubmergedDeps` in `combat-leaves.mjs` takes the position as its optional second argument). Handlers that already read both axes from the payload (`area-move.mjs`, `attach-rider.mjs`, `mount.mjs`, `bond-lifecycle.mjs`, `prose-zones.mjs`, `fated-duel-guards.mjs`, `markSustainedSourceMoved`, `handleGoDarkRevealTokenMoved`) or that only schedule a display refresh are unchanged.
#2938 adds `troop-flankable.mjs` (a leaf: imports nothing, no combat core, #2388; imported by `module.mjs`, which installs it from `Hooks.once("ready")` through `safeRegister`). pf2e sets `attributes.flanking.flankable = !traits.includes("troop")` in `NPCPF2e.prepareBaseData` (`pf2e.mjs:37850`), which switches off `Token#canFlank`/`isFlanking`, the attack-roll flanking check, `isOffGuardFromFlanking` and so the Flanked badge. `installTroopFlankable` wraps that NPC class's `prepareBaseData` once (marker `__pf2edcWrapped`, class from `CONFIG.PF2E.Actor.documentClasses.npc`) and sets the flag true for a `troop` actor afterwards; rule elements run later, so Shed Armor's `ActiveEffectLike` still wins. On the first install it also re-prepares (`actor.reset()`, pf2e's own call on troop segments) every already-prepared NPC troop whose flag is not true (world actors and the actors of troop-flagged scene tokens, read from `game` only at ready), since actors prepared before `ready` would otherwise keep the system's false. Each segment is its own unlinked token and actor, so `isFlanking` measures the targeted segment's own square.

#3272 adds `linked-effect-create.mjs` (Foundry-free; imports `linked-effect.mjs`'s `effectIsLinked` and `linkedEffectSourceOf`), the one funnel a self-effect family creates its linked effect through: `createLinkedEffect(target, source, { uuid, name, refresh }, deps)` re-reads the target's `itemTypes.effect` immediately before creating and refreshes a copy from the same source or name instead of adding a second, verifies the item exists afterwards (pf2e silently drops an effect for an immune actor: `created: false, reason: "dropped"`), runs one call at a time per target, and never throws. It extends no earlier helper; `troop-segments.mjs`'s `createOnEachSegment` (#3047, the own-state family: Dueling Dance, Close Ranks) now gives each segment actor its copy through it (a parry-flagged source skips the refresh), so `dungeon-combat.mjs` is untouched.

#3271 adds the Chant of Dominance rider. `chant-rider.mjs` (imports `linked-effect.mjs`'s `effectIsLinked`; imported by `npc-own-event.mjs`) holds `chantApplies` (the attacking segment carries Effect: Chant of Dominance, by source uuid or name) and `runChantRider` (once per creature per turn, 1d6 persistent spirit through a persistent-damage applier dep, only for a creature that really lost Hit Points; never throws), because the effect's own `DamageDice` is on the `inline-damage` selector that pf2e reads only for inline damage from the actor's own items. `npc-own-event.mjs` now records the Hit Points lost apart from the Hit Points + temporary Hit Points pool (`hpLost`) and `finishOwnDamage` calls the rider with it (a `deps.chantRider` seam for tests). The Chant action itself is a row of the own-state table (`npc-own-state.mjs`, created on every segment through #3445's `createOnEachSegment` and the #3272 funnel).

#3492 adds `tracker-scripted-moves.mjs` (Foundry-free, no imports; imported by `module.mjs`): `isScriptedMove` reads an `updateToken` payload (the last `_movementHistory` entry or `_movement` waypoint carries the `displace` or `blink` action the module moves AI tokens with) and `guardTrackerMoveHooks` wraps the PF2E Automated Action Tracker's own `updateToken` entry at `ready`, so a scripted move never reaches its movement handler (which took it for a player's undo and reverted the last logged action); a player's walk or stride still does.

#3820 adds `scripted-move.mjs` (a leaf, no imports): `placeToken(token, changes, options)` is the one way the module places a token. An x/y change is `token.move({ ...changes, action: "displace" }, { pf2edcScripted: true, ...options })`; an elevation-only change (or a token without `move`) is a document update carrying the same marker; the deprecated `teleport` option (removed in Foundry 15) is never forwarded. `tracker-scripted-moves.mjs` and `wall-of-fire-execute.mjs` read the `pf2edcScripted` marker (name exported as `SCRIPTED_MOVE_OPTION`). The write sites migrate in batches; batch A is the combat-leaves family (`combat-leaves*.mjs`, `combat-glide`, `flyer-fall`, `forced-move-single`, `attach-rider`, `tumble-through`, `infested-shadow`), and until the last batch both readers still also accept the legacy `teleport` option.

#1350 adds `npc-condition-clock.mjs` (Foundry-free, no imports; imported by `module.mjs`): `registerNpcConditionClockHooks` runs the NPC-ability condition sweep (`sweepExpiredNpcAbilityConditions`) on `updateWorldTime` as well as on a turn change, because a timed condition (`Confused for 1 minute`) is only an `npcAbilityExpiry` entry on the combat, and `npcAbilityConditionExpired` (`combat-leaves.mjs`) now also reads the entry's `expiresAtWorldTime`.
#1965 adds Sanguine Rain: `blood-drinkers.mjs` (pure, no imports; imported by `prose-zones.mjs`) holds `benefitsFromBlood`, the audience of the zone effect's new `who` value (the vampire trait, or a Drink Blood, Blood Drain or Suck Blood action). `prose-zones.mjs` gains the zone flags `concealsWithin` and `bleedLock` (a flag-only zone has no terrain behavior; `npc-prose-table.mjs`, `npc-prose-execute.mjs` and the table schema carry them). `obscuring-zones.mjs` gains `concealingZonesAt`, `light-model.mjs` gains `mutualConcealment`, and `light-adapter.mjs`'s `visibilityBetween` folds it in through `worseVisibility` beside the #1774 clouds. `bleed-lock.mjs` (read-only; imports `light-adapter.mjs`'s `tokenPoint` and `check-roll-intercept.mjs`'s cancel marker) cancels the system's persistent-bleed recovery flat check: `check-roll-install.mjs` installs `bleedLockIntercept` on every client (previously the non-GM intercept was empty) and runs it first on a GM client, and `dungeon-combat.mjs`'s `recoverFromPersistent` (Wallow) asks `bleedLockedRecovery` before rolling.
#1754 adds Triangle Shot (Monk 18) for players and AI Monks. `triangle-shot-logic.mjs` (pure; imports `defensive-advance-logic.mjs`'s `mapVariantIndex` and `flurry-of-blows-logic.mjs`'s `wouldDefeatHeld`, the held-damage version of `wouldDefeatTarget`) holds the card predicate, the Monastic Archer Stance and bow-Strike reads, the all-three-hit test, the bleed formula and `applyBleedWith`. `triangle-shot.mjs` (Foundry glue, imported by `module.mjs`, which calls `registerTriangleShotHooks()`; imports `flurry-of-blows.mjs`, whose Stunning Blows runner it reuses, and `flurry-of-blows-logic.mjs`) is the player's card driver: three bow Strikes at one MAP step, each with the feat's own `triangle-shot` roll option (its -2), one combined damage message, a persistent-bleed `DamageRoll` applied through `actor.applyDamage` when all three hit (a player client relays it to the GM over the module socket, `triangleShotBleedRelay`), and Stunning Blows once with the three outcomes. The AI path is the `threeRangedStrikes` shape in `feat-action-shapes.mjs` and `executeThreeRangedStrikes` in `combat-three-ranged-strikes.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its collaborators in one frozen object, and the module imports `triangle-shot-logic.mjs`, `flurry-of-blows-logic.mjs` and `stunning-blows.mjs`). `defensive-advance-logic.mjs`'s `countMapAttacks` now also counts the Strikes of a completed tracker activity (Flurry, Triangle Shot), as the tracker itself does.

#2388 (decomposing `dungeon-combat.mjs`): `combat-primitives.mjs` is the leaf layer of the core: 354 constants and functions with no dependency on anything left in `dungeon-combat.mjs` (layer 0 of `docs/dungeon-combat-clusters.md`), moved verbatim. It imports the same non-combat modules the core did and never `dungeon-combat.mjs`; the core imports its names and re-exports the 45 that were exported, so every `import ... from "./dungeon-combat.mjs"` resolves as before. The module-level `let` bindings (their writers are higher layers) and every other symbol stay in the core until their own cluster PR; `tools/check-combat-modules.mjs` and `tests/dungeon-combat-reexports.test.mjs` guard the move.

#2388, second cluster: `combat-leaves.mjs` holds 235 constants and functions that depended on nothing in the core except `combat-primitives.mjs` (the new layer 0 of `docs/dungeon-combat-clusters.md`), moved verbatim. It imports `combat-primitives.mjs` and the same non-combat modules, never `dungeon-combat.mjs`; the core imports its names and re-exports the 84 that were exported, so every `import ... from "./dungeon-combat.mjs"` resolves as before. The same guards cover it.

#2388, third cluster: `combat-leaves-2.mjs` holds 158 constants and functions that depended on nothing in the core except `combat-primitives.mjs` and `combat-leaves.mjs` (the new layer 0 of `docs/dungeon-combat-clusters.md`), moved verbatim. It imports those two and the same non-combat modules, never `dungeon-combat.mjs`; the core imports its names and re-exports the 59 that were exported. The same guards cover it.

#2388, fourth cluster: `combat-leaves-3.mjs` holds 90 constants and functions that depended on nothing in the core except `combat-primitives.mjs`, `combat-leaves.mjs` and `combat-leaves-2.mjs` (the new layer 0 of `docs/dungeon-combat-clusters.md`), moved verbatim. It imports those and the same non-combat modules, never `dungeon-combat.mjs`; the core imports its names and re-exports the 52 that were exported. The same guards cover it.

#2388, fifth cluster: `combat-leaves-4.mjs` holds 130 constants and functions from layers 0-6 of `docs/dungeon-combat-clusters.md` that depend on no module-level state binding and nothing left in the core (everything below the recursive group), moved verbatim. It imports the earlier leaf modules and the same non-combat modules, never `dungeon-combat.mjs`; the core imports its names and re-exports the 68 that were exported. The symbols that read or write the core's module-level `let` bindings stay in the core. The same guards cover it.

#2728 (the recursive group of `dungeon-combat.mjs`): `combat-seams.mjs` is a leaf (it imports nothing; the core imports `registerSeam` and `seam` from it, and later extracted modules will too, never the core). The symbol-graph report found one 69-symbol, one 8-symbol and one 3-symbol strongly connected component; eight seams break all three: `applyDefeatIfReducedToZero`, `strideByPosture`, `executeAllyProtectionBody`, `executeAttackTriggeredReaction`, `interceptSpellCasting` (the 69), `armAgentTimeout` (the 8) and `computeNpcSelfEntries`, `executeNpcSelfCandidate` (the 3, seamed by value inside `ALLY_REACTION_GRANT_CORE`). The core registers each function once, right after its import block and before the four load-time statements that hand core functions to other modules, and a symbol inside the group calls it as `seam.<name>(...)`; a call from outside the group stays direct. `seam.<name>` is a stable wrapper: reading it never throws, calling it before registration throws, afterwards it forwards arguments, `this` and the return value. The functions stay where they are; the guard `tests/combat-recursive-group.test.mjs` fails if any component above one symbol returns.
#2728 PR 2: `combat-state.mjs` is a second leaf (it imports nothing and reads no `game` or `Hooks` at load). It owns the three module-level bindings that span bands of the group: the depth counters `moduleSaveRollDepth` and `moduleConditionDepth` ("the module is rolling a save / applying a condition itself", read by the system-owned handlers to stand down) behind single-operation `enterModuleSaveRoll`/`leaveModuleSaveRoll`/`isModuleSaveRolling` and `enterModuleCondition`/`leaveModuleCondition`/`isModuleConditionApplying` (never a get-then-set pair; `leave` stops at 0), and the current value of the timed-strike test seam (`getTimedStrikeSeamState`/`setTimedStrikeSeamState`; the default stays in the core because it references core functions). The core's exported `isModuleApplyingCondition`, `isModuleRollingSave` and `setTimedStrikeSeam` keep their names and behaviour and now read and write the leaf; `spellshapeDeps` and the other single-band `let` bindings stay with their band.
#2728 PR 3: `combat-base-reactions.mjs` holds layers 0-3 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: `resolveCombat`/`resolveCombatInner`, the save, condition and cover reactions (`rollSaveWithReactions`, `applyConditionWithReactions`, `handleSaveRollForReactions`, `withSaveCover`, `withCoverBonus`, `coverEffectData`), forced moves and escapes (`executeForcedMoveOutcome`, `executeEscapeMove`, `executeTossMove`, `executeShoveReaction`, `applyFallToCombatant`), terrain reactions (`emitDamagedAtopTerrain`, `handleCrumbleActorUpdate`), the summon lifecycle (`removeSummonedCombatants`, `sweepSummonLifetimes`, `dismissSummonsOfDefeatedSummoner`, `executeNpcSummonCandidate`, `executeDismissSummonCandidate`), the maneuver outcomes and the kinetic-junction step. It imports only non-combat modules plus `combat-seams.mjs` and `combat-state.mjs`, never the core, and has no load-time effect beyond the frozen `*_CORE` host consts. The five single-band `let`s that only these symbols read or write (`agentTimerGenerationSeq`, `kineticJunctionOverride`, `kineticJunctionRaw`, `coverFallbackLogged`, `summonRemovalDepth`) moved with them. The core re-exports every name it used to export from there and imports back the rest it still uses; the eight seams are still registered in the core. `setOwnEventDeps`/`ownEventDepsOverride` and `setSpellshapeDeps`/`spellshapeDeps` stay in the core until the later PRs that own their other readers.
#4370 (second part): `pf2e-turn-events.mjs` is a Foundry-free leaf with no imports. `module.mjs`'s `updateCombat` handler starts `watchPf2eTurnEvents` before its first await when the combat has a pending blast, and a blast that decides the fight waits for pf2e's own `pf2e.startTurn` / `pf2e.endTurn` hooks (pf2e finishes a turn change detached from `nextTurn`, with writes on the current and previous combatants' actors) before the combat can end and its tokens are deleted; one named failsafe constant covers a hook that never fires.

#4370: `hook-chains.mjs` is a Foundry-free leaf with no imports: `module.mjs` wraps its `updateActor`, `createItem` and `updateCombatant` handlers in `trackHookChain`, and `combat-strike-reactions.mjs` awaits `settleHookChains` inside a delayed blast's combat hold, so the detached defeat chains of the creatures the blast killed finish before the combat can end.

#4319: `combatant-leave.mjs` is a Foundry-free leaf that `combat-base-reactions.mjs` imports: at a natural combat end it removes the living non-Party NPC combatants and gives the detached Combat update that Foundry starts for a leaving combatant a bounded time (one named constant) to land before `combat.delete()`.

#2728 PR 4: `combat-ability-reactions.mjs` holds layers 4-7 of the symbol graph plus the ally-protection symbols PR 3 deferred, moved verbatim out of `dungeon-combat.mjs`: the champion, ally-protection and grab reactions (`executeAllyProtection`, `resolveAllyProtection`, `handleAllyGrabbed`, `registerChampionGrabReactions`, `executeLiberatingStep`, `attemptEscapeFromGrab`), the NPC ability saves and degrees (`rollNpcAbilitySave`, `rollNpcSelfSave`, `applyNpcAbilityDegree`, the area save/push/heal appliers), the initiative reactions (`rollStealthInitiativeAndDetect`, `castInitiativeSpell`, `initiativeReactionDeps`), the load-time `*_CORE`/`*_HOST` host tables and the mount/flyer falls at end of turn. It imports only non-combat modules plus `combat-base-reactions.mjs`, never the core (it reaches `executeAllyProtectionBody` as `seam.executeAllyProtectionBody`), and has no load-time effect beyond the frozen host consts. `inChampionReaction` moved with its readers and writers. The core re-exports every name it used to export from there and imports back the rest it still uses; the eight seams are still registered in the core.
#2728 PR 5: `combat-spell-executors.mjs` holds layers 8-13 of the symbol graph plus `setOwnEventDeps` and its `ownEventDepsOverride` binding (deferred by PR 1), moved verbatim out of `dungeon-combat.mjs`: the own-event reactions (`executeOwnEventReaction`, `ownEventDeps`, `emitOwnSpellCast`, `finishDamageBy`), the `cast*Marked` spell executors (`castHealSpellAndApplyMarked`, `castBuffSpellAndApply`, `castChainSpellAndApplySaves`, `castDualAreaAndApplyMarked` and the like), `applyBasicSaveDamage`, the aura saves (`auraSaveDeps`, `applyAuraBasicDamage`), the dispel riders (`executeLastActionDispel`, `runDispellingStrikeRider`) and the load-time `*_CORE` spell host tables. It imports only non-combat modules plus `combat-base-reactions.mjs` and `combat-ability-reactions.mjs`, never the core, and has no load-time effect beyond the frozen host consts. The core re-exports every name it used to export from there and imports back the rest it still uses (including `ownEventDeps` for its injection statements); the eight seams are still registered in the core.
#2728 PR 6: `combat-strike-reactions.mjs` holds layers 14-16 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: the strike reactions (`executeStrikeReaction`, `resolveStrikeReactions`, `executeCounterStrikeReaction`), the skill-check and escape reactions (`commitSkillCheckReaction`, `handleSkillCheckForReactions`, `handleEscapeCritFail`), the dying and death strikes, the held, extended-reach, two-target and each-in-reach strike executors, the `cast*AndApply` spell bodies, the targeted-strike and shot feat executors and their load-time `*_CORE` host tables. Two of the eight recursive-group seam functions live here, `executeAllyProtectionBody` and `interceptSpellCasting`; the core imports both back and still calls `registerSeam` for them before its four injection statements, and the code already moved reaches them only as `seam.*`. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect beyond the frozen host consts. The core re-exports every name it used to export from there and imports back the rest it still uses.
#2728 PR 7: `combat-death-and-movement.mjs` holds layers 17-22 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: `startCombat` and the ambush start, the attack-, move- and death-triggered reactions (`executeAttackTriggeredReaction`, `handleAttackRollForOtherReactions`, `handleTokenMoveForReactions`, `runDeathReactions`), reactive strikes (`offerReactiveStrikesAgainst`, `handleRangedAttackForReactiveStrike`), `applyDefeatIfReducedToZero`, the NPC move and stride-strike executors (`strideByPosture`, `walkNpcMoveSteps`, `executeStrideStrikeChain`), timed self-state, sudden and coordinated charge, glide and their load-time `*_CORE` host tables. Three of the eight recursive-group seam functions live here, `applyDefeatIfReducedToZero`, `strideByPosture` and `executeAttackTriggeredReaction`; the core imports all three back and still calls `registerSeam` for them before its four injection statements, and the code already moved reaches them only as `seam.*`. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect beyond the frozen host consts. The core re-exports every name it used to export from there and imports back the rest it still uses.
#2728 PR 8: `combat-strike-executors.mjs` holds layer 23 of the symbol graph plus `setSpellshapeDeps` and its `spellshapeDeps` binding (deferred by PR 1), moved verbatim out of `dungeon-combat.mjs`: `startCombatForRoom` and `startCombatForEncounterId`, the manual strike damage and marked strike rolls (`applyManualStrikeDamage`, `rollAndApplyDamage`, `rollAndApplyStrikeMarked`), the NPC trample, stride-strike and move-strike executors (`executeNpcTrample`, `executeStrideStrikes`, `executeNpcMoveStrike`), the equipment, single-roll, rend and area-save strike executors, the spellshape effects (`applySpellshapeEffects`), the area-save and breath-weapon casts, `killCombatant` and their load-time `*_CORE` host tables. No recursive-group seam function lives here; all eight `registerSeam` calls stay in the core. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect beyond the frozen host consts. `spellshapeDeps` moved with its only reader and writers (`applySpellshapeEffects`, `setSpellshapeDeps`). The core re-exports every name it used to export from there and imports back the rest it still uses.
#2728 PR 9: `combat-npc-abilities.mjs` holds layer 24 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: the targeted-action and gunslinger feat executors (`executeTargetedActionFeat`, `executeGunslingerFeat`, `executeFireThenUse`, `executeBundleWithBothHitRider`, `executeMultiStrikeVariant`), the spellstrike-support and marked area-spell casts (`executeSpellstrikeSupportMarked`, `castAreaSpellAndApplySavesMarked`, `applySaveSpellOutcomeMarked`, `saveOutcomeDeps`), the NPC drain, soul-feeding, trap-soul, own-state and grab-save abilities (`applyNpcDrain`, `applyNpcOwnState`, `applyNpcGrabSave`), `executeNpcAbilityCandidate` and the `TWO_STRIKE_CORE` and `PLEROMA_CORE` host tables. No recursive-group seam function lives here; all eight `registerSeam` calls stay in the core. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect beyond the frozen host consts. The core re-exports every name it used to export from there and imports back the rest it still uses.

#2728 PR 10: `combat-self-and-casts.mjs` holds layers 25-26 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: the NPC self-ability vocabulary and executor (`computeNpcSelfEntries`, `executeNpcSelfCandidate`), the kinetic-aura entries, the NPC move and strike executors (`executeNpcMoveCandidate`, `executeNpcStrikeCandidate`, `NPC_STRIKE_EXECUTORS`), swallow (`applyNpcSwallowWhole`, `swallowTurnEnd`, `executeFastSwallowReaction`), the save- and attack-spell casts with their save-outcome turn hooks (`castSpellAndApplySave`, `castAttackSpellAndApplyRoll`, `runSaveOutcomeTurnStart`, `runSaveOutcomeTurnEnd`), spellstrike, command-minion and sustained-spell code. Two recursive-group seam functions live here, `computeNpcSelfEntries` and `executeNpcSelfCandidate`; their `registerSeam` calls stay in the core, which imports both back, and the frozen `ALLY_REACTION_GRANT_CORE` still holds their `seam.*` wrappers. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect. The core re-exports every name it used to export from there and imports back the rest it still uses.

#2728 PR 11: `combat-agent-turn.mjs` holds layers 27-29 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: the pending agent turn and its candidate list (`getPendingAgentTurn`, `buildPendingAgentTurn`), the setup measurement (`measureAgentSetup`), the feat-candidate executor and skip (`executeFeatCandidate`, `skipUnperformedFeat`) and `registerNpcGrabReactions`. No recursive-group seam function lives here (`armAgentTimeout` moves in PR 12); all eight `registerSeam` calls stay in the core. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect. The core re-exports every name it used to export from there and imports back the rest it still uses.

#2728 PR 12 (the last of the series): `combat-agent-loop.mjs` holds layers 30-35 of the symbol graph, moved verbatim out of `dungeon-combat.mjs`: the agent timer arm and decision loop (`armAgentTimeout`, `runAgentDecisionLoop`), the soul-confirm settle, answer and timeout (`settleSoulConfirm`, `answerSoulConfirm`, `resolveSoulConfirmTimeout`), the auto-play of a combatant's turn (`autoPlayCombatantTurnIfDue`), the heuristic turn (`playHeuristicTurn`) and the decision application (`applyAgentDecision`). The last recursive-group seam function lives here, `armAgentTimeout`; the core imports it back and still calls `registerSeam("armAgentTimeout", armAgentTimeout)` before its four injection statements, and the code already moved reaches it as `seam.armAgentTimeout`. It imports only non-combat modules plus the earlier combat modules, never the core, and has no load-time effect. The core re-exports every name it used to export from there.

The finished decomposition (#2728, closing the series): `dungeon-combat.mjs` is now glue and declares no symbol of its own. It holds the import block (kept verbatim: the tests pin its import lines), the `export { ... } from` re-exports of the series modules (so every `import ... from "./dungeon-combat.mjs"` outside the series still resolves), the two in-place `export { ... }` statements, the eight `registerSeam` lines and the four injection statements (`registerTurnStartFeatDeps`, `setTrapSaveCover`, `installInstantBackup`, `installAllyReactions`) that hand core functions to other modules. Its code lives in twelve modules that never import it and form a layered DAG (each imports only non-combat modules and earlier ones): the two leaves, `combat-seams.mjs` (the `registerSeam`/`seam` registry) and `combat-state.mjs` (the depth counters and the timed-strike test seam that span bands of the old recursive group), then ten layer modules in the order `combat-base-reactions.mjs` (PR 3), `combat-ability-reactions.mjs` (PR 4), `combat-spell-executors.mjs` (PR 5), `combat-strike-reactions.mjs` (PR 6), `combat-death-and-movement.mjs` (PR 7), `combat-strike-executors.mjs` (PR 8), `combat-npc-abilities.mjs` (PR 9), `combat-self-and-casts.mjs` (PR 10), `combat-agent-turn.mjs` (PR 11) and `combat-agent-loop.mjs` (PR 12). The seam mechanism is what keeps the recursive group acyclic: the five functions that closed its cycles (`applyDefeatIfReducedToZero`, `strideByPosture`, `executeAllyProtectionBody`, `executeAttackTriggeredReaction`, `interceptSpellCasting`), `armAgentTimeout` and the two `ALLY_REACTION_GRANT_CORE` entries (`computeNpcSelfEntries`, `executeNpcSelfCandidate`) are registered once by the core, after its imports and before any load-time injection, and every call inside the group goes through `seam.<name>`; the functions themselves sit in layer modules (PRs 6, 7, 10, 12), the registrations stay in the core. `tests/combat-recursive-group.test.mjs` fails if a component above one symbol returns, `tests/combat-module-cycles.test.mjs` fails on any import cycle, and `SERIES_MODULES` in `tests/helpers/combat-source.mjs` keeps the source-pin tests reading the core and the ten layer modules as one text.

#1872 adds `sustaining-steel.mjs` (pure; imports `npc-prose-table.mjs`'s `descriptionHash` and `spellstrike.mjs`'s
Arcane Cascade slug constant; imported by `npc-own-event.mjs` and `dungeon-combat.mjs`): `isSlotCast` (a prepared or
spontaneous entry, never a cantrip, focus spell, staff, innate cast or ritual), `inArcaneCascade`, and
`sustainingSteelPlan`, the text-pinned plan (heal the cast rank, doubled in the stance; which persistent damage ends)
behind the free `sustaining-steel` registry row. The row is a `feat`-type free action, so it carries a `featItem` flag
that only `reactionItemsFor` reads. `dungeon-combat.mjs`'s `castSpellEntry` now passes the spell and entry to
`emitOwnSpellCast`, which adds the spell, its cast rank and `slotCast` to the `ownSpellCast` context, and
`executeSustainingSteel` heals and ends or rolls the persistent damage through `rollPersistentRecovery` (extracted from
#1744's `recoverFromPersistent`).

#2316 adds the Desmohund's Glide and Flying Leap. `npc-glide.mjs` (pure; imports only `npc-prose-table.mjs`'s `descriptionHash`;
imported by `combat-glide.mjs` and `dungeon-combat.mjs`) holds the reviewed table `data/npc-glide-abilities.json` (its schema is
`data/schema/npc-glide-abilities.schema.json`; each entry is pinned by item name, `descriptionHash` and cost, so the Wereant Disciple's
different Flying Leap matches nothing), the loader, `glideEntryFor`, the elevation arithmetic (`glideElevation`, `planGlide`), the offer
rule (`glideBlocked`, `glideOffer`) and the stay-aloft rule (`glideFlagValid`, `mustFall`, `glideFallReduction`, the 20 feet read from the
creature's own Glide item). `combat-glide.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its
collaborators in the frozen `GLIDE_CORE`; it imports `npc-glide.mjs`, `area-move.mjs`'s `fallDamage` and `cat-fall.mjs`) builds the
`npcSelf` entries `computeNpcSelfEntries` offers (families `glide` and `flyingLeap`), runs them (a Stride of at most 30 feet through the
core's `stepToward`, the token's `elevation` written with `{ teleport: true }`, the actor flag `glidedTurn` recorded) and, from
`module.mjs`'s `pf2e.endTurn` hook through `dungeon-combat.mjs`'s `runGlideFallAtEndOfTurn`, drops a Desmohund that is aloft and did
not Glide, with `fallDamage` reduced by the Glide's 20 feet plus Cat Fall's.

#2592 adds `cat-fall.mjs` (imports only `npc-prose-table.mjs`'s `descriptionHash`; imported by `dungeon-combat.mjs` and
`dungeon-strike-riders.mjs`): `catFallReduction(actor)` reads the faller's Cat Fall feat (pinned by slug and description hash) and its
prepared Acrobatics rank and returns `{ reduction, landsOnFeet }`, the second argument of `area-move.mjs`'s `fallDamage`. The two fall call
sites pass it: `resolveForcedMoveHazards` through the `fallReduction` dep that `dungeon-combat.mjs`'s `forcedMoveHazardDeps` supplies, and
`applyCarryFall` in `dungeon-strike-riders.mjs` by calling it directly. `area-move.mjs` stays pure and gains `fallPhrase` for the notes.

#2220 adds `carry-landing.mjs` (imports `terrain.mjs`'s `terrainAt` and `placement.mjs`'s `footprint`/`overlaps`; imported by `dungeon-strike-riders.mjs` and #4238 records that the module has no intentional-dive path: `softLandingReduction` takes one argument and returns 20 or 0, a fall path that lets a creature jump on purpose would need a spec (30 ft when it dove, a named `dove: true` extension), and `tests/water-landing-no-dive.test.mjs` pins the one-argument form and the two callers. #4243 adds a third caller: `combat-base-reactions.mjs` (a new import of `carry-landing.mjs`) supplies `resolveForcedMoveHazards` (`area-move.mjs`) with `landingReduction`, `softLandingReduction` over the new `landingKindsAtCell` of the drop-off's landing cell, so a creature pushed off a drop-off into water takes the same 20 ft off its fall as a released one, added to Cat Fall's.
`dungeon-combat.mjs`): the landing rules for a released carried creature. `softLandingReduction`/`landingKinds` give the 20 ft water reduction that
`applyCarryFall` adds to Cat Fall's in the `fallDamage` adjustment; `landingOccupant` finds the creature on the landing square and `landOnCreature`
runs its DC 15 Reflex save and damage by degree through the deps it is handed. `dungeon-strike-riders.mjs` gains the `setCarryLandingApplier`
registry (so it still never imports combat code) and `dungeon-combat.mjs`'s `registerCarryFallApplier` registers it with `rollSaveWithReactions` and `applyFallToCombatant`.

#2474 adds `sound-tags.mjs` (pure; imports only `sound-slots.mjs`'s `isAllowedSoundPath`): `validateTags`, `getSoundTags`
(reads the world setting `soundTags`, registered by `module.mjs`), `tagsOfPath` and `taggedFilesForSlot`. `ui/sound-preview-app.mjs`
imports it so a file tagged with a slot key joins that slot's candidate list (added after the name filter, once each, compared on
decoded paths) and gains the GM-only "Import tags" (a picked `sound-tags.json`, read with `File.text()`, replacing `soundTags`) and
"Export overrides" (`saveDataToFile`) actions plus a per-slot tagged-only filter. Tags only add candidates; nothing writes
`soundOverrides` or changes `SLOT_DEFAULTS` or the name patterns. The owner's index generator is `tools/sound-index.mjs` with
`tools/lib/sound-index.mjs` (Node only, no module import edge beyond reading `sound-slots.mjs`'s constants); it writes only to the
gitignored `local/sound-index/`.

#4403 adds two more Node-only tools beside it, neither imported by any module code: `tools/propose-sound-tags.mjs` (over the pure `tools/lib/sound-proposals.mjs` and the data-only `tools/lib/sound-proposal-tables.mjs`) proposes slot tags from folder names into `local/sound-index/` and, under `--accept`, adds them to the owner's tags; `tools/export-sound-overrides.mjs` (over the pure `tools/lib/sound-override-export.mjs`, with `tools/lib/sound-duration-audit.mjs` and `durationReader` from `tools/audit-sound-durations.mjs`) turns one pack's tags into `data/sound-overrides/<id>.json` behind the 4 s / hit-miss / slot-key gate. They import only `scripts/sound-slots.mjs`, `scripts/sound-duration.mjs` (the 4 s constant) and the `tools/` helpers (the export tool reaches `scripts/sound-pack-maps.mjs` only through `audit-sound-durations.mjs`); `tools/lib/sound-index.mjs` gains the derived `proposed:` mark. The runbook is `docs/sound-override-runbook.md`.

#4172 adds the leaf `sound-pack-maps.mjs` (imports only `sound-slots.mjs`; never `dungeon-combat.mjs` or a combat core, #2388): a
sound module that declares `flags["pf2e-dungeon-crawl"].soundMap` and ships that JSON file has its mapped sounds added to the
default pool of the slots it names. `validateSoundMap` (pure) checks the map, `expandSoundMap` browses its folders with
`collectFiles` and `defaultBrowse` (moved here from `ui/sound-preview-app.mjs`, which imports them and keeps its `setBrowseForTests`
seam), `loadSoundPackMaps` reads each active supported module once from a `ready` hook in `module.mjs` (nothing at load), and
`mappedPool`, `mappedSourceOf` and `effectivePool` answer the pool. `dungeon-sound.mjs`'s `playSlot` passes `mappedPool` to
`resolveSlot` (`sound-slots.mjs`, which takes it as a `mapped` option and imports nothing new) and keeps its all-bundled shortcut only for a
slot with no mapped sounds; `ui/sound-preview-app.mjs` shows the mapped rows with their module, and `ui/sound-library.mjs` passes the
mapped pools to `derivedMarks` (`sound-marks.mjs`, still pure: the caller supplies them). A saved override replaces the whole pool
and `SLOT_DEFAULTS` is not changed.

#4281 adds ambient sound (a looping bed per dungeon run plus a combat layer, played through ONE managed world playlist, "Dungeon Crawl Ambience").
`ambient-sound.mjs` is a leaf (imports `environments.mjs`, `prng.mjs` and `sound-slots.mjs`): `validateAmbientMap` checks a library module's
`{ version: 1, ambient: { <environment|encounter>: folder | [folder] } }`, `pickAmbient` picks one file per run from the run's seed, `planAmbient`
builds the looping sounds, `ambientTriggerFor` is the event table and `clampVolume` keeps a volume 0-1. `sound-pack-maps.mjs` imports it and reads the file named by a
module's `flags["pf2e-dungeon-crawl"].ambientMap` beside the sound map (`ambientModules`, `ambientMapFor`, `ambientAvailable`; a missing or bad file adds nothing).
`ambient-runtime.mjs` (imports `ambient-sound.mjs` and `sound-pack-maps.mjs`; no combat module, #2388) is the Foundry glue, active GM client only: `startAmbient`,
`combatAmbient`, `stopAmbient`, `restoreAmbient`, `applyAmbientSettings`, `runsChanged` and `registerAmbientHooks`, which `module.mjs` calls through
`safeRegister` after the main `updateCombat` handler and which gets `isActiveGmClient`, `isModuleCombat`, `isScratchScene` and `isRealPlayScene` injected. It follows the
`dungeonRuns` world setting (`createSetting`/`updateSetting`/`deleteSetting`), `createCombat`/`deleteCombat` and `updateScene`; nothing is read at load.
The GM panel control (#4281 part 3): `ambient-sound.mjs` also holds the pure `ambientPanelModel`; `dungeon-runner.mjs` imports `clampVolume` from it for `setAmbient`, which stores `state.ambient = { enabled, volume }` (the runtime follows the run-map setting change, so the runner never calls it); `ui/dungeon-app.mjs` imports `ambientPanelModel` and `ambientAvailable` (`sound-pack-maps.mjs`) and owns the `toggleAmbient` action and the volume slider's `change` listener, both GM only.

#4282 adds per-pack override files to the same leaf (no new file, no new import edge). `data/sound-overrides/<module id>.json` is `{ version: 1,
slots: { <slot key>: [<path or folder under modules/<id>/>, ...] }, unmapped?: { <slot key>: <one-line reason> } }`, and
`data/sound-overrides/index.json` is `{ version: 1, modules: [<id>, ...] }`, sorted and equal to the folder's file names (a browser cannot list a
folder, so the loader reads the index). `loadSoundPackMaps` reads, after the packs' own maps, the project file of each ACTIVE module the index names that
ships no `soundMap` flag of its own (`projectOverrideModules`); a pack that ships a map keeps it and its project file is ignored with one
log line. Each such module's `modules/<id>/` prefix is added to `ALLOWED_PREFIXES` once, before its file goes through `validateSoundMap` and
`expandSoundMap` like any map. Precedence, lowest to highest: the folder-name shortlist, the pack's own map, the project file, the owner's saved
overrides. `unmapped` is read only by the coverage report. `tests/sound-override-files.test.mjs` is the CI gate for every file (format, slot keys,
prefix, hit/miss overlap, index equals folder); the 4 s cap needs the installed packs, so it is local: `node tools/audit-sound-durations.mjs --packs
<modules dir> --overrides` (exit 1 on a long, unknown-length, overlapping or dropped entry; a pack not installed is skipped) and `npm run
sounds:coverage` (per file, `<id>: <mapped> of <total> slots mapped, <n> unmapped on purpose`, then the slot keys with neither). To add a pack's
file: author `data/sound-overrides/<id>.json` by hand, add the id to the index, run both commands against the installed pack, then open the PR.

#2593 adds Monster Hunter (Ranger class feat, passive). `monster-hunter.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `npc-prose-table.mjs`'s `descriptionHash` for the pinned text, `combat-leaves.mjs`'s `runRecallKnowledge` and `createNpcMarkEffect`, `spellstrike.mjs`'s `knowledgeSkillFor`, `targeted-feat-actions.mjs`'s `markedTokenUuids` and `force-hostility.mjs`'s `areHostile`) holds the rules (`isMonsterHunter`, `qualifies`: a critical success, and a success with Master Monster Hunter), the once-a-day record on the Ranger (`usedToday`, `recordUse`, a per-target-actor world-time flag), the receivers (`alliesOf`, `chooseReceivers`) and the prey reader (`preyOf`, the `hunted-prey` TokenMark's token uuid). `applyMonsterHunter` creates the pack's `Effect: Monster Hunter` on each receiver with the Ranger as origin and records the day; `resolveMonsterHunter` is the AI's free Recall Knowledge after Hunt Prey. The player path is two hooks on the acting client: `onHuntPreyEffect` (createItem) offers the free check and `onRecallKnowledgeCard` (createChatMessage) reads the roll's own card and, on a player client, sends it to the active GM client over the module socket (`monsterHunterRelay`), where `handleMonsterHunterRelay` re-checks owner, turn, feat, card, prey and allies and applies once per card. `module.mjs` calls `registerMonsterHunterHooks` and registers `registerMonsterHunterSocket` at ready; `dungeon-combat.mjs` calls `resolveMonsterHunter` after the Hunt Prey executor creates the effect.

#1762 adds `effect-start-stamp.mjs` (a leaf with no imports; `module.mjs` calls `registerEffectStartStamp(Hooks)`). pf2e's `EffectPF2e._preCreate` overwrites an owned effect's `system.start` from `game.combat`, which is null on a client viewing another scene, so a module-built effect lost the initiative its builder (`agentSelfEffectSource` and the other `start.initiative` writers) put in the data. A `preCreateItem` handler restores the finite initiative of a module-flagged effect with `updateSource`; a `createItem` handler on the creating client re-stamps once if the stored value still differs. pf2e-native effects and effects without an initiative are untouched.

#2589 adds No Cause for Alarm (general and skill feat, 3 actions). `no-cause-for-alarm.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `npc-prose-table.mjs`'s `descriptionHash` for the pinned text, `npc-reactions.mjs`'s `degreeOfSuccess`, `combat-leaves.mjs`'s `pf2eDistanceFeet` and `rollSkillTotal`, `combat-primitives.mjs`'s `featActionCost` and `force-hostility.mjs`'s `areHostile`) holds the rules (`isNoCauseForAlarm`, `frightenedAfter`, `degreeAgainstDc`), the targets (`emanationTargets`: Frightened creatures not yet immune within 10 ft, allies and enemies alike), the flagged one-hour immunity effect (`buildImmunityEffect`, `applyImmunity`), the one-roll-many-DCs resolution (`resolveNoCauseForAlarm` rolls Diplomacy once; `applyNoCauseForAlarm` judges the total against each target's own Will DC, lowers Frightened and immunizes every creature compared), the player path (`onNoCauseForAlarmCard` rolls on the acting client and, on a player client, sends the roll to the active GM client over the module socket, `noCauseForAlarmRelay`, which `handleNoCauseForAlarmRelay` re-checks for owner, turn, feat and card and applies once per card) and the AI character (`noCauseForAlarmOffer`, `noCauseForAlarmEntries`: only when more allies than enemies are helped, `executeNoCauseForAlarm`). `module.mjs` calls `registerNoCauseForAlarmHooks` and registers `registerNoCauseForAlarmSocket` at ready. The AI path is a `noCauseForAlarm` feat kind: `dungeon-combat.mjs` passes `noCauseForAlarmEntries` into `buildFeatVocabulary` (`agent-candidates.mjs`) and `executeFeatCandidate` calls `executeNoCauseForAlarm`.

#2175 adds the AI's Fated Duel (Prophesied Monarch dedication feat, mythic, 1 action, once per week), in four files that never import `dungeon-combat.mjs` (#2388). `fated-duel.mjs` is pure (it imports `npc-prose-table.mjs`'s `descriptionHash`): the reviewed pin (name and description hash), the weekly gate, the duel record (an Array under the combat flag `fatedDuels`, `readDuels` / `writeDuels`), who may hurt whom (`damageAllowed`), the 30-foot cap (`moveBreaksDuel`), the doom level (`doomedLevel`), how a damage source is attributed (`attributeDamage`) and the accept decision row (`FATED_DUEL_ACCEPT_DEF`, `fatedDuelOption`). `fated-duel-feat.mjs` (imports `mythic-points.mjs`, `combat-primitives.mjs`'s `featActionCost`, `combat-leaves.mjs`'s `pf2eDistanceFeet` and `combat-leaves-3.mjs`'s `resolveReactions`) holds the offer (`fatedDuelOffer`, `fatedDuelEntries`: one vocabulary entry per opponent within 30 feet), the opponent's decision through the Cover Fire duck plumbing (`askFatedDuelAccept`) and `executeFatedDuel` (spend the Mythic Point and the weekly use, ask, then write the record or refund the point and Demoralize at mythic proficiency). `fated-duel-guards.mjs` (imports `npc-trigger-abilities.mjs`'s damage-source note, `combat-primitives.mjs`'s `conditionValue` and `combat-leaves.mjs`'s `raiseDoomed`) holds the AI target filter (`filterDuelOpponents`), the movement cap (`handleDuelTokenUpdate`), the damage guard (`stashDuelHp`, `handleDuelHpChange`), the doom clock (`runDuelClock`) and the ending (`endDuelsFor`, `endDuelsAtDefeat`); `fated-duel-hooks.mjs` registers `preUpdateToken`, `preUpdateActor`, `updateActor` and `updateWorldTime` (`module.mjs` calls `registerFatedDuelHooks` through `safeRegister`, ahead of the other `updateActor` handlers so a revert lands before the defeat). The core keeps only thin wiring: `dungeon-combat.mjs` passes `fatedDuelEntries` into `buildFeatVocabulary` (`agent-candidates.mjs`), `executeFeatCandidate` calls `executeFatedDuel` (deps bag `fatedDuelDeps`), `buildPendingAgentTurn` wraps `combatantTargets` in `filterDuelOpponents` and `applyDefeatIfReducedToZero` calls `endDuelsAtDefeat`.

#2270 adds Vofnir's Commanding Shout and the Clockwork Infantry's Raise Defenses as two reviewed rows on the ally-effect tables (`data/npc-ally-area-effects.json`, `data/npc-ally-single-effects.json`) with three small new files that never import `dungeon-combat.mjs`. `inline-dc-bonus.mjs` is pure and import-free: `inlineDcBonus(actor, abilitySlug)` sums the live effects' `FlatModifier` rules on `<slug>-inline-dc` (PF2e stacking by bonus type; `INLINE_DC_UNROUTED` lists the ability no executor reads, Raise Swords!); `dungeon-combat.mjs` adds it to the Fire Crossbows! DC where `readyBreathWeapons` is built. `troop-defence.mjs` is pure and import-free: `withEndFlags` (stamped on the created effect by `applyNpcAllyEffect` in `combat-leaves-4.mjs`), `endsWhenDeafenedIds`, `endAdjacencyEffects` and (#3224) `syncWhileAdjacent`, which keeps a `whileAdjacent` effect (the Ninth Army Bodyguard's Defense: the +2 applies only while the bodyguard is adjacent and can act) for its full duration and flips a numeric flag its `RollOption` rule reads. `troop-defence-hooks.mjs` (imports `troop-defence.mjs`, `combat-primitives.mjs`'s `isActiveGmClient`, `combat-leaves.mjs`'s `chebyshevSquares` and `cannotActNow`, `npc-timed-self-state.mjs`'s `CANNOT_ACT_CONDITIONS` and `token-destination.mjs`'s `noteArrival`/`positionOf`, #3178: its `updateToken` judges the mover where the move lands, not at the document's old position) registers `createItem` (a Deafened creature loses its `endsWhenDeafened` effects), `updateToken` and `updateCombat` (an `endsWhenNotAdjacent` effect ends when its two tokens are no longer adjacent; a `whileAdjacent` effect is re-synced instead, as it is on a can't-act condition created or deleted through `createItem`/`deleteItem`); `combat-leaves-4.mjs`'s `applyNpcAllyEffect` calls its `syncWhileAdjacentNow` once after creating such an effect; `module.mjs` calls `registerTroopDefenceHooks` through `safeRegister`. The core files keep only one-line wiring: the `notDeafened` filter in `allyMatchesBuffFilter` (`combat-leaves-2.mjs`), the scene-wide range and `includeSelf` for a single-ally entry in `resolveAllyBuffTargets` (`combat-leaves-3.mjs`).

#2166 adds the `turnStart` own-event trigger (Imperious Aura, Effortless Impulse) in `turn-start-feat-trigger.mjs`, which imports `npc-trigger-abilities.mjs` (the reviewed table entries, pinned by `descriptionHash`; a `turnStart` entry may carry a `stances` list), `kinetic-state.mjs` (`kineticState`: the kinetic aura) and `sustained-effects.mjs` (`buildSustainCandidates`) and never imports `dungeon-combat.mjs`. `emitTurnStart(combat)` fires once per round, turn and combatant (the combat flag `turnStartFired`) for the agent-controlled combatant whose turn began and hands the event to `emitOwnEvent` with its own-event deps, wrapped so the two new row kinds (`turnStartStance`, `turnStartSustain`) run its executors and every other kind runs the core's `executeOwnEventReaction`. `npc-own-event.mjs` imports the option builders (`imperiousAuraOptions`, `effortlessImpulseOptions`). The combat core only registers the injected deps (`registerTurnStartFeatDeps`: the GM and module-combat checks, `emitOwnEvent`, `ownEventDeps`, `computeSelfEffectVocabularyEntries`, `executeSelfEffectFeat`, `executeSustain` with `sustainDepsFor`, and a stance-used marker over `getAgentTurnState` / `setAgentTurnState`); `module.mjs`'s `updateCombat` handler awaits `emitTurnStart` just before `autoPlayCombatantTurnIfDue`. `tools/audit-archetype-feats.mjs` classifies a kineticist feat pinned by a `turnStart` table entry as `override` (shape `turnStart:<slug>`).

#2588 adds Battle Medicine (general and skill feat). `battle-medicine.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `npc-prose-table.mjs`'s `descriptionHash` for the pinned text, `combat-primitives.mjs`'s `featActionCost` and `rollSkillAgainstDc`, `force-hostility.mjs`'s `areHostile`, `npc-own-state-apply.mjs`'s `isLivingTarget` and `devoted-guardian.mjs`'s `tokensAdjacentDocs`) holds the rules (`isBattleMedicine`, `hasHealersToolkit`, `dcForRank`, `healingFor`, `BATTLE_MEDICINE_TABLE`, pinned in a test against the system's Treat Wounds macro constants), the per-healer 1-day immunity (`isImmuneToHealer`, `applyImmunity`: the pack's `Effect: Battle Medicine Immunity` flagged with the healer, never Treat Wounds immunity), the player path (`onBattleMedicineCard` checks the toolkit and the target's immunity and remembers the use; `onTreatWoundsResult` applies the immunity after the system's own Treat Wounds roll, on a GM client directly and from a player client through the active GM client over the module socket, `battleMedicineRelay`, which `handleBattleMedicineRelay` re-checks for owner, feat, turn and card) and the AI character (`chooseBattleMedicineTarget`, `battleMedicineOffer`, `battleMedicineEntries`, `executeBattleMedicine`). `module.mjs` calls `registerBattleMedicineHooks` (`createChatMessage`, twice) and registers `registerBattleMedicineSocket` at ready. The AI path is a `battleMedicine` feat kind: `dungeon-combat.mjs` passes `battleMedicineEntries` into `buildFeatVocabulary` (`agent-candidates.mjs`) and `executeFeatCandidate` calls `executeBattleMedicine`.

#2586 adds Devoted Guardian (Champion or Fighter class feat). `devoted-guardian.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `npc-prose-table.mjs`'s `descriptionHash` for the pinned text, `combat-primitives.mjs`'s `featActionCost` and `footprintGapSquares`, `force-hostility.mjs`'s `areHostile` and `creature-events.mjs`'s `getCreatureLog` / `lastActionWas`) holds the rules (`isDevotedGuardian`, `wardBonus`, `pickAiWard`), the module-managed ward effect (`buildWardEffect`: a circumstance `ac` FlatModifier with no duration, flagged with the guardian) with `applyWard` / `removeWard`, the offer (`devotedGuardianOffer`), the player card driver (`onDevotedGuardianCard`; a player client asks the active GM client over the module socket, `devotedGuardianRelay`, because it cannot write to the ward's actor) and `recheckWards`, which removes an effect when the shield is lowered, broken or no longer held, the ward is no longer adjacent, or a token or combatant has left the scene or combat. Adjacency is judged at where a moving token will be, not at its document position: v14 fires `updateToken` once when a move starts and the document keeps the old position until the movement animation lands, so `onWardTokenUpdated` records the payload's destination (`movementDestination`: top-level x/y/width/height, else `_movement`, else the last `_movementHistory` waypoint) and every recheck overlays it until the document holds it (a newer payload or a token delete also replaces it). `module.mjs` calls `registerDevotedGuardianHooks`, which registers `createChatMessage`, `updateItem`, `deleteItem`, `updateToken`, `deleteToken`, `deleteCombatant`, `deleteCombat` and the socket receiver (once the world is ready); the re-check hooks run on the active GM client only. The AI path is a `devotedGuardian` feat kind: `dungeon-combat.mjs` passes `devotedGuardianEntries` into `buildFeatVocabulary` (`agent-candidates.mjs`) and `executeFeatCandidate` calls `executeDevotedGuardian`.

#3983 adds Shield Wall (Champion or Fighter class feat 6, a reaction). `shield-wall.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `npc-prose-table.mjs`'s `descriptionHash`, `devoted-guardian.mjs`'s `tokensAdjacentDocs` without editing it, `token-destination.mjs`'s arrival bookkeeping, `placement.mjs`'s `isPositionChange`, `combat-primitives.mjs`'s `sameSideAs`, `troop-combatants.mjs`'s `combatantTokenIds`, `defensive-advance-logic.mjs`'s `RAISE_SHIELD_EFFECT_UUID`, `combat-leaves.mjs`'s reaction economy and `combat-leaves-3.mjs`'s `resolveReactions`) holds the pinned feat (`isShieldWall`, hashed against `data/shield-wall-pin.json`, which `tools/gen-shield-wall-pin.mjs` writes from the pack), the trigger (`onRaiseShield`: the creation of pf2e's own Raise a Shield effect, recognised by its compendium source because the pack item has no slug, seen by `createItem` on the active GM client; `shieldWallOptions` builds the options, `resolveReactions` decides under the new trigger kind `allyRaisesShield`, and a player reactor is prompted even though the raising ally is not an AI), the two-sided module-managed effect (`buildShieldWallEffect`: standard cover without Hide, its own slug and flag, no duration) and `recheckShieldWalls`, which removes both sides when the pair stop being adjacent, either shield is lowered, a token or combatant leaves or the combat ends, on the same events as `recheckWards`. `module.mjs` calls `registerShieldWallHooks`. `cover-calc`'s `existingCoverLevel` does not read the effect (it recognises only the system's own Effect: Cover); `shieldWallCoverLevel` is the reader #3339's Take Cover step-up uses. #3984 adds Barrier Shield beside it: `barrier-shield.mjs` (never imports `dungeon-combat.mjs`, #2388, nor `take-cover*.mjs`; imports `npc-prose-table.mjs`'s `descriptionHash`) creates a caster-held Barrier Shield effect when the caster's Spell Effect: Shield is created with the feat (hash-pinned in `data/barrier-shield-pin.json`) and the `spell-trickster:barrier-shield` roll option on, and removes it and the Take Cover effect tagged from it when the Shield ends; `take-cover-level.mjs` reads `barrierShieldFeature`, `take-cover.mjs` tags the cover, `combat-leaves-4.mjs` withholds Shield Block, and `module.mjs` calls `registerBarrierShieldHooks`.

#4026 adds the leaf `shield-cantrip.mjs`: the AI casts the Shield cantrip on itself as a last-action filler (a candidate offered through an injected `shieldOffer` closure in `agent-candidates.mjs`, executed from `combat-agent-loop.mjs`), creating the Spell Effect: Shield copy at the cast rank itself and, for a Barrier Shield holder without Shield Block, spanning the #3984 toggle across that creation. It imports `npc-prose-table.mjs`'s `descriptionHash` (the pin in `data/shield-cantrip-pin.json`), `agent-candidates.mjs`'s spell-readiness helpers and `barrier-shield.mjs`, never `dungeon-combat.mjs` (#2388). `combat-leaves-3.mjs`'s `applyDamageWithProtection` calls its `afterShieldBlock` after the damage of a Shield Block that used the spell's shield, which ends the spell and starts Effect: Shield Immunity.

#4112 adds the leaf `guided-hazard-save.mjs`: the one call `trap-combat.mjs` (an area trap's save) and `hazard-reaction-runtime.mjs` (the choice-, degree- and Prelude saves) make before a save roll, to offer Guided by the Stars (#3319) to an AI character. It has no static import: `trigger-timed-live.mjs` imports `combat-leaves.mjs`, which imports `trap-combat.mjs`, so a static import from either site would be a cycle, and the leaf loads `trigger-timed-live.mjs` with `import()` on the first call (never `dungeon-combat.mjs`, #2388).

#3339 adds Take Cover (the basic action) for the AI with the cover level derived from the cover calculator. `take-cover-level.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `cover-calc.mjs`'s `coverBetween`, `combat-leaves.mjs`'s `combatantOpponents` and `livingCoverTokens`, `combat-leaves-3.mjs`'s `coverInputFor`, `shield-wall.mjs`'s `shieldWallCoverLevel` and `combat-primitives.mjs`'s `actorHasCondition`, `sceneWallBlockedEdges` and `footprintCells`) holds `takeCoverLevel(actor, combat, opts)` (greater when standard cover already stands, read against any opponent with the creature's own Effect: Cover left out, or Shield Wall's cover; greater-prone when prone (applied as two effects, standard and greater-prone: `takeCoverLevels`); standard beside a wall edge or a cover item; null otherwise, and null while an Effect: Cover is already on the creature) and its Barrier Shield extension point (`extraNearFeatures`, `extraStandardCover`). `take-cover.mjs` (imports the leaf, `feat-effect-choices.mjs`'s `selectChoice` and `combat-leaves-2.mjs`'s `SELF_EFFECT_EXECUTORS`) builds the vocabulary entry (`takeCoverEntry`, appended by `combat-leaves-4.mjs`'s `computeSelfEffectVocabularyEntries`) and the executor, registered in `SELF_EFFECT_EXECUTORS`, which `executeSelfEffectFeat` consults first (`combat-leaves-2.mjs` cannot import it: the level read goes through `combat-leaves-3.mjs`, which imports `combat-leaves-2.mjs`). The level is baked into the pack's Effect: Cover ChoiceSet with `selectChoice`, not `applyChoice`, because the choices' values are objects. `take-cover-watch.mjs` (imports the leaf and `placement.mjs`'s `isPositionChange`) removes the effect on a move, an attack roll or Unconscious; `module.mjs` calls `registerTakeCoverHooks`, and the combat-end sweep takes the rest.

#3124 adds the check of every stance's own Requirements when a player enters it. `stance-requirements.mjs` (never imports `dungeon-combat.mjs`, #2388; imports `npc-prose-table.mjs`'s `descriptionHash` and `mountain-stance.mjs`'s `isUnarmoredForStance`, `touchingGround` and the pinned Mountain Stance hash) holds the closed predicate vocabulary (`STANCE_PREDICATE_FIELDS`), the pure evaluator (`evaluateStanceRequirement`: `{ ok, failed }`, `ok` null when a value cannot be read), the validator and loader of the reviewed table `data/stance-requirements.json` (pinned by feat slug and `descriptionHash`; `module.mjs` loads it at ready) and the frozen `NOT_ENFORCEABLE_STANCES` list. `stance-guard.mjs` imports it and looks the stance up before its duplicate and replace logic; a failing requirement deletes the new effect (and its Mountain Stance companions), ends nothing and whispers why.

#2235 adds `condition-sounds.mjs` (imported by `module.mjs`; imports `sound-slots.mjs` and `dungeon-sound.mjs`): the
`createItem` handler that plays a condition's sound slot. `sound-slots.mjs` gains `CONDITION_SLUGS` (one slot,
`condition.<slug>`, per pf2e conditions-pack condition, audited against the pack), an empty default pool for each and the
exported `SLOTS_WITHOUT_BUNDLED` set (those slots plus #2236's two named reaction slots: no bundled file, so an unassigned
slot is silent). `dungeon-sound.mjs` adds `playConditionSound` and puts the condition rows in their own preview group.
The handler plays only on the active GM client, on first creation, for an actor with a token on the viewed scene, after
`game.ready`, and at most once per condition per 500 ms.

#2543 adds combat sounds for a player's own sheet rolls in a module combat. `module-roll-marker.mjs` (no imports) holds the
module-roll depth counter, `withModuleRoll` and the `preCreateChatMessage` handler that sets `flags.pf2e-dungeon-crawl.moduleRolled`
while the module rolls. `human-combat-sounds.mjs` (pure; imports `dungeon-sound.mjs`'s slot builders, `sound-slots.mjs`'s
`spellDamageType` and `npc-own-event.mjs`'s `attackIsSneakAttack`) maps a chat message to a slot key. `human-combat-sound-hook.mjs`
(imports those, plus `dungeon-sound.mjs`'s new `playSlotKey`) builds the active-GM `createChatMessage` handler and
`registerHumanCombatSounds`, which `module.mjs` calls through `safeRegister` with `isModuleCombat`. `dungeon-combat.mjs`,
`combat-primitives.mjs`, `combat-leaves.mjs` and `combat-leaves-4.mjs` import only `withModuleRoll`, wrapping each function that
plays a Strike, spell or heal sound; `tests/module-roll-marker-sites.test.mjs` pins that list.

#2974 adds `spell-cast-sounds.mjs` (pure, zero imports; imported by `sound-slots.mjs` and `human-combat-sounds.mjs`): the cast
category slots (`CAST_SLOTS`), the ordered trait rules, the reviewed slug overrides and `castSlotForSpell` / `castSlotForMessage`,
which map a spell cast card (`flags.pf2e.origin.type` "spell", no `context`) for a spell that rolls nothing to a slot.
`sound-slots.mjs` registers each cast slot in `SLOT_FALLBACK` with the fallback slot `spellHit` (empty pool, bundled
`card-arcane.ogg`); `human-combat-sounds.mjs` calls `castSlotForMessage` only when the message has no `context`;
`human-combat-sound-hook.mjs` now plays through `dungeon-sound.mjs`'s `playReactionSound` (slot, else its fallback). The module's
own no-roll casts post an unmarked cast card, so the same hook plays them; there is no call from `dungeon-combat.mjs`.
`tools/audit-spell-sounds.mjs` (Node only; imports the mapper) regenerates `tests/fixtures/spell-sound-audit.json`, the ratchet.

#2088 adds Blood Soak and Bloodletting. `npc-own-event.mjs` imports `corpses.mjs` (`withDamager`) and, in
`applyTrackedDamage`, records each attacker that removed HP in the combat's `damagers` flag (combatant ids only,
never a dotted key); `corpses.mjs` copies the target's list into its corpse record as `helpedKillBy`, which the new
`corpsesNear` filter reads. Blood Soak is two entries in the corpse table (effect kind `selfEffect`, corpse filters
`helpedKillBySelf` and `foeOnly`, family `corpseSelfEffect`); Bloodletting is a trigger-table entry with the new
trigger `nearbyPersistentBleed`, read from a persistent-damage chat message by `persistentBleedFrom` and emitted by
`handlePersistentBleedForBloodletting` in `dungeon-combat.mjs` (registered in `module.mjs`). #2302 adds `pending-damagers.mjs` (dependency-free, in-memory):
`beginOwnDamage` notes the attacker, `applyTrackedDamage`'s `finally` and `abortOwnDamage` settle it (a 60 s prune backs that
up), and `writeCorpseRecord` merges the pending ids into `helpedKillBy`, so a defeat the system applies inside the damage call
still credits the killer. `npc-own-event.mjs` and `corpses.mjs` import it; no other new import edge.
#1858 adds `warshard-weapon.mjs`: the module flag `warshardWeapon` on a
weapon item (`true` is a GM choice, a lazily computed default applies only to an
AI-controlled Warshard Warrior), `isWarshardWeapon`/`defaultWarshardWeapon`/`rankOf`
(pf2e's own category, group and base-item proficiency maximum), and the GM Token
HUD action `module.mjs` registers beside the chariot rebuild one. It imports
`firearm-state.mjs`'s `wieldedWeapons`, and `dungeon-combat.mjs`'s
`npcSelfRequirementHolds` gains four sheet-derived predicates (`nimbusActive`,
`wieldingWarshardWeapon`, `wieldingMeleeWarshardWeapon`, `wieldingWeaponGroup`)
that `marked-target-requirements.mjs` parses from exact Requirement text.
`feat-action-shapes.mjs` now imports `marked-target-requirements.mjs` so the
offline audit stops rejecting those four predicates (it accepts nothing else, and
the allowlist stays the owner-approval gate).
#3315 adds a fifth, `hasEffect` ("You're under the effects of <Name>", names only from the reviewed `REVIEWED_EFFECT_NAMES` table in `marked-target-requirements.mjs`, which also exports `actorHasEffectSlug`); `combat-leaves-3.mjs` evaluates it and `combat-leaves-2.mjs` re-checks it when a choice feat with `requiresFeatRequirements` executes.
#1672 adds `ability-memory.mjs`, a per-combat memory (combat flag `abilityMemory`,
`{combatantId: {key: value}}`) that `dungeon-combat.mjs` writes when a reviewed
ability succeeds and reads through `npcSelfRequirementHolds`'s new
`abilityUsedSince` predicate (`npc-self-parse.mjs` parses "hasn't used this
ability since the last time it successfully used its <Name> ability"); the entry
that consumes it clears its key after resolving, and combat end clears the whole
store. Its first users are the Skitterstitch and Skinstitch: Stitch Skin is an
ordinary `selfHeal` gated by the predicate, and Flay is a reviewed
`NPC_STRIKE_OVERRIDES` entry on the new `strikeWithBleedOnDamage` shape that sets
the memory on a hit.
#1675 adds `undying-myth.mjs` (reviewed table `data/npc-undying-myth.json`, pinned
per item by `descriptionHash`, schema `data/schema/npc-undying-myth.schema.json`):
the Mythic Point helpers for NPCs (`mythic-points.mjs` stays character-only; an NPC
spend writes `system.resources.mythicPoints.value`, re-reads it and falls back to a
`mythicSpent` flag when the write did not stick), the heal amount (`fixed` or
`halfMax`) and the offer. `dungeon-combat.mjs`'s `runFreeDeathCancels` runs it first
inside the #959 death-reaction seam (and in the system-defeat fallback) as a free
action that never marks the reaction used, so Ferocity and Final Spite stay
available for a later drop. `tools/npc-self-audit.mjs` reads the table to mark
those rows `handledElsewhere`.
#1688 adds the per-creature event log: `creature-events.mjs` (a `creatureEvents`
combat flag: the current and previous turn's actions per combatant, plus the HP of
creatures it held at its last turn end; pure `buildEvent` and the predicates
`lastActionWas`, `usedAbilityRecently`, `heldCreatureTookDamage`),
`npc-event-history.mjs` (reviewed table `data/npc-event-history-abilities.json`,
pinned per item by `descriptionHash`, schema
`data/schema/npc-event-history-abilities.schema.json`, plus the `LEFT_OUT` list of
abilities reviewed and never offered) and `npc-event-history-apply.mjs` (injected-deps
executor; #2773: its #1688 `endsOnHealing` hook pair is gone, `until-healed.mjs`'s `endsOnHealingTargets` selects both the `untilHealed` effects and the flagged conditions for the one shared pair). `dungeon-combat.mjs` writes the log at
the one `recordLastAction` funnel, offers the entries beside `swallowCandidate`
(`eventHistoryCandidate`) and executes them in `applyNpcEventHistory`;
`module.mjs` snapshots held-creature HP in the `updateCombat` hook and registers the
`preUpdateActor`/`updateActor` pair. `tools/npc-self-audit.mjs` reads the table and
`LEFT_OUT`.
#1699 adds trigger abilities through the reaction framework:
`npc-trigger-abilities.mjs` (reviewed table `data/npc-trigger-abilities.json`, pinned
per item by `descriptionHash`, schema `data/schema/npc-trigger-abilities.schema.json`,
plus `LEFT_OUT`) holds the table, the in-memory damage-source note
(`noteDamageSource`/`takeDamageSource`, so the death seam can tell who killed a
creature), Never Fall's once-a-day flag, the Warded Casting type choice and the
executors for the six abilities (Never Fall, Lifedrinker, Thus Always to Tyrants,
Numbing Strike, Warded Casting, Pallid Curse); each runs as a free action that never
spends the reaction. `npc-own-event.mjs` (injected deps, no `dungeon-combat.mjs`
import) is the own-event side: the `ownStrikeHit`, `ownSpellCast` and
`ownDamageDealt` emitters and `collectOwnEventOptions`. `npc-reactions.mjs` gains
the three triggers and six `free: true` rows, `npc-reactions-death.mjs`'s
`subjectMatches` the `killedByReactor`/level/`wasLiving` filters, and
`dungeon-combat.mjs` makes thin call-site edits (damage-source notes before the
attacker-known damage calls, the emit calls, the free-option dispatch).
`tools/npc-self-audit.mjs` reads the table for the `triggerAbility` handler.
#1686 adds the NPC own-state requirements: `npc-own-state.mjs` (reviewed table
`data/npc-own-state-abilities.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-own-state-abilities.schema.json`, plus `LEFT_OUT`) holds the pure
predicates (`wieldingTwoMelee`, `oneHandedWeaponHandFree`, `onlyWielding`, `hpBelow`,
`anyWeaponHasTrait`), the narrow worn-weapon fallback for statblock NPCs that carry
their weapon unheld, and the table lookup `parseUnsafe` consults to return an
`ownState` descriptor. `npc-own-state-apply.mjs` (injected deps) executes the
entries (AC and linked effects, Twin Parry's +1/+2 choice, Chug with its Clumsy,
No Retreat, Overtake Soul's grabbed-and-living Fortitude kill) and holds
`recheckParry`, which `module.mjs` runs from GM-only `updateItem`/`deleteItem` hooks
so a parry effect ends when its weapons change. The new requirement cases live in
`npcSelfRequirementHolds` beside the #1672/#1688 ones, and the agent turn state gains
`attackActionUsed` for `noAttackActionThisTurn`.
#1700 adds the AI spell weapon riders and Volcanic Purge: `npc-spell-weapon-riders.mjs` (reviewed table
`data/npc-spell-weapon-riders.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-spell-weapon-riders.schema.json`, plus `LEFT_OUT`) is pure apart from the table load: the seeded
Breach d20, the Breach effect source, the validator and the Divine Weapon gate. It imports `creature-events.mjs`
(the `lastActionWas { nonCantrip }` requirement predicate), `npc-prose-table.mjs` and `prng.mjs`;
`dungeon-combat.mjs` offers and applies the entries (`riderCandidate`, the Volcanic Purge pending entry in
`ability-memory.mjs`) and `npc-own-event.mjs` reads the table for Divine Weapon on `ownSpellCast`.
#1701 adds the choose-one abilities (Wicked Bite, Debilitating Strike, Precise Debilitations):
`npc-choose-one.mjs` (reviewed table `data/npc-choose-one-abilities.json`, pinned per item by `descriptionHash`,
schema `data/schema/npc-choose-one-abilities.schema.json`, plus `LEFT_OUT`) holds the pure option expansion
(`both` only after a critical hit), the save-degree-to-conditions-and-heal tables, the never-lower and
already-debilitated checks, the validator and `applyChooseOne` (injected deps). It imports `creature-events.mjs`
(predicate validation, the `target.offGuardAtHit` requirement) and `npc-prose-table.mjs`. A requirement text is
offered by `dungeon-combat.mjs` (`chooseOneCandidate`) as one `chooseOne` self candidate per option, read through the
creature event log (whose Strike event now records `targetOffGuard`); a Trigger text (Kharostan's Wicked Bite, the
Strike-hit debilitations) is a `decision: true` `free: true` reaction on `ownStrikeHit`, one reaction option per
option (`reactionCandidateId` gains an optional option key), built by `npc-own-event.mjs`. `tools/npc-self-audit.mjs`
reads the table for the `chooseOne` handler.

#1687 adds the NPC nearby-creature abilities: `npc-nearby-creature.mjs` (reviewed table
`data/npc-nearby-creature-abilities.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-nearby-creature-abilities.schema.json`, plus `LEFT_OUT`) holds the pure
`creatureNear` filters (fear-effect and listed states, emotion effects, persistent bleed,
trait-or-name), the footprint-aware range and aura-radius check, the nearest-target
choice and the table lookup. `npc-nearby-creature-apply.mjs` (no imports, injected deps)
runs the heal, the basic-save or condition rider, the linked effect and the temporary HP.
`dungeon-combat.mjs` offers the family from `computeNpcSelfEntries` before
`parseSelfAbility` (`nearbyCandidate`) and re-resolves it live in
`executeNpcSelfCandidate`; `tools/npc-self-audit.mjs` reads the table for the
`nearbyCreature` handler.
#1671 adds the NPC regeneration model: `npc-regeneration.mjs` (no imports) recognizes the
PF2e `FastHealing` rule element's turn-start chat card for NPCs and applies it once
(`onFastHealingCard`, active GM only, then `regenApplied` and `suppressDamageButtons`
on the message), marks regeneration deactivated before listed damage lands
(`markDeactivatedFor`, called from the `applyDamage` wrapper in `reaction-intercept.mjs`),
advances and clears the mark on `pf2e.startTurn`/`pf2e.endTurn`/`deleteCombat` (hooks in
`module.mjs`), and caps Dying at 3 for a regenerating character (`raiseDyingCapped`,
used at the two dying sites in `dungeon-combat.mjs`). `isRegenerationActive` also backs
the `regenerationActive` requirement, which `npc-self-parse.mjs` parses and
`npcSelfRequirementHolds` evaluates, so Forced Regeneration is an ordinary `selfHeal`.
#1684 adds the NPC drain family: `npc-drain.mjs` (reviewed table `data/npc-drain-abilities.json`,
36 entries pinned per item by `descriptionHash`, schema `data/schema/npc-drain-abilities.schema.json`,
plus `LEFT_OUT`) holds the pure drain state machine (`drainStep`: first, repeat or kill per the
text's own `killAt` and `maxDrained`), the heal split (`splitHeal`, the excess over max HP
becoming temporary HP) and the table lookup. `npc-drain-apply.mjs` (injected deps) runs the
Athletics check, the condition changes, the heal and the kill, and Slurp Blood's damage.
`dungeon-combat.mjs` offers the family from `computeNpcSelfEntries` before `parseSelfAbility`
(`drainCandidates`, one entry per legal victim: helpless, bleeding or the fangs-Strike target)
and re-resolves it live in `executeNpcSelfCandidate`; `tools/npc-self-audit.mjs` reads the table
for the `drain` handler.
#2230 adds the cost-scaled area save table (the Giant Ant Army's Mandible Frenzy): `npc-cost-scaled-area-save.mjs` (reviewed
table `data/npc-cost-scaled-area-saves.json`, schema `data/schema/npc-cost-scaled-area-saves.schema.json`, pinned by
`descriptionHash` and the holder's name) holds the validator, loader and `costScaledEntryFor`; `mandible-frenzy.mjs` offers one
vocabulary entry per affordable action count and executes it (damage rolled once, a basic save per enemy in the emanation,
via a deps bag `dungeon-combat.mjs` builds; #3270 adds the emanation geometry from `combat-leaves-2.mjs`'s `creaturesInEmanation`, measured from every segment of a troop, and `troop-segments.mjs`'s `segmentLabel`, never `dungeon-combat.mjs`; a row with `oncePerRound` (the Orc Skullcrushers' Crush Skulls) is stamped with the round it ran in through `usedThisRound` / `stampRound`) and `mandible-frenzy-record.mjs` keeps the
combat flag of creatures that failed, for #2229. `module.mjs` clears the record at the end of the army's turn. #3840 adds `cost-scaled-push.mjs` (imports `combat-leaves-4.mjs` for `pushTokenAwayWithSteps`, `combat-primitives.mjs` and `troop-segments.mjs`, never `dungeon-combat.mjs`), the push of a row with `pushOnFailure` (the Dancing Night Parade's Wasshoi! Wasshoi!), called once from `executeCostScaledAreaSave`.
#2799 adds Swarming Bites (the Mandragora Swarm and the Flea Swarm): `swarming-bites.mjs` (reviewed table `data/npc-swarming-bites.json`,
schema `data/schema/npc-swarming-bites.schema.json`, pinned by `descriptionHash` and the holder's name) holds the validator, loader,
`swarmingBitesEntryFor`, the offer and the executor (one damage roll, a basic Reflex save per enemy sharing a square with the swarm,
exposure to the row's `afflictions.mjs` affliction on a failed save, and the Mandragora's Blood Drain fired through the grab-save
`requires: "swarmingBites"` entry once per damaged victim). It imports `afflictions.mjs`, `npc-grab-save.mjs`, `npc-prose-table.mjs`
and `combat-primitives.mjs`; its combat helpers come in through a deps bag `dungeon-combat.mjs` builds, so it imports nothing from the
core. #2993 grows the row with optional fields (a damage list with persistent entries, `audience`, per-degree `degrees`, `tempHpFromDamage`,
`untilHealed` conditions, `gmNote`) and adds three imports, all leaves of the combat core: `hazard-routine-save.mjs` (`addPersistentDamage`),
`npc-basic-burst.mjs` (the basic-save persistent scale) and `until-healed.mjs` (`applyUntilHealed`); the one new dep, `applyDegree`
(`applyNpcAbilityDegree`), comes through the bag. The Flea Swarm's Suck Blood is an event-history row whose `targets: "damaged"` rider reaches every creature the bites damaged.
#3385 adds `area-damage-option.mjs`, a leaf that imports nothing and never `dungeon-combat.mjs`: `areaDamageOptionsFor({ item, text, area })` returns `["area-damage"]` when a spell has an `area` and a damaging effect (pf2e's own rule), an NPC ability's `@Damage` lists `options:area-damage`, or the caller names its own area shape. Every `applyBasicSaveDamage(...)` caller passes the result as `rollOptions` (a Set inside `applyBasicSaveDamage`, #3249) or carries a `// not-area: <reason>` marker; `tests/area-damage-guard.test.mjs` scans `scripts/` for it. Importers: `blood-engorged.mjs`, `mandible-frenzy.mjs`, `swarming-bites.mjs`, `npc-aura-save.mjs`, `conflagration-walk-feat.mjs`, `trick-shot.mjs`, `combat-leaves.mjs` (Shoving Shield Wall's path-damage rider) and `dungeon-combat.mjs`. #4005 adds its sibling `area-effect-option.mjs` (also a leaf): the `area-effect` roll option for a module-rolled save of any type against an item with an area, an inline `@Check` link carrying it, or a call site that passes its own `area`; `rollSaveWithReactions`, `rollNpcAbilitySaveDetailed` and the trap save call it.

#3636 / #3635 add `damage-link-options.mjs`, a leaf that imports nothing and never `dungeon-combat.mjs`: `parseDamageLink(text)` reads the first `@Damage[<formula>[<type>](|options:<list>)?]` enricher (one dice term with an optional `+/-N`, parentheses allowed, one lowercase type) and `parseBasicCheckLink(text)` the first `@Check[<save>|dc:N|basic(|options:<list>)?]`; an empty list, a second `|options:` or any other extra segment returns null, so callers fail closed. `iwr-adjustments.mjs` (`parseErosionAura`, so Avatar of Yig's `options:area-damage` / `options:area-effect` aura parses and carries `rollOptions`), `npc-aura-linked-abilities.mjs` (`siblingDamageOf`, whose `basicDamage` gains `rollOptions`, which `applyAuraBasicDamage` forwards to `applyBasicSaveDamage`: only what the aura text states, never an invented `area-damage`) and `npc-move-parse.mjs` (the `@Damage` patterns accept the tail, dropped from the flattened text) import it.
#2981 adds the Pleroma's Generate Sphere and Propel Sphere: `pleroma-spheres.mjs` (reviewed table `data/npc-pleroma-spheres.json`, schema
`data/schema/npc-pleroma-spheres.schema.json`, pinned by `descriptionHash`, the holder's name and the item's own `@Check`, `@Template` and `@Damage`
numbers) holds the validator, loader, `pleromaEntryFor`, the offers (one Generate Sphere entry per kind with none active; one Propel Sphere entry per
active sphere, oblivion first), both executors, the creation explosion and its own lifetime sweep. A sphere is a one-square Region flagged
`pleromaSphere` (never `spellRegion`, so `spell-region.mjs`'s sweep and combat-end removal never see it); `registerPleromaHooks` (called from
`module.mjs` through `safeRegister`) ends it on `updateCombat` / `updateWorldTime` (1 minute), `updateToken` (more than 300 feet from its owner) and
`deleteCombat` (removed without exploding). It imports `npc-prose-table.mjs`, `combat-primitives.mjs`, `placement.mjs`, `spell-region.mjs` (the
Region list reader) and `effect-trait-immunity.mjs`; its combat helpers (saves, damage with `skipIWR`, the Blinded condition, the kill path,
`creaturesInShapeAt`) come in through `dungeon-combat.mjs`'s `PLEROMA_CORE`, so it imports nothing from the core. `combat-leaves-3.mjs` imports
`pleromaEntryFor` so the reviewed Generate Sphere is not read as a report-only area save.
#2229 adds the Giant Ant Army's Grasping Mandibles and Overwhelm: `npc-army-grab-table.mjs` (reviewed table
`data/npc-army-grab-abilities.json`, schema `data/schema/npc-army-grab-abilities.schema.json`, pinned by `descriptionHash` and the
holder's name) holds the validator, loader and `armyGrabEntryFor`; `giant-ant-army.mjs` offers Grasping Mandibles after a Mandible
Frenzy that creatures failed (one Athletics check against each failing creature's Fortitude DC, capped at `troop-segments.mjs`'s
`troopSegments`) and Overwhelm per Grabbed Large-or-larger creature, executes both, and runs the turn-start hook (the pinned
creature's 2d6 piercing sting and Giant Ant Venom through the `afflictions.mjs` pipeline; the pin ends at the army's next turn).
Its combat helpers come in through a deps bag `dungeon-combat.mjs` builds, so it imports nothing from the core; `module.mjs` calls
`applyOverwhelmTurnStart` beside Erosion Aura's hook.
#2418 adds the Tor Linnorm's Pyroclastic Breath smoke rider: `smoke-cone.mjs` (reviewed table `data/npc-smoke-cones.json`, schema
`data/schema/npc-smoke-cones.schema.json`, pinned by `descriptionHash`; imports `npc-prose-table.mjs` and `spell-region.mjs`) holds the
validator, loader, the cone geometry and the Region data, and `smoke-cone-execute.mjs` records the smoke after the breath (one cone Region
carrying `spell-region.mjs`'s own `spellRegion` flag, so its expiry sweep and combat-end removal delete it), blasts the extra damage once at the
breather's next turn start and rolls the Blinded save at a creature's turn end. It imports no core: `dungeon-combat.mjs` passes `SMOKE_CORE` and
calls it from the breath branch of `applyAgentDecision`, `runSaveOutcomeTurnStart` and `runSaveOutcomeTurnEnd`.
#2023 adds the grabbed-creature save abilities (Take Root, Crush Chitin, Suck Innards): `npc-grab-save.mjs`
(reviewed table `data/npc-grab-save-abilities.json`, 5 entries pinned per item by `descriptionHash`, schema
`data/schema/npc-grab-save-abilities.schema.json`; an entry also needs the item's own `@Check` DC and `@Damage` formula to
match) holds the validator, loader, `grabSaveEntryFor` and the pure offer rule `grabSaveTargets` (a creature held by THIS
user, read from the live grab record, or any Grabbed/Paralyzed/Restrained/Unconscious opponent for Suck Innards).
`npc-grab-save-apply.mjs` (injected deps) runs the basic Fortitude save, the damage, Take Root's condition and kill (reusing
`npc-drain.mjs`'s `drainStep`, but healing on every failure), Crush Chitin's -2 AC effect and Suck Innards' damage-threshold
heal. `dungeon-combat.mjs` offers the family from `computeNpcSelfEntries` before `parseSelfAbility` (`grabSaveCandidates`),
re-resolves it live in `executeNpcSelfCandidate`, and applies Crush Chitin's "ignore the first 5" of resistance through
`iwr-adjustments.mjs`'s `withIwrAdjustments` for that one application; `tools/npc-self-audit.mjs` reads the table for the
`grabSave` handler.
#2367 adds the Blood Drain family to the same table (`ability: "bloodDrain"`, 11 more entries; an optional save, `tempHp`,
`untilHealed`, `livingTarget`; the left-out texts are `BLOOD_DRAIN_LEFT_OUT`): `npc-blood-drain-apply.mjs` (pure, injected deps; imports
only `npc-grab-save-apply.mjs`'s `basicSaveMultiplier`) runs the optional save, the damage, Drained until healed and the temp HP, and
reads a target's traits and "living"; `until-healed.mjs` (imports `condition-uuid.mjs` only) owns the module-managed
`Effect: Drained until healed` and the `preUpdateActor`/`updateActor` pair that deletes it on any HP rise (registered by
`module.mjs`). `dungeon-combat.mjs`'s `applyNpcGrabSave` dispatches `bloodDrain` entries to `applyBloodDrain`, and
`combat-leaves-3.mjs`'s `grabSaveCandidates` passes the living and already-drained readers.
#2368 adds the last-action Blood Drains to the same table (`requires: "lastStrike"`, `lastStrike.limb`, `bloodTarget`, `condition`, `selfHeal`,
`untilHealed.when`; 3 entries: the Void Zombie Blood Drain texts and the Giant Bloodseeker's): `blood-target.mjs` (pure; imports
`npc-strike-shapes.mjs`'s `lastActionSatisfies` only) answers "the Strike's target" (`lastStrikeTargetId`, from the turn state's `lastAction`)
and "has blood" (`hasBlood`: not immune to bleed), and `grabSaveCandidates` passes both readers to `grabSaveTargets`;
`npc-blood-drain-apply.mjs` gained the no-damage, `selfHeal` and plain-`condition` paths.
#2369 adds the five other Drain Blood abilities to the same table (`ability`: `sabosanDrain`, `drainberryDrain`, `strangleDrain`,
`fulthrethuDrain`, `anophilexDrain`, each with a `variant` object; new requirements `heldRestrained`,
`adjacentRestrainedOrUnconscious`, `strikeRider`): `npc-drain-variants.mjs` (pure; imports `npc-prose-table.mjs` only) holds their
validator, matcher (the item's own `@Check` DC, not basic, and `@Damage`), offer rule and offer text, and `npc-grab-save.mjs` delegates
to it in one line each; `npc-drain-variants-apply.mjs` (pure, injected deps; imports `npc-drain.mjs`'s `drainStep` and the variants
module, and `hear-and-understand.mjs`'s `restrictedQuickenedSource`, #2370) runs the Sabosan, Drainberry Bush, Strangleroot, Fulthrethu and the Middenworm, called from `applyNpcGrabSave`. The Anophilex has no candidate:
`drain-blood-rider.mjs` (imports `npc-grab-save.mjs`, `npc-drain-variants.mjs` and `hear-and-understand.mjs`) runs after its jaws
Strike hits a bleeding creature, from the two rider call sites in `dungeon-combat.mjs`, and `dungeon-strike-riders.mjs` no longer posts
the GM reminder for it.
#2790 adds `strike-target-riders.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash`; never imports `dungeon-combat.mjs`) and the reviewed table
`data/strike-target-riders.json`: a jaws (Anophilex Drain Blood) or fangs (Ileosa's Shell Blood Feast) Strike against a creature taking persistent bleed
damage gets the row's note in its summary and `preferred: true`. `agent-candidates.mjs` imports `riderMatches` and `riderNote` (`buildStrikeCandidates`
takes `riders`, `buildCandidateList` passes them through); `dungeon-combat.mjs` loads the table, adds `conditionFacts` (`conditionFactsOf`) to each
opponent view and passes `riderFor(combatant.actor)`. The decision providers see only each candidate's `summary`, so the note is what the model reads.
#1917 makes a grab hold belong to a limb: `dungeon-strike-riders.mjs` gains the one release helper `endHold` (record, carry block and the condition the grab applied,
unless another grabber's record still holds the captive) and `grab-limb-holds.mjs` (imports `dungeon-strike-riders.mjs` only; never `dungeon-combat.mjs`) reads which
captive each Grab Strike holds; `buildStrikeCandidates` takes `grabHolds` (passed by `buildCandidateList`; `dungeon-combat.mjs` calls `grabHoldsOf`) and says what a Grab releases.
#2805 ends a grab when the grabber can no longer hold: `dungeon-strike-riders.mjs` gains `releaseGrabsOf` (one release per grabber at a time, a repeat joins the running one, through `endHold`), `announceReleased` and `releaseLine` (one chat line per released captive), and the three hook bodies `handleGrabberUnconscious` (a `createItem` of the Unconscious condition), `handleGrabberLeftCombat` (`deleteCombatant`) and `handleGrabberDefeated` (`updateCombatant` defeated). `module.mjs` imports them (a new edge) and registers each, caught; `dungeon-combat.mjs`'s defeat path calls `releaseGrabsOf` in place of `clearGrabsInvolving`. No new file.
#2371 adds the Omox Slime Pool's Smothering Grasp to the same table (`ability: "smotheringGrasp"`, `blinded` and `holdBreath` objects):
`smothering-grasp.mjs` (pure; imports `npc-drain-variants.mjs`'s matcher and `condition-uuid.mjs`) holds its validator, matcher, offer rule,
offer text, the Blinded effect source and `applySmotheringGrasp`, and `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` delegate to it in one
line each; `smothering-grasp-live.mjs` (imports `save-outcome-effects.mjs` and `npc-ability-parse.mjs`) builds its live deps (the Blinded
effect, `createRemainingAir` flagged `whileGrabbed`, "breathes", "already Blinded by it"), spread into `applyNpcGrabSave`'s deps in
`dungeon-combat.mjs` and read by `combat-leaves-3.mjs`'s `grabSaveCandidates`. `while-grabbed.mjs` (imports `breath-hooks.mjs`) ends every
`saveOutcome.whileGrabbed` effect when the last Grabbed or Restrained condition is deleted (a `deleteItem` listener registered by `module.mjs`),
and `save-outcome-hooks.mjs`'s turn-end air tick calls the same sweep; `breath-hooks.mjs`'s `dropToZero` flags the suffocation marker it starts
from flagged air.
#2730 adds the Bergworm's Gnaw (`ability: "gnaw"`, `requires: "heldGrabbedByLimb"`, a two-part `damage` list and a clumsy `untilHealed`):
`npc-gnaw.mjs` (pure, imports nothing) holds its validator, matcher, offer rule (the live grab record's `limb`, read through a new
`heldLimbs` dep in `combat-leaves-3.mjs`'s `grabSaveCandidates`) and offer text, and `npc-gnaw-apply.mjs` (imports nothing) runs the piercing
and cold parts as two damage applications and gives Clumsy through `until-healed.mjs`, which now takes any condition slug; `npc-grab-save.mjs`
and `npc-grab-save-apply.mjs` delegate to them in one line each. `hp-tier-effect.mjs` (imports `npc-prose-table.mjs` and `condition-uuid.mjs`)
owns Shadow's Displeasure: a reviewed table (`data/npc-hp-tier-effects.json`), the module-flagged effect granting Clumsy, Stupefied and
Unconscious by HP tier, and the `updateActor` / `createCombatant` pair that `module.mjs` registers through `safeRegister` beside the
until-healed pair.
#3041 adds the Demom's There, There (heal 10 on the held creature) as a `heldHeal` entry of the same table: `npc-held-heal.mjs` (pure; imports
`effect-trait-immunity.mjs` and `combat-primitives.mjs`'s `hpMissing`) holds its validator, matcher, offer rule (a creature this user holds Grabbed, within reach
(the `heldIds` dep `grabSaveCandidates` already passes), not immune to the ability's emotion / mental traits and with Hit Points missing, #3122: the
`effectTraits` dep) and offer text, and `npc-held-heal-apply.mjs` (imports `npc-held-heal.mjs` and `effect-trait-immunity.mjs`) re-checks both and heals the target through a `healTarget` dep (`dungeon-combat.mjs` builds it
from `applyNpcSelfHeal`'s `target` option); `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` delegate to them in one line each. Yurgak's Consume Flesh
is a `healAndEffect` entry of the corpse table (`npc-corpse-table.mjs`, family `corpseHealEffect`): `npc-corpse-heal-effect.mjs` (imports nothing) runs
the heal, then the linked bestiary-effects item (+1 status to skill checks, 1 minute of world time) and the memory sentence as narrative; the executor
dispatch in `dungeon-combat.mjs` is one call-through line. `npc-corpse-table.mjs` also lists the reviewed never-offered requirement abilities that
`tools/npc-self-audit.mjs` marks `correctlyNeverOffered` in the golden.
#2764 adds the Yellow Musk Creeper's Bore into Brain as a `boreIntoBrain` entry of the same table (its own `boreEntry` shape in the schema): `bore-into-brain.mjs`
(imports `npc-ongoing-effects.mjs`'s `ongoingOf` and `effect-trait-immunity.mjs`) holds its validator, matcher, offer rule (a Small, Medium or Large humanoid within reach that is
Unconscious or carries a Spray Pollen record, not immune to the ability's mental trait, not already at Stupefied 5), offer text and the executor (the Fortitude save,
Stupefied 1 / 2, the value rising on later failures through a module marker effect, the thrall note at Stupefied 5 as a card note and a GM note); `npc-grab-save.mjs`
and `npc-grab-save-apply.mjs` delegate to it in one line each, and `dungeon-combat.mjs` is untouched. The same issue gives the ongoing-effect table (`npc-ongoing-effects.mjs`,
`npc-ongoing-execute.mjs`, `ongoing-schedule.mjs`) the Spray Pollen row: a `line` shape and a `shapes` list (`linePlacements` in `npc-ongoing-execute.mjs` is pure geometry,
a 5-foot-wide line from the source), `repeat: { atTurnEnd: true }` (`runTurnEnd` rolls the carrier's new save; a success grants the 24-hour immunity through the new
`setImmunity` dep of `ONGOING_SCHEDULE_CORE`) and `attacked.by: "anyone"` (`onAttackedByAnyone`, reached from `handleOngoingAttack`, which `combat-leaves-4.mjs` now calls
with an `alliesOf` reader). The Snapdrake's Spray Pollen rows are in `data/npc-save-overrides.json`: the JSON table gains an expose-only degree `effects` field and a
`basicPassFail` descriptor flag (`npc-save-overrides-table.mjs`, one read in `npc-ability-parse.mjs`), and `data/npc-afflictions.json` the three pollen afflictions.
#2763 adds the Unrisen family's Death Grip and the Baykok's Devour Life as `deathGrip` / `devourLife` entries of the same table: `curse-abilities.mjs`
(pure; imports `npc-prose-table.mjs`, `until-healed.mjs`'s `untilHealedSource`, `curse-common.mjs`, `death-curse.mjs` and `wasting-curse.mjs`) holds their
validator, matcher, offer rule (a living creature the user holds Grabbed or Restrained; an adjacent living humanoid that is Paralyzed, Restrained or
Unconscious, for a baykok that carries the pinned Wasting Curse text; uncursed targets first; a curse-immune creature never) and offer text;
`death-curse.mjs` and `wasting-curse.mjs` (each imports `curse-common.mjs` only) are the executors and the two flagged module effects (the Doomed 1 curse, the
wasting curse and the baykok's 1-hour temporary-HP effect); `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` delegate to them in one line each, and
`dungeon-combat.mjs` is untouched (the executor's `deps` already carry every step). `curse-common.mjs` (imports nothing) reads effects off an actor and
an actor's curse / death-effects immunity by type, as the system does. `cursed-healing.mjs` (imports `curse-common.mjs` and `death-curse.mjs`) is its own
`applyDamage` wrapper, installed on every client from `module.mjs` (the GM-only one in `reaction-intercept.mjs` never sees a player's own Heal click),
which halves a heal on a cursed creature when the card's item traits (or `item:trait:` roll options) show the curse's traits. #3228 and #3277: `heal-args.mjs` (pure, imports nothing) builds the argument object of every module-driven heal (`healApplyArgs`: a negative amount, the source item and its `item:trait:<t>` roll options, `skipIWR` only when true), so this wrapper and the Suspend Soul seam can read the healing traits; the battle-medicine, ally-effect, reaction and spell-heal call sites (and the NPC heal helpers) import it, `dungeon-combat.mjs` keeps one argument line per site, and `tests/heal-args-guard.test.mjs` fails on a new negative `applyDamage` that bypasses it. `curse-passives.mjs` (imports
`npc-prose-table.mjs`) is the pinned table `data/npc-curse-passives.json` (Opkherab's Death Grip, the Wasting Curse); `opkherab-grab.mjs` (imports
`dungeon-strike-riders.mjs`'s `onGrabRecorded`, `curse-passives.mjs` and `curse-common.mjs`) fires Opkherab's passive from every `recordGrab`, its deps built in
`module.mjs` from `rollSaveWithReactions` and `applyConditionWithReactions`. `curse-hooks.mjs` (imports the three curse modules) registers `deleteItem` (Doomed
gone ends the Death Grip curse; the baykok's temporary HP end with their effect), `createItem` (the unrisen GM note) and `pf2e.restForTheNight` (the
wasting-curse save, which pf2e fires after it has already lowered Drained) through `safeRegister` beside the until-healed pair.
#3229 adds `curse-rest-relay.mjs` (imports `curse-common.mjs`, `wasting-curse.mjs` and `curse-hooks.mjs`, never `dungeon-combat.mjs`): `pf2e.restForTheNight` fires
only on the client that ran the rest, so a player's own Rest for the Night never reached the GM-only handler. A player-side `pf2e.restForTheNight` listener
(`registerCurseRestHook`, through `safeRegister` from `module.mjs`) sends the closed message `{ type: "curse-rest", actorId }` on the module socket when the
character carries a wasting curse; the active GM's receiver (`registerCurseRestSocket`, registered at `ready` through `safeRegister`) validates the sender's
ownership, the actor type and the curse, skips a rest `curse-hooks.mjs` already handled (its new `handledRecently` / `markHandled` record, which the GM's own
rest hook also writes), waits a settle delay so the rest's `deleteItem` for Drained reaches the GM client, then calls `onRest`.
#2746 adds the Drainberry Bush's and the Strangleroot's Drain Blood riders: `blood-engorged.mjs` (imports `npc-prose-table.mjs`,
`combat-primitives.mjs`, `mandible-frenzy.mjs`'s now-exported `enemiesInEmanation` and `npc-trample.mjs`, never `dungeon-combat.mjs`) holds the Blood Engorged
effect (a 1-hour world-time module effect that carries pf2e's own `Immunity` rule element, `mode: "remove"` / `type: ["bleed"]` (#3237), so the derived immunities lose
bleed on every damage path and regain it when the effect ends; the old `flags.iwrAdjustments` bypass is gone, though `iwr-adjustments.mjs`'s `effectAdjustments` still serves
other effects) and `sweepEngorgedRules`, which `module.mjs` imports and runs at ready through `safeRegister` (active GM only) to add that rule to an effect made before it
existed, the reviewed Blood Spray table `data/npc-blood-spray.json` (schema `data/schema/npc-blood-spray.schema.json`,
pinned by `descriptionHash` and the holder's name) and the Blood Spray offer and executor (a `bloodSpray` family `dungeon-combat.mjs` offers beside the cost-scaled
area save and dispatches in `executeNpcSelfCandidate`, through the same deps bag); `npc-condition-expiry.mjs` (no imports, #2727; imported by `dungeon-combat.mjs`, `module.mjs` and `blindheim-light.mjs`) is the combat-free expiry store: the actor flag `npcConditionExpiry` is written by `applyConditionWithReactions` when no combat holds the target and swept on `updateWorldTime` and at `ready`; `drain-decay.mjs` (no imports) holds the `Drained decays hourly` marker and the
`updateWorldTime` hook `module.mjs` registers through `safeRegister` beside the until-healed pair; `drain-blood-riders.mjs` (imports `npc-heal-records.mjs`,
`npc-own-state.mjs`, `npc-prose-table.mjs`, `blood-engorged.mjs` and `drain-decay.mjs`) builds the three deps `npc-drain-variants-apply.mjs` takes
(`growBerries`, `createEngorged`, `markDrainDecay`), spread into the variant deps in `dungeon-combat.mjs`.
#2766 adds the Quintessivore's Suspend Soul and the Balisse's Brand of the Impenitent: `suspend-soul.mjs` (imports `npc-prose-table.mjs` and
`combat-primitives.mjs`, never `dungeon-combat.mjs`) holds the shared reviewed table `data/npc-suspend-brand.json` (schema
`data/schema/npc-suspend-brand.schema.json`, pinned by `descriptionHash`, the holder's name and the item's own save numbers), the Suspend Soul offer and
executor (a `suspendSoul` family `dungeon-combat.mjs` offers and dispatches through the same deps bag as Blood Spray; `combat-leaves-3.mjs` skips the
reviewed item in the report-only save list), the 10-minute module effect with its frozen HP and dying value, and the guard: a `preUpdateActor` strip of the
HP and dying writes with an `updateActor` revert backstop, a `preUpdateItem` / `preDeleteItem` / `preCreateItem` guard on the dying condition item (dying is a
condition item in pf2e), an `applyDamage` wrapper (`installSuspendHealingWrapper`, on every client like `cursed-healing.mjs`) that rolls the new Will save for
magical healing, and an `updateWorldTime` expiry sweep, all registered by `module.mjs` through `safeRegister`; `until-healed.mjs` ignores its revert option.
`brand-of-impenitent.mjs` (imports `suspend-soul.mjs`, `combat-primitives.mjs` and `npc-skill-reactions.mjs`) holds the Brand offer and executor (a `brand`
family), the pack effect with its save-dependent duration and `flags.iwrAdjustments` (a 2-point cut to all resistances that `iwr-adjustments.mjs`'s
`effectAdjustments` reads, now also honouring an effect's own `iwrAdjustmentsUntil` stamp and pf2e's `isExpired`) and the GM's "refused to repent" toggle on the
target's combatant (`repentMenuItem`, a combat tracker context entry `module.mjs` adds).
#2738 adds Attach and the eight attached drains (Blood Drain x6, Drain Water, Drain Fat; `requires: "attachedTo"`, added to `REQUIRES` and
`BLOOD_DRAIN_REQUIRES`): `attach-record.mjs` (imports `force-hostility.mjs` and `area-move.mjs`) is the record, a Combat flag `attachRecord`
keyed by the attacher's combatant id (not an entry of the grab record, whose readers all take a Grabbed or Restrained host), with
`attachedHostOf` as the one stale-proof reader; `npc-attach.mjs` (imports `npc-prose-table.mjs`) holds the reviewed table
`data/npc-attach-abilities.json`, its validator, matcher and left-out list; `attach-rider.mjs` (imports the two above, `condition-uuid.mjs`,
`area-move.mjs`, `placement.mjs`, `pathfinding.mjs` and `combat-primitives.mjs`, never `dungeon-combat.mjs`) is the on-hit rider, the Off-Guard
effects, following the host, the bleed, the host's Escape and `registerAttachHooks` (`updateToken`, `createChatMessage`, `updateCombatant`,
`deleteCombatant`, `deleteCombat`; no socket), registered by `module.mjs` through `safeRegister`. `dungeon-combat.mjs` gets call-through lines at
the two Strike seams, the defeat path and the escape dispatch, `combat-leaves-3.mjs` the `attachedHostId` dep of `grabSaveCandidates`,
`combat-leaves-4.mjs` the held-escape entry and the `pushTokenAway` hook, and `dungeon-strike-riders.mjs` skips the GM reminder for a reviewed
Attach through `attachRiderHandled`.
#2968 adds the generic Escape for a creature held by a recorded grab: `escape-grab.mjs` (imports `dungeon-strike-riders.mjs` for `currentGrabTargets` and `endHold`,
`combat-primitives.mjs`, `area-move.mjs` for `executeEscapeMist` and `escape-map.mjs` (#3161); never `dungeon-combat.mjs`) builds one `escapeGrab`
candidate per holder (an AI creature only, DC from the hold's own `escapeDc` or the grabber's Athletics DC), executes it with the multiple attack
penalty and releases that one holder through `endHold`, and keeps a per-round critical-failure block in the Combat flag `escapeGrabBlocked`.
`combat-leaves-4.mjs` gets the held-escape entry, `dungeon-combat.mjs` one dispatch branch and `agent-candidates.mjs` the one-attack turn-state line.
#3505 adds `escape-crit-fail-reaction.mjs` (Foundry-free, no imports): `escapeRollTriggersReaction` (a critical failure of a skill roll, never the unarmed attack) and `runEscapeCritFailReaction`, which runs the grabber's Savage / Tear Flesh reaction for the module's own Escape roll, which posts no `action:escape` card for `handleEscapeCritFail` to read. `escape-grab.mjs` imports the predicate and calls its `onCritFail` dep after the Escape card; `dungeon-combat.mjs`'s `escapeGrab` branch passes the collector, resolver and counter-Strike executor.

#3507: `chaotic-spell.mjs` also imports `combat-scoped-effect.mjs` (`withModuleEndsWithCombat`): the pack's Chaotic Spell Speed effect carries no module flag, and `effect-start-stamp.mjs` only re-stamps an effect that does, so pf2e's own `_preCreate` left the target's initiative as `system.start.initiative`; the effect now carries the module flag and ends at the end of the caster's next turn.

#3517 adds `clear-flag.mjs` (Foundry-free, no imports): `clearFlag(doc, scope, key, empty)` is `unsetFlag`, plus, for an unlinked token's synthetic actor (`isToken`) whose flag still reads back, a write of the flag's empty form (`false`, `[]` or `null`), because Foundry 14's `ForcedDeletion` is not applied to a token delta. Every actor-level `unsetFlag` in `scripts/` (willing, stolen items, bond, aura, antagonize, form state, technology control and the rest) now calls it; `dungeon-combat.mjs` only imports it. #3696 adds `fly-speed.mjs` (Foundry-free, no imports): `hasFlySpeed(actor)` reads the prepared `system.movement.speeds.fly.value` (any source), falling back to the source `otherSpeeds` only for an unprepared actor; `combat-leaves.mjs`' `landAfterTimedFlight` (#1743) uses it, so a creature whose fly Speed is granted by another effect stays aloft when Ride the Moonbeams ends. #3696 also adds `timed-hook-trace.mjs` (Foundry-free, no imports): `traceTimedHook(reason, key)` names each early exit of the timed self-state delete hook once on the console, and `actorGoneAfterDelete(actor)` is the hook's token-aware "the actor is gone" check (an unlinked token's synthetic actor has the base actor's id, which is not a key of its collection); `combat-leaves.mjs`, `combat-leaves-2.mjs` and `combat-leaves-3.mjs` import it. #3775 makes it the one reader: it also exports `flySpeedOf(actor)` (the prepared value, else the source or pack-shaped `otherSpeeds` value, else 0) with `hasFlySpeed = flySpeedOf > 0`, and `npc-carry.mjs` and `called-shot.mjs` import it in place of their private copies; `tests/fly-speed-reader-guard.test.mjs` fails when another `scripts/` file reads `speeds.fly` or `otherSpeeds` itself (allow-list: `mount.mjs`, `npc-summon.mjs`, `form-strikes.mjs`, each with its reason).

#3489 adds `troop-effect-verdicts.mjs` (Foundry-free, no imports, imported only by its tests): `TROOP_EFFECT_VERDICTS`, one frozen `{ family, file, verdict, reason }` row per persistent effect creator, `wire` (the effect persists and a later read can come from whichever segment is attacked, asked or rolled, so the creator goes through `createCopiesOnEachSegment`) or `oneActor` (a transient wrapper, a stateful record, a display-only mirror, or a creator no troop can reach). The wired creators are `castBuffSpellAndApply`, the Disarm and tinker effects and Cover Fire's ranged penalty in `dungeon-combat.mjs` (call lines only), `applyRevealingLight` in `combat-leaves.mjs`, and `until-healed.mjs` (which now imports `troop-segments.mjs`); the timed creators (`npc-ended-by-execute.mjs`, `sound-mimicry.mjs`, `false-foe.mjs`) already went through `createTimedEffectFromRules` (#3445). #3491 adds `effectOnTarget` to `data/npc-check-abilities.json` (read by `checkAbilityEntry` in `combat-leaves-2.mjs`, with `checkKind` and `targetMode`), which `singleCreatureNonDamaging` in `troop-segments.mjs` uses to leave a troop out of the check abilities that put an effect on one creature.

#3326 adds `marshal-stance-riders.mjs` (never imports `dungeon-combat.mjs`): the Marshal's Devrin's Cunning Stance rider. `onDevrinsAttack` runs on the active GM client from one `createChatMessage` hook (`registerMarshalStanceHooks`, registered in `module.mjs`), reads a Strike card's own `target:condition:off-guard` option and success outcome, finds the attacker through `findCombatantForSpeaker` and the victim through `combatantForTokenId`, and when the attacker carries the stance effect locks the victim's reaction for the round with `markReactionUsed` from `combat-leaves.mjs` (a player character only gets a GM whisper); `primitives` supplies `isStrikeAttackContext` and `isActiveGmClient`. The Strategist Stance rider is in the same file: `onStrategistRecall` (also on `createChatMessage`) reads a successful Recall Knowledge card (`isRecallKnowledgeCard` from `monster-hunter.mjs`), takes the creature from the card, the module's own `RECALL_TARGET_OPTION` roll option (defined in `combat-primitives.mjs` and added by `runRecallKnowledge` in `combat-leaves.mjs`, because the live card has no target) or the author's single hostile target, and creates a per-attacker Off-Guard effect (the `executeTargetEffectFeat` shape: a TokenMark plus an `EphemeralEffect` of `OFF_GUARD_CONDITION_UUID` from `feat-action-shapes.mjs`) on the marshal and on each ally from `combatantAllies` whose aura copy came from it, once per marshal per turn; `consumeStrategist` deletes them on the first attack on that creature by a holder, and a `deleteItem` hook deletes a marshal's marks when it leaves the stance. A secret Recall Knowledge (the system's own: whispered, no outcome, no DC, no target) posts one GM-only card with a button per living hostile creature; the button is bound on `renderChatMessageHTML` and marks through the same path as the automatic rider (#3326).

#3458 adds `scratch-hazard-turn.mjs` (imports `scratch-hold-ai.mjs` for `aiTurnsHeld`, `scratch-rewards.mjs` for `isRealPlayScene`, `hazard-turn-runtime.mjs` for `playHazardTurn` and `hazard-turn.mjs` for `isHazardCombatant`, `routineFor` and `routineTargets`; imported by `module.mjs` only, never `dungeon-combat.mjs`), the target of `module.api.runHazardTurn(combatId, opts?)`, a test/verification entry point next to `startCombat` for the ops-verifier (the harness note: start a scratch combat with `holdAi`, then call it). It checks GM only, the scene flagged `holdAi`, not a real-play scene, the current (or `opts.combatantId`) combatant a hazard combatant and no call in flight, throwing "holdAi: ... refusing ..." before anything runs, then calls the production `playHazardTurn(combat, combatant)` unchanged and returns plain JSON: `{ ok, ran, reason, row, steps, hazard: { name, hp, id }, targets, messages, round, turn }`. Real play never calls it.

#3360: `inventive-offensive.mjs` ends Inventive Offensive, which pf2e leaves as text. The effect is on the choice-effect allow-list (`feat-effect-choices.mjs`: `endsWithCombat`, and `dropWeaponTraits` filters the trait lists per chosen weapon by trait family); `feat-effect-choices.mjs` also gains the `item:hands-held` comparison atom and pf2e's own held-hands formula for a compendium-shaped item. The leaf deletes the effect on the chosen weapon's damage card, when that weapon stops being held, and when a newer use replaces it. It imports `combat-primitives.mjs` (`isActiveGmClient`, `damageCardAttacker`), never `dungeon-combat.mjs`, and registers its hooks through `safeRegister` in `module.mjs`.

#3356: another creature's logged Strike can be a requirement. `creature-events.mjs` gains the `allyEvent` predicate (pure `allyEvents` over the logs of the actor's side, windowed on the new `turnKey { round, turn }` that `buildEvent` records: events after the same initiative slot one round earlier; an event with no turn key never matches) and `predicateProblems` validates it. New `ally-event-targets.mjs` is its board side (reads the combat's creature logs, `combatantAllies`, the strikers' trait Arrays and the current slot; imports `creature-events.mjs` and `combat-primitives.mjs`). `npcSelfRequirementHolds` and `resolveAllyBuffTargets` (`combat-leaves-3.mjs`) read it for the single-ally table's new `event-striker` target (Obvious Flattery: the ally that hit an opponent, not Deafened), and the Strike planner in `combat-leaves-4.mjs` narrows Mercy Stroke's targets to the creatures another wild hunt creature critically hit (an override in `npc-strike-shapes.mjs`). New `effect-next-roll-patches.mjs` and `data/effect-next-roll-patches.json` give a pack effect pf2e's own `removeAfterRoll` where its text says "the next roll" (hash-pinned, whole-or-nothing; applied where `applyNpcAllyEffect` builds the effect source), with the effects it deliberately leaves alone in `NOT_COVERED`.

#3480: a troop is one creature, so every condition read covers every segment actor. `troop-segments.mjs` gains `troopHasCondition`, `troopConditionValue` (the maximum across segments) and `troopConditions` (every condition item of every segment), read from the actor's own `conditions` and `itemTypes.condition` plus `actor.otherSegments`; `actorIsDeafened` is a one-line wrapper over `troopHasCondition`. `combat-primitives.mjs` now imports `troop-segments.mjs` and its `actorHasCondition`, `actorHasAnyConditionOf`, `whileConditionEnded` and `stealthDefaults.hasCondition` delegate to it, with `actorConditionValue` beside them; about forty leaf modules (the NPC ability, rider, reaction and hazard files) import the helpers directly instead of reading `actor.conditions`, `.hasCondition(` or `.getCondition(`. A read of the condition item it then changes or deletes stays per actor on purpose. `tests/troop-condition-reads-guard.test.mjs` scans `scripts/` for a new direct read and holds the allow-list of those sites with their reasons.

#3599: `incoming-attack-lifecycle.mjs` ends a defender-side effect on "the next Strike made against them" (Create Opening), which pf2e's `removeAfterRoll` cannot (it consumes on the bearer's own roll). A hash-pinned table `data/effect-incoming-attack-ends.json` names the effects; `applyNpcAllyEffect` (`combat-leaves-4.mjs`) stamps a listed one with a module flag when it builds the effect, and one active-GM `createChatMessage` handler, registered from `module.mjs`, deletes the target's stamped effects after the attack roll (either outcome; the target is read from the card's context, not the speaker). Imports `combat-primitives.mjs`, `troop-combatants.mjs` and `npc-prose-table.mjs`; never `dungeon-combat.mjs`.

#3609: Create Opening is an event-history row (rider `lastStrikeTargetEffect`: the effect goes to the opponent the last Strike hit). `extra-reaction.mjs` stamps the created effect (`stampedEffectSource`: #3599's incoming-attack stamp plus a `createOpening { sourceActorId, extraReactionSpent }` record) at the one creation seam in `applyNpcEventHistory`, and derives the Chelaxian's additional Reactive Strike reaction from that effect with no flag or timer of its own (`extraReactionAgainst`). The Strike-reaction collector, `findReactiveStrikeOpportunities` and `resolveReactions` (`combat-leaves-3.mjs`) honour it, and `executeStrikeReaction` spends it through `spendReactionFor`, extra one first. Imports `incoming-attack-lifecycle.mjs`, `combat-leaves.mjs` and `dungeon-sound.mjs`; never `dungeon-combat.mjs`.

#3602: `combat-condition-reads.mjs` is the troop-wide condition reader for `dungeon-combat.mjs` (four thin readers over `troop-segments.mjs`: `troopPresent`, `selfConditionSlugs`, `carriedCondition`, `troopConditionValueOf`; `troopCondition` returns the condition item itself, and the troop readers take `{ rethrow: true }` for a caller inside a try/catch that leaves state alone). A read there that only decides something goes through it; a read that feeds an edit, delete or per-segment create of that same item stays per-actor and carries a `// per-actor: <why>` marker, which `tests/dungeon-combat-condition-reads-guard.test.mjs` requires.

#3610: Krell's Distracting Halfling is an event-history row (rider `tumbleThenEffect`, requirement `actionsTaken`, a new predicate in `creature-events.mjs` counting the creature's current-turn log). `tumble-through.mjs` holds the reusable `tumbleThroughStep` (the system's `game.pf2e.actions.tumbleThrough` through #909's `runManeuverCheck`, the Reflex DC passed explicitly), `farSideSquare` and `placeBeyond` (a scripted `{ teleport: true }` placement on the far side of the target), and the module-built `Effect: Distracting Halfling` (a GrantItem of the Off-Guard condition) that it stamps with #3599's `endsOnIncomingAttack` from the reviewed table, whose row pins the module's own fixed description text. `tumbleThroughDeps` is spread into `applyNpcEventHistory`'s deps in `dungeon-combat.mjs` (one line); `combat-leaves-4.mjs` imports `hasDistractingHalfling` for the target choice. Imports `combat-leaves.mjs`, `combat-primitives.mjs`, `incoming-attack-lifecycle.mjs`, `troop-segments.mjs`, `condition-uuid.mjs`; never `dungeon-combat.mjs`.

#3329: `damage-wrapper-state.mjs` (no imports) records what this client knows about the applyDamage wrapper: `reaction-intercept.mjs`'s installer marks it installed and the wrapper counts each one-shot `pf2edcIwr` key it receives; `pleroma-spheres.mjs` reads both (installed, and the count moved across its damage call) instead of looking for a marker on `CONFIG.Actor.documentClass.prototype.applyDamage`, which another module's libWrapper registration can hide. #3726: `npc-basic-burst-execute.mjs` reads both the same way for a row with `iwr.weakerOf` (Pistol Salvo): no installed wrapper means no damage is applied and the GM is whispered; a count that did not move across the damage call is a note.

#3626: `ally-move-reactions.mjs` is the `allyMoveEnd` reaction trigger and Sythi's Nervous Retreat (the Saboteur). `dungeon-combat.mjs` calls `offerAllyMoveEndReactions` after each module-driven Stride ends (next to the `strideEnd` Reactive Strike check), passing the walker as `ALLY_MOVE_CORE`; the module collects the agent-controlled allies of the mover that are adjacent to its end square, plans the Step with `combat-leaves-4.mjs`'s `groundWalkability` and `ostovite-chariot.mjs`'s `scuttleCandidates` (the Scuttle Away planner shape), runs the row through `combat-leaves-3.mjs`'s `resolveReactions`, and builds the +2 AC effect stamped for `incoming-attack-lifecycle.mjs`'s next-attack lifecycle.

#3614: `mount-fall.mjs`, a leaf imported by `dungeon-combat.mjs` (the `runMountFallAtEndOfTurn` wrapper, called by `module.mjs` on the owner's `endTurn` beside `mount-sink.mjs`) and importing `npc-summon.mjs` and `flyer-fall.mjs`, drops a rank-5 Marvelous Mount that is still airborne when its owner's turn ends, through `flyer-fall.mjs`'s extracted `dropFlyer` (the same fall as the Fly action's), keyed by the actor flag `flyEndsOnSurface` that `npc-summon.mjs` writes for rank 5 only.

#3643: `mount-land.mjs`, a leaf imported by `dungeon-combat.mjs` (two call-through lines: the `landMount` candidate input beside the take-off, and one execution branch), imports `npc-summon.mjs` (`liveMinionsOf`), `flyer-fall.mjs` (`elevationOf`, `landToken`, `markFlew`) and `mount-fall.mjs` (the `flyEndsOnSurface` flag name); it never imports `dungeon-combat.mjs`. It offers an NPC owner's AI a one-action `landMount` stride while its rank-5 Marvelous Mount is airborne (the Fly to the ground: no fall damage); `agent-candidates.mjs` carries it as a sibling input of `takeoff`. The #3614 turn-end fall stays the fallback.

#3562: hour- and day-scale diseases (Vargouille's Kiss, five filth-fever variants, Sarcovalt's Befouled Body) run through the existing `afflictions.mjs` pipeline, which gains `resolveAfflictionForItem` (the source item's own description hash picks the variant, so a DC 14 filth fever never resolves to the DC 20 row; a bare ambiguous name resolves to nothing), `reviewed.alternates` (other creatures' wordings of one disease, each hash-pinned), `onsetDice`, a `lockedConditions` list (`unveil-secret.mjs`'s `lockMarkerOf` reads it) and a `haltedBy` rule. `affliction-halt.mjs` (imports `light-model.mjs` and `light-adapter.mjs`; never `dungeon-combat.mjs`, #2388) holds the pure `progressionHalted` and the `lightFactsForActor` adapter (global illumination on and a bright baseline is sunlight; a magical light of rank 3 or more covering the token's point halts Vargouille's Kiss); `onAfflictionTurn` keeps a failed save's stage and restarts its timer when halted. `affliction-clock.mjs` (imports `afflictions.mjs`) registers `updateWorldTime` through `module.mjs`'s `safeRegister`, the `drain-decay.mjs` pattern: for each actor that carries an affliction marker and is not in a started combat it runs `onAfflictionTurn` with `HAZARD_AFFLICTION_CORE.afflictions` handed over by `module.mjs`, so hour- and day-scale stages advance while the party travels or rests; it never retries a pending initial save.

#3665: a landed Strike whose attack effect names a reviewed affliction (`filth-fever` on 11 Strikes of eight creatures) exposes the target. `strike-exposure-rider.mjs` (a leaf: imports `afflictions.mjs` and `npc-prose-table.mjs`; never `dungeon-combat.mjs`, `dungeon-strike-riders.mjs` or `npc-own-event.mjs`, #2388) finds the attacker's item for each attack-effect slug by slug or name, accepts it only when its description hashes to a reviewed `data/npc-afflictions.json` row (or a pinned alternate), and exposes through `applyExposure`, so the DC and stage track come from the creature's own text. The two Strike sites in `dungeon-combat.mjs` call `resolveStrikeExposureRider` beside `resolveAttachRider`, before the damage is rolled, which only queues a hit; `npc-own-event.mjs`'s `finishOwnDamage` (imports the leaf) calls `settleStrikeExposure` once the damage and defeat step are done, with the Hit Points the target lost, so a miss or a fully negated hit exposes nobody. `dungeon-strike-riders.mjs` (imports the leaf and `npc-prose-table.mjs`) drops a handled slug from the GM's rider reminder; Sarcovalt's diseased water and Otari Ilvashti's Infested Shadow stay GM cards.

#3377: five abilities whose Requirements accept a willing creature (`isWilling`, #3244) are rows of the same grab-save table, each its own self-contained module in the shape of `bore-into-brain.mjs` (a validator, a hash-pinned matcher, the target rule, the offer line and an executor, with every Foundry step injected): `siphon-mind.mjs` (Ilakni's Siphon Mind: a Will save by degree, mental damage and a capped Stupefied, a 24-hour immunity on a critical success), `tissue-siphon.mjs` (the Fleshforged Conformer's Tissue Siphon: Drained 1, the persistent bleed damage a GM note) and `willing-card-abilities.mjs` (told apart by `cardKind`: the Vargouille's Kiss, which only decides who may be kissed and hands the exposure to `afflictions.mjs`'s `applyExposure`, so #3562's disease row rolls the save; the Xill's Implant, which (#3672) exposes the target to the reviewed `xill-eggs` row of `npc-afflictions.json` through the same `applyExposure` hand-off and keeps the cure as its GM note; and Warding Shift, whose pool is the user's allies, #3671: it moves the ally 5 feet and Steps the user into the vacated square through `forced-move-single.mjs`, a pure leaf imported by `combat-leaves-3.mjs` only, which holds `chooseForcedCell`, `stepInto` and the scripted `moveCreatureTo` and imports nothing). They import `willing-signal.mjs`, `troop-segments.mjs` and, for Siphon Mind, `npc-helpless-target.mjs` and `effect-trait-immunity.mjs`; never `dungeon-combat.mjs`. `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` dispatch to them one line each; the executor's `rollSave` in `dungeon-combat.mjs` takes an optional save descriptor (the NPC-ability save with the check's own roll options) and gains an `exposeAffliction` dep; `combat-leaves-3.mjs`'s `grabSaveCandidates` builds the ally pool for a `wardingShift` entry and its `forcedMoveDepsFor` binds the leaf to the scene's walls, footprints, hazard Regions and terrain (also spread into the executor's deps in `dungeon-combat.mjs`, one line).

#3600: a creature's persistent damage taken now, outside its turn end, is `persistent-now.mjs` (imports `troop-segments.mjs` only; never `dungeon-combat.mjs`): `applyPersistentNow` calls the system's own `ConditionPF2e#onEndTurn` on the active persistent-damage conditions of the given types, applies the posted roll with `actor.applyDamage` and reports the HP lost; `persistentAmountNow` rolls the formula without applying it, and `applyPersistentAmount` takes a fixed amount as an evaluated persistent roll (a basic save's multiplier applies). Tissue Siphon (`tissue-siphon.mjs`) calls it for its bleed, and two more abilities are rows of the same grab-save table as `persistent-siphon.mjs` (imports `tissue-siphon.mjs` for the persistent-condition reader; never `dungeon-combat.mjs`): the Bloodlash Bush's Blood Siphon (a basic Reflex save, the bush regains double the damage dealt) and the Hārakasura's Wound Thief (the unholy branch only: the target takes its bleed now and the hārakasura gains that many temporary Hit Points until the start of its next turn). `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` dispatch to it in one line each; the executor's deps are built in `applyNpcGrabSave`.

#3627: Amihan and Maalya's Threatening Dance is a row of the check family (`npc-check-abilities.mjs`) with a new outcome kind, `moduleEffect`, for an effect the module builds itself. `module-off-guard-effect.mjs` (imports `incoming-attack-lifecycle.mjs`, `troop-segments.mjs` and `condition-uuid.mjs`; never `dungeon-combat.mjs`) holds the Off-Guard builder `offGuardUntilSourceTurnSource` (a GrantItem of pf2e's Off-Guard that expires at the start of the source's next turn) generalised from #3610's Distracting Halfling, which now calls it through `distractingHalflingEffectSource` in `tumble-through.mjs` unchanged. `createModuleOffGuardEffect` replaces an earlier copy from the same source, stamps #3599's next-attack end only when the outcome asks for it (the success; the critical success is never ended early) and creates the effect on every troop segment; `applyNpcCheckVsDc` calls it through one line. Its lifecycle row in `data/effect-incoming-attack-ends.json` pins the module's own text and filters on `notSource`.

#3606: `hazard-flood-exposure.mjs` is the Perilous Flash Flood's card block and button. It imports `hazard-room-state.mjs` (`readHazardFlag`), `hazard-flag-hints.mjs` (`FLOOD_KINDS` and the hint sentence, #3678), `afflictions.mjs` (`applyExposure`, `isImmuneToAffliction`) and `combat-primitives.mjs`, and is imported by `hazard-turn.mjs` (the GM card gains the block) and `module.mjs` (the `renderChatMessageHTML` binder). It never imports `hazard-action-trigger.mjs` (that file imports `hazard-turn.mjs`, so it would close a cycle): its afflictions deps come through its own `setHazardFloodAfflictionCore` seam, set from `module.mjs`. The GM-set actor flag `floodKind` names the kind; only Repulsive Refuse offers the button, which exposes the creatures the GM has targeted to filth fever (DC 20).

#3678: `hazard-flag-hints.mjs` is the registry of the flags a GM sets on a hazard (`channels`, `disabledParts`, `floodKind`, the token flag `hazardPartDisabled`) and the hint a hazard's GM card carries when one is missing: the flag's name and shape, its current state ("2 of 4 valid") and one paste-able console line on the hazard token's own actor. It is a true leaf: it imports only `hazard-room-state.mjs` (`readHazardFlag`), and is imported by `hazard-turn.mjs` (the GM card appends `cardHintsHtml`, given the `roomStepsProblems` result that `hazard-routine-room.mjs` now returns: `channels` and/or `saveCore`; `roomStepsUnwired` is `roomStepsProblems(...).length > 0`) and `hazard-flood-exposure.mjs` (the flood kind hint and `FLOOD_KINDS`). It keeps parity-tested copies of `channelsOf` and `validChannel` rather than importing `hazard-routine-room.mjs`, which reaches `hazard-turn.mjs` through `save-outcome-effects.mjs` and `trap-combat.mjs` and would close a cycle. The README's "Hazard GM flags" table is generated from the same registry and a test fails when they differ. #3757 adds `hazard-channels-button.mjs`, the Lava Flume Tube card's "set the channels" button: it imports `hazard-flag-hints.mjs` (`channelsState`) and `combat-primitives.mjs` (`whisperGmContent`) only, `hazard-turn.mjs` appends its button beside the hint and binds the card to its scene and token, and `module.mjs` registers its `renderChatMessageHTML` binding through `safeRegister`. #3759 adds `hazard-sheet-hint.mjs`, the hazard sheet's read-only GM-flags block: it imports only `hazard-flag-hints.mjs` (the registry, `stateText`, `consoleLineFor`), takes `routineFor` as an injected dep, and `module.mjs` registers its `renderHazardSheetPF2e` binding through `safeRegister`.

#3161: the five older Escapes take the multiple attack penalty too: `escape-map.mjs` (imports `maneuver-feat-modifiers.mjs`; never `dungeon-combat.mjs`) turns a `mapIncrement` into the pf2e Modifier list, `escape-grab.mjs` and `area-move.mjs`'s `executeEscapeMist` (so the mist, rune, web, swallow and attach Escapes) import it, `executeEscapeMist` passes it as the fourth argument of `deps.rollSkill` and returns `attacks: 1`, and `agent-candidates.mjs` adds one to `mapIncrement` for every type in `ESCAPE_CANDIDATE_TYPES`; `dungeon-combat.mjs`'s five dispatch branches pass the turn's `mapIncrement`.
#2857: `isHiddenBondedGuardian` moved from `bond-lifecycle.mjs` (which re-exports it) to `bond.mjs`, and `area-move.mjs` now imports `bond.mjs` for it: `affectedSetInAura` leaves a hidden bonded guardian out of Hurricane Blast's set ("moves with its host"; Overflowing Tide's push skips it the same way).
#3111: Escape has the attack trait, so `escape-block.mjs` also exports `ESCAPE_CANDIDATE_TYPES` (the six `escape*` candidate types, not `endedByInteract`) and `isEscapeCandidate`; `agent-candidates.mjs` imports it, so `isAttackCandidate` is true for every Escape and the finisher filter and the attack-used check follow.
A critical failure of any Escape bars every Escape until the creature's next turn: `escape-block.mjs` (imports nothing) holds the Combat flag and its two helpers; `executeEscapeMist` calls the `deps.blockEscape` hook that `mistDeps`, `runeDeps`, `webDeps`, the swallow and attach executors and the grab Escape each supply, and `computeHeldEscapeEntries` offers no `escape*` entry to a barred creature.
Escape rolls the best of the creature's unarmed Strike, Acrobatics and Athletics: `unarmed-escape.mjs` (imports nothing) picks the unarmed Strike the way pf2e's own Escape does and rolls it, `area-move.mjs`'s `executeEscapeMist` imports it for the pick, and `combat-leaves-2.mjs` (`mistDeps`), `attach-rider.mjs` and `escape-grab.mjs` call its roll for the slug `unarmed`.
#2739 adds Suck Blood and Chupar (two `bloodDrain` entries, `requires: "heldGrabbed"`, no save or damage, with the new `quickenedMinute` field the validator
fences to `["strike","stride"]` and 1 minute): `quickened-minute.mjs` (pure; imports `hear-and-understand.mjs`'s `restrictedQuickenedSource`) builds the recurring
restricted-Quickened effect with a 1-minute world-time duration (not combat-scoped, so the combat-end sweep leaves it) and holds the two reads
`hasQuickenedBy` (the offer guard `npc-grab-save.mjs` calls: not offered while the ability's own effect lasts) (the offer guard: not offered while the ability's own effect lasts; `npc-blood-drain-apply.mjs` no longer refuses on another Quickened, #2960/#3972, Drained applies either way); the extra action itself is the existing
`seedRestrictedExtraActions` seeding of #1967, so `dungeon-combat.mjs` is untouched. #2960: `restricted-quickened-merge.mjs` (pure leaf, imports nothing) merges a turn's seeds into one extra action with a per-source `permits` list (`mergeExtraActionSeeds`, called by `seedRestrictedExtraActions`) and holds the per-source check (`permitsCandidate`, called by `extraActionPermits` in `agent-candidates.mjs`, so the offer and the spend read a merged entry alike), so another restricted Quickened no longer blocks Suck Blood. #3972: `grantExtraAction` / `grantStrikeBuffExtraAction` (the same leaf) make an extra action granted mid-turn (`executeStrikePlusSelfBuff`) join the turn's one extra action, with `turnState.extraGranted` (stored by `combat-leaves-2.mjs`, stamped by `seedRestrictedExtraActions`) remembering a spent one.
#2792, #2794 and #2795 add Blood Draw, Devour and Taste Blood (`ability: "lastStrikeFollowup"`, `requires: "lastStrike"`, `lastStrike { limb, damaged }`, one `followup`
object per entry; Natbakh's Drain Dreams #2793 stays with the event-history table): `last-strike-followups.mjs` (pure, imports nothing) holds the validator, matcher,
offer rule, offer text, the three executors (`applyLastStrikeFollowup`), Devour's flagged one-minute effect with `devourBonusFor` / `devourModifiers`, and Taste Blood's
`TempHP` effect source. `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` delegate to it in one line each; `combat-leaves.mjs`'s `runManeuverCheck` adds the Devour
modifiers to a Demoralize; `blood-target.mjs`'s `lastStrikeTargetId` takes the `damaged` rule and `combat-leaves-3.mjs` passes it, plus the `targetHasTrait` and
`isImmune` deps; `dungeon-combat.mjs`'s `applyNpcGrabSave` gets the `now` and `setImmunityUntil` deps.
#2372 adds the Imperfect Automaton's Mortal Reflection to the same table (`ability: "mortalReflection"`, `effectUuid` and a `copy` block):
`mortal-reflection.mjs` (pure; imports `npc-drain-variants.mjs`'s matcher, `npc-counteract-targets.mjs`'s `recordedEffectsOn` and
`save-outcome-effects.mjs`'s `timedEffectDuration`) holds its validator, matcher, offer rule (a target carrying a copyable effect listed first),
offer text, `copyableEffects`, the copy source and `applyMortalReflection`, and `npc-grab-save.mjs` and `npc-grab-save-apply.mjs` delegate to it
in one line each; `mortal-reflection-live.mjs` (imports only `mortal-reflection.mjs`; `agentSelfEffectSource` is injected) builds its live deps
(the system's `Effect: Mortal Reflection` refreshed on the automaton, the copy, the origin-item traits through `fromUuidSync`), spread into
`applyNpcGrabSave`'s deps in `dungeon-combat.mjs` and read by `combat-leaves-3.mjs`'s `grabSaveCandidates`.
#1758 adds the NPC ally-area buffs and heals: `npc-ally-area-table.mjs` (reviewed table
`data/npc-ally-area-effects.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-ally-area-effects.schema.json`, plus `LEFT_OUT`) maps the reviewed items
(Dire Warning, Battle Cry, Call to Blood, Lantern of Hope, Enraging Whistle, Inspired Recitation,
Healing Pulse) to the existing `allyEffectArea` descriptor; `npc-self-parse.mjs` consults it
before the regex grammar. `allyMatchesBuffFilter` in `dungeon-combat.mjs` gains the `hears`,
`alignmentTrait`, `traitGroup` and `living` filters. `npc-ally-area-apply.mjs` (no imports,
injected deps) writes the per-ally immunity windows and runs Healing Pulse's single shared heal,
called from a thin `applyNpcAllyEffect`.
#1935 adds the scene-gated heals (Dunk in Wax, Absorb the Bloom, Consume Berries): `scene-marker.mjs`
(pure, no imports) reads a GM-drawn Region's "Scene marker" behavior slugs and tests whether a token's
footprint (or, for Dunk in Wax, the ring one square out) lies in a Region carrying a slug, with the
once-per-scene-and-slug "no such marker" note; `scene-marker-region-behavior.mjs` (imports
`scene-marker.mjs`; registered at `init` by `module.mjs` beside the Terrain, Trigger and Zone Effect
behaviors) is the Region behavior type itself. `dungeon-combat.mjs`'s `npcSelfRequirementHolds` gains the
`inMarker` predicate through `scene-marker.mjs`. `npc-heal-records.mjs` (imports `npc-prose-table.mjs`'s
`descriptionHash`) reads and writes the 24-hour heal lockout and the rolled berry counter as actor flags;
`dungeon-combat.mjs` builds the `healBlocked`, `recordLockout` and `spendCounter` deps `npc-own-state-apply.mjs`
calls around a heal. The three entries are rows of the own-state table.
#1817 adds `npc-ability-immunity-record.mjs` (no imports): the post-save "temporarily immune for N"
window is also recorded as an `npcAbilityImmunity` flag on the target actor, keyed by the source token
UUID (dots replaced, because `setFlag` expands dotted keys; the first release stored the raw UUID and is still read and migrated) and the ability slug, so it outlives the combat. `immunity-effect.mjs`'s `resolveImmunityContext`
imports its `immunitySourceKey`, and `dungeon-combat.mjs`'s `getNpcAbilityImmunityUntil` /
`setNpcAbilityImmunityUntil` read and write it alongside the Combat flag (the later expiry wins).
#1594 adds lasting-fire spell detection: `fire-sources.mjs` imports `resolveSpellOrigin` (rank and DC of
a placed spell area's origin) from `magical-darkness.mjs`, which `findMagicalDarknessAreasAt` now also
uses. `fireSourcesOnScene` appends one `spellFire` source per fire-trait spell Region, carrying the
grid cells it covers, and `extinguish` deletes the Region on a successful counteract.
#2115 adds `spell-region.mjs` (no imports; never imports `dungeon-combat.mjs`), which places the Region #1594's and
#1422's readers expect for an AI NPC's lasting fire or darkness area spell: `dungeon-combat.mjs` imports `placeSpellRegion`
and calls it once after `castSpellEntry` in `castAreaSpellAndApplySavesMarked` and
`castTierScalingAreaSpellAndApplySavesMarked`, and `module.mjs` imports `registerSpellRegionHooks` (expiry on
`updateCombat`/`updateWorldTime`, combat-bound Regions on `deleteCombat`). The Region carries pf2e's own
`flags.pf2e.origin` and a module flag (`spellRegion`), so `prose-zones.mjs`'s `removeAllZones` leaves it alone.
#1592 adds the single-square Drench: `npc-prose-execute.mjs` now imports `isOversizedFire` from the
leaf `fire-sources.mjs` (no imports of its own), which also gains `fireSquaresNear` and
`fireSourcesInSquare`; `dungeon-combat.mjs` wires both into `proseDeps`. The two Water Wisp entries
are in `data/npc-prose-abilities.json` with `squareFeet: 5`.
#3094 adds Cleansing Earth: the new closed prose step `applyEffectToAllies` (validator in `npc-prose-table.mjs`, executor in `npc-prose-execute.mjs`) and the leaf `npc-prose-allies.mjs` (`alliesInEmanation`: imports `creaturesInEmanation` from `combat-leaves-2.mjs` and `sameSideAs` from `combat-primitives.mjs`; `combat-leaves-4.mjs` wires it and the pack-effect grant into the prose deps).
#1748 adds the NPC abilities that cast a spell as part of themselves (Don Mask, Telepathic Ballad):
`npc-cast-with-ability.mjs` (reviewed table `data/npc-cast-with-ability.json`, pinned per item by
`descriptionHash`, schema `data/schema/npc-cast-with-ability.schema.json`; imports
`npc-prose-table.mjs` and `npc-timed-self-state.mjs` for the lockout helpers) holds the pure rules
(`expandOptions`, `describeOption`, `boonEffectSource`, `balladEffectSource`, `LEFT_OUT`).
`npc-cast-with-ability-apply.mjs` (imports the table module and `npc-ally-area-apply.mjs`,
injected deps) runs a mask or the ballad; `npc-cast-with-ability-runtime.mjs` builds the live deps
(the temporary innate entry, `fromUuid`, `npc-innate-cast.mjs`) and is imported by
`dungeon-combat.mjs` and `module.mjs` (the `deleteItem` hook that applies Fatigued when a mask boon
ends). The audit tool counts a matched item as `handledElsewhere`.
#1744 adds the NPC gated self-abilities: `npc-gated-self.mjs` (reviewed table
`data/npc-gated-self-abilities.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-gated-self-abilities.schema.json`; imports only `npc-prose-table.mjs`) holds the
pure rules (`evaluateGate` over injected facts, `wallowAmounts`, `gateFactsFromItems`,
`consumptionPlan`, `LEFT_OUT`). `npc-gated-self-apply.mjs` (imports only `npc-gated-self.mjs`,
injected deps) runs the use: re-check the gate, consume, create the `gatedSelfEffect`-flagged effect
(not `agentSelfEffect`), heal or grant temp HP, record the immunity window. `dungeon-combat.mjs`
reads the live facts (`readGateFacts`, `terrainKindsAround`) and offers the entries
(`gatedSelfCandidate`). The audit tool counts a matched item as `handledElsewhere`.
#2271 adds the Blindheim's Spotlight and the Theater Phantasm's Spotlight. `blindheim-light.mjs` (reviewed table `data/npc-blindheim-light.json`, schema
`data/schema/npc-blindheim-light.schema.json`; imports only `npc-prose-table.mjs`'s `descriptionHash`; imported by `dungeon-combat.mjs`, `combat-leaves-3.mjs`
and `module.mjs`, and never imports the core, #2388) holds the validator, loader, matcher, the pure light, immunity and degree rules, the offer
(`blindheimEntries`, family `blindheimLight`), the executor (`executeBlindheimLight`) and the `updateToken` entry check (`checkLightEntry`,
`registerBlindheimLightHook`, registered from one line in `module.mjs`); the core hands it its collaborators in the exported frozen `BLINDHEIM_CORE`
(the save roll, the degree applier, `applyConditionWithReactions`, `pf2eDistanceFeet`). `combat-leaves-3.mjs`'s area-save reader skips the reviewed item. The
Phantasm is a `ally-single|spotlight-theater-phantasm` entry with two new optional fields (`oncePerRound`, `replacesPrevious`) in
`npc-ally-single-table.mjs`; `spotlight-designation.mjs` (imports `linked-effect.mjs`) finds and ends the designator's earlier effect, called from
`applyNpcAllyEffectMarked` in `combat-leaves-4.mjs`.
#2545 adds the Warden of Oceans and Rivers' Bioluminescent Maelstrom, an aura that rolls a save when a creature enters it. `npc-aura-enter.mjs` (reviewed table
`data/npc-aura-enter-table.json`; imports `npc-prose-table.mjs`, `npc-ability-parse.mjs`, `npc-aura-save.mjs` for `creatureAllowed`/`inAura`/`auraOn`, and
`npc-ability-immunity-record.mjs`; never imports the core, #2388) holds the validator, loader and matcher, the pure rules (`newlyInside`, the inside record, the
24 hour window) and the executors (`runAuraEntry`, `runAuraTurnStart`, `runAuraTurnEnd`, `releaseHeld`), every Foundry-bound step arriving in a deps bag.
`npc-aura-enter-hooks.mjs` (imports the combat leaf modules `combat-primitives.mjs`, `immunity-effect.mjs`, `aura-linked-save.mjs` and the immunity record, never
`dungeon-combat.mjs`) is the Foundry side: the `preUpdateToken`/`updateToken` pair that judges a move by the position before it, the `deleteCombat`,
`updateCombatant` and `deleteCombatant` hold releases, and `runAuraEnterTurnEvents`, called from `module.mjs`'s `updateCombat` handler beside `runAuraOwnSaves`;
the core hands it its collaborators in the exported frozen `AURA_ENTER_CORE`. #3815 adds `aura-heal.mjs` (a leaf: reviewed table `data/npc-aura-heals.json`, imports `npc-prose-table.mjs`, `npc-aura-save.mjs`, `npc-aura-enter.mjs` for `insideKey`, `troop-combatants.mjs` and `npc-regeneration.mjs` for `applyHealing`, never the core), the Tide Giant's Cloak of High Tide heal once per round per creature, called from `npc-aura-enter-hooks.mjs` beside the entry check and the turn-start pull.
#2272 adds Irabel of Eiseth's Asp Stance and Flurry of Blows. Asp Stance is a `gated-self|asp-stance-irabel` entry with the new optional
`stance: true` field: `npc-gated-self.mjs` now also imports `linked-effect.mjs` (`ownEffectLive`, the "already in this stance" fact
`readGateFacts` reads), `npc-gated-self-apply.mjs` calls the injected `endOtherStance` before the effect is created (the module's own
`findActiveStanceEffectId` rule, built in `applyNpcGatedSelf`). `npc-two-strike.mjs` (reviewed table `data/npc-two-strike-abilities.json`,
schema `data/schema/npc-two-strike-abilities.schema.json`; imports `npc-prose-table.mjs`'s `descriptionHash` and `linked-effect.mjs`;
imported by `dungeon-combat.mjs`, which never is imported back, #2388) holds the validator, loader, matcher, the pure rules
(`bothHitSameTarget`, `stanceRiderLive`), the per-foe offer (`twoStrikeEntries`, family `twoStrike`) and the executor
(`executeNpcTwoStrike`): the core hands it its collaborators in the frozen `TWO_STRIKE_CORE`, including `executeTwoUnarmedStrikes` (#1718,
the Strikes, MAP and combined damage the player-side Flurry shares), after which the executor records the one-round recharge and applies
the Sickened 1 rider through `applyConditionWithReactions` while the stance effect is live. `flurry-of-blows-logic.mjs`'s
`isUnarmedMeleeStrike` also accepts an NPC `melee` item with the `unarmed` trait (it has no weapon category).
#2845 adds Tisbah's two Unleash Psyche texts. `unleash-psyche.mjs` (imports nothing from the combat core; imported by `npc-trigger-abilities.mjs`
for the row validator `psycheProblems`, by `npc-own-event.mjs` for the option builder `unleashPsycheOptions`, by `turn-start-feat-trigger.mjs` for the
executor and by `module.mjs` for the `createItem` hook) holds the gate (half HP or less), the module-built +2/+4 spell-damage effect, the executor and the
Unconscious handler. The rows live in `data/npc-trigger-abilities.json` (`psyche`); the core hands the executor its collaborators in the frozen
`UNLEASH_PSYCHE_CORE`, reached through the turn-start deps (`psyche`).
#3729 adds the Tide Giant's Cloak of High Tide. `cloak-of-high-tide.mjs` (a leaf: no imports, so no combat code; imported by `turn-start-feat-trigger.mjs` for the
turn-start flip, by `npc-own-event.mjs` for the option builder `cloakOptions`, by `npc-basic-burst-execute.mjs` for the read `cloakActive`, and by `module.mjs`
for the combat-end hooks) holds the state, which is pf2e's own `cloak-of-high-tide` roll-option toggle (read from `actor.rollOptions.all`, written through
`actor.toggleRollOption`; the module stores nothing). The reviewed `turnStart` row in `data/npc-trigger-abilities.json` (`cloak: true`, pinned by
`descriptionHash`) makes `turn-start-feat-trigger.mjs`'s `executeTurnStartCloak` flip it at the start of the giant's turn, before the AI plans, and `deleteCombat` /
`deleteCombatant` switch it off. Tine and Tide is a basic-burst row whose four `modes` each carry `when: { cloak: boolean }` (a mode field of the basic-burst table
only; `npc-basic-burst.mjs`'s `modeApplies` is the pure check, the offer and the execution in `npc-basic-burst-execute.mjs` pass it `cloakActive`), so the 15-foot cone
and 5-foot burst are offered inactive and the 30-foot cone and 10-foot burst active, and a mode whose state flipped since the offer is a no-op. Blood Tide and the
aura's healing are not modeled.
#2846 adds Zogototaru's Thrash, a non-basic cone save whose damage and conditions differ by degree. `npc-area-degree.mjs` (reviewed table
`data/npc-area-degree-abilities.json`, schema `data/schema/npc-area-degree-abilities.schema.json`; imports `npc-prose-table.mjs`'s
`descriptionHash`; imported by `dungeon-combat.mjs` and `tools/npc-self-audit.mjs`, never back, #2388) holds the validator, loader, matcher,
the per-degree outcome (`areaDegreeOutcome`) and the family name `areaDegree`. `npc-area-degree-execute.mjs` (imports `npc-area-degree.mjs`,
`breath-multi-damage.mjs`'s `breathDamageRollFormula` and `inline-dc-bonus.mjs`) holds the offer (`areaDegreeEntries`: the cone placement that
catches the most foes and no ally, the #915 convention) and the executor (`executeAreaDegree`: every creature inside the cone at execution rolls
the save, takes one typed `DamageRoll` and the degree's conditions); the core hands it its collaborators in the frozen `AREA_DEGREE_CORE`.
#3481 adds the reviewed basic-save burst family (Sacred Salvo first). `npc-basic-burst.mjs` (reviewed table `data/npc-basic-burst-saves.json`, schema `data/schema/npc-basic-burst-saves.schema.json`; imports `npc-prose-table.mjs`'s `descriptionHash`; imported by `dungeon-combat.mjs` and `npc-basic-burst-execute.mjs`, never back, #2388) holds the validator, loader, matcher, `burstFeetFor` (the burst's size at the troop's segment count; an unreadable count is the larger burst), `damageLinesFor` (a trait-limited second line only for a target whose live `system.traits.value` Array holds the trait) and the family name `basicBurst`. `npc-basic-burst-execute.mjs` (imports `npc-basic-burst.mjs`, `troop-segments.mjs`'s `troopSegments` and `troopTokens`, `area-damage-option.mjs`'s `areaDamageOptionsFor` and `inline-dc-bonus.mjs`) holds the offer (`basicBurstEntries`: the foe within range whose burst catches the most foes and no ally, nor the user) and the executor (`executeBasicBurst`: each damage line rolled once, each creature in the burst rolls the basic save and takes the lines that hit it, with the item's own area-damage option); a troop is one creature, so the troop's combatant is the caster and the segment count only sizes the burst. The core hands it its collaborators in the frozen `BASIC_BURST_CORE`. The audit `tools/audit-basic-burst-saves.mjs` (imports `scripts/npc-prose-table.mjs` and `tools/lib/pf2e-data-dir.mjs`; not imported by the module) lists every pack action of this shape and marks which texts the table covers fully; a row is written only for a covered text. #3647 gives a row five optional rider fields (`recharge`, `gmNote`, a hidden-from-target precision damage line, `rangeBonus`, `after.move`; 14 rows): `npc-basic-burst-execute.mjs` now also imports `npc-step.mjs` (`stepToward`, the Stride after the burst) and `stealth-detection.mjs` (`stateFor`: the precision line reads the user's row of the detection matrix, so it is inert until the matrix holds NPC sneakers), and `BASIC_BURST_CORE` in `dungeon-combat.mjs` gained `isAbilityRecharged`, `setAbilityRecharge`, `whisperGmContent` and `strideByPosture`; no new file. #3649 adds the leaf `burst-riders.mjs` (the `riders` row field: a condition, penalty or persistent damage after a creature's damage, from its own save degree; it imports `hazard-routine-save.mjs` for the #3447 degree vocabulary and imports nothing from the combat core); `npc-basic-burst.mjs` validates through it, `npc-basic-burst-execute.mjs` applies the riders (importing it and `hazard-routine-save.mjs`'s `addPersistentDamage`), and `BASIC_BURST_CORE` gained `applyDegree` (`applyNpcAbilityDegree`, which also honours the target's condition immunity and records the "until the start of the source's next turn" expiry). #3650 adds three optional row fields (`modes`: two to four alternative areas, burst or cone; `saveModifier`: a bright-light save penalty; `damageByActions`) and `entryForMode`, which flattens a row to the one mode a candidate names (`modeIndex`, `damageActions`), so the rest of the executor reads the same flat row as before; `npc-basic-burst-execute.mjs` now also imports `light-model.mjs` and `light-adapter.mjs` (`lightAt`, `readLightSources`, `tokenPoint`: the target's light at its own token), and `BASIC_BURST_CORE` gained `computeConePlacements` (a cone mode places from the caster the way `npc-area-degree-execute.mjs` does); `rollSaveWithReactions` passes `options.modifiers` to the roll. #3653 adds the use frequency of a burst (Arrow Volley and Hail of Thorns, once per round: 86 rows): the leaf `burst-frequency.mjs` (imports `frequency-refill.mjs`'s `isFrequencyAvailable` and `frequencySpendUpdate` and `npc-gated-self.mjs`'s `usesFlagRecharge`, and nothing from the combat core, so no cycle; imported by `npc-basic-burst-execute.mjs`, and `npc-basic-burst.mjs` takes its `rowFrequencyProblem` for the validator) wraps the two limits the module already has: a round frequency is held by the `abilityRecharge` store through the existing `BASIC_BURST_CORE` members (the use counter is never touched), every other `per` by the item's use counter and the #2289 refill stamp (`perSeconds` now also knows `PT10M` and `PT1M`). The executor gates the offer and the execution on `burstAvailable` and spends once, after the burst resolved, reading the world clock from `globalThis.game.time.worldTime`; a row-only `frequency { max, per: "round" }` is for an item with no frequency of its own; the offer carries `frequencyLabel`. The audit no longer lists a frequency the gate enforces as a reason; `BASIC_BURST_CORE` needed no change. #3718 adds two optional row fields for a burst that leaves ground behind (Take Root, Lomori Sprout): `zone { difficult: true, durationSeconds }` (validated in `npc-basic-burst.mjs`; `ZONE_TERRAIN` is the plain difficult terrain Solidify Mist and the toppling shelf already use) and the `hold` rider kind in `burst-riders.mjs` (Immobilized until the creature Escapes or the zone ends; valid only on a row with a zone). The executor creates the zone's burst-shaped Region at the burst centre BEFORE the card, the damage and the saves through `core.createZone(scene, params)` (`prose-zones.mjs`'s `createZone`; a zone that cannot be made spends nothing, rolls nothing and whispers the GM), then binds each creature that really gained Immobilized (the applier's text names it bare) to the Region through `core.markHeld(victim, marker)`, which writes the same `solidifyMistHold` token flag Solidify Mist uses (`endsWhen: ["escape", "zoneEnds"]`, `subject`). Release is the existing `deleteRegion` hook of `area-move.mjs` (`freeTokensOfZone`); its `escapeMistCandidates` and `executeEscapeMist` now take the wording from the marker's `subject` (default "the mist"), and a marker without `leavesZone` in `endsWhen` is not freed by being moved out of its Region. `BASIC_BURST_CORE` gained `createZone` and `markHeld`; no new file, no new import edge. #3797 adds `hp-loss.mjs` (Foundry-free, no imports): `applyHpLoss(actor, amount, { applyDefeat })` lowers current HP only (HP loss, not damage: no temporary HP, resistance, card or damage-taken record; the corpselight wisp's precedent) and calls the injected defeat at 0; `dungeon-combat.mjs` imports it for the one `applyHpLoss` line of `BASIC_BURST_CORE`, which the `selfHpLoss` rider (#3649) calls; Grem-a-pult, Firecracker Salvo and Storm of Paper are the first rows to use a use frequency with riders. #3726 adds the row field `iwr: { weakerOf: [physical types] }` (Pistol Salvo, both the Black Powder Crew's and the glossary's copy): `npc-basic-burst-execute.mjs` sends `{ iwrBypass: [<weakerOf adjustment>] }` (the one-shot `pf2edcIwr` key) with a creature's BASE damage only, imports `damage-wrapper-state.mjs` (a leaf; no cycle) for its `isDamageWrapperInstalled` and `iwrKeysSeen` (a core's `wrapperInstalled` / `keysSeen` win in tests), and applies no damage without the wrapper; the gmNote `criticalFailureExtraDamage` lists the creatures owed the extra 10 piercing by hand (the table has no flat typed-damage rider).
#2390 adds `npc-coupled-conditions.mjs`, an import-free leaf of pure helpers for the #1613 reviewed save-override table (`npc-save-overrides-table.mjs`, which gained `while:<condition>` durations, a per-condition `requiresTrait`/`excludesTrait` gate and a per-degree `after` rider). `actorTraitSet` reads an actor's traits on both live shapes (a prepared actor's Set, source data's Array) and reports null when unreadable; `conditionsForTarget` drops a gated condition unless its gate is met (unreadable traits fail closed: the ungated base still applies); `withThenConditions` and `applyRiderConditions` carry the `after` rider on the tracked expiry entry. `dungeon-combat.mjs` calls `conditionsForTarget` and `withThenConditions` from `applyNpcAbilityDegree`; `combat-leaves.mjs`'s `removeTrackedCondition` calls `applyRiderConditions` once the condition ends. The leaf imports nothing, so neither caller gains a cycle.

#2874 gives the poltergeists their Natural Invisibility. `natural-invisibility.mjs` (a leaf: imports `npc-prose-table.mjs` for the description-hash pin; imported by
`dungeon-combat.mjs` for one call after an override ability and by `module.mjs` for the hooks) holds the reviewed table (`data/npc-natural-invisibility.json`:
the passive's hash, the four Frighten hashes, the six carriers), `grantNaturalInvisibility` (`createCombatant`: the native Invisible condition, flagged as the module's),
`revealForFrighten` (Frighten removes only that Invisible and records the reveal), `restoreAtTurnStart` (`updateCombat`: the next turn hides it again) and
`clearAtCombatEnd` (`deleteCombat`); `registerNaturalInvisibilityHooks` registers the three on the active GM. The four Frighten rows are in
`data/npc-save-overrides.json` and gated by the `requires` roll option `self:condition:invisible`.

#1991 adds the AI's straight-line Wall of Fire. `wall-of-fire.mjs` is pure (imports `npc-prose-table.mjs` for the `descriptionHash` pin and `prose-zones.mjs` for `pointInPolygon`): the reviewed table `data/npc-wall-of-fire-table.json` (schema `data/schema/npc-wall-of-fire-table.schema.json`; the text has no saving throw, so the row's `save` is null), the footprint, `inWall`/`crossesWall`, the damage formula and `bestWallLine`, the compass-aligned placement search. `wall-of-fire-execute.mjs` (imports `combat-primitives.mjs`, `spell-region.mjs` and `agent-candidates.mjs` for the uses and slot checks, `wall-of-fire.mjs` and `token-destination.mjs` (#3178: the crossing and `lastSeen` read the move's destination via `noteArrival`/`positionOf`); imported by `dungeon-combat.mjs` and `module.mjs`) offers the feat-vocabulary kind `wallOfFire`, casts through the injected `WALL_OF_FIRE_CORE`, builds its own polygon Region (the module's `spellRegion` flag, so the existing sweep and combat-end removal delete it, plus the `wallOfFire` record) and applies the 4d6 fire damage at a creature's turn start (`runWallTurnStart`, called from `runSaveOutcomeTurnStart`) and on a move across the wall (`registerWallOfFireHooks`, `preUpdateToken` and `updateToken`, registered from `module.mjs`).


#2863 adds `roll-for-actor.mjs`, an import-free helper for physical dice: `rollForActor(actor, roll, options)` replaces `await roll.evaluate()` for rolls made on behalf of an actor. For an actor owned by an online, opted-in player (told to the GM over the module socket as `physicalDice-state`) it sends the unevaluated roll as a `physicalDice-request` and returns the evaluated roll that comes back, marked `options.handRolled`; every other actor, a timeout, a closed dialog, a malformed reply or a socket error rolls digitally, once. `module.mjs` registers its two settings (both shown in the settings dialog) and the socket listener (`registerPhysicalDiceSocket`): the GM's listener takes replies and opt-in announcements and asks the players for theirs, a player's runs a `physicalDice-request` addressed to that user with their own dice configuration (`handlePlayerRequest`) and announces its `physicalDice` setting at connect and on change. `ui/physical-dice-tracker.mjs` (imports `roll-for-actor.mjs`; imported by `module.mjs`) draws the GM's "waiting for <player>'s dice" line with an Override button on the combat tracker. The roll sites migrate to it in later PRs. `roll-for-actor.mjs` imports nothing, so no site that adopts it gains a cycle.

#2863 adds `roll-for-actor.mjs`, an import-free helper for physical dice: `rollForActor(actor, roll, options)` replaces `await roll.evaluate()` for rolls made on behalf of an actor. For an actor owned by an online, opted-in player (told to the GM over the module socket as `physicalDice-state`) it sends the unevaluated roll as a `physicalDice-request` and returns the evaluated roll that comes back, marked `options.handRolled`; every other actor, a timeout, a closed dialog, a malformed reply or a socket error rolls digitally, once. `module.mjs` registers its two settings (both shown in the settings dialog) and the socket listener (`registerPhysicalDiceSocket`): the GM's listener takes replies and opt-in announcements and asks the players for theirs, a player's runs a `physicalDice-request` addressed to that user with their own dice configuration (`handlePlayerRequest`) and announces its `physicalDice` setting at connect and on change. `ui/physical-dice-tracker.mjs` (imports `roll-for-actor.mjs`; imported by `module.mjs`) draws the GM's "waiting for <player>'s dice" line with an Override button on the combat tracker. The roll sites migrate to it in slices: `combat-primitives.mjs` (`rollPersistentRecovery`) and `combat-leaves.mjs` (`lightFlatCheckMisses`) import it first, then `dungeon-combat.mjs` (the Spellstrike, spellshape and area-spell damage dice of a possibly player-owned caster, one call-through each); rolls pf2e evaluates itself stay digital. `roll-for-actor.mjs` imports nothing, so no site that adopts it gains a cycle.

#2944 extracts the "helpless victim in reach" test into `npc-helpless-target.mjs` (pure, imports only the leaf `willing-signal.mjs`, deps bag; imported by
`combat-leaves-3.mjs` and, for Extract Memory (#1350), `npc-ended-by-execute.mjs`): `HELPLESS_CONDITIONS` (Grabbed, Paralyzed, Restrained, Unconscious), `isHelplessTarget`, `helplessTargetsInReach`
(footprint-aware reach, opponents only) and `helplessInReachOfCombatant`. `drainCandidates` calls `isHelplessTarget` for its `helpless`
rule and `npcSelfRequirementHolds` answers `{ type: "helplessTargetInReach" }` through `helplessInReachOfCombatant`; the parser mapping is #1350.

#3244 adds `willing-signal.mjs` (a leaf: it imports nothing, the combat predicate and GM check are injected), the GM-set "willing" signal for abilities whose Requirements say "or willing". `isWilling(actor)` reads the boolean actor flag `flags.pf2e-dungeon-crawl.willing`; `setWilling(token, value)` (GM only, also on `module.api`) writes it on `token.actor` (an unlinked token's own synthetic actor, a linked token's base actor); `handleWillingHud` is the GM-only token-HUD toggle and `clearWillingAtCombatEnd` clears every flagged actor of the scene's tokens and combatants on `deleteCombat` of a module combat. `registerWillingHooks` (called from `module.mjs`) registers both hooks. `npc-helpless-target.mjs` (so `drainCandidates`, the `helplessTargetInReach` gate and Extract Memory in `npc-ended-by-execute.mjs`), `npc-drain-variants.mjs` (the Middenworm) and `npc-grab-save.mjs` (Suck Innards) import `isWilling` as one more accepted state beside Grabbed, Paralyzed, Restrained and Unconscious; a creature without the flag behaves as before.

#2863 adds `roll-for-actor.mjs`, an import-free helper for physical dice: `rollForActor(actor, roll, options)` replaces `await roll.evaluate()` for rolls made on behalf of an actor. For an actor owned by an online, opted-in player (told to the GM over the module socket as `physicalDice-state`) it sends the unevaluated roll as a `physicalDice-request` and returns the evaluated roll that comes back, marked `options.handRolled`; every other actor, a timeout, a closed dialog, a malformed reply or a socket error rolls digitally, once. `module.mjs` registers its two settings (both shown in the settings dialog) and the socket listener (`registerPhysicalDiceSocket`): the GM's listener takes replies and opt-in announcements and asks the players for theirs, a player's runs a `physicalDice-request` addressed to that user with their own dice configuration (`handlePlayerRequest`) and announces its `physicalDice` setting at connect and on change. `ui/physical-dice-tracker.mjs` (imports `roll-for-actor.mjs`; imported by `module.mjs`) draws the GM's "waiting for <player>'s dice" line with an Override button on the combat tracker. The roll sites migrate to it in slices: `combat-primitives.mjs` (`rollPersistentRecovery`) and `combat-leaves.mjs` (`lightFlatCheckMisses`) import it first; rolls pf2e evaluates itself stay digital. `roll-for-actor.mjs` imports nothing, so no site that adopts it gains a cycle. #2863 also adds `roll-statistic-for-actor.mjs`, the same relay for the rolls pf2e builds itself: `rollStatisticForActor(actor, "save:reflex" | "skill:<slug>" | "perception", args)` replaces `statistic.roll(args)` for a player-owned actor with an opted-in online owner, sending a `statisticRollRequest` that carries only UUIDs and plain data (a blind roll, a roll with no card or any argument that is not plain data runs digitally, never with an argument dropped); the owner's client rolls the statistic there (their dice configuration applies, the card is theirs) and answers with a `statisticRollResponse` the GM code reads by id. It imports only `roll-for-actor.mjs` (whose relay, pending list and Override it reuses) and `module.mjs` registers its socket listener (`registerStatisticRollSocket`) at `ready`. Its importers are the save, skill and perception roll sites: `combat-primitives.mjs`, `combat-base-reactions.mjs`, `combat-ability-reactions.mjs`, `combat-leaves.mjs`, `combat-leaves-4.mjs`, `combat-spell-executors.mjs`, `dungeon-strike-riders.mjs`, `giant-ant-army.mjs`, `hazard-reaction-runtime.mjs`, `puzzle.mjs`, `sacred-defense.mjs`, `skill-challenge.mjs` and `trap-combat.mjs`; a relayed roll's outcome is read with `outcomeOfRoll` (its own card id), and a caller whose own timeout waits on such a roll adds `relayWaitMs`.

#2397 adds Powerful Dive (the Wyvern, Bloom Wyvern, Bloodwing and Minognos-Ushad) and tightens Punishing Momentum's gate. `npc-powerful-dive.mjs` (pure; imports only `npc-prose-table.mjs` and `npc-trample.mjs`'s `sizeAtMost`) holds the reviewed table (`data/npc-powerful-dive.json`, hash-pinned, with a JSON schema), its validator, loader and matcher, `diveDescriptor` (a `shieldWallDescriptor`-shaped fly-then-claw-Strike move descriptor whose plan carries `dive`), `divePlanProblem` (the enemy must be the carrier's size or smaller; forward 20 ft as net distance and descend 10 ft read off the carrier's token elevation minus the target's, because the module has one fly height and no planned-path elevations), `applyDiveOnHit` (the free Grab, the default, or Prone) and `landDiver`. `npc-powerful-dive-execute.mjs` gathers the live inputs (the carrier's Punishing Momentum item, the creatures it holds through `heldCreaturesOf`, `applyGrabOnHit`) for one call-through line in `executeNpcMoveStrike`. `npcMoveDescriptorFor` and `planNpcMove` in `combat-leaves-4.mjs` each gain one call; the dive result's `grabbedIds` reach the creature event (`creature-events.mjs`), and `usedAbilityRecently` takes `target: "held"` (`npcSelfRequirementHolds` passes the held ids) so the four Punishing Momentum rows are offered only for a creature the dive Grabbed and the carrier still holds.

#2917 adds the take-off Fly so an AI flyer can use Powerful Dive. `flyer-takeoff.mjs` (imports `combat-primitives.mjs`, `combat-leaves.mjs`, `combat-leaves-2.mjs`, `combat-leaves-3.mjs`, `combat-leaves-4.mjs`, `dungeon-strike-riders.mjs` and `npc-powerful-dive.mjs`; imported only by `dungeon-combat.mjs`) holds `takeoffOffered` (the pure rule), `takeoffCandidate`, `takeoffFor` (reads the actor, asks `planNpcMove` with its new optional `opts.startElevation` whether a legal dive exists from the fly height, and treats a held creature, an immobilising condition or an enemy move-reaction in reach as hindering) and `takeOff` (re-reads the token elevation, calls `setMoverElevation(combatant, "fly")`, reports whether it changed). `dungeon-combat.mjs` makes three call-through lines: it computes `takeoffFor` before `buildCandidateList`, passes the result in, and dispatches the `takeoff` posture of a `stride` candidate to `takeOff` ahead of the generic Stride. `agent-candidates.mjs`'s `buildMovementCandidates` appends the precomputed candidate and `extraActionPermits` refuses it a Stride-only extra action; `agent-action-display.mjs` words the card.

#3256 gives AI flyers a landing and fall rule (pf2e Fly: an airborne creature that used no Fly action this round falls at the end of its turn). `flyer-fall.mjs` (imports `area-move.mjs`, `cat-fall.mjs`, `carry-landing.mjs`, `npc-glide.mjs` and `npc-prose-table.mjs`; no combat code, so `combat-leaves-2.mjs` can import it; imported by `combat-leaves-2.mjs` and `dungeon-combat.mjs`) holds the per-turn `flewTurn` actor flag (`markFlew`, set by `setMoverElevation` for every fly-mode move, so the take-off, Fly moves and Powerful Dive count), `flyerFallAtEndOfTurn` (the end-of-turn fall: 5 bludgeoning and Prone from the module's 10 ft fly height, Cat Fall and water reductions, a creature below landed on through `carry-landing.mjs`; a Glide creature keeps `combat-glide.mjs`'s rule, the `STAYS_ALOFT` audited exceptions (none in pf2e 8.7.2) are skipped, and a player-controlled flyer is only whispered about), and the Hover and Land candidates (`hoverLandFor`, `executeHoverOrLand`; a flyer with a legal Powerful Dive hovers, any other lands). `flyer-takeoff.mjs` adds `hoverPreferred` and a 2-action floor on the take-off. `dungeon-combat.mjs` makes call-through lines only: the `FLYER_CORE` bag, `runFlyerFallAtEndOfTurn` (called from `module.mjs`'s `pf2e.endTurn` hook), the candidate beside the take-off and the executor branch for the `hover` and `land` postures.

#2458 adds Taljjae's Exit Stage. `exit-stage.mjs` (pure; imports only `npc-prose-table.mjs` and `change-characters-logic.mjs`) holds the hash pin (`isExitStageItem`), the mask rule (`chooseBrokenMask`: an unbroken mask removed this cycle, then any other unbroken mask it is not wearing, then the worn one) and `executeExitStage`, whose collaborators arrive as an injected `core`. `exit-stage-core.mjs` is the leaf that supplies the real one (`EXIT_STAGE_CORE`): `planFarthestTeleport` (the `planNpcTeleport` checks, scored by the nearest-enemy distance), the scripted `{ teleport: true }` move through `walkLeapMove`, and the #2130 record through `change-characters.mjs`. The `exit-stage` row in `npc-reactions.mjs` is a `reducedToZero` reaction; `collectDeathReactionOptions` (`combat-leaves-4.mjs`) offers it only when `isExitStageItem` holds, and `executeDeathReaction` (`dungeon-combat.mjs`) makes one call-through line, like Ferocity but without Wounded.

#2915 models the overflow trait for an agent-controlled kineticist. `kinetic-overflow.mjs` (imports `combat-primitives.mjs`'s `findFeatItem` and `kinetic-state.mjs`; imported by `clear-as-air-feat.mjs` and `dungeon-combat.mjs`) holds the once-per-round `overflowRound` flag, the aura deactivation and `afterOverflowImpulse`, a post-action call-through in `applyAgentDecision` that reads the overflow trait from the impulse item. `kinetic-aura-unlock.mjs` (imports `clear-as-air-feat.mjs` and, for Walk Through the Conflagration's probe (#2168), `conflagration-walk-feat.mjs`; imported by `dungeon-combat.mjs`) is the registry of shaped-impulse probes that `computeKineticAuraEntries` concatenates, so Channel Elements counts the `conditionSelf`/`spellEffectSelf`/`conflagration` shapes the targeted builder skips.

#2490 records kineticist impulse uses so Sustain can find them. `impulse-sustain.mjs` (imports `npc-prose-table.mjs`, `sustained-effects.mjs` and `combat-primitives.mjs`; imported by `clear-as-air-feat.mjs`, `combat-leaves-3.mjs`, `turn-start-feat-trigger.mjs`, `impulse-sustain-deps.mjs` and `module.mjs`) holds the reviewed table `data/kineticist-sustained-impulses.json` (hash-pinned) and `recordImpulseUse`, which writes the existing `sustaining` flag with `self: true`. `impulse-sustain-deps.mjs` (imports `impulse-sustain.mjs` and `clear-as-air-feat.mjs`; imported by `dungeon-combat.mjs`) supplies `sustainDepsFor` with the effect check and the per-impulse extender, kept apart so the executor that writes the record imports no cycle. `sustained-effects.mjs` counts a `self` record sustainable while its effect stands.

#2863 adds `flat-check-probe.mjs`, a read-only live-verification probe (`api.probeLightFlatCheck`, registered in `module.mjs`): it reports why the pre-Strike light flat check is or is not due for an attacker and target (setting, scene darkness, the attacker's senses, the target's light, the DC) and, with `run: true`, calls the real `lightFlatCheckMisses` so a verifier can reach the owner's dice prompt without racing the AI service. It imports `light-adapter.mjs`, `light-model.mjs`, `combat-leaves.mjs` and `roll-for-actor.mjs`; nothing imports it but `module.mjs`.
#2691 adds `demoralize-on-hit.mjs`, a pure helper (`applyDemoralizeOnHit`) for the free Demoralize of Terrifying Charge: after the move executor's Strike (`dungeon-combat.mjs`, one call-through line and a small `demoralizeOnHitDeps()` that reuses `runManeuverCheck`, `applyManeuverOutcome` and the Demoralize immunity window) a hit attempts it, a miss, an immune target or a check with no result does not. `npc-move-parse.mjs` reads the five reviewed texts (`REVIEWED_RIDER_HASHES`, id `terrifying-charge`) into `plan.demoralizeOnHit`. The helper imports nothing.

#2137 adds `flag-write.mjs`, a neutral leaf (no imports) exporting `withRemovalMarkers(prev, next)`: Foundry's `setFlag` and flag `update` merge objects, so a key left out of the sent object stays stored; the helper adds a `-=key: null` marker for every key present in `prev` and absent from `next` (recursing into nested objects, arrays replaced). `force-hostility.mjs`'s `forcesWriteValue` now calls it (behaviour unchanged), `inhabit-body.mjs` uses it for the husk write (a husked corpse drops `inhabitedBy`) and `afflictions.mjs` for `writeMarker` (a stage change drops a stale `onsetUntil`, `onsetStage` and `lockedCondition`).
#3040 adds `start-combat-entry.mjs` (imports `dungeon-combat.mjs`'s `startCombat`), the target of `module.api.startCombat`: a test/verification pass-through that accepts a Scene or scene id and returns the new Combat's id, so a live check can start a combat through the REST relay. It creates a real Combat: scratch scenes only.
#3076 adds `scratch-rewards.mjs` (imports `combat-rewards.mjs`, `encounter-loot.mjs`, `force-loot.mjs` (#3275: the preview counts the same `lootPlanFor` plan the real payout pays) and `treasure.mjs`; imported by `dungeon-combat.mjs` and `start-combat-entry.mjs`): a scene flagged `noRewards` is scratch, and `resolveCombatInner`'s victory condition calls `skipScratchRewards` so a victory there skips `grantPartyXp` (XP, `readyToLevelUp`, its chat) and `moveLootToParty` (items, coins, loot card) and posts one 'rewards skipped' note with the would-be totals. `markNoRewards` (used by `module.api.startCombat`'s `opts.noRewards`) throws on a real-play scene (an `encounterScene` flag, a `dungeonRuns` setting entry, a `dungeonRoomBuilt` tile or a `dungeonSlot` token) before any combat is created.
#2208 adds per-force loot lists. `force-loot.mjs` (imports `encounter-loot.mjs`, `force-hostility.mjs` and `combat-primitives.mjs`'s `moveLootToParty`; imported by `dungeon-combat.mjs` and `set-loot-dialog.mjs`; never imports `dungeon-combat.mjs`, #2388) plans the victory payouts (`planLootPayouts`: the encounter-wide `loot` flag plus each fully defeated, non-allied force's own `forces.<id>.loot`, with that force's own-gear checkbox deciding its members' gear) and pays them (`payEncounterLoot`: one `moveLootToParty` call per paying list, one summed result); `resolveCombatInner`'s victory branch calls only `payEncounterLoot` in place of its old single `moveLootToParty` call, and `lootPaysOnVictory` mirrors that branch's scene condition. `encounter-loot.mjs` gains the field prefix for several Loot sections in one form, `forceLootOf`/`withForceLoot` and the per-card `wireForceLoot`/`renderForceLootSection`; `encounter-force-model.mjs` and `encounter-generator.mjs`'s `buildForceTable` carry a force's non-empty list, which `force-presets.mjs` drops. `set-loot-dialog.mjs` (imports `encounter-loot.mjs`, `force-hostility.mjs`'s table helpers and `forcesWriteValue`, `force-loot.mjs`'s `lootPaysOnVictory` and `agent-seat.mjs`'s `seatDialog`; imported by `module.mjs`) is the combat tracker's "Set loot..." entry for hand-started fights, writing the same two flags.

#3078 adds `encounter-participants.mjs` (pure, no imports; imported by `encounter-forces-dialog.mjs`, `encounter-generator.mjs` and `combat-leaves.mjs`): the Generate Encounter dialog's "Party members taking part" checklist (`participantsHtml`, `readParticipants`), the `participants` actor-id list normalizer (`normalizeParticipants`: `null` is the whole party), and the member and token filters (`subsetMembers`, `filterPartyTokens`). `generateEncounter` sizes the budget, the roster calls and the spawned party tokens from the subset and passes `participants` through `stageCombatForEncounterId` / `startCombatForEncounterId` (`startCombat`) to `createCombat`, which stores the `participants` Combat flag and hands the ids to `combatantTokens`, so a left-out member's token is not a combatant. `grantPartyXp` and `moveLootToParty` are unchanged: every character still gets the XP and the shared Party stash gets the loot.

#3082 adds `scratch-hold-ai.mjs` (imports `scratch-rewards.mjs` for `isRealPlayScene` only; imported by `dungeon-combat.mjs`, `module.mjs` and `start-combat-entry.mjs`): a scene flagged `holdAi` holds AI-controlled turns. `armAgentTimeout` and `runAgentDecisionLoop` each carry a one-line gate (`aiTurnsHeld`, `holdAgentTurn`), which covers every re-arm site because they all call those two functions; a held turn records the agent phase `held` and whispers the GM once per combat. `module.mjs` registers an `updateScene` hook (`handleHoldCleared`) that, when the flag clears, restarts the current AI turn through the same calls the turn start makes. `markHoldAi` (`module.api.startCombat`'s `opts.holdAi`, independent of `noRewards`) throws on a real-play scene before any combat is created.

#4177 adds `scratch-dungeon.mjs` (imports nothing: every collaborator is injected by `module.mjs`, which builds `module.api.testing` from `createScratchDungeonApi` inside the `ready` handler; imported by `module.mjs` only, never `dungeon-combat.mjs`, #2388), the target of `module.api.testing.{startDungeon, descendDungeon, deleteScratchDungeon}`, a GM-only test/verification entry point next to `startCombat` for the ops-verifier. `startDungeon` builds a dungeon on a NEW scene named `zz-scratch <runId>` carrying the scene flag `scratch: { runId, createdAt, actorIds }` (caps: 3 levels, 12 rooms per level, 2 scratch dungeons), through four small production seams: `createDungeonScene` takes a name and flags, `startDungeonRun` takes a `scratch` option (and a `seed`) that skips exactly `placePartyInRoom`, `scene.activate()`, `unpauseIfGmLessRun` and `focusCameraOnRoom`, and also the fire-and-forget `fulfillPendingCustomizations` agent-service call unless `scratch.fulfillCustomizations` is true, `selectTrap` takes a `force` (a named table trap with an `on` row, a matching text hash and a satisfied site; `populateSlotTrap` passes the run's `scratch.forceTrap`), and `dungeon-stairs.mjs` exports `defaultStairsDeps` so `descendDungeon` can run `useStairs` with activation and party placement off. (#4184) `startDungeon` also takes `hostUserId` (a non-GM user id or exact name, resolved against `game.users`, passed to `startDungeonRun` as the real Start flow passes a player's id: a hosted, GM-less run; one hosted run at a time) and `startScratchCombat` starts a module combat flagged `encounterId` (never `dungeonSlot`) on a scratch scene with only creatures the build recorded or zz clones (flag `zzScratch`, name `zz...`; never a Party member), using the production `startCombat` injected by `module.mjs`. `deleteScratchDungeon` throws unless the scene has the flag AND the name prefix, deletes only the actor ids the build recorded (never one with a token outside the chain, never a character), only the chain's combats and the chain's flagged scenes deepest first, and never calls `teardownDungeonRun` or `sweepLooseNpcActors`. (#4177 remainder) `scratch-force-trap.mjs` (imports `trap-placement.mjs` only; imported by `dungeon-scene.mjs` and `module.mjs`) makes `forceTrap` deterministic: `dungeon-scene.mjs`'s room build lets the first room of a scratch scene whose site fits the forced trap take it whatever the trap roll says, `populateSlotTrap` stamps the token `scratchForced` (landed or missed), and `startDungeon`/`descendDungeon` report `forced` and `forcedReason` through the injected `forcedReportOf`.

#4188 adds `forced-decisions.mjs` (imports `scratch-dungeon.mjs` for `isScratchScene` and `scratch-rewards.mjs` for `noRewardsScene` and `isRealPlayScene`; imported by `combat-leaves-3.mjs`, never `dungeon-combat.mjs`, #2388): a GM-only, scratch-only test hook that forces a `decision: true` reaction row to accepted or declined without the agent service. `resolveReactions` asks `forcedRequesterFor` at the one line where it picks the requester and passes the answer through `decideReaction` untouched; `mark` then stamps the decision `source: "forced"`. Rules are in memory, keyed by combat id, and never apply to a player-controlled reactor or to a scene that has stopped being scratch.

#4193 adds `trap-placement-order.mjs` (imports nothing; imported by `dungeon-scene.mjs`, never `dungeon-combat.mjs`, #2388): which rooms may have their trap placed once a room is built. A `lockedDoor` trap needs the locked gate on its room's exit border, and a gate is created with the CHILD's build, so `buildPopulateAndUnlockGraphNode` no longer places the trap at its own room's build: at the end of every build it asks `readyRoomIds` for the room itself (a leaf, or a rebuilt room whose children exist) and each parent whose last non-hidden child this was, and calls the exported `placeRoomTrap` (the former trap block, same conditions and `populateSlotTrap` call, idempotent through `hasTrapInRoom`) for each, catching and logging a failure so the room build never fails.

#4191 adds `fixture-items.mjs` (imports `forced-decisions.mjs` for `isForcedScratchScene`; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): the GM-only, scratch-only test hook `module.api.testing.grantFixtureItem`, which copies a real compendium feat, action or spell onto a scratch actor so the #3489 troop effect creators that the packs cannot set up (Revealing Light via Flash of Grandeur, Cover Fire) can be driven. The copy is flagged `testFixture`, capped at five per combat, and removed when the combat or the scratch dungeon is deleted.

#4192 adds `scratch-held-turn.mjs` (imports `scratch-hazard-turn.mjs` for the shared `assertScratchHeldCombat` guard and `forced-actions.mjs` for `readForcedActions`; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): the GM-only `module.api.readHeldTurn`, which shows what a dancing AI creature did at the start of its held turn on a scratch combat. It reads the forced-action record's `spent.strides` (now written by `spendDancingActions` in a second write after its stamp) and the turn state, and writes nothing; the held pending turn is built only on request because that call stores the turn's vocabulary picks.

#4259 adds `spell-save-auto.mjs` (imports nothing; imported by `reaction-intercept.mjs`, never `dungeon-combat.mjs`, #2388): the pure rules for rolling an AI creature's save automatically when a player casts a spell with a save at it. `interceptSpellMessage` stamps the cast card with `buildSpellSaveStamp` (written whether or not a counteract-style reaction is eligible, in the same `updateSource` as the reaction stamp), and `rollAiSpellSaves`, a `createChatMessage` handler on the acting client, rolls each target `aiSaveTargets` names through `rollSaveWithReactions`, once per card (an in-memory set plus the persisted `aiSavesRolled` flag). #4268 extends it: `rollAiSpellSaves` records each target's save outcome on the cast card (`aiSaveOutcomes`), and `applyAiSpellDamage`, a second `createChatMessage` handler, applies the player's own damage roll to those targets through `applyBasicSaveDamage` once per damage card (`damageCardLink` and `aiDamageTargets` in the leaf pick the card and targets; `reaction-intercept.mjs` now also imports `area-damage-option.mjs`). #4298 adds `pickSpellConditions` to the leaf and `applyAiSpellConditions` to `reaction-intercept.mjs`, called inside `rollAiSpellSaves` after each target's outcome: a reviewed spell-degree row first (through `applyRowDegreeTo`, now shared with `castSpellDegreeRow` in `spell-degree-cast.mjs`), else the spell text's condition tags; `reaction-intercept.mjs` now also imports `spell-degree-cast.mjs`, `agent-candidates.mjs` (`parseConditionsByOutcome`) and `troop-segments.mjs`.

#4284 adds `scratch-heuristic-turn.mjs` (imports `scratch-hazard-turn.mjs` for the shared `assertScratchHeldCombat` guard and `controlled-creature.mjs` for the refusal note's `THRALL_REFUSED_MARKER`; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): `createHeuristicTurnApi({ play })` is spread into `module.api.testing` through `extraApi`; `playHeuristicTurn(combatId, opts)` runs the production no-AI-service fallback turn (`playHeuristicTurn`, #3531, injected by `module.mjs`) once for the current combatant of a held `zz` scratch combat after every guard, and returns the actions, the positions, the chat ids it created and `refused` (read from the marked thrall refusal note).

#4306 adds `scratch-run-candidate.mjs` (imports `scratch-hazard-turn.mjs` for the shared `assertScratchHeldCombat` guard; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): `createRunCandidateApi({ getPending, apply })` is spread into `module.api.testing` through `extraApi`; `runCandidate(combatId, { combatantId?, candidateId | name })` runs one pending candidate of the current combatant of a held `zz` scratch combat through the production `applyAgentDecision` after every guard, and returns the chat ids it created and the text of its GM whispers. The same ticket adds `emanationGeometryNote` and `shapeGeometryNote` to `combat-leaves-2.mjs` (they re-measure an area for the #4190 troop geometry note only) and prints the note from the NPC-ability, cost-scaled area save, Blood Spray, Sword-Light and pleroma-sphere executors; `docs/area-geometry-note-inventory.md` lists every file that uses an area finder and `tests/area-geometry-note-sites-guard.test.mjs` fails on one that neither prints the note nor is listed.

#4380 widens the #4306 test hook for a verifier's scratch player character: `scratch-hazard-turn.mjs` exports `isScratchPlayerActor` (a flagged `zz` clone with a token on a held `zz` scene, never a Party member), `runCandidate` skips its character and player-owned refusals only when it passes, and `scratch-run-candidate.mjs` gains `answerReaction`, which answers the open prompt of such a clone as the GM through the existing prompt registry. `player-reactions.mjs` gets the `scratchPlayerIds` option of `playerReactionOwners` and a resolver seam (`setScratchPlayerResolver`, registered by `module.mjs` at `ready`) because the combat leaves cannot import the scratch modules; `livePlayerReactionOwners` is the one production line that reads it. No new file, no new import edge.

#4417 adds `scratch-turn-handlers.mjs` (a leaf: imports only `scratch-hazard-turn.mjs` for the shared guards and `scratch-run-candidate.mjs` for its note helpers; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): `createScratchTurnApi({ handlers, entry })` is spread into `module.api.testing`'s `extraApi` and gives the ops-verifier `runTurnHandlers(combatId, { combatantId, phase })` (the curated turn-start or turn-end handler lists, run against a read-only view of the combat that names the combatant as current or previous, without advancing the turn) and `runAuraEntry(combatId, { tokenId, toCell })` (the production entry check against a view of the token at a cell, no position written; `toCell` is in canvas-origin cells, so on a padded scene add the sceneRect offset, #4435). Every production function arrives through `deps` from `module.mjs`'s `SCRATCH_TURN_HANDLERS` table, so the leaf imports no combat core; `tests/scratch-turn-handlers-wiring.test.mjs` pins the lists against the `updateCombat` handler (a new turn step must be listed or excluded). `npc-aura-enter-hooks.mjs` gained three behaviour-preserving exports the hooks share with production: `runAuraEntryChecks`, `runAuraEnterStartHalf`, `runAuraEnterEndHalf`.
#4420 adds `scratch-kineticist.mjs` (imports `scratch-dungeon.mjs` for `isScratchScene`, `choice-resolvers.mjs` for `sluggify` and `fire-sources.mjs` for `registerSpellFire`; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): the GM-only, scratch-only test hooks `module.api.testing.buildScratchKineticist` and `placeScratchFire`. The builder makes ONE `zz` character with ONE `Actor.create` holding the class and every feature item copied from the pack (a lone class item would grant its features and open dialogs on the GM's client), the Kinetic Gate's selections preset, the aura effect and Walk Through the Conflagration; `removeScratchKineticistsOnScene` joins the scratch scene's `afterDelete` chain. `cell` is `{ col, row }` in canvas-origin cells.

#4473 moves the machinery the kineticist builder shares into `scratch-class-builder.mjs` (imports `scratch-dungeon.mjs` for `isScratchScene` and `choice-resolvers.mjs` for `sluggify`; no behaviour change, `scratch-kineticist.mjs` now imports it): the guards, the pack lookup and copy, the one `Actor.create`, the undo of a half-built actor, the token placement, the per-class cap and the one per-scene cleanup, `removeScratchClassActorsOnScene`, that `module.mjs` chains into `afterDelete` for every class builder. `scratch-magus.mjs` (imports the core and `choice-resolvers.mjs`; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388) adds `module.api.testing.buildScratchMagus(sceneId, { name, level?, cell?, weapons, spells, feats, hybridStudy? })`: the class first and its features at or below the level in one `Actor.create`, weapons held one per hand, a hand-built prepared arcane entry with the spells in `system.slots.slotN.prepared`, and the magus class feats asked for (the level defaults to the highest feat level), so the ops-verifier can drive Split Spellstrike and Whirlwind Spell from a script. Magus Spellcasting builds no entry of its own (its rules are empty), which is why the entry is made here.

#4474 adds `scratch-gunslinger.mjs` (imports `scratch-class-builder.mjs` for the core, `firearm-state.mjs` for `isLoadable`, `loadedRounds` and `ammoCapacity`, and `choice-resolvers.mjs` for `sluggify`; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388; the core is unchanged): `module.api.testing.buildScratchGunslinger(sceneId, { name, level?, cell?, way?, firearms, ammo?, feats? })` builds the class first plus its features at or below the level in one `Actor.create` (Gunslinger's Way preset through `rulesSelections.way`, default Pistolero), with up to two held loadable firearms whose loaded state is their `system.subitems` (the ammo, the same field the system's own `weapon.attach` writes), and returns `{ actorId, tokenId, weaponIds }`; `setScratchFirearmLoaded(actorId, weaponId, loaded)` sets or clears those rounds on a firearm this builder recorded, so the ops-verifier can drive the gunslinger feat target sites of #4441 (`executeGunslingerFeat`, `gunslingerFeatNow`) from a script.

#4483 adds `scratch-burst-center.mjs` (imports nothing; imported by `combat-agent-loop.mjs` and `module.mjs`), `scratch-burst-centers.mjs` (imports `areaPatchOf` from `agent-candidates.mjs`) and `scratch-area-placements.mjs` (imports the combat primitives and leaves); the last two are imported by `module.mjs` only, never `dungeon-combat.mjs`, #2388): `module.api.testing.runCandidate(combatId, { candidateId | name, centerId })` runs a basic burst or a cast area spell centred on the foe the caller names. The pick is not an object the test API can edit (`applyAgentDecision` rebuilds the pending turn and looks the candidate up by id), so the option is a one-shot override keyed by combat, combatant and candidate id, applied at that one lookup (`withBurstCenter`, the single seam in `applyAgentDecision`) and cleared by `runCandidate`'s `finally` and the combat's deletion (a `deleteCombat` hook through `safeRegister` at `ready`). The legal centres and the patch come from the production placements: `burstPlacementsFor` (exported from `npc-basic-burst-execute.mjs`, the same `placementsFor` call the executor makes), and `areaSpellPlacementsForCandidate` (the new `scratch-area-placements.mjs`, which calls the same `areaSpellCenters` and `computeAreaPlacements` the turn builder does and leaves `combat-agent-turn.mjs` untouched); `areaPatchOf` in `agent-candidates.mjs` is shared by the area-spell candidate builders and the patch, so the two cannot drift. Hook order in `module.mjs`: a test slices the file from the first `Hooks.on("updateCombat"`, so a new `updateCombat` or `deleteCombat` registration goes after the main `updateCombat` handler (the #4459 and #4483 ones sit at the end of the file).

#4521 ("choice of" templates: Zoaem's Behold!) adds no file. `npc-ability-parse.mjs` records the second template of the exact wording "choice of a @Template[A] or a @Template[B]" as `alternateShape` and exports `descriptorForShape(descriptor, shapeKey)`, which `combat-npc-abilities.mjs` (`executeNpcAbilityCandidate`) and `combat-leaves-3.mjs` (`computeReadyNpcAbilities`) now import. The ready list carries a second entry per such item (`shapeKey: "alternate"`, slug `<slug>--alternate`) that `agent-candidates.mjs` passes through to the vocabulary and the candidate (id `npcAbility:<itemId>:alternate`); the item's one frequency use serves either entry. `scratch-area-placements.mjs` gains `npcAbilityBurstPlacements` and so imports `computeReadyNpcAbilities` (`combat-leaves-3.mjs`), `npcBurstCenters` (`combat-leaves-4.mjs`) and `npcAbilityRangeSquares` (`agent-candidates.mjs`); `scratch-burst-centers.mjs` takes it as a third injected reader (`deps.npcBurstPlacements`, wired by `module.mjs`), still never imported by `dungeon-combat.mjs`.

#4459 adds `scratch-forced-route.mjs` (imports nothing; imported by `combat-leaves-4.mjs`) and `scratch-forced-route-api.mjs` (imports only the store; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): `module.api.testing.forceRoute(combatId, combatantId, cells)` and `clearForcedRoute` store a route of 1 to 12 `{ col, row }` cells for a `zz` NPC mover on a held scratch combat (the guards, `assertScratchHeldCombat` and a player-actor test, are injected by `module.mjs`, which is why the api file needs no scratch import and no cycle with the combat leaves arises). The seam is one line in `planNpcMove`: its plain-move walk is `forcedWalkFor(...) ?? planPostureWalk(...)`, so a forced route walks the given cells through the real executor and riders, and with none `planNpcMove` is unchanged. `forcedWalkFor` reuses the planner's own legality (`stepLegal`, exported from `pathfinding.mjs`, the mover's own `isBlocked` so a mover that may not pass a Large segment is still refused, the terrain cost within the move budget, and an unoccupied last cell) and the #4461 path-set re-route leaves a forced walk alone. A route lasts until `clearForcedRoute`, the end of the mover's turn (an `updateCombat` hook) or the combat's deletion (a `deleteCombat` hook), both registered through `safeRegister` at `ready`.
#4373 (live fix) adds `scratch-terrain-art-api.mjs` (no imports; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): `module.api.testing.explainTerrainArt(sceneId)` is a GM-only, `zz`-scene-only, read-only dry run of the terrain-art sync (`explainSceneTerrainArt` in `terrain-art-hooks.mjs`, injected by `module.mjs`): it names the first gate that stops a sync and, per Region, the art kind, why it was skipped and what it would draw. Each real sync also logs one INFO line (created / removed, each Region's kind and outcome).
#4520 adds the leaf `npc-own-offer-families.mjs` (imported by `npc-ability-gates.mjs`, never `dungeon-combat.mjs`; it imports only the reviewed-table matchers and loaders of the families the offer loop guards): `OWN_OFFER_FAMILIES` lists each family of `computeNpcSelfEntries`' guards (Word of Advice, False Foe, Consume Soul, Glide, the ally-reaction grants and the rest) with its item-level matcher, and `explainNpcAbilityGates` prints `offered: null`, vocabulary `ownOffer` and an `own-offer: family <name> (#<issue>)` reason for a matched ability instead of a `parse:` verdict, pointing at the candidate list. The loop is not edited; `tests/npc-own-offer-families-scan.test.mjs` reads its source and fails when a guard has no row or a row's key is in no guard.

#4316 adds `scratch-disable-hazard.mjs` (imports `scratch-hazard-turn.mjs` for `assertScratchHeldScene`, the scene form of the shared held-combat guard that #4284 widened to accept a scratch dungeon scene; imported by `module.mjs`, never `dungeon-combat.mjs`, #2388): `createDisableHazardApi({ attempt })` is spread into `module.api.testing` through `extraApi`; `disableHazard(sceneId, { actorId, skill, hazardTokenId? })` runs the production `attemptTrapDisableForScene` unchanged from the relay GM after every guard (held `zz` scratch scene, attempter in `scratch.actorIds`, exactly one live trap hazard) and returns the roll, `spent`/`triggered`, the chat ids it created and their text.

#2449 adds `npc-degree-effect-item.mjs` (imports `combat-leaves.mjs`'s `recordNpcAbilityExpiry`): a reviewed save-override degree may name a pack effect item (`effectItem`, a compendium UUID); `applyNpcAbilityDegree` hands it to `grantDegreeEffectItem`, which creates the pack item as is on the target (flagged module-owned and `endsWithCombat`) and tracks it while the degree's first condition lasts; `removeTrackedCondition` deletes it when that condition ends. Funereal Dirge is the first row.

#2130 adds Taljjae's Change Characters and Second Act. `change-characters-logic.mjs` (imports `npc-prose-table.mjs`'s `descriptionHash`) holds
the pins to the 8.7.2 texts, the mask cycle, the persona item diff and Second Act's availability; `change-characters.mjs` (imports the logic file only)
holds the swap (pack read of `pf2e.lost-omens-bestiary`, items, heal, record, rollback), the offer (`changeCharactersEntries`, family
`changeCharacters`), the executor and `secondActAtTurnStart`. `dungeon-combat.mjs` imports both, never imported back (#2388), and hands the second its
collaborators in the frozen `CHANGE_CHARACTERS_CORE`; `turn-start-feat-trigger.mjs`'s `emitTurnStart` calls the registered `secondAct` dep after its own
emit, so Second Act runs under the same once-per-turn stamp.
#1673 adds the Interpose bond record: `bond.mjs` (no imports, injected scene and adjacency) reads the
GM-set `bond` flag (`{ hostTokenId, state }`), cleans an unreadable or stale record best-effort, and
backs the `bondedWithHost` and `bondedOrAdjacentToWard` requirement predicates and the
`bond-target` filter of #1759's single-ally table (three Interpose entries). `dungeon-combat.mjs`
imports it for those predicates and for the target resolution.
#2011 adds the guardians' bond lifecycle: `bond-lifecycle.mjs` (imports `bond.mjs`, `combat-leaves.mjs`,
`combat-primitives.mjs`, `placement.mjs`, `pathfinding.mjs`, `npc-prose-table.mjs`; nothing from the core) holds the
reviewed Bond with Host or Ward / Peel Away / Fly Free table (`data/npc-bond-abilities.json`), their candidates and
executors, the hook handlers that keep a bonded guardian's hidden token on its host's square and free it when the host is
deleted or defeated (registered by `module.mjs`), and Retaliate's bond gate and riders. `dungeon-combat.mjs` imports it
for the candidate and executor dispatch, the bonded-guardian candidate filter and hidden-target check, and the Retaliate
gate and riders.
#4163 adds `hash-gate-miss.mjs` (no imports; imported by `bond-lifecycle.mjs` and `npc-ally-single-table.mjs`): when an ability's name
matches a reviewed row but its text hash does not, the gate logs one warning per name and hash instead of silently not offering it.
The bonded-guardian candidate filter now also keeps Interpose, whose text requires the guardian to be Bonded.
#2359 adds the constant Share Life effect: `share-life.mjs` (imports `bond.mjs` and `combat-primitives.mjs`'s
`whisperGmContent`; nothing from the core or from `bond-lifecycle.mjs`) holds the split (`landedDamage`, `splitDamage`,
`isSplitEligible`) and the `preUpdateActor` / `updateActor` pair on the stashed-HP pattern of `fated-duel-guards.mjs`;
`bond-lifecycle.mjs` imports it, registers the pair in `registerBondHooks` and passes it `guardiansBondedTo`.
#2827 adds `share-life-seam.mjs` (imports `bond.mjs`, `combat-primitives.mjs` and `share-life.mjs`; imported by `reaction-intercept.mjs`), which halves a hit BEFORE the host's IWR inside the `applyDamage` wrapper and writes the guardian's remainder through `share-life.mjs`; the pair stands down while a seam call is in flight and stays the fallback for direct HP writes.
#2360 adds the higher AC and saves of a bonded guardian and its host, and area effects on both: `guardian-defenses.mjs` (imports only
`bond.mjs`'s `guardiansBondedTo`, which moved there from `bond-lifecycle.mjs`, still re-exported by it; nothing from the core) holds the
comparison (`defenseDeltas`, `hostValueWithout`), the module-managed host effect (an untyped `FlatModifier` per statistic equal to the
guardian's value minus the host's full value without that modifier, so the host ends at the higher value exactly), `reconcileDefenses`
(idempotent) with its deferred, coalesced, active-GM hooks, `withBondedGuardians` and the player-placed Region note (`onRegionCreated`).
`bond-lifecycle.mjs` registers the hooks in `registerBondHooks`; `combat-leaves.mjs` (`computeAreaPlacements`, `computeConePlacements`),
`combat-leaves-4.mjs` (Briar's Hold) and `dungeon-combat.mjs` (the area executors, the square auto-hit placement) call `withBondedGuardians`.
#2012 adds the pairing of a generated guardian: `guardian-pairing.mjs` (imports `bond.mjs`, `bond-lifecycle.mjs` and `combat-primitives.mjs`; never `dungeon-combat.mjs` or a combat core, #2388, and no combat exists at that point) holds `pairGuardians(scene, placed)`, which starts each Chakanaj, Tattoo Guardian or Thorn Guardian of one placed roster bonded to the nearest creature of the same roster (never a player character or another guardian; ties to the higher level, then the name, then the token id; no random draw, no seeded state touched). It writes through `bond-lifecycle.mjs`'s `writeBond(actor, token, hostToken)`, the write half `performBond` also calls, so one path builds the record. `encounter-generator.mjs`'s `spawnEncounterTokens` calls it once, after the roster's tokens exist, with the scene its callers now pass; `dungeon-scene.mjs`'s `revealSlotTokens` leaves a bonded guardian hidden on its host (it imports `isHiddenBondedGuardian` from `bond-lifecycle.mjs`).

#2181 adds the goblinoid form of a generated barghest: `generated-form-flags.mjs` (imports `npc-prose-table.mjs`, `prng.mjs` and `combat-primitives.mjs`; never `dungeon-combat.mjs`, #2388) holds `pickGoblinoid(seed, key)` (a pure hash, equal weight, no random source read) and `setGeneratedFormFlags(scene, placed, { seed })`, which sets the actor flag `changeShapeGoblinoid` once on each placed Barghest or Greater Barghest whose Change Shape item matches the reviewed `assumeForm` row by name and description hash (the Monster Core barghest does not), leaving any existing value alone. `encounter-generator.mjs`'s `spawnEncounterTokens` calls it right after `pairGuardians`, seeded by the encounter id; the pick is keyed by creature name and ordinal in the roster, never the random token id.
#1762 adds NPC zone and area abilities: `zone-effect-region-behavior.mjs` (no imports; a third
Region behavior beside the terrain and trigger ones, forwarding Foundry 14 token enter and exit
events to a handler) is imported by `prose-zones.mjs` (the handler `onZoneEffectEvent`, which
gives and removes a creature effect tagged `zoneEffect.regionId`, with injected deps; removal on
expiry, source defeat and combat end goes through `removeZone`) and by `module.mjs` (registration
and wiring). Terrain zones gain `levels` and `exemptIfSpeed`. Conductive Downpour is a
`data/npc-prose-abilities.json` entry, and Scraping Clamor an entry in #1758's ally-area table with
the new `audience: "all"`.
#1760 adds the NPC marked-target abilities: `npc-marked-target.mjs` (reviewed table
`data/npc-marked-target-abilities.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-marked-target-abilities.schema.json`; imports only `npc-prose-table.mjs`) holds
the pure rules (`legalFoes`, `allyAudience`, `markEffectsToRemove`) and `LEFT_OUT`.
`npc-marked-target-apply.mjs` (no imports, injected deps) binds the `TokenMark`, creates the
caster's and the allies' marks and removes the prior ones. `dungeon-combat.mjs` offers one entry
per legal foe (`markedTargetCandidates`) and wires the executor; the marks carry `agentSelfEffect`
and `markTargetTokenUuid`, so the existing #946 lifecycle removes them. The audit tool counts a
matched item as `handledElsewhere`. #3352 drives the first-hit and prey toggles of those marks: `first-attack-toggle.mjs` (imports only `npc-prose-table.mjs`; reviewed table `data/npc-first-attack-toggles.json`, pinned per carrier by `descriptionHash`, audited by `tools/audit-first-attack-rows.mjs` against `tests/fixtures/first-attack-review.json`) flips `first-attack` / `precision-edge` / `hunted-prey` around one Strike, Seek or Track against a marked target, spends the first hit only on a hit, and is called from `withMarkedToggle` in `combat-leaves-2.mjs`; the Hunt Prey, On the Hunt, Hunt Will and Mark for Death texts that carry them are entries of the marked-target table.
#1702 adds Grasping Tendrils and Fungal Possession: `prose-zones.mjs` gains the cone zone shape (`conePolygonPx`, `bestConeFacing`, `pointInPolygon`) and `withZoneTargetToggle` (the akata's own roll option, switched on by `dungeon-combat.mjs`'s two Strike wrappers for a target inside its own cone); `terrain.mjs`, `terrain-region-behavior.mjs` and `terrain-modes.mjs` carry the enemy-only zone field (`enemyOnlyOfTokenId`, resolved by an `isEnemyOf` option that `buildMoverCellCost` supplies); `creature-events.mjs` logs `killed` and `targetSize` on Strike events; and `npc-fungal-possession.mjs` (reviewed table `data/npc-fungal-possession.json`, schema `data/schema/npc-fungal-possession.schema.json`; imports `npc-prose-table.mjs` and `creature-events.mjs`) is imported by `dungeon-combat.mjs`, whose `possessionCandidate`/`applyNpcFungalPossession` offer and run it.

#2831 adds the Vizier dragons' Word of Advice. `word-of-advice.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its collaborators in the frozen `WORD_OF_ADVICE_CORE`; it imports only `npc-prose-table.mjs`'s `descriptionHash`; imported by `dungeon-combat.mjs` and `tools/npc-self-audit.mjs`) holds the reviewed table `data/npc-word-of-advice.json` (schema `data/schema/npc-word-of-advice.schema.json`; four entries pinned by item name and `descriptionHash`, differing only in the extra fire dice), the loader, `wordEntryFor`, the offer (`wordAllies`, `wordOfAdviceEntries`: one `npcSelf` entry per module-controlled ally within 60 feet) and the executor (`executeWordOfAdvice`: the ally Strikes first when a foe is in reach, else Strides toward the nearest foe and then Strikes, at multiple attack penalty 0, with the extra dice from `npc-move-trailing.mjs`'s `applyMoveBonusDamage`).

#2832 adds the Obcisidaemon's Consume Soul. `consume-soul.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its collaborators in the frozen `CONSUME_SOUL_CORE`; it imports only `npc-prose-table.mjs`'s `descriptionHash`; imported by `dungeon-combat.mjs` and `tools/npc-self-audit.mjs`) holds the reviewed table `data/npc-consume-soul.json` (schema `data/schema/npc-consume-soul.schema.json`; one entry pinned by item name and `descriptionHash`), the loader, `soulEntryFor`, the AI's mode choice (`chooseSoulMode`: Healing at or below half HP and never blocked by a marker, else Empower Weapon with the rune the nearest foe is weakest to, else Empower Spell; the same Empower is not re-offered while its `consumeSoul` marker effect lasts), the one `npcSelf` entry it offers (`consumeSoulEntries`) and the executor (`executeConsumeSoul`: Healing through `applyNpcSelfHeal`, or a module effect with a `status` FlatModifier or an `AdjustStrike` rune rule scoped to the weapon's item id, ending at the end of the creature's next turn).

#3743 adds Otari Ilvashti's Infested Shadow. `infested-shadow.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its collaborators in the frozen `INFESTED_SHADOW_CORE`, including `placementDepsFor` (the square reads that `forcedMoveDepsFor` in `combat-leaves-3.mjs` exposes as `reads`), `npcStrikeSeries`, `applyNpcAbilityDegree` and `applyExposure`; it imports `npc-prose-table.mjs`'s `descriptionHash`, `placement.mjs`'s `footprint`/`overlaps`, `forced-move-single.mjs`'s `neighbourCells` and `afflictions.mjs`'s `findAfflictions`; imported by `dungeon-combat.mjs`) holds the reviewed table `data/npc-infested-shadow.json` (schema `data/schema/npc-infested-shadow.schema.json`; one entry pinned by item name and `descriptionHash`), the loader, `shadowEntryFor`, the pair choice (`infestedShadowPairs`: a foe host within 30 feet, ranked a host without filth fever first then the nearest, and a different foe target within 5 feet of the host's square, plus a free stand-in square beside both that has no wall, barred terrain, lava, hazardous Region or trap/hazard token), the one `npcSelf` entry it offers (`infestedShadowEntries`) and the executor (`executeInfestedShadow`: a scripted displace out to the stand-in square, one Ghostly Hand Strike at the turn's MAP, a displace back to the exact start that always runs, Off-Guard until the start of Otari's next turn on a hit, and the host's exposure to filth fever whether or not it hits).

#1949 adds the abilities that let allies use a reaction at once. `ally-reaction-grants.mjs` (#2388: a combat module that never imports `dungeon-combat.mjs`; the core hands it its collaborators in the frozen `ALLY_REACTION_GRANT_CORE`, including `getReactionUsed`/`markReactionUsed`, `hearsAndUnderstands`, `strideByPosture`, `npcStrikeSeries` and `statusModifier`; it imports only `npc-prose-table.mjs`'s `descriptionHash`; imported by `dungeon-combat.mjs` and `tools/npc-self-audit.mjs`) holds the reviewed table `data/npc-ally-reaction-grants.json` (schema `data/schema/npc-ally-reaction-grants.schema.json`; four entries pinned by item name and `descriptionHash`: I Am the Law!, the two reaction-Step texts of Bark Orders and Dance, Puppets, Dance!), the loader, `grantEntryFor`, the offer (`grantAllies`, `allyReactionGrantEntries`: one `npcSelf` entry per use naming the AI-controlled allies, never a player's character, a defeated, Dying, Unconscious or reaction-spent ally) and the executor (`executeAllyReactionGrant`: I Am the Law! has up to three lower-level allies Strike at variant 0 with a status modifier on that roll; Bark Orders has each hearing ally with no foe in reach take a 5-foot Step; each acting ally's reaction is recorded with `markReactionUsed`, a decline records nothing; #3735: Dance, Puppets, Dance! is the third kind, `useAbility`: the core also hands the module `allyAbilityEntries` (`computeNpcSelfEntries`), `runAllyAbility` (`executeNpcSelfCandidate`) and `rankAbilities` (`buildNpcSelfVocabulary`), the offer and the executor are async for that kind, and the named troop's chosen ability runs through its own executor charged only to its reaction; the owner ruled that the leader commands its own named troop although it shares no language, so the row's `noLanguageCheck` skips only the understanding half of `hearsAndUnderstands` (`understand: false`), hearing is still required, and the card says so). Artificer's Command is a plain entry of the single-ally table (`npc-ally-single-table.mjs`); its two filters `lowerLevelThanSelf` and `perceivesUser` are evaluated in `combat-leaves-2.mjs`'s `allyMatchesBuffFilter` (the latter reads `stealth-detection.mjs`'s `stateFor`), and `resolveAllyBuffTargets` (`combat-leaves-3.mjs`) skips its line-of-sight test for an entry that carries `perceivesUser`.

#2878 adds `combat-scoped-effect.mjs` (pure, imports nothing; imported by `combat-leaves.mjs`, `forced-strike.mjs`, `save-outcome-effects.mjs` and `npc-drain-apply.mjs`): `withEndsWithCombat` flags an agent-tagged effect `endsWithCombat` when its own duration is in rounds, so `cleanupAgentSelfEffectsPass` removes it when the encounter ends (minutes, hours and days are world time and stay); the fixed-duration sources (Final Shot, Arcane Shroud, the Quickened effects) carry the flag literally, and `tests/combat-end-effect-guard.test.mjs` fails for any round/turn-based effect source that neither decides nor is allow-listed.

#2905 extends `combat-scoped-effect.mjs` to effects that are NOT agent-tagged (their consumers read `agentSelfEffect` as "the AI's own self effect", so the tag is not added): `withModuleEndsWithCombat` flags any module-built source whose own duration is rounds + turn-start / turn-end `endsWithCombat`, and `endsWithCombatOnly` is the second, independent predicate `cleanupAgentSelfEffectsPass` (`combat-leaves-3.mjs`) removes by. It is imported by `called-shot.mjs`, `cover-fire.mjs`, `consume-soul.mjs`, `feint-off-guard-effect.mjs`, `unleash-psyche.mjs`, `maelstrom-flow.mjs`, `npc-cast-with-ability.mjs`, `combat-leaves.mjs` (Revealing Light, Iron Command), `save-outcome-effects.mjs` (an NPC ability penalty on a target) and `combat-leaves-3.mjs`. The effects with their own end rules (the timed self-state family, hazard buffs, the 1 day / 1 hour immunities) stay allow-listed with the reason in `tests/combat-end-effect-guard.test.mjs`.

#2835 adds Stoke the Fervent (the Urdefhan Tormentor and High Tormentor) as two rows of the reviewed ally-area table (`data/npc-ally-area-effects.json`), with two optional entry fields: `durationRounds` (a dice string rolled once per use by `applyNpcAllyEffect` in `combat-leaves-4.mjs`, written into every created effect's `system.duration`) and `forcedStrike`. `forced-strike.mjs` (#2388: imports only `combat-scoped-effect.mjs`; imported by `combat-leaves-2.mjs`, `combat-leaves-4.mjs` and `npc-ally-area-apply.mjs`) holds the pure half: the effect-source helpers (`withRolledDuration`, `withForcedStrikeFlag`, the marker `flags.pf2e-dungeon-crawl.forcedStrike`), `forcedStrikeOn(actor)` and `forcedStrikeCandidates`, which narrows a module-driven affected creature's candidates to Strikes (enemies, else a reachable ally, else End turn with a GM line) on its last action of a turn it has not attacked in. `withForcedStrike` (`combat-leaves-2.mjs`) is the thin wrapper `dungeon-combat.mjs` calls in the `withSustained` chain beside `withCompulsion`; `npc-ally-area-apply.mjs` adds the GM note for an affected creature the module does not drive.

#2381 adds the ongoing-effect abilities (curses and lingering conditions). `npc-ongoing-effects.mjs` (#2388: imports only `npc-prose-table.mjs`'s `descriptionHash`) holds the reviewed table `data/npc-ongoing-effects.json` (schema `data/schema/npc-ongoing-effects.schema.json`; rows pinned by item name and `descriptionHash`), the loader, `ongoingOffered`, `ongoingCompulsionOf` and the record maths (`stackStep`, `decayStep`, `extendStep`, `saveDue`). `npc-ongoing-execute.mjs` (imports `npc-ongoing-effects.mjs`, `curse.mjs` and `inline-dc-bonus.mjs`; the core hands it its collaborators in the frozen `ONGOING_CORE`) offers the `npcSelf` entries (single targets, cones, and group C's emanations that are never offered while an ally would be caught) and applies a use: Will save, degree conditions and penalties, an extension of what a creature already carries (Beckoning Call, Worm Trill, Fiddle), and the `flags.pf2e-dungeon-crawl.ongoing` record on a module effect (a #1096 curse record for the curses). `ongoing-schedule.mjs` (imports `npc-ongoing-effects.mjs` and `curse.mjs`; the deps come from `ONGOING_SCHEDULE_CORE`) runs the clock registered from `module.mjs`: repeat saves at turn start (rolled for AI creatures, a GM whisper for player characters), stacking decay on `updateWorldTime`, Vanth's rise on a gained dying condition, and group C's attacked and turn-end rules (`onAttacked`, `runTurnEnd` on `pf2e.endTurn`). `combat-leaves-4.mjs` imports `ongoing-schedule.mjs` for `handleOngoingAttack`, which `handleAttackEndsCompulsion` calls on an attack-roll message; `combat-leaves-2.mjs` imports `npc-ongoing-effects.mjs` so `withCompulsion` also narrows a creature carrying a Beckoning Call record (`ongoingCompulsionOf`). `dungeon-combat.mjs` and `combat-leaves-3.mjs` import the table and executor, the latter only to skip the report-only save reader for a table-owned ability.

#2765 adds Compel Condemned, Sound Mimicry, Luring Cry and False Foe. Compel Condemned (Catrina, Yianyin) is two more group C rows in `data/npc-ongoing-effects.json`, with three additive validator fields (`extend.laterRoundsOnly`, `attacked.trigger` / `attacked.immuneOnFree`): a single-target use that extends also extends every other creature the source still affects (`npc-ongoing-execute.mjs`), and damage frees a failure with the 24-hour immunity (`onDamaged` in `ongoing-schedule.mjs`, run from an `updateActor` hook that `registerOngoingHooks` adds, with `setImmunity` in `ONGOING_SCHEDULE_CORE`). `sound-mimicry.mjs` (#2388: never imports `dungeon-combat.mjs`; imports `npc-prose-table.mjs`, `creature-events.mjs` and `npc-ongoing-execute.mjs`; the core hands it its collaborators in the frozen `MIMICRY_CORE`) holds the reviewed table `data/npc-sound-mimicry.json` (schema `data/schema/npc-sound-mimicry.schema.json`: the Leucrotta's and Graul's Sound Mimicry and the Leucrotta's Luring Cry), the loader and matcher, the offers and the two executors: Sound Mimicry rolls one Deception check against each listener's Will DC and stores the deceived ids in the combat flag `soundMimicry`; Luring Cry is offered only while the event log says the creature's last action was Sound Mimicry (`lastActionWas`) and rolls only for the deceived, leaving an ongoing record that carries its own `compulsion` and `attacked` rule (`ongoingCompulsionOf` and `onAttacked` fall back to the record's own). `false-foe.mjs` (imports `npc-ongoing-effects.mjs` and `npc-ongoing-execute.mjs`; the core is `FALSE_FOE_CORE`, the ongoing core plus the Deception roll) runs the Japalisura's row, a group C row with a `check` (the generic executor leaves it alone): a Deception check against the target's Perception DC, a record naming the chosen creature, the end-of-turn Will DC 32 save (`runTurnEnd`) or the first-turn end (`freeAtEndOf`), and the new `attackTarget` compulsion that `compelledCandidates` (`sustained-effects.mjs`) narrows to the Strike against the chosen creature or a Stride toward it. `dungeon-combat.mjs` imports both for the offers and executors; `combat-leaves-3.mjs` and `npc-ability-gates.mjs` import `sound-mimicry.mjs` only to skip the report-only save reader for Luring Cry. Luring Cry's record has no duration (the text states none): it ends when the Leucrotta attacks that creature (`onAttacked`, the record's own `attacked` rule) or with the encounter, where `cleanupAgentSelfEffectsPass` also deletes the conditions a record flagged `endsWithCombat` granted.

#3294 / #3295 refine Sound Mimicry and Luring Cry. `sound-mimicry.mjs` gains `spendSoundMimicry(combat, reason)` (an `unsetFlag` on the combat flag `soundMimicry`, never a `null`; readers use `getFlag`, never an update diff, where v14 shows a ForcedDeletion object) and spends the record on five triggers: Luring Cry resolving and a new Sound Mimicry that deceives nobody or replaces it (inside the two executors), the caster's next action other than Luring Cry (`onCasterAction`, called from `recordCreatureEvent` in `combat-leaves-2.mjs`, the one append seam of the event log), the end of the caster's turn and the caster's defeat or removal (`registerSoundMimicryHooks`: `pf2e.endTurn`, `updateCombatant`, `deleteCombatant`, registered from `module.mjs`, active GM only). `sound-mimicry-controls.mjs` (imports `sound-mimicry.mjs`, `creature-events.mjs` and `immunity-effect.mjs`; never the combat core, whose collaborators arrive as `deps`) holds the pure rules (`reevaluateListened`: the +4 for a listener that has heard the imitated creature for 10 minutes; `reevaluateName`: the -2 for a spoken name, a save against DC +2) and the GM-only correction buttons on the two whispered cards, bound by `module.mjs`'s `renderChatMessageHTML` hook. The cards carry the stored rolls in a plain message flag; a click re-checks `game.user.isGM`, a used or spent control does nothing, and the failure Luring Cry applies (`applyLuringFailure`, shared with the executor) goes on once while the creature's 24-hour immunity is removed. `sound-mimicry.mjs` cannot import the controls back, so `module.mjs` registers `{ postCard, lastSaveRoll }` through `setSoundMimicryHost`.

#3297 adds `fascinated-ends.mjs` (imports `ongoing-schedule.mjs`'s `recordsOf`, never the combat core; its collaborators arrive as `deps`): `endFascinatedOnHostile(combat, victim, attackerId, deps)` removes the native Fascinated condition (any source, read live through `actor.getCondition("fascinated")`) from every combatant that is the attacked creature or has it as an ally, because pf2e's Fascinated text ends it on a hostile action against the creature or an ally and pf2e automates none of it. A module record that granted it ends through `endOngoingRecord` (new in `ongoing-schedule.mjs`, which drops the record's `npcAbilityExpiry` entries and runs `endOngoing`); a record's own `attacked` rule stays the specific rule for its own source's attacks (`isLuringCrySource`: Luring Cry, Beckoning Call, Worm Trill, Spray Pollen), and an attacker is never hostile to itself. `combat-leaves-4.mjs`'s `handleAttackEndsCompulsion` (#1102) now calls it once after the sustained-effect loop, which keeps ending sustained effects while the inline condition removal moved into the new handler, and before `handleOngoingAttack`, whose order is unchanged; an attacker that cannot be matched ends it on the attack signal alone. The damage half adds three exports to `fascinated-ends.mjs`, which now also imports `pending-damagers.mjs` (a dependency-free leaf) and, from `ongoing-schedule.mjs`, `endOngoingRecord` and `ongoingEntryLookup`: `registerFascinatedDamageHooks` (called from `module.mjs` through `safeRegister`; the host hands it `isActiveGM`, `isModuleCombat` and `combatantAllies`), `handleDamageEndsFascinated` and `handleDamageMessageEndsFascinated`. `updateActor` carries no attacker in `options`, so the handler reads, synchronously and before its first await, the module's own pending-damager stamp (`beginOwnDamage` in `npc-own-event.mjs` notes it before every tracked Strike, save and blast damage call and settles it when the call returns, #2302) and calls `endFascinatedOnHostile` with that attacker combatant. A PC's card-Apply has no stamp: pf2e writes a damage-taken message whose `flags.pf2e.origin.actor` is the attacker (unconfirmed live), and `createChatMessage` acts only when that origin resolves to a combatant; a damage-taken message with no origin (the module's own damage) is left alone. Damage with neither (persistent damage, falling, hazards, direct HP edits, the unstamped direct `applyDamage` calls in `dungeon-combat.mjs`) ends nothing; `fascinatedCardLine` says so on the GM note of every card that applies Fascinated (`npc-ongoing-execute.mjs` and `sound-mimicry.mjs` import it).

#2382 adds the ended-by abilities (conditions held until an Escape, a number of Interact actions or a timer end them). `npc-ended-by.mjs` (imports only `npc-prose-table.mjs`'s `descriptionHash`) holds the reviewed table `data/npc-ended-by-abilities.json` (schema `data/schema/npc-ended-by-abilities.schema.json`; rows pinned by item name and `descriptionHash`), the loader, the `flags.pf2e-dungeon-crawl.endedBy` record readers (`endedByOf`, `endedByEffects`, `escapeEffectOf`) and `freeEndedBy`, which deletes the record effect and only the conditions it granted. `npc-ended-by-execute.mjs` (imports `npc-ended-by.mjs`, `inline-dc-bonus.mjs`, `save-outcome-effects.mjs`, `submerged-regions.mjs`, `breath-math.mjs`, `breath-hooks.mjs`, `area-move.mjs` and (#1350, Extract Memory's `helplessTarget` requirement) `npc-helpless-target.mjs`; the core hands it its collaborators in the frozen `ENDED_BY_CORE`) offers the `endedBy` `npcSelf` entries, applies a use through `applyNpcAbilityDegree`, and counts Interact actions (`endedByInteract` candidates). `flash-web.mjs` imports `npc-ended-by.mjs` so the Escape candidate and `onEscapeMessage` also end an ended-by effect (the web is unchanged). `ended-by-gm-card.mjs` posts and binds the GM's whispered "Interact done (n of N)" card for a player victim, registered from `module.mjs`. `combat-leaves-3.mjs` imports the table only to skip the report-only save reader for a table-owned ability.

#1761 adds the NPC check-and-debuff abilities: `npc-check-abilities.mjs` (reviewed table
`data/npc-check-abilities.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-check-abilities.schema.json`; imports `npc-prose-table.mjs` and `degreeOfSuccess` from
`npc-reactions.mjs`) holds the pure rules (`legalCheckTargets`, `degreesForTargets`, `outcomesFor`,
`immunityToWrite`, `toDegree`, `marksOf`) and `LEFT_OUT`. `dungeon-combat.mjs` offers one entry per foe set
(`checkAbilityCandidates`, family `checkVsDc`), rolls the skill once and runs each degree through
`applyNpcAbilityDegree` (conditions, granted effects), the #1760 mark through the shared
`createNpcMarkEffect`, and the per-target immunity window; a Demoralize-kind entry runs the existing
Demoralize check. `save-outcome-effects.mjs` now imports `feat-effect-choices.mjs` to preset a granted
effect's ChoiceSet. The audit tool counts a matched item as `handledElsewhere`.
#3215 adds the self check of that family: `npc-check-self.mjs` (imports `skill-challenge-mechanics.mjs`'s `simpleDcForLevel`, `degreeOfSuccess` from `npc-reactions.mjs`
and the pure rules of `npc-check-abilities.mjs`; it imports no combat file, its host functions come in as an argument) serves an entry whose `targets.mode` is `self`
#3266 adds the Recall Knowledge check of that family (Sage's Analysis). `npc-check-recall.mjs` (imports `npc-check-self.mjs`'s `bestSkillMod`, `npc-check-abilities.mjs` and `npc-marked-target.mjs`; imported by `dungeon-combat.mjs` and `combat-leaves-4.mjs`; no combat file) holds `bestRecallSkill` (the listed skill with the highest live modifier), `recallDcOf` (the target's `identificationDCs.standard.dc`, null failing closed) and `applyNpcRecallCheck`, which rolls the system's own Recall Knowledge action through the injected host and applies the degree's outcomes, a `mark` outcome with `replaces` ending the caster's earlier mark of the ability. `npc-check-abilities.mjs` gains the `recallKnowledge` check kind and the `replaces` mark field; `dungeon-combat.mjs` makes one call-through line (and the `RECALL_CHECK_HOST` bag), `combat-leaves-4.mjs`'s `checkAbilityCandidates` reads the DC and refuses an actor that reads none of the skills.

#3267 adds the Step outcome of that family (Accelerating Inquest) and the module's one Step. `npc-step.mjs` (imports nothing; imported by `npc-check-abilities.mjs` for the 5-foot constant, `ally-reaction-grants.mjs` and `dungeon-combat.mjs`) holds `STEP_FEET`, `STEP_MIN_SPEED_FEET`, `canStep` (land Speed at least 10 feet, not held), `stepToward` (one 5-foot land stride with reactions suppressed, reporting only a real move), `runStep` (toward the named foe, else the first legal square away; never throws) and `runStepOutcome` (the card wording). The stride and the held test arrive in a `core` (`strideByPosture`, `immobilized`), so Bark Orders' ally Step now shares the same helper instead of its own copy. `npc-check-abilities.mjs` gains the `step` outcome kind (`feet` must be 5) and `stepsOf`; `dungeon-combat.mjs`'s check apply runs the steps after the marks (the mark applies whether or not a Step is possible) with the `STEP_CORE` bag.

#3268 adds the marks that end on a critical hit and the once-per-creature-per-day limit (Conduct the Experiment, Medical Malpractice). `npc-check-marks.mjs` (imports `npc-ability-immunity-record.mjs`, `npc-marked-target.mjs` and `npc-check-abilities.mjs`; imported by `dungeon-combat.mjs`, `combat-leaves-2.mjs`, `combat-leaves-4.mjs` and `npc-check-recall.mjs`) holds `applyMarkOutcomes` (the one place a degree's marks are created: the `replaces` removal of the caster's earlier mark, the `endsOnCritHit` flag, a ChoiceSet `selection` that `createNpcMarkEffect` bakes in), `usedRecently` / `recordUse` (the day limit in the caster's `npcAbilityImmunity` flag, keyed by the foe's scene token uuid, with a world-time expiry) and `endMarksOnCritHit` (called from `recordCreatureEvent`, the funnel that sees every Strike record, so a critical hit on the marked creature ends the mark). `checkAbilityCandidates` reads the foe's living state and the caster's sight for the entry's `targets.living` and `targets.sees`.

and whose check is `{ kind: "skill", skills, dc: "levelStandard" }` (Devrin's Cunning Stance and Strategist Stance). It holds `levelStandardDc`, `bestSkillMod`,
`selfCheckCandidate` (the marshal itself as the one target; not offered while the critical-failure lockout window is live, when the stance is already on it or when no
listed skill is readable), `resolveSelfCheck` and `applyNpcSelfCheck` (rolls once, grants the degree's stance effect on the marshal, ends the stance it was in, writes the
lockout). `combat-leaves-4.mjs` (`checkAbilityCandidates`) and `dungeon-combat.mjs` (`applyNpcCheckVsDc`, with the frozen `SELF_CHECK_HOST`) call in with one line each.
#3122 adds `effect-trait-immunity.mjs` (pure, imports nothing): `immuneToEffectTraits(actor, traits)` answers whether an actor's immunities (live `Immunity`
objects through `test()`, or plain `{ type, exceptions }` rows; an unreadable list is immune) cover an effect with those emotion / mental traits. It gates There, There
(above) and, through the reviewed `effectTraits` field of the single-ally table (`npc-ally-single-table.mjs` imports its trait list; `resolveAllyBuffTargets` in
`combat-leaves-3.mjs` calls it), Inspiring Display's target list.
#1759 adds the NPC single-ally buffs, temp HP and heals: `npc-ally-single-table.mjs` (reviewed table
`data/npc-ally-single-effects.json`, pinned per item by `descriptionHash`, schema
`data/schema/npc-ally-single-effects.schema.json`, plus `LEFT_OUT`) maps the reviewed items (Word of
Heroism, Word of Caution, Words of Encouragement, the four Commands, Sting of the Lash, Medic!,
Damned Restoration, Inspiring Display) to the existing `allyEffectSingle` descriptor, adding
`filters`, `choices`, `tempHp`, `heal`, `immunityWindow` and `requirements` under it;
`npc-self-parse.mjs` consults it before the regex grammar and imports its wording helper. In
`dungeon-combat.mjs`, `computeNpcSelfEntries` emits one entry per ranked ally (cap 3) and per Command
choice (`rankCommandChoices`), and `applyNpcAllyEffect` presets the effect's ChoiceSet and writes
temp HP through `npc-ally-area-apply.mjs`'s same injected-deps executor.
#1249 adds `vool-stake-pick.mjs` (reviewed entry `data/vool-stake-pick.json`):
the text-pinned match for Vool's wooden stake pick, the critical-failure break
rule, the `pickBroken` flag and persistent effect, and the break/clear
transitions. `dungeon-combat.mjs` wires it to the two Strike resolution seams,
a manual attack-roll handler, `strikeUsable`, and Instinctual Tinker's
repair-the-pick mode (the `stakePick` field `npc-check-heal.mjs` now parses).
#1394 adds `go-dark-reveal.mjs` (reviewed table `data/npc-go-dark-reveal.json`,
text-pinned by `npc-prose-table.mjs`'s `descriptionHash` and importing
`npc-prose-toggle.mjs`): the Go Dark match, the trigger test (the entry's named
attack while Invisible through Go Dark) and the reveal/clear transitions that add
and remove the native Hidden condition, recorded in a `goDarkReveal` flag so only
the module's own Hidden is ever removed. `dungeon-combat.mjs` wires it to the two
Strike seams and a manual attack-roll handler, and to the clears (the token
moving cell or elevation, the Go Dark item being toggled off -- its Invisible is
in-memory only, so that arrives as an `updateItem` -- a real invisible condition
being deleted, and combat end), registered in `module.mjs`.
`npc-ambush.mjs` (#1026) holds the initiative-timing reactions (Spring upon
Prey, Rise Up, All This Has Happened Before, Warning Howl): an ambush tag set at
placement (`foundry-api.mjs` `spawnCreatures`), a pre-initiative ambush step
and the initiative-roll wrapper, with Foundry-facing actions injected from
`dungeon-combat.mjs`. They bypass `resolveReactions` (no round exists before
initiative); their `REACTION_DEFS` rows are fixture-matching only. #1903 adds a fifth
step there: `npc-initiative-spells.mjs` (reviewed table `data/npc-initiative-spells.json`,
pinned per item by `descriptionHash`, schema `data/schema/npc-initiative-spells.schema.json`)
holds Diplomatic Solution's rows, `initiativeSpellFor`/`initiativeSpellItemFor` and the
executor that casts Calm on each enemy in sight within 60 feet; `applyInitiativeReactions`
calls it through one injected `initiativeSpell` dep that `dungeon-combat.mjs`'s
`castInitiativeSpell` supplies (opposition, wall line of sight, the Will save and Calm's
three degrees from `npc-spell-outcome.mjs`). #2051 adds the two initiative-timing free actions
beside it: `npc-initiative-actions.mjs` (reviewed table `data/npc-initiative-actions.json`, schema
`data/schema/npc-initiative-actions.schema.json`) holds Read the Cards' six-suit table and rolled-suit
effect rules and Warning Hoot's plan. `applyPreInitiativeActions` (`npc-ambush.mjs`) runs
Read the Cards before the first initiative roll in `rollStealthInitiativeAndDetect`, and
`applyInitiativeReactions` runs Warning Hoot after the anchorite's +4, each through an injected dep
that `dungeon-combat.mjs` supplies (`useReadTheCardsAtInitiative`, `warningHootAtInitiative`). Generation supplies its inputs (#1393): `encounter-generator.mjs` merges `withRoomTerrain` (mud for swamp rooms) into the encounter flags, and `spawnCreatures` creates the room's one `webFeature` token for a Spring upon Prey creature.
`npc-reactions-bespoke.mjs` (#1022) holds executors for reactions with their own
mechanic (Electric Reflexes: Grapple plus 3d6/6d6 electricity), with the
Grapple check and damage injected from `dungeon-combat.mjs`'s `damageIncoming`
seam.
`npc-reactions-saves.mjs` (#960, pure) holds the `saveRolled`/`conditionIncoming`
logic: per-reaction trigger clauses and outcome adjustments (Golden Luck, Reality
Twist, Abrogation of Consequences, Cat's Luck, Shift Fate, Distracting Frolic,
Free Mind, and #2289's Grit and Tenacity) and the harmful-condition set Slough Skin
answers. `grit-and-tenacity.mjs` (#2289, no imports) builds the +2 circumstance Modifier
its reroll carries (on `statistic.roll` for a module-rolled save, pushed onto the held
`Check` in `check-roll-intercept.mjs` for a system-rolled one), and `frequency-refill.mjs`
(#2289, no imports) stamps and reads an hourly (`PT1H`) frequency's refill time for the
collector (`combat-leaves-3.mjs`) and the spend (`combat-leaves-2.mjs`). `dungeon-combat.mjs`
owns the rolls (its `saveRerollFor` takes the row's reroll bonus) and the collectors: `rollSaveWithReactions`/`applySaveReactions`
for saves the module rolls, `handleSaveRollForReactions` (a `createChatMessage`
hook) for saves the system rolls, `applyConditionWithReactions` and a `createItem`
hook for conditions.
`corpselight.mjs` (#2301, pure) holds the Corpselight's state: wisp form is a corpselight (the pinned Wisp Form item) with no `corpselightMerge` flag on its actor, plus the claim-effect choice (Fleshy or Skeletal), the 24-hour claim window, the sunlight read of the scene's global light, the wisp-form action filter (`dropWispRestricted`) and the collapse outcome. `corpselight-hooks.mjs` (#2301) is its Foundry half and imports `combat-primitives.mjs`/`combat-leaves.mjs`, never the core: `applyNpcClaimCorpse` (Claim Corpse, a new `corpseClaim` family of the reviewed corpse table, with the `maxSize` and `claimWindowSeconds` corpse filters), `collapseMergedCorpselight` (called at the top of the defeat seam in `dungeon-combat.mjs`: a merged corpselight at 0 HP stays at 1 HP and the corpse returns) and the `pf2e.startTurn`/`pf2e.endTurn` wisp bookkeeping registered in `module.mjs`. `corpse-cleanup.mjs` never removes a corpse a corpselight is merged with.
`magical-darkness.mjs` (#1422) finds a darkness-trait spell-area Region at a point (rank, caster DC, remove) for Overwhelming Light, and `rock-earth-terrain.mjs` (#1422) answers "atop rock or earth" for Crumble from `terrain.mjs`; both are imported by `dungeon-combat.mjs`'s Slink/Crumble/Overwhelming Light collectors and emitters.
`light-model.mjs` (#1424, pure) is the light and visibility model: `lightAt(sources, point)` (bright / dim / dark plus whether it is magical and its rank, with Darkness suppressing non-magical light and magical light of equal or lower rank), `visibilityOf` (per observer: clear / concealed / hidden from darkvision, greater darkvision, low-light vision and precise non-visual senses), `sensesOf(actor)` and `flatCheckDcFor`. `light-adapter.mjs` is its thin Foundry adapter: it reads `scene.lights` (negative luminosity = darkness; module flags Magical and Rank on the sheet), the scene baseline darkness, token lights and darkness spell Regions into model sources, exposes the single `visibilityBetween(combat, observerToken, targetToken)` entry point and `movementLightFacts`, and injects the Magical/Rank fields into the ambient light sheet (hooked by `module.mjs`, which also registers the `lightAffectsVisibility` world setting). `magical-darkness.mjs` imports the adapter (rank logic and flagged-light darkness); `dungeon-combat.mjs` uses `visibilityBetween` in `detectableOpponents` (via `stealth-detection.mjs`'s `effectiveDetection`) and for the DC 5 / DC 11 flat checks on module-run Strikes, and attaches the facts to movement candidates through `agent-candidates.mjs`'s pure `withLightFacts`. Players' own rolls are never intercepted. `obscuring-zones.mjs` (#1774, imports `terrain.mjs`) reads the Ink Cloud Regions covering a point (a zone flag `obscuring: { blocksSight }` built by `prose-zones.mjs`, counted only on water terrain); `light-adapter.mjs` feeds them to `visibilityBetween`, where `light-model.mjs`'s pure `obscuringVisibility` turns a creature inside a cloud into "hidden" to observers outside it (an observer inside a sight-blocking cloud sees everyone as hidden) and the worse of that and the light result wins.
`counteract.mjs` (#1021, pure) is the Counteract Table (rank, degree, roll);
`npc-reactions-spells.mjs` (pure) reads each spell-counteracting reaction item's
own text into a reviewed variant and handles Counterspell's slot lookup/expenditure
and Capture Spell / Reflect Spell on the save seam; `spell-intercept.mjs` offers a
module-cast spell to the `spellCast` reactions (Canceling Rune, Retune, Counterspell,
Alter Dweomer) before any save, with the dispatcher and geometry injected by
`dungeon-combat.mjs` (no import cycle).
`npc-reactions-ally.mjs` (#962, pure) holds the champion ally-protection numbers
(Retributive Strike / Flash of Grandeur: 2 + level resistance, the aura radius,
the encumbered check Nimble Dodge needs); `dungeon-combat.mjs` collects the
protecting champions (AI-controlled party characters only), executes them at the
module's damage seams and `reaction-intercept.mjs`'s `applyDamage` wrapper.
#1030 adds three more champion reactions at the same seam: Glimpse of Redemption
(the damaging enemy chooses Repent / Refuse), Iron Command (the champion itself was
damaged; the enemy chooses Kneel / Refuse) and Liberating Step (frees a held ally,
free Step). The seam's result grew from `{ resistance }` to
`{ resistance, negate, after }` -- `negate` skips the damage (Repent), `after` runs
once it has applied (Glimpse's Enfeebled 2, all of Iron Command) -- and every damage
site applies it through `applyDamageWithProtection`. `enemy-choice.mjs` (#1030, pure,
no imports) holds the deterministic policy tables for the enemy's choice (AI enemies,
and the fallback for a human enemy who times out or declines); a human-controlled
enemy instead gets a whispered two-button card through #1386's prompt registry.
Liberating Step's grab trigger hooks `recordGrab` through the small `onGrabRecorded`
observer registry in `dungeon-strike-riders.mjs`, which `dungeon-combat.mjs`
registers into at `ready` (no import edge from strike-riders back to the combat code).
#1887 widens the same collector to NPC protectors for the rows that opt in (`npcReactor`: Archon's
Protection, Archon's Aegis, the Shabti Redeemer's Glimpse of Redemption), only at the damage
seams that pass `allowNpc` (AI Strikes, manual Strike damage, `interceptDamage`); the resistance,
the Aegis save-and-damage rider and the Glimpse numbers are read from each item's own text in
`npc-reactions-ally.mjs` (`readTextResistance`, `readAegisRider`, `readGlimpseNumbers`,
`runAegisRider`, all with injected Foundry calls). `npc-reactions.mjs` pins registry rows to the
real item text with `descriptionHashes` (Retract Body, Shell Block, the archons) via
`npc-prose-table.mjs`'s `descriptionHash`.
#4236 adds the leaf `damage-reactions.mjs` (imports nothing; imported by the wired ability executors and `module.mjs`): `offerEnemyDamageReactions` runs `resolveAllyProtection` (NPC and AI reactors, and player characters through their prompt) and `applyDamageWithProtection` for an enemy creature's burst, area, cone, emanation, grab or drain damage, and falls back to one plain `applyDamage` on any error; `module.mjs` hands it the two functions once through `setDamageReactionsCore`. `tests/damage-reaction-sites-guard.test.mjs` classifies every `.applyDamage(` call with a `// dmg-reaction: <family> <reason>` marker. Task 3 and 4 wire it: `combat-npc-abilities.mjs`, `combat-strike-executors.mjs`, `npc-area-degree-execute.mjs`, `smoke-cone-execute.mjs`, `npc-strike-save-execute.mjs`, `npc-move-trailing.mjs`, `spellshape-extra-targets.mjs` and `combat-ability-reactions.mjs` import it (the guard now also requires every `offerEnemyDamageReactions(` call to carry a `wired` marker), and `giant-ant-army.mjs` reaches it through the affliction deps supplier's `by` option. #4263 adds swallow damage (both callers hand `rollSwallowDamage` the swallower as `by`) and the resistance-bypass grab: `offerEnemyDamageReactions` takes `{ iwrAdjustments, plainBypass }`; `module.mjs` also hands the core the wrapper state (`isDamageWrapperInstalled`, `iwrKeysSeen`, `IWR_ARGS_KEY` from `damage-wrapper-state.mjs`), so the leaf still imports nothing. With the #963 wrapper up the adjustments ride in the one `applyDamage` call as the one-shot key beside the reactor's resistance effect; with it down the bypass keeps its own window and no reaction is offered. #4294 names that limit: when the wrapper is not installed (an unverified PF2e version or an install that threw; not the kill switch) the grab applies the bypass only, `iwr-bypass-damage.mjs`'s `reactionsSkippedNotice` (the call site's `onReactionsSkipped`) warns once per session and adds a GM-only note to the grab's record line; no wrapper-down safe path is built, because creating the reactor's effect re-prepares the IWR arrays the held view edits in place. Unreachable on PF2e 8.7.2.

#4318 adds the pure leaf `basic-save-reactions.mjs` (imports nothing; imported by `combat-spell-executors.mjs`): `offersBasicSaveReactions` decides whether `applyBasicSaveDamage` sends a damage application through `damage-reactions.mjs`. The funnel offers enemy damage reactions by default (an enemy creature's ability damaging a creature on the other side), and a caller opts out with `reactions: false` and a `dmg-reaction` marker; `docs/basic-save-damage-reaction-inventory.md` classifies every caller and `tests/damage-reaction-sites-guard.test.mjs` reads it. `combat-spell-executors.mjs` also imports `isHazardCombatant` from `hazard-turn.mjs` (a hazard attacker never offers a reaction).
#4189 adds Iron Command for NPC reactors (the Tyrannical Interrogator and both Seldegs): the hash-pinned row `iron-command-npc`
(`withinFeet: 15`, the reactor is the damaged creature) gets its Refuse dice and extra damage from `readIronCommandNumbers` and its
spirit-or-void pick from `pickIronCommandType`, both in `npc-reactions-ally.mjs`; `combat-base-reactions.mjs` now imports that file for
the picker. The champion row keeps the level table and the pack effect.
`gm-ai-control.mjs` (#2321) is the GM control that marks a party member AI-controlled for the run and back: pure guards (`aiControlGuard`, `ownerUserIds`) and the Foundry-facing `setPartyMemberAiControlled`, which writes the run list through `dungeon-runner.mjs`'s `setActorAiControlled` (the list `isAgentEligible`, `playerReactionOwners` and `effectiveMarchingOrder` already read), sets or releases the `agentControlled` flag on the actor's combatants (a release during the character's own turn waits for `pf2e.endTurn`), and whispers the owning players. It imports `combat-primitives.mjs`, `combat-leaves.mjs` and `npc-reactions.mjs`, never the core; `module.mjs` registers its tracker entries, token HUD button and the end-of-turn release, passing the core's `autoPlayCombatantTurnIfDue` in.

`offered-options-log.mjs` (#2143, pure; the writers are injected) is the offered-options log: for every decision `resolveReactions` (`combat-leaves-3.mjs`) reaches, one GM-only `agentLog` record (`type: "offeredOptions"`) says which options were offered, which was chosen and the decision's source, and `emitOwnEvent` (`npc-own-event.mjs`, through the `logNotOffered` dep `ownEventDeps()` supplies) records "not offered" when a creature has a free row for the trigger but no option passed its gates. The records never reach a non-GM (`visibleRecords`), and the turn card is refreshed only when it already exists, so a GM-only first record cannot whisper the whole card.

`mist-escape.mjs` (#2127, pure) holds the Count of Petals' Mist Escape rules: the coffin (the nearest scene token flagged `coffin`, else the nearest named like a coffin), arrival (footprints on or beside it), the 2-hour limit, the offer (the pinned item in the trigger table, one use per creature) and the restricted turn (a Stride toward the coffin and End Turn). `mist-escape-runtime.mjs` is its Foundry half and imports only `mist-escape.mjs`, everything else injected through `mistEscapeDeps()` in `dungeon-combat.mjs`: `useMistEscape` runs Turn to Mist at the free death step (`freeDeathCancelOffer` offers it after Undying Myth and Never Fall), `endMistEscape` ends it (arrival, expiry, combat deletion) and `registerMistEscapeHooks` (`updateWorldTime`, `deleteCombat`, active GM only) is registered in `module.mjs`. The defeat seam and the system-defeat fallback leave a creature in mist form undefeated.

`stride-refusal.mjs` (#3710, a leaf: it imports nothing, never `dungeon-combat.mjs`; imported by `dungeon-combat.mjs`, `agent-candidates.mjs` and `hazard-action-trigger.mjs`) is what an AI Stride that did not happen costs. `strideByPosture` returns bare status strings; nine of them (`STRIDE_REFUSALS`: `no-speed`, `already-there`, `no-route`, `blocked`, `no-closer`, `carry-blocked`, `no-clear-square`, `blocked-by-forbidden-zone`, `blocked-by-terrain`; `tests/stride-refusal.test.mjs` pins the set to `hazard-action-trigger.mjs`'s `STRIDE_RESULT_STRINGS` minus `moved` and `disrupted`) mean it did not happen. The plain Stride branch of `applyAgentDecision` calls `isStrideRefusal` and, for a refusal, charges cost 0 (the Fly branches already did), records the (posture, target) pair with `recordRefusedStride` in the turn state's `refusedStrides` (kept by `combat-leaves-2.mjs`'s `getAgentTurnState`/`setAgentTurnState`, so it dies with the turn) and whispers the GM once (`PF2EDC.Dungeon.Agent.StrideRefused`). `withoutRefusedStrides` then drops that walking Stride from the offered list: in `buildCandidateList` (`agent-candidates.mjs`, over the movement candidates) and again over the final list `getPendingAgentTurn` offers, which also covers the Strides other builders add (the mist escape, a compulsion). Eight recorded refusals drop every walking Stride; the Fly postures (take off, hover, land, land the mount) refuse through their own `{ performed }` path and are never dropped. `hazard-action-trigger.mjs`'s `actionWasPerformed` returns false for a refusal string, so the Poisoned Dart Gallery's Continuous Barrage fires on `moved` and `disrupted` only.

`immobilized-candidates.mjs` (#3828, a leaf: it imports nothing; imported by `agent-candidates.mjs`, whose `buildCandidateList` drops the move actions of an Immobilized creature: every Stride-type candidate and a walking NPC move) and `burst-riders.mjs`'s `escapeRecord` (the ended-by record `npc-basic-burst-execute.mjs` writes for a held condition whose pack text states an Escape DC, read by the existing Escape of `flash-web.mjs`).


`icy-protection.mjs` (#2149) holds Icy Protection (High Matriarch and Matriarch Szvetneera): `icyProtectionOptions` (called from `collectOwnEventOptions` in `npc-own-event.mjs`, one option per eligible bodyguard when the cast spell has the cold trait) and `executeBodyguardEffect` (dispatched from `executeOwnEventReaction` in `dungeon-combat.mjs` with the trigger-ability deps: the system's Effect: Icy Protection with the entry's resistance number, replacing an earlier copy). It imports only `npc-trigger-abilities.mjs` and `force-hostility.mjs`; the distance is the core's, passed in as `ctx.measureFeet`.

`arcane-shroud.mjs` (#2240) is the Magus feat Arcane Shroud: the pinned feat, the spells flagged on it (`arcaneShroudChoices`), the one-round effect builders (Invisibility is hand-built; Resist Energy has its choice answered), the aftereffect `executeSelfEffectFeat` applies on entering Arcane Cascade, and the hooks that end it with the stance or, for Invisibility, on a hostile action (`clearAntagonizeOnHostileAction`). It imports only `npc-prose-table.mjs`, `condition-uuid.mjs` and `sustaining-steel.mjs`; the effect-source builder and chat post are injected.

`dispelling-spellstrike.mjs` (#2226) is the Magus feat Dispelling Spellstrike: the Magus's side (`sideActorUuids`, shared with `planDispelCast`), the dispellable-effect plan on a target (`npc-dispel.mjs`'s `chooseDispelTarget`/`effectCounteractDc`), the counteract modifier (the system's own `counteraction` statistic, falling back to the entry's check modifier) and the post-hit counteract through `dispelEffect` at rank half the level rounded up. `combat-leaves-4.mjs` filters the vocabulary with it and `executeSpellstrike` calls it after a hit.

`heuristic-spellstrike.mjs` (#2801) is the heuristic fallback's Spellstrike: when `armAgentTimeout` falls back to `playHeuristicTurn`, it ranks the plain Spellstrike entries the AI's own vocabulary offers (highest spell rank, then the foe the plain Strike would hit, then list order), writes the pick and runs it through `applyAgentDecision` (so `executeSpellstrike`, MAP and the card record are the AI path's); with none offered or a refused cast the heuristic makes its plain Strike. It never imports `dungeon-combat.mjs`; `playHeuristicTurn` passes the combat functions in.
#2744 adds `stat-block-firearm.mjs` (a leaf; it imports `firearm-state.mjs` only): a pack NPC's firearm (the Rocketeer's Slide Pistol) carries no loaded `subitems`, so the module read it as never loaded and never offered Rocketing Strafe's pistol option. The stat-block model keeps the weapon's rounds in the actor flag `statBlockRounds` (full at the start, one per shot) and Reload draws from the matching ammo item; `rocketing-strafe-pistol.mjs`, `computeReloadVocabularyEntries` (combat-primitives.mjs) and `executeReload` (combat-leaves.mjs) read it, and a weapon with real subitems stays in the system's own model.
#2744 adds `stat-block-firearm.mjs` (a leaf; it imports `firearm-state.mjs` only): a pack NPC's firearm (the Rocketeer's Slide Pistol) carries no loaded `subitems`, so the module read it as never loaded and never offered Rocketing Strafe's pistol option. The first time the module sees an NPC's firearm (`initNpcFirearms`, top of its agent turn) it records the model from live data: real `subitems` -> `"real"` (the system's own count, Reload through `attach`, never refilled), none plus a fitting ammo item -> a stat-block pistol. The stat-block model keeps the weapon's rounds in the actor flag `statBlockRounds` (full at the start, one per shot) and Reload draws from the matching ammo item; `rocketing-strafe-pistol.mjs`, `computeReloadVocabularyEntries` (combat-primitives.mjs) and `executeReload` (combat-leaves.mjs) read it, and a weapon with real subitems stays in the system's own model.

`meteoric-spellstrike.mjs` (#2225) is the Magus feat Meteoric Spellstrike: the ranged Strikes and their first range increment (`meteoricStrikes`, `meteoricReachFeet`), who stands on the line between Magus and target (`creaturesOnLine`, over `lineCells`), the flat double-rank trail damage (`applyMeteoricTrail`) and the damage type it reads (`readMeteoricType`). It imports `combat-primitives.mjs`, `cover-items.mjs` and `spellstrike.mjs`; line of effect and defeat handling are injected. `arcane-cascade-type.mjs` (#2225) keeps the record it reads: createChatMessage / createItem / deleteItem hooks (registered in `module.mjs`) note the damage type of a spell cast this turn and copy it to the Arcane Cascade record when the stance is entered the same turn. #3146: the stamp keeps every damage type of the spell (`types`), `freshSpellTypes` reads those of a cast on the very same round and turn, and the trail records the type the stance's own ChoiceSet carries (force or one of those types). `combat-leaves-2.mjs` imports `freshSpellTypes` for the AI's offer; `feat-effect-choices.mjs`'s `arcane-cascade` entry is `choicesFrom: "lastSpellCast"`, so `restrictChoices` offers force plus the fresh types (never weapon damage), through a `ctx.spellTypes` that `choiceSelfEffectEntries` and `executeSelfEffectFeat` pass.

#2167 adds Clear as Air (the kineticist's invisibility impulse). `clear-as-air.mjs` is pure (imports `npc-prose-table.mjs` for the description-hash pin and `combat-scoped-effect.mjs`; imported by `feat-action-shapes.mjs`, `kinetic-state.mjs` and `clear-as-air-feat.mjs`): the 10-minute reuse window (`conditionForUse`), the level tiers for a hostile action (`tierOf`, `onHostileAction`) and the module-built effect source. `clear-as-air-feat.mjs` is the Foundry layer (imports `combat-primitives.mjs`, `combat-leaves.mjs`, `feat-action-shapes.mjs`, `antagonize.mjs` and `module-roll-marker.mjs`; imported by `dungeon-combat.mjs` and `module.mjs`): the vocabulary entry `computeClearAsAirEntries`, the executor `executeClearAsAirFeat`, `extendClearAsAir` (the one function Sustain, #2490, calls), and the hostile-action handler (a `createChatMessage` hook registered from `module.mjs` plus a post-action step in `applyAgentDecision`): the hook skips messages marked `moduleRolled` (the module's own Strike rolls), so a module-driven Strike ends the effect once, after the whole candidate, from the post-action step. The feat is the allowlist's `conditionSelf` shape, pinned by description hash.

#2170 adds Fresh Produce (the kineticist's healing wood impulse). `fresh-produce.mjs` is pure (imports `npc-prose-table.mjs` for the description-hash pin; imported by `feat-action-shapes.mjs`, `kinetic-state.mjs` and `fresh-produce-feat.mjs`): the healing formula (`produceHeal`, `(n+1)d4 + (5n+1)` by the kineticist's level), the produce's consumable source and flag (`produceSource`, `isProduce`), the withering predicates (`isWithered`, `producedInCombat`) and the max-HP cap. `fresh-produce-feat.mjs` is the Foundry layer (imports `combat-primitives.mjs`, `combat-leaves.mjs`, `combat-leaves-2.mjs` for `resolveAreaHealRecipients` and `feat-action-shapes.mjs`; imported by `dungeon-combat.mjs` and `module.mjs`): the grow entries (one per creature in the kinetic aura, `computeFreshProduceEntries`), the grow executor, the `eatProduce` candidate any AI creature holding a piece is offered (`computeEatProduceEntries`, `executeEatProduce`: heal through `applyNpcSelfHeal`, the system's Effect: Fresh Produce in world time with the grower as origin, the piece deleted), `witherProduce`, and the hooks registered from `module.mjs` (`pf2e.startTurn` withers the grower's older pieces, `deleteCombat` withers every piece the combat grew, `createChatMessage` reads a player's own use card). The feat is the allowlist's `producePlant` shape, pinned by description hash.

#2168 adds Walk Through the Conflagration (the kineticist's teleport impulse). `conflagration-walk.mjs` is pure (imports `npc-prose-table.mjs` for the description-hash pin; imported by `feat-action-shapes.mjs`, `kinetic-state.mjs` and `conflagration-walk-feat.mjs`): the whorl dice (`whorlDice`), persistent-fire detection (`hasPersistentFire`), the 5-10-5 distance (`feetBetween`) and the destination search over injected predicates (`pickDestination`). `conflagration-walk-feat.mjs` is the Foundry layer (imports `combat-primitives.mjs`, `combat-leaves.mjs`, `combat-leaves-3.mjs`, `pathfinding.mjs`, `placement.mjs`, `fire-sources.mjs`, `feat-action-sequences.mjs` and `feat-action-shapes.mjs`; imported by `dungeon-combat.mjs`): the vocabulary entries `computeConflagrationEntries` (one per whorl timing), the destination read from the scene (`conflagrationDestination`: a free square in sight within 120 ft beside a lit `fireSourcesOnScene` source or a creature with persistent fire damage) and the executor `executeConflagrationFeat`, which gets `rollNpcAbilitySave` and `applyBasicSaveDamage` from `dungeon-combat.mjs` as arguments (it never imports it), moves the token with a `displace` move (no movement reactions) and rolls one fire damage roll for the whorl. The feat is the allowlist's `conflagration` shape, pinned by description hash.

#2379 adds the Strike-with-a-save abilities in three files that never import `dungeon-combat.mjs` (#2388). `npc-strike-save.mjs`
#2494 adds Elemental Blast as an AI action. `elemental-blast.mjs` (imports `kinetic-state.mjs`, `combat-leaves.mjs`, `combat-leaves-2.mjs`, `combat-leaves-3.mjs`, `combat-primitives.mjs`, `npc-own-event.mjs`, `trap-combat.mjs` and `module-roll-marker.mjs`; imported by `dungeon-combat.mjs`, which never gets more than the import, one entries line and one dispatch line, #2388): `damageTypeStanding` and `rankBlasts` (pure: weak, then neutral, resisted, immune; larger die; ranged unless adjacent; the 2-action blast first only with exactly two actions left), `blastEntries` (the `elementalBlast` vocabulary: one entry per enemy, ready config, damage type, melee/ranged and affordable cost, capped at 8, fail-closed) and `executeElementalBlast`, which drives the system's own `game.pf2e.ElementalBlast` (`attack` then `damage({ actionCost })`) with the user's target set to the enemy and restored in a `finally`, and applies the damage through `applyDamageWithProtection` with the defeat and own-event steps passed in from the dispatcher.

#2919 gives the Elemental Blast the Strike path's AC-bonus reactions. `blast-reactions.mjs` (static imports: none; `check-roll-intercept.mjs` imports its pure helpers `preRollPhysicalRanged`, `isPhysicalRangedAttack`, `blastReactionContext`, `blastDamageTypeOf`; `elemental-blast.mjs` imports `applyBlastReactions`) loads `combat-leaves-4.mjs`, `combat-leaves-3.mjs` and `combat-leaves.mjs` lazily, so the light intercept never pulls in the combat modules. `applyBlastReactions` captures nothing itself (the executor's `reactToAttack` dep passes the attack message), builds a blast context (never a Strike; physical ranged only for bludgeoning, piercing or slashing damage, RAW) and calls `applyTargetedByAttackReactions`, which gained an optional `ctxOverrides` argument merged over `attackReactionContext`'s numbers (the Strike calls pass none). The pre-roll `acBonusIntercept` applies the same damage-type rule to a blast's roll context; a reaction chosen at either seam is marked used first, so the other seam's collector skips it. #3011 adds the rest of the Strike path's pieces in `blast-attack-parity.mjs` (imports only `blast-reactions.mjs`'s physical-damage set; every combat function arrives in the `BLAST_PARITY_CORE` object `dungeon-combat.mjs` passes as `parity`): the flat check, cover, Fake Out through a temporary Effect (the system's blast attack takes no modifiers), the attack-triggered counter-Strikes (rows whose trigger text says "attack": `onImpulseAttack` on the derived def, set by `triggerFiresOnImpulseAttack` in `npc-reaction-triggers.mjs`, read by `collectOtherTriggeredOptions`) and Shield Block for physical damage types only; `elemental-blast.mjs` calls them in the Strike path's order.

#2169 adds Two-Element Infusion in two files that never import `dungeon-combat.mjs` (#2388). `two-element-infusion.mjs` is pure (imports `npc-prose-table.mjs` for the description-hash pin; imported by `kinetic-state.mjs` for the audit row, `agent-candidates.mjs` for the pending record and `two-element-blast.mjs`): the pinned slug and hash, `combineConfigs` (the larger die and range of two ready configs), `splitTotal` (half and half, the odd-total choice) and `splitFormula` (a multi-instance `DamageRoll` formula, a zero part dropped), and `pendingInfusionRecord`. It cannot import `elemental-blast.mjs`, which imports `kinetic-state.mjs`. `two-element-blast.mjs` (imports `kinetic-state.mjs`, `combat-leaves.mjs`, `vocabulary-caps.mjs`, `module-roll-marker.mjs`, `elemental-blast.mjs` and `two-element-infusion.mjs`; imported by `dungeon-combat.mjs`, which gets only the import, one `...blastVocabulary(...)` spread and two dispatch lines) holds `blastVocabulary` (the single-element, infusion and pair-blast lists: while `pendingInfusion` is set only the pair blasts are offered), `computeInfusionEntries`, `pairBlastEntries` (capped at 8, fail-closed) and the two executors; the combined blast drives the system's `ElementalBlast` for the attack and one base damage roll and applies a two-instance roll through `elemental-blast.mjs`'s damage seam. `pendingInfusion` lives on the per-turn agent state beside `pendingSpellshape` (`agent-candidates.mjs`, `combat-leaves-2.mjs`).

(reviewed table `data/npc-strike-save-abilities.json`, 12 entries pinned per item by `descriptionHash` and the item's own `@Check` save and DC,
schema `data/schema/npc-strike-save-abilities.schema.json`; imports `npc-prose-table.mjs` and `creature-events.mjs`) holds the validator, loader,
matcher (`strikeSaveEntryFor`) and `earlierHitOk` (Stunning Strike's "already hit this foe this turn"). `parseStrikePlusAbility` in
`npc-strike-shapes.mjs` consults it first and returns the `strikeThenSave` shape for the five actives; `npc-strike-save-execute.mjs` holds
`strikeThenSaveTargets` (called from `npcStrikeOptions`) and `executeStrikeThenSave` (the Strike, any extra damage, the save and the degree,
with the core's steps handed in as `core` by `strikeSaveCore` in `dungeon-combat.mjs`). The two own-Strike-hit triggers (Frightful Strike,
Exquisite Pain) are `strikeSaveRider` rows in `npc-reactions.mjs`; `collectOwnEventOptions` offers them through `strikeSaveRiderEntry` and
`executeStrikeSaveRider` in `npc-trigger-abilities.mjs` runs the save. `npc-two-strike-save.mjs` (imported by `npc-two-strike.mjs`) holds the
save half of Stunning Flurry and Aging Strikes (`saveGateHolds`, `agingStep`, `runTwoStrikeSave`); the post-hit save of the charges
(Ramming Speed, Thundering Charge) generalised `post-hit-save` in `npc-move-parse.mjs` and `applyPostHitSave` in `npc-move-trailing.mjs`.

#2758 adds the Millindemalion's Hat Toss as the `hatToss` strike shape. `hat-toss.mjs` (a leaf: imports `npc-prose-table.mjs` for the description-hash pin;
imported by `npc-strike-shapes.mjs` for the shape, `combat-leaves-4.mjs` for the target range and `dungeon-combat.mjs` for the executor) holds the
reviewed table loader (`data/npc-hat-toss.json`, one entry pinned by `descriptionHash` and the item's own `@Check` DC and attack modifier), `hatTossEntryFor`,
`scoreHat` (the module picks the hat) and `executeHatToss` (the ranged attack roll, the Will save with the critical hit's -4, the hat for `1d4+1` rounds,
one hat at a time); the combat steps arrive in the `hatCore` bag in `dungeon-combat.mjs`.

#2758 adds Isolating Lash (Soul Skelm, Transformed Bremix) to the strike-save table with three optional `strike`-entry fields the executor reads:
`selfConditions` (a condition on the user before the Strike, hit or miss: Off-Guard until the start of its next turn), `extraDamageDie` (one more die of
the Strike's own size and type on a hit, `extraDieFor`) and `isolate` (on a failed Will save, `core.isolate`). `isolating-lash.mjs` (a leaf: no
imports; imported by `dungeon-combat.mjs` for the `strikeSaveCore` bag and by `module.mjs` for the hooks) writes the target and its allies as
`unnoticed` to each other, both ways, into the stealth detection matrix for 24 seconds and records the pairs in the combat flag `isolation`
(`isolate`, `releaseIsolation`, `sweepIsolations`, `alliesOf`); `registerIsolationHooks` sweeps on `updateWorldTime` and on a defeat.
Shadow Chain (Shadow Giant, Gruasha) adds `reachFeet` (the Strike's reach for that Strike only: `strikeThenSaveTargets` reads it instead of the
Strike's own, nothing is stored on the actor) and `teleportAdjacent` (on a failed or critically failed save). `shadow-chain.mjs` (a leaf) chooses the
square (`teleportSquare`: free, within the giant's normal reach, most flanking positions for the giant's side, then nearest) and
`shadow-chain-runtime.mjs` (imports `placement.mjs`, `combat-primitives.mjs`, `combat-leaves.mjs`, `combat-leaves-2.mjs` and `shadow-chain.mjs`;
imported by `dungeon-combat.mjs`) reads occupancy, scene bounds and forbidden zones and places the token with `{ teleport: true }`.

#2965 adds the controlled-creature model and Spectral Corruption (Specter, Poisoning Room Specter). `controlled-creature.mjs` is a leaf (it imports
no module, so the side helpers can import it without a cycle; imported by `combat-primitives.mjs`, `combat-leaves.mjs`, `force-hostility.mjs`,
`npc-strike-save-execute.mjs`, `dungeon-combat.mjs` and `module.mjs`) and holds the record on the thrall's combatant flag (`controlledOf`,
`controllerOf`, `startControl`, `endControl`, `applyControlOutcome`), the side swap (`sideCombatant`: `sameSideAs`, `combatantAllies`,
`combatantOpponents` and `areHostile` each substitute the controller's side for a controlled creature), who plays the turn (`controlledTurnMode`,
`announceControlledTurn`), the thrall's candidate filter (`thrallCandidateFilter`) and the release (`onTurnStart` arms the record,
`onTurnEnd` ends it or rolls the new save, `onControllerGone`, `onCombatEnd`; `registerControlledHooks` registers `pf2e.startTurn`, `pf2e.endTurn`,
`updateCombatant`, `deleteCombatant` and `deleteCombat` on the active GM, called by `module.mjs` with `controlledCore` from `dungeon-combat.mjs`).
`controlled-creature-turn.mjs` (imports `combat-leaves-4.mjs`'s `planPostureWalk`, `combat-leaves.mjs`, `combat-primitives.mjs` and `terrain.mjs`; never
imports `dungeon-combat.mjs`, #2388; imported by `dungeon-combat.mjs`) feeds the filter the module's own walk destination and hazard kinds
(`withThrallOrders`, one wrapper on the candidate chain). #3531 adds `heuristicThrallOrders` (the single approach Stride the no-AI-service fallback would play, run through `withThrallOrders`) and `heuristicTurnRefused` (a refused Stride with nothing else done); `dungeon-combat.mjs` imports both for `playHeuristicTurn`, which ends a refused thrall turn through `endRefusedThrallTurn`. The strike-save table gains `requiresDamage` and `selfTempHp` on a `strike` entry and a
`control` degree outcome (`npc-strike-save.mjs`, schema updated); `npc-strike-save-execute.mjs` reads the target's HP pool across the Strike (`core.poolOf`),
grants the larger temporary HP (`core.tempHp`) and calls `core.control`; `dungeon-combat.mjs` hands those in through `strikeSaveCore` and the
turn seams (`announceControlledTurn` before the auto-play exclusion, `controlledTurnMode` in the agent branch and `buildPendingAgentTurn`).

#3290 adds the record kind `firstActionNextTurn` (Censorious Lash, Exscinder) and the `control` spell-equivalent effect (Dominate). `controlled-creature.mjs`
stays a leaf: `onActionSpent` releases an armed `firstActionNextTurn` thrall after its first action, and `registerControlledHooks` also registers
`updateCombat`, which reads the combat flag `agentTurnState` that `setAgentTurnState` (`combat-leaves-2.mjs`) rewrites after each applied candidate
(`actedThrallOf`), so `dungeon-combat.mjs` is untouched. `npc-trigger-abilities.mjs` (the `strikeSaveRider` executor, which now reads a `control` degree) and
`save-outcome-effects.mjs` (the `control` outcome effect, which `npc-spell-outcome.mjs`'s reviewed Dominate entry produces) import `applyControlOutcome`.

#2380 adds the move-through-save abilities (Heavy Stride, Devour All, Choking Swoop, Wailing Dive, Burning Rush, Rainbow Flight, Awful Approach,
Captivating Dance, Whilring Slice, Ravenous Void, Keelhaul, Flying Wheel) in two files that never import `dungeon-combat.mjs` (#2388).
`npc-move-save.mjs` (reviewed table `data/npc-move-save-abilities.json`, 19 entries pinned per item by `descriptionHash`; schema
`data/schema/npc-move-save-abilities.schema.json`; imports `npc-prose-table.mjs`, `npc-move-parse.mjs`, `npc-trample.mjs` and `cloak-of-high-tide.mjs`) holds the
validator, loader, matcher, `moveSaveDescriptor` (a parse-shaped move descriptor, like `shieldWallDescriptor`; `npcMoveDescriptorFor` in
`combat-leaves-4.mjs` reads it) and the four sets of affected creatures (`pathSet`, `adjacentSet`, `seenSet`, `nearSet`, and #3849's `passbySet`; `setFor` dispatches and applies `foesOnly`). #3849 adds Blood Tide: the entry fields `foesOnly` and `damage` and `move.repeatWhen` (`{ cloakActive: 2 }`, read from `cloakActive` when `moveSaveDescriptor` builds the plan).
`npc-move-save-execute.mjs` holds `applyMoveSave` (one save per creature, #915's roller and applier), `applyMoveDamage` (Blood Tide: the entry's own damage line rolled once through the core's `rollSharedDamageAndSaves`, injected as `deps.rollSharedDamage`; imports `area-damage-option.mjs`), `applyMoveStrikeDamage` (Whilring Slice,
Ravenous Void: one shared Strike roll scaled by each basic Reflex) and `finishMoveSave`, the move executor's one-line rider call in
`dungeon-combat.mjs`, whose `moveSaveDeps` hands in the core's steps. `movementBlockedEdges` takes a size for `passThroughHostiles`, and
`trampleBudget` a plan `mode`, so Keelhaul and Flying Wheel Trample at the swim and fly Speed.

#2809 adds the optional Strike at the end of a movement (Wailing Dive's beak Strike) in `npc-optional-end-strike.mjs` (no imports; `combat-leaves-4.mjs`,
`npc-ability-gates.mjs` and `dungeon-combat.mjs` import it). `requiredEndStrike` tells a required end Strike (the Sudden Charge wording, still a Strike
plan that fails `out-of-reach`) from an optional one, which `planNpcMove` plans as the plain move (offer, scoring and the #2380 saves untouched) and
`optionalEndStrikePlan` decides: `optionalStrike` when a ready Strike reaches the target from the last step, else `strikeSkipped`. `takeOptionalEndStrike`
is the executor's one-line call-through after the move's effects: it runs `executeNpcMoveStrike` (handed in) with no steps from where the mover stands.

#2346 adds a model of the spells in play in two files that never import `dungeon-combat.mjs` (#2388). `spells-in-play.mjs` (imports
`magical-darkness.mjs` only; `fire-sources.mjs` imports it) is a pure store over the scene flag `spellsInPlay`: one record per spell
(controller, `sustained` and `maxRounds` read from the spell item's duration, `until`, `takenFromEnemy`), `transferControl`, and the
`fireControllerOf`/`setFireController`/`clearFireController` facades in `fire-sources.mjs`, which read the record and fall back to the older
`fireControllers` flag. `spells-in-play-turn.mjs` (imports `combat-primitives.mjs`, `fire-sources.mjs`, `sustained-effects.mjs` and the store)
holds `takeSpellControl` (Manipulate Flames' `transferControl` dependency in `combat-leaves-4.mjs`), the AI controller's Sustain candidate
(`spellSustainCandidates`, appended by `withSustainCandidates` in `combat-leaves-3.mjs`; executed by the `sustain` branch of
`applyAgentDecision`) and `sweepSpellsInPlay`, which `module.mjs` runs on the `updateCombat` hook beside `sweepSustainedEffects`.

`technology-control.mjs` (#2340, pure; imports `placement.mjs`'s `footprint` and `trap-mechanics.mjs`'s `footprintDistanceFeet`; imported by `npc-prose-abilities.mjs` and `npc-prose-execute.mjs`) holds Technology Control's rules: the technological constructs and hazards in range, the (target, chosen creature) pairs, the marker and its clock. `technology-control-combat.mjs` (#2340; imports `technology-control.mjs`; imported by `dungeon-combat.mjs`, `trap-combat.mjs` and `module.mjs`) reads the marker flag off a construct or hazard: the -2 Strike modifier, the lowered save DC, the candidate narrowing, and the sweep hooks beside `registerHazardBuffHooks`.

`player-reactions.mjs` (#1386, pure) is the player side of the same dispatcher: who may be
prompted for a reaction an AI action triggered (`playerReactionOwners`: a connected non-GM owner
of a non-AI party actor), the pending-prompt registry (open / answer / timeout / cancel, injected
timers, first valid answer wins), the Use / Decline card HTML and its click binding. `dungeon-combat.mjs`
widens the collectors through `isReactionActor` (players admitted only where `allowPlayers` is passed
from an awaitable AI-origin path), `resolveReactions` routes a player reactor through the prompt card
into `decideReaction`'s `requestPlayerDecision`, and `dungeon-remote.mjs` relays a player's click to
the GM client. `reaction-prompt-diagnostics.mjs` (#4214, no imports) makes the two silent failures visible to the GM: `isReactionActor` (in `combat-leaves-2.mjs`) posts one whisper per combat and actor saying why a party actor has no promptable owner (nobody owns it, only a GM, the owner is offline), and a prompt that times out posts one whisper naming who was prompted and this client's module version. `stale-run-entries.mjs` (#4214, no imports) lists hosted run entries whose scene is gone and `module.mjs` has the active GM warn about them once at ready (read-only; `isGmLessCombat` reads only the combat's own scene entry, so a leftover never changes a combat's reactions).
`npc-reaction-triggers.mjs` (#961, pure) parses a reaction item's Trigger/Effect
text into a closed trigger kind plus a reused effect shape (all-or-nothing),
with `npc-reaction-overrides.mjs` as the reviewed override table and
`npc-reaction-text.mjs` the shared text normalization; `npc-reactions.mjs`'s
`reactionItemsFor` merges the per-actor derived defs after the static rows, and
`dungeon-combat.mjs` runs the attack-triggered counter-Strikes.
`character-reaction-feats.mjs` (#1031, pure) widens that to a character's reaction feats: a group
gate (class / ancestry / reviewed-allowlist archetype / general-skill, each a world setting read
per call), a Focus/Hero-Point cost gate, #961's grammar plus `character-reaction-overrides.mjs`'s
reviewed table, closed-world Requirements (`parseFeatRequirements`), and one new executable shape,
`saveBonus` (Leshy Superstition: a retroactive circumstance bonus to the actor's own magical save
at #960's save seam). `npc-reactions.mjs`'s `reactionItemsFor` imports it (it imports only leaves,
so there is no cycle) and appends the derived defs for `agentControlled` characters;
`tools/audit-character-reactions.mjs` and `tests/fixtures/character-reaction-audit.json` are the
coverage ratchet.
`mythic-points.mjs` (#1117, no imports) is the single place Mythic Points are read, spent and
gained (`actor.system.resources.mythicPoints`), plus Rewrite Fate (a held Check.roll reroll for AI
mythic actors, wired through `check-roll-intercept.mjs`/`check-roll-install.mjs`), the table-driven
calling gains (`data/mythic-point-gains.json`, registered from `module.mjs`) and the Rest-for-the-Night
refill (`dungeon-scene.mjs`). `dungeon-combat.mjs` uses it to spend points on point-spending feat
candidates (`feat-action-allowlist.mjs`'s `MYTHIC_FEAT_META`, currently empty) and records spends in the
AI history (GM-only fields).
Kinetic and spellshape state (#1120) follow the same reviewed-metadata pattern: `kinetic-requires.mjs`
(pure, no imports) is the closed predicate grammar (aura active, element, gate depth, junction available),
`kinetic-state.mjs` reads the aura/element/junction state from the actor's items and flags and runs the
once-per-round junction and Channel Elements, and `feat-action-allowlist.mjs`'s `FEAT_STATE_META` (currently
empty) attaches the predicates or a spellshape modification to an allowlisted slug. `spellshape-pending.mjs`
(pure, no imports, so `agent-candidates.mjs` can use it without a cycle) holds the pending-spellshape record
logic applied to the next spell cast, and `spellshape-state.mjs` the closed modification kinds and audit
classifier. `spellshape-extra-targets.mjs` (#2162) holds the Split Shot and Split Hex executors and the ready-list facts their eligibility reads (`splitSpellFields`); `dungeon-combat.mjs` calls it once, ahead of the single-target cast branches, and passes the cast, outcome and damage helpers it still owns as a `core` argument, so the module imports nothing from it. `chaotic-spell.mjs` (#2163) holds Chaotic Spell: the d6 row, the damage retype, the effect plan and the damage-seam and effect-seam executors; `dungeon-combat.mjs` calls it from its three spell damage seams and `applySpellshapeEffects` and passes the helpers it still owns as `CHAOTIC_CORE`, so the module never imports it back. `data/kinetic-junctions.json` is the reviewed, text-hash-pinned junction table. `energy-ablation.mjs` (#4038) holds Energy Ablation's cast-time grant (`applyEnergyAblationAfterCast`, called by `combat-agent-loop.mjs` after the `spellshapeCastFailed` check) and the opponents' energy tally (`opponentEnergyTally`, called by `combat-agent-turn.mjs`); it imports `spellshape-pending.mjs`, `feat-effect-choices.mjs` and `combat-scoped-effect.mjs`, never `dungeon-combat.mjs`.
#1893 adds the skill-check-trigger reactions: `npc-skill-reactions.mjs` loads and validates `data/npc-skill-reactions.json` (the descriptionHash-pinned luck table with per-row on/off verdicts and reasons); `npc-skill-reaction-rolls.mjs` holds its collectors and commits (Halfling Luck and Fate's Threads rerolls via `skillRerollDecision`, Nanite Surge and Quick Lesson boosts via `skillBoostIntercept`, both in `check-roll-intercept.mjs`), importing `dungeon-combat.mjs` and `reaction-intercept.mjs` and wired by `check-roll-install.mjs` and `module.mjs`. Savage and Tear Flesh use the `escapeCritFail` trigger (`handleEscapeCritFail` in `dungeon-combat.mjs`).

`check-roll-intercept.mjs` (#1034, pure) wraps the PF2e system's static `Check.roll`
(idempotent, version-gated, never throws) so an AC-bonus reaction raises the DC before
the dice; `check-roll-install.mjs` wires it at `ready` (the AC-bonus intercept on GM clients
only) using `dungeon-combat.mjs`'s defensive-reaction gates, with #931's retroactive path as
fallback. #1403 adds `skillCheckReactionIntercept` (a skill-check Strike-back for the `actionInReach` reactions such as Tail Lash; it can cancel the roll or push a circumstance modifier, GM clients only) and imports the action-marker helpers from `npc-reactions.mjs`. #1035 adds a `rerollDecider` (installed on every client, since a player's own save
rolls there): Cat's Luck, Shift Fate and Distracting Frolic roll the save twice with no card,
pick the winner using `npc-reactions-saves.mjs`'s pure rules, and create exactly one chat
message whose flag the active GM's `reaction-intercept.mjs` hook commits; held for at most the
`reactionHoldTimeoutMs` setting, with #960's after-the-fact path as the fallback.
#1612 adds Unveil Secret's reveal to the same decider: `unveil-secret.mjs` (pure rules, the Frightened lock hooks and the Reveal/Hold prompt relay) lets a dragon spend its reaction so a marked creature's check is rolled twice and the lower result kept, committed by the GM like #1035. #1663 generalizes that lock to any condition a marker names in `lockedCondition` (`unveil-secret.mjs`'s `lockMarkerOf`/`isConditionLocked`, read from either marker flag) and adds `flash-web.mjs` (importing only `area-move.mjs`; `save-outcome-effects.mjs` creates its marker through an injected `createEffect`): Flash Web's `flashWeb` outcome leaves an untimed marker that locks Sickened, AI creatures Escape it with the mist's roll (`executeEscapeWeb`), and a GM-side `createChatMessage` handler frees a player whose system Escape action succeeds.

#1392 adds deterministic save-outcome interception to `reaction-intercept.mjs`: `interceptSaveMessage` (the `preCreateChatMessage` hook, new phase `saveCard`) corrects a system-rolled `saving-throw` card of an agent-controlled saver before it exists when `reaction-intercept-core.mjs`'s `decideSaveAdjustment` finds a reaction that improves its degree (Golden Luck, Reality Twist, Abrogation of Consequences, Free Mind, a character's save-bonus feat -- the pure rules come from `npc-reactions-saves.mjs` and `character-reaction-feats.mjs`, the two new import edges of the core; the reroll reactions stay on #1035's path), and `commitInterceptedSave` (`createChatMessage`, active GM) runs `dungeon-combat.mjs`'s `commitSaveAdjustmentReaction` once per `saveReactionIntercept` commit record; `handleSaveRollForReactions` skips a card that carries the record. #3135's `save-speaker-combatant.mjs` (a leaf with no imports; imported by `dungeon-combat.mjs`, since #3186 by `hazard-reaction-runtime.mjs`, and since #3154 by `attach-rider.mjs`, `combat-leaves-2.mjs`, `combat-leaves-3.mjs`, `combat-leaves-4.mjs`, `panic-the-dead.mjs` and `remorseless-lash.mjs`, and since #3187 by `reaction-intercept.mjs`, whose Strike, spell and save-card interceptors find an unlinked creature's combatant through `findSceneCombatantForSpeaker`, skipping and logging one debug line when two tokens of one actor make it ambiguous) finds a chat message's combatant by `speaker.token`, or by `speaker.actor` when the message has no token (pf2e names only linked tokens) and exactly one combatant holds the actor; `findSceneCombatantForSpeaker` adds the message's scene and the module-combat check. #3154's `sameSpeaker` in `combat-primitives.mjs` pairs a damage card with its attack card on the same rule. `reaction-intercept.mjs` also imports `saveTraits` from `npc-reactions-saves.mjs`.

#1664 adds `steal-breath.mjs` (no Foundry imports; `save-outcome-effects.mjs` creates its marker through an injected `createEffect`): Steal Breath's `cantSpeak` outcome leaves a 60-second "Steal Breath" marker (description-only on a critical success). While it restricts speech, `dungeon-combat.mjs` drops an AI creature's auditory candidates at the candidate choke point beside #1554's `dropFormRestricted` (and refuses a stale one at execution), and `action-restriction-install.mjs` adds a speech gate to the #1094 `preCreateChatMessage` handler, independent of the #987 restriction, that blocks a player's auditory roll (`action-restriction.mjs`'s `classifyRoll` gains `speech`, plus `decideSpeech`). The rule is the `auditory` trait, since the pf2e packs carry no verbal-component data.
`reaction-intercept.mjs` (#963) is the player-flow counterpart: `preCreateChatMessage` turns a
player Strike's hit into a miss when an AC-bonus reaction applies (committed by the active GM's
`createChatMessage`), `preCreateItem` cancels a negated condition and a guarded `applyDamage`
wrapper commits Shield Block first (both GM clients only); `reaction-intercept-core.mjs` holds the
pure decisions and `reaction-intercept-html.mjs` patches the degree markup in a card's flavor. #3336: the Facetbound Cascader's Energy Ward is a hash-pinned `npc-reactions.mjs` row (kind `resistTriggeringType`) whose pick is `triggering-damage-type.mjs` (a leaf: the triggering energy type from the roll's per-type amounts, the pinned item lookup, the create-then-replace ward swap), run from `executeShieldBlock` (combat-leaves-2.mjs, which also applies cold at combat start in `createCombat`) and by the wrapper before pf2e applies the damage. A
player's spell-cast card (#1391) is marked the same way (`spell-intercept.mjs`'s
`markSpellReactionForPlayerCast`) and the active GM's `createChatMessage` commits the `spellCast`
reactions. It imports `dungeon-combat.mjs` and is kill-switched by the `reactionInterception` setting.
`dungeon-combat.mjs` owns the gates (reach, line of sight, detection, one
reaction per round), the trigger paths (AI Strides mid-walk, a player's
`moveToken` move, ranged Strikes, attack-roll and damage-roll chat
messages, the module's own Strike executors) and the executors, including
the GM-confirm card used for player attacks when a human GM is present.

Human-turn action enforcement (#1094): #987's waste/restrict-actions outcomes become real for
player characters. `action-tracker-log.mjs` (pure, no imports) is the adapter for the third-party
PF2E Automated Action Tracker (`pf2e-auto-action-tracker`, now a required module): it appends a
"Wasted: <ability>" entry to the combatant's tracker log with a capacity clamp, shape-drift check
and idempotence; `save-outcome-hooks.mjs`'s turn-start hook calls it (injected through
`dungeon-combat.mjs`) and falls back to the public reminder card when the tracker is inactive.
`action-restriction.mjs` (pure) classifies a pending chat message and decides whether a restricted
character's roll is blocked; `action-restriction-install.mjs` registers the
`preCreateChatMessage`/`createChatMessage` hooks and the GM's "Allow once" override card.

Equipment damage (#979, extended by #1051): `equipment-damage.mjs` (pure; imports
only `weapon-material.mjs`) does the item-HP arithmetic plus candidate resolution
(`resolveEquipmentTargets`: worn armor, held shield, held weapons, other
worn/held items; stowed items never) and selection (`chooseEquipmentTarget`,
priority armor > shield > weapon > other for `metalItem`, ties by max HP then
name); `unattendedCandidates` covers metal items on loot tokens.
`metal-items.mjs` holds the reviewed metal base-item table (armor, shields,
weapons). `weapon-material.mjs` (#2829; imports `metal-items.mjs`) supplies the
use-time GM Core stats for a metal weapon whose pack HP is 0/0 (Hardness 5, HP 20,
BT 10, halved if shoddy); `snapshotItem` uses it and the applier persists
`system.hp.max`/`system.hardness` on the first hit. `strike-equipment-riders.mjs` applies one candidate per hit and
hosts the passive riders; Rust falls back to unattended items in reach and
auto-breaks a metal shield that Shield Blocked the hit (`dungeon-combat.mjs`
passes `shieldBlocked`, reach and its distance function in the rider context).
`rust-ability.mjs` (pure, no imports) reads a creature's own Rust text for the
Strike limb(s), dice and crit rule (#1051); the rider imports it.

**Hosted agent service** (`scripts/agent-service-client.mjs`,
`scripts/dungeon-customization-fulfillment.mjs`,
`tools/agent-service/*`) — replaces what used to be an external polling
process (`tools/agent-loop/poll.mjs`) and an interactive-MCP-session flow
(`tools/agent-loop/mcp-server.mjs`); both are retired. `tools/agent-service/`
is a persistent, self-hosted `node:http` service (`server.mjs`, wrapping
the `providers/litellm.mjs`/`providers/laya.mjs`/`providers/openrouter-decisions.mjs`
adapters -- which report model/usage/cost through the shared
`providers/decision-meta.mjs` normalizer into `/v1/combat-decision`'s
optional `meta` (#952) --
and logs one `key=value` line per request through the pure `request-log.mjs`
formatter (#1206; `server.mjs` -> `request-log.mjs`, no other imports) --
and verifies the `fast`/`reasoning` tiers at startup (#1656) through `model-verify.mjs`
(`entrypoint.mjs` -> `model-verify.mjs` -> `env.mjs`/`node-fetch.mjs`; `server.mjs`
takes the verifier as an injected option and serves its cached verdict as `models` on
`GET /v1/health`), which the module reads through the pure `scripts/agent-model-status.mjs`
(`module.mjs` -> it, no imports) to whisper a GM warning at world load --
`customization-generator.mjs`, and `candidate-generator.mjs`) that talks to a sidecar `litellm` proxy
(deployed alongside it via `docker-compose.yml`) rather than any model
provider directly. `providers/litellm.mjs` and `customization-generator.mjs`
both route requests through the shared `node-fetch.mjs` transport and pick
a model tier (`fast` vs `reasoning`, litellm's own aliases, configured in
`litellm-config.yaml`) via the pure `tier-selection.mjs` classifier —
`litellm` is the default combat-decision provider, `laya` remains
selectable via `PF2EDC_AGENT_PROVIDER=laya`. `customization-generator.mjs` also
accepts an optional `context.timeOfDay` (#903) and adds a time-of-day sentence
only for the four allowlisted phases, dropping any other value before the context
is dumped; no import edges changed there. Its `narrative` schema (#615) offers the closed effect vocabulary as a pinned literal copy of `NARRATIVE_EFFECT_KEYS` from `scripts/narrative-room-effects.mjs` (the image holds only `tools/agent-service`, so it imports nothing from `scripts/`; a test fails when the two differ, and the module validates whatever comes back). `candidate-generator.mjs`
(#909) is the litellm-only "reasoning model" stage that picks a tactical
subset of a Foundry-enumerated maneuver and feat/class-action (#910:
stances, Rage, Sudden Charge, Lunge, Twin Feint; #914: any one-action/free
self-effect that passes a derived safety filter plus the reviewed
`self-effect-denylist.mjs`, labelled by the pure `self-effect-summary.mjs` (a reviewed few whose effect carries a ChoiceSet or the Off-Guard grant -- #991 -- resolve the legal choices through the pure `feat-effect-choices.mjs`, which reads the closed `config`/`attacks` ChoiceSet sources from the pure `choice-resolvers.mjs` (#3214); #3147: a feat hidden only for its effect's choice is named once per actor in a `console.debug` line by the pure `hidden-choice-log.mjs`, called from `combat-leaves-4.mjs`, and `tools/audit-choice-effects.mjs` lists every such effect in `tests/fixtures/choice-effects-audit.json`);
#922: Hunt Prey and Devise a Stratagem, whose effect the pure
`targeted-feat-actions.mjs` binds to the chosen opponent's token through
the system's own `TokenMark` rule (#1109: `strategic-assessment.mjs` -- pure
picker over the target's weaknesses, resistances, saves and immunities, plus
Foundry glue -- reads the Strike message's own `substitutions` record to spot
the Devise substitution, whispers the GM a swap card and the owning player,
records the reveal on the run state via `dungeon-runner.mjs`'s
`getAssessmentReveals`/`setAssessmentReveals`, and hands `dungeon-combat.mjs`
a `knownInfo` line per opponent plus the GM-only `assessment` field of the
AI action record; `module.mjs` registers its hooks and socket receiver); #946 widened it to every marked-target
effect `targeted-feat-actions.mjs` classifies as `marked` and whose feat
prose gives a checkable target constraint -- Smite, Duelist's Challenge,
Size Up -- read by the pure `marked-target-requirements.mjs`, which folds
onto `npc-self-parse.mjs`'s closed requirement grammar (#992 adds three tracked-state clauses -- previous Strike, planned course of action, sworn oath -- evaluated by the pure `feat-requirement-predicates.mjs` against `agent-feature-state.mjs`'s per-combat flag and the turn's `lastAction`; #1389 adds two more -- a magus's Spellstrike is charged, and the last action was a successful Spellstrike -- backed by the per-combatant charge in `agent-feature-state.mjs` and the pure, import-light `spellstrike.mjs`, which holds the Spellstrike rules (legal spells, conflux recharge, Lunging reach) and the reviewed, text-pinned Magus feat table; `dungeon-combat.mjs` imports it for the Spellstrike candidates and executors; #1390 adds three firearm-wielding clauses -- wielding a (loaded) firearm or crossbow, a two-handed one, or one in a single hand with the other hand empty or holding a one-handed melee weapon -- read from the wielded-weapon facts `agent-feature-state.mjs` takes from the pure `firearm-state.mjs`, which holds the loaded-ammunition, reload-cost and wielding rules read off live weapon items and the reviewed, text-pinned Gunslinger feat table; `dungeon-combat.mjs` imports it for the Reload and Gunslinger feat candidates and executors); it also admits
target-conditional self-effects like Point Blank Stance, gated by their own
Requirements, and ends a mark when its creature is defeated or leaves;
#1046: marked effects whose benefit hangs on a `toggleable` RollOption
(Harsh Judgement's Seek toggle, Nothing Personal's first-Strike toggle) are
covered by the pure, import-free `marked-toggle-effects.mjs` table
(classified `marked` by `targeted-feat-actions.mjs` only while the effect's
rules still match the entry; offered only when a beneficiary action exists,
`toggleBeneficiaryHolds`), and `dungeon-combat.mjs`'s `withMarkedToggle`
flips the PF2e toggle around exactly the Seek roll (`performSeek`'s
`aroundRoll` hook) or Strike (`rollAndApplyStrikeAtVariant`) it benefits,
always clearing it in `finally`;
#947: targeted feats with no selfEffect -- Intimidating Strike, Vicious
Evisceration, Resounding Blow, Unbalancing Finisher, Instant Opening --
recognized by shape from their own prose by the pure
`feat-action-shapes.mjs` (with the reviewed, currently empty
`feat-action-overrides.mjs` table -- #1118: its entries are `sequence`
descriptors, an ordered list of stride / Feint-style skill-check / Strike /
save / apply-effect steps run through the existing executors by the pure
`feat-action-sequences.mjs` (load-time validation, the higher-of-class-or-spell
DC resolver, last-action requirements, the runner's abort and Mythic
spend/refund rules, and approximate results such as removing a creature from
play for a duration, and, #1855, the repeat save an imprisoned creature rolls each turn through the pure `imprison-turn.mjs`, imported by `dungeon-combat.mjs`), each entry pinned to the item's compendium text -- and, #998, the reviewed, currently empty
`feat-action-allowlist.mjs` set of archetype/mythic slugs it also accepts), executed as a Strike with a
condition rider or a TokenMark-bound Off-Guard effect, with PF2e's
finisher rule tracked in the turn state)
and NPC save-ability (#915: save-based, no-damage monster abilities
recognized from their @Check/@Template/condition-link text by the pure
`npc-ability-parse.mjs`; applied automatically when every outcome parses,
rolled and reported to the GM otherwise; #935 widened it with an
inline-outcome grammar, penalty outcomes applied as synthesized effect
items, target filters, and the reviewed per-ability override table
`npc-ability-overrides.mjs`, guarded by a golden-file coverage audit; #987 added custom outcome kinds -- waste/restrict actions, next-roll modifiers, curses, forced movement, suffocation, resistance edits, memory loss -- recognized by the pure `npc-save-outcome-parse.mjs`, built as effect items by `save-outcome-effects.mjs` and enforced at turn start/end by `save-outcome-hooks.mjs`; #1095 completes the Drowning and Suffocating rules -- pure air arithmetic and Breath Control in `breath-math.mjs`, critical-hit/critical-failure/spell-cast air loss, GM-confirmed player suffocation saves and the "Spoke"/"Breathes again" actions in `breath-hooks.mjs`; #1201's `submerged-regions.mjs` starts and stops Remaining Air for a token that settles inside or outside a Region whose Terrain behavior is water with the new `submerged` flag (#3463: `submerged-regions.mjs` imports `water-walking.mjs`, so a creature that walks on the surface of water is not treated as submerged; creation reuses `save-outcome-effects.mjs`'s `createRemainingAir`, removal `breath-hooks.mjs`'s `restoreAir`, both injected by `dungeon-combat.mjs`, with the Region and token hooks registered from `module.mjs` and debounced so only the settled position counts); #988's `npc-random-table.mjs` adds the "roll 1dN, apply the matching list entry" shape and the spell-effects index that decides whether a spell outcome is applicable and #1105's `npc-spell-outcome.mjs` (importing only `text-hash.mjs`; its grammar, compendium reader and effect builders are injected by `module.mjs`/`dungeon-combat.mjs`) lets an entry that "takes the effects of" a spell (Draxie Dust's Charm and Sleep) resolve the real spell's failure-degree text -- or a reviewed equivalent in `data/npc-spell-equivalents.json`, disabled when the spell text's hash changes -- and apply it without a second save, with the Charm hostile-action filter on the AI's candidates, its end on the charmer's hostile action or a counteract, and Sleep's wake-on-damage hooked from `module.mjs` (its condition grants use the pure `condition-uuid.mjs` slug-to-id table, because Foundry resolves a compendium UUID by document id only: a UUID built from the capitalised slug granted nothing, so Sleep never made the target Unconscious); `tools/audit-spell-outcomes.mjs` lists the other spell-effect abilities outside random tables; #1096's `curse.mjs` gives every curse effect a counteract level/DC record, lets a cursed creature suppress a `suppressible` curse for a round, removes a curse when a PF2e counteract check (or the GM) beats it, and applies Curse of Darkness's granted item and grayscale token; #1097's reviewed table `npc-aura-linked-abilities.mjs` makes the "already affected" save abilities (Medusa/Evangelist/Thanadaemon/Giylea Focus Gaze, the four nymph queens' Focus Beauty) automatic -- `npc-ability-parse.mjs` consults it for the prior state, the greater outcome, the once-per-turn limit, Giylea's counteract and Dismiss, and the pure `aura-linked-save.mjs` evaluates them for the save executor, with GM notes for the pieces the module cannot model; #2145's `npc-aura-save.mjs` (importing only `npc-prose-table.mjs` and `npc-ability-parse.mjs`; `dungeon-combat.mjs` injects the save, damage, condition and expiry machinery) runs the reviewed aura's own end-of-turn save for each creature that ends its turn in the aura (Solar Flare, Anguished Flame, Death-Stealing Gaze, Paralyzing Gaze) from the hash-pinned `data/npc-aura-save-table.json`, flagging the conditions it applies so the aura-linked abilities above can read them; #1103's `afflictions.mjs` and reviewed table `data/npc-afflictions.json` make "exposed to <venom>" abilities (Spit Venom, Flash Web, Steal Breath) automatic -- the `expose` outcome kind creates a module-owned marker effect, runs the initial and every recurring save and the stage conditions/damage itself (pf2e's native affliction item is unusable), lets a counteract check or Treat Poison/Disease act on it, and receives its conditions, damage and save roll from `dungeon-combat.mjs` through injected dependencies; #1104's reviewed table `npc-area-move-abilities.mjs` and `area-move.mjs` add area forced movement -- Hurricane Blast moves every creature in the source's aura straight away or around it with a per-use direction the AI scores by enemy and ally displacement, and Solidify Mist makes a following difficult-terrain zone that ends at the source's next turn plus one Immobilized creature freed on Escape, leaving the cloud or expiry -- with `dungeon-combat.mjs` supplying the movement, hazard and save machinery through injected dependencies; #1611 adds Entangling Rune (Rune Dragon) to that table -- the pure `trigger-rune.mjs` holds the rune state machine (who triggers it, the one-creature hold, adjacency for Interact removal) and its injected-dependency executor, `trigger-region-behavior.mjs` registers a second Region behavior type that forwards Foundry's native token enter/turn-end/exit events to one handler (importing no combat code), `prose-zones.mjs` builds the persistent trigger zone, and `dungeon-combat.mjs` wires the save, hold, Escape and the card's Remove button; #1102's reviewed `npc-sustained-abilities.mjs` table makes the "until the end of the source's next turn unless it Sustains" abilities -- Haunting Melody, Soul Scream, Hypnosis, Mark Target -- automatic, with the pure `sustained-effects.mjs` holding their targeting exceptions, escalating condition values, the `sustaining` record on the source actor, the AI's Sustain/Dismiss candidates, lapse rules, compelled movement and Mark Target's trusted-ally riders; #1624/#1625's `sustained-effects-dialog.mjs` is the GM's combat-tracker "Sustained effects..." dialog -- Dismiss and a trusted-ally editor for a source's sustained records, defeated sources included -- importing only `sustained-effects.mjs` and `agent-seat.mjs`, with every combat dependency injected from `dungeon-combat.mjs`'s `gmSustainedDeps` and the menu item registered by `module.mjs`; #1210's `immunity-effect.mjs` (importing only `save-outcome-effects.mjs` and #1817's `npc-ability-immunity-record.mjs`, imported by `dungeon-combat.mjs`) mirrors each post-save immunity -- the `npcAbilityImmunity` and `npcAbilityTurnImmunity` Combat flags and #1056's `abilityImmunity` actor flag -- as an informational "Immune: <ability>" effect on the target, removed at combat end, display only with the gating unchanged (#1817); #1610's Corrupt Water destroys liquid items only with the GM's say-so -- the pure `liquid-items.mjs` picks the at-risk items, the `destroyLiquids` outcome in `save-outcome-effects.mjs` merely queues them, and `item-destruction-dialog.mjs` (imported by `dungeon-combat.mjs`, importing only `agent-seat.mjs`, every Foundry dependency injected) deletes just the items the GM leaves ticked) and NPC movement-ability (#932:
Gallop, Swift Leap, Swoop, Eagle Dive, Phase Jump and the like, recognized
by the pure `npc-move-parse.mjs` closed grammar; `dungeon-combat.mjs` plans
the route, Strike point or teleport square and resolves move-triggered
reactions at the square they fire on; #972's charge, push-on-hit, Pounce and
post-move-save riders extend the same grammar, the post-move save reusing
`npc-ability-parse.mjs`'s save parser; #1037's path-damage rider (Flaming Strafe,
Spine Rake) is parsed there too, with `affectedCreaturesAlongPath` computing the
once-each creature set from the squares actually walked and `dungeon-combat.mjs`'s
`applyPathDamage` rolling the damage once and each creature's own basic save (#1388 adds advisory enemy/ally counts per option, ordered before the vocabulary cap in `agent-candidates.mjs`, and Dance of Burning War's Stride/Strike chain: a self-contained recognizer in `npc-move-parse.mjs`, the `runStrideStrikeChain` loop in `npc-move-trailing.mjs`, and `dungeon-combat.mjs`'s `executeStrideStrikeChain` sharing `rollSharedDamageAndSaves` with path damage); #1038's trailing effects (Impaling Charge's extra damage and expiring grab, Skittering Assault's one-Strike-per-Stride loop) are parsed as riders and executed by `npc-move-trailing.mjs`, whose Foundry-facing steps are injected by `dungeon-combat.mjs`; #1038's trailing effects (Impaling Charge's extra damage and expiring grab, Skittering Assault's one-Strike-per-Stride loop) are parsed as riders and executed by `npc-move-trailing.mjs`, whose Foundry-facing steps are injected by `dungeon-combat.mjs`; #1898's `npc-move-strike-route.mjs` (pure; imported by `combat-leaves-4.mjs`'s `extendMoveStrikeWalk`) continues a multi-Strike move's route to creatures the walk to the chosen target left out of reach; #1898 adds rider texts read only when their `descriptionHash` is reviewed (`REVIEWED_RIDER_HASHES` in `npc-move-parse.mjs`, which therefore imports `npc-prose-table.mjs`; Heads Will Roll!, Flying Leap, Rocketing Strafe, Darting Flurry), `bonusDamage` and named Strikes on `plan.strideStrikes` (the bonus rolled by `npc-move-trailing.mjs`'s `withMoveBonusDamage`), and Opportune Dodge's stride-and-Strike reaction, whose loop and cross-turn `mapCarry` actor flag are the new `npc-opportune-dodge.mjs` (imports `npc-move-trailing.mjs`; imported by `dungeon-combat.mjs`, whose `executeStrideStrikeReaction` injects the scene steps and whose `getAgentTurnState`/`setAgentTurnState` seed and consume the flag); #986's Trample recognizer and route/save helpers live in the
pure `npc-trample.mjs`, which `npc-move-parse.mjs` calls first; #1385's carrying of a grabbed creature is the pure `npc-carry.mjs` (the reviewed table
`data/npc-carry-abilities.json`, fetched at runtime like the other `data/*.json` tables and pinned to the compendium text by `npc-prose-table.mjs`'s `descriptionHash`; `carryAllowance` for the size, grab-condition, mode, Fly-restriction and Speed-fraction rules; `carryDestination` for the open square beside the carrier), imported by `dungeon-combat.mjs`, whose `beginCarryOrRelease`/`finishCarry` replace the move-time `releaseGrab` in the stride, Trample and movement-ability executors (Stride and Fly moves only; a teleport, a Strike-plus move and the swim, climb and burrow modes still release) and whose `carryCappedBudget` applies the Speed fraction at planning, while `dungeon-strike-riders.mjs` keeps the `carry` block on the grab record and settles it (elevation, then #1868's fall damage for a captive released more than 5 ft up, applied through `setCarryFallApplier`'s registry that `dungeon-combat.mjs`'s `registerCarryFallApplier` fills with `applyFallToCombatant`, then Encumbered) when the record ends, writing the grab map through `force-hostility.mjs`'s `forcesWriteValue` so an ended record leaves the merged flag (#1385); #1862's `dragRider` damage-and-Clumsy rider on a carry entry is shaped by the pure `npc-carry-rider.mjs` (`riderDegreeBlock`, `conditionValueOf`, `clumsyToRemove`), imported by `dungeon-combat.mjs`, whose `applyCarryRider` rolls it after `finishCarry` through the shared damage-and-basic-save body, and by `dungeon-strike-riders.mjs`, whose `settleCarry` takes the recorded Clumsy off when the grab record ends; #1864's `requires` (event-log predicates, so `npc-carry.mjs` imports `creature-events.mjs`'s `predicateProblems`), `dropAtEnd`, `strikeOption` and `pathDamage` fields on a carry entry (Punishing Momentum, Shoving Shield Wall) are read by `dungeon-combat.mjs`'s `carryRowGates`, `heldStrikeEntry`/`executeHeldStrike`, `shieldWallDescriptor` and `towCreature`; #1863's `impale` block on a carry entry (Impaling Charge, the Pagulin's Tail Impalement) marks an impaled grab record (no expiry, an optional fixed Escape DC), written by `npc-move-trailing.mjs`'s `applyImpale` and, for the passive Tail Impalement Strike rider, by `dungeon-strike-riders.mjs`'s `applyTailImpale`, which therefore imports `npc-carry.mjs` and `area-move.mjs`; #1421's Swallow Whole is the pure `npc-swallow.mjs` (the reviewed table `data/npc-swallow-whole.json`, pinned per item by `descriptionHash`; `parseSwallowWhole`, `swallowDecision`/`swallowFull` for size and capacity, `ruptureFrees`, `swallowedAttackLegal`), imported by `dungeon-combat.mjs`, whose `swallowCandidate`/`applyNpcSwallowWhole` run it as a self-ability beside the grab record, keep the swallowed state in the `swallows` combat flag, follow the swallower's walks with `followSwallowed`, tick damage at the swallowed creature's turn end, free it through `endSwallow` on Escape, Rupture (`handleSwallowRuptureActorUpdate`) or a GM corpse cut, and fire it from Fast Swallow as a `useAbility` reaction on #1403's `reactorGrabs` trigger; #1591's fire abilities are the pure `npc-fire-abilities.mjs` (the reviewed table `data/npc-fire-abilities.json`, pinned per item by `descriptionHash`; `foesInFireRange`, `attunementMet`, `readEruption`), imported by `dungeon-combat.mjs`, whose `fireAreaCandidate` offers the ravener's Manipulate Flames as a self-ability and whose `fireMoveDescriptor` makes the Totum Font's Brilliance of Flame a plain fly move followed by a free Elemental Eruption; #1980 adds the rest of the Totum Font family to the same table (`moveThenStrike`, `multiStrike`, `eruptionPush`, `afterStrikeUse`, `areaSaveCondition`, `attunementSwitch`, `reactionGate`), run by `dungeon-combat.mjs`, with `npc-reactions.mjs` importing `reactionGateFor`/`attunementMet` to gate Reactive Strike and Shield Block and `module.mjs` loading the table at ready; #973's terrain- and
elevation-aware movement reads scene Regions through `terrain.mjs` (Region
query, pure over Region-shaped objects), prices each cell per movement mode in
`terrain-modes.mjs` (`dungeon-combat.mjs` passes the resulting cost function to
`pathfinding.mjs`'s weighted `findPath`; #3258: `buildCellCost` lifts the `water` bar from
a land move for a creature `water-walking.mjs`'s pure `walksOnWater` says walks on water, and
`planNpcMove` asks its `lineIsAllWater` for Water Sprint's smooth-water line; #3471: `mount-sink.mjs`, a leaf imported by `module.mjs` and importing `npc-summon.mjs`, `terrain.mjs` and `clear-flag.mjs`, sinks a rank-3 Phantom Mount whose owner ends a turn on water with no solid ground (no water kind, or another walkable kind beside it) by clearing its `walkOnWater` flag, so the submerged-regions seam then applies; #3472: `water-walking.mjs`'s `walksOnLiquid` (the Water Walk entry and the passives whose pack text says "other liquids") also lets a land move cross `lava` in `terrain-modes.mjs`, and `lava-surface.mjs`, a leaf imported by `module.mjs` and importing `water-walking.mjs`, `terrain.mjs`, `area-damage-option.mjs`, `combat-primitives.mjs`'s `footprintCells` and `flyer-fall.mjs`'s `elevationOf`, deals the start-of-turn heat (2d6 fire: a liquid-walker or an airborne creature over lava, contact with part of its space, or within the `lavaHeatFeet` reach, #3668) or immersion (20d6 fire, half or more of its squares in lava, #3669) damage through the shared applier `module.mjs` injects, airborne meaning token elevation above 0 and never a fly Speed, heat carrying the emanation area option; the dice are the `lavaHeatDice` and `lavaImmersionDice` world settings), resolves Balance on uneven ground in
`terrain-balance.mjs`, and registers the module's Terrain Region behavior from
`terrain-region-behavior.mjs`; a Fly move sets token elevation and
`trap-combat.mjs` ignores flying tokens) and NPC Strike-plus (#933: Death
Roll, Constrict, Gnaw, Wide Swing, Broad Swipe, Mangling Rend, Hurl Net,
Rend and the like, recognized by the pure `npc-strike-shapes.mjs` named
shapes, which reuse `npc-ability-parse.mjs`'s degree grammar; the grab
follow-ups read the who-grabbed-whom record `dungeon-strike-riders.mjs`
keeps on the Combat; #978 adds last-action-gated follow-ups, multi-Strike
variants, Thrash (a Strike at each creature in reach), a Strike plus an
emanation save and a Strike plus a self buff, reading the per-turn
`lastAction` record and restricted `extraActions` that `agent-candidates.mjs`
keeps in the turn state, plus a reviewed override table for Pull Apart; #1048 extends that table with long-tail entries chosen by the offline `tools/audit-strike-long-tail.mjs` ranking, guarded by a monotonic coverage ratchet -- no graph change; #1047 adds spell-rider abilities: `npc-spell-riders.mjs` matches reviewed entries (`data/npc-spell-riders.json`, name plus description hash) that `npc-strike-shapes.mjs` consults before its grammar, `npc-innate-cast.mjs` casts a fixed innate spell, and `npc-dispel.mjs` chooses the dispel target and runs the counteract via `counteract.mjs`; Dispelling Strike is a post-hit rider in `dungeon-combat.mjs`'s Strike seam, Dimensional Ambush and Drain Magic are `castThenStrike`/`lastActionDispel` shapes) and NPC self-buff/self-heal (#934: Form a Phalanx,
Reef Armor, Thesis Shield, Feed on Fear, Self-Repair and the like,
recognized by the pure `npc-self-parse.mjs` from a structural selfEffect,
a linked bestiary effect or a healing enricher, with a closed requirement
predicate set; `dungeon-combat.mjs` checks the linked effect's rules and
the requirements on the board; #982 adds a corpseNear requirement for Consume
Flesh and Feed, resolved per corpse against the token-flag corpse records
that the pure `corpses.mjs` writes at the defeat seam and queries by
adjacency, age and once-per-corpse consumption (#902: the pure-checks-plus-timer `corpse-cleanup.mjs` -- imported by `module.mjs` hooks and `dungeon-scene.mjs` sweeps -- deletes an emptied corpse token and its loot actor unless a living scene creature could still use it, reading each creature's age window through `npc-self-parse.mjs`; #1067: `loot-to-stash.mjs` adds a Loot to Stash button to a corpse's native loot sheet (`module.mjs` render hook) that moves its items and coins to the party stash via `dungeon-combat.mjs`'s `moveLootToParty` on the GM client, reached by non-GM players as the widened `lootToStash` action in `dungeon-remote.mjs`, and leaves the emptied corpse to that cleanup; #1065: a dead party character leaves the same record, detected from the system's `dead` status by `pc-corpses.mjs` -- imported by `module.mjs` hooks and `dungeon-combat.mjs` -- and gated by the `deadPcCorpses` world setting; feeding on one posts a public line plus a GM-only resurrection note); #1674 adds the vermleks' `inhabit` / `abandon` families -- Inhabit Body, Inhabit Centaur Body and Abandon Body, read from the reviewed table `data/npc-inhabit-body.json` (pinned by `descriptionHash`) by `inhabit-body.mjs`, which imports `corpses.mjs` for the adjacent-corpse query and holds the `inhabiting` actor-flag state, the offers, the executors, the bite-drop filter and the record/roll-option reconcile; `dungeon-combat.mjs` wires them beside Swallow Whole and `npc-self-parse.mjs` parses the `inhabitingBody` requirement; Abandon leaves a `husk` corpse that `corpses.mjs` never returns); #1743 adds the `timedSelfState` family and the reviewed teleports -- Ectoplasmic Form, Death Gasp, Shed Armor, Ride the Moonbeams, Forest Step and Shadow Step -- read from the table `data/npc-timed-self-states.json` (pinned by `descriptionHash`) by `npc-timed-self-state.mjs`, which imports `npc-prose-table.mjs` and `breath-math.mjs` and is imported by `npc-self-parse.mjs` (the descriptor and its model-facing wording) and `dungeon-combat.mjs` (the executors, the early-end candidate, the settlement on expiry, defeat and combat end; #1747 extends the same table with optional entry fields -- `endsOn`, `onDeath`, `reduceConditions`, `permanentCost`, `afterStrike`, `escalates`, `drawback`, `interact` -- for Harden Chitin, Crimson Shroud, Beseech the Spirits, Pray to the Rotting God, Recalibrate, Defensive Slam, Hunter's Precision, Imbue Righteousness, Monologue and Hobgoblin Phalanx (the pure rules and module-authored effects stay in `npc-timed-self-state.mjs`; `dungeon-combat.mjs` runs them and `strikeUsable` respects Recalibrate's flag; no new import edge); the teleports are read by `npc-move-parse.mjs` through a lookup `dungeon-combat.mjs` passes in, so that parser never imports the table); #1668 adds the `rage` family -- Rage, Tainted, Celestial, Armag's, Badger, Ruinous and Tempest Rage, Divine Frenzy, Renewed Vigor and the Drunken Brawler's Drunken Rage -- read from the reviewed table `data/npc-rage-abilities.json` (hand-entered numbers, pinned by `descriptionHash`) by the pure `npc-rage.mjs` (validation, the marker's rule elements, temp HP, end-condition and concentrate-ban rules; imports `npc-prose-table.mjs` and `condition-uuid.mjs`, imported by `npc-self-parse.mjs`, `npc-rage-execute.mjs` and `combat-leaves-3.mjs`); `npc-rage-execute.mjs` holds the Foundry-touching half behind injected deps (offer, start, the single `endRage` exit, Dismiss, the candidate filter and refusal; imports `form-state.mjs` for the candidate classes) and `dungeon-combat.mjs` wires it into the self-entry and executor branches, the turn-start and after-action checks, defeat and combat end, with `module.mjs` routing the marker's `deleteItem`; #2260 adds Scent of Blood: the `creatureBleedingNearby` requirement (`npc-rage.mjs`'s `bleedingNearbyInCombat`, evaluated by `npcSelfRequirementHolds` in `combat-leaves-3.mjs`, which is why that file imports `npc-rage.mjs`) and the table's `grantsConditions` (an in-memory GrantItem on the marker, via `condition-uuid.mjs`); #1669 adds the `triggered` entries (Blood Frenzy, Poison Frenzy): `npc-rage-execute.mjs`'s `frenzyEntryFor` (imports `npc-reactions-death.mjs` for the living test and `npc-prose-toggle.mjs` for the roll option) gates them, `npc-own-event.mjs` (imports `npc-rage-execute.mjs` and `npc-rage.mjs`) offers them as a `decision` reaction on `ownDamageDealt`, and `startRage` starts the frenzy; #1056 adds the `allyHeal` family -- Dero Medicine, "heals themself or an ally in reach" plus a linked 1-hour rider effect -- recognized by the pure `npc-ally-heal-parse.mjs`, one vocabulary entry per wounded eligible target, with a per-target `abilityImmunity` flag; #1176 adds the `checkHeal` family -- Instinctual / Uncanny Tinker, a Crafting check against an adjacent construct's or hazard's Fortitude DC then a degree-keyed heal (or, for the engineer, damage) -- recognized by the pure, import-free `npc-check-heal.mjs` (imported by `npc-self-parse.mjs`, `dungeon-combat.mjs` and `module.mjs`), one vocabulary entry per legal target and mode, with the once-until-Repaired `tinkerRepaired` flag cleared by a `createChatMessage` listener for a successful system Repair action; #1057 adds the `areaHeal` family -- Halo Pulse, a choose-one-effect pulse on the bearer's aura -- recognized by the pure `npc-area-heal.mjs` (which also reads the aura radius), one vocabulary entry per usable effect ranked by net healing delivered, Restoration rolling the heal once for every creature in the aura and Repulsion pushing failing creatures out of it; #1062 adds the two-step `corpseCollect` family -- the jah-tohl's Collect Brain, recognized by the pure `npc-brain-collect.mjs`, which also holds the brain-blister state, the Stupefied helper and the Brain Loss accounting: Collect Brain records a held brain from a fresh corpse in reach, a synthetic Secure Brain entry then fills a blister and heals, and the `applyDamage` wrapper in `reaction-intercept.mjs` rolls Brain Loss saves; #1063 adds the corpse-targeting families -- Necro Puppeteer (`corpseMoveBlast`), Font of Death (`corpseInfuse` plus its synthetic `corpseRelease`) and Ravenous Repast (`corpseStrikeTransform`) -- recognized by the pure `npc-corpse-targeting-parse.mjs`, with a shared point-centered area save (`executePointAreaSave`) in `dungeon-combat.mjs` and the actor swap in `combatant-transform.mjs`; #1064 adds the dying-creature families -- Drain Soul (`dyingDrain`) and Trap Soul (`dyingTrap`) -- recognized by the pure `npc-dying-abilities.mjs` (its link patterns come from the pure `pack-links.mjs`, #2819: the one id-form-aware pattern for a compendium item link, also read by `npc-reactions-death.mjs`'s Ferocity rider and `hazard-reactions.mjs`'s choice-save condition), which also holds the Trap Soul gem bookkeeping and the soul-return filter: one vocabulary entry per dying creature of either side, deliberately including dying player characters (owner decision on #1064, bypassing the #410 downed-PC targeting filter), Drain Soul raising Doomed by degree and flagging a death for the soul return in `applyDefeatIfReducedToZero`, Trap Soul spending a gem, applying Drained 2 or trapping the soul and removing the token; #1188 adds an optional world setting `soulAbilitiesOnPcs` (`automatic` default, `confirm`, `never`): `npc-dying-abilities.mjs` holds the pure `soulAbilityPolicy` / `targetIsPc` gate that hides or marks `needsConfirm` each dying-PC entry in the vocabulary, and the pure `soul-confirm.mjs` (imported by `dungeon-combat.mjs` and `module.mjs`) builds the GM card (stakes text read from the ability's descriptor) and its pending record in the combat's `pendingReactions` map (`kind: "soulAbility"`); `applyAgentDecision` holds a `needsConfirm` candidate for that card before anything is spent (`turnState.pendingConfirm` stops the decision loop, and `armAgentTimeout` neither plays the heuristic over it nor outlives the card's own timeout), and a decline or timeout adds the pair to `turnState.excludedCandidates`, filtered in `buildCandidateList`, before the AI re-decides) vocabulary, with a
response schema built per request from that vocabulary; Foundry
re-validates every pick against it before it becomes a candidate. Exposes
`GET /v1/health`, `POST /v1/combat-decision`, `POST /v1/flavor-customization`,
and `POST /v1/combat-candidates` behind a bearer token. Foundry's own client-side code calls it directly — no relay,
no local process a GM has to keep alive — via
`scripts/agent-service-client.mjs` (a thin fetch wrapper) from two call
sites: `dungeon-combat.mjs`'s `runAgentDecisionLoop` (combat decisions, plus
once per turn the maneuver/feat picks when the turn's combined vocabulary
is non-empty, see above) and `scripts/dungeon-customization-fulfillment.mjs`'s
`fulfillPendingCustomizations` (fire-and-forget trap/skill-challenge/
puzzle/narrative flavor text, called fire-and-forget from `ui/dungeon-app.mjs`'s
`startDungeonRun` once full pregeneration has built every room and left its
content pending, rather than waiting on an interactive session to check in).

#1077: the reviewed prose table (`npc-prose-table.mjs`, executed by `npc-prose-execute.mjs`) gains transform ops (`assumeForm`, `leaveForm`, `grantLinkedEffect`): `assumeForm` clones a PF2e spell-effect (or builds inline rule elements) and records the actor's current form in `form-state.mjs` (`flags.pf2e-dungeon-crawl.form`), which feeds the `inForm`/`notInForm` requirements, generated Dismiss entries and the Strike restriction (`strikeUsable`) -- #1554 adds the `Immunity` rule key (closed type list, `precision` first) and the `cast-spell`, `activate-item` and `manipulate-action` restrictions: `form-state.mjs`'s `formDropsCandidate`/`dropFormRestricted` classify every candidate type (spell, item activation, attack or manipulate trait; an exhaustiveness test fails on an unclassified type) and `dungeon-combat.mjs` applies them once over the whole candidate list plus an execution guard, so `form-state.mjs` now imports `agent-candidates.mjs`'s `isAttackCandidate` (Sand Form is the first entry using them) -- #1556 adds the step's optional `suspends` (closed list, `fast-healing` first): `npc-prose-execute.mjs` calls `form-state.mjs`'s `suspendRules` after `enterForm` (setting `ignored` on the creature's own fast-healing rule elements and storing what it suspended in the form record), `leaveForm` restores them on every exit, and a `ready` sweep in `module.mjs` (the new `module.mjs` -> `form-state.mjs` edge) restores a stale record's suspension -- -- #1931 adds `assumeForm`'s `forms` list (one candidate per form, filtered by `when` flags), the form-only `Strike` and `Note` rule keys, `replacesStrikes`, `endsOnUnconscious` and the `heal`/`endEffect` ops plus the `hasEffect` requirement: the pure `form-strikes.mjs` (no imports) holds the own-Strike test, the Speed-delta rules and the form expansion, imported by `form-state.mjs` (`formRestrictsStrike` also hides a replaced own Strike), `npc-prose-abilities.mjs` and `npc-prose-execute.mjs` -- and the offline `tools/audit-transformations.mjs` ranks the transformation population into `tests/fixtures/npc-transformation-audit.json` (a monotonic coverage ratchet, no graph edge). #1078 adds two more primitives: `fire-sources.mjs` is a scene fire-source registry (tagged tokens/tiles, a reviewed fire-light config, registered spell fires) behind the `extinguishFires` op (Drench puts out non-magical fires in its emanation and counteracts magical ones), and `aura-source.mjs` is the movable aura source behind `deployAuraSource`/`recallAuraSource` (Direct Halo: an AmbientLight marker plus `auraSource`/`auraDisplaced` flags; `dungeon-combat.mjs`'s `auraCenterOf` returns the halo point so every aura consumer follows it). #1593: the step's optional `effect` makes `aura-source.mjs` import `prose-zones.mjs` and create a zone at the halo's square carrying Inspiring Presence's +1 status bonus (#1762's zone effect); its `regionId` lives in the `auraSource` record and `recallAura`, the one teardown funnel, removes it. `tools/audit-prose-long-tail.mjs` ranks what is left. #1956 adds the counteracting ops (`counteractLight`, `drainLight`, `consumeMagic`: Inhale Light, Drain Light, Arcane Consumption): the pure `npc-counteract-targets.mjs` (imports `counteract.mjs` and `curse.mjs`) reads the recorded counteract numbers (a lit registry fire's DC and rank, an effect's #1105 marker or curse record) and rolls the check; `npc-prose-execute.mjs` and `npc-prose-abilities.mjs` import it (the latter also `fire-sources.mjs`), and `dungeon-combat.mjs` imports it for `adjacentRecordedEffects`. #1972 adds Cloud of Giggles' three `assumeForm` step fields (`onlyFly`, `shareSpaces`, `giggles`) and the form record's `originalFootprint`: `form-state.mjs` gains the readers (`formOnlyFly`, `formSharesSpaces`, `formGiggles`), `effectiveMoveModes`/`effectiveMoveMode` (which `dungeon-combat.mjs` routes every movement-mode choice through) and the token-footprint restore on leaving a form; the occupancy helpers `hostileFootprints`/`otherCombatantFootprints` skip creatures for a `shareSpaces` mover; and the new `form-giggles.mjs` (imports `form-state.mjs` and `placement.mjs`; imported by `dungeon-combat.mjs`, whose `runGigglesAtEndOfTurn` the `pf2e.endTurn` hook in `module.mjs` calls) rolls the end-of-turn Will save for every creature sharing the cloud's space, with the save and Off-Guard application injected so the file stays pure.

Surgical Rend's wound (#1763) is the pure `surgical-wound.mjs` (`parseDamageCard`, `hasOrgansAndMuscle`, `woundFollowUp`), imported by `dungeon-combat.mjs`: the Rend executor applies the flagged Surgical Rend effect, `handleDamageRollForWound` (a `createChatMessage` hook) adds the 1d6 precision follow-up from any attacker's Strike damage card, and `handleSurgicalWoundActorUpdate` (`updateActor`) closes the wound at maximum Hit Points.


**Puzzle / trap / skill-challenge / treasure mechanics**
(`puzzle-mechanics.mjs`+`puzzle.mjs`,
`trap-mechanics.mjs`+`trap-combat.mjs`+`trap-library.mjs`,
`skill-challenge-mechanics.mjs`+`skill-challenge.mjs`, `treasure.mjs`, `choice-set.mjs` (pre-picks a PF2e `ChoiceSet` rule element's choice for treasure items and spawned actors, #897),
`narrative-mechanics.mjs`, `narrative-room-effects.mjs` (#615: an import-free leaf, the closed vocabulary of effects a narrative room's customization may name plus its validator; `dungeon-runner.mjs` validates and stores the key and lets it replace the Journey Spread's effect for that room in `markRoomOutcome`; `ui/dungeon-app.mjs`'s `continueNarrativeRoom` / `chooseNarrativeOption` read the stored key, re-check it with `isNarrativeEffectKey` and pass it through `resolveCurrentRoom` as `effectOverride`), `room-feature-tokens.mjs`, `room-feature-art.mjs`, `room-feature-check.mjs`) — one pure/glue pair per room-kind mechanic
(see the convention above), each built from real PF2e compendium content
(`pf2e.hazards`, `pf2e.rollable-tables`) rather than inventing new game
data. `room-terrain.mjs` is the pure seeded planner for generated room terrain (#1043, own PRNG stream, door-connectivity check) and `room-terrain-regions.mjs` turns its zones into Terrain Regions, one create call per room, called from `buildRoomAtGraphNode`, and for a chasm zone also creates its outline walls from `encounter-maps.mjs`'s pure `buildChasmWallData` (#3955); `createCorridorTerrain` makes one corridor-rubble Region per edge, called from the same builder right after `buildEdgeCorridor`.

`trap-placement.mjs` (#4138; imports `npc-prose-table.mjs`'s `descriptionHash`; imported by `trap-library.mjs`, `foundry-api.mjs` and `dungeon-scene.mjs`) is the hash-pinned table of where each pack trap may go (`data/trap-placement.json`, written by `tools/gen-trap-placement.mjs`): a tag per trap (door, locked door, corridor, 2x2 pit, room, wall-adjacent, any, never), `siteSatisfies` for `selectTrap`'s site filter, `buildRoomSite`/`buildCorridorSite` for the callers in `dungeon-scene.mjs`, and `trapCellFor`, which turns a tag into the cell and footprint `populateSlotTrap` spawns on. A trap whose pack text no longer matches its pin is not placed.

#4140 adds the leaf `door-trap-triggers.mjs` (imports `trap-placement.mjs`'s `triggerOf` and `trap-combat.mjs`'s `fireTrapOnce`, `isPartyActor`, `whisperGMChat`; imported by `module.mjs` only, which calls `handleDoorTrapUpdate` from the `updateWall` hook and `handleDoorTrapChat` from `createChatMessage`; it imports no combat module). Each `data/trap-placement.json` entry gains a `trigger` (`open`, `outsideOpen`, `pickLock`, `walk`) under the same hash pin; `trap-placement.mjs` exports `TRAP_TRIGGERS` and `triggerOf`, door cells carry their wall id, and `populateSlotTrap` stamps a door trap's token with `trapDoorWallId`. `trap-combat.mjs` extracts the post-decision part of `handleTrapTokenMove` into `fireTrap` (and `fireTrapOnce`, which adds the once-only flag and the in-flight lock for the event triggers); `walkOverKinds` reports no walk-over for a linked trap whose trigger is not `walk`, while `classifyTrap`'s `automatable` keeps reading the hazard reactions only.

`stolen-items.mjs` (#1979; imports `iwr-adjustments.mjs`'s `gapSquares`, `treasure.mjs`'s `LOOTABLE_ITEM_TYPES`, `module-actor-folder.mjs` and `firearm-state.mjs`'s `handsHeldOf`; imported by `dungeon-combat.mjs`) is the Nalfeshnee's Claim Wealth: it reads the hand-set `lightOfAvarice` item flag, finds the glowing physical items on loot actors within the creature's own reach, moves them into the `stolenItems` flag record on the creature (its "extradimensional space"), and `releaseStolenItems` vomits the stored item data, unchanged, as a loot actor and token on its square. `dungeon-combat.mjs` calls the release from `handleStolenItemsOnDefeat` (registered in `module.mjs`) and from the module's own teleportation placements (an NPC teleport, Dimensional Ambush, `placeReturningToken`). `releaseSelected` (#2354) is the partial release: the chosen entries go into the demon's hand or onto the ground and the rest stay in the record. Its control is `regurgitate-hud.mjs` (imports `stolen-items.mjs`, `combat-leaves.mjs`'s `isModuleCombat` and `combat-leaves-2.mjs`'s `getAgentTurnState`/`setAgentTurnState`; `module.mjs` registers its GM-only `renderTokenHUD` button): a `DialogV2` list, the 1-action cost on the demon's own turn in a module combat, and the chat card. The AI never calls it.

`hazard-buffs.mjs` (#1966; imports `trap-combat.mjs`'s `classifyTrap`, `trap-mechanics.mjs`'s `footprintDistanceFeet` and `placement.mjs`; imported by `npc-prose-execute.mjs`, `dungeon-combat.mjs` and `module.mjs`) is the hazard side of Catchy Slogan: it finds the unfired Strike traps in an emanation, builds the pack's Effect: Catchy Slogan on a 6-second world-time clock, and sweeps expired ones on `updateWorldTime`, `updateCombat` and `deleteCombat` (hazards take no turns). Basic-save traps are skipped: their damage roll ignores actor modifiers.

`arcane-consumption-item.mjs` (#2334; imports `counteract.mjs`, `skill-challenge-mechanics.mjs`'s `simpleDcForLevel`, `npc-counteract-targets.mjs` and `combat-primitives.mjs`'s `footprintGapSquares`; imported by `npc-prose-abilities.mjs`, `npc-prose-execute.mjs` and `mundane-item-restore.mjs`) is the item half of Arcane Consumption: it finds the highest-level magical item on an adjacent loot token, computes the counteract numbers (the standard DC for the item's level, rank = half its level rounded up), builds the strip patch (`magical` removed, the originals and a restore time recorded in the `mundaneItem` flag) and runs the executor branch `runConsumeItem`. The offer carries `lootTokenId`/`itemRefId`, which `agent-candidates.mjs` projects through `NPC_SELF_TARGET_FIELDS`. `mundane-item-restore.mjs` (imported by `module.mjs`) writes the traits back exactly once on `updateWorldTime` (+6 s), a combat round change or `deleteCombat`, like `hazard-buffs.mjs`'s sweep. The 2d8 healing of both Arcane Consumption halves is applied on every outcome (rules as written).

`light-of-avarice.mjs`, `light-of-avarice-cast.mjs`, `light-of-avarice-conditions.mjs` and `light-of-avarice-retch.mjs` (#2353) are the Nalfeshnee's Light of Avarice. `light-of-avarice.mjs` is the leaf of rules (the numbers of the ability's text, `isHolding`/`isDemon`/`isGlowing`, the glow flag, the two effect sources; imports `stolen-items.mjs`, `treasure.mjs`, `condition-uuid.mjs` and `npc-prose-table.mjs`'s hash). `light-of-avarice-cast.mjs` (imports `combat-primitives.mjs`'s `footprintGapSquares` and `sameSideAs`; imported by `npc-prose-abilities.mjs` and `npc-prose-execute.mjs`) finds the items in range, chooses up to four, rolls each holder's Reflex save through the injected `rollSaveWithReactions` and writes the `lightOfAvarice` flag that Claim Wealth reads. `light-of-avarice-conditions.mjs` (imported by `module.mjs`) reconciles one module effect per (creature, glowing item) under a per-actor lock and sweeps the glow on `updateWorldTime`, a combat round change and `deleteCombat`. `light-of-avarice-retch.mjs` (imported by `dungeon-combat.mjs`, one candidate hook and one dispatch branch) is the AI's 1-action Retch with a Will DC 29 save. None of them imports `dungeon-combat.mjs`.

`offer-trace.mjs` (#3735, a leaf with no imports; imported by `ally-reaction-grants.mjs` and `agent-candidates.mjs`) writes one
`console.info` line per (gate, leader, troop) for every silent no-offer exit of the Dance, Puppets, Dance!
command, naming the values compared; it never posts to chat.

`trap-trace.mjs` (#3581, a leaf with no imports; imported by `trap-combat.mjs`) writes one
`console.info` line per stopped walk-over check and hazard, so a silent stop is named
live; it never posts to chat.
`trap-combat.mjs` also resolves a no-strike hazard whose action is a basic
save plus structured damage (#839): `trap-mechanics.mjs` parses it, and
`trap-combat.mjs` finds every creature in the hazard's area using
`pathfinding.mjs`'s wall-aware `hasLineOfSight`, so a wall blocks the effect
the same way it blocks movement.

`hazard-reactions.mjs` (#2311, pure; imports `npc-prose-table.mjs`'s `descriptionHash` and `trap-mechanics.mjs`'s `parseDamageTerms`; imported by `hazard-reaction-runtime.mjs` and `module.mjs`) is the reviewed table `data/hazard-reactions.json` of hazard reactions (Steam Jet, the three Topples, Spew Toxins, Toss), each pinned by hazard name, reaction name and `descriptionHash`, with the pure resolvers (degree save, better-of-two save, crash block, shelf chain). `hazard-reaction-runtime.mjs` (Foundry glue; imports `hazard-reactions.mjs`, `trap-combat.mjs`, `prose-zones.mjs`, `placement.mjs`, `dungeon-runner.mjs`, `dungeon-layout.mjs`, `stealth-detection.mjs` and, since #3186, `save-speaker-combatant.mjs`'s `findSceneTokenForSpeaker`, which finds an unlinked creature's token by `speaker.actor` and narrows several candidates by footprint; imported by `module.mjs`) fires them from `createChatMessage` (a failed skill check, an attack), `updateActor` (a hit that leaves the shelf standing) and `updateToken` (a creature entering the room), and registers hooks into `trap-combat.mjs` (`setHazardReactionHooks`) for the failed detection check, the trip wire and the disable attempt, so `trap-combat.mjs` never imports it.

#2268: `spell-uuid.mjs` (a leaf, imports nothing) holds the name-to-id map of the `pf2e.spells-srd` index that `loadSpellOutcomeSupport` (`npc-spell-outcome.mjs`, which imports it) builds at `ready`; `spellUuidFor` gives `npc-random-table.mjs`'s `parseSpellEffectEntry` (which imports it) the id-based uuid of a name-style link, the equivalents rows carry a whole-string `spellUuid` the loader validates, and `npc-initiative-spells.mjs`'s Calm constant is an id, so none of them relies on the slug-index fallback.

#2749: the Blood Drain trap (`areaSave`, an `entersRoom` reaction whose `resolve.save` is the routine save step's shape): `hazard-reactions.mjs` now imports `hazard-routine-save.mjs`'s `validateSaveStep` for it, and `hazard-reaction-runtime.mjs`'s `fireAreaSave` runs that step through `runSaveStep` over every creature token in the room (hidden or not), then `joinOrNote`; `hazard-routine-save.mjs` gains the `living` step field (it imports `npc-reactions-death.mjs`'s `isLivingActor`), so the routine row repeats the same save on the trap's initiative.

#4308 adds `hazard-start-combat.mjs` (imports `hazard-turn.mjs`'s `isComplexHazard` and `dungeon-runner.mjs`'s `getRunState`; imported by `hazard-reaction-runtime.mjs`, its production `startCombat` set from `module.mjs`, never `dungeon-combat.mjs`, #2388): when `joinOrNote` finds no combat, `startHazardCombat` starts a party-plus-hazard combat flagged `encounterId = hazard:<token id>` (once per hazard, never beside another combat, dungeon or held scratch scenes only, one start per scene at a time) and the hazard then joins it.

Clicking a puzzle or skill-challenge room-feature token (#822) reveals it
and then offers the attempt through `room-feature-check.mjs`'s
`promptRoomFeatureCheck` (Foundry-free, collaborators injected by
`module.mjs`), which opens `ui/puzzle-stage-dialog.mjs` or
`ui/skill-challenge-dialog.mjs` (mirroring #754's `ui/trap-disable-dialog.mjs`)
and runs the same `attemptPuzzleStageFor`/`attemptSkillChallengeFor` logic
(exported from `ui/dungeon-app.mjs`) that the tracker window's own forms use.
A non-GM player's attempt is relayed as `attemptPuzzleStage`/`attemptSkillChallenge` (widened like `attemptTrapDisable`, rolled and recorded on the GM client after `userMayAttemptRoomFeatureCheck` re-validation), never as a self-reported outcome.

The first time a puzzle, skill-challenge or narrative room's player-visible
description is shown (#1267), `room-description.mjs` posts one public chat
card and broadcasts a read-only popup over the module socket (the receiver
renders only the receiving client's own local `roomPlayerDescription`, never
message text); `dungeon-runner.mjs`'s `markDescriptionShown` makes that
exactly-once. A narrative room presents on first door entry
(`dungeon-scene.mjs`); a puzzle/challenge presents from
`runRoomFeatureAction`'s injected `presentDescription` dep. Every later
interaction shows the description only inside the interactor's own attempt
dialog.

**GM-less relay & permissions** (`dungeon-remote.mjs`,
`dungeon-permissions.mjs`, `player-choice.mjs`, `choice-prompts.mjs`,
`agent-seat.mjs`) —
every mutating dungeon-crawl action still only ever runs on a genuinely
GM-privileged client (a human GM, or a client logged in as the world's
"Agent" GM account). `dungeon-permissions.mjs` decides whether a client
should render interactive vs. read-only and whether a routed request
should be honored; `dungeon-remote.mjs` is the actual relay — a non-GM
host's client calls `requestDungeonAction(actionName, args)`, which
socket-emits a request that only a GM-privileged client picks up,
executes, and acks back. Nearly every mutating action in `dungeon-app.mjs`
already routes through this. `dungeon-follow.mjs` didn't, until #65 fixed
it today — see Party-follow below.

`agent-seat.mjs` (#1269) keeps the automated Agent user's screen clean
during a GM-less run. `isAgentSeat` is true only for the designated Agent
user (the `agentUserId` world setting; empty means the user named "Agent")
while a hosted run is active, and is evaluated at each call, never cached.
`installToastGate` (installed at `ready` by `module.mjs`) wraps
`ui.notifications.info/warn/error` so the seat's toasts are logged to the
console instead of shown; `seatDialog` is the one wrapper the dialog files
(`choice-prompts.mjs`, `encounter-forces-dialog.mjs`, `trait-picker.mjs`,
`creature-picker-dialog.mjs`, `room-description.mjs`) open every `DialogV2`
through, auto-resolving or skipping it on the seat. Off the seat it is
exactly the original call. It imports nothing from those files (no cycle).

`dialog-deadline.mjs` (#4376) is the import-free leaf behind every timed
player-facing prompt's countdown: one deadline per prompt (an epoch
millisecond), made once and used for both the timeout and the figure. The
reaction prompt registry (`player-reactions.mjs`), the item-destruction
dialog, `player-choice.mjs` / `choice-prompts.mjs` (the deadline travels on
`choice-request`) and the physical-dice relay (`roll-for-actor.mjs`, shared by
`roll-statistic-for-actor.mjs`; the deadline travels on the request and the
player's client shows a banner over Foundry's own roll dialog) import it. A
request from an older GM client has no deadline and shows no countdown.

**Party-follow** (`dungeon-follow.mjs`, `dungeon-follow-mechanics.mjs`,
`token-walk.mjs`) —
moves AI-controlled party members toward the leader's token between
fights. The pure half computes a single step of pathfinding-aware
movement; the glue half hooks `updateToken`/`updateWall` and, since #65,
falls back to the GM-less relay above when the client reacting to the
hook isn't itself GM-privileged but is the run's own host. Since #181,
each follower's own target is whoever is immediately ahead of it in the
run's `marchingOrder` (`dungeon-runner.mjs`'s `effectiveMarchingOrder`),
not always the leader directly — this chain-following is what lets
followers queue single-file through a corridor too narrow for more than
one of them to be near the leader at once. Since #610, a follower walks its
found path one cell per `move({action: "displace"})` write with the
`movementStepDelayMs` pause between hops, via `token-walk.mjs` — the leaf
module (shared with `dungeon-combat.mjs`, #479) that owns that hop-by-hop
write loop, so neither file imports the other.
Also since #610, each follower aims for its own slot on the leader's
reconstructed route (`extendTrail`/`findTrailMove` in
`dungeon-follow-mechanics.mjs`; a per-scene trail kept by
`dungeon-follow.mjs`) instead of the nearest free cell near the one ahead,
falling back to that chain-following whenever the trail can't place it.

**Run state & UI** (`dungeon-runner.mjs`, `dungeon-stairs.mjs`, `module.mjs`,
`scripts/ui/dungeon-app.mjs`, `scripts/ui/sound-preview-app.mjs`,
`scripts/ui/marching-order-app.mjs`, `scripts/ui/curse-panel-app.mjs`, `scripts/ui/ai-action-log-app.mjs`,
`scripts/ui/ai-action-log-view.mjs`, `scripts/ui/ai-action-log-core.mjs`,
`scripts/ui/ai-action-log-tab.mjs`, `scripts/ui/ai-action-detail.mjs`,
`ai-action-digest.mjs`, `scripts/ui/ai-decision-details.mjs`,
`ai-history-pages.mjs`, `ai-history-journals.mjs`, `module-actor-folder.mjs`,
`world-macros.mjs`, `game-clock.mjs`) — `dungeon-runner.mjs`
reads/writes the `dungeonRuns` world setting (the durable record of an
in-progress run); `module.mjs` is the Foundry module's own entry point
(hook registration, `game.modules.get(...).api` surface); `dungeon-app.mjs`
is the player/GM-facing `Application` that renders the tracker and
dispatches every user action either directly (GM) or through the relay
(non-GM host); `world-macros.mjs` (split out of `module.mjs` in #96) owns
`MACRO_DEFS` and `ensureWorldMacros()`, creating/renaming this module's
world macros in place by matching on their own `flags.<MODULE_ID>.generated`
marker rather than by (renameable) name — small and isolated enough from
the rest of `module.mjs`'s heavy import graph to carry real unit test
coverage despite touching `game.macros`/`Macro`.

`dungeon-levels.mjs` and `dungeon-stairs.mjs` (#95) add multi-level dungeons. Each
level is an ordinary per-scene run in `dungeonRuns`; an optional `levels` link
block (`levelIndex`, `levelCount`, `parentSceneId`, `childSceneId`,
`originSceneId`, `goalResolved`, the captured `partyLevel`, `roomCount`) ties
them together, and a run with no block is a single-level run, unchanged.
`dungeon-levels.mjs` is pure (offset, `runPartyLevel`, stairs eligibility, the
link block and chain walk, `levelLabel`). Every difficulty derivation reads
`levelAdjustedPartyLevel` (`dungeon-scene.mjs`: the party level captured when
that level was built plus its index); XP stays on the real party level, and a
ratchet test pins every remaining direct `partyLevel()` read. A non-final
level's goal sets `levels.goalResolved` (win or lose) instead of completing the
run, which unlocks its down-stairs. The transition path: a click on a stairs
Tile (`flags.<MODULE_ID>.dungeonStairs`, a canvas control in `module.mjs`; a
non-GM relays the widened `useStairs` action) -> `dungeon-stairs.mjs`'s
`useStairs` -> `startDungeonRun({ level })` the first time (lazy, one build
behind an in-flight guard, linked with `setChildScene`), or the existing child
scene afterwards -> `placePartyNearCell` and `activateScene`. Abandon and
`resetDungeon` call `dungeon-scene.mjs`'s `teardownDungeonChain`, which walks
the links to delete every level scene and return the party to the origin scene.

`game-clock.mjs` (#785) owns the time math for advancing `game.time`: corridor
feet to minutes at the party's slowest land speed, and the per-room-kind
resolution cost registry (the `roomKindTimeCosts` world setting, tuned only
through `module.api.setRoomKindTimeCost`). It is consumed by
`dungeon-scene.mjs` (door-open corridor travel, safe_rest), `dungeon-app.mjs`
(`resolveCurrentRoom`), and `module.mjs`.

`ui/sound-preview-app.mjs` (#600) is the GM-only settings-menu form, registered
by `module.mjs`, that lists every sound from `dungeon-sound.mjs` and plays it
locally (never broadcast) through `audio.mjs`. #3941 adds the leaf `sound-names.mjs` (no imports; `sampleDisplayName` and `displayNames`): the window and the Library show a readable name (`Fake Door Creak #12`) with the decoded path as a tooltip and the folder as a muted hint on same-name rows, and the Library search matches the readable name, the raw name and the path; the raw path stays in every data attribute and in the exported overrides. #3857 adds the leaf `sound-duration.mjs` (no imports): the window fills each sample's length (`m:ss`) after render from file metadata only, with a per-window cache, a 5 s timeout and at most 6 loads at once. #3920 adds the Library tab: `sound-marks.mjs` (`derivedMarks` and `REAL_TABLES`, moved out of `tools/lib/sound-derived.mjs`, which re-exports them so the sound-index tool and the window share one implementation) and `ui/sound-library.mjs` (`buildLibrary` browses the allowed pack roots through the window's `browseFn` with a depth limit, per-pack cap, browse cap and concurrency limit; `filterLibrary` groups, filters and marks the rows (#4185: it returns one tab per scanned pack with its match count and draws only the active pack, which `ui/sound-preview-app.mjs` holds for the window's lifetime as `#libraryPack`); it imports `sound-slots.mjs`, `sound-marks.mjs` and `sound-tags.mjs`), both used by `ui/sound-preview-app.mjs`; its row is the template partial `templates/partials/sound-sample-row.hbs`. #3922 adds `sound-layers.mjs` (imports `sound-slots.mjs` and `audio.mjs`; the `soundLayers` world setting, `validateLayers`, `playLayers`), imported by `dungeon-sound.mjs` (`playSlot` plays a slot's layers after its base sound on both of its paths) and `ui/sound-preview-app.mjs` (the Layers section and the Library's "Add as layer"); `sound-marks.mjs` marks a layered file `slot (layer N)` for both the window and the index tool. #4195 gives that leaf `MAX_POOL_SOUND_SECONDS` (4, since #4506; still no imports) and a "long" marker on the length element; `sound-slots.mjs` gains `isMissSlot` and a rule that a miss slot lists a file of a hit-shared folder only under a whoosh/swoosh/swipe name, and `sound-pack-maps.mjs` (`expandSoundMap`) drops a path found on both a hit and a miss slot from the miss slot. `tools/lib/audio-duration.mjs` (Node only, no imports) reads Ogg/WAV lengths from the headers for the CI check of the bundled default pools (`tests/sound-pool-durations.test.mjs`) and for the local `tools/audit-sound-durations.mjs` (with `tools/lib/sound-duration-audit.mjs`; imports `sound-duration.mjs`, `sound-slots.mjs`, `sound-pack-maps.mjs`; writes no file).

`curse-panel.mjs` (#1209, pure; imports `curse.mjs`) collects every active curse on the scene's tokens and the party into panel rows, and `ui/curse-panel-app.mjs` (imported by `module.mjs`) is the GM-only window over it -- opened from a scene-control tool like the marching-order window, with a Remove button that calls `curse.mjs`'s `removeCurse` and live refresh hooks.
`ui/marching-order-app.mjs` (#852) is the standalone marching-order window,
opened from a scene-control button registered in `module.mjs` and re-rendered
by `module.mjs`'s `dungeonRuns` setting hook; it reads order via
`dungeon-runner.mjs`, writes it directly (GM) or through `dungeon-remote.mjs`'s
`setMarchingOrder` relay, and uses `dungeon-permissions.mjs` so only the GM, the
run host and party-character owners get controls (everyone else sees a read-only
list); `setMarchingOrder` is a widened relay action whose payload is re-validated
as a pure permutation in `dungeon-runner.mjs`.

`ui/ai-action-log-app.mjs` (#950) is the AI Action Log window: every AI action
recorded in the viewed combat's `agentLog` flag (written by `dungeon-combat.mjs`'s
`recordAgentAction`, #925), with combatant/round filters, auto-scroll and
click-to-pan. Its view logic lives in `ui/ai-action-log-core.mjs`'s
`AiActionLogViewMixin` (#1004), shared by the window and the always-available
"AI Log" sidebar tab (`ui/ai-action-log-tab.mjs`, registered in `module.mjs`'s
`init` hook; `refreshAiActionLogViews` re-renders the tab only while active).
The core imports nothing but its pure sibling `ui/ai-action-log-view.mjs`
(`buildAiLogView`), whose `visibleRecords` helper is the one rule for what a
viewer sees -- GM-only rows (`visibility: "gm"`) and the rationale/GM
note/fallback tag are dropped for non-GMs. `module.mjs` registers its scene-control tool (every user), the
`api.openAiActionLog` entry point, the chat-card link binding and the
`updateCombat`/`createCombat`/`deleteCombat`/`canvasReady` refresh hooks;
`world-macros.mjs` carries its "AI Action Log" macro.

The window alone also has a Current | History toggle (#1013): History lists the
current run's archived encounters (`ai-history-store.mjs`, keyed by
`historyIdForScene`, which takes `dungeon-runner.mjs`'s `getRunState` as an
injected dependency) and feeds one encounter's stored records through the same
`buildAiLogView`. Live combat refreshes reach it through
`AiActionLogApp#onLiveChange` (Current only); a `createJournalEntryPage` hook in
`module.mjs` calls `refreshAiActionLogHistory` so a freshly archived page
appears in the select without moving the selection.

`ui/ai-action-detail.mjs` (#951) puts the same log where the table already
looks: a click-to-expand "last: ..." line under each AI combatant's Combat
Tracker row (`renderCombatTracker`) and a tooltip beside a hovered AI token
(`hoverToken`, repositioned on `canvasPan`/`refreshToken`); #1006 adds a
collapsible "AI actions" section to the right-click Token HUD
(`renderTokenHUD`, refreshed on `updateCombat` agentLog changes). It builds all
from the pure `ai-action-digest.mjs` (`buildCombatantDigest`,
`renderDigestRowHtml`), which filters through `ui/ai-action-log-view.mjs`'s
`visibleRecords`, so the window, the tracker and the tooltip can never
disagree about what a non-GM may see; HTML escaping comes from
`agent-action-display.mjs`. `module.mjs` calls `registerAiActionDetail()` at
load; `styles/ai-action-detail.css` is listed in `module.json`.

`ui/ai-decision-details.mjs` (#952) is the pure, import-free leaf behind the
GM-only "Details" disclosure on all three AI surfaces: `dungeon-combat.mjs`
stores its `buildDecisionAlternatives` output (the candidates offered, chosen
one marked, capped at 12) plus the decision-service `meta` (provider,
model/tier, latency, usage/cost) and the heuristic `fallbackReason` on each
`agentLog` record, and `agent-action-display.mjs` (chat card, wrapped
`data-visibility="gm"`), `ui/ai-action-log-view.mjs` (window) and
`ai-action-digest.mjs` (tracker rows) render it through `buildDecisionDetails`
+ `renderDecisionDetailsHtml`. `visibleRecords` never copies those fields
for a non-GM. (#1009) The same Details block also carries a "Candidate stage"
section (vocabulary summary, picks accepted/dropped with reasons, latency,
tokens/cost) from `candidateStage`, recorded on the turn's first action by
`runAgentDecisionLoop` from `/v1/combat-candidates`' `meta`.

`module-actor-folder.mjs` (#1650) files every world actor the module creates in
one flagged "Dungeon Crawl" Actors folder and sweeps the unused ones. It imports
nothing from the module; `foundry-api.mjs` (spawned monsters, built summons,
cover items), `dungeon-scene.mjs` (room-feature props) and `dungeon-combat.mjs`
(corpse loot actors) wrap their `Actor.createDocuments` data in
`withActorFolder`, which finds or creates the folder (GM clients only, one
in-flight creation shared, a failure leaves the actor unfiled). `module.mjs`
registers `registerModuleActorSweep` on `ready`: on the active GM it deletes
actors left in the folder unless a token on any scene references them, they are
party members, are `character` type, or a non-GM user explicitly owns them
(`ownership.default` is ignored, so orphaned corpse loot is swept).

`ai-history-journals.mjs` and `ai-history-pages.mjs` (#953) keep the AI action
log past the end of its combat. `dungeon-combat.mjs`'s `resolveCombat` calls
`archiveCombatAiLog` before deleting the Combat; it gets the run's
`aiHistoryId` from `dungeon-runner.mjs`'s `ensureAiHistoryId` (persisted in the
run state on first use) and hands the records to
`ai-history-journals.mjs`'s `archiveAiLogToJournals`. That adds one page per
combat to two per-run Journal Entries, which are found by flag rather than by
name: a public journal (default ownership OBSERVER) and a GM journal (default
ownership NONE). The pure `ai-history-pages.mjs` builds the page HTML. The
public page goes through `visibleRecords(records, false)`; the GM page adds
`buildDecisionDetails`/`renderDecisionDetailsHtml`. `dungeon-runner.mjs`'s
`abandonRun` calls `deleteRunJournals`, so an abandoned or reset run's journals
are deleted with it. A completed run keeps its journals. Each page also stores
the structured `records` (plus `names`, `label`, `round`, `recordedAt`,
`truncated`; capped at 400 records / 200 kB) in its `aiHistory` flag --
`visibleRecords(records, false)` for the public page, everything for the GM page
-- which `ai-history-store.mjs` reads back for the window's History mode (#1013).
`ai-history-journals.mjs` therefore imports `ui/ai-action-log-view.mjs`.

#1014 adds a Download control to History mode (and `api.downloadAiHistory`).
The pure `ai-history-export.mjs` builds Markdown/JSON from loaded encounters,
reusing `visibleRecords`/`buildAiLogView` (`ui/ai-action-log-view.mjs`) and
`buildDecisionDetails` (`ui/ai-decision-details.mjs`) so redaction and wording
have one source. The Foundry-side `ai-history-download.mjs` collects encounters
through `ai-history-store.mjs`, saves the file and notifies; it is imported by
`ui/ai-action-log-app.mjs` and `module.mjs`.

#1150 adds a Run select above History's encounter select: `ai-history-store.mjs`'s
`listArchivedRuns` groups the flagged journals by `historyId` (importing the
journal-name constants/inverse from `ai-history-pages.mjs` and `createdTime`
from `ai-history-journals.mjs`), the window's `setRun` picks the viewed run, and
Download follows it. `module.mjs`'s `createJournalEntry`/`deleteJournalEntry`
hooks call `refreshAiActionLogRuns` to refresh the select.

#1152 adds Download Markdown/JSON entries to every AI-history journal sheet's
header controls: `ai-history-journal-controls.mjs` (imported by `module.mjs`)
builds them from the sheet's document flag, using `dungeonNameFromJournalName`
(`ai-history-pages.mjs`), `listArchivedEncounters` (`ai-history-store.mjs`) and
`downloadAiHistory` (`ai-history-download.mjs`); the audience follows the
current user's role and the last-used format is a hidden client setting.

#2120 adds `sound-slots.mjs` (pure, zero imports; imported by `dungeon-sound.mjs`, `ui/sound-preview-app.mjs` and `dungeon-combat.mjs`): the slot table (the 14 strike, door and death slots, `spellHit`/`spellMiss`, per-damage-type spell slots and `heal`), the default pools (today's bundled sounds), the candidate folder shortlist (names only; no pack audio is in the repo), override validation (allowed module-path prefixes and audio extensions only, no `..`) and the async slot resolver with its definite-answers-only existence cache. `dungeon-sound.mjs` routes every `play*Sound` through it, reading the GM-only `soundOverrides` world setting; the preview window audits shortlisted folders (browsed by name) and builds override pools. The installed PSFX and Game Audio Bundle packs are only recommended in `module.json`, never required.

#2234 adds the `trapTrigger` slot (bundled `door-lock.ogg` fallback, five Game Audio Bundle folders) and `playTrapTriggerSound` in `dungeon-sound.mjs`, and one new import edge: `trap-combat.mjs` imports `dungeon-sound.mjs`. `handleTrapTokenMove` and the critical-failure branch of `attemptTrapDisableForScene` request the sound through the injectable dep `playTrapSound`, right after the `trapTriggered` flag is set and before the announcement and the damage (a disabled or already-triggered trap is silent).

#1932 adds `npc-suspended-effects.mjs`: the first half is pure (which of a creature's items fall in Death
Gasp's bleed, death, disease, Paralyzed, poison and sleep categories, the snapshot, and the paused-duration
recreate source); the second half touches the actor (the `suspendedEffects` flag keyed by the Death Gasp effect's
id, removal on entry, `restoreSuspended`, and the load-time `sweepStaleSuspended`). `npc-timed-self-state.mjs`
imports its category list to validate the entries' `suspends` field; `dungeon-combat.mjs` calls it after Death
Gasp's effect is created and from `settleTimedSelfState`, and `module.mjs` runs the sweep beside #1556's.

#1860 adds `feint-off-guard-effect.mjs` (pure, zero imports; imported only by `dungeon-combat.mjs`): Scout's Charge's Feint (and Distracting Spellstrike's, which reuses that step) applies Off-Guard as the Feint rules text gives it -- a timed effect with one `ac` FlatModifier predicated on the Feinting creature's melee attacks -- instead of the Off-Guard condition. The `skillCheck` executor creates it through `applyFeintOffGuard`, and the `strike` executor and `executeSpellstrike` end the plain-success one through `endFeintOffGuard` after the Strike.

#1878 adds `cover-fire.mjs` (pure, zero imports; imported only by `dungeon-combat.mjs`): the Gunslinger Cover Fire feat's duck decision row (`COVER_FIRE_DUCK_DEF`, run through `resolveReactions` by `askCoverFireDuck` but free of the reaction economy, every fallback declines), the target's AC and ranged-penalty effect sources, the Gunslinger's +1 modifier and the once-per-round actor flag (`coverFireSpent`), used by `computeGunslingerVocabularyEntries` and the `coverFire` branch of `executeGunslingerFeat`.

#1880 adds `leap-move.mjs` (pure, zero imports; imported only by `dungeon-combat.mjs`): the Leap's numbers (`leapReachFeet`: 10 ft from Speed 15, 15 ft from Speed 30, none below 15; `leapDistanceFeet`: PF2e's diagonal counting) and `pickLeapCell`, which chooses the legal cell farthest from, or nearest to, a creature. `dungeon-combat.mjs`'s `planLeapMove` / `walkLeapMove` supply the legal cells (walls, occupancy, forbidden zones) and the scripted placement for Hit the Dirt! (`executeAcBonusReaction`) and Nightwave Springing Reload (`executeGunslingerFeat`).

#1613 adds `npc-save-overrides-table.mjs` (imported by `npc-ability-overrides.mjs`, whose `findNpcAbilityOverride` consults it after the in-file table; loaded from `module.mjs` at `ready`): the validator, loader and matcher for `data/npc-save-overrides.json`, a table of save-ability outcomes (degrees, shape, target filter, immunity, recharge) pinned to each item's text by `descriptionHash` and carrying the owner's approval comment. It imports `npc-prose-table.mjs` for the hash and `npc-ability-parse.mjs` for the condition list, so `npc-ability-parse` -> `npc-ability-overrides` -> `npc-save-overrides-table` -> `npc-prose-table` -> `npc-self-parse` -> `npc-ability-parse` is a further import cycle (see "Three intentional circular imports"); `npc-self-parse.mjs` builds its condition set lazily so it loads in either order.

#1888 adds no file; it adds one import edge, `npc-reaction-overrides.mjs` -> `npc-prose-table.mjs`
(`descriptionHash`), so a reviewed override element may pin the item's text by hash (the two Trip Up
elements: two hazards share that item name). The edge closes no cycle (`npc-prose-table.mjs` reaches
neither the override nor the trigger table). `dungeon-combat.mjs` gains `executeSaveEffectWithDamageReaction`
(Trip Up's Reflex save with damage and Off-Guard / Prone by degree), the `critFail` gate in
`collectOtherTriggeredOptions`, and `resolveAuraEntryReactions`, which both Stride-end seams call beside
`resolveDarknessAfterWalk` (the aura half of Trip Up, resolved after the walk).

#1719 adds a GM-only "Generate encounter" control to every journal sheet's header
controls: `journal-encounter.mjs` (imported by `module.mjs`) sends the entry text to the
agent service (`fetchEncounterSuggestion` in `agent-service-client.mjs`, route
`/v1/encounter-suggestion` served by `tools/agent-service/encounter-suggestion.mjs`), maps the
answer with the pure `mapSuggestion` (known traits, `environments.mjs` list) and opens the
Generate Encounter builder pre-filled (`generateEncounter({ prefill })`, loaded lazily).

#1733 adds the optional `Encounter:` block: the pure `journal-encounter-block.mjs` reads the entry's lines (HTML or markdown), parses the closed key list (Traits, Exclude, Environment, Boss, Difficulty, Creatures, Loot, Pay NPC gear), validates parameters through `journal-suggestion-map.mjs`'s `mapSuggestion` (moved out of `journal-encounter.mjs` so the two do not import each other) and resolves creatures and items by exact name through an injected `api`; `journal-encounter.mjs` merges it over the service's suggestion (the service is skipped when the block sets every parameter) and passes pinned creatures and loot on, which `encounter-forces-dialog.mjs`'s `prefillInitialState` and `prefillFirstForce` put on the first force and in the Loot section.

#2406/#2407 add `Force: <name>` sections and `(ally)`/`(hostile)` creature tags: the pure `journal-encounter-forces.mjs` (one importer, `journal-encounter.mjs`; it imports `journal-encounter-block.mjs` and `encounter-pins.mjs`) splits the block into the top block and sections, parses a section's keys through `parseEncounterBlock`'s optional key table, strips each creature's tag before `parseCountedName`, sends a creature whose tag differs from its force to the one shared auto "Allies" or "Hostiles" force, and resolves each force's creatures through the injected `resolveCreatures` (so the pin cap is per force). `journal-encounter.mjs` passes the result on as `prefill.forces`; `encounter-forces-dialog.mjs`'s `prefillForces` (force 1 through `prefillFirstForce`, the rest through `prefillExtraForces` and `defaultForce`) starts the builder with them. The builder has no force limit, so none is checked.

`iwr-adjustments.mjs` (#1052, pure; imports no combat module) is the registry of temporary
IWR adjustments (resistance reduction, Hardness reduction, immunity ignore, weakness add, weaker-of)
derived at damage time from living aura bearers' passive items (Erosion Aura) plus timed
entries in a combat flag; #3726 adds the per-use kind `weakerOf` (a creature with both a resistance and an immunity to a listed physical type loses the immunity for that call, matched like pf2e's `IWR#test`; sent only in the one-shot `pf2edcIwr` key, never derived from a combat). `reaction-intercept.mjs`'s `applyDamage` wrapper runs every call to
the system's `applyDamage` through one synchronous adjust-call-restore window: the target's
prepared IWR arrays are adjusted in place, the original is called (it reads them before its
first `await`), and they are restored immediately, so the adjusted values never leak.
`strike-equipment-riders.mjs` reads the Hardness part through the same registry.

**Spell-derived summons and mounts** (#1069): `npc-summon-parse.mjs` also
recognizes the graveknight's Phantom Mount as a `derivedMount` summon (a
closed three-sentence structure; any other wording disables it), and the
pure `summon-derive.mjs` computes the steed's statistics from the summoner's
own (AC and saves 4 lower, one-third HP, Speeds by the heightened rank = half
the summoner's level). `dungeon-combat.mjs`'s `applyMountSummon` spawns a
stock steed through `npc-summon.mjs` and overwrites it with the derived
values; `mount.mjs` (Foundry glue) then models the ride -- the rider's token
is enlarged to the mount's footprint and given the mount's Speed (a
module-tagged `BaseSpeed` effect), so every existing movement executor works
unchanged, while the mount token follows it through an `updateToken` hook; the
rider's own mount is excluded from its occupancy checks. `mount.mjs` also
dismounts the rider (destruction, deleted token, prone/unconscious, combat
end) and records the one-hour lockout; `dungeon-combat.mjs` calls it from
the existing summon removal, lifetime-sweep and combat-end cleanup (the
dependency points one way: `dungeon-combat.mjs` -> `mount.mjs`).

Allies who hear and understand a command (#1772): `hear-and-understand.mjs`
is a pure, import-free module holding the filter (`hearsAndUnderstands`:
range, not Deafened, user not silenced, a shared language; telepathy needs
only range), the telepathy-range parser, the ogre and evil checks, the
restricted-Quickened effect source and `bestMoveMode`. `npc-hear-command-parse.mjs`
recognizes the two reviewed items (Bellowing Command, Tactician of Cocytus) by
name plus verified text, and `npc-self-parse.mjs` imports it so
`parseSelfAbility` yields the `hearCommandQuickened` and `telepathicStride`
families. `dungeon-combat.mjs` imports `hear-and-understand.mjs`: it resolves
the affected allies (`resolveHearCommandTargets`), offers one `npcSelf` entry
per ability, puts the restricted-Quickened effect on each ogre ally and seeds
that ally's next turn with a restricted extra action
(`seedRestrictedExtraActions`), and calls `strideByPosture` for each allied
evil creature for Tactician's free Stride. Dependencies point one way:
`dungeon-combat.mjs` -> `npc-self-parse.mjs` -> `npc-hear-command-parse.mjs`,
and `dungeon-combat.mjs` -> `hear-and-understand.mjs`.


## Two-module layout and release flow (#1992)

The repo ships two Foundry modules. The code module (`module.json` at the
root) holds `scripts/`, `data/`, `lang/`, `templates/`, `styles/` and the small
assets (about 40 MB). The art module `pf2e-dungeon-crawl-art`
(`modules/art/module.json`, own `version`) holds `assets/creature-art/` and the
compiled `packs/generated-creature-art/`; the code module lists it in
`relationships.requires`. `.github/workflows/release.yml` runs on every push to
`main`: the `art` job releases `art-v<version>` if that tag is absent, then the
`code` job (`needs: art`) releases `v<version>` if absent; both zip through
`tools/package-module.mjs`. A code update therefore downloads about 45 MB
rather than the art. If the art module is missing or inactive, creature art
falls back to the system's art with one GM warning.

## Dependency graph

Generated by `node tools/generate-architecture-graph.mjs` (also `npm run
architecture:graph`) from the actual current `import` statements under
`scripts/` and `tools/agent-service/`. The block between the
`generated:architecture-graph` markers is generated: a PR never edits it. The
`generated-docs` workflow (`.github/workflows/generated-docs.yml`) rewrites it
(`node tools/generate-architecture-graph.mjs --write`) after every push to
`main`; see "Keeping this current".

<!-- generated:architecture-graph:start -->
```mermaid
graph LR
  subgraph "Hosted agent service (combat AI + flavor customization)"
    scripts_agent_model_status_mjs["agent-model-status.mjs"]
    scripts_agent_service_client_mjs["agent-service-client.mjs"]
    scripts_dungeon_customization_fulfillment_mjs["dungeon-customization-fulfillment.mjs"]
    scripts_journal_encounter_block_mjs["journal-encounter-block.mjs"]
    scripts_journal_encounter_forces_mjs["journal-encounter-forces.mjs"]
    scripts_journal_encounter_mjs["journal-encounter.mjs"]
    scripts_journal_suggestion_map_mjs["journal-suggestion-map.mjs"]
    tools_agent_service_candidate_generator_mjs["agent-service/candidate-generator.mjs"]
    tools_agent_service_customization_generator_mjs["agent-service/customization-generator.mjs"]
    tools_agent_service_encounter_suggestion_mjs["agent-service/encounter-suggestion.mjs"]
    tools_agent_service_entrypoint_mjs["agent-service/entrypoint.mjs"]
    tools_agent_service_env_mjs["agent-service/env.mjs"]
    tools_agent_service_model_verify_mjs["agent-service/model-verify.mjs"]
    tools_agent_service_node_fetch_mjs["agent-service/node-fetch.mjs"]
    tools_agent_service_providers_decision_meta_mjs["agent-service/providers/decision-meta.mjs"]
    tools_agent_service_providers_index_mjs["agent-service/providers/index.mjs"]
    tools_agent_service_providers_laya_mjs["agent-service/providers/laya.mjs"]
    tools_agent_service_providers_litellm_mjs["agent-service/providers/litellm.mjs"]
    tools_agent_service_providers_openrouter_decisions_mjs["agent-service/providers/openrouter-decisions.mjs"]
    tools_agent_service_request_log_mjs["agent-service/request-log.mjs"]
    tools_agent_service_server_mjs["agent-service/server.mjs"]
    tools_agent_service_tier_selection_mjs["agent-service/tier-selection.mjs"]
    tools_agent_service_validate_decision_model_mjs["agent-service/validate-decision-model.mjs"]
  end
  subgraph "GM-less relay & permissions"
    scripts_agent_seat_mjs["agent-seat.mjs"]
    scripts_choice_prompts_mjs["choice-prompts.mjs"]
    scripts_dialog_deadline_mjs["dialog-deadline.mjs"]
    scripts_dungeon_permissions_mjs["dungeon-permissions.mjs"]
    scripts_dungeon_remote_mjs["dungeon-remote.mjs"]
    scripts_flag_write_mjs["flag-write.mjs"]
    scripts_flat_check_probe_mjs["flat-check-probe.mjs"]
    scripts_player_choice_mjs["player-choice.mjs"]
    scripts_roll_for_actor_mjs["roll-for-actor.mjs"]
    scripts_roll_statistic_for_actor_mjs["roll-statistic-for-actor.mjs"]
    scripts_start_combat_entry_mjs["start-combat-entry.mjs"]
  end
  subgraph "Party-follow"
    scripts_dungeon_follow_mechanics_mjs["dungeon-follow-mechanics.mjs"]
    scripts_dungeon_follow_mjs["dungeon-follow.mjs"]
    scripts_token_walk_mjs["token-walk.mjs"]
  end
  subgraph "Combat automation (in-module heuristic)"
    scripts_ability_memory_mjs["ability-memory.mjs"]
    scripts_action_restriction_install_mjs["action-restriction-install.mjs"]
    scripts_action_restriction_mjs["action-restriction.mjs"]
    scripts_action_tracker_log_mjs["action-tracker-log.mjs"]
    scripts_affliction_clock_mjs["affliction-clock.mjs"]
    scripts_affliction_halt_mjs["affliction-halt.mjs"]
    scripts_afflictions_mjs["afflictions.mjs"]
    scripts_agent_action_display_mjs["agent-action-display.mjs"]
    scripts_agent_candidates_mjs["agent-candidates.mjs"]
    scripts_agent_feature_state_mjs["agent-feature-state.mjs"]
    scripts_air_counter_mjs["air-counter.mjs"]
    scripts_ally_event_targets_mjs["ally-event-targets.mjs"]
    scripts_ally_move_reactions_mjs["ally-move-reactions.mjs"]
    scripts_ally_reaction_grants_mjs["ally-reaction-grants.mjs"]
    scripts_antagonize_mjs["antagonize.mjs"]
    scripts_arcane_cascade_type_mjs["arcane-cascade-type.mjs"]
    scripts_arcane_consumption_item_mjs["arcane-consumption-item.mjs"]
    scripts_arcane_shroud_mjs["arcane-shroud.mjs"]
    scripts_area_damage_once_mjs["area-damage-once.mjs"]
    scripts_area_damage_option_mjs["area-damage-option.mjs"]
    scripts_area_effect_option_mjs["area-effect-option.mjs"]
    scripts_area_geometry_note_mjs["area-geometry-note.mjs"]
    scripts_area_inclusion_mjs["area-inclusion.mjs"]
    scripts_area_move_mjs["area-move.mjs"]
    scripts_attach_record_mjs["attach-record.mjs"]
    scripts_attach_rider_mjs["attach-rider.mjs"]
    scripts_aura_heal_mjs["aura-heal.mjs"]
    scripts_aura_linked_save_mjs["aura-linked-save.mjs"]
    scripts_aura_overlay_mjs["aura-overlay.mjs"]
    scripts_aura_source_mjs["aura-source.mjs"]
    scripts_barrier_shield_mjs["barrier-shield.mjs"]
    scripts_basic_save_reactions_mjs["basic-save-reactions.mjs"]
    scripts_battle_form_spells_mjs["battle-form-spells.mjs"]
    scripts_battle_form_mjs["battle-form.mjs"]
    scripts_battle_medicine_mjs["battle-medicine.mjs"]
    scripts_blast_attack_parity_mjs["blast-attack-parity.mjs"]
    scripts_blast_reactions_mjs["blast-reactions.mjs"]
    scripts_bleed_lock_mjs["bleed-lock.mjs"]
    scripts_blindheim_light_mjs["blindheim-light.mjs"]
    scripts_blood_drinkers_mjs["blood-drinkers.mjs"]
    scripts_blood_engorged_mjs["blood-engorged.mjs"]
    scripts_blood_target_mjs["blood-target.mjs"]
    scripts_bond_lifecycle_mjs["bond-lifecycle.mjs"]
    scripts_bond_mjs["bond.mjs"]
    scripts_bore_into_brain_mjs["bore-into-brain.mjs"]
    scripts_brand_of_impenitent_mjs["brand-of-impenitent.mjs"]
    scripts_breath_hooks_mjs["breath-hooks.mjs"]
    scripts_breath_math_mjs["breath-math.mjs"]
    scripts_breath_multi_damage_mjs["breath-multi-damage.mjs"]
    scripts_burst_frequency_mjs["burst-frequency.mjs"]
    scripts_burst_riders_mjs["burst-riders.mjs"]
    scripts_called_shot_mjs["called-shot.mjs"]
    scripts_carry_landing_mjs["carry-landing.mjs"]
    scripts_cast_debuff_degree_route_mjs["cast-debuff-degree-route.mjs"]
    scripts_cast_derived_choices_mjs["cast-derived-choices.mjs"]
    scripts_cat_fall_mjs["cat-fall.mjs"]
    scripts_change_characters_logic_mjs["change-characters-logic.mjs"]
    scripts_change_characters_mjs["change-characters.mjs"]
    scripts_chant_rider_mjs["chant-rider.mjs"]
    scripts_chaotic_spell_mjs["chaotic-spell.mjs"]
    scripts_character_reaction_feats_mjs["character-reaction-feats.mjs"]
    scripts_character_reaction_overrides_mjs["character-reaction-overrides.mjs"]
    scripts_check_roll_install_mjs["check-roll-install.mjs"]
    scripts_check_roll_intercept_mjs["check-roll-intercept.mjs"]
    scripts_choice_resolvers_mjs["choice-resolvers.mjs"]
    scripts_clear_as_air_feat_mjs["clear-as-air-feat.mjs"]
    scripts_clear_as_air_mjs["clear-as-air.mjs"]
    scripts_clear_flag_mjs["clear-flag.mjs"]
    scripts_cloak_of_high_tide_mjs["cloak-of-high-tide.mjs"]
    scripts_combat_ability_reactions_mjs["combat-ability-reactions.mjs"]
    scripts_combat_agent_loop_mjs["combat-agent-loop.mjs"]
    scripts_combat_agent_turn_mjs["combat-agent-turn.mjs"]
    scripts_combat_base_reactions_mjs["combat-base-reactions.mjs"]
    scripts_combat_condition_reads_mjs["combat-condition-reads.mjs"]
    scripts_combat_death_and_movement_mjs["combat-death-and-movement.mjs"]
    scripts_combat_glide_mjs["combat-glide.mjs"]
    scripts_combat_leaves_2_mjs["combat-leaves-2.mjs"]
    scripts_combat_leaves_3_mjs["combat-leaves-3.mjs"]
    scripts_combat_leaves_4_mjs["combat-leaves-4.mjs"]
    scripts_combat_leaves_mjs["combat-leaves.mjs"]
    scripts_combat_npc_abilities_mjs["combat-npc-abilities.mjs"]
    scripts_combat_primitives_mjs["combat-primitives.mjs"]
    scripts_combat_rewards_mjs["combat-rewards.mjs"]
    scripts_combat_scoped_effect_mjs["combat-scoped-effect.mjs"]
    scripts_combat_seams_mjs["combat-seams.mjs"]
    scripts_combat_self_and_casts_mjs["combat-self-and-casts.mjs"]
    scripts_combat_spell_executors_mjs["combat-spell-executors.mjs"]
    scripts_combat_state_mjs["combat-state.mjs"]
    scripts_combat_strike_executors_mjs["combat-strike-executors.mjs"]
    scripts_combat_strike_reactions_mjs["combat-strike-reactions.mjs"]
    scripts_combat_three_ranged_strikes_mjs["combat-three-ranged-strikes.mjs"]
    scripts_combatant_flag_guard_mjs["combatant-flag-guard.mjs"]
    scripts_combatant_leave_mjs["combatant-leave.mjs"]
    scripts_combatant_transform_mjs["combatant-transform.mjs"]
    scripts_combatant_write_relay_mjs["combatant-write-relay.mjs"]
    scripts_command_companion_mjs["command-companion.mjs"]
    scripts_condition_timers_mjs["condition-timers.mjs"]
    scripts_condition_uuid_mjs["condition-uuid.mjs"]
    scripts_conflagration_walk_feat_mjs["conflagration-walk-feat.mjs"]
    scripts_conflagration_walk_mjs["conflagration-walk.mjs"]
    scripts_consume_soul_mjs["consume-soul.mjs"]
    scripts_controlled_creature_turn_mjs["controlled-creature-turn.mjs"]
    scripts_controlled_creature_mjs["controlled-creature.mjs"]
    scripts_corpse_cleanup_mjs["corpse-cleanup.mjs"]
    scripts_corpselight_hooks_mjs["corpselight-hooks.mjs"]
    scripts_corpselight_mjs["corpselight.mjs"]
    scripts_corpses_mjs["corpses.mjs"]
    scripts_cost_scaled_push_mjs["cost-scaled-push.mjs"]
    scripts_counteract_mjs["counteract.mjs"]
    scripts_cover_calc_mjs["cover-calc.mjs"]
    scripts_cover_fire_mjs["cover-fire.mjs"]
    scripts_cover_indicator_mjs["cover-indicator.mjs"]
    scripts_creature_events_mjs["creature-events.mjs"]
    scripts_curse_abilities_mjs["curse-abilities.mjs"]
    scripts_curse_common_mjs["curse-common.mjs"]
    scripts_curse_hooks_mjs["curse-hooks.mjs"]
    scripts_curse_panel_mjs["curse-panel.mjs"]
    scripts_curse_passives_mjs["curse-passives.mjs"]
    scripts_curse_rest_relay_mjs["curse-rest-relay.mjs"]
    scripts_curse_mjs["curse.mjs"]
    scripts_cursed_healing_mjs["cursed-healing.mjs"]
    scripts_damage_delta_mjs["damage-delta.mjs"]
    scripts_damage_link_options_mjs["damage-link-options.mjs"]
    scripts_damage_reactions_mjs["damage-reactions.mjs"]
    scripts_damage_reduction_allocation_mjs["damage-reduction-allocation.mjs"]
    scripts_damage_taken_record_mjs["damage-taken-record.mjs"]
    scripts_damage_types_taken_mjs["damage-types-taken.mjs"]
    scripts_damage_wrapper_state_mjs["damage-wrapper-state.mjs"]
    scripts_death_curse_mjs["death-curse.mjs"]
    scripts_death_not_offered_log_mjs["death-not-offered-log.mjs"]
    scripts_defend_our_union_mjs["defend-our-union.mjs"]
    scripts_defensive_advance_logic_mjs["defensive-advance-logic.mjs"]
    scripts_defensive_advance_mjs["defensive-advance.mjs"]
    scripts_demoralize_on_hit_mjs["demoralize-on-hit.mjs"]
    scripts_devoted_guardian_mjs["devoted-guardian.mjs"]
    scripts_diabolic_impalement_mjs["diabolic-impalement.mjs"]
    scripts_dispelling_spellstrike_mjs["dispelling-spellstrike.mjs"]
    scripts_drain_blood_rider_mjs["drain-blood-rider.mjs"]
    scripts_drain_blood_riders_mjs["drain-blood-riders.mjs"]
    scripts_drain_decay_mjs["drain-decay.mjs"]
    scripts_dropped_weapon_mjs["dropped-weapon.mjs"]
    scripts_dungeon_combat_mjs["dungeon-combat.mjs"]
    scripts_dungeon_critical_deck_mjs["dungeon-critical-deck.mjs"]
    scripts_dungeon_leveling_mjs["dungeon-leveling.mjs"]
    scripts_dungeon_strike_riders_mjs["dungeon-strike-riders.mjs"]
    scripts_effect_next_roll_patches_mjs["effect-next-roll-patches.mjs"]
    scripts_effect_start_stamp_mjs["effect-start-stamp.mjs"]
    scripts_effect_trait_immunity_mjs["effect-trait-immunity.mjs"]
    scripts_elemental_blast_mjs["elemental-blast.mjs"]
    scripts_ended_by_gm_card_mjs["ended-by-gm-card.mjs"]
    scripts_enemy_choice_mjs["enemy-choice.mjs"]
    scripts_energy_ablation_mjs["energy-ablation.mjs"]
    scripts_equipment_damage_mjs["equipment-damage.mjs"]
    scripts_escape_block_mjs["escape-block.mjs"]
    scripts_escape_crit_fail_reaction_mjs["escape-crit-fail-reaction.mjs"]
    scripts_escape_grab_mjs["escape-grab.mjs"]
    scripts_escape_map_mjs["escape-map.mjs"]
    scripts_exit_stage_core_mjs["exit-stage-core.mjs"]
    scripts_exit_stage_mjs["exit-stage.mjs"]
    scripts_explain_death_reactions_mjs["explain-death-reactions.mjs"]
    scripts_extra_reaction_mjs["extra-reaction.mjs"]
    scripts_false_foe_mjs["false-foe.mjs"]
    scripts_fascinated_ends_mjs["fascinated-ends.mjs"]
    scripts_fated_duel_feat_mjs["fated-duel-feat.mjs"]
    scripts_fated_duel_guards_mjs["fated-duel-guards.mjs"]
    scripts_fated_duel_hooks_mjs["fated-duel-hooks.mjs"]
    scripts_fated_duel_mjs["fated-duel.mjs"]
    scripts_feat_action_allowlist_mjs["feat-action-allowlist.mjs"]
    scripts_feat_action_overrides_mjs["feat-action-overrides.mjs"]
    scripts_feat_action_sequences_mjs["feat-action-sequences.mjs"]
    scripts_feat_action_shapes_mjs["feat-action-shapes.mjs"]
    scripts_feat_effect_choices_mjs["feat-effect-choices.mjs"]
    scripts_feat_requirement_predicates_mjs["feat-requirement-predicates.mjs"]
    scripts_feint_off_guard_effect_mjs["feint-off-guard-effect.mjs"]
    scripts_fire_sources_mjs["fire-sources.mjs"]
    scripts_firearm_state_mjs["firearm-state.mjs"]
    scripts_first_attack_toggle_mjs["first-attack-toggle.mjs"]
    scripts_fixture_items_mjs["fixture-items.mjs"]
    scripts_flanking_indicator_mjs["flanking-indicator.mjs"]
    scripts_flash_web_mjs["flash-web.mjs"]
    scripts_flurry_of_blows_logic_mjs["flurry-of-blows-logic.mjs"]
    scripts_flurry_of_blows_mjs["flurry-of-blows.mjs"]
    scripts_fly_speed_mjs["fly-speed.mjs"]
    scripts_flyer_fall_mjs["flyer-fall.mjs"]
    scripts_flyer_takeoff_mjs["flyer-takeoff.mjs"]
    scripts_forced_actions_mjs["forced-actions.mjs"]
    scripts_forced_decisions_mjs["forced-decisions.mjs"]
    scripts_forced_move_single_mjs["forced-move-single.mjs"]
    scripts_forced_strike_mjs["forced-strike.mjs"]
    scripts_form_state_mjs["form-state.mjs"]
    scripts_form_strikes_mjs["form-strikes.mjs"]
    scripts_frequency_refill_mjs["frequency-refill.mjs"]
    scripts_fresh_produce_feat_mjs["fresh-produce-feat.mjs"]
    scripts_fresh_produce_mjs["fresh-produce.mjs"]
    scripts_furious_finish_steps_mjs["furious-finish-steps.mjs"]
    scripts_generated_form_flags_mjs["generated-form-flags.mjs"]
    scripts_giant_ant_army_mjs["giant-ant-army.mjs"]
    scripts_gm_ai_control_mjs["gm-ai-control.mjs"]
    scripts_go_dark_reveal_mjs["go-dark-reveal.mjs"]
    scripts_grab_limb_holds_mjs["grab-limb-holds.mjs"]
    scripts_grit_and_tenacity_mjs["grit-and-tenacity.mjs"]
    scripts_guardian_defenses_mjs["guardian-defenses.mjs"]
    scripts_guardian_pairing_mjs["guardian-pairing.mjs"]
    scripts_guided_hazard_save_mjs["guided-hazard-save.mjs"]
    scripts_gunslinger_ally_reactions_mjs["gunslinger-ally-reactions.mjs"]
    scripts_gunslinger_shot_feats_mjs["gunslinger-shot-feats.mjs"]
    scripts_hash_gate_miss_mjs["hash-gate-miss.mjs"]
    scripts_hat_toss_mjs["hat-toss.mjs"]
    scripts_hazard_action_trigger_mjs["hazard-action-trigger.mjs"]
    scripts_hazard_activity_mjs["hazard-activity.mjs"]
    scripts_hazard_area_mjs["hazard-area.mjs"]
    scripts_hazard_cast_mjs["hazard-cast.mjs"]
    scripts_hazard_channels_button_mjs["hazard-channels-button.mjs"]
    scripts_hazard_damage_seam_mjs["hazard-damage-seam.mjs"]
    scripts_hazard_flag_hints_mjs["hazard-flag-hints.mjs"]
    scripts_hazard_flood_exposure_mjs["hazard-flood-exposure.mjs"]
    scripts_hazard_hp_mjs["hazard-hp.mjs"]
    scripts_hazard_immunity_mjs["hazard-immunity.mjs"]
    scripts_hazard_move_mjs["hazard-move.mjs"]
    scripts_hazard_part_hud_mjs["hazard-part-hud.mjs"]
    scripts_hazard_part_placement_mjs["hazard-part-placement.mjs"]
    scripts_hazard_part_state_mjs["hazard-part-state.mjs"]
    scripts_hazard_parts_mjs["hazard-parts.mjs"]
    scripts_hazard_reset_mjs["hazard-reset.mjs"]
    scripts_hazard_room_state_mjs["hazard-room-state.mjs"]
    scripts_hazard_routine_cast_mjs["hazard-routine-cast.mjs"]
    scripts_hazard_routine_move_mjs["hazard-routine-move.mjs"]
    scripts_hazard_routine_room_mjs["hazard-routine-room.mjs"]
    scripts_hazard_routine_save_mjs["hazard-routine-save.mjs"]
    scripts_hazard_sheet_hint_mjs["hazard-sheet-hint.mjs"]
    scripts_hazard_trigger_diagnosis_mjs["hazard-trigger-diagnosis.mjs"]
    scripts_hazard_turn_runtime_mjs["hazard-turn-runtime.mjs"]
    scripts_hazard_turn_mjs["hazard-turn.mjs"]
    scripts_heal_args_mjs["heal-args.mjs"]
    scripts_hear_and_understand_mjs["hear-and-understand.mjs"]
    scripts_heuristic_spellstrike_mjs["heuristic-spellstrike.mjs"]
    scripts_hidden_choice_log_mjs["hidden-choice-log.mjs"]
    scripts_hook_chains_mjs["hook-chains.mjs"]
    scripts_hp_loss_mjs["hp-loss.mjs"]
    scripts_hp_tier_effect_mjs["hp-tier-effect.mjs"]
    scripts_icy_protection_mjs["icy-protection.mjs"]
    scripts_immobilized_candidates_mjs["immobilized-candidates.mjs"]
    scripts_immunity_effect_mjs["immunity-effect.mjs"]
    scripts_imprison_turn_mjs["imprison-turn.mjs"]
    scripts_impulse_sustain_deps_mjs["impulse-sustain-deps.mjs"]
    scripts_impulse_sustain_mjs["impulse-sustain.mjs"]
    scripts_incoming_attack_lifecycle_mjs["incoming-attack-lifecycle.mjs"]
    scripts_infested_shadow_mjs["infested-shadow.mjs"]
    scripts_inhabit_body_mjs["inhabit-body.mjs"]
    scripts_inline_dc_bonus_mjs["inline-dc-bonus.mjs"]
    scripts_instant_backup_mjs["instant-backup.mjs"]
    scripts_inventive_offensive_mjs["inventive-offensive.mjs"]
    scripts_isolating_lash_mjs["isolating-lash.mjs"]
    scripts_item_destruction_dialog_mjs["item-destruction-dialog.mjs"]
    scripts_iwr_adjustments_mjs["iwr-adjustments.mjs"]
    scripts_kinetic_aura_unlock_mjs["kinetic-aura-unlock.mjs"]
    scripts_kinetic_overflow_mjs["kinetic-overflow.mjs"]
    scripts_kinetic_requires_mjs["kinetic-requires.mjs"]
    scripts_kinetic_state_mjs["kinetic-state.mjs"]
    scripts_last_strike_followups_mjs["last-strike-followups.mjs"]
    scripts_lava_surface_mjs["lava-surface.mjs"]
    scripts_leap_move_mjs["leap-move.mjs"]
    scripts_light_adapter_mjs["light-adapter.mjs"]
    scripts_light_model_mjs["light-model.mjs"]
    scripts_light_of_avarice_cast_mjs["light-of-avarice-cast.mjs"]
    scripts_light_of_avarice_conditions_mjs["light-of-avarice-conditions.mjs"]
    scripts_light_of_avarice_retch_mjs["light-of-avarice-retch.mjs"]
    scripts_light_of_avarice_mjs["light-of-avarice.mjs"]
    scripts_linked_effect_create_mjs["linked-effect-create.mjs"]
    scripts_liquid_items_mjs["liquid-items.mjs"]
    scripts_loot_to_stash_mjs["loot-to-stash.mjs"]
    scripts_maelstrom_flow_mjs["maelstrom-flow.mjs"]
    scripts_magical_darkness_mjs["magical-darkness.mjs"]
    scripts_mandible_frenzy_record_mjs["mandible-frenzy-record.mjs"]
    scripts_mandible_frenzy_mjs["mandible-frenzy.mjs"]
    scripts_maneuver_feat_modifiers_mjs["maneuver-feat-modifiers.mjs"]
    scripts_marked_target_requirements_mjs["marked-target-requirements.mjs"]
    scripts_marked_toggle_effects_mjs["marked-toggle-effects.mjs"]
    scripts_marshal_stance_riders_mjs["marshal-stance-riders.mjs"]
    scripts_metal_items_mjs["metal-items.mjs"]
    scripts_meteoric_spellstrike_mjs["meteoric-spellstrike.mjs"]
    scripts_mist_escape_runtime_mjs["mist-escape-runtime.mjs"]
    scripts_mist_escape_mjs["mist-escape.mjs"]
    scripts_module_off_guard_effect_mjs["module-off-guard-effect.mjs"]
    scripts_monster_hunter_mjs["monster-hunter.mjs"]
    scripts_mortal_reflection_live_mjs["mortal-reflection-live.mjs"]
    scripts_mortal_reflection_mjs["mortal-reflection.mjs"]
    scripts_mount_fall_mjs["mount-fall.mjs"]
    scripts_mount_land_mjs["mount-land.mjs"]
    scripts_mount_sink_mjs["mount-sink.mjs"]
    scripts_mount_mjs["mount.mjs"]
    scripts_mountain_stance_mjs["mountain-stance.mjs"]
    scripts_move_save_route_mjs["move-save-route.mjs"]
    scripts_multi_pick_choices_mjs["multi-pick-choices.mjs"]
    scripts_mundane_item_restore_mjs["mundane-item-restore.mjs"]
    scripts_mythic_points_mjs["mythic-points.mjs"]
    scripts_natural_invisibility_mjs["natural-invisibility.mjs"]
    scripts_no_cause_for_alarm_mjs["no-cause-for-alarm.mjs"]
    scripts_npc_ability_gates_mjs["npc-ability-gates.mjs"]
    scripts_npc_ability_immunity_record_mjs["npc-ability-immunity-record.mjs"]
    scripts_npc_ability_overrides_mjs["npc-ability-overrides.mjs"]
    scripts_npc_ability_parse_mjs["npc-ability-parse.mjs"]
    scripts_npc_ally_area_apply_mjs["npc-ally-area-apply.mjs"]
    scripts_npc_ally_area_table_mjs["npc-ally-area-table.mjs"]
    scripts_npc_ally_heal_parse_mjs["npc-ally-heal-parse.mjs"]
    scripts_npc_ally_single_table_mjs["npc-ally-single-table.mjs"]
    scripts_npc_ambush_mjs["npc-ambush.mjs"]
    scripts_npc_area_degree_execute_mjs["npc-area-degree-execute.mjs"]
    scripts_npc_area_degree_mjs["npc-area-degree.mjs"]
    scripts_npc_area_heal_mjs["npc-area-heal.mjs"]
    scripts_npc_area_move_abilities_mjs["npc-area-move-abilities.mjs"]
    scripts_npc_army_grab_table_mjs["npc-army-grab-table.mjs"]
    scripts_npc_attach_mjs["npc-attach.mjs"]
    scripts_npc_aura_enter_hooks_mjs["npc-aura-enter-hooks.mjs"]
    scripts_npc_aura_enter_mjs["npc-aura-enter.mjs"]
    scripts_npc_aura_linked_abilities_mjs["npc-aura-linked-abilities.mjs"]
    scripts_npc_aura_save_mjs["npc-aura-save.mjs"]
    scripts_npc_basic_burst_execute_mjs["npc-basic-burst-execute.mjs"]
    scripts_npc_basic_burst_mjs["npc-basic-burst.mjs"]
    scripts_npc_battle_form_mjs["npc-battle-form.mjs"]
    scripts_npc_blood_drain_apply_mjs["npc-blood-drain-apply.mjs"]
    scripts_npc_brain_collect_mjs["npc-brain-collect.mjs"]
    scripts_npc_carry_rider_mjs["npc-carry-rider.mjs"]
    scripts_npc_carry_mjs["npc-carry.mjs"]
    scripts_npc_cast_with_ability_apply_mjs["npc-cast-with-ability-apply.mjs"]
    scripts_npc_cast_with_ability_runtime_mjs["npc-cast-with-ability-runtime.mjs"]
    scripts_npc_cast_with_ability_mjs["npc-cast-with-ability.mjs"]
    scripts_npc_check_abilities_mjs["npc-check-abilities.mjs"]
    scripts_npc_check_heal_mjs["npc-check-heal.mjs"]
    scripts_npc_check_marks_mjs["npc-check-marks.mjs"]
    scripts_npc_check_recall_mjs["npc-check-recall.mjs"]
    scripts_npc_check_self_mjs["npc-check-self.mjs"]
    scripts_npc_choose_one_mjs["npc-choose-one.mjs"]
    scripts_npc_condition_clock_mjs["npc-condition-clock.mjs"]
    scripts_npc_condition_expiry_mjs["npc-condition-expiry.mjs"]
    scripts_npc_corpse_heal_effect_mjs["npc-corpse-heal-effect.mjs"]
    scripts_npc_corpse_table_mjs["npc-corpse-table.mjs"]
    scripts_npc_corpse_targeting_parse_mjs["npc-corpse-targeting-parse.mjs"]
    scripts_npc_cost_scaled_area_save_mjs["npc-cost-scaled-area-save.mjs"]
    scripts_npc_coupled_conditions_mjs["npc-coupled-conditions.mjs"]
    scripts_npc_degree_effect_item_mjs["npc-degree-effect-item.mjs"]
    scripts_npc_dispel_mjs["npc-dispel.mjs"]
    scripts_npc_drain_apply_mjs["npc-drain-apply.mjs"]
    scripts_npc_drain_variants_apply_mjs["npc-drain-variants-apply.mjs"]
    scripts_npc_drain_variants_mjs["npc-drain-variants.mjs"]
    scripts_npc_drain_mjs["npc-drain.mjs"]
    scripts_npc_dying_abilities_mjs["npc-dying-abilities.mjs"]
    scripts_npc_ended_by_execute_mjs["npc-ended-by-execute.mjs"]
    scripts_npc_ended_by_mjs["npc-ended-by.mjs"]
    scripts_npc_event_history_apply_mjs["npc-event-history-apply.mjs"]
    scripts_npc_event_history_mjs["npc-event-history.mjs"]
    scripts_npc_fire_abilities_mjs["npc-fire-abilities.mjs"]
    scripts_npc_flames_gates_mjs["npc-flames-gates.mjs"]
    scripts_npc_fungal_possession_mjs["npc-fungal-possession.mjs"]
    scripts_npc_gated_self_apply_mjs["npc-gated-self-apply.mjs"]
    scripts_npc_gated_self_mjs["npc-gated-self.mjs"]
    scripts_npc_glide_mjs["npc-glide.mjs"]
    scripts_npc_gnaw_apply_mjs["npc-gnaw-apply.mjs"]
    scripts_npc_gnaw_mjs["npc-gnaw.mjs"]
    scripts_npc_grab_save_apply_mjs["npc-grab-save-apply.mjs"]
    scripts_npc_grab_save_mjs["npc-grab-save.mjs"]
    scripts_npc_heal_records_mjs["npc-heal-records.mjs"]
    scripts_npc_hear_command_parse_mjs["npc-hear-command-parse.mjs"]
    scripts_npc_held_heal_apply_mjs["npc-held-heal-apply.mjs"]
    scripts_npc_held_heal_mjs["npc-held-heal.mjs"]
    scripts_npc_helpless_target_mjs["npc-helpless-target.mjs"]
    scripts_npc_innate_cast_mjs["npc-innate-cast.mjs"]
    scripts_npc_marked_target_apply_mjs["npc-marked-target-apply.mjs"]
    scripts_npc_marked_target_mjs["npc-marked-target.mjs"]
    scripts_npc_move_parse_mjs["npc-move-parse.mjs"]
    scripts_npc_move_save_execute_mjs["npc-move-save-execute.mjs"]
    scripts_npc_move_save_mjs["npc-move-save.mjs"]
    scripts_npc_move_strike_route_mjs["npc-move-strike-route.mjs"]
    scripts_npc_move_trailing_mjs["npc-move-trailing.mjs"]
    scripts_npc_nearby_creature_apply_mjs["npc-nearby-creature-apply.mjs"]
    scripts_npc_nearby_creature_mjs["npc-nearby-creature.mjs"]
    scripts_npc_ongoing_effects_mjs["npc-ongoing-effects.mjs"]
    scripts_npc_ongoing_execute_mjs["npc-ongoing-execute.mjs"]
    scripts_npc_optional_end_strike_mjs["npc-optional-end-strike.mjs"]
    scripts_npc_own_event_mjs["npc-own-event.mjs"]
    scripts_npc_own_offer_families_mjs["npc-own-offer-families.mjs"]
    scripts_npc_own_state_apply_mjs["npc-own-state-apply.mjs"]
    scripts_npc_own_state_mjs["npc-own-state.mjs"]
    scripts_npc_powerful_dive_execute_mjs["npc-powerful-dive-execute.mjs"]
    scripts_npc_powerful_dive_mjs["npc-powerful-dive.mjs"]
    scripts_npc_prose_abilities_mjs["npc-prose-abilities.mjs"]
    scripts_npc_prose_allies_mjs["npc-prose-allies.mjs"]
    scripts_npc_prose_execute_mjs["npc-prose-execute.mjs"]
    scripts_npc_prose_table_mjs["npc-prose-table.mjs"]
    scripts_npc_prose_toggle_mjs["npc-prose-toggle.mjs"]
    scripts_npc_rage_execute_mjs["npc-rage-execute.mjs"]
    scripts_npc_rage_mjs["npc-rage.mjs"]
    scripts_npc_random_table_mjs["npc-random-table.mjs"]
    scripts_npc_reaction_overrides_mjs["npc-reaction-overrides.mjs"]
    scripts_npc_reaction_text_mjs["npc-reaction-text.mjs"]
    scripts_npc_reaction_triggers_mjs["npc-reaction-triggers.mjs"]
    scripts_npc_reactions_ally_mjs["npc-reactions-ally.mjs"]
    scripts_npc_reactions_bespoke_mjs["npc-reactions-bespoke.mjs"]
    scripts_npc_reactions_death_mjs["npc-reactions-death.mjs"]
    scripts_npc_reactions_other_death_mjs["npc-reactions-other-death.mjs"]
    scripts_npc_reactions_saves_mjs["npc-reactions-saves.mjs"]
    scripts_npc_reactions_spells_mjs["npc-reactions-spells.mjs"]
    scripts_npc_reactions_mjs["npc-reactions.mjs"]
    scripts_npc_regeneration_mjs["npc-regeneration.mjs"]
    scripts_npc_save_outcome_parse_mjs["npc-save-outcome-parse.mjs"]
    scripts_npc_save_overrides_table_mjs["npc-save-overrides-table.mjs"]
    scripts_npc_self_parse_mjs["npc-self-parse.mjs"]
    scripts_npc_skill_reaction_rolls_mjs["npc-skill-reaction-rolls.mjs"]
    scripts_npc_skill_reactions_mjs["npc-skill-reactions.mjs"]
    scripts_npc_spell_outcome_mjs["npc-spell-outcome.mjs"]
    scripts_npc_spell_riders_mjs["npc-spell-riders.mjs"]
    scripts_npc_spell_weapon_riders_mjs["npc-spell-weapon-riders.mjs"]
    scripts_npc_step_mjs["npc-step.mjs"]
    scripts_npc_strike_save_execute_mjs["npc-strike-save-execute.mjs"]
    scripts_npc_strike_save_mjs["npc-strike-save.mjs"]
    scripts_npc_strike_shapes_mjs["npc-strike-shapes.mjs"]
    scripts_npc_summon_parse_mjs["npc-summon-parse.mjs"]
    scripts_npc_summon_vocabulary_mjs["npc-summon-vocabulary.mjs"]
    scripts_npc_summon_mjs["npc-summon.mjs"]
    scripts_npc_suspended_effects_mjs["npc-suspended-effects.mjs"]
    scripts_npc_sustained_abilities_mjs["npc-sustained-abilities.mjs"]
    scripts_npc_swallow_mjs["npc-swallow.mjs"]
    scripts_npc_timed_self_state_mjs["npc-timed-self-state.mjs"]
    scripts_npc_trample_mjs["npc-trample.mjs"]
    scripts_npc_trigger_abilities_mjs["npc-trigger-abilities.mjs"]
    scripts_npc_two_strike_save_mjs["npc-two-strike-save.mjs"]
    scripts_npc_two_strike_mjs["npc-two-strike.mjs"]
    scripts_obscuring_zones_mjs["obscuring-zones.mjs"]
    scripts_offer_trace_mjs["offer-trace.mjs"]
    scripts_offered_options_log_mjs["offered-options-log.mjs"]
    scripts_ongoing_schedule_mjs["ongoing-schedule.mjs"]
    scripts_opkherab_grab_mjs["opkherab-grab.mjs"]
    scripts_ostentatious_reload_mjs["ostentatious-reload.mjs"]
    scripts_ostovite_chariot_mjs["ostovite-chariot.mjs"]
    scripts_pack_links_mjs["pack-links.mjs"]
    scripts_paired_shots_mjs["paired-shots.mjs"]
    scripts_panic_the_dead_hooks_mjs["panic-the-dead-hooks.mjs"]
    scripts_panic_the_dead_mjs["panic-the-dead.mjs"]
    scripts_parry_bonus_mjs["parry-bonus.mjs"]
    scripts_pc_corpses_mjs["pc-corpses.mjs"]
    scripts_pending_damagers_mjs["pending-damagers.mjs"]
    scripts_penetrating_fire_mjs["penetrating-fire.mjs"]
    scripts_persistent_now_mjs["persistent-now.mjs"]
    scripts_persistent_siphon_mjs["persistent-siphon.mjs"]
    scripts_pf2e_turn_events_mjs["pf2e-turn-events.mjs"]
    scripts_player_initiative_hooks_mjs["player-initiative-hooks.mjs"]
    scripts_player_initiative_mjs["player-initiative.mjs"]
    scripts_player_misfire_button_mjs["player-misfire-button.mjs"]
    scripts_player_reactions_mjs["player-reactions.mjs"]
    scripts_pleroma_spheres_mjs["pleroma-spheres.mjs"]
    scripts_power_source_mjs["power-source.mjs"]
    scripts_prose_zones_mjs["prose-zones.mjs"]
    scripts_quickened_minute_mjs["quickened-minute.mjs"]
    scripts_rage_rounds_mjs["rage-rounds.mjs"]
    scripts_rage_temp_lockout_mjs["rage-temp-lockout.mjs"]
    scripts_reaction_intercept_core_mjs["reaction-intercept-core.mjs"]
    scripts_reaction_intercept_html_mjs["reaction-intercept-html.mjs"]
    scripts_reaction_intercept_mjs["reaction-intercept.mjs"]
    scripts_reaction_prompt_diagnostics_mjs["reaction-prompt-diagnostics.mjs"]
    scripts_regurgitate_hud_mjs["regurgitate-hud.mjs"]
    scripts_reload_composition_feats_mjs["reload-composition-feats.mjs"]
    scripts_remorseless_lash_hooks_mjs["remorseless-lash-hooks.mjs"]
    scripts_remorseless_lash_mjs["remorseless-lash.mjs"]
    scripts_reposition_bonus_strides_mjs["reposition-bonus-strides.mjs"]
    scripts_restricted_quickened_merge_mjs["restricted-quickened-merge.mjs"]
    scripts_rock_earth_terrain_mjs["rock-earth-terrain.mjs"]
    scripts_rocketing_strafe_pistol_mjs["rocketing-strafe-pistol.mjs"]
    scripts_rust_ability_mjs["rust-ability.mjs"]
    scripts_sacred_defense_mjs["sacred-defense.mjs"]
    scripts_safe_register_mjs["safe-register.mjs"]
    scripts_save_outcome_effects_mjs["save-outcome-effects.mjs"]
    scripts_save_outcome_hooks_mjs["save-outcome-hooks.mjs"]
    scripts_save_speaker_combatant_mjs["save-speaker-combatant.mjs"]
    scripts_scene_marker_region_behavior_mjs["scene-marker-region-behavior.mjs"]
    scripts_scene_marker_mjs["scene-marker.mjs"]
    scripts_scratch_area_placements_mjs["scratch-area-placements.mjs"]
    scripts_scratch_burst_center_mjs["scratch-burst-center.mjs"]
    scripts_scratch_burst_centers_mjs["scratch-burst-centers.mjs"]
    scripts_scratch_class_builder_mjs["scratch-class-builder.mjs"]
    scripts_scratch_disable_hazard_mjs["scratch-disable-hazard.mjs"]
    scripts_scratch_dungeon_mjs["scratch-dungeon.mjs"]
    scripts_scratch_force_trap_mjs["scratch-force-trap.mjs"]
    scripts_scratch_forced_route_api_mjs["scratch-forced-route-api.mjs"]
    scripts_scratch_forced_route_mjs["scratch-forced-route.mjs"]
    scripts_scratch_gunslinger_mjs["scratch-gunslinger.mjs"]
    scripts_scratch_hazard_turn_mjs["scratch-hazard-turn.mjs"]
    scripts_scratch_held_turn_mjs["scratch-held-turn.mjs"]
    scripts_scratch_heuristic_turn_mjs["scratch-heuristic-turn.mjs"]
    scripts_scratch_hold_ai_mjs["scratch-hold-ai.mjs"]
    scripts_scratch_kineticist_mjs["scratch-kineticist.mjs"]
    scripts_scratch_magus_mjs["scratch-magus.mjs"]
    scripts_scratch_rewards_mjs["scratch-rewards.mjs"]
    scripts_scratch_run_candidate_mjs["scratch-run-candidate.mjs"]
    scripts_scratch_terrain_art_api_mjs["scratch-terrain-art-api.mjs"]
    scripts_scratch_turn_handlers_mjs["scratch-turn-handlers.mjs"]
    scripts_scripted_move_mjs["scripted-move.mjs"]
    scripts_self_effect_denylist_mjs["self-effect-denylist.mjs"]
    scripts_self_effect_summary_mjs["self-effect-summary.mjs"]
    scripts_sequence_strike_fields_mjs["sequence-strike-fields.mjs"]
    scripts_setup_timing_mjs["setup-timing.mjs"]
    scripts_shadow_chain_runtime_mjs["shadow-chain-runtime.mjs"]
    scripts_shadow_chain_mjs["shadow-chain.mjs"]
    scripts_share_life_seam_mjs["share-life-seam.mjs"]
    scripts_share_life_mjs["share-life.mjs"]
    scripts_shield_cantrip_mjs["shield-cantrip.mjs"]
    scripts_shield_wall_mjs["shield-wall.mjs"]
    scripts_siegebreaker_mjs["siegebreaker.mjs"]
    scripts_siphon_mind_mjs["siphon-mind.mjs"]
    scripts_smoke_cone_execute_mjs["smoke-cone-execute.mjs"]
    scripts_smoke_cone_mjs["smoke-cone.mjs"]
    scripts_smothering_grasp_live_mjs["smothering-grasp-live.mjs"]
    scripts_smothering_grasp_mjs["smothering-grasp.mjs"]
    scripts_soul_confirm_mjs["soul-confirm.mjs"]
    scripts_sound_mimicry_controls_mjs["sound-mimicry-controls.mjs"]
    scripts_sound_mimicry_mjs["sound-mimicry.mjs"]
    scripts_spell_degree_cast_mjs["spell-degree-cast.mjs"]
    scripts_spell_intercept_mjs["spell-intercept.mjs"]
    scripts_spell_never_offered_mjs["spell-never-offered.mjs"]
    scripts_spell_region_mjs["spell-region.mjs"]
    scripts_spell_save_auto_mjs["spell-save-auto.mjs"]
    scripts_spell_uuid_mjs["spell-uuid.mjs"]
    scripts_spells_in_play_turn_mjs["spells-in-play-turn.mjs"]
    scripts_spells_in_play_mjs["spells-in-play.mjs"]
    scripts_spellshape_extra_targets_mjs["spellshape-extra-targets.mjs"]
    scripts_spellshape_pending_mjs["spellshape-pending.mjs"]
    scripts_spellshape_state_mjs["spellshape-state.mjs"]
    scripts_spellstrike_recharge_feats_mjs["spellstrike-recharge-feats.mjs"]
    scripts_spellstrike_mjs["spellstrike.mjs"]
    scripts_spotlight_designation_mjs["spotlight-designation.mjs"]
    scripts_stale_run_entries_mjs["stale-run-entries.mjs"]
    scripts_stance_guard_mjs["stance-guard.mjs"]
    scripts_stance_requirement_watch_mjs["stance-requirement-watch.mjs"]
    scripts_stance_requirements_mjs["stance-requirements.mjs"]
    scripts_stat_block_firearm_mjs["stat-block-firearm.mjs"]
    scripts_steal_breath_mjs["steal-breath.mjs"]
    scripts_stealth_detection_mjs["stealth-detection.mjs"]
    scripts_stolen_items_mjs["stolen-items.mjs"]
    scripts_strategic_assessment_mjs["strategic-assessment.mjs"]
    scripts_stride_refusal_mjs["stride-refusal.mjs"]
    scripts_strike_damage_dealt_mjs["strike-damage-dealt.mjs"]
    scripts_strike_damage_mjs["strike-damage.mjs"]
    scripts_strike_equipment_riders_mjs["strike-equipment-riders.mjs"]
    scripts_strike_exposure_rider_mjs["strike-exposure-rider.mjs"]
    scripts_strike_target_riders_mjs["strike-target-riders.mjs"]
    scripts_stunning_blows_mjs["stunning-blows.mjs"]
    scripts_submerged_regions_mjs["submerged-regions.mjs"]
    scripts_summon_derive_mjs["summon-derive.mjs"]
    scripts_surgical_wound_mjs["surgical-wound.mjs"]
    scripts_suspend_soul_mjs["suspend-soul.mjs"]
    scripts_sustained_effects_dialog_mjs["sustained-effects-dialog.mjs"]
    scripts_sustained_effects_mjs["sustained-effects.mjs"]
    scripts_sustaining_steel_mjs["sustaining-steel.mjs"]
    scripts_swarming_bites_mjs["swarming-bites.mjs"]
    scripts_take_cover_level_mjs["take-cover-level.mjs"]
    scripts_take_cover_watch_mjs["take-cover-watch.mjs"]
    scripts_take_cover_mjs["take-cover.mjs"]
    scripts_targeted_feat_actions_mjs["targeted-feat-actions.mjs"]
    scripts_terrain_art_hooks_mjs["terrain-art-hooks.mjs"]
    scripts_terrain_art_mjs["terrain-art.mjs"]
    scripts_terrain_balance_mjs["terrain-balance.mjs"]
    scripts_terrain_modes_mjs["terrain-modes.mjs"]
    scripts_terrain_region_behavior_mjs["terrain-region-behavior.mjs"]
    scripts_terrain_mjs["terrain.mjs"]
    scripts_text_hash_mjs["text-hash.mjs"]
    scripts_timed_fatigued_mjs["timed-fatigued.mjs"]
    scripts_timed_hook_trace_mjs["timed-hook-trace.mjs"]
    scripts_timed_setup_flags_mjs["timed-setup-flags.mjs"]
    scripts_tissue_siphon_mjs["tissue-siphon.mjs"]
    scripts_token_destination_mjs["token-destination.mjs"]
    scripts_toss_move_mjs["toss-move.mjs"]
    scripts_tracker_scripted_moves_mjs["tracker-scripted-moves.mjs"]
    scripts_trap_placement_order_mjs["trap-placement-order.mjs"]
    scripts_treasure_dive_mjs["treasure-dive.mjs"]
    scripts_triangle_shot_logic_mjs["triangle-shot-logic.mjs"]
    scripts_triangle_shot_mjs["triangle-shot.mjs"]
    scripts_trick_shot_mjs["trick-shot.mjs"]
    scripts_trigger_region_behavior_mjs["trigger-region-behavior.mjs"]
    scripts_trigger_rune_mjs["trigger-rune.mjs"]
    scripts_trigger_timed_live_mjs["trigger-timed-live.mjs"]
    scripts_trigger_timed_self_effects_mjs["trigger-timed-self-effects.mjs"]
    scripts_triggering_damage_type_mjs["triggering-damage-type.mjs"]
    scripts_troop_area_caught_mjs["troop-area-caught.mjs"]
    scripts_troop_area_fanout_mjs["troop-area-fanout.mjs"]
    scripts_troop_attacker_segment_mjs["troop-attacker-segment.mjs"]
    scripts_troop_combatants_mjs["troop-combatants.mjs"]
    scripts_troop_cover_mjs["troop-cover.mjs"]
    scripts_troop_defence_hooks_mjs["troop-defence-hooks.mjs"]
    scripts_troop_defence_mjs["troop-defence.mjs"]
    scripts_troop_effect_verdicts_mjs["troop-effect-verdicts.mjs"]
    scripts_troop_far_edge_mjs["troop-far-edge.mjs"]
    scripts_troop_flankable_mjs["troop-flankable.mjs"]
    scripts_troop_forced_moves_mjs["troop-forced-moves.mjs"]
    scripts_troop_movement_mjs["troop-movement.mjs"]
    scripts_troop_reach_mjs["troop-reach.mjs"]
    scripts_troop_segments_mjs["troop-segments.mjs"]
    scripts_troop_strike_origin_mjs["troop-strike-origin.mjs"]
    scripts_tumble_through_mjs["tumble-through.mjs"]
    scripts_turn_start_feat_trigger_mjs["turn-start-feat-trigger.mjs"]
    scripts_two_element_blast_mjs["two-element-blast.mjs"]
    scripts_two_element_infusion_mjs["two-element-infusion.mjs"]
    scripts_unarmed_escape_mjs["unarmed-escape.mjs"]
    scripts_undying_myth_mjs["undying-myth.mjs"]
    scripts_unified_stance_mjs["unified-stance.mjs"]
    scripts_united_companion_hud_mjs["united-companion-hud.mjs"]
    scripts_united_companions_mjs["united-companions.mjs"]
    scripts_unleash_psyche_mjs["unleash-psyche.mjs"]
    scripts_unsettling_movement_hooks_mjs["unsettling-movement-hooks.mjs"]
    scripts_unsettling_movement_mjs["unsettling-movement.mjs"]
    scripts_until_healed_mjs["until-healed.mjs"]
    scripts_unveil_secret_mjs["unveil-secret.mjs"]
    scripts_vicious_swing_logic_mjs["vicious-swing-logic.mjs"]
    scripts_vicious_swing_mjs["vicious-swing.mjs"]
    scripts_vocabulary_caps_mjs["vocabulary-caps.mjs"]
    scripts_vool_stake_pick_mjs["vool-stake-pick.mjs"]
    scripts_wall_of_fire_execute_mjs["wall-of-fire-execute.mjs"]
    scripts_wall_of_fire_mjs["wall-of-fire.mjs"]
    scripts_warshard_weapon_mjs["warshard-weapon.mjs"]
    scripts_wasting_curse_mjs["wasting-curse.mjs"]
    scripts_water_walking_mjs["water-walking.mjs"]
    scripts_weapon_material_mjs["weapon-material.mjs"]
    scripts_while_grabbed_mjs["while-grabbed.mjs"]
    scripts_willing_card_abilities_mjs["willing-card-abilities.mjs"]
    scripts_willing_signal_mjs["willing-signal.mjs"]
    scripts_word_of_advice_mjs["word-of-advice.mjs"]
    scripts_zone_effect_region_behavior_mjs["zone-effect-region-behavior.mjs"]
  end
  subgraph "Puzzle / trap / skill-challenge / treasure mechanics"
    scripts_choice_set_mjs["choice-set.mjs"]
    scripts_door_trap_triggers_mjs["door-trap-triggers.mjs"]
    scripts_hazard_buffs_mjs["hazard-buffs.mjs"]
    scripts_hazard_reaction_runtime_mjs["hazard-reaction-runtime.mjs"]
    scripts_hazard_reactions_mjs["hazard-reactions.mjs"]
    scripts_hazard_start_combat_mjs["hazard-start-combat.mjs"]
    scripts_narrative_mechanics_mjs["narrative-mechanics.mjs"]
    scripts_narrative_room_effects_mjs["narrative-room-effects.mjs"]
    scripts_puzzle_mechanics_mjs["puzzle-mechanics.mjs"]
    scripts_puzzle_mjs["puzzle.mjs"]
    scripts_room_description_mjs["room-description.mjs"]
    scripts_room_feature_art_mjs["room-feature-art.mjs"]
    scripts_room_feature_check_mjs["room-feature-check.mjs"]
    scripts_room_feature_tokens_mjs["room-feature-tokens.mjs"]
    scripts_room_terrain_regions_mjs["room-terrain-regions.mjs"]
    scripts_room_terrain_mjs["room-terrain.mjs"]
    scripts_skill_challenge_mechanics_mjs["skill-challenge-mechanics.mjs"]
    scripts_skill_challenge_mjs["skill-challenge.mjs"]
    scripts_skill_critical_failure_flavor_mjs["skill-critical-failure-flavor.mjs"]
    scripts_technology_control_combat_mjs["technology-control-combat.mjs"]
    scripts_technology_control_mjs["technology-control.mjs"]
    scripts_trap_combat_mjs["trap-combat.mjs"]
    scripts_trap_library_mjs["trap-library.mjs"]
    scripts_trap_mechanics_mjs["trap-mechanics.mjs"]
    scripts_trap_placement_mjs["trap-placement.mjs"]
    scripts_trap_trace_mjs["trap-trace.mjs"]
    scripts_treasure_mjs["treasure.mjs"]
  end
  subgraph "Encounter generation"
    scripts_art_module_migration_mjs["art-module-migration.mjs"]
    scripts_art_module_mjs["art-module.mjs"]
    scripts_cover_items_mjs["cover-items.mjs"]
    scripts_creature_art_mjs["creature-art.mjs"]
    scripts_creature_picker_dialog_mjs["creature-picker-dialog.mjs"]
    scripts_default_generator_mjs["default-generator.mjs"]
    scripts_encounter_deck_mjs["encounter-deck.mjs"]
    scripts_encounter_force_model_mjs["encounter-force-model.mjs"]
    scripts_encounter_forces_dialog_mjs["encounter-forces-dialog.mjs"]
    scripts_encounter_generator_mjs["encounter-generator.mjs"]
    scripts_encounter_loot_mjs["encounter-loot.mjs"]
    scripts_encounter_maps_mjs["encounter-maps.mjs"]
    scripts_encounter_participants_mjs["encounter-participants.mjs"]
    scripts_encounter_pins_mjs["encounter-pins.mjs"]
    scripts_encounter_roster_mjs["encounter-roster.mjs"]
    scripts_encounter_scene_mjs["encounter-scene.mjs"]
    scripts_environments_mjs["environments.mjs"]
    scripts_force_allied_mjs["force-allied.mjs"]
    scripts_force_budget_mjs["force-budget.mjs"]
    scripts_force_hostility_dialog_mjs["force-hostility-dialog.mjs"]
    scripts_force_hostility_mjs["force-hostility.mjs"]
    scripts_force_loot_mjs["force-loot.mjs"]
    scripts_force_presets_mjs["force-presets.mjs"]
    scripts_generator_registry_mjs["generator-registry.mjs"]
    scripts_required_creatures_run_mjs["required-creatures-run.mjs"]
    scripts_required_creatures_mjs["required-creatures.mjs"]
    scripts_required_enemies_form_mjs["required-enemies-form.mjs"]
    scripts_scene_level_mjs["scene-level.mjs"]
    scripts_set_loot_dialog_mjs["set-loot-dialog.mjs"]
    scripts_time_of_day_chip_mjs["time-of-day-chip.mjs"]
    scripts_time_of_day_mjs["time-of-day.mjs"]
    scripts_tracker_context_menu_mjs["tracker-context-menu.mjs"]
    scripts_trait_picker_mjs["trait-picker.mjs"]
  end
  subgraph "Dungeon generation / sequencing"
    scripts_corridor_pieces_mjs["corridor-pieces.mjs"]
    scripts_dungeon_deck_mjs["dungeon-deck.mjs"]
    scripts_dungeon_layout_mjs["dungeon-layout.mjs"]
    scripts_dungeon_levels_mjs["dungeon-levels.mjs"]
    scripts_dungeon_reseed_mjs["dungeon-reseed.mjs"]
    scripts_dungeon_retreat_mjs["dungeon-retreat.mjs"]
    scripts_dungeon_stub_oracle_mjs["dungeon-stub-oracle.mjs"]
    scripts_hallway_width_mjs["hallway-width.mjs"]
    scripts_prng_mjs["prng.mjs"]
    scripts_quests_mjs["quests.mjs"]
  end
  subgraph "Foundry scene building"
    scripts_ambient_runtime_mjs["ambient-runtime.mjs"]
    scripts_ambient_sound_mjs["ambient-sound.mjs"]
    scripts_audio_mjs["audio.mjs"]
    scripts_condition_sounds_mjs["condition-sounds.mjs"]
    scripts_data_loader_mjs["data-loader.mjs"]
    scripts_dungeon_scene_mjs["dungeon-scene.mjs"]
    scripts_dungeon_sound_mjs["dungeon-sound.mjs"]
    scripts_foundry_api_mjs["foundry-api.mjs"]
    scripts_human_combat_sound_hook_mjs["human-combat-sound-hook.mjs"]
    scripts_human_combat_sounds_mjs["human-combat-sounds.mjs"]
    scripts_module_roll_marker_mjs["module-roll-marker.mjs"]
    scripts_placement_mjs["placement.mjs"]
    scripts_sound_duration_mjs["sound-duration.mjs"]
    scripts_sound_layers_mjs["sound-layers.mjs"]
    scripts_sound_marks_mjs["sound-marks.mjs"]
    scripts_sound_names_mjs["sound-names.mjs"]
    scripts_sound_pack_maps_mjs["sound-pack-maps.mjs"]
    scripts_sound_slots_mjs["sound-slots.mjs"]
    scripts_sound_tags_mjs["sound-tags.mjs"]
    scripts_spell_cast_sounds_mjs["spell-cast-sounds.mjs"]
  end
  subgraph "Run state & UI"
    scripts_ai_action_digest_mjs["ai-action-digest.mjs"]
    scripts_ai_history_download_mjs["ai-history-download.mjs"]
    scripts_ai_history_export_mjs["ai-history-export.mjs"]
    scripts_ai_history_journal_controls_mjs["ai-history-journal-controls.mjs"]
    scripts_ai_history_journals_mjs["ai-history-journals.mjs"]
    scripts_ai_history_pages_mjs["ai-history-pages.mjs"]
    scripts_ai_history_store_mjs["ai-history-store.mjs"]
    scripts_dungeon_runner_mjs["dungeon-runner.mjs"]
    scripts_dungeon_stairs_mjs["dungeon-stairs.mjs"]
    scripts_game_clock_mjs["game-clock.mjs"]
    scripts_module_actor_folder_mjs["module-actor-folder.mjs"]
    scripts_module_mjs["module.mjs"]
    scripts_quest_cards_mjs["quest-cards.mjs"]
    scripts_quest_foe_mjs["quest-foe.mjs"]
    scripts_quest_rewards_mjs["quest-rewards.mjs"]
    scripts_ui_ai_action_detail_mjs["ui/ai-action-detail.mjs"]
    scripts_ui_ai_action_log_app_mjs["ui/ai-action-log-app.mjs"]
    scripts_ui_ai_action_log_core_mjs["ui/ai-action-log-core.mjs"]
    scripts_ui_ai_action_log_tab_mjs["ui/ai-action-log-tab.mjs"]
    scripts_ui_ai_action_log_view_mjs["ui/ai-action-log-view.mjs"]
    scripts_ui_ai_decision_details_mjs["ui/ai-decision-details.mjs"]
    scripts_ui_curse_panel_app_mjs["ui/curse-panel-app.mjs"]
    scripts_ui_dungeon_app_mjs["ui/dungeon-app.mjs"]
    scripts_ui_marching_order_app_mjs["ui/marching-order-app.mjs"]
    scripts_ui_physical_dice_tracker_mjs["ui/physical-dice-tracker.mjs"]
    scripts_ui_puzzle_stage_dialog_mjs["ui/puzzle-stage-dialog.mjs"]
    scripts_ui_skill_challenge_dialog_mjs["ui/skill-challenge-dialog.mjs"]
    scripts_ui_sound_library_mjs["ui/sound-library.mjs"]
    scripts_ui_sound_preview_app_mjs["ui/sound-preview-app.mjs"]
    scripts_ui_trap_disable_dialog_mjs["ui/trap-disable-dialog.mjs"]
    scripts_world_macros_mjs["world-macros.mjs"]
  end
  subgraph "Other"
    scripts_form_giggles_mjs["form-giggles.mjs"]
    scripts_iwr_bypass_damage_mjs["iwr-bypass-damage.mjs"]
    scripts_linked_effect_mjs["linked-effect.mjs"]
    scripts_npc_counteract_targets_mjs["npc-counteract-targets.mjs"]
    scripts_npc_initiative_actions_mjs["npc-initiative-actions.mjs"]
    scripts_npc_initiative_spells_mjs["npc-initiative-spells.mjs"]
    scripts_npc_opportune_dodge_mjs["npc-opportune-dodge.mjs"]
    scripts_pathfinding_mjs["pathfinding.mjs"]
    scripts_persistent_damage_taken_mjs["persistent-damage-taken.mjs"]
  end
  scripts_action_restriction_install_mjs --> scripts_action_restriction_mjs
  scripts_action_restriction_install_mjs --> scripts_steal_breath_mjs
  scripts_action_restriction_install_mjs --> scripts_save_outcome_hooks_mjs
  scripts_action_restriction_install_mjs --> scripts_dungeon_combat_mjs
  scripts_action_restriction_install_mjs --> scripts_troop_combatants_mjs
  scripts_action_tracker_log_mjs --> scripts_troop_segments_mjs
  scripts_affliction_clock_mjs --> scripts_afflictions_mjs
  scripts_affliction_halt_mjs --> scripts_light_model_mjs
  scripts_affliction_halt_mjs --> scripts_light_adapter_mjs
  scripts_afflictions_mjs --> scripts_flag_write_mjs
  scripts_afflictions_mjs --> scripts_curse_mjs
  scripts_afflictions_mjs --> scripts_affliction_halt_mjs
  scripts_agent_action_display_mjs --> scripts_agent_candidates_mjs
  scripts_agent_action_display_mjs --> scripts_ui_ai_decision_details_mjs
  scripts_agent_candidates_mjs --> scripts_troop_area_fanout_mjs
  scripts_agent_candidates_mjs --> scripts_vocabulary_caps_mjs
  scripts_agent_candidates_mjs --> scripts_restricted_quickened_merge_mjs
  scripts_agent_candidates_mjs --> scripts_npc_summon_vocabulary_mjs
  scripts_agent_candidates_mjs --> scripts_two_element_infusion_mjs
  scripts_agent_candidates_mjs --> scripts_spellshape_pending_mjs
  scripts_agent_candidates_mjs --> scripts_strike_target_riders_mjs
  scripts_agent_candidates_mjs --> scripts_escape_block_mjs
  scripts_agent_candidates_mjs --> scripts_stride_refusal_mjs
  scripts_agent_candidates_mjs --> scripts_immobilized_candidates_mjs
  scripts_agent_candidates_mjs --> scripts_offer_trace_mjs
  scripts_agent_candidates_mjs --> scripts_area_geometry_note_mjs
  scripts_agent_candidates_mjs --> scripts_cast_derived_choices_mjs
  scripts_agent_candidates_mjs --> scripts_power_source_mjs
  scripts_agent_feature_state_mjs --> scripts_firearm_state_mjs
  scripts_agent_feature_state_mjs --> scripts_spellstrike_mjs
  scripts_ai_action_digest_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ai_action_digest_mjs --> scripts_agent_action_display_mjs
  scripts_ai_action_digest_mjs --> scripts_ui_ai_decision_details_mjs
  scripts_ai_history_download_mjs --> scripts_ai_history_export_mjs
  scripts_ai_history_download_mjs --> scripts_ai_history_store_mjs
  scripts_ai_history_download_mjs --> scripts_dungeon_runner_mjs
  scripts_ai_history_export_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ai_history_export_mjs --> scripts_ui_ai_decision_details_mjs
  scripts_ai_history_journal_controls_mjs --> scripts_ai_history_download_mjs
  scripts_ai_history_journal_controls_mjs --> scripts_ai_history_pages_mjs
  scripts_ai_history_journal_controls_mjs --> scripts_ai_history_store_mjs
  scripts_ai_history_journals_mjs --> scripts_ai_history_pages_mjs
  scripts_ai_history_journals_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ai_history_pages_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ai_history_pages_mjs --> scripts_ui_ai_decision_details_mjs
  scripts_ai_history_store_mjs --> scripts_ai_history_journals_mjs
  scripts_ai_history_store_mjs --> scripts_ai_history_pages_mjs
  scripts_air_counter_mjs --> scripts_placement_mjs
  scripts_ally_event_targets_mjs --> scripts_creature_events_mjs
  scripts_ally_event_targets_mjs --> scripts_combat_primitives_mjs
  scripts_ally_move_reactions_mjs --> scripts_troop_reach_mjs
  scripts_ally_move_reactions_mjs --> scripts_npc_reactions_mjs
  scripts_ally_move_reactions_mjs --> scripts_npc_reactions_death_mjs
  scripts_ally_move_reactions_mjs --> scripts_combat_leaves_3_mjs
  scripts_ally_move_reactions_mjs --> scripts_combat_leaves_4_mjs
  scripts_ally_move_reactions_mjs --> scripts_combat_leaves_mjs
  scripts_ally_move_reactions_mjs --> scripts_combat_primitives_mjs
  scripts_ally_move_reactions_mjs --> scripts_placement_mjs
  scripts_ally_move_reactions_mjs --> scripts_ostovite_chariot_mjs
  scripts_ally_move_reactions_mjs --> scripts_incoming_attack_lifecycle_mjs
  scripts_ally_reaction_grants_mjs --> scripts_troop_reach_mjs
  scripts_ally_reaction_grants_mjs --> scripts_npc_prose_table_mjs
  scripts_ally_reaction_grants_mjs --> scripts_npc_step_mjs
  scripts_ally_reaction_grants_mjs --> scripts_offer_trace_mjs
  scripts_ambient_runtime_mjs --> scripts_ambient_sound_mjs
  scripts_ambient_runtime_mjs --> scripts_sound_pack_maps_mjs
  scripts_ambient_sound_mjs --> scripts_environments_mjs
  scripts_ambient_sound_mjs --> scripts_prng_mjs
  scripts_ambient_sound_mjs --> scripts_sound_slots_mjs
  scripts_antagonize_mjs --> scripts_stealth_detection_mjs
  scripts_antagonize_mjs --> scripts_remorseless_lash_mjs
  scripts_arcane_cascade_type_mjs --> scripts_spellstrike_mjs
  scripts_arcane_cascade_type_mjs --> scripts_meteoric_spellstrike_mjs
  scripts_arcane_cascade_type_mjs --> scripts_clear_flag_mjs
  scripts_arcane_consumption_item_mjs --> scripts_counteract_mjs
  scripts_arcane_consumption_item_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_arcane_consumption_item_mjs --> scripts_npc_counteract_targets_mjs
  scripts_arcane_consumption_item_mjs --> scripts_combat_primitives_mjs
  scripts_arcane_shroud_mjs --> scripts_npc_prose_table_mjs
  scripts_arcane_shroud_mjs --> scripts_condition_uuid_mjs
  scripts_arcane_shroud_mjs --> scripts_sustaining_steel_mjs
  scripts_area_geometry_note_mjs --> scripts_troop_segments_mjs
  scripts_area_move_mjs --> scripts_unarmed_escape_mjs
  scripts_area_move_mjs --> scripts_escape_map_mjs
  scripts_area_move_mjs --> scripts_bond_mjs
  scripts_area_move_mjs --> scripts_troop_segments_mjs
  scripts_area_move_mjs --> scripts_troop_forced_moves_mjs
  scripts_area_move_mjs --> scripts_troop_far_edge_mjs
  scripts_art_module_migration_mjs --> scripts_art_module_mjs
  scripts_attach_record_mjs --> scripts_force_hostility_mjs
  scripts_attach_record_mjs --> scripts_area_move_mjs
  scripts_attach_rider_mjs --> scripts_save_speaker_combatant_mjs
  scripts_attach_rider_mjs --> scripts_npc_attach_mjs
  scripts_attach_rider_mjs --> scripts_attach_record_mjs
  scripts_attach_rider_mjs --> scripts_condition_uuid_mjs
  scripts_attach_rider_mjs --> scripts_area_move_mjs
  scripts_attach_rider_mjs --> scripts_placement_mjs
  scripts_attach_rider_mjs --> scripts_pathfinding_mjs
  scripts_attach_rider_mjs --> scripts_combat_primitives_mjs
  scripts_attach_rider_mjs --> scripts_escape_block_mjs
  scripts_attach_rider_mjs --> scripts_unarmed_escape_mjs
  scripts_attach_rider_mjs --> scripts_troop_combatants_mjs
  scripts_attach_rider_mjs --> scripts_scripted_move_mjs
  scripts_aura_heal_mjs --> scripts_npc_prose_table_mjs
  scripts_aura_heal_mjs --> scripts_npc_aura_save_mjs
  scripts_aura_heal_mjs --> scripts_npc_aura_enter_mjs
  scripts_aura_heal_mjs --> scripts_troop_combatants_mjs
  scripts_aura_heal_mjs --> scripts_npc_regeneration_mjs
  scripts_aura_heal_mjs --> scripts_token_destination_mjs
  scripts_aura_linked_save_mjs --> scripts_counteract_mjs
  scripts_aura_linked_save_mjs --> scripts_controlled_creature_mjs
  scripts_aura_overlay_mjs --> scripts_placement_mjs
  scripts_aura_source_mjs --> scripts_prose_zones_mjs
  scripts_aura_source_mjs --> scripts_clear_flag_mjs
  scripts_barrier_shield_mjs --> scripts_npc_prose_table_mjs
  scripts_battle_form_spells_mjs --> scripts_npc_prose_table_mjs
  scripts_battle_form_spells_mjs --> scripts_battle_form_mjs
  scripts_battle_form_spells_mjs --> scripts_feat_effect_choices_mjs
  scripts_battle_form_spells_mjs --> scripts_form_state_mjs
  scripts_battle_form_spells_mjs --> scripts_npc_battle_form_mjs
  scripts_battle_form_spells_mjs --> scripts_agent_candidates_mjs
  scripts_battle_form_mjs --> scripts_marked_target_requirements_mjs
  scripts_battle_form_mjs --> scripts_pathfinding_mjs
  scripts_battle_form_mjs --> scripts_placement_mjs
  scripts_battle_medicine_mjs --> scripts_roll_for_actor_mjs
  scripts_battle_medicine_mjs --> scripts_npc_prose_table_mjs
  scripts_battle_medicine_mjs --> scripts_combat_primitives_mjs
  scripts_battle_medicine_mjs --> scripts_force_hostility_mjs
  scripts_battle_medicine_mjs --> scripts_npc_own_state_apply_mjs
  scripts_battle_medicine_mjs --> scripts_devoted_guardian_mjs
  scripts_battle_medicine_mjs --> scripts_heal_args_mjs
  scripts_battle_medicine_mjs --> scripts_troop_combatants_mjs
  scripts_blast_attack_parity_mjs --> scripts_blast_reactions_mjs
  scripts_bleed_lock_mjs --> scripts_light_adapter_mjs
  scripts_bleed_lock_mjs --> scripts_check_roll_intercept_mjs
  scripts_blindheim_light_mjs --> scripts_npc_prose_table_mjs
  scripts_blindheim_light_mjs --> scripts_troop_combatants_mjs
  scripts_blindheim_light_mjs --> scripts_troop_segments_mjs
  scripts_blindheim_light_mjs --> scripts_troop_far_edge_mjs
  scripts_blindheim_light_mjs --> scripts_npc_condition_expiry_mjs
  scripts_blindheim_light_mjs --> scripts_token_destination_mjs
  scripts_blood_engorged_mjs --> scripts_npc_prose_table_mjs
  scripts_blood_engorged_mjs --> scripts_combat_primitives_mjs
  scripts_blood_engorged_mjs --> scripts_mandible_frenzy_mjs
  scripts_blood_engorged_mjs --> scripts_combat_leaves_2_mjs
  scripts_blood_engorged_mjs --> scripts_npc_trample_mjs
  scripts_blood_engorged_mjs --> scripts_area_damage_option_mjs
  scripts_blood_engorged_mjs --> scripts_troop_segments_mjs
  scripts_blood_target_mjs --> scripts_npc_strike_shapes_mjs
  scripts_bond_lifecycle_mjs --> scripts_hash_gate_miss_mjs
  scripts_bond_lifecycle_mjs --> scripts_npc_prose_table_mjs
  scripts_bond_lifecycle_mjs --> scripts_bond_mjs
  scripts_bond_lifecycle_mjs --> scripts_guardian_defenses_mjs
  scripts_bond_lifecycle_mjs --> scripts_combat_leaves_mjs
  scripts_bond_lifecycle_mjs --> scripts_combat_primitives_mjs
  scripts_bond_lifecycle_mjs --> scripts_placement_mjs
  scripts_bond_lifecycle_mjs --> scripts_pathfinding_mjs
  scripts_bond_lifecycle_mjs --> scripts_share_life_mjs
  scripts_bond_lifecycle_mjs --> scripts_clear_flag_mjs
  scripts_bond_lifecycle_mjs --> scripts_scripted_move_mjs
  scripts_bond_mjs --> scripts_clear_flag_mjs
  scripts_bore_into_brain_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_bore_into_brain_mjs --> scripts_effect_trait_immunity_mjs
  scripts_bore_into_brain_mjs --> scripts_troop_segments_mjs
  scripts_brand_of_impenitent_mjs --> scripts_combat_primitives_mjs
  scripts_brand_of_impenitent_mjs --> scripts_suspend_soul_mjs
  scripts_brand_of_impenitent_mjs --> scripts_npc_skill_reactions_mjs
  scripts_breath_hooks_mjs --> scripts_save_outcome_effects_mjs
  scripts_breath_hooks_mjs --> scripts_breath_math_mjs
  scripts_breath_hooks_mjs --> scripts_troop_segments_mjs
  scripts_burst_frequency_mjs --> scripts_frequency_refill_mjs
  scripts_burst_frequency_mjs --> scripts_npc_gated_self_mjs
  scripts_burst_riders_mjs --> scripts_hazard_routine_save_mjs
  scripts_called_shot_mjs --> scripts_firearm_state_mjs
  scripts_called_shot_mjs --> scripts_fly_speed_mjs
  scripts_called_shot_mjs --> scripts_condition_uuid_mjs
  scripts_called_shot_mjs --> scripts_stunning_blows_mjs
  scripts_called_shot_mjs --> scripts_combat_scoped_effect_mjs
  scripts_called_shot_mjs --> scripts_troop_segments_mjs
  scripts_carry_landing_mjs --> scripts_terrain_mjs
  scripts_carry_landing_mjs --> scripts_placement_mjs
  scripts_cast_debuff_degree_route_mjs --> scripts_spell_degree_cast_mjs
  scripts_cast_debuff_degree_route_mjs --> scripts_combat_leaves_mjs
  scripts_cat_fall_mjs --> scripts_npc_prose_table_mjs
  scripts_change_characters_logic_mjs --> scripts_npc_prose_table_mjs
  scripts_change_characters_mjs --> scripts_change_characters_logic_mjs
  scripts_change_characters_mjs --> scripts_clear_flag_mjs
  scripts_chant_rider_mjs --> scripts_linked_effect_mjs
  scripts_chaotic_spell_mjs --> scripts_spellshape_pending_mjs
  scripts_chaotic_spell_mjs --> scripts_roll_for_actor_mjs
  scripts_chaotic_spell_mjs --> scripts_troop_segments_mjs
  scripts_chaotic_spell_mjs --> scripts_combat_scoped_effect_mjs
  scripts_character_reaction_feats_mjs --> scripts_npc_reaction_triggers_mjs
  scripts_character_reaction_feats_mjs --> scripts_marked_target_requirements_mjs
  scripts_character_reaction_feats_mjs --> scripts_feat_requirement_predicates_mjs
  scripts_character_reaction_feats_mjs --> scripts_feat_action_shapes_mjs
  scripts_character_reaction_feats_mjs --> scripts_npc_reaction_text_mjs
  scripts_character_reaction_feats_mjs --> scripts_character_reaction_overrides_mjs
  scripts_character_reaction_overrides_mjs --> scripts_npc_reaction_text_mjs
  scripts_check_roll_install_mjs --> scripts_check_roll_intercept_mjs
  scripts_check_roll_install_mjs --> scripts_bleed_lock_mjs
  scripts_check_roll_install_mjs --> scripts_unveil_secret_mjs
  scripts_check_roll_install_mjs --> scripts_mythic_points_mjs
  scripts_check_roll_install_mjs --> scripts_dungeon_combat_mjs
  scripts_check_roll_install_mjs --> scripts_npc_skill_reaction_rolls_mjs
  scripts_check_roll_install_mjs --> scripts_reaction_intercept_mjs
  scripts_check_roll_intercept_mjs --> scripts_grit_and_tenacity_mjs
  scripts_check_roll_intercept_mjs --> scripts_npc_reactions_saves_mjs
  scripts_check_roll_intercept_mjs --> scripts_mythic_points_mjs
  scripts_check_roll_intercept_mjs --> scripts_unveil_secret_mjs
  scripts_check_roll_intercept_mjs --> scripts_blast_reactions_mjs
  scripts_check_roll_intercept_mjs --> scripts_npc_reactions_mjs
  scripts_check_roll_intercept_mjs --> scripts_troop_combatants_mjs
  scripts_choice_prompts_mjs --> scripts_agent_seat_mjs
  scripts_choice_prompts_mjs --> scripts_dialog_deadline_mjs
  scripts_clear_as_air_feat_mjs --> scripts_feat_action_shapes_mjs
  scripts_clear_as_air_feat_mjs --> scripts_combat_primitives_mjs
  scripts_clear_as_air_feat_mjs --> scripts_combat_leaves_mjs
  scripts_clear_as_air_feat_mjs --> scripts_antagonize_mjs
  scripts_clear_as_air_feat_mjs --> scripts_module_roll_marker_mjs
  scripts_clear_as_air_feat_mjs --> scripts_kinetic_overflow_mjs
  scripts_clear_as_air_feat_mjs --> scripts_impulse_sustain_mjs
  scripts_clear_as_air_feat_mjs --> scripts_clear_as_air_mjs
  scripts_clear_as_air_mjs --> scripts_npc_prose_table_mjs
  scripts_clear_as_air_mjs --> scripts_combat_scoped_effect_mjs
  scripts_combat_ability_reactions_mjs --> scripts_troop_reach_mjs
  scripts_combat_ability_reactions_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_combat_ability_reactions_mjs --> scripts_trigger_timed_live_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_coupled_conditions_mjs
  scripts_combat_ability_reactions_mjs --> scripts_foundry_api_mjs
  scripts_combat_ability_reactions_mjs --> scripts_dungeon_runner_mjs
  scripts_combat_ability_reactions_mjs --> scripts_agent_candidates_mjs
  scripts_combat_ability_reactions_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_initiative_spells_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_own_event_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_choose_one_mjs
  scripts_combat_ability_reactions_mjs --> scripts_flyer_takeoff_mjs
  scripts_combat_ability_reactions_mjs --> scripts_flyer_fall_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_degree_effect_item_mjs
  scripts_combat_ability_reactions_mjs --> scripts_giant_ant_army_mjs
  scripts_combat_ability_reactions_mjs --> scripts_heal_args_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_strike_shapes_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_area_heal_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_spell_outcome_mjs
  scripts_combat_ability_reactions_mjs --> scripts_curse_mjs
  scripts_combat_ability_reactions_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_ability_reactions_mjs --> scripts_save_outcome_hooks_mjs
  scripts_combat_ability_reactions_mjs --> scripts_sustained_effects_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_prose_table_mjs
  scripts_combat_ability_reactions_mjs --> scripts_afflictions_mjs
  scripts_combat_ability_reactions_mjs --> scripts_form_giggles_mjs
  scripts_combat_ability_reactions_mjs --> scripts_prose_zones_mjs
  scripts_combat_ability_reactions_mjs --> scripts_trigger_rune_mjs
  scripts_combat_ability_reactions_mjs --> scripts_carry_landing_mjs
  scripts_combat_ability_reactions_mjs --> scripts_area_move_mjs
  scripts_combat_ability_reactions_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_ability_reactions_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_ability_reactions_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_combat_ability_reactions_mjs --> scripts_chaotic_spell_mjs
  scripts_combat_ability_reactions_mjs --> scripts_imprison_turn_mjs
  scripts_combat_ability_reactions_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_ability_reactions_mjs --> scripts_mount_fall_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_reactions_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_reactions_death_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_reactions_ally_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_reactions_spells_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_ambush_mjs
  scripts_combat_ability_reactions_mjs --> scripts_gunslinger_ally_reactions_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_glide_mjs
  scripts_combat_ability_reactions_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_combat_ability_reactions_mjs --> scripts_ended_by_gm_card_mjs
  scripts_combat_ability_reactions_mjs --> scripts_condition_timers_mjs
  scripts_combat_ability_reactions_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_ability_reactions_mjs --> scripts_troop_segments_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_condition_reads_mjs
  scripts_combat_ability_reactions_mjs --> scripts_stealth_detection_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_primitives_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_leaves_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_seams_mjs
  scripts_combat_ability_reactions_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_ability_reactions_mjs --> scripts_damage_reactions_mjs
  scripts_combat_agent_loop_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_agent_loop_mjs --> scripts_troop_segments_mjs
  scripts_combat_agent_loop_mjs --> scripts_stride_refusal_mjs
  scripts_combat_agent_loop_mjs --> scripts_mist_escape_mjs
  scripts_combat_agent_loop_mjs --> scripts_mist_escape_runtime_mjs
  scripts_combat_agent_loop_mjs --> scripts_scratch_hold_ai_mjs
  scripts_combat_agent_loop_mjs --> scripts_forced_actions_mjs
  scripts_combat_agent_loop_mjs --> scripts_agent_candidates_mjs
  scripts_combat_agent_loop_mjs --> scripts_strike_damage_dealt_mjs
  scripts_combat_agent_loop_mjs --> scripts_setup_timing_mjs
  scripts_combat_agent_loop_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_agent_loop_mjs --> scripts_spells_in_play_turn_mjs
  scripts_combat_agent_loop_mjs --> scripts_flyer_takeoff_mjs
  scripts_combat_agent_loop_mjs --> scripts_flyer_fall_mjs
  scripts_combat_agent_loop_mjs --> scripts_mount_land_mjs
  scripts_combat_agent_loop_mjs --> scripts_controlled_creature_mjs
  scripts_combat_agent_loop_mjs --> scripts_controlled_creature_turn_mjs
  scripts_combat_agent_loop_mjs --> scripts_attach_rider_mjs
  scripts_combat_agent_loop_mjs --> scripts_escape_grab_mjs
  scripts_combat_agent_loop_mjs --> scripts_escape_crit_fail_reaction_mjs
  scripts_combat_agent_loop_mjs --> scripts_heuristic_spellstrike_mjs
  scripts_combat_agent_loop_mjs --> scripts_soul_confirm_mjs
  scripts_combat_agent_loop_mjs --> scripts_npc_dying_abilities_mjs
  scripts_combat_agent_loop_mjs --> scripts_inhabit_body_mjs
  scripts_combat_agent_loop_mjs --> scripts_flash_web_mjs
  scripts_combat_agent_loop_mjs --> scripts_steal_breath_mjs
  scripts_combat_agent_loop_mjs --> scripts_save_outcome_hooks_mjs
  scripts_combat_agent_loop_mjs --> scripts_sustained_effects_mjs
  scripts_combat_agent_loop_mjs --> scripts_form_state_mjs
  scripts_combat_agent_loop_mjs --> scripts_light_of_avarice_retch_mjs
  scripts_combat_agent_loop_mjs --> scripts_npc_rage_execute_mjs
  scripts_combat_agent_loop_mjs --> scripts_area_move_mjs
  scripts_combat_agent_loop_mjs --> scripts_agent_service_client_mjs
  scripts_combat_agent_loop_mjs --> scripts_hazard_turn_mjs
  scripts_combat_agent_loop_mjs --> scripts_hazard_turn_runtime_mjs
  scripts_combat_agent_loop_mjs --> scripts_ui_ai_decision_details_mjs
  scripts_combat_agent_loop_mjs --> scripts_guardian_defenses_mjs
  scripts_combat_agent_loop_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_agent_loop_mjs --> scripts_spellshape_state_mjs
  scripts_combat_agent_loop_mjs --> scripts_energy_ablation_mjs
  scripts_combat_agent_loop_mjs --> scripts_spellshape_extra_targets_mjs
  scripts_combat_agent_loop_mjs --> scripts_antagonize_mjs
  scripts_combat_agent_loop_mjs --> scripts_clear_as_air_feat_mjs
  scripts_combat_agent_loop_mjs --> scripts_kinetic_overflow_mjs
  scripts_combat_agent_loop_mjs --> scripts_battle_form_spells_mjs
  scripts_combat_agent_loop_mjs --> scripts_shield_cantrip_mjs
  scripts_combat_agent_loop_mjs --> scripts_command_companion_mjs
  scripts_combat_agent_loop_mjs --> scripts_barrier_shield_mjs
  scripts_combat_agent_loop_mjs --> scripts_smoke_cone_execute_mjs
  scripts_combat_agent_loop_mjs --> scripts_npc_ended_by_execute_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_primitives_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_leaves_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_seams_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_strike_reactions_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_death_and_movement_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_strike_executors_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_npc_abilities_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_self_and_casts_mjs
  scripts_combat_agent_loop_mjs --> scripts_combat_agent_turn_mjs
  scripts_combat_agent_loop_mjs --> scripts_scratch_burst_center_mjs
  scripts_combat_agent_turn_mjs --> scripts_technology_control_combat_mjs
  scripts_combat_agent_turn_mjs --> scripts_stride_refusal_mjs
  scripts_combat_agent_turn_mjs --> scripts_mist_escape_mjs
  scripts_combat_agent_turn_mjs --> scripts_corpselight_mjs
  scripts_combat_agent_turn_mjs --> scripts_dungeon_runner_mjs
  scripts_combat_agent_turn_mjs --> scripts_strategic_assessment_mjs
  scripts_combat_agent_turn_mjs --> scripts_scratch_hold_ai_mjs
  scripts_combat_agent_turn_mjs --> scripts_agent_candidates_mjs
  scripts_combat_agent_turn_mjs --> scripts_setup_timing_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_move_parse_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_strike_save_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_move_save_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_powerful_dive_mjs
  scripts_combat_agent_turn_mjs --> scripts_flyer_takeoff_mjs
  scripts_combat_agent_turn_mjs --> scripts_flyer_fall_mjs
  scripts_combat_agent_turn_mjs --> scripts_mount_land_mjs
  scripts_combat_agent_turn_mjs --> scripts_hat_toss_mjs
  scripts_combat_agent_turn_mjs --> scripts_controlled_creature_mjs
  scripts_combat_agent_turn_mjs --> scripts_controlled_creature_turn_mjs
  scripts_combat_agent_turn_mjs --> scripts_strike_target_riders_mjs
  scripts_combat_agent_turn_mjs --> scripts_grab_limb_holds_mjs
  scripts_combat_agent_turn_mjs --> scripts_suspend_soul_mjs
  scripts_combat_agent_turn_mjs --> scripts_pleroma_spheres_mjs
  scripts_combat_agent_turn_mjs --> scripts_bond_lifecycle_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_fire_abilities_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_swallow_mjs
  scripts_combat_agent_turn_mjs --> scripts_light_adapter_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_strike_shapes_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_spell_riders_mjs
  scripts_combat_agent_turn_mjs --> scripts_dispelling_spellstrike_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_agent_turn_mjs --> scripts_inhabit_body_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_spell_outcome_mjs
  scripts_combat_agent_turn_mjs --> scripts_steal_breath_mjs
  scripts_combat_agent_turn_mjs --> scripts_save_outcome_hooks_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_summon_vocabulary_mjs
  scripts_combat_agent_turn_mjs --> scripts_form_state_mjs
  scripts_combat_agent_turn_mjs --> scripts_creature_events_mjs
  scripts_combat_agent_turn_mjs --> scripts_light_of_avarice_retch_mjs
  scripts_combat_agent_turn_mjs --> scripts_inline_dc_bonus_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_rage_execute_mjs
  scripts_combat_agent_turn_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_agent_turn_mjs --> scripts_targeted_feat_actions_mjs
  scripts_combat_agent_turn_mjs --> scripts_cover_fire_mjs
  scripts_combat_agent_turn_mjs --> scripts_devoted_guardian_mjs
  scripts_combat_agent_turn_mjs --> scripts_guardian_defenses_mjs
  scripts_combat_agent_turn_mjs --> scripts_battle_medicine_mjs
  scripts_combat_agent_turn_mjs --> scripts_no_cause_for_alarm_mjs
  scripts_combat_agent_turn_mjs --> scripts_fated_duel_feat_mjs
  scripts_combat_agent_turn_mjs --> scripts_fated_duel_guards_mjs
  scripts_combat_agent_turn_mjs --> scripts_spellshape_state_mjs
  scripts_combat_agent_turn_mjs --> scripts_spellshape_extra_targets_mjs
  scripts_combat_agent_turn_mjs --> scripts_energy_ablation_mjs
  scripts_combat_agent_turn_mjs --> scripts_clear_as_air_feat_mjs
  scripts_combat_agent_turn_mjs --> scripts_fresh_produce_feat_mjs
  scripts_combat_agent_turn_mjs --> scripts_elemental_blast_mjs
  scripts_combat_agent_turn_mjs --> scripts_two_element_blast_mjs
  scripts_combat_agent_turn_mjs --> scripts_conflagration_walk_feat_mjs
  scripts_combat_agent_turn_mjs --> scripts_rocketing_strafe_pistol_mjs
  scripts_combat_agent_turn_mjs --> scripts_stat_block_firearm_mjs
  scripts_combat_agent_turn_mjs --> scripts_trick_shot_mjs
  scripts_combat_agent_turn_mjs --> scripts_spellstrike_recharge_feats_mjs
  scripts_combat_agent_turn_mjs --> scripts_battle_form_spells_mjs
  scripts_combat_agent_turn_mjs --> scripts_shield_cantrip_mjs
  scripts_combat_agent_turn_mjs --> scripts_command_companion_mjs
  scripts_combat_agent_turn_mjs --> scripts_wall_of_fire_execute_mjs
  scripts_combat_agent_turn_mjs --> scripts_dropped_weapon_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_ongoing_execute_mjs
  scripts_combat_agent_turn_mjs --> scripts_sound_mimicry_mjs
  scripts_combat_agent_turn_mjs --> scripts_npc_ended_by_mjs
  scripts_combat_agent_turn_mjs --> scripts_blindheim_light_mjs
  scripts_combat_agent_turn_mjs --> scripts_troop_segments_mjs
  scripts_combat_agent_turn_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_agent_turn_mjs --> scripts_troop_reach_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_condition_reads_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_primitives_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_leaves_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_seams_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_strike_reactions_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_death_and_movement_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_strike_executors_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_npc_abilities_mjs
  scripts_combat_agent_turn_mjs --> scripts_combat_self_and_casts_mjs
  scripts_combat_base_reactions_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_combat_base_reactions_mjs --> scripts_trigger_timed_live_mjs
  scripts_combat_base_reactions_mjs --> scripts_technology_control_combat_mjs
  scripts_combat_base_reactions_mjs --> scripts_panic_the_dead_hooks_mjs
  scripts_combat_base_reactions_mjs --> scripts_grit_and_tenacity_mjs
  scripts_combat_base_reactions_mjs --> scripts_foundry_api_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_rewards_mjs
  scripts_combat_base_reactions_mjs --> scripts_scratch_rewards_mjs
  scripts_combat_base_reactions_mjs --> scripts_module_actor_folder_mjs
  scripts_combat_base_reactions_mjs --> scripts_agent_candidates_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_move_parse_mjs
  scripts_combat_base_reactions_mjs --> scripts_controlled_creature_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_marked_target_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_marked_target_apply_mjs
  scripts_combat_base_reactions_mjs --> scripts_strike_equipment_riders_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_self_parse_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_condition_expiry_mjs
  scripts_combat_base_reactions_mjs --> scripts_soul_confirm_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_summon_parse_mjs
  scripts_combat_base_reactions_mjs --> scripts_mount_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_prose_table_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_prose_execute_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_summon_mjs
  scripts_combat_base_reactions_mjs --> scripts_token_walk_mjs
  scripts_combat_base_reactions_mjs --> scripts_cat_fall_mjs
  scripts_combat_base_reactions_mjs --> scripts_carry_landing_mjs
  scripts_combat_base_reactions_mjs --> scripts_area_move_mjs
  scripts_combat_base_reactions_mjs --> scripts_treasure_mjs
  scripts_combat_base_reactions_mjs --> scripts_force_loot_mjs
  scripts_combat_base_reactions_mjs --> scripts_encounter_scene_mjs
  scripts_combat_base_reactions_mjs --> scripts_cover_items_mjs
  scripts_combat_base_reactions_mjs --> scripts_cover_calc_mjs
  scripts_combat_base_reactions_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_base_reactions_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_base_reactions_mjs --> scripts_trap_combat_mjs
  scripts_combat_base_reactions_mjs --> scripts_damage_delta_mjs
  scripts_combat_base_reactions_mjs --> scripts_hazard_turn_mjs
  scripts_combat_base_reactions_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_combat_base_reactions_mjs --> scripts_toss_move_mjs
  scripts_combat_base_reactions_mjs --> scripts_kinetic_state_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_reactions_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_reactions_bespoke_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_reactions_saves_mjs
  scripts_combat_base_reactions_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_reactions_spells_mjs
  scripts_combat_base_reactions_mjs --> scripts_enemy_choice_mjs
  scripts_combat_base_reactions_mjs --> scripts_npc_reactions_ally_mjs
  scripts_combat_base_reactions_mjs --> scripts_troop_segments_mjs
  scripts_combat_base_reactions_mjs --> scripts_triggering_damage_type_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_condition_reads_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_primitives_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_leaves_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_base_reactions_mjs --> scripts_troop_combatants_mjs
  scripts_combat_base_reactions_mjs --> scripts_area_effect_option_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_seams_mjs
  scripts_combat_base_reactions_mjs --> scripts_combatant_leave_mjs
  scripts_combat_base_reactions_mjs --> scripts_combat_state_mjs
  scripts_combat_condition_reads_mjs --> scripts_troop_segments_mjs
  scripts_combat_death_and_movement_mjs --> scripts_troop_reach_mjs
  scripts_combat_death_and_movement_mjs --> scripts_hazard_hp_mjs
  scripts_combat_death_and_movement_mjs --> scripts_corpselight_hooks_mjs
  scripts_combat_death_and_movement_mjs --> scripts_mist_escape_mjs
  scripts_combat_death_and_movement_mjs --> scripts_mist_escape_runtime_mjs
  scripts_combat_death_and_movement_mjs --> scripts_player_initiative_mjs
  scripts_combat_death_and_movement_mjs --> scripts_dungeon_runner_mjs
  scripts_combat_death_and_movement_mjs --> scripts_agent_candidates_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_regeneration_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_combat_death_and_movement_mjs --> scripts_death_not_offered_log_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_leaves_mjs
  scripts_combat_death_and_movement_mjs --> scripts_attach_rider_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_check_recall_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_check_marks_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_step_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_check_self_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_check_abilities_mjs
  scripts_combat_death_and_movement_mjs --> scripts_module_off_guard_effect_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_move_trailing_mjs
  scripts_combat_death_and_movement_mjs --> scripts_hear_and_understand_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_brain_collect_mjs
  scripts_combat_death_and_movement_mjs --> scripts_pc_corpses_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_death_and_movement_mjs --> scripts_timed_setup_flags_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_suspended_effects_mjs
  scripts_combat_death_and_movement_mjs --> scripts_corpses_mjs
  scripts_combat_death_and_movement_mjs --> scripts_form_state_mjs
  scripts_combat_death_and_movement_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_death_and_movement_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_death_and_movement_mjs --> scripts_trap_combat_mjs
  scripts_combat_death_and_movement_mjs --> scripts_feat_action_overrides_mjs
  scripts_combat_death_and_movement_mjs --> scripts_feint_off_guard_effect_mjs
  scripts_combat_death_and_movement_mjs --> scripts_fated_duel_guards_mjs
  scripts_combat_death_and_movement_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_death_and_movement_mjs --> scripts_ally_move_reactions_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_reactions_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_opportune_dodge_mjs
  scripts_combat_death_and_movement_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_reactions_other_death_mjs
  scripts_combat_death_and_movement_mjs --> scripts_ostovite_chariot_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_ambush_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_glide_mjs
  scripts_combat_death_and_movement_mjs --> scripts_diabolic_impalement_mjs
  scripts_combat_death_and_movement_mjs --> scripts_npc_glide_mjs
  scripts_combat_death_and_movement_mjs --> scripts_troop_segments_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_primitives_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_leaves_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_death_and_movement_mjs --> scripts_troop_combatants_mjs
  scripts_combat_death_and_movement_mjs --> scripts_clear_flag_mjs
  scripts_combat_death_and_movement_mjs --> scripts_sequence_strike_fields_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_seams_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_death_and_movement_mjs --> scripts_combat_strike_reactions_mjs
  scripts_combat_glide_mjs --> scripts_troop_reach_mjs
  scripts_combat_glide_mjs --> scripts_npc_glide_mjs
  scripts_combat_glide_mjs --> scripts_area_move_mjs
  scripts_combat_glide_mjs --> scripts_cat_fall_mjs
  scripts_combat_glide_mjs --> scripts_clear_flag_mjs
  scripts_combat_glide_mjs --> scripts_scripted_move_mjs
  scripts_combat_leaves_2_mjs --> scripts_reaction_prompt_diagnostics_mjs
  scripts_combat_leaves_2_mjs --> scripts_battle_form_mjs
  scripts_combat_leaves_2_mjs --> scripts_marked_target_requirements_mjs
  scripts_combat_leaves_2_mjs --> scripts_damage_types_taken_mjs
  scripts_combat_leaves_2_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_leaves_2_mjs --> scripts_hazard_action_trigger_mjs
  scripts_combat_leaves_2_mjs --> scripts_hazard_action_trigger_mjs
  scripts_combat_leaves_2_mjs --> scripts_flyer_fall_mjs
  scripts_combat_leaves_2_mjs --> scripts_arcane_shroud_mjs
  scripts_combat_leaves_2_mjs --> scripts_force_hostility_mjs
  scripts_combat_leaves_2_mjs --> scripts_controlled_creature_mjs
  scripts_combat_leaves_2_mjs --> scripts_escape_block_mjs
  scripts_combat_leaves_2_mjs --> scripts_unarmed_escape_mjs
  scripts_combat_leaves_2_mjs --> scripts_dungeon_runner_mjs
  scripts_combat_leaves_2_mjs --> scripts_strategic_assessment_mjs
  scripts_combat_leaves_2_mjs --> scripts_agent_candidates_mjs
  scripts_combat_leaves_2_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_leaves_2_mjs --> scripts_troop_far_edge_mjs
  scripts_combat_leaves_2_mjs --> scripts_troop_segments_mjs
  scripts_combat_leaves_2_mjs --> scripts_area_geometry_note_mjs
  scripts_combat_leaves_2_mjs --> scripts_troop_combatants_mjs
  scripts_combat_leaves_2_mjs --> scripts_undying_myth_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_initiative_actions_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_own_event_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_choose_one_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_nearby_creature_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_drain_apply_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_grab_save_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_marked_target_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_check_marks_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_gated_self_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_check_abilities_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_fire_abilities_mjs
  scripts_combat_leaves_2_mjs --> scripts_terrain_mjs
  scripts_combat_leaves_2_mjs --> scripts_magical_darkness_mjs
  scripts_combat_leaves_2_mjs --> scripts_terrain_modes_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_trample_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_counteract_targets_mjs
  scripts_combat_leaves_2_mjs --> scripts_hear_and_understand_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_dying_abilities_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_suspended_effects_mjs
  scripts_combat_leaves_2_mjs --> scripts_corpses_mjs
  scripts_combat_leaves_2_mjs --> scripts_submerged_regions_mjs
  scripts_combat_leaves_2_mjs --> scripts_curse_mjs
  scripts_combat_leaves_2_mjs --> scripts_unveil_secret_mjs
  scripts_combat_leaves_2_mjs --> scripts_immunity_effect_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_combat_leaves_2_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_leaves_2_mjs --> scripts_sustained_effects_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_combat_leaves_2_mjs --> scripts_forced_strike_mjs
  scripts_combat_leaves_2_mjs --> scripts_action_tracker_log_mjs
  scripts_combat_leaves_2_mjs --> scripts_mount_mjs
  scripts_combat_leaves_2_mjs --> scripts_united_companions_mjs
  scripts_combat_leaves_2_mjs --> scripts_form_state_mjs
  scripts_combat_leaves_2_mjs --> scripts_ability_memory_mjs
  scripts_combat_leaves_2_mjs --> scripts_creature_events_mjs
  scripts_combat_leaves_2_mjs --> scripts_sound_mimicry_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_ally_area_table_mjs
  scripts_combat_leaves_2_mjs --> scripts_pathfinding_mjs
  scripts_combat_leaves_2_mjs --> scripts_placement_mjs
  scripts_combat_leaves_2_mjs --> scripts_prose_zones_mjs
  scripts_combat_leaves_2_mjs --> scripts_trigger_rune_mjs
  scripts_combat_leaves_2_mjs --> scripts_encounter_loot_mjs
  scripts_combat_leaves_2_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_leaves_2_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_combat_leaves_2_mjs --> scripts_agent_action_display_mjs
  scripts_combat_leaves_2_mjs --> scripts_self_effect_summary_mjs
  scripts_combat_leaves_2_mjs --> scripts_marked_toggle_effects_mjs
  scripts_combat_leaves_2_mjs --> scripts_arcane_cascade_type_mjs
  scripts_combat_leaves_2_mjs --> scripts_cast_derived_choices_mjs
  scripts_combat_leaves_2_mjs --> scripts_parry_bonus_mjs
  scripts_combat_leaves_2_mjs --> scripts_multi_pick_choices_mjs
  scripts_combat_leaves_2_mjs --> scripts_sequence_strike_fields_mjs
  scripts_combat_leaves_2_mjs --> scripts_feat_effect_choices_mjs
  scripts_combat_leaves_2_mjs --> scripts_feat_action_shapes_mjs
  scripts_combat_leaves_2_mjs --> scripts_spellshape_state_mjs
  scripts_combat_leaves_2_mjs --> scripts_kinetic_state_mjs
  scripts_combat_leaves_2_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_leaves_2_mjs --> scripts_antagonize_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_reactions_mjs
  scripts_combat_leaves_2_mjs --> scripts_counteract_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_reactions_death_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_opportune_dodge_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_reactions_saves_mjs
  scripts_combat_leaves_2_mjs --> scripts_frequency_refill_mjs
  scripts_combat_leaves_2_mjs --> scripts_player_reactions_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_reactions_other_death_mjs
  scripts_combat_leaves_2_mjs --> scripts_ostovite_chariot_mjs
  scripts_combat_leaves_2_mjs --> scripts_go_dark_reveal_mjs
  scripts_combat_leaves_2_mjs --> scripts_npc_ambush_mjs
  scripts_combat_leaves_2_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_combat_leaves_2_mjs --> scripts_enemy_choice_mjs
  scripts_combat_leaves_2_mjs --> scripts_stealth_detection_mjs
  scripts_combat_leaves_2_mjs --> scripts_combat_primitives_mjs
  scripts_combat_leaves_2_mjs --> scripts_timed_hook_trace_mjs
  scripts_combat_leaves_2_mjs --> scripts_first_attack_toggle_mjs
  scripts_combat_leaves_2_mjs --> scripts_triggering_damage_type_mjs
  scripts_combat_leaves_2_mjs --> scripts_combat_leaves_mjs
  scripts_combat_leaves_2_mjs --> scripts_troop_combatants_mjs
  scripts_combat_leaves_2_mjs --> scripts_troop_reach_mjs
  scripts_combat_leaves_2_mjs --> scripts_clear_flag_mjs
  scripts_combat_leaves_2_mjs --> scripts_scripted_move_mjs
  scripts_combat_leaves_3_mjs --> scripts_troop_reach_mjs
  scripts_combat_leaves_3_mjs --> scripts_rage_rounds_mjs
  scripts_combat_leaves_3_mjs --> scripts_shield_cantrip_mjs
  scripts_combat_leaves_3_mjs --> scripts_sacred_defense_mjs
  scripts_combat_leaves_3_mjs --> scripts_damage_types_taken_mjs
  scripts_combat_leaves_3_mjs --> scripts_marked_target_requirements_mjs
  scripts_combat_leaves_3_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_leaves_3_mjs --> scripts_arcane_shroud_mjs
  scripts_combat_leaves_3_mjs --> scripts_warshard_weapon_mjs
  scripts_combat_leaves_3_mjs --> scripts_agent_candidates_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_regeneration_mjs
  scripts_combat_leaves_3_mjs --> scripts_bond_mjs
  scripts_combat_leaves_3_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_leaves_3_mjs --> scripts_blindheim_light_mjs
  scripts_combat_leaves_3_mjs --> scripts_pleroma_spheres_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_combat_leaves_3_mjs --> scripts_sound_mimicry_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_ended_by_mjs
  scripts_combat_leaves_3_mjs --> scripts_suspend_soul_mjs
  scripts_combat_leaves_3_mjs --> scripts_light_of_avarice_mjs
  scripts_combat_leaves_3_mjs --> scripts_scene_marker_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_own_state_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_rage_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_nearby_creature_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_drain_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_grab_save_mjs
  scripts_combat_leaves_3_mjs --> scripts_attach_record_mjs
  scripts_combat_leaves_3_mjs --> scripts_smothering_grasp_live_mjs
  scripts_combat_leaves_3_mjs --> scripts_mortal_reflection_live_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_blood_drain_apply_mjs
  scripts_combat_leaves_3_mjs --> scripts_until_healed_mjs
  scripts_combat_leaves_3_mjs --> scripts_blood_target_mjs
  scripts_combat_leaves_3_mjs --> scripts_bond_lifecycle_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_gated_self_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_gated_self_apply_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_swallow_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_move_trailing_mjs
  scripts_combat_leaves_3_mjs --> scripts_terrain_mjs
  scripts_combat_leaves_3_mjs --> scripts_rock_earth_terrain_mjs
  scripts_combat_leaves_3_mjs --> scripts_light_adapter_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_strike_shapes_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_self_parse_mjs
  scripts_combat_leaves_3_mjs --> scripts_hear_and_understand_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_brain_collect_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_area_heal_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_dying_abilities_mjs
  scripts_combat_leaves_3_mjs --> scripts_pc_corpses_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_leaves_3_mjs --> scripts_inhabit_body_mjs
  scripts_combat_leaves_3_mjs --> scripts_corpses_mjs
  scripts_combat_leaves_3_mjs --> scripts_breath_hooks_mjs
  scripts_combat_leaves_3_mjs --> scripts_curse_mjs
  scripts_combat_leaves_3_mjs --> scripts_flash_web_mjs
  scripts_combat_leaves_3_mjs --> scripts_immunity_effect_mjs
  scripts_combat_leaves_3_mjs --> scripts_sustained_effects_mjs
  scripts_combat_leaves_3_mjs --> scripts_spells_in_play_turn_mjs
  scripts_combat_leaves_3_mjs --> scripts_summon_derive_mjs
  scripts_combat_leaves_3_mjs --> scripts_mount_mjs
  scripts_combat_leaves_3_mjs --> scripts_united_companions_mjs
  scripts_combat_leaves_3_mjs --> scripts_form_state_mjs
  scripts_combat_leaves_3_mjs --> scripts_ability_memory_mjs
  scripts_combat_leaves_3_mjs --> scripts_ally_event_targets_mjs
  scripts_combat_leaves_3_mjs --> scripts_creature_events_mjs
  scripts_combat_leaves_3_mjs --> scripts_damage_taken_record_mjs
  scripts_combat_leaves_3_mjs --> scripts_placement_mjs
  scripts_combat_leaves_3_mjs --> scripts_trigger_rune_mjs
  scripts_combat_leaves_3_mjs --> scripts_area_move_mjs
  scripts_combat_leaves_3_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_leaves_3_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_leaves_3_mjs --> scripts_firearm_state_mjs
  scripts_combat_leaves_3_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_leaves_3_mjs --> scripts_feat_action_shapes_mjs
  scripts_combat_leaves_3_mjs --> scripts_spellshape_state_mjs
  scripts_combat_leaves_3_mjs --> scripts_mythic_points_mjs
  scripts_combat_leaves_3_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_leaves_3_mjs --> scripts_antagonize_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_reactions_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_reactions_death_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_reactions_ally_mjs
  scripts_combat_leaves_3_mjs --> scripts_character_reaction_feats_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_reactions_saves_mjs
  scripts_combat_leaves_3_mjs --> scripts_frequency_refill_mjs
  scripts_combat_leaves_3_mjs --> scripts_prng_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_check_heal_mjs
  scripts_combat_leaves_3_mjs --> scripts_stealth_detection_mjs
  scripts_combat_leaves_3_mjs --> scripts_troop_segments_mjs
  scripts_combat_leaves_3_mjs --> scripts_troop_cover_mjs
  scripts_combat_leaves_3_mjs --> scripts_cover_calc_mjs
  scripts_combat_leaves_3_mjs --> scripts_effect_trait_immunity_mjs
  scripts_combat_leaves_3_mjs --> scripts_extra_reaction_mjs
  scripts_combat_leaves_3_mjs --> scripts_sequence_strike_fields_mjs
  scripts_combat_leaves_3_mjs --> scripts_combat_primitives_mjs
  scripts_combat_leaves_3_mjs --> scripts_offered_options_log_mjs
  scripts_combat_leaves_3_mjs --> scripts_forced_decisions_mjs
  scripts_combat_leaves_3_mjs --> scripts_combat_scoped_effect_mjs
  scripts_combat_leaves_3_mjs --> scripts_impulse_sustain_mjs
  scripts_combat_leaves_3_mjs --> scripts_npc_helpless_target_mjs
  scripts_combat_leaves_3_mjs --> scripts_combat_leaves_mjs
  scripts_combat_leaves_3_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_leaves_3_mjs --> scripts_troop_combatants_mjs
  scripts_combat_leaves_3_mjs --> scripts_timed_hook_trace_mjs
  scripts_combat_leaves_3_mjs --> scripts_combat_leaves_mjs
  scripts_combat_leaves_3_mjs --> scripts_forced_move_single_mjs
  scripts_combat_leaves_3_mjs --> scripts_scripted_move_mjs
  scripts_combat_leaves_4_mjs --> scripts_troop_reach_mjs
  scripts_combat_leaves_4_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_combat_leaves_4_mjs --> scripts_battle_form_mjs
  scripts_combat_leaves_4_mjs --> scripts_barrier_shield_mjs
  scripts_combat_leaves_4_mjs --> scripts_troop_segments_mjs
  scripts_combat_leaves_4_mjs --> scripts_troop_far_edge_mjs
  scripts_combat_leaves_4_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_leaves_4_mjs --> scripts_damage_delta_mjs
  scripts_combat_leaves_4_mjs --> scripts_guardian_defenses_mjs
  scripts_combat_leaves_4_mjs --> scripts_dispelling_spellstrike_mjs
  scripts_combat_leaves_4_mjs --> scripts_module_roll_marker_mjs
  scripts_combat_leaves_4_mjs --> scripts_vocabulary_caps_mjs
  scripts_combat_leaves_4_mjs --> scripts_foundry_api_mjs
  scripts_combat_leaves_4_mjs --> scripts_attach_rider_mjs
  scripts_combat_leaves_4_mjs --> scripts_escape_grab_mjs
  scripts_combat_leaves_4_mjs --> scripts_escape_block_mjs
  scripts_combat_leaves_4_mjs --> scripts_force_hostility_mjs
  scripts_combat_leaves_4_mjs --> scripts_controlled_creature_mjs
  scripts_combat_leaves_4_mjs --> scripts_player_initiative_mjs
  scripts_combat_leaves_4_mjs --> scripts_agent_candidates_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_regeneration_mjs
  scripts_combat_leaves_4_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_move_parse_mjs
  scripts_combat_leaves_4_mjs --> scripts_treasure_dive_mjs
  scripts_combat_leaves_4_mjs --> scripts_exit_stage_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_powerful_dive_mjs
  scripts_combat_leaves_4_mjs --> scripts_reposition_bonus_strides_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_event_history_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_fungal_possession_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_choose_one_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_own_state_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_own_state_apply_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_ally_area_apply_mjs
  scripts_combat_leaves_4_mjs --> scripts_troop_defence_mjs
  scripts_combat_leaves_4_mjs --> scripts_troop_defence_hooks_mjs
  scripts_combat_leaves_4_mjs --> scripts_forced_strike_mjs
  scripts_combat_leaves_4_mjs --> scripts_spotlight_designation_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_marked_target_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_check_abilities_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_check_self_mjs
  scripts_combat_leaves_4_mjs --> scripts_heal_args_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_fire_abilities_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_swallow_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_carry_mjs
  scripts_combat_leaves_4_mjs --> scripts_terrain_mjs
  scripts_combat_leaves_4_mjs --> scripts_water_walking_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_trample_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_strike_shapes_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_spell_riders_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_innate_cast_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_self_parse_mjs
  scripts_combat_leaves_4_mjs --> scripts_hear_and_understand_mjs
  scripts_combat_leaves_4_mjs --> scripts_combatant_transform_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_area_heal_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_dying_abilities_mjs
  scripts_combat_leaves_4_mjs --> scripts_pc_corpses_mjs
  scripts_combat_leaves_4_mjs --> scripts_corpses_mjs
  scripts_combat_leaves_4_mjs --> scripts_curse_mjs
  scripts_combat_leaves_4_mjs --> scripts_flash_web_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_ended_by_execute_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_check_marks_mjs
  scripts_combat_leaves_4_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_leaves_4_mjs --> scripts_sustained_effects_mjs
  scripts_combat_leaves_4_mjs --> scripts_ongoing_schedule_mjs
  scripts_combat_leaves_4_mjs --> scripts_fascinated_ends_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_summon_parse_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_prose_table_mjs
  scripts_combat_leaves_4_mjs --> scripts_afflictions_mjs
  scripts_combat_leaves_4_mjs --> scripts_form_state_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_prose_abilities_mjs
  scripts_combat_leaves_4_mjs --> scripts_ability_memory_mjs
  scripts_combat_leaves_4_mjs --> scripts_creature_events_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_strike_save_execute_mjs
  scripts_combat_leaves_4_mjs --> scripts_hat_toss_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_move_save_mjs
  scripts_combat_leaves_4_mjs --> scripts_move_save_route_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_optional_end_strike_mjs
  scripts_combat_leaves_4_mjs --> scripts_spells_in_play_turn_mjs
  scripts_combat_leaves_4_mjs --> scripts_technology_control_mjs
  scripts_combat_leaves_4_mjs --> scripts_linked_effect_mjs
  scripts_combat_leaves_4_mjs --> scripts_hazard_buffs_mjs
  scripts_combat_leaves_4_mjs --> scripts_stolen_items_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_prose_execute_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_prose_allies_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_rage_execute_mjs
  scripts_combat_leaves_4_mjs --> scripts_timed_fatigued_mjs
  scripts_combat_leaves_4_mjs --> scripts_rage_temp_lockout_mjs
  scripts_combat_leaves_4_mjs --> scripts_aura_source_mjs
  scripts_combat_leaves_4_mjs --> scripts_fire_sources_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_summon_mjs
  scripts_combat_leaves_4_mjs --> scripts_pathfinding_mjs
  scripts_combat_leaves_4_mjs --> scripts_scratch_forced_route_mjs
  scripts_combat_leaves_4_mjs --> scripts_placement_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_move_strike_route_mjs
  scripts_combat_leaves_4_mjs --> scripts_token_walk_mjs
  scripts_combat_leaves_4_mjs --> scripts_prose_zones_mjs
  scripts_combat_leaves_4_mjs --> scripts_trigger_rune_mjs
  scripts_combat_leaves_4_mjs --> scripts_area_move_mjs
  scripts_combat_leaves_4_mjs --> scripts_cover_calc_mjs
  scripts_combat_leaves_4_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_leaves_4_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_leaves_4_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_leaves_4_mjs --> scripts_trap_combat_mjs
  scripts_combat_leaves_4_mjs --> scripts_self_effect_denylist_mjs
  scripts_combat_leaves_4_mjs --> scripts_self_effect_summary_mjs
  scripts_combat_leaves_4_mjs --> scripts_targeted_feat_actions_mjs
  scripts_combat_leaves_4_mjs --> scripts_marked_toggle_effects_mjs
  scripts_combat_leaves_4_mjs --> scripts_marked_target_requirements_mjs
  scripts_combat_leaves_4_mjs --> scripts_feat_requirement_predicates_mjs
  scripts_combat_leaves_4_mjs --> scripts_cover_fire_mjs
  scripts_combat_leaves_4_mjs --> scripts_sustaining_steel_mjs
  scripts_combat_leaves_4_mjs --> scripts_monster_hunter_mjs
  scripts_combat_leaves_4_mjs --> scripts_mountain_stance_mjs
  scripts_combat_leaves_4_mjs --> scripts_toss_move_mjs
  scripts_combat_leaves_4_mjs --> scripts_maelstrom_flow_mjs
  scripts_combat_leaves_4_mjs --> scripts_spellstrike_mjs
  scripts_combat_leaves_4_mjs --> scripts_leap_move_mjs
  scripts_combat_leaves_4_mjs --> scripts_gunslinger_shot_feats_mjs
  scripts_combat_leaves_4_mjs --> scripts_penetrating_fire_mjs
  scripts_combat_leaves_4_mjs --> scripts_paired_shots_mjs
  scripts_combat_leaves_4_mjs --> scripts_called_shot_mjs
  scripts_combat_leaves_4_mjs --> scripts_siegebreaker_mjs
  scripts_combat_leaves_4_mjs --> scripts_trick_shot_mjs
  scripts_combat_leaves_4_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_combat_leaves_4_mjs --> scripts_ostentatious_reload_mjs
  scripts_combat_leaves_4_mjs --> scripts_reload_composition_feats_mjs
  scripts_combat_leaves_4_mjs --> scripts_spellstrike_recharge_feats_mjs
  scripts_combat_leaves_4_mjs --> scripts_firearm_state_mjs
  scripts_combat_leaves_4_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_check_recall_mjs
  scripts_combat_leaves_4_mjs --> scripts_feat_effect_choices_mjs
  scripts_combat_leaves_4_mjs --> scripts_hidden_choice_log_mjs
  scripts_combat_leaves_4_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_leaves_4_mjs --> scripts_antagonize_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_reactions_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_reactions_death_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_reactions_bespoke_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_reactions_ally_mjs
  scripts_combat_leaves_4_mjs --> scripts_ostovite_chariot_mjs
  scripts_combat_leaves_4_mjs --> scripts_npc_ambush_mjs
  scripts_combat_leaves_4_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_combat_leaves_4_mjs --> scripts_stealth_detection_mjs
  scripts_combat_leaves_4_mjs --> scripts_combat_primitives_mjs
  scripts_combat_leaves_4_mjs --> scripts_ally_event_targets_mjs
  scripts_combat_leaves_4_mjs --> scripts_effect_next_roll_patches_mjs
  scripts_combat_leaves_4_mjs --> scripts_incoming_attack_lifecycle_mjs
  scripts_combat_leaves_4_mjs --> scripts_meteoric_spellstrike_mjs
  scripts_combat_leaves_4_mjs --> scripts_tumble_through_mjs
  scripts_combat_leaves_4_mjs --> scripts_combat_leaves_mjs
  scripts_combat_leaves_4_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_leaves_4_mjs --> scripts_take_cover_mjs
  scripts_combat_leaves_4_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_leaves_4_mjs --> scripts_troop_combatants_mjs
  scripts_combat_leaves_4_mjs --> scripts_scripted_move_mjs
  scripts_combat_leaves_4_mjs --> scripts_frequency_refill_mjs
  scripts_combat_leaves_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_combat_leaves_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_leaves_mjs --> scripts_troop_segments_mjs
  scripts_combat_leaves_mjs --> scripts_npc_coupled_conditions_mjs
  scripts_combat_leaves_mjs --> scripts_dispelling_spellstrike_mjs
  scripts_combat_leaves_mjs --> scripts_area_inclusion_mjs
  scripts_combat_leaves_mjs --> scripts_guardian_defenses_mjs
  scripts_combat_leaves_mjs --> scripts_module_roll_marker_mjs
  scripts_combat_leaves_mjs --> scripts_hazard_turn_mjs
  scripts_combat_leaves_mjs --> scripts_force_hostility_mjs
  scripts_combat_leaves_mjs --> scripts_controlled_creature_mjs
  scripts_combat_leaves_mjs --> scripts_dungeon_runner_mjs
  scripts_combat_leaves_mjs --> scripts_ai_history_journals_mjs
  scripts_combat_leaves_mjs --> scripts_ai_history_pages_mjs
  scripts_combat_leaves_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_combat_leaves_mjs --> scripts_agent_candidates_mjs
  scripts_combat_leaves_mjs --> scripts_npc_regeneration_mjs
  scripts_combat_leaves_mjs --> scripts_area_damage_option_mjs
  scripts_combat_leaves_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_leaves_mjs --> scripts_undying_myth_mjs
  scripts_combat_leaves_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_combat_leaves_mjs --> scripts_mist_escape_mjs
  scripts_combat_leaves_mjs --> scripts_npc_own_event_mjs
  scripts_combat_leaves_mjs --> scripts_npc_fungal_possession_mjs
  scripts_combat_leaves_mjs --> scripts_npc_own_state_mjs
  scripts_combat_leaves_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_combat_leaves_mjs --> scripts_npc_carry_mjs
  scripts_combat_leaves_mjs --> scripts_npc_move_trailing_mjs
  scripts_combat_leaves_mjs --> scripts_terrain_mjs
  scripts_combat_leaves_mjs --> scripts_light_adapter_mjs
  scripts_combat_leaves_mjs --> scripts_bleed_lock_mjs
  scripts_combat_leaves_mjs --> scripts_light_model_mjs
  scripts_combat_leaves_mjs --> scripts_terrain_balance_mjs
  scripts_combat_leaves_mjs --> scripts_terrain_modes_mjs
  scripts_combat_leaves_mjs --> scripts_npc_strike_shapes_mjs
  scripts_combat_leaves_mjs --> scripts_surgical_wound_mjs
  scripts_combat_leaves_mjs --> scripts_npc_dispel_mjs
  scripts_combat_leaves_mjs --> scripts_npc_innate_cast_mjs
  scripts_combat_leaves_mjs --> scripts_npc_self_parse_mjs
  scripts_combat_leaves_mjs --> scripts_hear_and_understand_mjs
  scripts_combat_leaves_mjs --> scripts_npc_brain_collect_mjs
  scripts_combat_leaves_mjs --> scripts_soul_confirm_mjs
  scripts_combat_leaves_mjs --> scripts_npc_corpse_table_mjs
  scripts_combat_leaves_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_leaves_mjs --> scripts_inhabit_body_mjs
  scripts_combat_leaves_mjs --> scripts_corpses_mjs
  scripts_combat_leaves_mjs --> scripts_npc_spell_outcome_mjs
  scripts_combat_leaves_mjs --> scripts_breath_hooks_mjs
  scripts_combat_leaves_mjs --> scripts_curse_mjs
  scripts_combat_leaves_mjs --> scripts_item_destruction_dialog_mjs
  scripts_combat_leaves_mjs --> scripts_immunity_effect_mjs
  scripts_combat_leaves_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_combat_leaves_mjs --> scripts_combat_scoped_effect_mjs
  scripts_combat_leaves_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_leaves_mjs --> scripts_save_outcome_hooks_mjs
  scripts_combat_leaves_mjs --> scripts_sustained_effects_mjs
  scripts_combat_leaves_mjs --> scripts_mount_mjs
  scripts_combat_leaves_mjs --> scripts_united_companions_mjs
  scripts_combat_leaves_mjs --> scripts_form_state_mjs
  scripts_combat_leaves_mjs --> scripts_ability_memory_mjs
  scripts_combat_leaves_mjs --> scripts_linked_effect_mjs
  scripts_combat_leaves_mjs --> scripts_stolen_items_mjs
  scripts_combat_leaves_mjs --> scripts_pathfinding_mjs
  scripts_combat_leaves_mjs --> scripts_troop_reach_mjs
  scripts_combat_leaves_mjs --> scripts_placement_mjs
  scripts_combat_leaves_mjs --> scripts_token_walk_mjs
  scripts_combat_leaves_mjs --> scripts_trigger_rune_mjs
  scripts_combat_leaves_mjs --> scripts_area_move_mjs
  scripts_combat_leaves_mjs --> scripts_cover_calc_mjs
  scripts_combat_leaves_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_leaves_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_leaves_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_leaves_mjs --> scripts_agent_service_client_mjs
  scripts_combat_leaves_mjs --> scripts_trap_combat_mjs
  scripts_combat_leaves_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_combat_leaves_mjs --> scripts_agent_action_display_mjs
  scripts_combat_leaves_mjs --> scripts_targeted_feat_actions_mjs
  scripts_combat_leaves_mjs --> scripts_feat_effect_choices_mjs
  scripts_combat_leaves_mjs --> scripts_sustaining_steel_mjs
  scripts_combat_leaves_mjs --> scripts_heal_args_mjs
  scripts_combat_leaves_mjs --> scripts_spellstrike_mjs
  scripts_combat_leaves_mjs --> scripts_stat_block_firearm_mjs
  scripts_combat_leaves_mjs --> scripts_firearm_state_mjs
  scripts_combat_leaves_mjs --> scripts_condition_uuid_mjs
  scripts_combat_leaves_mjs --> scripts_feat_action_shapes_mjs
  scripts_combat_leaves_mjs --> scripts_spellshape_state_mjs
  scripts_combat_leaves_mjs --> scripts_feat_action_allowlist_mjs
  scripts_combat_leaves_mjs --> scripts_kinetic_state_mjs
  scripts_combat_leaves_mjs --> scripts_mythic_points_mjs
  scripts_combat_leaves_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_leaves_mjs --> scripts_antagonize_mjs
  scripts_combat_leaves_mjs --> scripts_instant_backup_mjs
  scripts_combat_leaves_mjs --> scripts_npc_reactions_mjs
  scripts_combat_leaves_mjs --> scripts_npc_reactions_death_mjs
  scripts_combat_leaves_mjs --> scripts_npc_reactions_ally_mjs
  scripts_combat_leaves_mjs --> scripts_damage_reduction_allocation_mjs
  scripts_combat_leaves_mjs --> scripts_triggering_damage_type_mjs
  scripts_combat_leaves_mjs --> scripts_player_reactions_mjs
  scripts_combat_leaves_mjs --> scripts_npc_reactions_other_death_mjs
  scripts_combat_leaves_mjs --> scripts_ostovite_chariot_mjs
  scripts_combat_leaves_mjs --> scripts_vool_stake_pick_mjs
  scripts_combat_leaves_mjs --> scripts_go_dark_reveal_mjs
  scripts_combat_leaves_mjs --> scripts_enemy_choice_mjs
  scripts_combat_leaves_mjs --> scripts_stealth_detection_mjs
  scripts_combat_leaves_mjs --> scripts_combat_primitives_mjs
  scripts_combat_leaves_mjs --> scripts_combat_primitives_mjs
  scripts_combat_leaves_mjs --> scripts_roll_for_actor_mjs
  scripts_combat_leaves_mjs --> scripts_last_strike_followups_mjs
  scripts_combat_leaves_mjs --> scripts_encounter_participants_mjs
  scripts_combat_leaves_mjs --> scripts_troop_combatants_mjs
  scripts_combat_leaves_mjs --> scripts_clear_flag_mjs
  scripts_combat_leaves_mjs --> scripts_fly_speed_mjs
  scripts_combat_leaves_mjs --> scripts_timed_hook_trace_mjs
  scripts_combat_leaves_mjs --> scripts_restricted_quickened_merge_mjs
  scripts_combat_leaves_mjs --> scripts_scripted_move_mjs
  scripts_combat_leaves_mjs --> scripts_frequency_refill_mjs
  scripts_combat_npc_abilities_mjs --> scripts_area_damage_once_mjs
  scripts_combat_npc_abilities_mjs --> scripts_troop_reach_mjs
  scripts_combat_npc_abilities_mjs --> scripts_hazard_hp_mjs
  scripts_combat_npc_abilities_mjs --> scripts_module_roll_marker_mjs
  scripts_combat_npc_abilities_mjs --> scripts_vocabulary_caps_mjs
  scripts_combat_npc_abilities_mjs --> scripts_agent_candidates_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_random_table_mjs
  scripts_combat_npc_abilities_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_ability_parse_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_heal_records_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_own_state_apply_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_drain_apply_mjs
  scripts_combat_npc_abilities_mjs --> scripts_natural_invisibility_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_grab_save_apply_mjs
  scripts_combat_npc_abilities_mjs --> scripts_smothering_grasp_live_mjs
  scripts_combat_npc_abilities_mjs --> scripts_mortal_reflection_live_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_blood_drain_apply_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_drain_variants_apply_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_drain_variants_mjs
  scripts_combat_npc_abilities_mjs --> scripts_persistent_damage_taken_mjs
  scripts_combat_npc_abilities_mjs --> scripts_attach_rider_mjs
  scripts_combat_npc_abilities_mjs --> scripts_until_healed_mjs
  scripts_combat_npc_abilities_mjs --> scripts_drain_blood_riders_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_fire_abilities_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_move_trailing_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_dying_abilities_mjs
  scripts_combat_npc_abilities_mjs --> scripts_pc_corpses_mjs
  scripts_combat_npc_abilities_mjs --> scripts_corpses_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_combat_npc_abilities_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_npc_abilities_mjs --> scripts_save_outcome_hooks_mjs
  scripts_combat_npc_abilities_mjs --> scripts_sustained_effects_mjs
  scripts_combat_npc_abilities_mjs --> scripts_action_tracker_log_mjs
  scripts_combat_npc_abilities_mjs --> scripts_persistent_now_mjs
  scripts_combat_npc_abilities_mjs --> scripts_afflictions_mjs
  scripts_combat_npc_abilities_mjs --> scripts_ability_memory_mjs
  scripts_combat_npc_abilities_mjs --> scripts_cover_calc_mjs
  scripts_combat_npc_abilities_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_npc_abilities_mjs --> scripts_sound_slots_mjs
  scripts_combat_npc_abilities_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_npc_abilities_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_npc_abilities_mjs --> scripts_trap_combat_mjs
  scripts_combat_npc_abilities_mjs --> scripts_feat_action_overrides_mjs
  scripts_combat_npc_abilities_mjs --> scripts_cover_fire_mjs
  scripts_combat_npc_abilities_mjs --> scripts_spell_region_mjs
  scripts_combat_npc_abilities_mjs --> scripts_guardian_defenses_mjs
  scripts_combat_npc_abilities_mjs --> scripts_maelstrom_flow_mjs
  scripts_combat_npc_abilities_mjs --> scripts_spellstrike_mjs
  scripts_combat_npc_abilities_mjs --> scripts_leap_move_mjs
  scripts_combat_npc_abilities_mjs --> scripts_firearm_state_mjs
  scripts_combat_npc_abilities_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_npc_abilities_mjs --> scripts_feat_action_shapes_mjs
  scripts_combat_npc_abilities_mjs --> scripts_chaotic_spell_mjs
  scripts_combat_npc_abilities_mjs --> scripts_feat_action_allowlist_mjs
  scripts_combat_npc_abilities_mjs --> scripts_mythic_points_mjs
  scripts_combat_npc_abilities_mjs --> scripts_sacred_defense_mjs
  scripts_combat_npc_abilities_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_npc_abilities_mjs --> scripts_roll_for_actor_mjs
  scripts_combat_npc_abilities_mjs --> scripts_npc_reactions_mjs
  scripts_combat_npc_abilities_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_three_ranged_strikes_mjs
  scripts_combat_npc_abilities_mjs --> scripts_gunslinger_shot_feats_mjs
  scripts_combat_npc_abilities_mjs --> scripts_penetrating_fire_mjs
  scripts_combat_npc_abilities_mjs --> scripts_paired_shots_mjs
  scripts_combat_npc_abilities_mjs --> scripts_siegebreaker_mjs
  scripts_combat_npc_abilities_mjs --> scripts_called_shot_mjs
  scripts_combat_npc_abilities_mjs --> scripts_trick_shot_mjs
  scripts_combat_npc_abilities_mjs --> scripts_ostentatious_reload_mjs
  scripts_combat_npc_abilities_mjs --> scripts_reload_composition_feats_mjs
  scripts_combat_npc_abilities_mjs --> scripts_spellstrike_recharge_feats_mjs
  scripts_combat_npc_abilities_mjs --> scripts_troop_segments_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_condition_reads_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_primitives_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_leaves_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_npc_abilities_mjs --> scripts_troop_segments_mjs
  scripts_combat_npc_abilities_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_npc_abilities_mjs --> scripts_troop_area_caught_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_npc_abilities_mjs --> scripts_troop_combatants_mjs
  scripts_combat_npc_abilities_mjs --> scripts_area_damage_option_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_strike_reactions_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_death_and_movement_mjs
  scripts_combat_npc_abilities_mjs --> scripts_combat_strike_executors_mjs
  scripts_combat_npc_abilities_mjs --> scripts_damage_reactions_mjs
  scripts_combat_npc_abilities_mjs --> scripts_iwr_bypass_damage_mjs
  scripts_combat_primitives_mjs --> scripts_module_roll_marker_mjs
  scripts_combat_primitives_mjs --> scripts_roll_for_actor_mjs
  scripts_combat_primitives_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_combat_primitives_mjs --> scripts_foundry_api_mjs
  scripts_combat_primitives_mjs --> scripts_heal_args_mjs
  scripts_combat_primitives_mjs --> scripts_force_hostility_mjs
  scripts_combat_primitives_mjs --> scripts_controlled_creature_mjs
  scripts_combat_primitives_mjs --> scripts_dungeon_runner_mjs
  scripts_combat_primitives_mjs --> scripts_agent_candidates_mjs
  scripts_combat_primitives_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_primitives_mjs --> scripts_npc_own_event_mjs
  scripts_combat_primitives_mjs --> scripts_npc_heal_records_mjs
  scripts_combat_primitives_mjs --> scripts_npc_own_state_apply_mjs
  scripts_combat_primitives_mjs --> scripts_npc_marked_target_mjs
  scripts_combat_primitives_mjs --> scripts_npc_fire_abilities_mjs
  scripts_combat_primitives_mjs --> scripts_npc_carry_mjs
  scripts_combat_primitives_mjs --> scripts_terrain_mjs
  scripts_combat_primitives_mjs --> scripts_light_adapter_mjs
  scripts_combat_primitives_mjs --> scripts_light_model_mjs
  scripts_combat_primitives_mjs --> scripts_npc_spell_riders_mjs
  scripts_combat_primitives_mjs --> scripts_npc_corpse_targeting_parse_mjs
  scripts_combat_primitives_mjs --> scripts_npc_brain_collect_mjs
  scripts_combat_primitives_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_primitives_mjs --> scripts_curse_mjs
  scripts_combat_primitives_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_combat_primitives_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_primitives_mjs --> scripts_sustained_effects_mjs
  scripts_combat_primitives_mjs --> scripts_spell_never_offered_mjs
  scripts_combat_primitives_mjs --> scripts_npc_prose_table_mjs
  scripts_combat_primitives_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_primitives_mjs --> scripts_troop_segments_mjs
  scripts_combat_primitives_mjs --> scripts_form_state_mjs
  scripts_combat_primitives_mjs --> scripts_npc_prose_toggle_mjs
  scripts_combat_primitives_mjs --> scripts_creature_events_mjs
  scripts_combat_primitives_mjs --> scripts_aura_source_mjs
  scripts_combat_primitives_mjs --> scripts_npc_summon_mjs
  scripts_combat_primitives_mjs --> scripts_pathfinding_mjs
  scripts_combat_primitives_mjs --> scripts_placement_mjs
  scripts_combat_primitives_mjs --> scripts_treasure_mjs
  scripts_combat_primitives_mjs --> scripts_encounter_loot_mjs
  scripts_combat_primitives_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_primitives_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_primitives_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_primitives_mjs --> scripts_trap_combat_mjs
  scripts_combat_primitives_mjs --> scripts_targeted_feat_actions_mjs
  scripts_combat_primitives_mjs --> scripts_spellstrike_mjs
  scripts_combat_primitives_mjs --> scripts_stat_block_firearm_mjs
  scripts_combat_primitives_mjs --> scripts_firearm_state_mjs
  scripts_combat_primitives_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_primitives_mjs --> scripts_feat_action_shapes_mjs
  scripts_combat_primitives_mjs --> scripts_spellshape_state_mjs
  scripts_combat_primitives_mjs --> scripts_kinetic_state_mjs
  scripts_combat_primitives_mjs --> scripts_npc_reactions_mjs
  scripts_combat_primitives_mjs --> scripts_player_reactions_mjs
  scripts_combat_primitives_mjs --> scripts_ostovite_chariot_mjs
  scripts_combat_primitives_mjs --> scripts_vool_stake_pick_mjs
  scripts_combat_primitives_mjs --> scripts_go_dark_reveal_mjs
  scripts_combat_primitives_mjs --> scripts_npc_check_heal_mjs
  scripts_combat_primitives_mjs --> scripts_stealth_detection_mjs
  scripts_combat_primitives_mjs --> scripts_troop_combatants_mjs
  scripts_combat_primitives_mjs --> scripts_frequency_refill_mjs
  scripts_combat_rewards_mjs --> scripts_encounter_roster_mjs
  scripts_combat_self_and_casts_mjs --> scripts_troop_reach_mjs
  scripts_combat_self_and_casts_mjs --> scripts_module_roll_marker_mjs
  scripts_combat_self_and_casts_mjs --> scripts_unsettling_movement_mjs
  scripts_combat_self_and_casts_mjs --> scripts_unsettling_movement_hooks_mjs
  scripts_combat_self_and_casts_mjs --> scripts_corpselight_hooks_mjs
  scripts_combat_self_and_casts_mjs --> scripts_agent_candidates_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_event_history_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_fungal_possession_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_choose_one_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_own_state_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_own_state_apply_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_nearby_creature_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_drain_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_strike_save_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_move_save_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_move_save_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_optional_end_strike_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_powerful_dive_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_strike_save_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_scripted_move_mjs
  scripts_combat_self_and_casts_mjs --> scripts_hat_toss_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_grab_save_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_corpse_heal_effect_mjs
  scripts_combat_self_and_casts_mjs --> scripts_strike_target_riders_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_attach_mjs
  scripts_combat_self_and_casts_mjs --> scripts_mandible_frenzy_mjs
  scripts_combat_self_and_casts_mjs --> scripts_blood_engorged_mjs
  scripts_combat_self_and_casts_mjs --> scripts_suspend_soul_mjs
  scripts_combat_self_and_casts_mjs --> scripts_brand_of_impenitent_mjs
  scripts_combat_self_and_casts_mjs --> scripts_swarming_bites_mjs
  scripts_combat_self_and_casts_mjs --> scripts_pleroma_spheres_mjs
  scripts_combat_self_and_casts_mjs --> scripts_giant_ant_army_mjs
  scripts_combat_self_and_casts_mjs --> scripts_bond_lifecycle_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_marked_target_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_gated_self_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_cast_with_ability_runtime_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_check_abilities_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_fire_abilities_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_carry_mjs
  scripts_combat_self_and_casts_mjs --> scripts_dispelling_spellstrike_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_self_parse_mjs
  scripts_combat_self_and_casts_mjs --> scripts_pc_corpses_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_corpse_table_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_timed_self_state_mjs
  scripts_combat_self_and_casts_mjs --> scripts_inhabit_body_mjs
  scripts_combat_self_and_casts_mjs --> scripts_corpses_mjs
  scripts_combat_self_and_casts_mjs --> scripts_breath_hooks_mjs
  scripts_combat_self_and_casts_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_self_and_casts_mjs --> scripts_save_outcome_hooks_mjs
  scripts_combat_self_and_casts_mjs --> scripts_sustained_effects_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_prose_table_mjs
  scripts_combat_self_and_casts_mjs --> scripts_afflictions_mjs
  scripts_combat_self_and_casts_mjs --> scripts_ability_memory_mjs
  scripts_combat_self_and_casts_mjs --> scripts_stolen_items_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_prose_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_rage_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_ally_area_table_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_ally_single_table_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_rage_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_summon_mjs
  scripts_combat_self_and_casts_mjs --> scripts_area_move_mjs
  scripts_combat_self_and_casts_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_self_and_casts_mjs --> scripts_sound_slots_mjs
  scripts_combat_self_and_casts_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_self_and_casts_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_self_and_casts_mjs --> scripts_self_effect_summary_mjs
  scripts_combat_self_and_casts_mjs --> scripts_feint_off_guard_effect_mjs
  scripts_combat_self_and_casts_mjs --> scripts_sustaining_steel_mjs
  scripts_combat_self_and_casts_mjs --> scripts_meteoric_spellstrike_mjs
  scripts_combat_self_and_casts_mjs --> scripts_spellstrike_mjs
  scripts_combat_self_and_casts_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_self_and_casts_mjs --> scripts_kinetic_state_mjs
  scripts_combat_self_and_casts_mjs --> scripts_kinetic_aura_unlock_mjs
  scripts_combat_self_and_casts_mjs --> scripts_roll_for_actor_mjs
  scripts_combat_self_and_casts_mjs --> scripts_elemental_blast_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_reactions_mjs
  scripts_combat_self_and_casts_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_self_and_casts_mjs --> scripts_vool_stake_pick_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_glide_mjs
  scripts_combat_self_and_casts_mjs --> scripts_rocketing_strafe_pistol_mjs
  scripts_combat_self_and_casts_mjs --> scripts_spellstrike_recharge_feats_mjs
  scripts_combat_self_and_casts_mjs --> scripts_smoke_cone_mjs
  scripts_combat_self_and_casts_mjs --> scripts_smoke_cone_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_wall_of_fire_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_diabolic_impalement_mjs
  scripts_combat_self_and_casts_mjs --> scripts_treasure_dive_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_glide_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_two_strike_mjs
  scripts_combat_self_and_casts_mjs --> scripts_word_of_advice_mjs
  scripts_combat_self_and_casts_mjs --> scripts_infested_shadow_mjs
  scripts_combat_self_and_casts_mjs --> scripts_consume_soul_mjs
  scripts_combat_self_and_casts_mjs --> scripts_ally_reaction_grants_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_combat_self_and_casts_mjs --> scripts_sound_mimicry_mjs
  scripts_combat_self_and_casts_mjs --> scripts_false_foe_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_ended_by_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_ended_by_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_ongoing_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_area_degree_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_area_degree_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_basic_burst_mjs
  scripts_combat_self_and_casts_mjs --> scripts_npc_basic_burst_execute_mjs
  scripts_combat_self_and_casts_mjs --> scripts_change_characters_mjs
  scripts_combat_self_and_casts_mjs --> scripts_change_characters_logic_mjs
  scripts_combat_self_and_casts_mjs --> scripts_blindheim_light_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_primitives_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_leaves_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_self_and_casts_mjs --> scripts_troop_combatants_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_strike_reactions_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_death_and_movement_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_strike_executors_mjs
  scripts_combat_self_and_casts_mjs --> scripts_combat_npc_abilities_mjs
  scripts_combat_spell_executors_mjs --> scripts_troop_reach_mjs
  scripts_combat_spell_executors_mjs --> scripts_area_damage_once_mjs
  scripts_combat_spell_executors_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_combat_spell_executors_mjs --> scripts_technology_control_combat_mjs
  scripts_combat_spell_executors_mjs --> scripts_offered_options_log_mjs
  scripts_combat_spell_executors_mjs --> scripts_icy_protection_mjs
  scripts_combat_spell_executors_mjs --> scripts_force_hostility_mjs
  scripts_combat_spell_executors_mjs --> scripts_agent_candidates_mjs
  scripts_combat_spell_executors_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_own_event_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_choose_one_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_event_history_apply_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_nearby_creature_apply_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_strike_save_mjs
  scripts_combat_spell_executors_mjs --> scripts_drain_blood_rider_mjs
  scripts_combat_spell_executors_mjs --> scripts_attach_rider_mjs
  scripts_combat_spell_executors_mjs --> scripts_strike_exposure_rider_mjs
  scripts_combat_spell_executors_mjs --> scripts_heal_args_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_carry_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_trample_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_spell_riders_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_dispel_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_innate_cast_mjs
  scripts_combat_spell_executors_mjs --> scripts_strike_equipment_riders_mjs
  scripts_combat_spell_executors_mjs --> scripts_immunity_effect_mjs
  scripts_combat_spell_executors_mjs --> scripts_creature_events_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_prose_execute_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_rage_mjs
  scripts_combat_spell_executors_mjs --> scripts_prose_zones_mjs
  scripts_combat_spell_executors_mjs --> scripts_trigger_rune_mjs
  scripts_combat_spell_executors_mjs --> scripts_trigger_region_behavior_mjs
  scripts_combat_spell_executors_mjs --> scripts_area_move_mjs
  scripts_combat_spell_executors_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_spell_executors_mjs --> scripts_sound_slots_mjs
  scripts_combat_spell_executors_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_spell_executors_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_spell_executors_mjs --> scripts_trap_combat_mjs
  scripts_combat_spell_executors_mjs --> scripts_sustaining_steel_mjs
  scripts_combat_spell_executors_mjs --> scripts_spellstrike_mjs
  scripts_combat_spell_executors_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_spell_executors_mjs --> scripts_strike_damage_mjs
  scripts_combat_spell_executors_mjs --> scripts_impulse_sustain_deps_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_reactions_mjs
  scripts_combat_spell_executors_mjs --> scripts_npc_reactions_death_mjs
  scripts_combat_spell_executors_mjs --> scripts_gunslinger_ally_reactions_mjs
  scripts_combat_spell_executors_mjs --> scripts_condition_timers_mjs
  scripts_combat_spell_executors_mjs --> scripts_troop_segments_mjs
  scripts_combat_spell_executors_mjs --> scripts_extra_reaction_mjs
  scripts_combat_spell_executors_mjs --> scripts_troop_strike_origin_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_condition_reads_mjs
  scripts_combat_spell_executors_mjs --> scripts_tumble_through_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_primitives_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_leaves_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_spell_executors_mjs --> scripts_troop_combatants_mjs
  scripts_combat_spell_executors_mjs --> scripts_area_damage_option_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_seams_mjs
  scripts_combat_spell_executors_mjs --> scripts_damage_reactions_mjs
  scripts_combat_spell_executors_mjs --> scripts_hazard_turn_mjs
  scripts_combat_spell_executors_mjs --> scripts_basic_save_reactions_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_spell_executors_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_strike_executors_mjs --> scripts_area_damage_once_mjs
  scripts_combat_strike_executors_mjs --> scripts_troop_reach_mjs
  scripts_combat_strike_executors_mjs --> scripts_technology_control_combat_mjs
  scripts_combat_strike_executors_mjs --> scripts_breath_multi_damage_mjs
  scripts_combat_strike_executors_mjs --> scripts_mist_escape_mjs
  scripts_combat_strike_executors_mjs --> scripts_hp_loss_mjs
  scripts_combat_strike_executors_mjs --> scripts_force_hostility_mjs
  scripts_combat_strike_executors_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_own_event_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_powerful_dive_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_powerful_dive_execute_mjs
  scripts_combat_strike_executors_mjs --> scripts_shadow_chain_runtime_mjs
  scripts_combat_strike_executors_mjs --> scripts_isolating_lash_mjs
  scripts_combat_strike_executors_mjs --> scripts_controlled_creature_mjs
  scripts_combat_strike_executors_mjs --> scripts_drain_blood_rider_mjs
  scripts_combat_strike_executors_mjs --> scripts_attach_rider_mjs
  scripts_combat_strike_executors_mjs --> scripts_strike_exposure_rider_mjs
  scripts_combat_strike_executors_mjs --> scripts_demoralize_on_hit_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_carry_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_move_trailing_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_trample_mjs
  scripts_combat_strike_executors_mjs --> scripts_surgical_wound_mjs
  scripts_combat_strike_executors_mjs --> scripts_strike_equipment_riders_mjs
  scripts_combat_strike_executors_mjs --> scripts_hear_and_understand_mjs
  scripts_combat_strike_executors_mjs --> scripts_save_outcome_effects_mjs
  scripts_combat_strike_executors_mjs --> scripts_creature_events_mjs
  scripts_combat_strike_executors_mjs --> scripts_pathfinding_mjs
  scripts_combat_strike_executors_mjs --> scripts_placement_mjs
  scripts_combat_strike_executors_mjs --> scripts_prose_zones_mjs
  scripts_combat_strike_executors_mjs --> scripts_area_move_mjs
  scripts_combat_strike_executors_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_strike_executors_mjs --> scripts_sound_slots_mjs
  scripts_combat_strike_executors_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_strike_executors_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_combat_strike_executors_mjs --> scripts_trap_combat_mjs
  scripts_combat_strike_executors_mjs --> scripts_spell_region_mjs
  scripts_combat_strike_executors_mjs --> scripts_spellstrike_mjs
  scripts_combat_strike_executors_mjs --> scripts_agent_feature_state_mjs
  scripts_combat_strike_executors_mjs --> scripts_strike_damage_mjs
  scripts_combat_strike_executors_mjs --> scripts_chaotic_spell_mjs
  scripts_combat_strike_executors_mjs --> scripts_mythic_points_mjs
  scripts_combat_strike_executors_mjs --> scripts_furious_finish_steps_mjs
  scripts_combat_strike_executors_mjs --> scripts_sacred_defense_mjs
  scripts_combat_strike_executors_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_strike_executors_mjs --> scripts_roll_for_actor_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_reactions_mjs
  scripts_combat_strike_executors_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_combat_strike_executors_mjs --> scripts_stunning_blows_mjs
  scripts_combat_strike_executors_mjs --> scripts_rocketing_strafe_pistol_mjs
  scripts_combat_strike_executors_mjs --> scripts_gunslinger_ally_reactions_mjs
  scripts_combat_strike_executors_mjs --> scripts_npc_check_heal_mjs
  scripts_combat_strike_executors_mjs --> scripts_troop_strike_origin_mjs
  scripts_combat_strike_executors_mjs --> scripts_troop_segments_mjs
  scripts_combat_strike_executors_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_primitives_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_leaves_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_strike_executors_mjs --> scripts_area_damage_option_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_strike_reactions_mjs
  scripts_combat_strike_executors_mjs --> scripts_combat_death_and_movement_mjs
  scripts_combat_strike_executors_mjs --> scripts_damage_reactions_mjs
  scripts_combat_strike_reactions_mjs --> scripts_troop_reach_mjs
  scripts_combat_strike_reactions_mjs --> scripts_module_roll_marker_mjs
  scripts_combat_strike_reactions_mjs --> scripts_agent_candidates_mjs
  scripts_combat_strike_reactions_mjs --> scripts_aura_linked_save_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_move_parse_mjs
  scripts_combat_strike_reactions_mjs --> scripts_exit_stage_mjs
  scripts_combat_strike_reactions_mjs --> scripts_exit_stage_core_mjs
  scripts_combat_strike_reactions_mjs --> scripts_scripted_move_mjs
  scripts_combat_strike_reactions_mjs --> scripts_bond_lifecycle_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_carry_rider_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_innate_cast_mjs
  scripts_combat_strike_reactions_mjs --> scripts_corpses_mjs
  scripts_combat_strike_reactions_mjs --> scripts_afflictions_mjs
  scripts_combat_strike_reactions_mjs --> scripts_ability_memory_mjs
  scripts_combat_strike_reactions_mjs --> scripts_stolen_items_mjs
  scripts_combat_strike_reactions_mjs --> scripts_prose_zones_mjs
  scripts_combat_strike_reactions_mjs --> scripts_dungeon_sound_mjs
  scripts_combat_strike_reactions_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_combat_strike_reactions_mjs --> scripts_trap_combat_mjs
  scripts_combat_strike_reactions_mjs --> scripts_damage_delta_mjs
  scripts_combat_strike_reactions_mjs --> scripts_cast_debuff_degree_route_mjs
  scripts_combat_strike_reactions_mjs --> scripts_firearm_state_mjs
  scripts_combat_strike_reactions_mjs --> scripts_equipment_damage_mjs
  scripts_combat_strike_reactions_mjs --> scripts_feat_action_sequences_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_reactions_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_reactions_ally_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_reactions_saves_mjs
  scripts_combat_strike_reactions_mjs --> scripts_save_speaker_combatant_mjs
  scripts_combat_strike_reactions_mjs --> scripts_spell_intercept_mjs
  scripts_combat_strike_reactions_mjs --> scripts_condition_timers_mjs
  scripts_combat_strike_reactions_mjs --> scripts_npc_aura_save_mjs
  scripts_combat_strike_reactions_mjs --> scripts_extra_reaction_mjs
  scripts_combat_strike_reactions_mjs --> scripts_restricted_quickened_merge_mjs
  scripts_combat_strike_reactions_mjs --> scripts_hook_chains_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_primitives_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_leaves_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_leaves_2_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_leaves_3_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_leaves_4_mjs
  scripts_combat_strike_reactions_mjs --> scripts_troop_segments_mjs
  scripts_combat_strike_reactions_mjs --> scripts_troop_area_fanout_mjs
  scripts_combat_strike_reactions_mjs --> scripts_area_damage_option_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_seams_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_state_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_base_reactions_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_ability_reactions_mjs
  scripts_combat_strike_reactions_mjs --> scripts_combat_spell_executors_mjs
  scripts_combat_three_ranged_strikes_mjs --> scripts_troop_reach_mjs
  scripts_combat_three_ranged_strikes_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_combat_three_ranged_strikes_mjs --> scripts_stunning_blows_mjs
  scripts_combat_three_ranged_strikes_mjs --> scripts_triangle_shot_logic_mjs
  scripts_command_companion_mjs --> scripts_united_companions_mjs
  scripts_command_companion_mjs --> scripts_unified_stance_mjs
  scripts_condition_sounds_mjs --> scripts_sound_slots_mjs
  scripts_condition_sounds_mjs --> scripts_dungeon_sound_mjs
  scripts_condition_timers_mjs --> scripts_troop_area_fanout_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_troop_segments_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_feat_action_shapes_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_area_damage_option_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_combat_primitives_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_combat_leaves_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_combat_leaves_3_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_pathfinding_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_placement_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_fire_sources_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_feat_action_sequences_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_kinetic_overflow_mjs
  scripts_conflagration_walk_feat_mjs --> scripts_conflagration_walk_mjs
  scripts_conflagration_walk_mjs --> scripts_npc_prose_table_mjs
  scripts_conflagration_walk_mjs --> scripts_troop_segments_mjs
  scripts_consume_soul_mjs --> scripts_troop_reach_mjs
  scripts_consume_soul_mjs --> scripts_npc_prose_table_mjs
  scripts_consume_soul_mjs --> scripts_combat_scoped_effect_mjs
  scripts_controlled_creature_turn_mjs --> scripts_controlled_creature_mjs
  scripts_controlled_creature_turn_mjs --> scripts_combat_leaves_4_mjs
  scripts_controlled_creature_turn_mjs --> scripts_combat_leaves_mjs
  scripts_controlled_creature_turn_mjs --> scripts_combat_primitives_mjs
  scripts_controlled_creature_turn_mjs --> scripts_combat_leaves_2_mjs
  scripts_controlled_creature_turn_mjs --> scripts_agent_candidates_mjs
  scripts_controlled_creature_turn_mjs --> scripts_terrain_mjs
  scripts_controlled_creature_mjs --> scripts_clear_flag_mjs
  scripts_controlled_creature_mjs --> scripts_troop_segments_mjs
  scripts_corpse_cleanup_mjs --> scripts_corpses_mjs
  scripts_corpse_cleanup_mjs --> scripts_treasure_mjs
  scripts_corpse_cleanup_mjs --> scripts_npc_self_parse_mjs
  scripts_corpse_cleanup_mjs --> scripts_corpselight_mjs
  scripts_corpse_cleanup_mjs --> scripts_dropped_weapon_mjs
  scripts_corpselight_hooks_mjs --> scripts_combat_primitives_mjs
  scripts_corpselight_hooks_mjs --> scripts_combat_leaves_mjs
  scripts_corpselight_hooks_mjs --> scripts_corpselight_mjs
  scripts_corpselight_hooks_mjs --> scripts_clear_flag_mjs
  scripts_corpselight_hooks_mjs --> scripts_scripted_move_mjs
  scripts_corpselight_mjs --> scripts_npc_prose_table_mjs
  scripts_corpses_mjs --> scripts_pending_damagers_mjs
  scripts_cost_scaled_push_mjs --> scripts_combat_leaves_4_mjs
  scripts_cost_scaled_push_mjs --> scripts_combat_primitives_mjs
  scripts_cost_scaled_push_mjs --> scripts_troop_segments_mjs
  scripts_counteract_mjs --> scripts_npc_reactions_mjs
  scripts_cover_calc_mjs --> scripts_cover_items_mjs
  scripts_cover_fire_mjs --> scripts_combat_scoped_effect_mjs
  scripts_cover_indicator_mjs --> scripts_placement_mjs
  scripts_cover_indicator_mjs --> scripts_force_hostility_mjs
  scripts_cover_indicator_mjs --> scripts_cover_calc_mjs
  scripts_cover_indicator_mjs --> scripts_dungeon_combat_mjs
  scripts_cover_items_mjs --> scripts_prng_mjs
  scripts_creature_art_mjs --> scripts_art_module_mjs
  scripts_creature_picker_dialog_mjs --> scripts_agent_seat_mjs
  scripts_creature_picker_dialog_mjs --> scripts_trait_picker_mjs
  scripts_curse_abilities_mjs --> scripts_npc_prose_table_mjs
  scripts_curse_abilities_mjs --> scripts_until_healed_mjs
  scripts_curse_abilities_mjs --> scripts_curse_common_mjs
  scripts_curse_abilities_mjs --> scripts_death_curse_mjs
  scripts_curse_abilities_mjs --> scripts_wasting_curse_mjs
  scripts_curse_hooks_mjs --> scripts_curse_common_mjs
  scripts_curse_hooks_mjs --> scripts_death_curse_mjs
  scripts_curse_hooks_mjs --> scripts_wasting_curse_mjs
  scripts_curse_hooks_mjs --> scripts_troop_segments_mjs
  scripts_curse_panel_mjs --> scripts_curse_mjs
  scripts_curse_passives_mjs --> scripts_npc_prose_table_mjs
  scripts_curse_rest_relay_mjs --> scripts_curse_common_mjs
  scripts_curse_rest_relay_mjs --> scripts_wasting_curse_mjs
  scripts_curse_rest_relay_mjs --> scripts_curse_hooks_mjs
  scripts_curse_mjs --> scripts_counteract_mjs
  scripts_curse_mjs --> scripts_npc_reactions_mjs
  scripts_curse_mjs --> scripts_troop_segments_mjs
  scripts_cursed_healing_mjs --> scripts_curse_common_mjs
  scripts_cursed_healing_mjs --> scripts_death_curse_mjs
  scripts_data_loader_mjs --> scripts_encounter_maps_mjs
  scripts_data_loader_mjs --> scripts_time_of_day_mjs
  scripts_death_curse_mjs --> scripts_curse_common_mjs
  scripts_death_not_offered_log_mjs --> scripts_offered_options_log_mjs
  scripts_default_generator_mjs --> scripts_dungeon_deck_mjs
  scripts_default_generator_mjs --> scripts_encounter_roster_mjs
  scripts_defend_our_union_mjs --> scripts_troop_reach_mjs
  scripts_defend_our_union_mjs --> scripts_npc_prose_table_mjs
  scripts_defend_our_union_mjs --> scripts_united_companions_mjs
  scripts_defensive_advance_mjs --> scripts_troop_reach_mjs
  scripts_defensive_advance_mjs --> scripts_dungeon_combat_mjs
  scripts_defensive_advance_mjs --> scripts_force_hostility_mjs
  scripts_defensive_advance_mjs --> scripts_defensive_advance_logic_mjs
  scripts_defensive_advance_mjs --> scripts_strike_damage_mjs
  scripts_defensive_advance_mjs --> scripts_troop_combatants_mjs
  scripts_devoted_guardian_mjs --> scripts_npc_prose_table_mjs
  scripts_devoted_guardian_mjs --> scripts_combat_primitives_mjs
  scripts_devoted_guardian_mjs --> scripts_placement_mjs
  scripts_devoted_guardian_mjs --> scripts_token_destination_mjs
  scripts_devoted_guardian_mjs --> scripts_force_hostility_mjs
  scripts_devoted_guardian_mjs --> scripts_creature_events_mjs
  scripts_devoted_guardian_mjs --> scripts_troop_combatants_mjs
  scripts_diabolic_impalement_mjs --> scripts_npc_carry_mjs
  scripts_diabolic_impalement_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_diabolic_impalement_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_dispelling_spellstrike_mjs --> scripts_npc_dispel_mjs
  scripts_dispelling_spellstrike_mjs --> scripts_counteract_mjs
  scripts_dispelling_spellstrike_mjs --> scripts_combat_primitives_mjs
  scripts_door_trap_triggers_mjs --> scripts_trap_placement_mjs
  scripts_door_trap_triggers_mjs --> scripts_trap_combat_mjs
  scripts_drain_blood_rider_mjs --> scripts_npc_grab_save_mjs
  scripts_drain_blood_rider_mjs --> scripts_npc_drain_variants_mjs
  scripts_drain_blood_rider_mjs --> scripts_hear_and_understand_mjs
  scripts_drain_blood_rider_mjs --> scripts_troop_segments_mjs
  scripts_drain_blood_riders_mjs --> scripts_npc_heal_records_mjs
  scripts_drain_blood_riders_mjs --> scripts_npc_own_state_mjs
  scripts_drain_blood_riders_mjs --> scripts_npc_prose_table_mjs
  scripts_drain_blood_riders_mjs --> scripts_blood_engorged_mjs
  scripts_drain_blood_riders_mjs --> scripts_drain_decay_mjs
  scripts_drain_decay_mjs --> scripts_troop_segments_mjs
  scripts_dropped_weapon_mjs --> scripts_firearm_state_mjs
  scripts_dropped_weapon_mjs --> scripts_module_actor_folder_mjs
  scripts_dropped_weapon_mjs --> scripts_scene_level_mjs
  scripts_dungeon_combat_mjs --> scripts_warshard_weapon_mjs
  scripts_dungeon_combat_mjs --> scripts_foundry_api_mjs
  scripts_dungeon_combat_mjs --> scripts_force_hostility_mjs
  scripts_dungeon_combat_mjs --> scripts_player_initiative_mjs
  scripts_dungeon_combat_mjs --> scripts_dungeon_runner_mjs
  scripts_dungeon_combat_mjs --> scripts_strategic_assessment_mjs
  scripts_dungeon_combat_mjs --> scripts_ai_history_journals_mjs
  scripts_dungeon_combat_mjs --> scripts_ai_history_pages_mjs
  scripts_dungeon_combat_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_dungeon_combat_mjs --> scripts_agent_candidates_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_regeneration_mjs
  scripts_dungeon_combat_mjs --> scripts_bond_mjs
  scripts_dungeon_combat_mjs --> scripts_aura_linked_save_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_ability_parse_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_move_parse_mjs
  scripts_dungeon_combat_mjs --> scripts_undying_myth_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_initiative_actions_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_own_event_mjs
  scripts_dungeon_combat_mjs --> scripts_turn_start_feat_trigger_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_event_history_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_fungal_possession_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_choose_one_mjs
  scripts_dungeon_combat_mjs --> scripts_scene_marker_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_heal_records_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_own_state_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_own_state_apply_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_nearby_creature_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_drain_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_drain_apply_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_grab_save_mjs
  scripts_dungeon_combat_mjs --> scripts_bond_lifecycle_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_ally_area_apply_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_marked_target_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_gated_self_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_gated_self_apply_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_check_abilities_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_fire_abilities_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_swallow_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_carry_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_move_trailing_mjs
  scripts_dungeon_combat_mjs --> scripts_terrain_mjs
  scripts_dungeon_combat_mjs --> scripts_rock_earth_terrain_mjs
  scripts_dungeon_combat_mjs --> scripts_magical_darkness_mjs
  scripts_dungeon_combat_mjs --> scripts_light_adapter_mjs
  scripts_dungeon_combat_mjs --> scripts_bleed_lock_mjs
  scripts_dungeon_combat_mjs --> scripts_light_model_mjs
  scripts_dungeon_combat_mjs --> scripts_terrain_balance_mjs
  scripts_dungeon_combat_mjs --> scripts_terrain_modes_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_trample_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_strike_shapes_mjs
  scripts_dungeon_combat_mjs --> scripts_surgical_wound_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_spell_riders_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_dispel_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_counteract_targets_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_innate_cast_mjs
  scripts_dungeon_combat_mjs --> scripts_strike_equipment_riders_mjs
  scripts_dungeon_combat_mjs --> scripts_hear_and_understand_mjs
  scripts_dungeon_combat_mjs --> scripts_combatant_transform_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_corpse_targeting_parse_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_brain_collect_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_area_heal_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_dying_abilities_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_timed_self_state_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_suspended_effects_mjs
  scripts_dungeon_combat_mjs --> scripts_inhabit_body_mjs
  scripts_dungeon_combat_mjs --> scripts_corpses_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_spell_outcome_mjs
  scripts_dungeon_combat_mjs --> scripts_breath_hooks_mjs
  scripts_dungeon_combat_mjs --> scripts_submerged_regions_mjs
  scripts_dungeon_combat_mjs --> scripts_curse_mjs
  scripts_dungeon_combat_mjs --> scripts_item_destruction_dialog_mjs
  scripts_dungeon_combat_mjs --> scripts_unveil_secret_mjs
  scripts_dungeon_combat_mjs --> scripts_flash_web_mjs
  scripts_dungeon_combat_mjs --> scripts_immunity_effect_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_dungeon_combat_mjs --> scripts_save_outcome_effects_mjs
  scripts_dungeon_combat_mjs --> scripts_save_outcome_hooks_mjs
  scripts_dungeon_combat_mjs --> scripts_sustained_effects_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_summon_parse_mjs
  scripts_dungeon_combat_mjs --> scripts_summon_derive_mjs
  scripts_dungeon_combat_mjs --> scripts_mount_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_prose_table_mjs
  scripts_dungeon_combat_mjs --> scripts_afflictions_mjs
  scripts_dungeon_combat_mjs --> scripts_form_state_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_prose_abilities_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_prose_toggle_mjs
  scripts_dungeon_combat_mjs --> scripts_ability_memory_mjs
  scripts_dungeon_combat_mjs --> scripts_creature_events_mjs
  scripts_dungeon_combat_mjs --> scripts_linked_effect_mjs
  scripts_dungeon_combat_mjs --> scripts_hazard_buffs_mjs
  scripts_dungeon_combat_mjs --> scripts_stolen_items_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_prose_execute_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_ally_area_table_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_rage_execute_mjs
  scripts_dungeon_combat_mjs --> scripts_aura_source_mjs
  scripts_dungeon_combat_mjs --> scripts_fire_sources_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_summon_mjs
  scripts_dungeon_combat_mjs --> scripts_pathfinding_mjs
  scripts_dungeon_combat_mjs --> scripts_placement_mjs
  scripts_dungeon_combat_mjs --> scripts_token_walk_mjs
  scripts_dungeon_combat_mjs --> scripts_prose_zones_mjs
  scripts_dungeon_combat_mjs --> scripts_trigger_rune_mjs
  scripts_dungeon_combat_mjs --> scripts_area_move_mjs
  scripts_dungeon_combat_mjs --> scripts_dungeon_sound_mjs
  scripts_dungeon_combat_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_dungeon_combat_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_dungeon_combat_mjs --> scripts_trap_combat_mjs
  scripts_dungeon_combat_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_dungeon_combat_mjs --> scripts_self_effect_denylist_mjs
  scripts_dungeon_combat_mjs --> scripts_agent_action_display_mjs
  scripts_dungeon_combat_mjs --> scripts_targeted_feat_actions_mjs
  scripts_dungeon_combat_mjs --> scripts_marked_toggle_effects_mjs
  scripts_dungeon_combat_mjs --> scripts_marked_target_requirements_mjs
  scripts_dungeon_combat_mjs --> scripts_feat_requirement_predicates_mjs
  scripts_dungeon_combat_mjs --> scripts_cover_fire_mjs
  scripts_dungeon_combat_mjs --> scripts_sustaining_steel_mjs
  scripts_dungeon_combat_mjs --> scripts_monster_hunter_mjs
  scripts_dungeon_combat_mjs --> scripts_mountain_stance_mjs
  scripts_dungeon_combat_mjs --> scripts_toss_move_mjs
  scripts_dungeon_combat_mjs --> scripts_maelstrom_flow_mjs
  scripts_dungeon_combat_mjs --> scripts_spellstrike_mjs
  scripts_dungeon_combat_mjs --> scripts_leap_move_mjs
  scripts_dungeon_combat_mjs --> scripts_firearm_state_mjs
  scripts_dungeon_combat_mjs --> scripts_condition_uuid_mjs
  scripts_dungeon_combat_mjs --> scripts_agent_feature_state_mjs
  scripts_dungeon_combat_mjs --> scripts_feat_effect_choices_mjs
  scripts_dungeon_combat_mjs --> scripts_feat_action_shapes_mjs
  scripts_dungeon_combat_mjs --> scripts_spellshape_state_mjs
  scripts_dungeon_combat_mjs --> scripts_kinetic_state_mjs
  scripts_dungeon_combat_mjs --> scripts_feat_action_sequences_mjs
  scripts_dungeon_combat_mjs --> scripts_antagonize_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_reactions_mjs
  scripts_dungeon_combat_mjs --> scripts_counteract_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_reactions_death_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_reactions_bespoke_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_reactions_ally_mjs
  scripts_dungeon_combat_mjs --> scripts_character_reaction_feats_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_opportune_dodge_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_reactions_saves_mjs
  scripts_dungeon_combat_mjs --> scripts_player_reactions_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_reactions_other_death_mjs
  scripts_dungeon_combat_mjs --> scripts_ostovite_chariot_mjs
  scripts_dungeon_combat_mjs --> scripts_vool_stake_pick_mjs
  scripts_dungeon_combat_mjs --> scripts_go_dark_reveal_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_ambush_mjs
  scripts_dungeon_combat_mjs --> scripts_prng_mjs
  scripts_dungeon_combat_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_dungeon_combat_mjs --> scripts_instant_backup_mjs
  scripts_dungeon_combat_mjs --> scripts_gunslinger_ally_reactions_mjs
  scripts_dungeon_combat_mjs --> scripts_change_characters_mjs
  scripts_dungeon_combat_mjs --> scripts_enemy_choice_mjs
  scripts_dungeon_combat_mjs --> scripts_npc_check_heal_mjs
  scripts_dungeon_combat_mjs --> scripts_stealth_detection_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_primitives_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_leaves_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_leaves_2_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_leaves_3_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_leaves_4_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_seams_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_base_reactions_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_spell_executors_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_strike_reactions_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_death_and_movement_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_self_and_casts_mjs
  scripts_dungeon_combat_mjs --> scripts_combat_agent_loop_mjs
  scripts_dungeon_customization_fulfillment_mjs --> scripts_agent_service_client_mjs
  scripts_dungeon_customization_fulfillment_mjs --> scripts_time_of_day_mjs
  scripts_dungeon_customization_fulfillment_mjs --> scripts_trap_combat_mjs
  scripts_dungeon_customization_fulfillment_mjs --> scripts_dungeon_runner_mjs
  scripts_dungeon_deck_mjs --> scripts_prng_mjs
  scripts_dungeon_deck_mjs --> scripts_treasure_mjs
  scripts_dungeon_follow_mechanics_mjs --> scripts_pathfinding_mjs
  scripts_dungeon_follow_mechanics_mjs --> scripts_placement_mjs
  scripts_dungeon_follow_mjs --> scripts_dungeon_runner_mjs
  scripts_dungeon_follow_mjs --> scripts_dungeon_remote_mjs
  scripts_dungeon_follow_mjs --> scripts_pathfinding_mjs
  scripts_dungeon_follow_mjs --> scripts_placement_mjs
  scripts_dungeon_follow_mjs --> scripts_token_walk_mjs
  scripts_dungeon_follow_mjs --> scripts_dungeon_follow_mechanics_mjs
  scripts_dungeon_layout_mjs --> scripts_prng_mjs
  scripts_dungeon_layout_mjs --> scripts_hallway_width_mjs
  scripts_dungeon_remote_mjs --> scripts_player_choice_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_combat_mjs
  scripts_dungeon_remote_mjs --> scripts_player_reactions_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_runner_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_permissions_mjs
  scripts_dungeon_remote_mjs --> scripts_room_feature_tokens_mjs
  scripts_dungeon_remote_mjs --> scripts_room_description_mjs
  scripts_dungeon_remote_mjs --> scripts_ui_dungeon_app_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_scene_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_levels_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_stairs_mjs
  scripts_dungeon_remote_mjs --> scripts_trap_combat_mjs
  scripts_dungeon_remote_mjs --> scripts_dungeon_follow_mjs
  scripts_dungeon_remote_mjs --> scripts_loot_to_stash_mjs
  scripts_dungeon_reseed_mjs --> scripts_dungeon_layout_mjs
  scripts_dungeon_reseed_mjs --> scripts_dungeon_scene_mjs
  scripts_dungeon_reseed_mjs --> scripts_dungeon_stub_oracle_mjs
  scripts_dungeon_reseed_mjs --> scripts_dungeon_retreat_mjs
  scripts_dungeon_runner_mjs --> scripts_generator_registry_mjs
  scripts_dungeon_runner_mjs --> scripts_dungeon_deck_mjs
  scripts_dungeon_runner_mjs --> scripts_ambient_sound_mjs
  scripts_dungeon_runner_mjs --> scripts_dungeon_levels_mjs
  scripts_dungeon_runner_mjs --> scripts_environments_mjs
  scripts_dungeon_runner_mjs --> scripts_data_loader_mjs
  scripts_dungeon_runner_mjs --> scripts_dungeon_retreat_mjs
  scripts_dungeon_runner_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_dungeon_runner_mjs --> scripts_puzzle_mechanics_mjs
  scripts_dungeon_runner_mjs --> scripts_ai_history_journals_mjs
  scripts_dungeon_runner_mjs --> scripts_quests_mjs
  scripts_dungeon_runner_mjs --> scripts_narrative_room_effects_mjs
  scripts_dungeon_scene_mjs --> scripts_dungeon_layout_mjs
  scripts_dungeon_scene_mjs --> scripts_hallway_width_mjs
  scripts_dungeon_scene_mjs --> scripts_dungeon_levels_mjs
  scripts_dungeon_scene_mjs --> scripts_placement_mjs
  scripts_dungeon_scene_mjs --> scripts_room_feature_tokens_mjs
  scripts_dungeon_scene_mjs --> scripts_encounter_generator_mjs
  scripts_dungeon_scene_mjs --> scripts_quest_foe_mjs
  scripts_dungeon_scene_mjs --> scripts_room_description_mjs
  scripts_dungeon_scene_mjs --> scripts_dungeon_runner_mjs
  scripts_dungeon_scene_mjs --> scripts_game_clock_mjs
  scripts_dungeon_scene_mjs --> scripts_dungeon_retreat_mjs
  scripts_dungeon_scene_mjs --> scripts_dungeon_deck_mjs
  scripts_dungeon_scene_mjs --> scripts_dungeon_combat_mjs
  scripts_dungeon_scene_mjs --> scripts_bond_lifecycle_mjs
  scripts_dungeon_scene_mjs --> scripts_corpse_cleanup_mjs
  scripts_dungeon_scene_mjs --> scripts_module_actor_folder_mjs
  scripts_dungeon_scene_mjs --> scripts_mythic_points_mjs
  scripts_dungeon_scene_mjs --> scripts_data_loader_mjs
  scripts_dungeon_scene_mjs --> scripts_creature_art_mjs
  scripts_dungeon_scene_mjs --> scripts_art_module_mjs
  scripts_dungeon_scene_mjs --> scripts_room_feature_art_mjs
  scripts_dungeon_scene_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_dungeon_scene_mjs --> scripts_narrative_mechanics_mjs
  scripts_dungeon_scene_mjs --> scripts_foundry_api_mjs
  scripts_dungeon_scene_mjs --> scripts_trap_library_mjs
  scripts_dungeon_scene_mjs --> scripts_scratch_force_trap_mjs
  scripts_dungeon_scene_mjs --> scripts_trap_placement_order_mjs
  scripts_dungeon_scene_mjs --> scripts_trap_placement_mjs
  scripts_dungeon_scene_mjs --> scripts_trap_combat_mjs
  scripts_dungeon_scene_mjs --> scripts_trap_mechanics_mjs
  scripts_dungeon_scene_mjs --> scripts_scene_level_mjs
  scripts_dungeon_scene_mjs --> scripts_hazard_turn_mjs
  scripts_dungeon_scene_mjs --> scripts_hazard_part_placement_mjs
  scripts_dungeon_scene_mjs --> scripts_room_terrain_regions_mjs
  scripts_dungeon_scene_mjs --> scripts_prng_mjs
  scripts_dungeon_scene_mjs --> scripts_corridor_pieces_mjs
  scripts_dungeon_sound_mjs --> scripts_audio_mjs
  scripts_dungeon_sound_mjs --> scripts_sound_layers_mjs
  scripts_dungeon_sound_mjs --> scripts_sound_pack_maps_mjs
  scripts_dungeon_sound_mjs --> scripts_sound_slots_mjs
  scripts_dungeon_stairs_mjs --> scripts_dungeon_levels_mjs
  scripts_dungeon_stairs_mjs --> scripts_dungeon_layout_mjs
  scripts_dungeon_stairs_mjs --> scripts_prng_mjs
  scripts_dungeon_stairs_mjs --> scripts_dungeon_runner_mjs
  scripts_dungeon_stairs_mjs --> scripts_dungeon_scene_mjs
  scripts_dungeon_stairs_mjs --> scripts_ui_dungeon_app_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_force_hostility_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_npc_carry_rider_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_npc_carry_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_area_move_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_cat_fall_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_drain_blood_rider_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_npc_attach_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_strike_exposure_rider_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_npc_prose_table_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_carry_landing_mjs
  scripts_dungeon_strike_riders_mjs --> scripts_troop_segments_mjs
  scripts_dungeon_stub_oracle_mjs --> scripts_dungeon_layout_mjs
  scripts_effect_next_roll_patches_mjs --> scripts_npc_prose_table_mjs
  scripts_elemental_blast_mjs --> scripts_troop_reach_mjs
  scripts_elemental_blast_mjs --> scripts_kinetic_state_mjs
  scripts_elemental_blast_mjs --> scripts_combat_leaves_mjs
  scripts_elemental_blast_mjs --> scripts_combat_leaves_2_mjs
  scripts_elemental_blast_mjs --> scripts_combat_leaves_3_mjs
  scripts_elemental_blast_mjs --> scripts_combat_primitives_mjs
  scripts_elemental_blast_mjs --> scripts_npc_own_event_mjs
  scripts_elemental_blast_mjs --> scripts_trap_combat_mjs
  scripts_elemental_blast_mjs --> scripts_module_roll_marker_mjs
  scripts_elemental_blast_mjs --> scripts_blast_reactions_mjs
  scripts_elemental_blast_mjs --> scripts_blast_attack_parity_mjs
  scripts_elemental_blast_mjs --> scripts_vocabulary_caps_mjs
  scripts_encounter_deck_mjs --> scripts_prng_mjs
  scripts_encounter_force_model_mjs --> scripts_force_budget_mjs
  scripts_encounter_force_model_mjs --> scripts_environments_mjs
  scripts_encounter_force_model_mjs --> scripts_encounter_pins_mjs
  scripts_encounter_force_model_mjs --> scripts_encounter_loot_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_trait_picker_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_force_budget_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_encounter_roster_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_environments_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_encounter_maps_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_data_loader_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_encounter_pins_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_force_presets_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_agent_seat_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_encounter_loot_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_creature_picker_dialog_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_encounter_participants_mjs
  scripts_encounter_forces_dialog_mjs --> scripts_encounter_force_model_mjs
  scripts_encounter_generator_mjs --> scripts_foundry_api_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_deck_mjs
  scripts_encounter_generator_mjs --> scripts_generator_registry_mjs
  scripts_encounter_generator_mjs --> scripts_data_loader_mjs
  scripts_encounter_generator_mjs --> scripts_environments_mjs
  scripts_encounter_generator_mjs --> scripts_npc_ambush_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_maps_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_scene_mjs
  scripts_encounter_generator_mjs --> scripts_scene_level_mjs
  scripts_encounter_generator_mjs --> scripts_guardian_pairing_mjs
  scripts_encounter_generator_mjs --> scripts_generated_form_flags_mjs
  scripts_encounter_generator_mjs --> scripts_time_of_day_mjs
  scripts_encounter_generator_mjs --> scripts_creature_art_mjs
  scripts_encounter_generator_mjs --> scripts_art_module_mjs
  scripts_encounter_generator_mjs --> scripts_dungeon_combat_mjs
  scripts_encounter_generator_mjs --> scripts_cover_items_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_roster_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_pins_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_forces_dialog_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_participants_mjs
  scripts_encounter_generator_mjs --> scripts_encounter_loot_mjs
  scripts_encounter_generator_mjs --> scripts_force_budget_mjs
  scripts_encounter_loot_mjs --> scripts_treasure_mjs
  scripts_encounter_maps_mjs --> scripts_environments_mjs
  scripts_encounter_roster_mjs --> scripts_environments_mjs
  scripts_encounter_roster_mjs --> scripts_time_of_day_mjs
  scripts_encounter_scene_mjs --> scripts_cover_items_mjs
  scripts_encounter_scene_mjs --> scripts_encounter_maps_mjs
  scripts_encounter_scene_mjs --> scripts_environments_mjs
  scripts_encounter_scene_mjs --> scripts_light_model_mjs
  scripts_encounter_scene_mjs --> scripts_scene_level_mjs
  scripts_ended_by_gm_card_mjs --> scripts_npc_ended_by_mjs
  scripts_ended_by_gm_card_mjs --> scripts_npc_ended_by_execute_mjs
  scripts_energy_ablation_mjs --> scripts_spellshape_pending_mjs
  scripts_energy_ablation_mjs --> scripts_feat_effect_choices_mjs
  scripts_energy_ablation_mjs --> scripts_combat_scoped_effect_mjs
  scripts_equipment_damage_mjs --> scripts_weapon_material_mjs
  scripts_escape_grab_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_escape_grab_mjs --> scripts_combat_primitives_mjs
  scripts_escape_grab_mjs --> scripts_area_move_mjs
  scripts_escape_grab_mjs --> scripts_escape_map_mjs
  scripts_escape_grab_mjs --> scripts_unarmed_escape_mjs
  scripts_escape_grab_mjs --> scripts_escape_crit_fail_reaction_mjs
  scripts_escape_grab_mjs --> scripts_escape_block_mjs
  scripts_escape_map_mjs --> scripts_maneuver_feat_modifiers_mjs
  scripts_exit_stage_core_mjs --> scripts_placement_mjs
  scripts_exit_stage_core_mjs --> scripts_combat_primitives_mjs
  scripts_exit_stage_core_mjs --> scripts_combat_leaves_mjs
  scripts_exit_stage_core_mjs --> scripts_combat_leaves_3_mjs
  scripts_exit_stage_core_mjs --> scripts_pathfinding_mjs
  scripts_exit_stage_core_mjs --> scripts_change_characters_mjs
  scripts_exit_stage_mjs --> scripts_npc_prose_table_mjs
  scripts_exit_stage_mjs --> scripts_change_characters_logic_mjs
  scripts_extra_reaction_mjs --> scripts_incoming_attack_lifecycle_mjs
  scripts_extra_reaction_mjs --> scripts_combat_leaves_mjs
  scripts_extra_reaction_mjs --> scripts_dungeon_sound_mjs
  scripts_false_foe_mjs --> scripts_troop_reach_mjs
  scripts_false_foe_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_false_foe_mjs --> scripts_npc_ongoing_execute_mjs
  scripts_fascinated_ends_mjs --> scripts_ongoing_schedule_mjs
  scripts_fascinated_ends_mjs --> scripts_pending_damagers_mjs
  scripts_fated_duel_feat_mjs --> scripts_troop_reach_mjs
  scripts_fated_duel_feat_mjs --> scripts_fated_duel_mjs
  scripts_fated_duel_feat_mjs --> scripts_mythic_points_mjs
  scripts_fated_duel_feat_mjs --> scripts_combat_primitives_mjs
  scripts_fated_duel_feat_mjs --> scripts_combat_leaves_mjs
  scripts_fated_duel_feat_mjs --> scripts_combat_leaves_3_mjs
  scripts_fated_duel_guards_mjs --> scripts_fated_duel_mjs
  scripts_fated_duel_guards_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_fated_duel_guards_mjs --> scripts_combat_primitives_mjs
  scripts_fated_duel_guards_mjs --> scripts_combat_leaves_mjs
  scripts_fated_duel_guards_mjs --> scripts_damage_delta_mjs
  scripts_fated_duel_guards_mjs --> scripts_troop_combatants_mjs
  scripts_fated_duel_hooks_mjs --> scripts_fated_duel_guards_mjs
  scripts_fated_duel_mjs --> scripts_npc_prose_table_mjs
  scripts_feat_action_allowlist_mjs --> scripts_kinetic_requires_mjs
  scripts_feat_action_allowlist_mjs --> scripts_spellshape_state_mjs
  scripts_feat_action_overrides_mjs --> scripts_npc_self_parse_mjs
  scripts_feat_action_overrides_mjs --> scripts_feat_action_sequences_mjs
  scripts_feat_action_sequences_mjs --> scripts_npc_ability_parse_mjs
  scripts_feat_action_sequences_mjs --> scripts_npc_strike_shapes_mjs
  scripts_feat_action_shapes_mjs --> scripts_npc_self_parse_mjs
  scripts_feat_action_shapes_mjs --> scripts_npc_ability_parse_mjs
  scripts_feat_action_shapes_mjs --> scripts_feat_action_overrides_mjs
  scripts_feat_action_shapes_mjs --> scripts_feat_action_sequences_mjs
  scripts_feat_action_shapes_mjs --> scripts_marked_target_requirements_mjs
  scripts_feat_action_shapes_mjs --> scripts_kinetic_requires_mjs
  scripts_feat_action_shapes_mjs --> scripts_clear_as_air_mjs
  scripts_feat_action_shapes_mjs --> scripts_fresh_produce_mjs
  scripts_feat_action_shapes_mjs --> scripts_conflagration_walk_mjs
  scripts_feat_action_shapes_mjs --> scripts_spellshape_state_mjs
  scripts_feat_action_shapes_mjs --> scripts_npc_prose_table_mjs
  scripts_feat_action_shapes_mjs --> scripts_feat_action_allowlist_mjs
  scripts_feat_effect_choices_mjs --> scripts_choice_resolvers_mjs
  scripts_feat_effect_choices_mjs --> scripts_battle_form_mjs
  scripts_feint_off_guard_effect_mjs --> scripts_combat_scoped_effect_mjs
  scripts_fire_sources_mjs --> scripts_magical_darkness_mjs
  scripts_fire_sources_mjs --> scripts_spells_in_play_mjs
  scripts_firearm_state_mjs --> scripts_npc_self_parse_mjs
  scripts_first_attack_toggle_mjs --> scripts_npc_prose_table_mjs
  scripts_fixture_items_mjs --> scripts_forced_decisions_mjs
  scripts_flanking_indicator_mjs --> scripts_placement_mjs
  scripts_flash_web_mjs --> scripts_area_move_mjs
  scripts_flash_web_mjs --> scripts_npc_ended_by_mjs
  scripts_flat_check_probe_mjs --> scripts_light_adapter_mjs
  scripts_flat_check_probe_mjs --> scripts_light_model_mjs
  scripts_flat_check_probe_mjs --> scripts_combat_leaves_mjs
  scripts_flat_check_probe_mjs --> scripts_roll_for_actor_mjs
  scripts_flurry_of_blows_logic_mjs --> scripts_defensive_advance_logic_mjs
  scripts_flurry_of_blows_logic_mjs --> scripts_troop_combatants_mjs
  scripts_flurry_of_blows_mjs --> scripts_troop_reach_mjs
  scripts_flurry_of_blows_mjs --> scripts_force_hostility_mjs
  scripts_flurry_of_blows_mjs --> scripts_defensive_advance_logic_mjs
  scripts_flurry_of_blows_mjs --> scripts_defensive_advance_mjs
  scripts_flurry_of_blows_mjs --> scripts_strike_damage_mjs
  scripts_flurry_of_blows_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_flurry_of_blows_mjs --> scripts_stunning_blows_mjs
  scripts_flurry_of_blows_mjs --> scripts_troop_combatants_mjs
  scripts_flyer_fall_mjs --> scripts_area_move_mjs
  scripts_flyer_fall_mjs --> scripts_cat_fall_mjs
  scripts_flyer_fall_mjs --> scripts_carry_landing_mjs
  scripts_flyer_fall_mjs --> scripts_npc_glide_mjs
  scripts_flyer_fall_mjs --> scripts_npc_prose_table_mjs
  scripts_flyer_fall_mjs --> scripts_clear_flag_mjs
  scripts_flyer_fall_mjs --> scripts_scripted_move_mjs
  scripts_flyer_takeoff_mjs --> scripts_combat_primitives_mjs
  scripts_flyer_takeoff_mjs --> scripts_combat_leaves_mjs
  scripts_flyer_takeoff_mjs --> scripts_combat_leaves_2_mjs
  scripts_flyer_takeoff_mjs --> scripts_combat_leaves_3_mjs
  scripts_flyer_takeoff_mjs --> scripts_combat_leaves_4_mjs
  scripts_flyer_takeoff_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_flyer_takeoff_mjs --> scripts_npc_powerful_dive_mjs
  scripts_force_allied_mjs --> scripts_force_hostility_mjs
  scripts_force_budget_mjs --> scripts_encounter_roster_mjs
  scripts_force_hostility_dialog_mjs --> scripts_force_hostility_mjs
  scripts_force_hostility_dialog_mjs --> scripts_force_allied_mjs
  scripts_force_hostility_dialog_mjs --> scripts_dungeon_combat_mjs
  scripts_force_hostility_dialog_mjs --> scripts_agent_seat_mjs
  scripts_force_hostility_mjs --> scripts_flag_write_mjs
  scripts_force_hostility_mjs --> scripts_controlled_creature_mjs
  scripts_force_loot_mjs --> scripts_encounter_loot_mjs
  scripts_force_loot_mjs --> scripts_force_hostility_mjs
  scripts_force_loot_mjs --> scripts_combat_primitives_mjs
  scripts_force_presets_mjs --> scripts_encounter_force_model_mjs
  scripts_forced_actions_mjs --> scripts_clear_flag_mjs
  scripts_forced_actions_mjs --> scripts_troop_segments_mjs
  scripts_forced_actions_mjs --> scripts_condition_uuid_mjs
  scripts_forced_decisions_mjs --> scripts_scratch_dungeon_mjs
  scripts_forced_decisions_mjs --> scripts_scratch_rewards_mjs
  scripts_forced_move_single_mjs --> scripts_scripted_move_mjs
  scripts_forced_strike_mjs --> scripts_combat_scoped_effect_mjs
  scripts_form_giggles_mjs --> scripts_form_state_mjs
  scripts_form_giggles_mjs --> scripts_placement_mjs
  scripts_form_giggles_mjs --> scripts_troop_segments_mjs
  scripts_form_state_mjs --> scripts_agent_candidates_mjs
  scripts_form_state_mjs --> scripts_battle_form_mjs
  scripts_form_state_mjs --> scripts_form_strikes_mjs
  scripts_form_state_mjs --> scripts_clear_flag_mjs
  scripts_foundry_api_mjs --> scripts_placement_mjs
  scripts_foundry_api_mjs --> scripts_encounter_roster_mjs
  scripts_foundry_api_mjs --> scripts_prng_mjs
  scripts_foundry_api_mjs --> scripts_cover_items_mjs
  scripts_foundry_api_mjs --> scripts_module_actor_folder_mjs
  scripts_foundry_api_mjs --> scripts_trap_combat_mjs
  scripts_foundry_api_mjs --> scripts_npc_ambush_mjs
  scripts_foundry_api_mjs --> scripts_treasure_mjs
  scripts_foundry_api_mjs --> scripts_scene_level_mjs
  scripts_foundry_api_mjs --> scripts_choice_set_mjs
  scripts_foundry_api_mjs --> scripts_trap_placement_mjs
  scripts_fresh_produce_feat_mjs --> scripts_feat_action_shapes_mjs
  scripts_fresh_produce_feat_mjs --> scripts_combat_primitives_mjs
  scripts_fresh_produce_feat_mjs --> scripts_combat_leaves_mjs
  scripts_fresh_produce_feat_mjs --> scripts_combat_leaves_2_mjs
  scripts_fresh_produce_feat_mjs --> scripts_fresh_produce_mjs
  scripts_fresh_produce_mjs --> scripts_npc_prose_table_mjs
  scripts_furious_finish_steps_mjs --> scripts_rage_rounds_mjs
  scripts_furious_finish_steps_mjs --> scripts_feat_effect_choices_mjs
  scripts_furious_finish_steps_mjs --> scripts_timed_fatigued_mjs
  scripts_generated_form_flags_mjs --> scripts_npc_prose_table_mjs
  scripts_generated_form_flags_mjs --> scripts_prng_mjs
  scripts_generated_form_flags_mjs --> scripts_combat_primitives_mjs
  scripts_giant_ant_army_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_giant_ant_army_mjs --> scripts_npc_prose_table_mjs
  scripts_giant_ant_army_mjs --> scripts_npc_army_grab_table_mjs
  scripts_giant_ant_army_mjs --> scripts_troop_segments_mjs
  scripts_giant_ant_army_mjs --> scripts_mandible_frenzy_record_mjs
  scripts_giant_ant_army_mjs --> scripts_creature_events_mjs
  scripts_giant_ant_army_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_giant_ant_army_mjs --> scripts_area_move_mjs
  scripts_giant_ant_army_mjs --> scripts_afflictions_mjs
  scripts_giant_ant_army_mjs --> scripts_combat_primitives_mjs
  scripts_giant_ant_army_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_giant_ant_army_mjs --> scripts_trap_combat_mjs
  scripts_gm_ai_control_mjs --> scripts_dungeon_runner_mjs
  scripts_gm_ai_control_mjs --> scripts_combat_primitives_mjs
  scripts_gm_ai_control_mjs --> scripts_combat_leaves_mjs
  scripts_gm_ai_control_mjs --> scripts_npc_reactions_mjs
  scripts_go_dark_reveal_mjs --> scripts_npc_prose_table_mjs
  scripts_go_dark_reveal_mjs --> scripts_npc_prose_toggle_mjs
  scripts_go_dark_reveal_mjs --> scripts_clear_flag_mjs
  scripts_go_dark_reveal_mjs --> scripts_troop_segments_mjs
  scripts_grab_limb_holds_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_guardian_defenses_mjs --> scripts_area_inclusion_mjs
  scripts_guardian_defenses_mjs --> scripts_bond_mjs
  scripts_guardian_pairing_mjs --> scripts_bond_mjs
  scripts_guardian_pairing_mjs --> scripts_bond_lifecycle_mjs
  scripts_guardian_pairing_mjs --> scripts_combat_primitives_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_troop_reach_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_roll_for_actor_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_npc_reactions_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_firearm_state_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_stealth_detection_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_combat_primitives_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_combat_leaves_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_combat_leaves_2_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_combat_leaves_3_mjs
  scripts_gunslinger_ally_reactions_mjs --> scripts_cover_calc_mjs
  scripts_gunslinger_shot_feats_mjs --> scripts_roll_for_actor_mjs
  scripts_gunslinger_shot_feats_mjs --> scripts_firearm_state_mjs
  scripts_gunslinger_shot_feats_mjs --> scripts_condition_uuid_mjs
  scripts_gunslinger_shot_feats_mjs --> scripts_reload_composition_feats_mjs
  scripts_hallway_width_mjs --> scripts_prng_mjs
  scripts_hat_toss_mjs --> scripts_npc_prose_table_mjs
  scripts_hat_toss_mjs --> scripts_troop_segments_mjs
  scripts_hazard_action_trigger_mjs --> scripts_hazard_reactions_mjs
  scripts_hazard_action_trigger_mjs --> scripts_hazard_reaction_runtime_mjs
  scripts_hazard_action_trigger_mjs --> scripts_hazard_area_mjs
  scripts_hazard_action_trigger_mjs --> scripts_stride_refusal_mjs
  scripts_hazard_action_trigger_mjs --> scripts_hazard_turn_mjs
  scripts_hazard_action_trigger_mjs --> scripts_trap_combat_mjs
  scripts_hazard_action_trigger_mjs --> scripts_afflictions_mjs
  scripts_hazard_action_trigger_mjs --> scripts_save_speaker_combatant_mjs
  scripts_hazard_action_trigger_mjs --> scripts_combat_primitives_mjs
  scripts_hazard_action_trigger_mjs --> scripts_hazard_trigger_diagnosis_mjs
  scripts_hazard_buffs_mjs --> scripts_trap_combat_mjs
  scripts_hazard_buffs_mjs --> scripts_trap_mechanics_mjs
  scripts_hazard_buffs_mjs --> scripts_placement_mjs
  scripts_hazard_cast_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_hazard_channels_button_mjs --> scripts_hazard_flag_hints_mjs
  scripts_hazard_channels_button_mjs --> scripts_combat_primitives_mjs
  scripts_hazard_damage_seam_mjs --> scripts_hazard_reset_mjs
  scripts_hazard_flag_hints_mjs --> scripts_hazard_room_state_mjs
  scripts_hazard_flood_exposure_mjs --> scripts_hazard_room_state_mjs
  scripts_hazard_flood_exposure_mjs --> scripts_hazard_flag_hints_mjs
  scripts_hazard_flood_exposure_mjs --> scripts_afflictions_mjs
  scripts_hazard_flood_exposure_mjs --> scripts_combat_primitives_mjs
  scripts_hazard_immunity_mjs --> scripts_effect_trait_immunity_mjs
  scripts_hazard_move_mjs --> scripts_pathfinding_mjs
  scripts_hazard_move_mjs --> scripts_placement_mjs
  scripts_hazard_move_mjs --> scripts_troop_segments_mjs
  scripts_hazard_part_hud_mjs --> scripts_hazard_turn_mjs
  scripts_hazard_part_hud_mjs --> scripts_hazard_parts_mjs
  scripts_hazard_part_hud_mjs --> scripts_hazard_part_placement_mjs
  scripts_hazard_part_placement_mjs --> scripts_placement_mjs
  scripts_hazard_part_placement_mjs --> scripts_hazard_area_mjs
  scripts_hazard_part_placement_mjs --> scripts_hazard_parts_mjs
  scripts_hazard_part_placement_mjs --> scripts_hazard_part_state_mjs
  scripts_hazard_part_state_mjs --> scripts_scripted_move_mjs
  scripts_hazard_parts_mjs --> scripts_hazard_area_mjs
  scripts_hazard_parts_mjs --> scripts_hazard_part_state_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_reactions_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_trap_combat_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_trap_mechanics_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_placement_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_token_destination_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_prose_zones_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_dungeon_runner_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_dungeon_layout_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_stealth_detection_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_turn_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_start_combat_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_routine_save_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_reset_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_damage_seam_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_save_speaker_combatant_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_clear_flag_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_guided_hazard_save_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_forced_actions_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_combat_primitives_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_activity_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_hazard_immunity_mjs
  scripts_hazard_reaction_runtime_mjs --> scripts_troop_segments_mjs
  scripts_hazard_reactions_mjs --> scripts_npc_prose_table_mjs
  scripts_hazard_reactions_mjs --> scripts_trap_mechanics_mjs
  scripts_hazard_reactions_mjs --> scripts_pack_links_mjs
  scripts_hazard_reactions_mjs --> scripts_hazard_immunity_mjs
  scripts_hazard_reactions_mjs --> scripts_hazard_routine_save_mjs
  scripts_hazard_reset_mjs --> scripts_heal_args_mjs
  scripts_hazard_reset_mjs --> scripts_npc_prose_table_mjs
  scripts_hazard_routine_cast_mjs --> scripts_hazard_cast_mjs
  scripts_hazard_routine_cast_mjs --> scripts_spell_degree_cast_mjs
  scripts_hazard_routine_move_mjs --> scripts_hazard_move_mjs
  scripts_hazard_routine_move_mjs --> scripts_hazard_routine_save_mjs
  scripts_hazard_routine_move_mjs --> scripts_scripted_move_mjs
  scripts_hazard_routine_move_mjs --> scripts_troop_area_fanout_mjs
  scripts_hazard_routine_move_mjs --> scripts_troop_segments_mjs
  scripts_hazard_routine_room_mjs --> scripts_hazard_routine_save_mjs
  scripts_hazard_routine_room_mjs --> scripts_hazard_area_mjs
  scripts_hazard_routine_room_mjs --> scripts_hazard_room_state_mjs
  scripts_hazard_routine_room_mjs --> scripts_save_outcome_effects_mjs
  scripts_hazard_routine_room_mjs --> scripts_submerged_regions_mjs
  scripts_hazard_routine_room_mjs --> scripts_troop_segments_mjs
  scripts_hazard_routine_save_mjs --> scripts_condition_uuid_mjs
  scripts_hazard_routine_save_mjs --> scripts_forced_actions_mjs
  scripts_hazard_routine_save_mjs --> scripts_troop_segments_mjs
  scripts_hazard_routine_save_mjs --> scripts_area_damage_option_mjs
  scripts_hazard_routine_save_mjs --> scripts_hazard_immunity_mjs
  scripts_hazard_routine_save_mjs --> scripts_hazard_reset_mjs
  scripts_hazard_routine_save_mjs --> scripts_npc_reactions_death_mjs
  scripts_hazard_sheet_hint_mjs --> scripts_hazard_flag_hints_mjs
  scripts_hazard_start_combat_mjs --> scripts_hazard_turn_mjs
  scripts_hazard_start_combat_mjs --> scripts_dungeon_runner_mjs
  scripts_hazard_trigger_diagnosis_mjs --> scripts_hazard_reactions_mjs
  scripts_hazard_trigger_diagnosis_mjs --> scripts_hazard_area_mjs
  scripts_hazard_trigger_diagnosis_mjs --> scripts_hazard_turn_mjs
  scripts_hazard_turn_runtime_mjs --> scripts_hazard_turn_mjs
  scripts_hazard_turn_runtime_mjs --> scripts_hazard_routine_room_mjs
  scripts_hazard_turn_runtime_mjs --> scripts_hazard_action_trigger_mjs
  scripts_hazard_turn_runtime_mjs --> scripts_hazard_routine_move_mjs
  scripts_hazard_turn_runtime_mjs --> scripts_hazard_routine_cast_mjs
  scripts_hazard_turn_runtime_mjs --> scripts_combat_primitives_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_hp_mjs
  scripts_hazard_turn_mjs --> scripts_troop_segments_mjs
  scripts_hazard_turn_mjs --> scripts_npc_prose_table_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_area_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_routine_save_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_routine_move_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_routine_room_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_routine_room_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_routine_cast_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_room_state_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_reactions_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_activity_mjs
  scripts_hazard_turn_mjs --> scripts_combat_primitives_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_parts_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_part_state_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_part_placement_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_flood_exposure_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_flag_hints_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_channels_button_mjs
  scripts_hazard_turn_mjs --> scripts_hazard_reset_mjs
  scripts_hear_and_understand_mjs --> scripts_condition_uuid_mjs
  scripts_hidden_choice_log_mjs --> scripts_feat_effect_choices_mjs
  scripts_hp_tier_effect_mjs --> scripts_npc_prose_table_mjs
  scripts_hp_tier_effect_mjs --> scripts_condition_uuid_mjs
  scripts_human_combat_sound_hook_mjs --> scripts_human_combat_sounds_mjs
  scripts_human_combat_sound_hook_mjs --> scripts_module_roll_marker_mjs
  scripts_human_combat_sound_hook_mjs --> scripts_dungeon_sound_mjs
  scripts_human_combat_sound_hook_mjs --> scripts_sound_slots_mjs
  scripts_human_combat_sounds_mjs --> scripts_dungeon_sound_mjs
  scripts_human_combat_sounds_mjs --> scripts_sound_slots_mjs
  scripts_human_combat_sounds_mjs --> scripts_npc_own_event_mjs
  scripts_human_combat_sounds_mjs --> scripts_spell_cast_sounds_mjs
  scripts_icy_protection_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_icy_protection_mjs --> scripts_force_hostility_mjs
  scripts_icy_protection_mjs --> scripts_troop_segments_mjs
  scripts_immunity_effect_mjs --> scripts_save_outcome_effects_mjs
  scripts_immunity_effect_mjs --> scripts_combat_scoped_effect_mjs
  scripts_immunity_effect_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_impulse_sustain_deps_mjs --> scripts_impulse_sustain_mjs
  scripts_impulse_sustain_deps_mjs --> scripts_clear_as_air_feat_mjs
  scripts_impulse_sustain_mjs --> scripts_npc_prose_table_mjs
  scripts_impulse_sustain_mjs --> scripts_sustained_effects_mjs
  scripts_impulse_sustain_mjs --> scripts_combat_primitives_mjs
  scripts_incoming_attack_lifecycle_mjs --> scripts_npc_prose_table_mjs
  scripts_incoming_attack_lifecycle_mjs --> scripts_combat_primitives_mjs
  scripts_incoming_attack_lifecycle_mjs --> scripts_troop_combatants_mjs
  scripts_infested_shadow_mjs --> scripts_npc_prose_table_mjs
  scripts_infested_shadow_mjs --> scripts_placement_mjs
  scripts_infested_shadow_mjs --> scripts_forced_move_single_mjs
  scripts_infested_shadow_mjs --> scripts_afflictions_mjs
  scripts_infested_shadow_mjs --> scripts_scripted_move_mjs
  scripts_inhabit_body_mjs --> scripts_npc_prose_table_mjs
  scripts_inhabit_body_mjs --> scripts_flag_write_mjs
  scripts_inhabit_body_mjs --> scripts_corpses_mjs
  scripts_inhabit_body_mjs --> scripts_clear_flag_mjs
  scripts_instant_backup_mjs --> scripts_npc_reactions_mjs
  scripts_instant_backup_mjs --> scripts_firearm_state_mjs
  scripts_inventive_offensive_mjs --> scripts_combat_primitives_mjs
  scripts_item_destruction_dialog_mjs --> scripts_agent_seat_mjs
  scripts_item_destruction_dialog_mjs --> scripts_dialog_deadline_mjs
  scripts_iwr_adjustments_mjs --> scripts_damage_link_options_mjs
  scripts_iwr_bypass_damage_mjs --> scripts_iwr_adjustments_mjs
  scripts_iwr_bypass_damage_mjs --> scripts_damage_wrapper_state_mjs
  scripts_journal_encounter_block_mjs --> scripts_journal_suggestion_map_mjs
  scripts_journal_encounter_block_mjs --> scripts_encounter_pins_mjs
  scripts_journal_encounter_block_mjs --> scripts_encounter_loot_mjs
  scripts_journal_encounter_forces_mjs --> scripts_journal_encounter_block_mjs
  scripts_journal_encounter_forces_mjs --> scripts_encounter_pins_mjs
  scripts_journal_encounter_mjs --> scripts_environments_mjs
  scripts_journal_encounter_mjs --> scripts_journal_suggestion_map_mjs
  scripts_journal_encounter_mjs --> scripts_encounter_loot_mjs
  scripts_journal_encounter_mjs --> scripts_journal_encounter_block_mjs
  scripts_journal_encounter_mjs --> scripts_journal_encounter_forces_mjs
  scripts_journal_encounter_mjs --> scripts_agent_service_client_mjs
  scripts_journal_suggestion_map_mjs --> scripts_environments_mjs
  scripts_kinetic_aura_unlock_mjs --> scripts_clear_as_air_feat_mjs
  scripts_kinetic_aura_unlock_mjs --> scripts_conflagration_walk_feat_mjs
  scripts_kinetic_overflow_mjs --> scripts_combat_primitives_mjs
  scripts_kinetic_overflow_mjs --> scripts_kinetic_state_mjs
  scripts_kinetic_state_mjs --> scripts_npc_self_parse_mjs
  scripts_kinetic_state_mjs --> scripts_feat_action_shapes_mjs
  scripts_kinetic_state_mjs --> scripts_clear_as_air_mjs
  scripts_kinetic_state_mjs --> scripts_two_element_infusion_mjs
  scripts_kinetic_state_mjs --> scripts_fresh_produce_mjs
  scripts_kinetic_state_mjs --> scripts_conflagration_walk_mjs
  scripts_kinetic_state_mjs --> scripts_kinetic_requires_mjs
  scripts_lava_surface_mjs --> scripts_water_walking_mjs
  scripts_lava_surface_mjs --> scripts_terrain_mjs
  scripts_lava_surface_mjs --> scripts_area_damage_option_mjs
  scripts_lava_surface_mjs --> scripts_combat_primitives_mjs
  scripts_lava_surface_mjs --> scripts_flyer_fall_mjs
  scripts_light_adapter_mjs --> scripts_light_model_mjs
  scripts_light_adapter_mjs --> scripts_obscuring_zones_mjs
  scripts_light_adapter_mjs --> scripts_counteract_mjs
  scripts_light_of_avarice_cast_mjs --> scripts_combat_primitives_mjs
  scripts_light_of_avarice_cast_mjs --> scripts_light_of_avarice_mjs
  scripts_light_of_avarice_cast_mjs --> scripts_light_of_avarice_conditions_mjs
  scripts_light_of_avarice_cast_mjs --> scripts_troop_combatants_mjs
  scripts_light_of_avarice_conditions_mjs --> scripts_light_of_avarice_mjs
  scripts_light_of_avarice_retch_mjs --> scripts_light_of_avarice_mjs
  scripts_light_of_avarice_retch_mjs --> scripts_light_of_avarice_conditions_mjs
  scripts_light_of_avarice_mjs --> scripts_stolen_items_mjs
  scripts_light_of_avarice_mjs --> scripts_treasure_mjs
  scripts_light_of_avarice_mjs --> scripts_condition_uuid_mjs
  scripts_light_of_avarice_mjs --> scripts_npc_prose_table_mjs
  scripts_linked_effect_create_mjs --> scripts_linked_effect_mjs
  scripts_loot_to_stash_mjs --> scripts_dungeon_combat_mjs
  scripts_loot_to_stash_mjs --> scripts_corpses_mjs
  scripts_loot_to_stash_mjs --> scripts_corpse_cleanup_mjs
  scripts_loot_to_stash_mjs --> scripts_treasure_mjs
  scripts_maelstrom_flow_mjs --> scripts_spellstrike_mjs
  scripts_maelstrom_flow_mjs --> scripts_combat_scoped_effect_mjs
  scripts_magical_darkness_mjs --> scripts_light_adapter_mjs
  scripts_mandible_frenzy_mjs --> scripts_combat_primitives_mjs
  scripts_mandible_frenzy_mjs --> scripts_npc_prose_table_mjs
  scripts_mandible_frenzy_mjs --> scripts_npc_cost_scaled_area_save_mjs
  scripts_mandible_frenzy_mjs --> scripts_combat_leaves_2_mjs
  scripts_mandible_frenzy_mjs --> scripts_troop_segments_mjs
  scripts_mandible_frenzy_mjs --> scripts_npc_skill_reactions_mjs
  scripts_mandible_frenzy_mjs --> scripts_mandible_frenzy_record_mjs
  scripts_mandible_frenzy_mjs --> scripts_npc_trample_mjs
  scripts_mandible_frenzy_mjs --> scripts_area_damage_option_mjs
  scripts_mandible_frenzy_mjs --> scripts_cost_scaled_push_mjs
  scripts_marked_target_requirements_mjs --> scripts_npc_self_parse_mjs
  scripts_marshal_stance_riders_mjs --> scripts_combat_primitives_mjs
  scripts_marshal_stance_riders_mjs --> scripts_combat_leaves_mjs
  scripts_marshal_stance_riders_mjs --> scripts_monster_hunter_mjs
  scripts_marshal_stance_riders_mjs --> scripts_feat_action_shapes_mjs
  scripts_marshal_stance_riders_mjs --> scripts_save_speaker_combatant_mjs
  scripts_marshal_stance_riders_mjs --> scripts_troop_combatants_mjs
  scripts_meteoric_spellstrike_mjs --> scripts_troop_reach_mjs
  scripts_meteoric_spellstrike_mjs --> scripts_combat_primitives_mjs
  scripts_meteoric_spellstrike_mjs --> scripts_cover_items_mjs
  scripts_meteoric_spellstrike_mjs --> scripts_spellstrike_mjs
  scripts_mist_escape_runtime_mjs --> scripts_mist_escape_mjs
  scripts_mist_escape_runtime_mjs --> scripts_clear_flag_mjs
  scripts_mist_escape_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_module_off_guard_effect_mjs --> scripts_condition_uuid_mjs
  scripts_module_off_guard_effect_mjs --> scripts_incoming_attack_lifecycle_mjs
  scripts_module_off_guard_effect_mjs --> scripts_troop_segments_mjs
  scripts_module_mjs --> scripts_hook_chains_mjs
  scripts_module_mjs --> scripts_pf2e_turn_events_mjs
  scripts_module_mjs --> scripts_spell_never_offered_mjs
  scripts_module_mjs --> scripts_battle_form_spells_mjs
  scripts_module_mjs --> scripts_shield_cantrip_mjs
  scripts_module_mjs --> scripts_sound_pack_maps_mjs
  scripts_module_mjs --> scripts_ambient_runtime_mjs
  scripts_module_mjs --> scripts_scratch_rewards_mjs
  scripts_module_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_module_mjs --> scripts_terrain_art_hooks_mjs
  scripts_module_mjs --> scripts_scratch_terrain_art_api_mjs
  scripts_module_mjs --> scripts_terrain_art_mjs
  scripts_module_mjs --> scripts_roll_for_actor_mjs
  scripts_module_mjs --> scripts_hazard_turn_mjs
  scripts_module_mjs --> scripts_hazard_sheet_hint_mjs
  scripts_module_mjs --> scripts_hazard_turn_runtime_mjs
  scripts_module_mjs --> scripts_hazard_turn_runtime_mjs
  scripts_module_mjs --> scripts_hazard_turn_runtime_mjs
  scripts_module_mjs --> scripts_hazard_turn_runtime_mjs
  scripts_module_mjs --> scripts_spell_degree_cast_mjs
  scripts_module_mjs --> scripts_forced_actions_mjs
  scripts_module_mjs --> scripts_combat_leaves_mjs
  scripts_module_mjs --> scripts_quest_foe_mjs
  scripts_module_mjs --> scripts_quest_rewards_mjs
  scripts_module_mjs --> scripts_dungeon_runner_mjs
  scripts_module_mjs --> scripts_combat_leaves_mjs
  scripts_module_mjs --> scripts_player_misfire_button_mjs
  scripts_module_mjs --> scripts_combat_leaves_mjs
  scripts_module_mjs --> scripts_combat_leaves_4_mjs
  scripts_module_mjs --> scripts_combat_leaves_2_mjs
  scripts_module_mjs --> scripts_hazard_action_trigger_mjs
  scripts_module_mjs --> scripts_hazard_flood_exposure_mjs
  scripts_module_mjs --> scripts_hazard_start_combat_mjs
  scripts_module_mjs --> scripts_hazard_channels_button_mjs
  scripts_module_mjs --> scripts_combat_leaves_mjs
  scripts_module_mjs --> scripts_ui_physical_dice_tracker_mjs
  scripts_module_mjs --> scripts_mount_sink_mjs
  scripts_module_mjs --> scripts_lava_surface_mjs
  scripts_module_mjs --> scripts_remorseless_lash_hooks_mjs
  scripts_module_mjs --> scripts_gm_ai_control_mjs
  scripts_module_mjs --> scripts_regurgitate_hud_mjs
  scripts_module_mjs --> scripts_hazard_part_hud_mjs
  scripts_module_mjs --> scripts_united_companions_mjs
  scripts_module_mjs --> scripts_united_companion_hud_mjs
  scripts_module_mjs --> scripts_mist_escape_runtime_mjs
  scripts_module_mjs --> scripts_ongoing_schedule_mjs
  scripts_module_mjs --> scripts_fascinated_ends_mjs
  scripts_module_mjs --> scripts_arcane_shroud_mjs
  scripts_module_mjs --> scripts_arcane_cascade_type_mjs
  scripts_module_mjs --> scripts_clear_as_air_feat_mjs
  scripts_module_mjs --> scripts_fresh_produce_feat_mjs
  scripts_module_mjs --> scripts_panic_the_dead_hooks_mjs
  scripts_module_mjs --> scripts_corpselight_hooks_mjs
  scripts_module_mjs --> scripts_mountain_stance_mjs
  scripts_module_mjs --> scripts_stance_guard_mjs
  scripts_module_mjs --> scripts_stance_requirement_watch_mjs
  scripts_module_mjs --> scripts_unified_stance_mjs
  scripts_module_mjs --> scripts_stance_requirements_mjs
  scripts_module_mjs --> scripts_turn_start_feat_trigger_mjs
  scripts_module_mjs --> scripts_maelstrom_flow_mjs
  scripts_module_mjs --> scripts_troop_segments_mjs
  scripts_module_mjs --> scripts_mandible_frenzy_mjs
  scripts_module_mjs --> scripts_pc_corpses_mjs
  scripts_module_mjs --> scripts_unveil_secret_mjs
  scripts_module_mjs --> scripts_corpse_cleanup_mjs
  scripts_module_mjs --> scripts_loot_to_stash_mjs
  scripts_module_mjs --> scripts_npc_random_table_mjs
  scripts_module_mjs --> scripts_npc_spell_outcome_mjs
  scripts_module_mjs --> scripts_damage_taken_record_mjs
  scripts_module_mjs --> scripts_npc_own_state_apply_mjs
  scripts_module_mjs --> scripts_npc_ability_parse_mjs
  scripts_module_mjs --> scripts_encounter_scene_mjs
  scripts_module_mjs --> scripts_force_presets_mjs
  scripts_module_mjs --> scripts_agent_seat_mjs
  scripts_module_mjs --> scripts_encounter_generator_mjs
  scripts_module_mjs --> scripts_module_actor_folder_mjs
  scripts_module_mjs --> scripts_form_state_mjs
  scripts_module_mjs --> scripts_npc_suspended_effects_mjs
  scripts_module_mjs --> scripts_blood_engorged_mjs
  scripts_module_mjs --> scripts_agent_model_status_mjs
  scripts_module_mjs --> scripts_tracker_context_menu_mjs
  scripts_module_mjs --> scripts_force_hostility_dialog_mjs
  scripts_module_mjs --> scripts_set_loot_dialog_mjs
  scripts_module_mjs --> scripts_force_allied_mjs
  scripts_module_mjs --> scripts_ui_dungeon_app_mjs
  scripts_module_mjs --> scripts_npc_dying_abilities_mjs
  scripts_module_mjs --> scripts_soul_confirm_mjs
  scripts_module_mjs --> scripts_dungeon_sound_mjs
  scripts_module_mjs --> scripts_condition_sounds_mjs
  scripts_module_mjs --> scripts_ui_sound_preview_app_mjs
  scripts_module_mjs --> scripts_ui_marching_order_app_mjs
  scripts_module_mjs --> scripts_ui_curse_panel_app_mjs
  scripts_module_mjs --> scripts_ui_ai_action_log_app_mjs
  scripts_module_mjs --> scripts_ui_ai_action_log_tab_mjs
  scripts_module_mjs --> scripts_ai_history_download_mjs
  scripts_module_mjs --> scripts_ai_history_journal_controls_mjs
  scripts_module_mjs --> scripts_journal_encounter_mjs
  scripts_module_mjs --> scripts_dungeon_retreat_mjs
  scripts_module_mjs --> scripts_dungeon_stairs_mjs
  scripts_module_mjs --> scripts_scratch_dungeon_mjs
  scripts_module_mjs --> scripts_scratch_dungeon_mjs
  scripts_module_mjs --> scripts_forced_decisions_mjs
  scripts_module_mjs --> scripts_scratch_heuristic_turn_mjs
  scripts_module_mjs --> scripts_scratch_run_candidate_mjs
  scripts_module_mjs --> scripts_scratch_disable_hazard_mjs
  scripts_module_mjs --> scripts_fixture_items_mjs
  scripts_module_mjs --> scripts_scratch_kineticist_mjs
  scripts_module_mjs --> scripts_scratch_magus_mjs
  scripts_module_mjs --> scripts_scratch_gunslinger_mjs
  scripts_module_mjs --> scripts_scratch_class_builder_mjs
  scripts_module_mjs --> scripts_stale_run_entries_mjs
  scripts_module_mjs --> scripts_dungeon_levels_mjs
  scripts_module_mjs --> scripts_trap_placement_mjs
  scripts_module_mjs --> scripts_scratch_force_trap_mjs
  scripts_module_mjs --> scripts_player_initiative_hooks_mjs
  scripts_module_mjs --> scripts_npc_reactions_mjs
  scripts_module_mjs --> scripts_npc_fire_abilities_mjs
  scripts_module_mjs --> scripts_npc_save_overrides_table_mjs
  scripts_module_mjs --> scripts_npc_skill_reactions_mjs
  scripts_module_mjs --> scripts_impulse_sustain_mjs
  scripts_module_mjs --> scripts_npc_skill_reaction_rolls_mjs
  scripts_module_mjs --> scripts_player_reactions_mjs
  scripts_module_mjs --> scripts_dungeon_runner_mjs
  scripts_module_mjs --> scripts_dungeon_permissions_mjs
  scripts_module_mjs --> scripts_room_description_mjs
  scripts_module_mjs --> scripts_dungeon_remote_mjs
  scripts_module_mjs --> scripts_room_feature_tokens_mjs
  scripts_module_mjs --> scripts_dungeon_scene_mjs
  scripts_module_mjs --> scripts_dungeon_combat_mjs
  scripts_module_mjs --> scripts_damage_reactions_mjs
  scripts_module_mjs --> scripts_damage_wrapper_state_mjs
  scripts_module_mjs --> scripts_spells_in_play_turn_mjs
  scripts_module_mjs --> scripts_devoted_guardian_mjs
  scripts_module_mjs --> scripts_shield_wall_mjs
  scripts_module_mjs --> scripts_barrier_shield_mjs
  scripts_module_mjs --> scripts_take_cover_watch_mjs
  scripts_module_mjs --> scripts_fated_duel_hooks_mjs
  scripts_module_mjs --> scripts_until_healed_mjs
  scripts_module_mjs --> scripts_drain_decay_mjs
  scripts_module_mjs --> scripts_npc_condition_expiry_mjs
  scripts_module_mjs --> scripts_affliction_clock_mjs
  scripts_module_mjs --> scripts_natural_invisibility_mjs
  scripts_module_mjs --> scripts_isolating_lash_mjs
  scripts_module_mjs --> scripts_controlled_creature_mjs
  scripts_module_mjs --> scripts_suspend_soul_mjs
  scripts_module_mjs --> scripts_brand_of_impenitent_mjs
  scripts_module_mjs --> scripts_curse_hooks_mjs
  scripts_module_mjs --> scripts_curse_rest_relay_mjs
  scripts_module_mjs --> scripts_cursed_healing_mjs
  scripts_module_mjs --> scripts_opkherab_grab_mjs
  scripts_module_mjs --> scripts_curse_passives_mjs
  scripts_module_mjs --> scripts_npc_blood_drain_apply_mjs
  scripts_module_mjs --> scripts_attach_rider_mjs
  scripts_module_mjs --> scripts_willing_signal_mjs
  scripts_module_mjs --> scripts_troop_movement_mjs
  scripts_module_mjs --> scripts_hp_tier_effect_mjs
  scripts_module_mjs --> scripts_while_grabbed_mjs
  scripts_module_mjs --> scripts_battle_medicine_mjs
  scripts_module_mjs --> scripts_no_cause_for_alarm_mjs
  scripts_module_mjs --> scripts_monster_hunter_mjs
  scripts_module_mjs --> scripts_marshal_stance_riders_mjs
  scripts_module_mjs --> scripts_incoming_attack_lifecycle_mjs
  scripts_module_mjs --> scripts_inventive_offensive_mjs
  scripts_module_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_module_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_module_mjs --> scripts_scratch_forced_route_api_mjs
  scripts_module_mjs --> scripts_scratch_burst_center_mjs
  scripts_module_mjs --> scripts_scratch_burst_centers_mjs
  scripts_module_mjs --> scripts_npc_basic_burst_execute_mjs
  scripts_module_mjs --> scripts_npc_basic_burst_mjs
  scripts_module_mjs --> scripts_combat_strike_executors_mjs
  scripts_module_mjs --> scripts_scratch_area_placements_mjs
  scripts_module_mjs --> scripts_scratch_forced_route_mjs
  scripts_module_mjs --> scripts_scratch_held_turn_mjs
  scripts_module_mjs --> scripts_sustained_effects_dialog_mjs
  scripts_module_mjs --> scripts_aura_linked_save_mjs
  scripts_module_mjs --> scripts_npc_check_heal_mjs
  scripts_module_mjs --> scripts_prose_zones_mjs
  scripts_module_mjs --> scripts_hazard_buffs_mjs
  scripts_module_mjs --> scripts_mundane_item_restore_mjs
  scripts_module_mjs --> scripts_light_of_avarice_conditions_mjs
  scripts_module_mjs --> scripts_technology_control_combat_mjs
  scripts_module_mjs --> scripts_area_move_mjs
  scripts_module_mjs --> scripts_flash_web_mjs
  scripts_module_mjs --> scripts_ended_by_gm_card_mjs
  scripts_module_mjs --> scripts_sound_mimicry_mjs
  scripts_module_mjs --> scripts_sound_mimicry_controls_mjs
  scripts_module_mjs --> scripts_npc_regeneration_mjs
  scripts_module_mjs --> scripts_aura_source_mjs
  scripts_module_mjs --> scripts_dungeon_leveling_mjs
  scripts_module_mjs --> scripts_combatant_flag_guard_mjs
  scripts_module_mjs --> scripts_tracker_scripted_moves_mjs
  scripts_module_mjs --> scripts_npc_condition_clock_mjs
  scripts_module_mjs --> scripts_check_roll_install_mjs
  scripts_module_mjs --> scripts_mythic_points_mjs
  scripts_module_mjs --> scripts_reaction_intercept_mjs
  scripts_module_mjs --> scripts_action_restriction_install_mjs
  scripts_module_mjs --> scripts_action_tracker_log_mjs
  scripts_module_mjs --> scripts_combatant_write_relay_mjs
  scripts_module_mjs --> scripts_defensive_advance_mjs
  scripts_module_mjs --> scripts_flurry_of_blows_mjs
  scripts_module_mjs --> scripts_triangle_shot_mjs
  scripts_module_mjs --> scripts_vicious_swing_mjs
  scripts_module_mjs --> scripts_dungeon_follow_mjs
  scripts_module_mjs --> scripts_trap_combat_mjs
  scripts_module_mjs --> scripts_hazard_reactions_mjs
  scripts_module_mjs --> scripts_hazard_reaction_runtime_mjs
  scripts_module_mjs --> scripts_door_trap_triggers_mjs
  scripts_module_mjs --> scripts_flanking_indicator_mjs
  scripts_module_mjs --> scripts_troop_flankable_mjs
  scripts_module_mjs --> scripts_aura_overlay_mjs
  scripts_module_mjs --> scripts_air_counter_mjs
  scripts_module_mjs --> scripts_cover_indicator_mjs
  scripts_module_mjs --> scripts_ui_ai_action_detail_mjs
  scripts_module_mjs --> scripts_safe_register_mjs
  scripts_module_mjs --> scripts_blindheim_light_mjs
  scripts_module_mjs --> scripts_npc_aura_enter_hooks_mjs
  scripts_module_mjs --> scripts_scratch_turn_handlers_mjs
  scripts_module_mjs --> scripts_token_destination_mjs
  scripts_module_mjs --> scripts_troop_combatants_mjs
  scripts_module_mjs --> scripts_wall_of_fire_execute_mjs
  scripts_module_mjs --> scripts_wall_of_fire_mjs
  scripts_module_mjs --> scripts_spell_region_mjs
  scripts_module_mjs --> scripts_pleroma_spheres_mjs
  scripts_module_mjs --> scripts_human_combat_sound_hook_mjs
  scripts_module_mjs --> scripts_effect_start_stamp_mjs
  scripts_module_mjs --> scripts_strategic_assessment_mjs
  scripts_module_mjs --> scripts_ui_trap_disable_dialog_mjs
  scripts_module_mjs --> scripts_ui_puzzle_stage_dialog_mjs
  scripts_module_mjs --> scripts_ui_skill_challenge_dialog_mjs
  scripts_module_mjs --> scripts_room_feature_check_mjs
  scripts_module_mjs --> scripts_generator_registry_mjs
  scripts_module_mjs --> scripts_default_generator_mjs
  scripts_module_mjs --> scripts_world_macros_mjs
  scripts_module_mjs --> scripts_terrain_region_behavior_mjs
  scripts_module_mjs --> scripts_scene_marker_region_behavior_mjs
  scripts_module_mjs --> scripts_trigger_region_behavior_mjs
  scripts_module_mjs --> scripts_zone_effect_region_behavior_mjs
  scripts_module_mjs --> scripts_game_clock_mjs
  scripts_module_mjs --> scripts_time_of_day_mjs
  scripts_module_mjs --> scripts_light_adapter_mjs
  scripts_module_mjs --> scripts_time_of_day_chip_mjs
  scripts_module_mjs --> scripts_mount_mjs
  scripts_module_mjs --> scripts_bond_lifecycle_mjs
  scripts_module_mjs --> scripts_troop_defence_hooks_mjs
  scripts_module_mjs --> scripts_unleash_psyche_mjs
  scripts_module_mjs --> scripts_cloak_of_high_tide_mjs
  scripts_module_mjs --> scripts_combat_primitives_mjs
  scripts_module_mjs --> scripts_combat_leaves_2_mjs
  scripts_module_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_module_mjs --> scripts_art_module_migration_mjs
  scripts_module_mjs --> scripts_warshard_weapon_mjs
  scripts_module_mjs --> scripts_npc_cast_with_ability_runtime_mjs
  scripts_module_mjs --> scripts_npc_ability_gates_mjs
  scripts_module_mjs --> scripts_explain_death_reactions_mjs
  scripts_module_mjs --> scripts_combat_leaves_2_mjs
  scripts_module_mjs --> scripts_combat_primitives_mjs
  scripts_module_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_module_mjs --> scripts_flat_check_probe_mjs
  scripts_module_mjs --> scripts_start_combat_entry_mjs
  scripts_module_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_module_mjs --> scripts_scratch_hold_ai_mjs
  scripts_monster_hunter_mjs --> scripts_npc_prose_table_mjs
  scripts_monster_hunter_mjs --> scripts_combat_leaves_mjs
  scripts_monster_hunter_mjs --> scripts_spellstrike_mjs
  scripts_monster_hunter_mjs --> scripts_targeted_feat_actions_mjs
  scripts_monster_hunter_mjs --> scripts_force_hostility_mjs
  scripts_monster_hunter_mjs --> scripts_troop_combatants_mjs
  scripts_mortal_reflection_live_mjs --> scripts_mortal_reflection_mjs
  scripts_mortal_reflection_mjs --> scripts_npc_drain_variants_mjs
  scripts_mortal_reflection_mjs --> scripts_npc_counteract_targets_mjs
  scripts_mortal_reflection_mjs --> scripts_save_outcome_effects_mjs
  scripts_mount_fall_mjs --> scripts_npc_summon_mjs
  scripts_mount_fall_mjs --> scripts_flyer_fall_mjs
  scripts_mount_land_mjs --> scripts_npc_summon_mjs
  scripts_mount_land_mjs --> scripts_flyer_fall_mjs
  scripts_mount_land_mjs --> scripts_mount_fall_mjs
  scripts_mount_sink_mjs --> scripts_npc_summon_mjs
  scripts_mount_sink_mjs --> scripts_terrain_mjs
  scripts_mount_sink_mjs --> scripts_clear_flag_mjs
  scripts_mount_mjs --> scripts_placement_mjs
  scripts_mount_mjs --> scripts_pathfinding_mjs
  scripts_mount_mjs --> scripts_npc_summon_mjs
  scripts_mount_mjs --> scripts_clear_flag_mjs
  scripts_mount_mjs --> scripts_scripted_move_mjs
  scripts_mountain_stance_mjs --> scripts_npc_prose_table_mjs
  scripts_multi_pick_choices_mjs --> scripts_firearm_state_mjs
  scripts_multi_pick_choices_mjs --> scripts_combat_primitives_mjs
  scripts_multi_pick_choices_mjs --> scripts_submerged_regions_mjs
  scripts_multi_pick_choices_mjs --> scripts_water_walking_mjs
  scripts_multi_pick_choices_mjs --> scripts_cast_derived_choices_mjs
  scripts_mundane_item_restore_mjs --> scripts_arcane_consumption_item_mjs
  scripts_natural_invisibility_mjs --> scripts_npc_prose_table_mjs
  scripts_natural_invisibility_mjs --> scripts_clear_flag_mjs
  scripts_natural_invisibility_mjs --> scripts_troop_segments_mjs
  scripts_no_cause_for_alarm_mjs --> scripts_npc_prose_table_mjs
  scripts_no_cause_for_alarm_mjs --> scripts_npc_reactions_mjs
  scripts_no_cause_for_alarm_mjs --> scripts_combat_leaves_mjs
  scripts_no_cause_for_alarm_mjs --> scripts_combat_primitives_mjs
  scripts_no_cause_for_alarm_mjs --> scripts_force_hostility_mjs
  scripts_no_cause_for_alarm_mjs --> scripts_troop_combatants_mjs
  scripts_npc_ability_gates_mjs --> scripts_troop_reach_mjs
  scripts_npc_ability_gates_mjs --> scripts_area_inclusion_mjs
  scripts_npc_ability_gates_mjs --> scripts_combat_leaves_4_mjs
  scripts_npc_ability_gates_mjs --> scripts_combat_leaves_3_mjs
  scripts_npc_ability_gates_mjs --> scripts_agent_candidates_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_ability_gates_mjs --> scripts_combat_primitives_mjs
  scripts_npc_ability_gates_mjs --> scripts_combat_leaves_mjs
  scripts_npc_ability_gates_mjs --> scripts_combat_leaves_2_mjs
  scripts_npc_ability_gates_mjs --> scripts_fated_duel_guards_mjs
  scripts_npc_ability_gates_mjs --> scripts_sustained_effects_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_move_parse_mjs
  scripts_npc_ability_gates_mjs --> scripts_reposition_bonus_strides_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_optional_end_strike_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_save_overrides_table_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_powerful_dive_mjs
  scripts_npc_ability_gates_mjs --> scripts_blindheim_light_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_npc_ability_gates_mjs --> scripts_sound_mimicry_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_ended_by_mjs
  scripts_npc_ability_gates_mjs --> scripts_light_of_avarice_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_ability_gates_mjs --> scripts_fire_sources_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_counteract_targets_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_flames_gates_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_fire_abilities_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_move_save_mjs
  scripts_npc_ability_gates_mjs --> scripts_troop_segments_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_trample_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_timed_self_state_mjs
  scripts_npc_ability_gates_mjs --> scripts_npc_own_offer_families_mjs
  scripts_npc_ability_overrides_mjs --> scripts_npc_save_overrides_table_mjs
  scripts_npc_ability_parse_mjs --> scripts_agent_candidates_mjs
  scripts_npc_ability_parse_mjs --> scripts_liquid_items_mjs
  scripts_npc_ability_parse_mjs --> scripts_npc_ability_overrides_mjs
  scripts_npc_ability_parse_mjs --> scripts_npc_aura_linked_abilities_mjs
  scripts_npc_ability_parse_mjs --> scripts_npc_area_move_abilities_mjs
  scripts_npc_ability_parse_mjs --> scripts_npc_sustained_abilities_mjs
  scripts_npc_ability_parse_mjs --> scripts_sustained_effects_mjs
  scripts_npc_ability_parse_mjs --> scripts_npc_random_table_mjs
  scripts_npc_ability_parse_mjs --> scripts_npc_save_outcome_parse_mjs
  scripts_npc_ability_parse_mjs --> scripts_troop_segments_mjs
  scripts_npc_ally_area_apply_mjs --> scripts_forced_strike_mjs
  scripts_npc_ally_area_table_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_ally_single_table_mjs --> scripts_hash_gate_miss_mjs
  scripts_npc_ally_single_table_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_ally_single_table_mjs --> scripts_creature_events_mjs
  scripts_npc_ally_single_table_mjs --> scripts_effect_trait_immunity_mjs
  scripts_npc_ambush_mjs --> scripts_condition_uuid_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_area_damage_once_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_troop_segments_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_npc_area_degree_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_breath_multi_damage_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_inline_dc_bonus_mjs
  scripts_npc_area_degree_execute_mjs --> scripts_damage_reactions_mjs
  scripts_npc_area_degree_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_army_grab_table_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_attach_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_npc_aura_enter_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_immunity_effect_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_combat_primitives_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_aura_linked_save_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_token_destination_mjs
  scripts_npc_aura_enter_hooks_mjs --> scripts_aura_heal_mjs
  scripts_npc_aura_enter_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_aura_enter_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_aura_enter_mjs --> scripts_npc_aura_save_mjs
  scripts_npc_aura_enter_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_npc_aura_enter_mjs --> scripts_troop_combatants_mjs
  scripts_npc_aura_enter_mjs --> scripts_token_destination_mjs
  scripts_npc_aura_enter_mjs --> scripts_troop_segments_mjs
  scripts_npc_aura_linked_abilities_mjs --> scripts_damage_link_options_mjs
  scripts_npc_aura_save_mjs --> scripts_troop_segments_mjs
  scripts_npc_aura_save_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_aura_save_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_aura_save_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_aura_save_mjs --> scripts_area_damage_option_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_agent_candidates_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_cloak_of_high_tide_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_npc_basic_burst_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_light_model_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_light_adapter_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_burst_riders_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_hazard_routine_save_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_npc_step_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_stealth_detection_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_troop_segments_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_area_damage_option_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_inline_dc_bonus_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_damage_wrapper_state_mjs
  scripts_npc_basic_burst_execute_mjs --> scripts_burst_frequency_mjs
  scripts_npc_basic_burst_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_basic_burst_mjs --> scripts_burst_riders_mjs
  scripts_npc_basic_burst_mjs --> scripts_burst_frequency_mjs
  scripts_npc_battle_form_mjs --> scripts_battle_form_mjs
  scripts_npc_battle_form_mjs --> scripts_form_strikes_mjs
  scripts_npc_battle_form_mjs --> scripts_form_state_mjs
  scripts_npc_blood_drain_apply_mjs --> scripts_npc_grab_save_apply_mjs
  scripts_npc_blood_drain_apply_mjs --> scripts_quickened_minute_mjs
  scripts_npc_carry_rider_mjs --> scripts_troop_segments_mjs
  scripts_npc_carry_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_carry_mjs --> scripts_area_move_mjs
  scripts_npc_carry_mjs --> scripts_creature_events_mjs
  scripts_npc_carry_mjs --> scripts_troop_segments_mjs
  scripts_npc_carry_mjs --> scripts_fly_speed_mjs
  scripts_npc_cast_with_ability_apply_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_npc_cast_with_ability_apply_mjs --> scripts_npc_ally_area_apply_mjs
  scripts_npc_cast_with_ability_runtime_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_npc_cast_with_ability_runtime_mjs --> scripts_npc_cast_with_ability_apply_mjs
  scripts_npc_cast_with_ability_runtime_mjs --> scripts_npc_timed_self_state_mjs
  scripts_npc_cast_with_ability_runtime_mjs --> scripts_npc_innate_cast_mjs
  scripts_npc_cast_with_ability_runtime_mjs --> scripts_troop_segments_mjs
  scripts_npc_cast_with_ability_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_cast_with_ability_mjs --> scripts_combat_scoped_effect_mjs
  scripts_npc_check_abilities_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_check_abilities_mjs --> scripts_npc_reactions_mjs
  scripts_npc_check_abilities_mjs --> scripts_npc_step_mjs
  scripts_npc_check_heal_mjs --> scripts_clear_flag_mjs
  scripts_npc_check_marks_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_npc_check_marks_mjs --> scripts_npc_marked_target_mjs
  scripts_npc_check_marks_mjs --> scripts_npc_check_abilities_mjs
  scripts_npc_check_recall_mjs --> scripts_npc_check_self_mjs
  scripts_npc_check_recall_mjs --> scripts_npc_check_abilities_mjs
  scripts_npc_check_recall_mjs --> scripts_npc_check_marks_mjs
  scripts_npc_check_self_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_npc_check_self_mjs --> scripts_npc_reactions_mjs
  scripts_npc_check_self_mjs --> scripts_npc_check_abilities_mjs
  scripts_npc_choose_one_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_choose_one_mjs --> scripts_creature_events_mjs
  scripts_npc_choose_one_mjs --> scripts_troop_segments_mjs
  scripts_npc_corpse_table_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_cost_scaled_area_save_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_counteract_targets_mjs --> scripts_counteract_mjs
  scripts_npc_counteract_targets_mjs --> scripts_curse_mjs
  scripts_npc_degree_effect_item_mjs --> scripts_combat_leaves_mjs
  scripts_npc_degree_effect_item_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_dispel_mjs --> scripts_counteract_mjs
  scripts_npc_drain_apply_mjs --> scripts_combat_scoped_effect_mjs
  scripts_npc_drain_apply_mjs --> scripts_npc_drain_mjs
  scripts_npc_drain_variants_apply_mjs --> scripts_npc_drain_mjs
  scripts_npc_drain_variants_apply_mjs --> scripts_npc_drain_variants_mjs
  scripts_npc_drain_variants_apply_mjs --> scripts_hear_and_understand_mjs
  scripts_npc_drain_variants_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_drain_variants_mjs --> scripts_willing_signal_mjs
  scripts_npc_drain_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_dying_abilities_mjs --> scripts_pack_links_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_troop_reach_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_npc_ended_by_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_inline_dc_bonus_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_save_outcome_effects_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_submerged_regions_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_breath_math_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_breath_hooks_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_area_move_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_npc_helpless_target_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_troop_segments_mjs
  scripts_npc_ended_by_execute_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_ended_by_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_event_history_apply_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_event_history_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_event_history_mjs --> scripts_creature_events_mjs
  scripts_npc_fire_abilities_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_fire_abilities_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_flames_gates_mjs --> scripts_npc_counteract_targets_mjs
  scripts_npc_flames_gates_mjs --> scripts_fire_sources_mjs
  scripts_npc_fungal_possession_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_fungal_possession_mjs --> scripts_creature_events_mjs
  scripts_npc_gated_self_apply_mjs --> scripts_npc_gated_self_mjs
  scripts_npc_gated_self_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_gated_self_mjs --> scripts_linked_effect_mjs
  scripts_npc_glide_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_glide_mjs --> scripts_troop_segments_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_npc_drain_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_smothering_grasp_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_mortal_reflection_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_npc_gnaw_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_npc_gnaw_apply_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_npc_held_heal_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_npc_held_heal_apply_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_bore_into_brain_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_siphon_mind_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_persistent_siphon_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_tissue_siphon_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_willing_card_abilities_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_curse_abilities_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_death_curse_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_wasting_curse_mjs
  scripts_npc_grab_save_apply_mjs --> scripts_last_strike_followups_mjs
  scripts_npc_grab_save_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_grab_save_mjs --> scripts_willing_signal_mjs
  scripts_npc_grab_save_mjs --> scripts_npc_drain_variants_mjs
  scripts_npc_grab_save_mjs --> scripts_smothering_grasp_mjs
  scripts_npc_grab_save_mjs --> scripts_npc_gnaw_mjs
  scripts_npc_grab_save_mjs --> scripts_npc_held_heal_mjs
  scripts_npc_grab_save_mjs --> scripts_quickened_minute_mjs
  scripts_npc_grab_save_mjs --> scripts_last_strike_followups_mjs
  scripts_npc_grab_save_mjs --> scripts_mortal_reflection_mjs
  scripts_npc_grab_save_mjs --> scripts_curse_abilities_mjs
  scripts_npc_grab_save_mjs --> scripts_bore_into_brain_mjs
  scripts_npc_grab_save_mjs --> scripts_siphon_mind_mjs
  scripts_npc_grab_save_mjs --> scripts_persistent_siphon_mjs
  scripts_npc_grab_save_mjs --> scripts_tissue_siphon_mjs
  scripts_npc_grab_save_mjs --> scripts_willing_card_abilities_mjs
  scripts_npc_heal_records_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_held_heal_apply_mjs --> scripts_npc_held_heal_mjs
  scripts_npc_held_heal_apply_mjs --> scripts_effect_trait_immunity_mjs
  scripts_npc_held_heal_mjs --> scripts_effect_trait_immunity_mjs
  scripts_npc_held_heal_mjs --> scripts_combat_primitives_mjs
  scripts_npc_helpless_target_mjs --> scripts_willing_signal_mjs
  scripts_npc_initiative_actions_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_initiative_spells_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_marked_target_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_move_parse_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_move_parse_mjs --> scripts_npc_trample_mjs
  scripts_npc_move_parse_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_move_parse_mjs --> scripts_troop_segments_mjs
  scripts_npc_move_parse_mjs --> scripts_damage_link_options_mjs
  scripts_npc_move_save_execute_mjs --> scripts_npc_move_save_mjs
  scripts_npc_move_save_execute_mjs --> scripts_npc_trample_mjs
  scripts_npc_move_save_execute_mjs --> scripts_area_damage_option_mjs
  scripts_npc_move_save_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_move_save_mjs --> scripts_npc_move_parse_mjs
  scripts_npc_move_save_mjs --> scripts_npc_trample_mjs
  scripts_npc_move_save_mjs --> scripts_cloak_of_high_tide_mjs
  scripts_npc_move_trailing_mjs --> scripts_npc_trample_mjs
  scripts_npc_move_trailing_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_npc_move_trailing_mjs --> scripts_damage_reactions_mjs
  scripts_npc_nearby_creature_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_nearby_creature_mjs --> scripts_troop_segments_mjs
  scripts_npc_ongoing_effects_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_troop_reach_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_troop_far_edge_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_curse_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_inline_dc_bonus_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_troop_segments_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_troop_area_fanout_mjs
  scripts_npc_ongoing_execute_mjs --> scripts_fascinated_ends_mjs
  scripts_npc_opportune_dodge_mjs --> scripts_npc_move_trailing_mjs
  scripts_npc_opportune_dodge_mjs --> scripts_clear_flag_mjs
  scripts_npc_own_event_mjs --> scripts_npc_reactions_mjs
  scripts_npc_own_event_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_npc_own_event_mjs --> scripts_corpses_mjs
  scripts_npc_own_event_mjs --> scripts_pending_damagers_mjs
  scripts_npc_own_event_mjs --> scripts_npc_rage_execute_mjs
  scripts_npc_own_event_mjs --> scripts_npc_rage_mjs
  scripts_npc_own_event_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_npc_own_event_mjs --> scripts_sustaining_steel_mjs
  scripts_npc_own_event_mjs --> scripts_npc_choose_one_mjs
  scripts_npc_own_event_mjs --> scripts_creature_events_mjs
  scripts_npc_own_event_mjs --> scripts_npc_strike_save_mjs
  scripts_npc_own_event_mjs --> scripts_turn_start_feat_trigger_mjs
  scripts_npc_own_event_mjs --> scripts_unleash_psyche_mjs
  scripts_npc_own_event_mjs --> scripts_cloak_of_high_tide_mjs
  scripts_npc_own_event_mjs --> scripts_icy_protection_mjs
  scripts_npc_own_event_mjs --> scripts_chant_rider_mjs
  scripts_npc_own_event_mjs --> scripts_strike_exposure_rider_mjs
  scripts_npc_own_event_mjs --> scripts_troop_segments_mjs
  scripts_npc_own_offer_families_mjs --> scripts_inhabit_body_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_swallow_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_fire_abilities_mjs
  scripts_npc_own_offer_families_mjs --> scripts_combat_primitives_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_event_history_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_fungal_possession_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_choose_one_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_spell_weapon_riders_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_nearby_creature_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_drain_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_cost_scaled_area_save_mjs
  scripts_npc_own_offer_families_mjs --> scripts_blood_engorged_mjs
  scripts_npc_own_offer_families_mjs --> scripts_suspend_soul_mjs
  scripts_npc_own_offer_families_mjs --> scripts_pleroma_spheres_mjs
  scripts_npc_own_offer_families_mjs --> scripts_swarming_bites_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_army_grab_table_mjs
  scripts_npc_own_offer_families_mjs --> scripts_bond_lifecycle_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_grab_save_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_marked_target_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_check_abilities_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_cast_with_ability_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_glide_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_two_strike_mjs
  scripts_npc_own_offer_families_mjs --> scripts_word_of_advice_mjs
  scripts_npc_own_offer_families_mjs --> scripts_ally_reaction_grants_mjs
  scripts_npc_own_offer_families_mjs --> scripts_infested_shadow_mjs
  scripts_npc_own_offer_families_mjs --> scripts_consume_soul_mjs
  scripts_npc_own_offer_families_mjs --> scripts_sound_mimicry_mjs
  scripts_npc_own_offer_families_mjs --> scripts_false_foe_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_ended_by_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_area_degree_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_basic_burst_mjs
  scripts_npc_own_offer_families_mjs --> scripts_change_characters_logic_mjs
  scripts_npc_own_offer_families_mjs --> scripts_blindheim_light_mjs
  scripts_npc_own_offer_families_mjs --> scripts_npc_gated_self_mjs
  scripts_npc_own_state_apply_mjs --> scripts_npc_own_state_mjs
  scripts_npc_own_state_apply_mjs --> scripts_corpses_mjs
  scripts_npc_own_state_mjs --> scripts_firearm_state_mjs
  scripts_npc_own_state_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_powerful_dive_execute_mjs --> scripts_npc_powerful_dive_mjs
  scripts_npc_powerful_dive_execute_mjs --> scripts_npc_move_trailing_mjs
  scripts_npc_powerful_dive_execute_mjs --> scripts_combat_leaves_2_mjs
  scripts_npc_powerful_dive_execute_mjs --> scripts_combat_primitives_mjs
  scripts_npc_powerful_dive_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_powerful_dive_mjs --> scripts_npc_trample_mjs
  scripts_npc_prose_abilities_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_prose_abilities_mjs --> scripts_npc_prose_toggle_mjs
  scripts_npc_prose_abilities_mjs --> scripts_form_state_mjs
  scripts_npc_prose_abilities_mjs --> scripts_form_strikes_mjs
  scripts_npc_prose_abilities_mjs --> scripts_fire_sources_mjs
  scripts_npc_prose_abilities_mjs --> scripts_npc_counteract_targets_mjs
  scripts_npc_prose_abilities_mjs --> scripts_arcane_consumption_item_mjs
  scripts_npc_prose_abilities_mjs --> scripts_light_of_avarice_cast_mjs
  scripts_npc_prose_abilities_mjs --> scripts_technology_control_mjs
  scripts_npc_prose_abilities_mjs --> scripts_clear_flag_mjs
  scripts_npc_prose_abilities_mjs --> scripts_troop_segments_mjs
  scripts_npc_prose_allies_mjs --> scripts_combat_leaves_2_mjs
  scripts_npc_prose_allies_mjs --> scripts_combat_primitives_mjs
  scripts_npc_prose_execute_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_prose_execute_mjs --> scripts_linked_effect_mjs
  scripts_npc_prose_execute_mjs --> scripts_npc_prose_toggle_mjs
  scripts_npc_prose_execute_mjs --> scripts_prose_zones_mjs
  scripts_npc_prose_execute_mjs --> scripts_condition_timers_mjs
  scripts_npc_prose_execute_mjs --> scripts_npc_prose_abilities_mjs
  scripts_npc_prose_execute_mjs --> scripts_form_state_mjs
  scripts_npc_prose_execute_mjs --> scripts_form_strikes_mjs
  scripts_npc_prose_execute_mjs --> scripts_aura_source_mjs
  scripts_npc_prose_execute_mjs --> scripts_hazard_buffs_mjs
  scripts_npc_prose_execute_mjs --> scripts_fire_sources_mjs
  scripts_npc_prose_execute_mjs --> scripts_npc_area_heal_mjs
  scripts_npc_prose_execute_mjs --> scripts_counteract_mjs
  scripts_npc_prose_execute_mjs --> scripts_npc_counteract_targets_mjs
  scripts_npc_prose_execute_mjs --> scripts_arcane_consumption_item_mjs
  scripts_npc_prose_execute_mjs --> scripts_light_of_avarice_cast_mjs
  scripts_npc_prose_execute_mjs --> scripts_technology_control_mjs
  scripts_npc_prose_table_mjs --> scripts_npc_self_parse_mjs
  scripts_npc_prose_table_mjs --> scripts_text_hash_mjs
  scripts_npc_rage_execute_mjs --> scripts_npc_rage_mjs
  scripts_npc_rage_execute_mjs --> scripts_form_state_mjs
  scripts_npc_rage_execute_mjs --> scripts_npc_reactions_death_mjs
  scripts_npc_rage_execute_mjs --> scripts_npc_prose_toggle_mjs
  scripts_npc_rage_execute_mjs --> scripts_clear_flag_mjs
  scripts_npc_rage_execute_mjs --> scripts_troop_segments_mjs
  scripts_npc_rage_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_rage_mjs --> scripts_condition_uuid_mjs
  scripts_npc_rage_mjs --> scripts_troop_segments_mjs
  scripts_npc_random_table_mjs --> scripts_npc_spell_outcome_mjs
  scripts_npc_random_table_mjs --> scripts_spell_uuid_mjs
  scripts_npc_reaction_overrides_mjs --> scripts_npc_reaction_text_mjs
  scripts_npc_reaction_overrides_mjs --> scripts_npc_aura_linked_abilities_mjs
  scripts_npc_reaction_overrides_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_reaction_triggers_mjs --> scripts_npc_reaction_overrides_mjs
  scripts_npc_reaction_triggers_mjs --> scripts_npc_reaction_text_mjs
  scripts_npc_reactions_ally_mjs --> scripts_npc_reaction_text_mjs
  scripts_npc_reactions_ally_mjs --> scripts_troop_segments_mjs
  scripts_npc_reactions_death_mjs --> scripts_pack_links_mjs
  scripts_npc_reactions_death_mjs --> scripts_power_source_mjs
  scripts_npc_reactions_other_death_mjs --> scripts_npc_reactions_death_mjs
  scripts_npc_reactions_saves_mjs --> scripts_npc_reactions_mjs
  scripts_npc_reactions_saves_mjs --> scripts_npc_reactions_spells_mjs
  scripts_npc_reactions_saves_mjs --> scripts_counteract_mjs
  scripts_npc_reactions_saves_mjs --> scripts_grit_and_tenacity_mjs
  scripts_npc_reactions_spells_mjs --> scripts_counteract_mjs
  scripts_npc_reactions_spells_mjs --> scripts_agent_candidates_mjs
  scripts_npc_reactions_mjs --> scripts_triggering_damage_type_mjs
  scripts_npc_reactions_mjs --> scripts_npc_reaction_triggers_mjs
  scripts_npc_reactions_mjs --> scripts_npc_reaction_text_mjs
  scripts_npc_reactions_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_reactions_mjs --> scripts_npc_fire_abilities_mjs
  scripts_npc_reactions_mjs --> scripts_character_reaction_feats_mjs
  scripts_npc_regeneration_mjs --> scripts_clear_flag_mjs
  scripts_npc_regeneration_mjs --> scripts_troop_segments_mjs
  scripts_npc_save_overrides_table_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_save_overrides_table_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_ally_heal_parse_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_hear_command_parse_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_check_heal_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_area_heal_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_brain_collect_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_corpse_targeting_parse_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_corpse_table_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_timed_self_state_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_own_state_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_rage_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_ally_area_table_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_ally_single_table_mjs
  scripts_npc_self_parse_mjs --> scripts_npc_dying_abilities_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_combat_leaves_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_troop_reach_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_dungeon_combat_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_dungeon_combat_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_npc_skill_reactions_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_reaction_intercept_mjs
  scripts_npc_skill_reaction_rolls_mjs --> scripts_troop_segments_mjs
  scripts_npc_skill_reactions_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_spell_outcome_mjs --> scripts_text_hash_mjs
  scripts_npc_spell_outcome_mjs --> scripts_condition_uuid_mjs
  scripts_npc_spell_outcome_mjs --> scripts_damage_delta_mjs
  scripts_npc_spell_outcome_mjs --> scripts_spell_uuid_mjs
  scripts_npc_spell_riders_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_spell_weapon_riders_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_spell_weapon_riders_mjs --> scripts_creature_events_mjs
  scripts_npc_spell_weapon_riders_mjs --> scripts_prng_mjs
  scripts_npc_strike_save_execute_mjs --> scripts_npc_strike_save_mjs
  scripts_npc_strike_save_execute_mjs --> scripts_npc_own_state_apply_mjs
  scripts_npc_strike_save_execute_mjs --> scripts_controlled_creature_mjs
  scripts_npc_strike_save_execute_mjs --> scripts_damage_reactions_mjs
  scripts_npc_strike_save_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_strike_save_mjs --> scripts_creature_events_mjs
  scripts_npc_strike_shapes_mjs --> scripts_npc_ability_parse_mjs
  scripts_npc_strike_shapes_mjs --> scripts_npc_spell_riders_mjs
  scripts_npc_strike_shapes_mjs --> scripts_npc_strike_save_mjs
  scripts_npc_strike_shapes_mjs --> scripts_hat_toss_mjs
  scripts_npc_summon_parse_mjs --> scripts_npc_self_parse_mjs
  scripts_npc_summon_parse_mjs --> scripts_summon_derive_mjs
  scripts_npc_summon_vocabulary_mjs --> scripts_vocabulary_caps_mjs
  scripts_npc_summon_mjs --> scripts_treasure_mjs
  scripts_npc_summon_mjs --> scripts_troop_combatants_mjs
  scripts_npc_swallow_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_swallow_mjs --> scripts_area_move_mjs
  scripts_npc_timed_self_state_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_timed_self_state_mjs --> scripts_breath_math_mjs
  scripts_npc_timed_self_state_mjs --> scripts_npc_suspended_effects_mjs
  scripts_npc_trigger_abilities_mjs --> scripts_unleash_psyche_mjs
  scripts_npc_trigger_abilities_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_trigger_abilities_mjs --> scripts_feat_effect_choices_mjs
  scripts_npc_trigger_abilities_mjs --> scripts_controlled_creature_mjs
  scripts_npc_two_strike_mjs --> scripts_troop_reach_mjs
  scripts_npc_two_strike_mjs --> scripts_npc_prose_table_mjs
  scripts_npc_two_strike_mjs --> scripts_linked_effect_mjs
  scripts_npc_two_strike_mjs --> scripts_npc_two_strike_save_mjs
  scripts_obscuring_zones_mjs --> scripts_terrain_mjs
  scripts_ongoing_schedule_mjs --> scripts_npc_ongoing_effects_mjs
  scripts_ongoing_schedule_mjs --> scripts_curse_mjs
  scripts_ongoing_schedule_mjs --> scripts_troop_segments_mjs
  scripts_opkherab_grab_mjs --> scripts_dungeon_strike_riders_mjs
  scripts_opkherab_grab_mjs --> scripts_curse_passives_mjs
  scripts_opkherab_grab_mjs --> scripts_curse_common_mjs
  scripts_ostentatious_reload_mjs --> scripts_firearm_state_mjs
  scripts_ostentatious_reload_mjs --> scripts_combat_primitives_mjs
  scripts_ostentatious_reload_mjs --> scripts_dropped_weapon_mjs
  scripts_ostentatious_reload_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_ostovite_chariot_mjs --> scripts_npc_prose_table_mjs
  scripts_ostovite_chariot_mjs --> scripts_art_module_mjs
  scripts_ostovite_chariot_mjs --> scripts_art_module_migration_mjs
  scripts_ostovite_chariot_mjs --> scripts_clear_flag_mjs
  scripts_paired_shots_mjs --> scripts_firearm_state_mjs
  scripts_paired_shots_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_panic_the_dead_hooks_mjs --> scripts_panic_the_dead_mjs
  scripts_panic_the_dead_hooks_mjs --> scripts_combat_primitives_mjs
  scripts_panic_the_dead_hooks_mjs --> scripts_combat_leaves_mjs
  scripts_panic_the_dead_mjs --> scripts_troop_area_fanout_mjs
  scripts_panic_the_dead_mjs --> scripts_save_speaker_combatant_mjs
  scripts_panic_the_dead_mjs --> scripts_npc_prose_table_mjs
  scripts_panic_the_dead_mjs --> scripts_troop_segments_mjs
  scripts_parry_bonus_mjs --> scripts_firearm_state_mjs
  scripts_pc_corpses_mjs --> scripts_corpses_mjs
  scripts_pc_corpses_mjs --> scripts_troop_segments_mjs
  scripts_penetrating_fire_mjs --> scripts_troop_reach_mjs
  scripts_penetrating_fire_mjs --> scripts_firearm_state_mjs
  scripts_penetrating_fire_mjs --> scripts_cover_calc_mjs
  scripts_penetrating_fire_mjs --> scripts_npc_reactions_mjs
  scripts_penetrating_fire_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_penetrating_fire_mjs --> scripts_npc_move_trailing_mjs
  scripts_penetrating_fire_mjs --> scripts_strike_damage_mjs
  scripts_persistent_damage_taken_mjs --> scripts_drain_blood_rider_mjs
  scripts_persistent_now_mjs --> scripts_troop_segments_mjs
  scripts_persistent_siphon_mjs --> scripts_tissue_siphon_mjs
  scripts_player_choice_mjs --> scripts_choice_prompts_mjs
  scripts_player_choice_mjs --> scripts_dialog_deadline_mjs
  scripts_player_initiative_hooks_mjs --> scripts_player_initiative_mjs
  scripts_player_initiative_hooks_mjs --> scripts_dungeon_combat_mjs
  scripts_player_misfire_button_mjs --> scripts_firearm_state_mjs
  scripts_player_misfire_button_mjs --> scripts_npc_reactions_mjs
  scripts_player_misfire_button_mjs --> scripts_instant_backup_mjs
  scripts_player_reactions_mjs --> scripts_dialog_deadline_mjs
  scripts_pleroma_spheres_mjs --> scripts_npc_prose_table_mjs
  scripts_pleroma_spheres_mjs --> scripts_troop_segments_mjs
  scripts_pleroma_spheres_mjs --> scripts_combat_primitives_mjs
  scripts_pleroma_spheres_mjs --> scripts_placement_mjs
  scripts_pleroma_spheres_mjs --> scripts_spell_region_mjs
  scripts_pleroma_spheres_mjs --> scripts_effect_trait_immunity_mjs
  scripts_pleroma_spheres_mjs --> scripts_damage_wrapper_state_mjs
  scripts_pleroma_spheres_mjs --> scripts_scripted_move_mjs
  scripts_pleroma_spheres_mjs --> scripts_token_destination_mjs
  scripts_prose_zones_mjs --> scripts_aura_linked_save_mjs
  scripts_prose_zones_mjs --> scripts_trigger_rune_mjs
  scripts_prose_zones_mjs --> scripts_zone_effect_region_behavior_mjs
  scripts_prose_zones_mjs --> scripts_blood_drinkers_mjs
  scripts_prose_zones_mjs --> scripts_troop_combatants_mjs
  scripts_puzzle_mechanics_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_puzzle_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_puzzle_mjs --> scripts_skill_critical_failure_flavor_mjs
  scripts_quest_cards_mjs --> scripts_quests_mjs
  scripts_quest_foe_mjs --> scripts_dungeon_runner_mjs
  scripts_quest_foe_mjs --> scripts_prng_mjs
  scripts_quest_rewards_mjs --> scripts_dungeon_runner_mjs
  scripts_quest_rewards_mjs --> scripts_quest_cards_mjs
  scripts_quest_rewards_mjs --> scripts_quests_mjs
  scripts_quest_rewards_mjs --> scripts_dungeon_deck_mjs
  scripts_quest_rewards_mjs --> scripts_dungeon_scene_mjs
  scripts_quest_rewards_mjs --> scripts_foundry_api_mjs
  scripts_quests_mjs --> scripts_prng_mjs
  scripts_quickened_minute_mjs --> scripts_hear_and_understand_mjs
  scripts_rage_temp_lockout_mjs --> scripts_npc_rage_mjs
  scripts_rage_temp_lockout_mjs --> scripts_save_outcome_effects_mjs
  scripts_reaction_intercept_core_mjs --> scripts_npc_reactions_mjs
  scripts_reaction_intercept_core_mjs --> scripts_npc_reactions_saves_mjs
  scripts_reaction_intercept_core_mjs --> scripts_character_reaction_feats_mjs
  scripts_reaction_intercept_mjs --> scripts_damage_types_taken_mjs
  scripts_reaction_intercept_mjs --> scripts_reaction_intercept_core_mjs
  scripts_reaction_intercept_mjs --> scripts_reaction_intercept_html_mjs
  scripts_reaction_intercept_mjs --> scripts_npc_reactions_saves_mjs
  scripts_reaction_intercept_mjs --> scripts_triggering_damage_type_mjs
  scripts_reaction_intercept_mjs --> scripts_save_speaker_combatant_mjs
  scripts_reaction_intercept_mjs --> scripts_npc_reactions_mjs
  scripts_reaction_intercept_mjs --> scripts_spell_intercept_mjs
  scripts_reaction_intercept_mjs --> scripts_spell_save_auto_mjs
  scripts_reaction_intercept_mjs --> scripts_area_damage_option_mjs
  scripts_reaction_intercept_mjs --> scripts_spell_degree_cast_mjs
  scripts_reaction_intercept_mjs --> scripts_agent_candidates_mjs
  scripts_reaction_intercept_mjs --> scripts_troop_segments_mjs
  scripts_reaction_intercept_mjs --> scripts_dungeon_combat_mjs
  scripts_reaction_intercept_mjs --> scripts_npc_brain_collect_mjs
  scripts_reaction_intercept_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_reaction_intercept_mjs --> scripts_npc_regeneration_mjs
  scripts_reaction_intercept_mjs --> scripts_iwr_adjustments_mjs
  scripts_reaction_intercept_mjs --> scripts_troop_combatants_mjs
  scripts_reaction_intercept_mjs --> scripts_troop_segments_mjs
  scripts_reaction_intercept_mjs --> scripts_force_hostility_mjs
  scripts_reaction_intercept_mjs --> scripts_damage_wrapper_state_mjs
  scripts_reaction_intercept_mjs --> scripts_hazard_damage_seam_mjs
  scripts_reaction_intercept_mjs --> scripts_share_life_seam_mjs
  scripts_reaction_intercept_mjs --> scripts_united_companions_mjs
  scripts_reaction_intercept_mjs --> scripts_defend_our_union_mjs
  scripts_reaction_intercept_mjs --> scripts_combat_death_and_movement_mjs
  scripts_regurgitate_hud_mjs --> scripts_combat_leaves_2_mjs
  scripts_regurgitate_hud_mjs --> scripts_combat_leaves_mjs
  scripts_regurgitate_hud_mjs --> scripts_stolen_items_mjs
  scripts_regurgitate_hud_mjs --> scripts_troop_combatants_mjs
  scripts_reload_composition_feats_mjs --> scripts_troop_reach_mjs
  scripts_reload_composition_feats_mjs --> scripts_firearm_state_mjs
  scripts_reload_composition_feats_mjs --> scripts_combat_primitives_mjs
  scripts_reload_composition_feats_mjs --> scripts_area_damage_option_mjs
  scripts_reload_composition_feats_mjs --> scripts_troop_segments_mjs
  scripts_reload_composition_feats_mjs --> scripts_troop_area_fanout_mjs
  scripts_remorseless_lash_hooks_mjs --> scripts_remorseless_lash_mjs
  scripts_remorseless_lash_hooks_mjs --> scripts_combat_primitives_mjs
  scripts_remorseless_lash_hooks_mjs --> scripts_force_hostility_mjs
  scripts_remorseless_lash_mjs --> scripts_save_speaker_combatant_mjs
  scripts_remorseless_lash_mjs --> scripts_npc_prose_table_mjs
  scripts_remorseless_lash_mjs --> scripts_troop_combatants_mjs
  scripts_remorseless_lash_mjs --> scripts_clear_flag_mjs
  scripts_remorseless_lash_mjs --> scripts_troop_segments_mjs
  scripts_required_creatures_run_mjs --> scripts_encounter_pins_mjs
  scripts_required_creatures_run_mjs --> scripts_required_creatures_mjs
  scripts_required_creatures_run_mjs --> scripts_encounter_roster_mjs
  scripts_required_creatures_run_mjs --> scripts_dungeon_deck_mjs
  scripts_required_creatures_mjs --> scripts_encounter_pins_mjs
  scripts_required_creatures_mjs --> scripts_encounter_roster_mjs
  scripts_required_creatures_mjs --> scripts_prng_mjs
  scripts_required_enemies_form_mjs --> scripts_encounter_forces_dialog_mjs
  scripts_required_enemies_form_mjs --> scripts_encounter_pins_mjs
  scripts_rock_earth_terrain_mjs --> scripts_terrain_mjs
  scripts_rocketing_strafe_pistol_mjs --> scripts_troop_reach_mjs
  scripts_rocketing_strafe_pistol_mjs --> scripts_firearm_state_mjs
  scripts_rocketing_strafe_pistol_mjs --> scripts_stat_block_firearm_mjs
  scripts_roll_for_actor_mjs --> scripts_dialog_deadline_mjs
  scripts_roll_statistic_for_actor_mjs --> scripts_module_roll_marker_mjs
  scripts_roll_statistic_for_actor_mjs --> scripts_roll_for_actor_mjs
  scripts_room_description_mjs --> scripts_agent_seat_mjs
  scripts_room_description_mjs --> scripts_player_choice_mjs
  scripts_room_description_mjs --> scripts_dungeon_runner_mjs
  scripts_room_terrain_regions_mjs --> scripts_room_terrain_mjs
  scripts_room_terrain_regions_mjs --> scripts_encounter_maps_mjs
  scripts_room_terrain_mjs --> scripts_prng_mjs
  scripts_sacred_defense_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_sacred_defense_mjs --> scripts_feat_effect_choices_mjs
  scripts_sacred_defense_mjs --> scripts_frequency_refill_mjs
  scripts_save_outcome_effects_mjs --> scripts_troop_segments_mjs
  scripts_save_outcome_effects_mjs --> scripts_npc_save_outcome_parse_mjs
  scripts_save_outcome_effects_mjs --> scripts_breath_math_mjs
  scripts_save_outcome_effects_mjs --> scripts_curse_mjs
  scripts_save_outcome_effects_mjs --> scripts_afflictions_mjs
  scripts_save_outcome_effects_mjs --> scripts_liquid_items_mjs
  scripts_save_outcome_effects_mjs --> scripts_unveil_secret_mjs
  scripts_save_outcome_effects_mjs --> scripts_flash_web_mjs
  scripts_save_outcome_effects_mjs --> scripts_steal_breath_mjs
  scripts_save_outcome_effects_mjs --> scripts_npc_spell_outcome_mjs
  scripts_save_outcome_effects_mjs --> scripts_controlled_creature_mjs
  scripts_save_outcome_effects_mjs --> scripts_combat_scoped_effect_mjs
  scripts_save_outcome_effects_mjs --> scripts_feat_effect_choices_mjs
  scripts_save_outcome_hooks_mjs --> scripts_save_outcome_effects_mjs
  scripts_save_outcome_hooks_mjs --> scripts_breath_hooks_mjs
  scripts_save_outcome_hooks_mjs --> scripts_while_grabbed_mjs
  scripts_save_outcome_hooks_mjs --> scripts_breath_math_mjs
  scripts_save_outcome_hooks_mjs --> scripts_npc_spell_outcome_mjs
  scripts_save_outcome_hooks_mjs --> scripts_curse_mjs
  scripts_save_outcome_hooks_mjs --> scripts_troop_segments_mjs
  scripts_save_speaker_combatant_mjs --> scripts_troop_combatants_mjs
  scripts_scene_marker_region_behavior_mjs --> scripts_scene_marker_mjs
  scripts_scratch_area_placements_mjs --> scripts_combat_primitives_mjs
  scripts_scratch_area_placements_mjs --> scripts_combat_leaves_mjs
  scripts_scratch_area_placements_mjs --> scripts_combat_leaves_4_mjs
  scripts_scratch_area_placements_mjs --> scripts_combat_leaves_3_mjs
  scripts_scratch_area_placements_mjs --> scripts_agent_candidates_mjs
  scripts_scratch_area_placements_mjs --> scripts_fated_duel_guards_mjs
  scripts_scratch_burst_centers_mjs --> scripts_agent_candidates_mjs
  scripts_scratch_class_builder_mjs --> scripts_scratch_dungeon_mjs
  scripts_scratch_class_builder_mjs --> scripts_choice_resolvers_mjs
  scripts_scratch_disable_hazard_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_scratch_force_trap_mjs --> scripts_trap_placement_mjs
  scripts_scratch_forced_route_api_mjs --> scripts_scratch_forced_route_mjs
  scripts_scratch_gunslinger_mjs --> scripts_scratch_class_builder_mjs
  scripts_scratch_gunslinger_mjs --> scripts_choice_resolvers_mjs
  scripts_scratch_gunslinger_mjs --> scripts_firearm_state_mjs
  scripts_scratch_hazard_turn_mjs --> scripts_scratch_hold_ai_mjs
  scripts_scratch_hazard_turn_mjs --> scripts_scratch_rewards_mjs
  scripts_scratch_hazard_turn_mjs --> scripts_scratch_dungeon_mjs
  scripts_scratch_hazard_turn_mjs --> scripts_hazard_turn_runtime_mjs
  scripts_scratch_hazard_turn_mjs --> scripts_hazard_turn_mjs
  scripts_scratch_held_turn_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_scratch_held_turn_mjs --> scripts_forced_actions_mjs
  scripts_scratch_heuristic_turn_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_scratch_heuristic_turn_mjs --> scripts_controlled_creature_mjs
  scripts_scratch_hold_ai_mjs --> scripts_scratch_rewards_mjs
  scripts_scratch_hold_ai_mjs --> scripts_vocabulary_caps_mjs
  scripts_scratch_kineticist_mjs --> scripts_scratch_class_builder_mjs
  scripts_scratch_kineticist_mjs --> scripts_fire_sources_mjs
  scripts_scratch_magus_mjs --> scripts_scratch_class_builder_mjs
  scripts_scratch_magus_mjs --> scripts_choice_resolvers_mjs
  scripts_scratch_rewards_mjs --> scripts_combat_rewards_mjs
  scripts_scratch_rewards_mjs --> scripts_encounter_loot_mjs
  scripts_scratch_rewards_mjs --> scripts_force_loot_mjs
  scripts_scratch_rewards_mjs --> scripts_treasure_mjs
  scripts_scratch_run_candidate_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_scratch_turn_handlers_mjs --> scripts_scratch_hazard_turn_mjs
  scripts_scratch_turn_handlers_mjs --> scripts_scratch_run_candidate_mjs
  scripts_sequence_strike_fields_mjs --> scripts_combat_primitives_mjs
  scripts_sequence_strike_fields_mjs --> scripts_combat_leaves_mjs
  scripts_sequence_strike_fields_mjs --> scripts_firearm_state_mjs
  scripts_set_loot_dialog_mjs --> scripts_encounter_loot_mjs
  scripts_set_loot_dialog_mjs --> scripts_force_hostility_mjs
  scripts_set_loot_dialog_mjs --> scripts_force_loot_mjs
  scripts_set_loot_dialog_mjs --> scripts_agent_seat_mjs
  scripts_shadow_chain_runtime_mjs --> scripts_shadow_chain_mjs
  scripts_shadow_chain_runtime_mjs --> scripts_placement_mjs
  scripts_shadow_chain_runtime_mjs --> scripts_combat_primitives_mjs
  scripts_shadow_chain_runtime_mjs --> scripts_combat_leaves_2_mjs
  scripts_shadow_chain_runtime_mjs --> scripts_combat_leaves_mjs
  scripts_shadow_chain_runtime_mjs --> scripts_scripted_move_mjs
  scripts_share_life_seam_mjs --> scripts_bond_mjs
  scripts_share_life_seam_mjs --> scripts_combat_primitives_mjs
  scripts_share_life_seam_mjs --> scripts_share_life_mjs
  scripts_share_life_mjs --> scripts_bond_mjs
  scripts_share_life_mjs --> scripts_combat_primitives_mjs
  scripts_share_life_mjs --> scripts_damage_taken_record_mjs
  scripts_shield_cantrip_mjs --> scripts_npc_prose_table_mjs
  scripts_shield_cantrip_mjs --> scripts_agent_candidates_mjs
  scripts_shield_cantrip_mjs --> scripts_barrier_shield_mjs
  scripts_shield_wall_mjs --> scripts_npc_prose_table_mjs
  scripts_shield_wall_mjs --> scripts_devoted_guardian_mjs
  scripts_shield_wall_mjs --> scripts_placement_mjs
  scripts_shield_wall_mjs --> scripts_token_destination_mjs
  scripts_shield_wall_mjs --> scripts_combat_primitives_mjs
  scripts_shield_wall_mjs --> scripts_troop_combatants_mjs
  scripts_shield_wall_mjs --> scripts_defensive_advance_logic_mjs
  scripts_shield_wall_mjs --> scripts_combat_leaves_mjs
  scripts_shield_wall_mjs --> scripts_combat_leaves_3_mjs
  scripts_siegebreaker_mjs --> scripts_troop_reach_mjs
  scripts_siegebreaker_mjs --> scripts_firearm_state_mjs
  scripts_siegebreaker_mjs --> scripts_combat_leaves_mjs
  scripts_siegebreaker_mjs --> scripts_condition_uuid_mjs
  scripts_siphon_mind_mjs --> scripts_willing_signal_mjs
  scripts_siphon_mind_mjs --> scripts_npc_helpless_target_mjs
  scripts_siphon_mind_mjs --> scripts_effect_trait_immunity_mjs
  scripts_siphon_mind_mjs --> scripts_troop_segments_mjs
  scripts_skill_challenge_mechanics_mjs --> scripts_prng_mjs
  scripts_skill_challenge_mechanics_mjs --> scripts_dungeon_deck_mjs
  scripts_skill_challenge_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_skill_challenge_mjs --> scripts_skill_critical_failure_flavor_mjs
  scripts_smoke_cone_execute_mjs --> scripts_combat_primitives_mjs
  scripts_smoke_cone_execute_mjs --> scripts_spell_region_mjs
  scripts_smoke_cone_execute_mjs --> scripts_smoke_cone_mjs
  scripts_smoke_cone_execute_mjs --> scripts_troop_segments_mjs
  scripts_smoke_cone_execute_mjs --> scripts_damage_reactions_mjs
  scripts_smoke_cone_mjs --> scripts_npc_prose_table_mjs
  scripts_smoke_cone_mjs --> scripts_spell_region_mjs
  scripts_smothering_grasp_live_mjs --> scripts_save_outcome_effects_mjs
  scripts_smothering_grasp_live_mjs --> scripts_npc_ability_parse_mjs
  scripts_smothering_grasp_live_mjs --> scripts_smothering_grasp_mjs
  scripts_smothering_grasp_mjs --> scripts_npc_drain_variants_mjs
  scripts_smothering_grasp_mjs --> scripts_condition_uuid_mjs
  scripts_sound_layers_mjs --> scripts_sound_slots_mjs
  scripts_sound_layers_mjs --> scripts_audio_mjs
  scripts_sound_marks_mjs --> scripts_sound_slots_mjs
  scripts_sound_mimicry_controls_mjs --> scripts_sound_mimicry_mjs
  scripts_sound_mimicry_controls_mjs --> scripts_creature_events_mjs
  scripts_sound_mimicry_controls_mjs --> scripts_immunity_effect_mjs
  scripts_sound_mimicry_mjs --> scripts_troop_reach_mjs
  scripts_sound_mimicry_mjs --> scripts_npc_prose_table_mjs
  scripts_sound_mimicry_mjs --> scripts_troop_segments_mjs
  scripts_sound_mimicry_mjs --> scripts_troop_far_edge_mjs
  scripts_sound_mimicry_mjs --> scripts_creature_events_mjs
  scripts_sound_mimicry_mjs --> scripts_npc_ongoing_execute_mjs
  scripts_sound_mimicry_mjs --> scripts_fascinated_ends_mjs
  scripts_sound_pack_maps_mjs --> scripts_ambient_sound_mjs
  scripts_sound_pack_maps_mjs --> scripts_sound_slots_mjs
  scripts_sound_slots_mjs --> scripts_spell_cast_sounds_mjs
  scripts_sound_tags_mjs --> scripts_sound_slots_mjs
  scripts_spell_degree_cast_mjs --> scripts_npc_prose_table_mjs
  scripts_spell_degree_cast_mjs --> scripts_npc_save_overrides_table_mjs
  scripts_spell_degree_cast_mjs --> scripts_hazard_routine_save_mjs
  scripts_spell_degree_cast_mjs --> scripts_module_roll_marker_mjs
  scripts_spell_degree_cast_mjs --> scripts_troop_segments_mjs
  scripts_spell_intercept_mjs --> scripts_troop_reach_mjs
  scripts_spell_intercept_mjs --> scripts_npc_reactions_mjs
  scripts_spell_intercept_mjs --> scripts_counteract_mjs
  scripts_spell_intercept_mjs --> scripts_npc_reactions_spells_mjs
  scripts_spell_never_offered_mjs --> scripts_npc_prose_table_mjs
  scripts_spells_in_play_turn_mjs --> scripts_combat_primitives_mjs
  scripts_spells_in_play_turn_mjs --> scripts_fire_sources_mjs
  scripts_spells_in_play_turn_mjs --> scripts_sustained_effects_mjs
  scripts_spells_in_play_turn_mjs --> scripts_spells_in_play_mjs
  scripts_spells_in_play_mjs --> scripts_magical_darkness_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_troop_reach_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_agent_candidates_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_module_roll_marker_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_spellshape_pending_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_combat_primitives_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_dungeon_critical_deck_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_npc_move_trailing_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_combat_leaves_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_combat_leaves_4_mjs
  scripts_spellshape_extra_targets_mjs --> scripts_damage_reactions_mjs
  scripts_spellshape_state_mjs --> scripts_npc_self_parse_mjs
  scripts_spellshape_state_mjs --> scripts_npc_ability_parse_mjs
  scripts_spellshape_state_mjs --> scripts_npc_prose_table_mjs
  scripts_spellshape_state_mjs --> scripts_spellshape_pending_mjs
  scripts_spellshape_state_mjs --> scripts_spellshape_pending_mjs
  scripts_spellstrike_recharge_feats_mjs --> scripts_troop_reach_mjs
  scripts_spellstrike_recharge_feats_mjs --> scripts_area_inclusion_mjs
  scripts_spellstrike_recharge_feats_mjs --> scripts_prose_zones_mjs
  scripts_spellstrike_recharge_feats_mjs --> scripts_combat_primitives_mjs
  scripts_spellstrike_recharge_feats_mjs --> scripts_spellstrike_mjs
  scripts_spellstrike_recharge_feats_mjs --> scripts_area_damage_option_mjs
  scripts_spellstrike_mjs --> scripts_npc_self_parse_mjs
  scripts_spotlight_designation_mjs --> scripts_linked_effect_mjs
  scripts_stance_guard_mjs --> scripts_mountain_stance_mjs
  scripts_stance_guard_mjs --> scripts_stance_requirements_mjs
  scripts_stance_requirement_watch_mjs --> scripts_stance_guard_mjs
  scripts_stance_requirement_watch_mjs --> scripts_mountain_stance_mjs
  scripts_stance_requirement_watch_mjs --> scripts_stance_requirements_mjs
  scripts_stance_requirements_mjs --> scripts_npc_prose_table_mjs
  scripts_stance_requirements_mjs --> scripts_mountain_stance_mjs
  scripts_stance_requirements_mjs --> scripts_troop_segments_mjs
  scripts_stance_requirements_mjs --> scripts_united_companions_mjs
  scripts_start_combat_entry_mjs --> scripts_dungeon_combat_mjs
  scripts_start_combat_entry_mjs --> scripts_scratch_rewards_mjs
  scripts_start_combat_entry_mjs --> scripts_scratch_hold_ai_mjs
  scripts_stat_block_firearm_mjs --> scripts_firearm_state_mjs
  scripts_stolen_items_mjs --> scripts_iwr_adjustments_mjs
  scripts_stolen_items_mjs --> scripts_treasure_mjs
  scripts_stolen_items_mjs --> scripts_module_actor_folder_mjs
  scripts_stolen_items_mjs --> scripts_firearm_state_mjs
  scripts_stolen_items_mjs --> scripts_clear_flag_mjs
  scripts_strategic_assessment_mjs --> scripts_dungeon_runner_mjs
  scripts_strategic_assessment_mjs --> scripts_troop_combatants_mjs
  scripts_strike_equipment_riders_mjs --> scripts_equipment_damage_mjs
  scripts_strike_equipment_riders_mjs --> scripts_metal_items_mjs
  scripts_strike_equipment_riders_mjs --> scripts_combat_primitives_mjs
  scripts_strike_equipment_riders_mjs --> scripts_rust_ability_mjs
  scripts_strike_equipment_riders_mjs --> scripts_iwr_adjustments_mjs
  scripts_strike_exposure_rider_mjs --> scripts_afflictions_mjs
  scripts_strike_exposure_rider_mjs --> scripts_npc_prose_table_mjs
  scripts_strike_target_riders_mjs --> scripts_npc_prose_table_mjs
  scripts_strike_target_riders_mjs --> scripts_troop_segments_mjs
  scripts_stunning_blows_mjs --> scripts_feat_action_sequences_mjs
  scripts_submerged_regions_mjs --> scripts_terrain_mjs
  scripts_submerged_regions_mjs --> scripts_save_outcome_effects_mjs
  scripts_submerged_regions_mjs --> scripts_npc_ability_parse_mjs
  scripts_submerged_regions_mjs --> scripts_water_walking_mjs
  scripts_submerged_regions_mjs --> scripts_token_destination_mjs
  scripts_suspend_soul_mjs --> scripts_npc_prose_table_mjs
  scripts_suspend_soul_mjs --> scripts_combat_primitives_mjs
  scripts_sustained_effects_dialog_mjs --> scripts_sustained_effects_mjs
  scripts_sustained_effects_dialog_mjs --> scripts_agent_seat_mjs
  scripts_sustaining_steel_mjs --> scripts_npc_prose_table_mjs
  scripts_sustaining_steel_mjs --> scripts_spellstrike_mjs
  scripts_swarming_bites_mjs --> scripts_npc_prose_table_mjs
  scripts_swarming_bites_mjs --> scripts_combat_primitives_mjs
  scripts_swarming_bites_mjs --> scripts_afflictions_mjs
  scripts_swarming_bites_mjs --> scripts_area_damage_option_mjs
  scripts_swarming_bites_mjs --> scripts_npc_grab_save_mjs
  scripts_swarming_bites_mjs --> scripts_troop_segments_mjs
  scripts_swarming_bites_mjs --> scripts_hazard_routine_save_mjs
  scripts_swarming_bites_mjs --> scripts_npc_basic_burst_mjs
  scripts_swarming_bites_mjs --> scripts_until_healed_mjs
  scripts_take_cover_level_mjs --> scripts_cover_calc_mjs
  scripts_take_cover_level_mjs --> scripts_combat_leaves_mjs
  scripts_take_cover_level_mjs --> scripts_combat_leaves_3_mjs
  scripts_take_cover_level_mjs --> scripts_shield_wall_mjs
  scripts_take_cover_level_mjs --> scripts_barrier_shield_mjs
  scripts_take_cover_level_mjs --> scripts_combat_primitives_mjs
  scripts_take_cover_watch_mjs --> scripts_take_cover_level_mjs
  scripts_take_cover_watch_mjs --> scripts_placement_mjs
  scripts_take_cover_mjs --> scripts_take_cover_level_mjs
  scripts_take_cover_mjs --> scripts_feat_effect_choices_mjs
  scripts_take_cover_mjs --> scripts_combat_primitives_mjs
  scripts_take_cover_mjs --> scripts_barrier_shield_mjs
  scripts_take_cover_mjs --> scripts_combat_leaves_2_mjs
  scripts_targeted_feat_actions_mjs --> scripts_marked_target_requirements_mjs
  scripts_targeted_feat_actions_mjs --> scripts_marked_toggle_effects_mjs
  scripts_technology_control_combat_mjs --> scripts_technology_control_mjs
  scripts_technology_control_combat_mjs --> scripts_clear_flag_mjs
  scripts_technology_control_mjs --> scripts_placement_mjs
  scripts_technology_control_mjs --> scripts_controlled_creature_mjs
  scripts_technology_control_mjs --> scripts_trap_mechanics_mjs
  scripts_terrain_art_hooks_mjs --> scripts_terrain_art_mjs
  scripts_terrain_modes_mjs --> scripts_water_walking_mjs
  scripts_terrain_region_behavior_mjs --> scripts_terrain_mjs
  scripts_time_of_day_chip_mjs --> scripts_time_of_day_mjs
  scripts_timed_fatigued_mjs --> scripts_condition_uuid_mjs
  scripts_timed_fatigued_mjs --> scripts_save_outcome_effects_mjs
  scripts_timed_setup_flags_mjs --> scripts_clear_flag_mjs
  scripts_tissue_siphon_mjs --> scripts_willing_signal_mjs
  scripts_tissue_siphon_mjs --> scripts_troop_segments_mjs
  scripts_tracker_scripted_moves_mjs --> scripts_scripted_move_mjs
  scripts_trait_picker_mjs --> scripts_agent_seat_mjs
  scripts_trap_combat_mjs --> scripts_roll_statistic_for_actor_mjs
  scripts_trap_combat_mjs --> scripts_technology_control_combat_mjs
  scripts_trap_combat_mjs --> scripts_area_effect_option_mjs
  scripts_trap_combat_mjs --> scripts_trap_mechanics_mjs
  scripts_trap_combat_mjs --> scripts_stealth_detection_mjs
  scripts_trap_combat_mjs --> scripts_dungeon_runner_mjs
  scripts_trap_combat_mjs --> scripts_dungeon_permissions_mjs
  scripts_trap_combat_mjs --> scripts_placement_mjs
  scripts_trap_combat_mjs --> scripts_token_destination_mjs
  scripts_trap_combat_mjs --> scripts_dungeon_sound_mjs
  scripts_trap_combat_mjs --> scripts_strike_damage_mjs
  scripts_trap_combat_mjs --> scripts_hazard_turn_mjs
  scripts_trap_combat_mjs --> scripts_trap_trace_mjs
  scripts_trap_combat_mjs --> scripts_guided_hazard_save_mjs
  scripts_trap_combat_mjs --> scripts_pathfinding_mjs
  scripts_trap_combat_mjs --> scripts_trap_placement_mjs
  scripts_trap_library_mjs --> scripts_trap_placement_mjs
  scripts_trap_mechanics_mjs --> scripts_prng_mjs
  scripts_trap_placement_mjs --> scripts_npc_prose_table_mjs
  scripts_treasure_dive_mjs --> scripts_npc_prose_table_mjs
  scripts_treasure_dive_mjs --> scripts_npc_carry_mjs
  scripts_treasure_dive_mjs --> scripts_npc_move_parse_mjs
  scripts_treasure_dive_mjs --> scripts_npc_reactions_spells_mjs
  scripts_treasure_dive_mjs --> scripts_scene_marker_mjs
  scripts_treasure_dive_mjs --> scripts_combat_primitives_mjs
  scripts_treasure_dive_mjs --> scripts_pathfinding_mjs
  scripts_treasure_dive_mjs --> scripts_placement_mjs
  scripts_treasure_dive_mjs --> scripts_troop_segments_mjs
  scripts_triangle_shot_logic_mjs --> scripts_roll_for_actor_mjs
  scripts_triangle_shot_logic_mjs --> scripts_defensive_advance_logic_mjs
  scripts_triangle_shot_logic_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_triangle_shot_mjs --> scripts_troop_reach_mjs
  scripts_triangle_shot_mjs --> scripts_force_hostility_mjs
  scripts_triangle_shot_mjs --> scripts_defensive_advance_logic_mjs
  scripts_triangle_shot_mjs --> scripts_defensive_advance_mjs
  scripts_triangle_shot_mjs --> scripts_flurry_of_blows_logic_mjs
  scripts_triangle_shot_mjs --> scripts_flurry_of_blows_mjs
  scripts_triangle_shot_mjs --> scripts_stunning_blows_mjs
  scripts_triangle_shot_mjs --> scripts_triangle_shot_logic_mjs
  scripts_triangle_shot_mjs --> scripts_troop_combatants_mjs
  scripts_trick_shot_mjs --> scripts_firearm_state_mjs
  scripts_trick_shot_mjs --> scripts_scene_marker_mjs
  scripts_trick_shot_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_trick_shot_mjs --> scripts_area_damage_option_mjs
  scripts_trick_shot_mjs --> scripts_troop_segments_mjs
  scripts_trick_shot_mjs --> scripts_troop_area_fanout_mjs
  scripts_trigger_region_behavior_mjs --> scripts_trigger_rune_mjs
  scripts_trigger_timed_live_mjs --> scripts_combat_leaves_mjs
  scripts_trigger_timed_live_mjs --> scripts_npc_initiative_actions_mjs
  scripts_trigger_timed_live_mjs --> scripts_trigger_timed_self_effects_mjs
  scripts_trigger_timed_live_mjs --> scripts_troop_combatants_mjs
  scripts_trigger_timed_self_effects_mjs --> scripts_frequency_refill_mjs
  scripts_trigger_timed_self_effects_mjs --> scripts_feat_effect_choices_mjs
  scripts_trigger_timed_self_effects_mjs --> scripts_firearm_state_mjs
  scripts_trigger_timed_self_effects_mjs --> scripts_force_hostility_mjs
  scripts_triggering_damage_type_mjs --> scripts_npc_prose_table_mjs
  scripts_triggering_damage_type_mjs --> scripts_linked_effect_mjs
  scripts_troop_area_caught_mjs --> scripts_combat_leaves_2_mjs
  scripts_troop_area_caught_mjs --> scripts_troop_segments_mjs
  scripts_troop_cover_mjs --> scripts_troop_segments_mjs
  scripts_troop_defence_hooks_mjs --> scripts_troop_defence_mjs
  scripts_troop_defence_hooks_mjs --> scripts_combat_primitives_mjs
  scripts_troop_defence_hooks_mjs --> scripts_combat_leaves_mjs
  scripts_troop_defence_hooks_mjs --> scripts_npc_timed_self_state_mjs
  scripts_troop_defence_hooks_mjs --> scripts_token_destination_mjs
  scripts_troop_defence_hooks_mjs --> scripts_troop_segments_mjs
  scripts_troop_movement_mjs --> scripts_troop_segments_mjs
  scripts_troop_movement_mjs --> scripts_troop_combatants_mjs
  scripts_troop_movement_mjs --> scripts_combat_primitives_mjs
  scripts_troop_movement_mjs --> scripts_token_destination_mjs
  scripts_troop_movement_mjs --> scripts_placement_mjs
  scripts_troop_movement_mjs --> scripts_scripted_move_mjs
  scripts_troop_movement_mjs --> scripts_troop_forced_moves_mjs
  scripts_troop_reach_mjs --> scripts_troop_segments_mjs
  scripts_troop_segments_mjs --> scripts_npc_prose_table_mjs
  scripts_troop_segments_mjs --> scripts_linked_effect_create_mjs
  scripts_troop_strike_origin_mjs --> scripts_troop_segments_mjs
  scripts_troop_strike_origin_mjs --> scripts_troop_reach_mjs
  scripts_troop_strike_origin_mjs --> scripts_troop_attacker_segment_mjs
  scripts_troop_strike_origin_mjs --> scripts_troop_cover_mjs
  scripts_troop_strike_origin_mjs --> scripts_cover_calc_mjs
  scripts_tumble_through_mjs --> scripts_combat_leaves_mjs
  scripts_tumble_through_mjs --> scripts_combat_primitives_mjs
  scripts_tumble_through_mjs --> scripts_module_off_guard_effect_mjs
  scripts_tumble_through_mjs --> scripts_incoming_attack_lifecycle_mjs
  scripts_tumble_through_mjs --> scripts_troop_segments_mjs
  scripts_tumble_through_mjs --> scripts_hazard_buffs_mjs
  scripts_tumble_through_mjs --> scripts_scripted_move_mjs
  scripts_turn_start_feat_trigger_mjs --> scripts_npc_trigger_abilities_mjs
  scripts_turn_start_feat_trigger_mjs --> scripts_kinetic_state_mjs
  scripts_turn_start_feat_trigger_mjs --> scripts_sustained_effects_mjs
  scripts_turn_start_feat_trigger_mjs --> scripts_impulse_sustain_mjs
  scripts_turn_start_feat_trigger_mjs --> scripts_unleash_psyche_mjs
  scripts_turn_start_feat_trigger_mjs --> scripts_cloak_of_high_tide_mjs
  scripts_two_element_blast_mjs --> scripts_kinetic_state_mjs
  scripts_two_element_blast_mjs --> scripts_combat_leaves_mjs
  scripts_two_element_blast_mjs --> scripts_vocabulary_caps_mjs
  scripts_two_element_blast_mjs --> scripts_elemental_blast_mjs
  scripts_two_element_blast_mjs --> scripts_two_element_infusion_mjs
  scripts_two_element_blast_mjs --> scripts_module_roll_marker_mjs
  scripts_two_element_infusion_mjs --> scripts_npc_prose_table_mjs
  scripts_ui_ai_action_detail_mjs --> scripts_ai_action_digest_mjs
  scripts_ui_ai_action_detail_mjs --> scripts_agent_action_display_mjs
  scripts_ui_ai_action_detail_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ui_ai_action_log_app_mjs --> scripts_ui_ai_action_log_core_mjs
  scripts_ui_ai_action_log_app_mjs --> scripts_ui_ai_action_log_tab_mjs
  scripts_ui_ai_action_log_app_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ui_ai_action_log_app_mjs --> scripts_ai_history_store_mjs
  scripts_ui_ai_action_log_app_mjs --> scripts_ai_history_download_mjs
  scripts_ui_ai_action_log_app_mjs --> scripts_dungeon_runner_mjs
  scripts_ui_ai_action_log_core_mjs --> scripts_ui_ai_action_log_view_mjs
  scripts_ui_ai_action_log_tab_mjs --> scripts_ui_ai_action_log_core_mjs
  scripts_ui_ai_action_log_view_mjs --> scripts_ui_ai_decision_details_mjs
  scripts_ui_curse_panel_app_mjs --> scripts_curse_panel_mjs
  scripts_ui_curse_panel_app_mjs --> scripts_curse_mjs
  scripts_ui_dungeon_app_mjs --> scripts_data_loader_mjs
  scripts_ui_dungeon_app_mjs --> scripts_narrative_room_effects_mjs
  scripts_ui_dungeon_app_mjs --> scripts_quests_mjs
  scripts_ui_dungeon_app_mjs --> scripts_quest_cards_mjs
  scripts_ui_dungeon_app_mjs --> scripts_ambient_sound_mjs
  scripts_ui_dungeon_app_mjs --> scripts_sound_pack_maps_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_runner_mjs
  scripts_ui_dungeon_app_mjs --> scripts_room_description_mjs
  scripts_ui_dungeon_app_mjs --> scripts_room_feature_tokens_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_permissions_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_customization_fulfillment_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_remote_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_deck_mjs
  scripts_ui_dungeon_app_mjs --> scripts_foundry_api_mjs
  scripts_ui_dungeon_app_mjs --> scripts_encounter_roster_mjs
  scripts_ui_dungeon_app_mjs --> scripts_required_creatures_run_mjs
  scripts_ui_dungeon_app_mjs --> scripts_required_enemies_form_mjs
  scripts_ui_dungeon_app_mjs --> scripts_creature_picker_dialog_mjs
  scripts_ui_dungeon_app_mjs --> scripts_choice_set_mjs
  scripts_ui_dungeon_app_mjs --> scripts_game_clock_mjs
  scripts_ui_dungeon_app_mjs --> scripts_time_of_day_chip_mjs
  scripts_ui_dungeon_app_mjs --> scripts_time_of_day_mjs
  scripts_ui_dungeon_app_mjs --> scripts_skill_challenge_mjs
  scripts_ui_dungeon_app_mjs --> scripts_puzzle_mjs
  scripts_ui_dungeon_app_mjs --> scripts_skill_challenge_mechanics_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_levels_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_stairs_mjs
  scripts_ui_dungeon_app_mjs --> scripts_trait_picker_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_scene_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_combat_mjs
  scripts_ui_dungeon_app_mjs --> scripts_generator_registry_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_retreat_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_layout_mjs
  scripts_ui_dungeon_app_mjs --> scripts_room_terrain_mjs
  scripts_ui_dungeon_app_mjs --> scripts_environments_mjs
  scripts_ui_dungeon_app_mjs --> scripts_dungeon_reseed_mjs
  scripts_ui_marching_order_app_mjs --> scripts_dungeon_runner_mjs
  scripts_ui_marching_order_app_mjs --> scripts_dungeon_remote_mjs
  scripts_ui_marching_order_app_mjs --> scripts_dungeon_permissions_mjs
  scripts_ui_physical_dice_tracker_mjs --> scripts_roll_for_actor_mjs
  scripts_ui_puzzle_stage_dialog_mjs --> scripts_room_description_mjs
  scripts_ui_skill_challenge_dialog_mjs --> scripts_ui_dungeon_app_mjs
  scripts_ui_skill_challenge_dialog_mjs --> scripts_room_description_mjs
  scripts_ui_sound_library_mjs --> scripts_sound_slots_mjs
  scripts_ui_sound_library_mjs --> scripts_sound_pack_maps_mjs
  scripts_ui_sound_library_mjs --> scripts_sound_marks_mjs
  scripts_ui_sound_library_mjs --> scripts_sound_tags_mjs
  scripts_ui_sound_library_mjs --> scripts_sound_names_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_pack_maps_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_dungeon_sound_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_audio_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_names_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_duration_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_ui_sound_library_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_marks_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_layers_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_tags_mjs
  scripts_ui_sound_preview_app_mjs --> scripts_sound_slots_mjs
  scripts_unarmed_escape_mjs --> scripts_trap_combat_mjs
  scripts_undying_myth_mjs --> scripts_npc_prose_table_mjs
  scripts_unified_stance_mjs --> scripts_condition_uuid_mjs
  scripts_unified_stance_mjs --> scripts_stance_guard_mjs
  scripts_unified_stance_mjs --> scripts_stance_requirements_mjs
  scripts_unified_stance_mjs --> scripts_mountain_stance_mjs
  scripts_unified_stance_mjs --> scripts_united_companions_mjs
  scripts_united_companion_hud_mjs --> scripts_united_companions_mjs
  scripts_united_companions_mjs --> scripts_placement_mjs
  scripts_united_companions_mjs --> scripts_mount_mjs
  scripts_united_companions_mjs --> scripts_clear_flag_mjs
  scripts_united_companions_mjs --> scripts_npc_prose_table_mjs
  scripts_unleash_psyche_mjs --> scripts_area_damage_once_mjs
  scripts_unleash_psyche_mjs --> scripts_combat_scoped_effect_mjs
  scripts_unsettling_movement_hooks_mjs --> scripts_unsettling_movement_mjs
  scripts_unsettling_movement_hooks_mjs --> scripts_combat_primitives_mjs
  scripts_unsettling_movement_hooks_mjs --> scripts_combat_leaves_mjs
  scripts_unsettling_movement_hooks_mjs --> scripts_light_adapter_mjs
  scripts_unsettling_movement_hooks_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_unsettling_movement_hooks_mjs --> scripts_immunity_effect_mjs
  scripts_unsettling_movement_mjs --> scripts_npc_prose_table_mjs
  scripts_unsettling_movement_mjs --> scripts_npc_ability_immunity_record_mjs
  scripts_unsettling_movement_mjs --> scripts_troop_segments_mjs
  scripts_unsettling_movement_mjs --> scripts_troop_far_edge_mjs
  scripts_until_healed_mjs --> scripts_condition_uuid_mjs
  scripts_until_healed_mjs --> scripts_troop_segments_mjs
  scripts_vicious_swing_mjs --> scripts_troop_reach_mjs
  scripts_vicious_swing_mjs --> scripts_dungeon_combat_mjs
  scripts_vicious_swing_mjs --> scripts_force_hostility_mjs
  scripts_vicious_swing_mjs --> scripts_defensive_advance_logic_mjs
  scripts_vicious_swing_mjs --> scripts_defensive_advance_mjs
  scripts_vicious_swing_mjs --> scripts_vicious_swing_logic_mjs
  scripts_vicious_swing_mjs --> scripts_troop_combatants_mjs
  scripts_vool_stake_pick_mjs --> scripts_npc_prose_table_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_combat_primitives_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_spell_region_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_agent_candidates_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_wall_of_fire_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_token_destination_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_scripted_move_mjs
  scripts_wall_of_fire_execute_mjs --> scripts_troop_combatants_mjs
  scripts_wall_of_fire_mjs --> scripts_npc_prose_table_mjs
  scripts_wall_of_fire_mjs --> scripts_prose_zones_mjs
  scripts_warshard_weapon_mjs --> scripts_firearm_state_mjs
  scripts_wasting_curse_mjs --> scripts_curse_common_mjs
  scripts_water_walking_mjs --> scripts_npc_prose_table_mjs
  scripts_weapon_material_mjs --> scripts_metal_items_mjs
  scripts_while_grabbed_mjs --> scripts_breath_hooks_mjs
  scripts_while_grabbed_mjs --> scripts_troop_segments_mjs
  scripts_willing_card_abilities_mjs --> scripts_willing_signal_mjs
  scripts_willing_card_abilities_mjs --> scripts_troop_segments_mjs
  scripts_willing_signal_mjs --> scripts_clear_flag_mjs
  scripts_word_of_advice_mjs --> scripts_troop_reach_mjs
  scripts_word_of_advice_mjs --> scripts_npc_prose_table_mjs
  tools_agent_service_candidate_generator_mjs --> tools_agent_service_node_fetch_mjs
  tools_agent_service_candidate_generator_mjs --> tools_agent_service_env_mjs
  tools_agent_service_candidate_generator_mjs --> tools_agent_service_providers_decision_meta_mjs
  tools_agent_service_customization_generator_mjs --> tools_agent_service_node_fetch_mjs
  tools_agent_service_customization_generator_mjs --> tools_agent_service_env_mjs
  tools_agent_service_customization_generator_mjs --> tools_agent_service_tier_selection_mjs
  tools_agent_service_encounter_suggestion_mjs --> tools_agent_service_node_fetch_mjs
  tools_agent_service_encounter_suggestion_mjs --> tools_agent_service_env_mjs
  tools_agent_service_entrypoint_mjs --> tools_agent_service_server_mjs
  tools_agent_service_entrypoint_mjs --> tools_agent_service_env_mjs
  tools_agent_service_entrypoint_mjs --> tools_agent_service_model_verify_mjs
  tools_agent_service_entrypoint_mjs --> tools_agent_service_providers_index_mjs
  tools_agent_service_model_verify_mjs --> tools_agent_service_env_mjs
  tools_agent_service_model_verify_mjs --> tools_agent_service_node_fetch_mjs
  tools_agent_service_providers_index_mjs --> tools_agent_service_env_mjs
  tools_agent_service_providers_index_mjs --> tools_agent_service_providers_litellm_mjs
  tools_agent_service_providers_index_mjs --> tools_agent_service_providers_laya_mjs
  tools_agent_service_providers_index_mjs --> tools_agent_service_providers_openrouter_decisions_mjs
  tools_agent_service_providers_laya_mjs --> tools_agent_service_env_mjs
  tools_agent_service_providers_litellm_mjs --> tools_agent_service_env_mjs
  tools_agent_service_providers_litellm_mjs --> tools_agent_service_node_fetch_mjs
  tools_agent_service_providers_litellm_mjs --> tools_agent_service_tier_selection_mjs
  tools_agent_service_providers_litellm_mjs --> tools_agent_service_providers_decision_meta_mjs
  tools_agent_service_providers_openrouter_decisions_mjs --> tools_agent_service_env_mjs
  tools_agent_service_providers_openrouter_decisions_mjs --> tools_agent_service_providers_laya_mjs
  tools_agent_service_providers_openrouter_decisions_mjs --> tools_agent_service_providers_decision_meta_mjs
  tools_agent_service_server_mjs --> tools_agent_service_providers_index_mjs
  tools_agent_service_server_mjs --> tools_agent_service_customization_generator_mjs
  tools_agent_service_server_mjs --> tools_agent_service_encounter_suggestion_mjs
  tools_agent_service_server_mjs --> tools_agent_service_candidate_generator_mjs
  tools_agent_service_server_mjs --> tools_agent_service_env_mjs
  tools_agent_service_server_mjs --> tools_agent_service_request_log_mjs
  tools_agent_service_tier_selection_mjs --> tools_agent_service_env_mjs
  tools_agent_service_validate_decision_model_mjs --> tools_agent_service_providers_litellm_mjs
  tools_agent_service_validate_decision_model_mjs --> tools_agent_service_providers_index_mjs
  tools_agent_service_validate_decision_model_mjs --> tools_agent_service_env_mjs
```
<!-- generated:architecture-graph:end -->

```



```








Notably, `tools/agent-service/*` never imports anything from `scripts/`,
and `scripts/agent-service-client.mjs` never imports anything from
`tools/agent-service/*` either — the two only ever talk over HTTP
(`fetch()` against the service's `/v1/*` routes), never by sharing code.
This is the reverse of the old relay-based direction: previously an
external `tools/agent-loop/*` process reached *into* a live Foundry world
via the `foundry-rest` relay; now Foundry's own client-side code reaches
*out* to the self-hosted service it configures via the `agentServiceUrl`/
`agentServiceApiKey` module settings.

### Three intentional circular imports

`dungeon-follow.mjs` ⟷ `dungeon-remote.mjs`, `scripts/ui/dungeon-app.mjs`
⟷ `dungeon-remote.mjs`, and (#95) `dungeon-stairs.mjs` ⟷ `scripts/ui/dungeon-app.mjs`
all import each other (`dungeon-stairs.mjs` needs `startDungeonRun`;
`dungeon-app.mjs` calls its `addLevelStairs`; `dungeon-remote.mjs` relays
`useStairs`). This is deliberate, not a
mistake: `dungeon-remote.mjs`'s relay needs to call back into the actual
action functions it dispatches to (`dungeon-app.mjs`'s room-resolution
handlers, `dungeon-follow.mjs`'s `runFollowMoveNow`), while those same
files need `dungeon-remote.mjs`'s `requestDungeonAction` to ask a
GM-privileged client to run one of those actions on their behalf. All
three work correctly under this codebase's ESM/Vitest setup because all
circular usage happens inside function bodies, never at module-evaluation
time.

#1613 adds a fourth, of the same kind: `npc-ability-parse.mjs` -> `npc-ability-overrides.mjs` -> `npc-save-overrides-table.mjs` -> `npc-prose-table.mjs` -> `npc-self-parse.mjs` -> `npc-ability-parse.mjs` (the table hashes item text with `npc-prose-table.mjs`'s `descriptionHash`). It is safe for the same reason; the one module-evaluation use that broke it, `npc-self-parse.mjs`'s `new Set(KNOWN_CONDITION_SLUGS)`, is now built on first use, and every module in the cycle loads first without error.

## Known console warnings

- **"V1 Application framework is deprecated"** on a human check dialog is pf2e 8.7.2's own: `CheckModifiersDialog` is a `foundry.appv1.api.Application` opened by `Check.roll`, so it appears whenever a roll is not skipped (Shift skips the dialog). This module is the #1034 pass-through frame (`check-roll-intercept.mjs`) and adds no V1 class; `tests/no-v1-application.test.mjs` fails if any file under `scripts/` ever extends or constructs `Application`, `FormApplication` or `Dialog` or touches `foundry.appv1` (#2350). Foundry removes V1 support in version 16, when pf2e must have moved its dialog; nothing here is suppressed or patched.

## Keeping this current

Run the `update-architecture-docs` skill (`.claude/skills/update-architecture-docs/`)
as part of the same per-merge discipline this repo's `CLAUDE.md` already
requires for the `module.json` version bump: whoever merges a code change
bumps the version *and* refreshes this doc, in the same pass (a refresh of
this doc alone, with no code change, is docs-only and does not bump). The skill regenerates
the dependency graph above mechanically (`tools/generate-architecture-graph.mjs`)
and prompts a check of whether the subsystem groupings and prose still
describe reality — the script only catches graph drift, not prose drift.

### Generated docs are rebuilt on `main` (#2806)

`docs/dungeon-combat-clusters.md` (whole file) and the graph block above are
generated, and two PRs that both rewired imports used to conflict on them. Now:

- **`generated-docs.yml`** runs `tools/regenerate-docs.mjs` after every push to
  `main` and pushes one docs-only `chore(docs): regenerate generated docs`
  commit (bot author, nothing when nothing changed, a push of its own commit does
  nothing). It needs the `RELEASE_TOKEN` secret and skips with a notice without it.
  Each such commit starts the full `test` run on `main` like any push.
- **The PR check** (`tools/check-generated-regions.mjs`, a step of `test.yml`)
  fails a PR that edits the clusters file or a line between the markers. Prose
  outside the markers stays editable.
- **The nightly run** of `test.yml` runs both `--check` commands, so a doc that
  fell behind `main` is named before the suite.
- **`stuck-automerge.yml`** runs every 15 minutes (`tools/stuck-automerge.mjs`):
  an open PR with auto-merge armed and merge state `DIRTY` gets the `needs-rebase`
  label and a comment, and a second comment 30 minutes later; it loses the label
  once it is no longer `DIRTY`.

A PR therefore refreshes only the prose of this document and the `GROUPS` list of
`tools/generate-architecture-graph.mjs` when a new file needs a group; `main`'s
generated files lag one merge until the workflow's commit lands. #4373 adds terrain art: `terrain-art.mjs` (a pure leaf that imports nothing; imported by `terrain-art-hooks.mjs` and `module.mjs`) maps a terrain Region's behaviours to an art key and builds Drawing data, one Drawing per Region shape, a tile pattern when the manifest `assets/terrain/manifest.json` has the tile and a solid fill otherwise; `terrain-art-hooks.mjs` (imports `terrain-art.mjs` only) keeps those Drawings in step with the Regions through `createRegion`/`updateRegion`/`deleteRegion`/`canvasReady` hooks on the active GM client, so none of the three Region builders changes (`room-terrain-regions.mjs` and `encounter-maps.mjs` only export their colour tables, which `tests/terrain-art.test.mjs` compares with the leaf), and `module.mjs` registers the world setting at `init`, the hooks at `ready` and a legend scene tool; `tools/generate-terrain-art.mjs` (imports `tools/image-fallback.mjs` and `terrain-art.mjs`; not imported by the module) makes the tiles through OpenRouter, dry-run unless `--go`.
