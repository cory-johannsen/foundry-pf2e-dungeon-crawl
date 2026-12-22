# Marshal stance riders: Devrin's Cunning and Strategist (#3326)

Refs #3326, #3215, #3266, #1760. Date 2026-12-21.

## Real text and what pf2e automates

pf2e `feats/archetype/marshal` (8.7.2):

- **Devrin's Cunning Stance**: "When you or an ally in the aura successfully Strike an Off-Guard enemy, that enemy can't use reactions until the beginning of its next turn."
- **Strategist Stance**: "Once per turn, when you succeed or critically succeed at a Recall Knowledge check to gain information about an enemy creature, the target of the Recall Knowledge check becomes Off-Guard to the next attack made against it by you or an ally in your aura."

pf2e's `Effect: Devrin's Cunning Stance` carries the aura and a damage-roll `Note` predicated on `target:condition:off-guard`, which is text only. The Strategist effect is a +1 status bonus to Reflex saves. Neither rider is automated. #3215 put both out of scope; this spec adds them.

## Design (owner approved 2026-12-21)

New `scripts/marshal-stance-riders.mjs`, with two handlers run from the existing attack-message and Recall Knowledge seams.

### Devrin's Cunning Stance

1. **Trigger.** An attack message whose outcome is success or critical success, where the attacker holds `Effect: Devrin's Cunning Stance` (the marshal and aura allies carry it from the aura). pf2e already puts `target:condition:off-guard` in the roll's context options when the target is Off-Guard (flanking and every other source), so the handler reads that exact option and recomputes nothing.
2. **Effect.** The struck enemy is marked reaction-used through the existing `markReactionUsed(combat, id, round)`. Reactions return at the start of its next turn, which is the text's "until the beginning of its next turn". The card names the lock.
3. **A player-character enemy.** The module cannot stop a player's reaction, so the GM gets a whisper.

### Strategist Stance

1. **Trigger.** A success or critical success on Recall Knowledge about an enemy by a creature holding `Effect: Strategist Stance`, read from pf2e's Recall Knowledge message (outcome and target), and from the module's own runner once #3266 lands. A per-marshal, per-turn counter enforces "once per turn", like the existing once-per-round counters.
2. **Effect.** The target gets a marker effect. The marshal and each ally in the aura at that moment get an `EphemeralEffect` granting Off-Guard against that target, the same shape as Unbelievable Connection's mark (#1760). pf2e applies it to those attackers' rolls, whether player-rolled or module-rolled.
3. **Consumed** on the first attack message by any of them against the target, or when the stance ends, or when the combat ends.

### Recorded limits

- An ally who enters the aura after the check is not covered. That is the price of not wrapping rolls, and the card says so.
- "To gain information" is the GM's call, so the module triggers on any successful Recall Knowledge about an enemy.
- A stance held by a player's character behaves the same, because both riders read pf2e's own messages.

## Tests (live-shaped)

A synthetic unlinked NPC marshal and an aura ally, with the stance effect read live.

- A hit on an off-guard target marks the reaction used.
- A hit on a target that is not off-guard does nothing.
- A miss does nothing.
- A player-character enemy gets only the whisper.
- A successful Recall Knowledge once per turn creates the markers and a second does not.
- The first attack by the marshal or an ally consumes it.
- A stranger's attack leaves it.

## Architecture impact

New `scripts/marshal-stance-riders.mjs`, imported by `scripts/module.mjs`, using `markReactionUsed` from `scripts/combat-leaves.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
