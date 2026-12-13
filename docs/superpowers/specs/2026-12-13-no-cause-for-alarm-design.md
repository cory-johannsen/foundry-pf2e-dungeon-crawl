# No Cause for Alarm (#2589)

Refs #2589, #2569, stays open as the tracker. From the #2569 audit (`docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md`). Text is from pf2e 8.7.2 (`feats/skill/level-1/no-cause-for-alarm.json`, general and skill feat, 3 actions; auditory, concentrate, emotion, linguistic, mental; prerequisite trained in Diplomacy; no rule elements). Character: Herman Brightshield.

**Builds on:** the one-roll-against-many-defenses pattern (#933, `executeSingleRollMultiAC`), the module's emanation geometry, the feat-card hook of Defensive Advance (#1278) and the AI candidate vocabulary.

## Problem

No Cause for Alarm: "You attempt to reduce panic. Attempt a Diplomacy check, comparing it to the Will DC of creatures in a 10-foot emanation around you who are Frightened. Each of them is temporarily immune for 1 hour. Critical Success: reduce the creature's frightened value by 2. Success: reduce the creature's frightened value by 1." The emanation includes enemies, and the immunity applies to every creature compared whatever its result. The text names no source for the immunity, and no pack effect exists for it. The feat card's Diplomacy button gives one roll with no per-creature comparison.

## Approaches

1. **The module rolls once and compares with each frightened creature's Will DC (chosen).**
2. Leave the roll to the system and apply results by hand. The player would read each Will DC and compare, the part worth automating. Rejected.
3. No AI candidate. A Champion NPC with the feat would never use it. Rejected.

## Design

1. **The entry.** A reviewed feat action pinned by name and description hash; a changed text disables it. A general and skill feat, so the registry lookup uses the per-feat-item flag. The cost is read from `system.actions.value` (3 actions); the prerequisite is trained in Diplomacy; the traits stay on the card.
2. **The trigger.** The feat card for a player, hooked on the acting client as Defensive Advance does, or an AI candidate. Not offered when no creature in the emanation is Frightened.
3. **The roll.** One Diplomacy check by the actor with its own modifier and bonuses, rolled by the module and posted as a check card. The result is read against each target's Will DC.
4. **The targets.** Every creature in a 10-foot emanation around the actor, other than the actor, that is Frightened, ally or enemy, since the text says "creatures" and names no side.
5. **The result per creature**, from the one roll against its Will DC: a critical success reduces its frightened value by 2, a success by 1, a failure or critical failure does nothing (the text gives only two result lines); frightened at value 0 is removed.
6. **Immunity.** Each creature compared, whatever its result, becomes immune to No Cause for Alarm for 1 hour. The module builds a one-hour effect on each, flagged as No Cause for Alarm immunity, and skips creatures that already have it. The text names no source, so it is immunity to the feat from anyone.
7. **AI.** A candidate for a character with the feat and Diplomacy training, offered when more allies than enemies are frightened inside the emanation and at least one of those allies is not immune; not offered otherwise, since it would help foes.
8. **Display.** The card names the roll, each creature compared with its Will DC and degree, the frightened change and the immunity applied.
9. **Left out.** Skipping enemies on purpose, which the text does not allow, and the actor's own Frightened, which is not an emanation target.

## Owner-review points

The AI's ally-versus-enemy rule is this spec's call. The immunity reading (from anyone, 1 hour) is this spec's reading of an unqualified text.

## Testing

Offered with Frightened creatures inside the emanation and not without or outside it. One roll is compared with each creature's Will DC: a critical success lowers frightened by 2, a success by 1, a failure nothing, and frightened at 0 is removed. Every creature compared gets the 1-hour immunity and a creature already immune is skipped. Enemies are affected as written; the AI is offered only when more allies than enemies are frightened. A changed text disables the entry. Fixtures carry the live shape of the frightened condition, the effect flags and token positions as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
