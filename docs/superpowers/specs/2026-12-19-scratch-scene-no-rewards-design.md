# Scratch scenes never award XP or loot (#3076)

Refs #3076, #3040, #1562, #2208, #1574. Builds on `resolveCombatInner` (`scripts/dungeon-combat.mjs`, the victory block that calls `api.grantPartyXp` and `moveLootToParty`), `grantPartyXp` (`scripts/foundry-api.mjs`), `moveLootToParty` (`scripts/combat-primitives.mjs`) and the verification entry `startCombatEntry` (`scripts/start-combat-entry.mjs`, exposed as `module.api.startCombat`, #3040).

## Problem

Twice (2026-12-19 and 2026-12-20) a scratch verification combat ended in victory and the module granted XP and loot to the real Party actor; the second time +15 XP on 8 members and 4 loot items. `module.api.startCombat` documents "scratch scenes only" but nothing enforces it.

## Findings

All party XP and loot comes from one block in `resolveCombatInner`. A victory calls `api.grantPartyXp` (writes `system.details.xp.value` on each party character, may set the `readyToLevelUp` flag, posts the XP and level-up cards) and `moveLootToParty` (creates items and coins on the Party actor, then posts the loot card). Nothing else in `scripts/` writes XP or loot to the party; #1562 and #2208 only add to the same payout.

## Design

1. **A new explicit scene flag, `flags.pf2e-dungeon-crawl.noRewards: true`.** Chosen over the `zz` name marker: a name prefix is a convention that can match or break by accident, while a flag is set on purpose and visible in the scene's data.
2. **One gate in the victory block.** `resolveCombatInner` reads the flag from the combat's own scene (`combat.scene`). When set it skips `grantPartyXp`, `moveLootToParty` and everything inside them (XP and level-up cards, the `readyToLevelUp` flag, the loot card), and posts one chat note: "Rewards skipped (scratch scene): <N> XP and <M> items would have been awarded." The totals come from the same calculation, so a verifier still sees what the fight would have paid. The rest of the victory path runs unchanged.
3. **Setting it, never on real scenes.** `module.api.startCombat` takes `opts.noRewards: true` and sets the flag on that scene before the combat starts. The flag is set only by the GM through that API or `scene.setFlag`; the module never sets it itself. The setter refuses a scene that carries a real-play marker (`encounterScene`, or a dungeon run's scene flags) with a warning, so a generated encounter or dungeon scene cannot be marked. The gate reads only the combat's own scene. A scene duplicated from a marked scratch scene copies the flag, so the chat note names the scene.
4. **Cleanup of the two incidents.** Not undone by this spec. The reporter files an `ops` ticket for the ops-verifier to read each party member's XP and the stash items from 2026-12-19 and 2026-12-20 and propose the reversal for the owner's approval, since it is a live write.
5. **Left out.** Auto-marking scenes named `zz`, any other reward source (none exists) and reversing the incidents automatically.

## Owner-review points

The flag is the whole safety: a verifier who forgets `opts.noRewards` still pays the real Party. The stricter alternative, making `startCombat` refuse any scene without the flag, is easy to add on request. The setter's refusal list covers the markers found; the plan re-checks it against the scene flags the module sets.

## Testing

A victory on a flagged scene grants no XP, adds no items or coins, sets no `readyToLevelUp` flag and posts exactly one note with the would-be totals; an unflagged scene pays as today; a flee or wipe is unchanged. `startCombat` with `noRewards` sets the flag on a plain scene and refuses an `encounterScene` or dungeon-run scene; the gate reads only the combat's own scene. The #1562, #2208 and #1309 payouts still pay on unflagged scenes. Fixtures carry the live shape of the scene flags (`scene.flags["pf2e-dungeon-crawl"]`) and the Party actor's members as well as plain objects.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `lang/` changes: a world reload after the update.
