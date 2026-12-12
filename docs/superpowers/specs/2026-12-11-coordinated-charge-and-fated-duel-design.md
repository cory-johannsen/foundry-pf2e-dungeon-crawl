# Coordinated Charge and Fated Duel override entries (#1859)

Refs #1859, stays open as the tracker. Follow-up from #1118: two archetype feats were left out of the approved override list. Source of truth is the feat text in pf2e 8.7.2.

**Builds on:** #1118's sequence machinery (`scripts/feat-action-sequences.mjs`, `scripts/feat-action-overrides.mjs`, `docs/superpowers/specs/2026-10-10-archetype-feat-overrides-design.md`) and the reaction framework (`scripts/npc-reactions.mjs`, `docs/superpowers/specs/2026-10-08-ai-npc-reactions-design.md`).

## The two feats

- **Coordinated Charge** (Marshal archetype, level 12, 2 actions, visual): "You Stride up to your Speed and make a melee Strike. If your Strike hits and damages an enemy, each ally within 60 feet who saw you hit can use a reaction to Stride, but they each must end their Stride closer to the creature you hit than where they started." #1118's proposal approximated the allies' half with a GM-note rider on the Strike step; the owner did not approve that.
- **Fated Duel** (Prophesied Monarch, level 18, 1 action, mythic, once per week): spend a Mythic Point and choose an opponent within 30 feet. If they accept, neither can move more than 30 feet from the other, neither can be harmed by any creature but the other, and neither can harm any creature but the other. After 1 minute without a winner both become Doomed 1, rising by 1 each further minute. If they refuse, you regain the Mythic Point and attempt an Intimidation Demoralize at mythic proficiency.

## Approaches

1. **Coordinated Charge: allies' reaction modelled as a real reaction (chosen).** AI allies use the reaction framework; player-character allies get a prompt.
2. Let only AI allies react and tell the GM when a player character could. Simpler, but half the feat stays manual, which is the rider already declined. Rejected.
3. **Fated Duel: kept excluded (chosen);** the alternative, specifying the whole duel now, means new guards in movement, damage and targeting for a rarely fired once-per-week level-18 feat. Rejected for now.

## Design

1. **The entry.** `coordinated-charge` joins `FEAT_ACTION_OVERRIDES` as a sequence: a Stride up to your Speed, then a melee Strike. No `approximate` list and no GM-note rider. Its text is pinned by `verifiedText`, a reviewer is recorded, and `MIN_OVERRIDE_ENTRIES` and the golden audit row are raised with it.
2. **The allies' reaction.** When the Strike hits and damages an enemy, the module raises a "Coordinated Charge" trigger carrying the struck creature, the user and the user's position, only from the strike step's own result. Each ally of the user within 60 feet with line of sight to the user, a reaction available, and a reachable space that ends closer to the struck creature than the ally started qualifies.
   - **AI allies:** the existing reaction decision (the hybrid decision with its 5-second timeout) decides; if used, the ally Strides to a legal closer space through the normal movement path.
   - **Player-character allies:** the module whispers that player one prompt with a button, "Stride toward <creature>"; using it spends their reaction and runs the same Stride. Ignoring it does nothing.
   - **Limits:** allies react after the user's Strike resolves, each at most once, and a reaction spent elsewhere this round is not offered.
3. **Fated Duel stays excluded.** The acceptance is a decision by another creature (an AI decision for a monster opponent, a prompt for a player-character opponent); the 30 ft cap needs a guard on every move, including Stride, Step and forced movement; the immunity and "can't harm" rules need hooks in the damage path and in target selection for every attack and spell, in both directions; the doom clock needs a timer. None of this exists, and each piece touches a shared path. One follow-up ticket lists the four pieces.

## Testing

The entry loads and a changed text disables it; the trigger fires only on a hit that damages an enemy, not on a miss or a hit on an ally; allies beyond 60 feet, without line of sight or without a reaction are not offered it; an AI ally's Stride ends closer to the struck creature, and an ally with no closer space is not offered it; a player-character ally gets one prompt and the button spends their reaction; each ally reacts at most once; the audit fixture and the entry count. After merge the ticket goes to `verification`: a live check with an AI user, an AI ally and a player-character ally.

## Architecture impact

None expected: edits to existing files, plus one new trigger kind in the reaction registry.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
