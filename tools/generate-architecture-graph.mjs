#!/usr/bin/env node
/**
 * Regenerates the Mermaid dependency diagram embedded in
 * docs/architecture.md (#69) — walks scripts/ and tools/agent-service/ for
 * .mjs files, parses each file's own relative `import ... from "./x.mjs"`
 * statements, and emits a `graph LR` grouped into subgraph clusters by
 * subsystem. Bare-specifier imports (npm packages like `zod`,
 * `@modelcontextprotocol/sdk`) are ignored — this is an internal
 * module-to-module graph, not a full dependency tree.
 *
 * The subsystem groupings below are hand-maintained, not derived — a file
 * that doesn't fit any of them falls into "Other" so it still shows up
 * (nothing is silently dropped), which is the signal to update this table
 * the next time `.claude/skills/update-architecture-docs` runs.
 *
 * Run: node tools/generate-architecture-graph.mjs (also `npm run
 * architecture:graph`) — prints the Mermaid block to stdout. #2806: `--write`
 * replaces the block between the generated markers of docs/architecture.md and
 * `--check` exits 1 when it is stale; CI's generated-docs workflow runs `--write`
 * after every merge, so a PR never pastes the block.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { readFileSync as readText, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ARCH_START, ARCH_END, extractBlock, replaceBlock } from "./lib/generated-docs.mjs";

const ROOT = dirname(fileURLToPath(new URL(".", import.meta.url).href)).replace(
  /\/tools$/,
  "",
);

function walk(dir) {
  let out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out = out.concat(walk(full));
    else if (entry.endsWith(".mjs")) out.push(full);
  }
  return out;
}

const IMPORT_RE = /import\s+(?:[\s\S]*?)\s+from\s+["']([^"']+)["']/g;

function relativeImports(file, root = ROOT) {
  const content = readFileSync(file, "utf8");
  const specs = [];
  let m;
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(content))) {
    if (m[1].startsWith(".")) specs.push(m[1]);
  }
  return specs.map((spec) => relative(root, join(dirname(file), spec)));
}

// Subsystem groupings (#69's own scope) — order matters: first match wins,
// so more specific groups (agent-service) are listed before the broad
// mechanics-pairs bucket that would otherwise also claim them.
const GROUPS = [
  {
    name: "Hosted agent service (combat AI + flavor customization)",
    match: (p) =>
      p.startsWith("tools/agent-service/") ||
      [
        "scripts/agent-service-client.mjs",
        "scripts/agent-model-status.mjs",
        "scripts/dungeon-customization-fulfillment.mjs",
        "scripts/journal-encounter.mjs", // #1719
        "scripts/journal-encounter-block.mjs", // #1733
        "scripts/journal-encounter-forces.mjs", // #2406, #2407
        "scripts/journal-suggestion-map.mjs", // #1733
      ].includes(p),
  },
  {
    name: "GM-less relay & permissions",
    match: (p) =>
      [
        "scripts/dungeon-remote.mjs",
        "scripts/dungeon-permissions.mjs",
        "scripts/player-choice.mjs",
        "scripts/dialog-deadline.mjs", // #4376
        "scripts/roll-for-actor.mjs",
        "scripts/roll-statistic-for-actor.mjs", // #2863
        "scripts/flat-check-probe.mjs", // #2863
        "scripts/flag-write.mjs", // #2137
        "scripts/start-combat-entry.mjs", // #3040
        "scripts/choice-prompts.mjs",
        "scripts/agent-seat.mjs",
      ].includes(p),
  },
  {
    name: "Party-follow",
    match: (p) =>
      [
        "scripts/dungeon-follow.mjs",
        "scripts/dungeon-follow-mechanics.mjs",
        "scripts/token-walk.mjs",
      ].includes(p),
  },
  {
    name: "Combat automation (in-module heuristic)",
    match: (p) =>
      [
        "scripts/dungeon-combat.mjs",
        "scripts/stealth-detection.mjs",
        "scripts/player-initiative.mjs",
        "scripts/player-initiative-hooks.mjs",
        "scripts/combat-rewards.mjs",
        "scripts/scratch-rewards.mjs", // #3076
        "scripts/scratch-dungeon.mjs", // #4177
        "scripts/forced-decisions.mjs", // #4188
        "scripts/trap-placement-order.mjs", // #4193
        "scripts/fixture-items.mjs", // #4191
        "scripts/scratch-held-turn.mjs", // #4192
        "scripts/scratch-force-trap.mjs", // #4177
        "scripts/scratch-hold-ai.mjs", // #3082
        "scripts/scratch-hazard-turn.mjs", // #3458
        "scripts/scratch-heuristic-turn.mjs", // #4284
        "scripts/scratch-run-candidate.mjs", // #4306
        "scripts/scratch-turn-handlers.mjs", // #4417
        "scripts/scratch-kineticist.mjs", // #4420
        "scripts/scratch-class-builder.mjs", // #4473
        "scripts/scratch-magus.mjs", // #4473
        "scripts/scratch-gunslinger.mjs", // #4474
        "scripts/scratch-forced-route.mjs", // #4459
        "scripts/scratch-forced-route-api.mjs", // #4459
        "scripts/scratch-terrain-art-api.mjs", // #4373
        "scripts/scratch-burst-center.mjs", // #4483
        "scripts/scratch-burst-centers.mjs", // #4483
        "scripts/scratch-area-placements.mjs", // #4483
        "scripts/scratch-disable-hazard.mjs", // #4316
        "scripts/vocabulary-caps.mjs", // #3082
        "scripts/combat-primitives.mjs",
        "scripts/combat-leaves.mjs",
        "scripts/combat-leaves-2.mjs",
        "scripts/combat-leaves-3.mjs",
        "scripts/combat-leaves-4.mjs",
        "scripts/combat-seams.mjs", // #2728
        "scripts/combat-state.mjs", // #2728
        "scripts/combat-base-reactions.mjs", // #2728 PR 3
        "scripts/combatant-leave.mjs", // #4319
        "scripts/hook-chains.mjs", // #4370
        "scripts/pf2e-turn-events.mjs", // #4370
        "scripts/combat-ability-reactions.mjs", // #2728 PR 4
        "scripts/combat-spell-executors.mjs", // #2728 PR 5
        "scripts/combat-strike-reactions.mjs", // #2728 PR 6
        "scripts/combat-death-and-movement.mjs", // #2728 PR 7
        "scripts/combat-strike-executors.mjs", // #2728 PR 8
        "scripts/combat-npc-abilities.mjs", // #2728 PR 9
        "scripts/combat-self-and-casts.mjs", // #2728 PR 10
        "scripts/combat-agent-turn.mjs", // #2728 PR 11
        "scripts/combat-agent-loop.mjs", // #2728 PR 12
        "scripts/agent-candidates.mjs",
        "scripts/stride-refusal.mjs", // #3710
        "scripts/immobilized-candidates.mjs", // #3828
        "scripts/breath-multi-damage.mjs",
        "scripts/setup-timing.mjs",
        "scripts/agent-action-display.mjs",
        "scripts/maneuver-feat-modifiers.mjs",
        "scripts/npc-ability-parse.mjs",
        "scripts/npc-ability-overrides.mjs",
        "scripts/npc-save-overrides-table.mjs",
        "scripts/npc-coupled-conditions.mjs",
        "scripts/npc-aura-linked-abilities.mjs",
        "scripts/area-move.mjs",
        "scripts/npc-area-move-abilities.mjs",
        "scripts/aura-linked-save.mjs",
        "scripts/npc-aura-save.mjs",
        "scripts/npc-aura-enter.mjs", // #2545
        "scripts/npc-aura-enter-hooks.mjs", // #2545
        "scripts/aura-heal.mjs", // #3815
        "scripts/npc-sustained-abilities.mjs",
        "scripts/sustained-effects.mjs",
        "scripts/sustained-effects-dialog.mjs",
        "scripts/liquid-items.mjs",
        "scripts/item-destruction-dialog.mjs",
        "scripts/npc-save-outcome-parse.mjs",
        "scripts/npc-random-table.mjs",
        "scripts/npc-spell-outcome.mjs", // #1105
        "scripts/text-hash.mjs", // #1105
        "scripts/condition-uuid.mjs", // #1105
        "scripts/spell-uuid.mjs", // #2268
        "scripts/save-outcome-effects.mjs",
        "scripts/save-outcome-hooks.mjs",
        "scripts/immunity-effect.mjs",
        "scripts/npc-ability-immunity-record.mjs", // #1817
        "scripts/unveil-secret.mjs",
        "scripts/flash-web.mjs", // #1663
        "scripts/steal-breath.mjs", // #1664
        "scripts/breath-math.mjs",
        "scripts/breath-hooks.mjs",
        "scripts/submerged-regions.mjs",
        "scripts/curse.mjs",
        "scripts/curse-panel.mjs",
        "scripts/afflictions.mjs",
        "scripts/affliction-halt.mjs", // #3562
        "scripts/affliction-clock.mjs", // #3562
        "scripts/strike-exposure-rider.mjs", // #3665
        "scripts/npc-move-parse.mjs",
        "scripts/npc-move-trailing.mjs",
        "scripts/npc-move-strike-route.mjs",
        "scripts/move-save-route.mjs",
        "scripts/npc-trample.mjs",
        "scripts/npc-carry.mjs",
        "scripts/npc-carry-rider.mjs",
        "scripts/npc-swallow.mjs",
        "scripts/npc-fire-abilities.mjs",
        "scripts/npc-corpse-table.mjs",
        "scripts/npc-corpse-heal-effect.mjs", // #3041
        "scripts/surgical-wound.mjs",
        "scripts/npc-strike-shapes.mjs",
        "scripts/npc-spell-riders.mjs",
        "scripts/npc-dispel.mjs",
        "scripts/npc-innate-cast.mjs",
        "scripts/equipment-damage.mjs",
        "scripts/strike-equipment-riders.mjs",
        "scripts/rust-ability.mjs",
        "scripts/iwr-adjustments.mjs",
        "scripts/metal-items.mjs",
        "scripts/weapon-material.mjs",
        "scripts/npc-self-parse.mjs",
        "scripts/ability-memory.mjs",
        "scripts/undying-myth.mjs",
        "scripts/creature-events.mjs",
        "scripts/damage-taken-record.mjs",
        "scripts/damage-types-taken.mjs",
        "scripts/battle-form.mjs",
        "scripts/damage-delta.mjs",
        "scripts/hazard-turn.mjs",
        "scripts/hazard-hp.mjs", // #4228
        "scripts/hazard-area.mjs",
        "scripts/hazard-parts.mjs", // #3451
        "scripts/hazard-part-state.mjs", // #3581
        "scripts/hazard-part-placement.mjs", // #3688
        "scripts/hazard-part-hud.mjs", // #3689
        "scripts/hazard-routine-save.mjs",
        "scripts/hazard-move.mjs",
        "scripts/hazard-routine-move.mjs",
        "scripts/hazard-room-state.mjs",
        "scripts/hazard-routine-room.mjs",
        "scripts/hazard-cast.mjs",
        "scripts/hazard-routine-cast.mjs",
        "scripts/spell-degree-cast.mjs", // #3685
        "scripts/cast-debuff-degree-route.mjs", // #3900
        "scripts/spell-never-offered.mjs", // #3924
        "scripts/battle-form-spells.mjs", // #3958
        "scripts/command-companion.mjs", // #4113
        "scripts/defend-our-union.mjs", // #4089
        "scripts/damage-reduction-allocation.mjs", // #4159
        "scripts/npc-battle-form.mjs", // #4013
        "scripts/hazard-turn-runtime.mjs",
        "scripts/hazard-action-trigger.mjs",
        "scripts/hazard-trigger-diagnosis.mjs", // #3708
        "scripts/hazard-flood-exposure.mjs",
        "scripts/hazard-flag-hints.mjs", // #3678
        "scripts/hazard-channels-button.mjs", // #3757
        "scripts/hazard-sheet-hint.mjs", // #3759
        "scripts/hazard-reset.mjs", // #3452
        "scripts/hazard-damage-seam.mjs", // #3452
        "scripts/hazard-immunity.mjs", // #3682
        "scripts/hazard-activity.mjs", // #3683
        "scripts/forced-actions.mjs",
        "scripts/npc-event-history.mjs",
        "scripts/npc-event-history-apply.mjs",
        "scripts/npc-trigger-abilities.mjs",
        "scripts/npc-own-event.mjs",
        "scripts/turn-start-feat-trigger.mjs",
        "scripts/npc-own-state.mjs",
        "scripts/npc-own-state-apply.mjs",
        "scripts/npc-heal-records.mjs",
        "scripts/npc-nearby-creature.mjs",
        "scripts/npc-nearby-creature-apply.mjs",
        "scripts/npc-choose-one.mjs",
        "scripts/npc-regeneration.mjs",
        "scripts/npc-spell-weapon-riders.mjs",
        "scripts/npc-drain.mjs",
        "scripts/npc-drain-apply.mjs",
        "scripts/npc-helpless-target.mjs", // #2944
        "scripts/willing-signal.mjs", // #3244
        "scripts/npc-grab-save.mjs",
        "scripts/npc-grab-save-apply.mjs",
        "scripts/npc-blood-drain-apply.mjs", // #2367
        "scripts/until-healed.mjs", // #2367
        "scripts/blood-engorged.mjs", // #2746
        "scripts/drain-decay.mjs", // #2746
        "scripts/npc-condition-expiry.mjs", // #2727
        "scripts/natural-invisibility.mjs", // #2874
        "scripts/drain-blood-riders.mjs", // #2746
        "scripts/suspend-soul.mjs", // #2766
        "scripts/brand-of-impenitent.mjs", // #2766
        "scripts/npc-gnaw.mjs", // #2730
        "scripts/npc-gnaw-apply.mjs", // #2730
        "scripts/npc-held-heal.mjs", // #3041
        "scripts/npc-held-heal-apply.mjs", // #3041
        "scripts/bore-into-brain.mjs", // #2764
        "scripts/siphon-mind.mjs", // #3377
        "scripts/tissue-siphon.mjs", // #3377
        "scripts/persistent-now.mjs", // #3600
        "scripts/persistent-siphon.mjs", // #3600
        "scripts/willing-card-abilities.mjs", // #3377
        "scripts/forced-move-single.mjs", // #3671
        "scripts/curse-common.mjs", // #2763
        "scripts/curse-abilities.mjs", // #2763
        "scripts/death-curse.mjs", // #2763
        "scripts/wasting-curse.mjs", // #2763
        "scripts/cursed-healing.mjs", // #2763
        "scripts/heal-args.mjs", // #3228, #3277
        "scripts/curse-passives.mjs", // #2763
        "scripts/opkherab-grab.mjs", // #2763
        "scripts/curse-hooks.mjs", // #2763
        "scripts/curse-rest-relay.mjs", // #3229
        "scripts/hp-tier-effect.mjs", // #2730
        "scripts/attach-record.mjs", // #2738
        "scripts/npc-attach.mjs", // #2738
        "scripts/attach-rider.mjs", // #2738
        "scripts/escape-grab.mjs", // #2968
        "scripts/clear-flag.mjs", // #3517
        "scripts/escape-crit-fail-reaction.mjs", // #3505
        "scripts/troop-effect-verdicts.mjs", // #3489
        "scripts/escape-block.mjs", // #2968
        "scripts/escape-map.mjs", // #3161
        "scripts/unarmed-escape.mjs", // #2968
        "scripts/quickened-minute.mjs", // #2739
        "scripts/restricted-quickened-merge.mjs", // #2960
        "scripts/last-strike-followups.mjs", // #2792, #2794, #2795
        "scripts/blood-target.mjs", // #2368
        "scripts/effect-trait-immunity.mjs", // #3122
        "scripts/npc-drain-variants.mjs", // #2369
        "scripts/npc-drain-variants-apply.mjs", // #2369
        "scripts/drain-blood-rider.mjs", // #2369
        "scripts/strike-target-riders.mjs", // #2790
        "scripts/grab-limb-holds.mjs", // #1917
        "scripts/while-grabbed.mjs", // #2371
        "scripts/smothering-grasp.mjs", // #2371
        "scripts/smothering-grasp-live.mjs", // #2371
        "scripts/mortal-reflection.mjs", // #2372
        "scripts/mortal-reflection-live.mjs", // #2372
        "scripts/npc-glide.mjs", // #2316
        "scripts/npc-two-strike.mjs", // #2272
        "scripts/unleash-psyche.mjs", // #2845
        "scripts/cloak-of-high-tide.mjs", // #3729
        "scripts/word-of-advice.mjs", // #2831
        "scripts/consume-soul.mjs", // #2832
        "scripts/infested-shadow.mjs", // #3743
        "scripts/ally-reaction-grants.mjs", // #1949
        "scripts/offer-trace.mjs", // #3735
        "scripts/forced-strike.mjs", // #2835
        "scripts/combat-scoped-effect.mjs", // #2878
        "scripts/npc-ongoing-effects.mjs", // #2381
        "scripts/npc-ongoing-execute.mjs", // #2381
        "scripts/npc-ended-by.mjs", // #2382
        "scripts/npc-ended-by-execute.mjs", // #2382
        "scripts/ended-by-gm-card.mjs", // #2382
        "scripts/ongoing-schedule.mjs", // #2381
        "scripts/sound-mimicry.mjs", // #2765
        "scripts/sound-mimicry-controls.mjs", // #3294
        "scripts/fascinated-ends.mjs", // #3297
        "scripts/false-foe.mjs", // #2765
        "scripts/npc-area-degree.mjs", // #2846
        "scripts/npc-area-degree-execute.mjs", // #2846
        "scripts/npc-basic-burst.mjs", // #3481
        "scripts/npc-basic-burst-execute.mjs", // #3481
        "scripts/burst-riders.mjs", // #3649
        "scripts/burst-frequency.mjs", // #3653
        "scripts/hp-loss.mjs", // #3797
        "scripts/change-characters-logic.mjs", // #2130
        "scripts/change-characters.mjs", // #2130
        "scripts/npc-two-strike-save.mjs", // #2379
        "scripts/npc-strike-save.mjs", // #2379
        "scripts/npc-strike-save-execute.mjs", // #2379
        "scripts/hat-toss.mjs", // #2758
        "scripts/isolating-lash.mjs", // #2758
        "scripts/shadow-chain.mjs", // #2758
        "scripts/shadow-chain-runtime.mjs", // #2758
        "scripts/controlled-creature.mjs", // #2965
        "scripts/controlled-creature-turn.mjs", // #2965
        "scripts/npc-move-save.mjs", // #2380
        "scripts/npc-move-save-execute.mjs", // #2380
        "scripts/npc-optional-end-strike.mjs", // #2809
        "scripts/npc-powerful-dive.mjs", // #2397
        "scripts/npc-powerful-dive-execute.mjs", // #2397
        "scripts/flyer-takeoff.mjs", // #2917
        "scripts/flyer-fall.mjs", // #3256
        "scripts/npc-ability-gates.mjs", // #2970
        "scripts/explain-death-reactions.mjs", // #4514
        "scripts/npc-own-offer-families.mjs", // #4520
        "scripts/npc-degree-effect-item.mjs", // #2449
        "scripts/npc-flames-gates.mjs", // #2346
        "scripts/demoralize-on-hit.mjs", // #2691
        "scripts/exit-stage.mjs", // #2458
        "scripts/exit-stage-core.mjs", // #2458
        "scripts/blindheim-light.mjs", // #2271
        "scripts/spotlight-designation.mjs", // #2271
        "scripts/npc-cost-scaled-area-save.mjs",
        "scripts/mandible-frenzy.mjs",
        "scripts/cost-scaled-push.mjs", // #3840
        "scripts/mandible-frenzy-record.mjs",
        "scripts/swarming-bites.mjs", // #2799
        "scripts/area-damage-option.mjs", // #3385
        "scripts/area-effect-option.mjs", // #4005
        "scripts/damage-link-options.mjs", // #3636
        "scripts/pleroma-spheres.mjs", // #2981
        "scripts/npc-army-grab-table.mjs", // #2229
        "scripts/giant-ant-army.mjs",
        "scripts/smoke-cone.mjs", // #2418
        "scripts/smoke-cone-execute.mjs", // #2418
        "scripts/wall-of-fire.mjs", // #1991
        "scripts/wall-of-fire-execute.mjs", // #1991
        "scripts/npc-ally-area-table.mjs",
        "scripts/npc-ally-area-apply.mjs",
        "scripts/npc-marked-target.mjs",
        "scripts/npc-marked-target-apply.mjs",
        "scripts/first-attack-toggle.mjs",
        "scripts/npc-check-abilities.mjs",
        "scripts/npc-check-self.mjs", // #3215
        "scripts/npc-check-recall.mjs", // #3266
        "scripts/npc-step.mjs", // #3267
        "scripts/npc-check-marks.mjs", // #3268
        "scripts/npc-fungal-possession.mjs",
        "scripts/npc-ally-single-table.mjs",
        "scripts/bond.mjs",
        "scripts/bond-lifecycle.mjs", // #2011
        "scripts/hash-gate-miss.mjs", // #4163
        "scripts/share-life.mjs", // #2359
        "scripts/share-life-seam.mjs", // #2827
        "scripts/guardian-defenses.mjs", // #2360
        "scripts/guardian-pairing.mjs", // #2012
        "scripts/generated-form-flags.mjs", // #2181
        "scripts/troop-defence.mjs", // #2270
        "scripts/troop-defence-hooks.mjs", // #2270
        "scripts/inline-dc-bonus.mjs", // #2270
        "scripts/npc-gated-self.mjs",
        "scripts/npc-gated-self-apply.mjs",
        "scripts/npc-cast-with-ability.mjs",
        "scripts/npc-cast-with-ability-apply.mjs",
        "scripts/npc-cast-with-ability-runtime.mjs",
        "scripts/npc-ally-heal-parse.mjs",
        "scripts/npc-hear-command-parse.mjs",
        "scripts/hear-and-understand.mjs",
        "scripts/npc-check-heal.mjs",
        "scripts/npc-area-heal.mjs",
        "scripts/npc-brain-collect.mjs",
        "scripts/npc-corpse-targeting-parse.mjs",
        "scripts/npc-dying-abilities.mjs",
        "scripts/pack-links.mjs", // #2819
        "scripts/soul-confirm.mjs",
        "scripts/combatant-transform.mjs",
        "scripts/corpses.mjs",
        "scripts/pending-damagers.mjs", // #2302
        "scripts/inhabit-body.mjs",
        "scripts/unsettling-movement.mjs",
        "scripts/unsettling-movement-hooks.mjs",
        "scripts/npc-timed-self-state.mjs",
        "scripts/timed-setup-flags.mjs",
        "scripts/npc-suspended-effects.mjs",
        "scripts/npc-rage.mjs",
        "scripts/npc-rage-execute.mjs",
        "scripts/timed-fatigued.mjs",
        "scripts/rage-rounds.mjs", // #3318
        "scripts/furious-finish-steps.mjs", // #3318
        "scripts/trigger-timed-self-effects.mjs", // #3319
        "scripts/trigger-timed-live.mjs", // #3319
        "scripts/guided-hazard-save.mjs", // #4112
        "scripts/rage-temp-lockout.mjs", // #2834
        "scripts/pc-corpses.mjs",
        "scripts/corpse-cleanup.mjs",
        "scripts/corpselight.mjs",
        "scripts/corpselight-hooks.mjs",
        "scripts/mist-escape.mjs",
        "scripts/mist-escape-runtime.mjs",
        "scripts/icy-protection.mjs",
        "scripts/loot-to-stash.mjs",
        "scripts/npc-summon-parse.mjs",
        "scripts/npc-summon.mjs",
        "scripts/npc-summon-vocabulary.mjs",
        "scripts/summon-derive.mjs",
        "scripts/mount.mjs",
        "scripts/united-companions.mjs", // #3985
        "scripts/united-companion-hud.mjs", // #3985
        "scripts/condition-timers.mjs",
        "scripts/npc-prose-table.mjs",
        "scripts/npc-prose-toggle.mjs",
        "scripts/npc-prose-abilities.mjs",
        "scripts/npc-prose-execute.mjs",
        "scripts/npc-prose-allies.mjs", // #3094
        "scripts/stolen-items.mjs",
        "scripts/arcane-consumption-item.mjs", // #2334
        "scripts/mundane-item-restore.mjs", // #2334
        "scripts/light-of-avarice.mjs", // #2353
        "scripts/light-of-avarice-cast.mjs", // #2353
        "scripts/light-of-avarice-conditions.mjs", // #2353
        "scripts/light-of-avarice-retch.mjs", // #2353
        "scripts/go-dark-reveal.mjs",
        "scripts/cat-fall.mjs", // #2592
        "scripts/carry-landing.mjs", // #2220
        "scripts/form-state.mjs",
        "scripts/form-strikes.mjs",
        "scripts/fire-sources.mjs",
        "scripts/spells-in-play.mjs", // #2346
        "scripts/spells-in-play-turn.mjs", // #2346
        "scripts/spell-region.mjs", // #2115
        "scripts/aura-source.mjs",
        "scripts/prose-zones.mjs",
        "scripts/terrain.mjs",
        "scripts/rock-earth-terrain.mjs",
        "scripts/terrain-modes.mjs",
        "scripts/water-walking.mjs", // #3258
        "scripts/mount-sink.mjs", // #3471
        "scripts/lava-surface.mjs", // #3472
        "scripts/fly-speed.mjs", // #3696
        "scripts/timed-hook-trace.mjs", // #3696
        "scripts/mount-fall.mjs", // #3614
        "scripts/mount-land.mjs", // #3643
        "scripts/terrain-balance.mjs",
        "scripts/terrain-region-behavior.mjs",
        "scripts/terrain-art.mjs", // #4373
        "scripts/terrain-art-hooks.mjs", // #4373
        "scripts/trigger-rune.mjs",
        "scripts/trigger-region-behavior.mjs",
        "scripts/zone-effect-region-behavior.mjs",
        "scripts/scene-marker.mjs",
        "scripts/scene-marker-region-behavior.mjs",
        "scripts/self-effect-denylist.mjs",
        "scripts/self-effect-summary.mjs",
        "scripts/feat-effect-choices.mjs",
        "scripts/choice-resolvers.mjs",
        "scripts/hidden-choice-log.mjs", // #3147
        "scripts/targeted-feat-actions.mjs",
        "scripts/strategic-assessment.mjs",
        "scripts/marked-target-requirements.mjs",
        "scripts/marked-toggle-effects.mjs",
        "scripts/feat-requirement-predicates.mjs",
        "scripts/agent-feature-state.mjs",
        "scripts/spellstrike.mjs",
        "scripts/maelstrom-flow.mjs",
        "scripts/sustaining-steel.mjs",
        "scripts/dispelling-spellstrike.mjs",
        "scripts/heuristic-spellstrike.mjs",
        "scripts/arcane-shroud.mjs",
        "scripts/meteoric-spellstrike.mjs",
        "scripts/arcane-cascade-type.mjs",
        "scripts/parry-bonus.mjs", // #3320
        "scripts/multi-pick-choices.mjs", // #3334
        "scripts/cast-derived-choices.mjs", // #3337
        "scripts/firearm-state.mjs",
        "scripts/feat-action-shapes.mjs",
        "scripts/feat-action-overrides.mjs",
        "scripts/feat-action-sequences.mjs",
        "scripts/sequence-strike-fields.mjs", // #3163
        "scripts/feint-off-guard-effect.mjs",
        "scripts/cover-fire.mjs",
        "scripts/effect-start-stamp.mjs", // #1762
        "scripts/leap-move.mjs",
        "scripts/imprison-turn.mjs",
        "scripts/feat-action-allowlist.mjs",
        "scripts/mythic-points.mjs",
        "scripts/kinetic-requires.mjs",
        "scripts/kinetic-state.mjs",
        "scripts/clear-as-air.mjs", // #2167
        "scripts/clear-as-air-feat.mjs", // #2167
        "scripts/kinetic-overflow.mjs", // #2915
        "scripts/kinetic-aura-unlock.mjs", // #2915
        "scripts/impulse-sustain.mjs", // #2490
        "scripts/impulse-sustain-deps.mjs", // #2490
        "scripts/fresh-produce.mjs", // #2170
        "scripts/fresh-produce-feat.mjs", // #2170
        "scripts/elemental-blast.mjs", // #2494
        "scripts/blast-reactions.mjs", // #2919
        "scripts/blast-attack-parity.mjs", // #3011
        "scripts/two-element-infusion.mjs", // #2169
        "scripts/two-element-blast.mjs", // #2169
        "scripts/conflagration-walk.mjs", // #2168
        "scripts/conflagration-walk-feat.mjs", // #2168
        "scripts/spellshape-pending.mjs",
        "scripts/spellshape-state.mjs",
        "scripts/spellshape-extra-targets.mjs", // #2162
        "scripts/chaotic-spell.mjs", // #2163
        "scripts/energy-ablation.mjs", // #4038
        "scripts/antagonize.mjs",
        "scripts/remorseless-lash.mjs",
        "scripts/remorseless-lash-hooks.mjs",
        "scripts/panic-the-dead.mjs",
        "scripts/panic-the-dead-hooks.mjs",
        "scripts/combatant-flag-guard.mjs",
        "scripts/safe-register.mjs",
        "scripts/combatant-write-relay.mjs",
        "scripts/defensive-advance-logic.mjs",
        "scripts/strike-damage.mjs",
        "scripts/strike-damage-dealt.mjs", // #3058
        "scripts/defensive-advance.mjs",
        "scripts/devoted-guardian.mjs", // #2586
        "scripts/token-destination.mjs", // #2586
        "scripts/shield-wall.mjs", // #3983
        "scripts/barrier-shield.mjs", // #3984
        "scripts/shield-cantrip.mjs", // #4026
        "scripts/take-cover-level.mjs", // #3339
        "scripts/take-cover.mjs", // #3339
        "scripts/take-cover-watch.mjs", // #3339
        "scripts/battle-medicine.mjs", // #2588
        "scripts/no-cause-for-alarm.mjs", // #2589
        "scripts/fated-duel.mjs", // #2175
        "scripts/fated-duel-feat.mjs", // #2175
        "scripts/fated-duel-guards.mjs", // #2175
        "scripts/fated-duel-hooks.mjs", // #2175
        "scripts/monster-hunter.mjs", // #2593
        "scripts/marshal-stance-riders.mjs", // #3326
        "scripts/inventive-offensive.mjs", // #3360
        "scripts/ally-event-targets.mjs", // #3356
        "scripts/extra-reaction.mjs", // #3609
        "scripts/incoming-attack-lifecycle.mjs", // #3599
        "scripts/ally-move-reactions.mjs", // #3626
        "scripts/damage-wrapper-state.mjs", // #3329
        "scripts/combat-condition-reads.mjs", // #3602
        "scripts/tumble-through.mjs", // #3610
        "scripts/module-off-guard-effect.mjs", // #3627
        "scripts/effect-next-roll-patches.mjs", // #3356
        "scripts/vicious-swing-logic.mjs",
        "scripts/vicious-swing.mjs",
        "scripts/flurry-of-blows-logic.mjs",
        "scripts/flurry-of-blows.mjs",
        "scripts/mountain-stance.mjs",
        "scripts/stance-guard.mjs",
        "scripts/stance-requirement-watch.mjs", // #3129
        "scripts/stance-requirements.mjs",
        "scripts/unified-stance.mjs", // #4015
        "scripts/triangle-shot-logic.mjs",
        "scripts/triangle-shot.mjs",
        "scripts/combat-three-ranged-strikes.mjs",
        "scripts/combat-glide.mjs", // #2316
        "scripts/rocketing-strafe-pistol.mjs", // #2317
        "scripts/treasure-dive.mjs", // #2217
        "scripts/stat-block-firearm.mjs", // #2744
        "scripts/instant-backup.mjs", // #2290
        "scripts/player-misfire-button.mjs", // #2734
        "scripts/gunslinger-ally-reactions.mjs", // #2288
        "scripts/gunslinger-shot-feats.mjs", // #2285
        "scripts/penetrating-fire.mjs", // #2283
        "scripts/paired-shots.mjs", // #2276
        "scripts/reposition-bonus-strides.mjs", // #2159
        "scripts/called-shot.mjs", // #2281
        "scripts/siegebreaker.mjs", // #2284
        "scripts/trick-shot.mjs", // #2251
        "scripts/ostentatious-reload.mjs", // #2277
        "scripts/reload-composition-feats.mjs", // #3164
        "scripts/spellstrike-recharge-feats.mjs", // #3165
        "scripts/sacred-defense.mjs", // #3338
        "scripts/diabolic-impalement.mjs", // #2213
        "scripts/dropped-weapon.mjs", // #2277
        "scripts/stunning-blows.mjs",
        "scripts/npc-reactions.mjs",
        "scripts/triggering-damage-type.mjs", // #3336
        "scripts/toss-move.mjs",
        "scripts/player-reactions.mjs",
        "scripts/reaction-prompt-diagnostics.mjs", // #4214
        "scripts/stale-run-entries.mjs", // #4214
        "scripts/offered-options-log.mjs",
        "scripts/death-not-offered-log.mjs", // #4512
        "scripts/gm-ai-control.mjs",
        "scripts/regurgitate-hud.mjs", // #2354
        "scripts/enemy-choice.mjs",
        "scripts/npc-reactions-death.mjs",
        "scripts/power-source.mjs", // #4353
        "scripts/npc-reactions-other-death.mjs",
        "scripts/ostovite-chariot.mjs",
        "scripts/troop-segments.mjs",
        "scripts/troop-far-edge.mjs", // #4431
        "scripts/troop-forced-moves.mjs", // #4431
        "scripts/area-damage-once.mjs", // #4485
        "scripts/area-geometry-note.mjs", // #4190
        "scripts/area-inclusion.mjs", // #4256
        "scripts/linked-effect-create.mjs", // #3272
        "scripts/chant-rider.mjs", // #3271
        "scripts/tracker-scripted-moves.mjs", // #3492
        "scripts/scripted-move.mjs", // #3820
        "scripts/npc-condition-clock.mjs", // #1350
        "scripts/troop-cover.mjs", // #2530
        "scripts/troop-combatants.mjs", // #3495
        "scripts/troop-movement.mjs", // #3512
        "scripts/troop-area-fanout.mjs", // #4383
        "scripts/troop-area-caught.mjs", // #4383
        "scripts/troop-attacker-segment.mjs", // #4384
        "scripts/troop-strike-origin.mjs", // #4384
        "scripts/troop-reach.mjs", // #4435
        "scripts/warshard-weapon.mjs",
        "scripts/vool-stake-pick.mjs",
        "scripts/npc-ambush.mjs",
        "scripts/npc-reactions-bespoke.mjs",
        "scripts/npc-reactions-saves.mjs",
        "scripts/save-speaker-combatant.mjs", // #3135
        "scripts/grit-and-tenacity.mjs",
        "scripts/frequency-refill.mjs",
        "scripts/npc-reactions-spells.mjs",
        "scripts/npc-reactions-ally.mjs",
        "scripts/damage-reactions.mjs", // #4236
        "scripts/basic-save-reactions.mjs", // #4318
        "scripts/spell-intercept.mjs",
        "scripts/counteract.mjs",
        "scripts/magical-darkness.mjs",
        "scripts/light-model.mjs",
        "scripts/light-adapter.mjs",
        "scripts/obscuring-zones.mjs",
        "scripts/bleed-lock.mjs",
        "scripts/blood-drinkers.mjs",
        "scripts/npc-reaction-triggers.mjs",
        "scripts/character-reaction-feats.mjs",
        "scripts/character-reaction-overrides.mjs",
        "scripts/npc-reaction-overrides.mjs",
        "scripts/npc-reaction-text.mjs",
        "scripts/check-roll-intercept.mjs",
        "scripts/npc-skill-reactions.mjs",
        "scripts/npc-skill-reaction-rolls.mjs",
        "scripts/check-roll-install.mjs",
        "scripts/reaction-intercept.mjs",
        "scripts/reaction-intercept-core.mjs",
        "scripts/reaction-intercept-html.mjs",
        "scripts/spell-save-auto.mjs", // #4259
        "scripts/action-tracker-log.mjs",
        "scripts/action-restriction.mjs",
        "scripts/action-restriction-install.mjs",
        "scripts/dungeon-strike-riders.mjs",
        "scripts/dungeon-critical-deck.mjs",
        "scripts/flanking-indicator.mjs",
        "scripts/troop-flankable.mjs",
        "scripts/cover-calc.mjs",
        "scripts/cover-indicator.mjs",
        "scripts/aura-overlay.mjs",
        "scripts/air-counter.mjs",
        "scripts/dungeon-leveling.mjs",
      ].includes(p),
  },
  {
    name: "Puzzle / trap / skill-challenge / treasure mechanics",
    match: (p) =>
      [
        "scripts/puzzle-mechanics.mjs",
        "scripts/puzzle.mjs",
        "scripts/trap-mechanics.mjs",
        "scripts/trap-combat.mjs",
        "scripts/trap-trace.mjs",
        "scripts/hazard-buffs.mjs",
        "scripts/technology-control.mjs",
        "scripts/technology-control-combat.mjs",
        "scripts/hazard-reactions.mjs",
        "scripts/hazard-reaction-runtime.mjs",
        "scripts/hazard-start-combat.mjs", // #4308
        "scripts/trap-library.mjs",
        "scripts/trap-placement.mjs",
        "scripts/door-trap-triggers.mjs", // #4140
        "scripts/skill-challenge-mechanics.mjs",
        "scripts/skill-challenge.mjs",
        "scripts/skill-critical-failure-flavor.mjs",
        "scripts/treasure.mjs",
        "scripts/choice-set.mjs",
        "scripts/narrative-mechanics.mjs",
        "scripts/narrative-room-effects.mjs", // #615
        "scripts/room-feature-tokens.mjs",
        "scripts/room-feature-art.mjs",
        "scripts/room-feature-check.mjs",
        "scripts/room-terrain.mjs",
        "scripts/room-terrain-regions.mjs",
        "scripts/room-description.mjs",
      ].includes(p),
  },
  {
    name: "Encounter generation",
    match: (p) =>
      [
        "scripts/encounter-generator.mjs",
        "scripts/encounter-deck.mjs",
        "scripts/encounter-roster.mjs",
        "scripts/environments.mjs",
        "scripts/generator-registry.mjs",
        "scripts/default-generator.mjs",
        "scripts/creature-art.mjs",
        "scripts/art-module.mjs",
        "scripts/art-module-migration.mjs",
        "scripts/trait-picker.mjs",
        "scripts/force-budget.mjs",
        "scripts/force-hostility.mjs",
        "scripts/force-hostility-dialog.mjs",
        "scripts/tracker-context-menu.mjs",
        "scripts/force-allied.mjs",
        "scripts/encounter-forces-dialog.mjs",
        "scripts/encounter-loot.mjs",
        "scripts/force-loot.mjs",
        "scripts/set-loot-dialog.mjs",
        "scripts/encounter-pins.mjs",
        "scripts/required-creatures.mjs",
        "scripts/required-creatures-run.mjs",
        "scripts/required-enemies-form.mjs",
        "scripts/encounter-force-model.mjs",
        "scripts/encounter-participants.mjs",
        "scripts/force-presets.mjs",
        "scripts/time-of-day.mjs",
        "scripts/time-of-day-chip.mjs",
        "scripts/creature-picker-dialog.mjs",
        "scripts/encounter-maps.mjs",
        "scripts/encounter-scene.mjs",
        "scripts/scene-level.mjs",
        "scripts/cover-items.mjs",
      ].includes(p),
  },
  {
    name: "Dungeon generation / sequencing",
    match: (p) =>
      [
        "scripts/dungeon-deck.mjs",
        "scripts/dungeon-retreat.mjs",
        "scripts/dungeon-levels.mjs",
        "scripts/dungeon-layout.mjs",
        "scripts/dungeon-reseed.mjs",
        "scripts/corridor-pieces.mjs",
        "scripts/hallway-width.mjs",
        "scripts/dungeon-stub-oracle.mjs",
        "scripts/quests.mjs", // #4270
        "scripts/prng.mjs",
      ].includes(p),
  },
  {
    name: "Foundry scene building",
    match: (p) =>
      [
        "scripts/dungeon-scene.mjs",
        "scripts/foundry-api.mjs",
        "scripts/placement.mjs",
        "scripts/data-loader.mjs",
        "scripts/dungeon-sound.mjs",
        "scripts/sound-slots.mjs",
        "scripts/sound-tags.mjs",
        "scripts/sound-duration.mjs",
        "scripts/sound-marks.mjs",
        "scripts/sound-pack-maps.mjs", // #4172
        "scripts/ambient-sound.mjs", // #4281
        "scripts/ambient-runtime.mjs", // #4281
        "scripts/sound-layers.mjs",
        "scripts/sound-names.mjs", // #3941
        "scripts/condition-sounds.mjs",
        "scripts/human-combat-sounds.mjs", // #2543
        "scripts/spell-cast-sounds.mjs", // #2974
        "scripts/human-combat-sound-hook.mjs",
        "scripts/module-roll-marker.mjs",
        "scripts/audio.mjs",
      ].includes(p),
  },
  {
    name: "Run state & UI",
    match: (p) =>
      [
        "scripts/dungeon-runner.mjs",
        "scripts/quest-foe.mjs", // #4270
        "scripts/quest-rewards.mjs", // #4270
        "scripts/quest-cards.mjs", // #4270
        "scripts/dungeon-stairs.mjs",
        "scripts/game-clock.mjs",
        "scripts/module.mjs",
        "scripts/ui/dungeon-app.mjs",
        "scripts/ui/sound-preview-app.mjs",
        "scripts/ui/sound-library.mjs",
        "scripts/ui/marching-order-app.mjs",
        "scripts/ui/curse-panel-app.mjs",
        "scripts/ui/ai-action-log-app.mjs",
        "scripts/ui/ai-action-log-core.mjs",
        "scripts/ui/ai-action-log-tab.mjs",
        "scripts/ui/ai-action-log-view.mjs",
        "scripts/ui/ai-action-detail.mjs",
        "scripts/ui/physical-dice-tracker.mjs", // #2863
        "scripts/ai-action-digest.mjs",
        "scripts/ui/ai-decision-details.mjs",
        "scripts/ai-history-pages.mjs",
        "scripts/ai-history-journals.mjs",
        "scripts/module-actor-folder.mjs",
        "scripts/ai-history-store.mjs",
        "scripts/ai-history-export.mjs",
        "scripts/ai-history-download.mjs",
        "scripts/ai-history-journal-controls.mjs",
        "scripts/ui/trap-disable-dialog.mjs",
        "scripts/ui/puzzle-stage-dialog.mjs",
        "scripts/ui/skill-challenge-dialog.mjs",
        "scripts/world-macros.mjs",
      ].includes(p),
  },
];

function groupFor(path) {
  return GROUPS.find((g) => g.match(path))?.name ?? "Other";
}

function nodeId(path) {
  return path.replace(/[^a-zA-Z0-9]/g, "_");
}

/** The fenced mermaid block text for the import graph under `root` (#2806: the default stdout output of the CLI). */
export function buildGraph(root = ROOT) {
  const files = [
    ...walk(join(root, "scripts")),
    ...walk(join(root, "tools", "agent-service")),
  ].map((f) => relative(root, f));

  const edges = [];
  for (const file of files) {
    for (const dep of relativeImports(join(root, file), root)) {
      edges.push([file, dep]);
    }
  }

  const byGroup = new Map();
  for (const file of files) {
    const g = groupFor(file);
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(file);
  }

  const lines = ["```mermaid", "graph LR"];
  for (const group of [...GROUPS.map((g) => g.name), "Other"]) {
    const members = byGroup.get(group);
    if (!members?.length) continue;
    lines.push(`  subgraph ${JSON.stringify(group)}`);
    for (const file of members.sort()) {
      const label = file
        .replace(/^scripts\//, "")
        .replace(/^tools\/agent-service\//, "agent-service/");
      lines.push(`    ${nodeId(file)}["${label}"]`);
    }
    lines.push("  end");
  }
  for (const [from, to] of edges) {
    lines.push(`  ${nodeId(from)} --> ${nodeId(to)}`);
  }
  lines.push("```");

  return lines.join("\n");
}

const ARCH_DOC = (root) => join(root, "docs", "architecture.md");

/** #2806: `--write` replaces the marked block of docs/architecture.md; `--check` exits 1 when it differs. Returns the exit code. */
export function runCli(argv, root = ROOT, out = console) {
  const graph = buildGraph(root);
  if (!argv.includes("--write") && !argv.includes("--check")) {
    out.log(graph);
    return 0;
  }
  const doc = readText(ARCH_DOC(root), "utf8");
  if (argv.includes("--write")) {
    writeFileSync(ARCH_DOC(root), replaceBlock(doc, ARCH_START, ARCH_END, graph));
    return 0;
  }
  const current = extractBlock(doc, ARCH_START, ARCH_END);
  if (current !== null && current.trim() === graph.trim()) return 0;
  out.error("docs/architecture.md graph block is out of date: run node tools/generate-architecture-graph.mjs --write");
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = runCli(process.argv.slice(2));
