# Owned-item choice allow-lists (#3213)

Refs #3213, stays open as the tracker. From worker-1's #3147 audit (PR #3204). On the #1574 list. Sibling of the stance spec (#3205 to #3209) and the action-feat spec (#3210 to #3212), whose review record this spec reuses.

## Intent

Five action feats have a single `ownedItems` ChoiceSet (the choice is one of the actor's
own weapons) that `isUnsafeSelfEffect` drops. The choice is an item id, so
`allowedChoices` (a fixed value list) cannot apply. Divine Weapon, already allow-listed,
is the precedent (`requiresDivineSlotCast`).

## Admitted (4 feats)

- **Ghost Strike** (ghost hunter 6, 2 actions, once per day): the weapon gains the ghost
  touch rune for 10 minutes. The pack's predicate already limits the choice to melee
  weapons. No downside; the agent decides whether an incorporeal enemy makes it worth using.
  The level-10 "two weapons" stays at one weapon (`applyChoice` takes one ChoiceSet and one pick).
- **Starlit Transformation** (starlit sentinel, once per hour): +1 status bonus to the
  weapon's damage for 10 minutes. The "bolts of starlight" Strike option is a toggleable
  roll option that is off by default, so nothing changes unasked.
- **Prayer-Touched Weapon** (cleric and oracle 4, once per turn): extra 1d6 vitality until
  end of turn. Requires that the most recent action was a non-cantrip divine spell:
  `requiresDivineSlotCast: true` plus a check that `turnState.lastAction` is that cast.
  The plan confirms `lastAction` can identify it and adds a small flag if it cannot.
- **Tail Toxin** (kobold, once per day): persistent poison damage equal to level on the
  next hit. The effect's ChoiceSet has no `flag`, and `selectChoice` mirrors a selection
  into `flags.pf2e.rulesSelections` only when the rule has a string `flag`. pf2e defaults
  the flag to the camel-cased item slug (`effectTailToxin`), the name the damage rule reads.
  `selectChoice` gains that default. The plan confirms it against a live effect first;
  without it the poison never applies.

## Equipped-only choice

Tail Toxin and Prayer-Touched Weapon require wielding the weapon, but their `ownedItems`
predicates do not check it. A new entry field `equippedOnly: true` restricts the options to
equipped weapons (`system.equipped.carryType` held, as `itemRollOptions` reads it). It is
set on those two entries.

## Stays off (1 feat)

- **Poison Weapon** (rogue 4): needs a prepared simple injury poison (daily preparation
  equal to level); the module does not model poison items, so offering it would grant 1d4,
  2d4 or 4d4 poison damage the creature never prepared. Reason recorded.

## Approaches

1. Admit all five with no extra gate. Rejected: Poison Weapon grants unprepared damage; the
   two wielding requirements go unchecked.
2. Admit four, gate two by equipped, fix the flagless ChoiceSet. **Chosen.**
3. Leave all off until poison items exist. Rejected: four are rules-correct today.

## Design

- Four entries in `CHOICE_EFFECT_ALLOWLIST` with notes citing the pack text;
  `equippedOnly` read by `restrictChoices`/`legalChoices` for `ownedItems` sets.
- `selectChoice` mirrors a flagless ChoiceSet under the camel-cased effect slug.
- Five rows added to `tests/fixtures/stance-choice-review.json` (route, reason; Poison
  Weapon off); the existing ratchet test keeps record and allow-list in step.

## Live data shape

An `ownedItems` choice value is the weapon's item id (string); `equipped.carryType` is
a string (`held`, `worn`, `stowed`) and `equipped.value` a boolean; a flagless ChoiceSet has
`flag` undefined and the system's default is the camel-cased item slug. Fixtures give a
live actor with weapons, carry types and a flagless effect source alongside the compendium
shape.

## Left to the builder

Note wording; the `lastAction` flag if needed.

## Architecture impact

None (a field and a default in an existing module; no new imports).

## Deployment impact

World reload; no containers or hosts.
