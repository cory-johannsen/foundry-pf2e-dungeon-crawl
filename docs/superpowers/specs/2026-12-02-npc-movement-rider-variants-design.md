# NPC Movement Riders: Charge Variants, Massive Rush, Post-Hit Save, Ally Hits

**Issue:** #1345 — the remaining movement-ability riders deferred from #972, minus the multi-Strike MAP rule (split out to #1408).

**Builds on:** `scripts/npc-move-parse.mjs` (`RIDER_TABLE`, `MOVE_SENTENCE`, `STRIKE_RIDERS`, the `charge`, `charge-extra-damage` and `push-on-hit` riders), `scripts/npc-move-trailing.mjs` (`applyChargeExtraDamage`, `applyGrabOnHit`), `scripts/dungeon-combat.mjs` (`executeNpcMoveStrike` ~L10287, `executePostMoveSave` ~L10036, `applyPushOnHit` ~L10001, `rollNpcAbilitySave`, `applyNpcAbilityDegree`, `pushTokenAway`), `tests/fixtures/npc-move-ability-slice.json`, and the specs `2026-10-09-ai-npc-movement-riders-design.md` (#972) and the #1038 Strike-plus work.

**Status:** Draft for owner approval. The scope and design were agreed in a foreground session with the owner on 2026-12-02. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

#972 (PR #1329) shipped the charge bonus and damage override, push on hit, Pounce, and the post-move save. #1038 later added the extra-damage charge and grab-on-hit. What is still not offered are six movement abilities whose wording or effect differs from what the parser accepts:

| Ability | Carrier | Gap |
|---|---|---|
| Powerful Charge | Unicorn, Sabosan | "deals an additional 2d6 damage **on a hit**" is not the accepted "an extra … on this Strike" wording |
| Massive Rush | Skeletal Hulk | the Strike has "a +4 circumstance bonus to damage"; the move sentence does not accept it |
| Daeodon Charge | Daeodon | after the Strike, a Reflex save or Prone (Medium or smaller) |
| Rhinoceros Charge | Rhinoceros, Woolly Rhinoceros | after the Strike, a Reflex save or Shoved back 5 feet and Prone (Medium or smaller) |

It also changes the post-move save (Intimidating Display) to hit allies as well as opponents, per the owner's decision recorded on the ticket.

## Goals

- The six items above become executable, raising the move-slice audit's offered count by six.
- A new post-hit save rider (Reflex save, optional shove, Prone, size cap) that fires only when the Strike hits.
- A damage bonus on the Strike that is not distance-gated.
- The post-move save affects every adjacent creature except the mover, allies included.

## Non-goals

- The MAP deferred-increase rule for multi-Strike moves (Flying Fists, Mauling Rush): #1408.
- Any charge wording not listed above; unrecognized trailing sentences keep making the whole ability not offered (the #972 rule).
- Changing the existing charge, push-on-hit, Pounce or grab-on-hit riders' behavior.

## Anti-goals

- The post-hit save firing on a miss, or on a target above the size cap.
- A rider that throws breaking the move or leaving the combatant mid-action.
- The ally change leaking into other saves: only the post-move save changes target selection.
- A creature hit by its own post-move save.

## Resolved decisions (owner)

1. **Split:** the MAP deferred-increase rider is out of this spec (#1408).
2. **Post-hit save rider is included** (Daeodon, Rhinoceros, Woolly Rhinoceros).
3. **Allies:** the post-move save hits every adjacent creature, allies included, per RAW "each adjacent creature".
4. The design in this document, approved on 2026-12-02.

## Approaches

1. **Extend the existing rider table and `executeNpcMoveStrike` (chosen).** Each gap is one rider or one regex widening; execution reuses `rollNpcAbilitySave`, `applyNpcAbilityDegree`, `pushTokenAway`. Matches how #972 and #1038 added riders.
2. **A generic "trailing effects" interpreter.** Rejected: far larger than six items justify, and it would loosen the "unrecognized sentence means not offered" safety rule.
3. **Per-creature overrides keyed by actor name.** Rejected: duplicates text the parser can read and does not generalize to other creatures that share the wording.

## Design

### Parser (`npc-move-parse.mjs`)

- **"On a hit" extra damage:** widen the `charge-extra-damage` rider's regex to also accept "it deals an additional XdY [type] damage on a hit" (Unicorn, Sabosan). The distance gate, hit-only application and `plan.charge.extraDamage` shape are unchanged.
- **Strike damage bonus:** `MOVE_SENTENCE` accepts "makes a [limb] Strike with a +N circumstance bonus to damage". The value goes into a new plan field `strikeDamageBonus: { amount, type }`, applied to every Strike of the move with no distance gate.
- **Post-hit save:** a new rider `post-hit-save` accepts "A <size> or smaller creature struck by this attack must succeed at a @Check[<save>|dc:N] save or be [automatically Shoved back N feet and] knocked Prone [by the force of the blow]." It sets `plan.postHitSave = { save, dc, maxSize, shoveFeet, conditions: ["prone"] }` and joins `STRIKE_RIDERS`. The `@Check` and `@UUID` markup is read the way other riders already read inline markup; the builder confirms against the real text in the fixture.
- `describeMove` (the candidate summary) gains one line per new rider, as the existing riders have.
- `plan` initialisation (the `kind: "move"` literal, ~L505) gains `strikeDamageBonus: null, postHitSave: null`.

### Execution (`dungeon-combat.mjs`, `executeNpcMoveStrike`)

- **Strike damage bonus:** `strikeDamageBonus` is merged into the extras passed to `rollAndApplyStrikeAtVariant`, beside the charge extras. The builder confirms the exact seam *(my call)*.
- **Post-hit save:** after the Strike, only when `outcome` is `success` or `criticalSuccess`:
  - if the target's size is above `maxSize`, skip the save and add a rider note ("too large");
  - otherwise roll the save with `rollNpcAbilitySave`; on failure or critical failure apply the effect: shove with `pushTokenAway` (`shoveFeet / gridDistanceFt` squares) when the ability has one, and Prone through `applyNpcAbilityDegree`. The ability text does not distinguish failure from critical failure, so both get the same effect *(my call)*. Success applies nothing.
  - the result goes into `result.riders`, like the existing riders.
- **Failure handling:** wrapped in the same try/catch as push-on-hit (log, push `"trailing effect failed"`, never break the move).
- **Shove then Prone order:** shove first, then Prone, matching the ability text *(my call)*.

### Allies (`executePostMoveSave`)

The target set becomes every combatant with a token, not defeated, within `MELEE_REACH_SQUARES + REACH_EPSILON` of the mover, excluding the mover itself. Today it is `detectableOpponents(...)` only. The immunity check, save, immunity stamp and degree application are unchanged. No other save path changes.

### Unchanged

The #972 safety rule (an unrecognized trailing sentence means not offered), the existing charge, push-on-hit, Pounce and grab-on-hit behavior, move disruption handling, and reaction suppression.

## Edge cases

- Strike misses: no post-hit save, no shove, no Prone.
- Target larger than the cap (Large or bigger): no save; the note says so.
- Target already Prone: the condition application is a no-op through the existing helper; the shove still happens.
- The shove path is blocked or the target has no token: `pushTokenAway` already handles blocked pushes; Prone still applies.
- Mover defeated or disrupted mid-move: the existing early return runs before any rider.
- Post-move save with no adjacent creatures: unchanged ("no one adjacent").
- Post-move save next to a defeated ally: skipped (not defeated is required).

## Testing

- **Fixture:** `tests/fixtures/npc-move-ability-slice.json` is regenerated; Daeodon Charge, Rhinoceros Charge, Woolly Rhinoceros Charge, Unicorn Powerful Charge, Sabosan Powerful Charge and Massive Rush move from `expected: null` to recognized plans. The builder states the new offered count.
- **Parser (pure):** each of the six real texts parses to the expected plan; the "on a hit" wording and the "extra … on this Strike" wording both set `charge.extraDamage`; the damage-bonus sentence sets `strikeDamageBonus`; a trailing sentence that is none of these still returns `null` for the whole ability.
- **Execution (pure or stubbed):** post-hit save skipped on a miss; skipped with a note above the size cap; shove and Prone on failure and critical failure; nothing on success; a thrown error becomes "trailing effect failed" without breaking the move.
- **Allies:** `executePostMoveSave` includes an adjacent ally, excludes the mover, excludes a defeated creature, and still honors immunity.
- **Regression:** the existing #972 and #1038 rider tests stay green.

Live check (verification ticket after merge): a Rhinoceros charges a Medium PC from 20+ feet and a hit forces the Reflex save, with a failure shoving the PC 5 feet and applying Prone; against a Large target no save is rolled; Massive Rush adds the damage bonus and pushes; a Unicorn charge adds 2d6 on a hit only when it moved 20+ feet; Intimidating Display saves hit an adjacent ally as well as an enemy.

## Architecture impact

None expected: the change extends `npc-move-parse.mjs` and `dungeon-combat.mjs` within existing import relationships. If the builder adds a new `scripts/` module or rewires imports, it updates `docs/architecture.md` in the same PR via `update-architecture-docs`.

## Deployment impact

None. Client-side module code only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).
