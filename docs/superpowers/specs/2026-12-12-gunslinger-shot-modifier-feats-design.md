# Gunslinger shot-modifier feats: Sniper's Aim, Vital Shot, Headshot, Twin Shot Knockdown (#1879)

Refs #1879, stays open as the tracker. Cut from #1390's first slice (`docs/superpowers/plans/2026-12-09-gunslinger-firearm-state.md`); parent #997.

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: the reviewed `GUNSLINGER_FEATS` table, `firearmFacts`, `wieldedWeapons`), the #910 two-weapon pair (`twinFeintStrikePair` in `scripts/dungeon-combat.mjs`), the event log (`scripts/creature-events.mjs`, #1688), #1817's 1-day immunity record and the concealment flat check. Texts are from pf2e 8.7.2.

## The feats

- **Sniper's Aim** (level 6, 2 actions): "Make a ranged weapon Strike. You gain a +2 circumstance bonus to this Strike's attack roll and ignore the target's concealment. If you're using a kickback firearm, you don't take the normal circumstance penalty on this Strike for not having the required Strength modifier or firing without using a stabilizer."
- **Vital Shot** (action, 2 actions): "Make a ranged Strike. If the target is Off-Guard, the Strike deals an extra die of weapon damage, and the foe takes persistent bleed damage equal to the amount of precision damage from your One Shot, One Kill."
- **Headshot** (level 14, 2 actions): "Make a crossbow or firearm Strike. If you've damaged the target within the last minute with the same weapon and you get a critical success on your attack roll, the target must succeed at a Fortitude save against your class DC or die; this is a death and incapacitation effect. A creature that survives is temporarily immune for 1 day. Creatures with no head (such as dullahans or oozes) are immune to this ability, and creatures with redundant heads (such as ettins) might survive the destruction of a head."
- **Twin Shot Knockdown** (level 10, 2 actions; a loaded crossbow or firearm in each hand): "Make two Strikes against the same target, one with each of the required weapons. If both Strikes are successful, the target is also knocked Prone."
- **Left out:** Called Shot, Penetrating Fire, Siegebreaker, Blast Tackle, Smoke Curtain, Alchemical Shot (below).

## Approaches

1. **Model the four Strike-with-rider feats; ticket the other six (chosen).**
2. Sniper's Aim and Vital Shot only. Simplest, but Headshot and Twin Shot Knockdown reuse merged machinery too. Rejected.

## Design

1. **Sniper's Aim.** One reviewed entry in `GUNSLINGER_FEATS`, pinned by `verifiedText`, so a changed text disables it. A ranged Strike with +2 circumstance to the attack roll, and the target's concealment is ignored, so no concealed or hidden flat check is rolled for this Strike. The kickback exception is carried only if the plan finds the module applies that penalty at all.
2. **Vital Shot.** One entry, a ranged Strike. If the target is Off-Guard when the Strike hits (read before the damage, as other riders do), it deals an extra die of weapon damage and the target takes persistent bleed equal to the One Shot, One Kill precision damage. The plan confirms how that precision damage is computed; if it cannot be read the entry stays off.
3. **Headshot.** One entry, a Strike. If the Gunslinger damaged the target in the last minute with the same weapon (read from the event log) and the roll is a critical success, the target makes a Fortitude save against the class DC or dies, as a death and incapacitation effect. A survivor is immune for 1 day, a world-time record on the Gunslinger keyed by the target (#1817's pattern). Creatures with no head are immune; the plan confirms how the module marks them, and if it cannot the entry is offered only against targets not headless by their traits (**owner-review point**). The incapacitation trait applies as the system handles it.
4. **Twin Shot Knockdown.** One entry. It needs a loaded crossbow or firearm in each hand and makes two Strikes against the same target, one per weapon, as #910 does for Twin Feint. If both Strikes succeed the target is knocked Prone.
5. **Left out, four tickets filed by the reporter.** Called Shot (declared body parts and their effects); Penetrating Fire (one Strike roll against two targets, damage rolled once and counted as two attacks); Siegebreaker and Blast Tackle (a Leap, Stride or Grapple then a Strike with extra damage and a stance afterwards); Smoke Curtain and Alchemical Shot (an emanation of concealment and a consumed bomb, both misfiring on a failure, so they depend on #1876's rule).

## Testing

Sniper's Aim: +2 to the attack roll, no concealment flat check, normal rules otherwise. Vital Shot: against an Off-Guard target an extra weapon die and persistent bleed, against a target that is not Off-Guard neither. Headshot: only a critical success after damage within the last minute with the same weapon forces the save; a failure kills, a success leaves the target immune for a day, and an immune target gets no second save. Twin Shot Knockdown: Prone only if both Strikes succeed, and not with fewer than two loaded weapons. A changed text disables an entry; the audit fixture lists the six left-out feats with their reasons; existing Gunslinger tests still pass. After merge the ticket goes to `verification`: a live AI gunslinger using each of the four feats.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
