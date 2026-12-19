# Spellshape `extraTargets` executor (#2162)

Refs #2162, #1856, #1574. Builds on `scripts/spellshape-pending.mjs` (`EXECUTABLE_KINDS`, `applyPendingSpellshape`), `scripts/spellshape-state.mjs`, and `docs/superpowers/specs/2026-12-11-spellshape-extend-range-design.md`.

## Problem

`extraTargets` validates but has no executor. The two real feats (pf2e 8.7.2) need richer rules than a plain "+N targets":

- **Split Shot** (sorcerer 4): "If your next action is to Cast a Spell without a duration that requires an attack roll against a single target, you can choose a second target within range. You roll a single attack roll and compare the result to the AC of both targets. This counts as one attack for your multiple attack penalty. To the second target, the spell deals half the amount of damage it would normally deal and has no effects beyond the spell's initial damage."
- **Split Hex** (witch 18): "If the next action you use is to Cast a Spell to cast a harmful hex with a single target, reduce its rank by 2 (making it 2 ranks lower than the maximum spell rank you can cast). If you do, you can select a second target for that hex to affect."

## Design

1. **Two reviewed entries** in the AI caster allowlist, each pinned by `descriptionHash` (a changed text disables it): `extraTargets` with `count: 1` and `mode` `singleRollHalf` (Split Shot) or `lowerRank` (Split Hex). The validator rejects a `mode`/`count` that disagrees with the reviewed pair. `extraTargets` joins `EXECUTABLE_KINDS`.
2. **Eligibility.** Split Shot: a spell with no duration, an attack roll and a single target. Split Hex: a harmful (hostile target) single-target spell with the `hex` trait. Others are filtered out as other modifications are.
3. **Offering.** Each qualifying candidate is offered as a pair: the first target plus a second chosen by the module (the best other enemy within the spell's own range). The summary names the feat and both targets.
4. **Split Shot cast.** The existing attack-spell path rolls once and resolves each target's degree from that roll; the second target's damage is halved after degree and doubling and carries no rider or condition. One multiple attack penalty increment is spent.
5. **Split Hex cast.** The spell resolves at maximum spell rank minus 2, against both targets, through the existing hex path.
6. **Fallback.** If the second target becomes illegal before the cast, the spell resolves against the first target as normal and the record is consumed.
7. **Display.** The decision card names the feat and both targets, with a line for the halved second hit.
8. **Left out.** `changeDamageType` (Chaotic Spell, #2163) and every other spellshape feat.

## Owner-review points

The module chooses the second target (best enemy in range); the rules let the caster choose. Split Shot halves after degree and doubling, reading "half the amount of damage it would normally deal".

## Testing

Eligibility of each feat; Split Shot rolls once against two ACs, second target at half damage with no rider, one MAP increment; Split Hex rank is maximum minus 2 and both targets are affected; an entry with a wrong hash or mode is disabled; an illegal second target falls back to a normal cast. Fixtures carry the live shape of the pending record, targets and spell items as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
