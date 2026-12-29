# Troop effect creators: drivable setups and a scratch fixture-item hook (#4191)

Refs #4191, #3489, #4177, #4188. Stays open as the tracker. Owner-approved design (2026-12-29). Keeps the #4177 safety shape: GM-only, scratch-only, no agent-service call, no settings write.

## Problem

#3489's persistent effect creators (`scripts/troop-effect-verdicts.mjs`, verdict "wire") must put their effect on every troop segment, but no pack troop carries Revealing Light's rider, Cover Fire, an until-healed Drained/Clumsy source or a castBuff spell effect in a setup a verifier can drive, so those checks cannot run.

## What the pack gives (pf2e 8.7.2, read)

- **Revealing Light rider** (`applyRevealingLight`, from Flash of Grandeur): the only troop with "Revealing Light" is Watchmage Squadron, and that item is a spell, not the champion reaction. A troop can be the attacker who gets Dazzled; no pack troop is the reactor.
- **Cover Fire**: a gunslinger class feat (`feats/class/gunslinger/level-1/cover-fire`); no troop carries it (the verdicts file already records this).
- **Until-healed Drained / Clumsy**: Blood Drain (Giant Tick, Glass River Midge, Bloodseeker, and others) and Gnaw (Gluttonous Geode, Bergworm, and others) are on ordinary creatures; the troop is the target.
- **Disarm (Success)**: any creature with a weapon with the `disarm` trait (e.g. Murxie, Rapier) is the user; the troop is the target.
- **castBuff**: Stumpfield War Chanter Choir (troop, L7) carries Haste, whose pack effect lands on the target; a second troop (Skeleton Infantry) is the ally target.

## Design

1. **Named setups** (the verification table; in each the target troop's effect is read from at least two segments, with `troopHasCondition` or the effect lookup):
   - Until-healed Drained: Giant Tick on a Skeleton Infantry troop; Clumsy: Bergworm on the same.
   - Disarm (Success): Murxie against a troop.
   - castBuff: Chanter Choir casts Haste on Skeleton Infantry.
2. **Fixture hook** for the two the pack cannot supply: `module.api.testing.grantFixtureItem(combatantId, { uuid })` copies a real compendium item (never custom text) onto a scratch combatant's actor. It serves Flash of Grandeur (the Revealing Light rider) on a scratch character and Cover Fire on a scratch gunslinger character. The copy keeps the pack text, so it passes the reviewed rows' `descriptionHash` pins exactly as a real creature's would. Accepted item types: `feat`, `action`, `spell`. The copy is flagged `testFixture`, removed by `deleteScratchDungeon` and when the combat ends, and the call returns the created item id.
3. **Safety.** GM only. The combatant's scene must be scratch (the #4188 gate: a `zz-scratch` scene with its flag, or a `noRewards` non-real-play scene), checked again at call time. Never a player-owned actor: a fixture goes only to an actor the scratch run created or a scratch-scene synthetic troop actor. Cap 5 fixture items per combat (my call). No setting write, no agent-service call.
4. **Verification per creator.** Each check reads the effect on two or more segments and its duration or end condition (until-healed ends when any segment heals, since pf2e mirrors HP across segments). The Cover Fire step also uses #4188's hook to force the duck decision.
5. **Left out.** Creators other than the five (the #3489 spec records them as `oneActor` or already wired).
6. **Risk, flagged.** For castBuff the AI must choose to cast Haste at an ally troop. If a live run shows it will not, the plan's Task 1 records that and uses `grantFixtureItem` to put the spell on a scratch character as caster; that is a held-AI-turn problem that overlaps #4192.

## Tests

The hook rejects a real-play scene, a player actor and a non-feat/action/spell item; it rejects the sixth item on a combat; it cleans up with `deleteScratchDungeon`; a pack item is copied intact (same hash). Fixtures use the live shape of combatants, uuids and unlinked troop actors.

## Approaches considered

(a) Named pack creatures where the pack has them plus a pack-item fixture hook for the rest (chosen). (b) A hook that writes custom ability rows (rejected: it would bypass the reviewed hash pins and could invent rules text). (c) Waiting for a pack troop that carries the ability (rejected: none exists).

## Architecture impact

One new leaf, `fixture-items.mjs`, imported by the testing API; the plan runs `update-architecture-docs`.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
