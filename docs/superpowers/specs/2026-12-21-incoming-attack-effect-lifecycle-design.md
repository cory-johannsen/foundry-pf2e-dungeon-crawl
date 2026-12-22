# An effect lifecycle that ends on the next incoming attack (#3599)

Refs #3599, #3356, #3268, #3154. Date 2026-12-21.

## What the pack and code say (pf2e 8.7.2)

- **Create Opening** (Chelaxian Fighter and Weaponmaster, 1 action; Requirements: their last action was a Strike that hit): "That opponent takes a -2 status penalty to their AC against the next Strike made against them before the start of the Chelaxian weaponmaster's next turn." `Effect: Create Opening` is a plain -2 status FlatModifier on `ac`, `turn-start` 1 round, with nothing that ends it on the next Strike.
- **`removeAfterRoll` cannot express it**: it consumes on the bearer's own roll, and an incoming Strike is the attacker's roll. The pack effects that talk about "the next attack" are attacker-side (Fortunate Blow, Known Weaknesses, Monster Hunter and the like) and already use `removeAfterRoll` with marks. Repel Ambient Magic is a PC spell with a different trigger (magical attacks only).
- **The same defender-side shape in NPC abilities** (26 loose matches, narrowed by reading the texts): Sythi: Nervous Retreat (The Saboteur): "+2 circumstance bonus to his AC against the next attack that targets him"; Distracting Halfling (Krell): Off-Guard "to the next attack made against them before Krell's next turn"; Threatening Dance (Amihan): Off-Guard "to the next attack by a creature other than the battle dancer before the start of the battle dancer's next turn". Not the same shape: Pent-Up Taunt, Pragmatic Aid, Coordinated Distraction and I'll Get You into Position (tied to an ally's attacks), and the rest (Baffling Bluff, Counter Feint, Focus Hatred and others), which are Off-Guard against the actor's own next attack (attacker-side).
- **What the module sees.** `createChatMessage` hooks on attack rolls read `message.flags.pf2e.context` (`type: "attack-roll"`, `action: "strike"`, `target.token`, `outcome`) on the active GM (`handleAttackRollForOtherReactions`, `combatantForTokenId`). Module-rolled Strikes go through the same path. The message is created after the roll, so deleting the effect there leaves the modifier in force for the Strike that triggers it.
- **#3268 (Marks)** is attacker-side and closed; it does not overlap.

## Design (owner approved 2026-12-21)

1. **A reviewed table `data/effect-incoming-attack-ends.json`**, hash-pinned and whole-or-nothing. A row: `{ effectSlug, descriptionHash, attackKinds: ["strike"] | ["strike", "spell"], attacker: "any" | "notSource", ends: "afterAnyOutcome" }`. First batch: Create Opening (Strikes), Sythi: Nervous Retreat (any attack, including spell attacks), Distracting Halfling (any attack), Threatening Dance (`attacker: "notSource"`). The ally-bound abilities are listed in the audit as "not covered" with reasons.
2. **New `scripts/incoming-attack-lifecycle.mjs`.** When the module applies a listed effect it stamps a module flag on the effect item (`endsOnIncomingAttack: { attackKinds, attacker, sourceId }`). One new `createChatMessage` handler, on the active GM only, reads the attack context and deletes the target's stamped effects that match, after the roll. A match means the attack's target is the bearer, the attack kind is allowed and the attacker passes the filter. The handler is idempotent (deleting a missing effect is a no-op).
3. **Either outcome ends it.** The texts say "against the next Strike", not "that hits", so a miss or critical miss ends it too.
4. **The rest of the lifetime is as the pack states.** Create Opening keeps `turn-start` 1 round for "before the start of the weaponmaster's next turn". An effect with no incoming attack lapses on its own expiry.
5. **Create Opening's extra rider is out of scope.** The text also gives the weaponmaster an additional reaction usable only for a Reactive Strike against that opponent. That is a separate capability, left to the audit and the reporter; this spec models the AC penalty and its end.
6. **Live shape.** `context.target.token` is a token UUID on a scene, and an unlinked actor has no `speaker.token` (#3154), so the handler reads the target from the context, not the speaker.

## Tests (live-shaped)

An `Effect: Create Opening` on a live-shaped target, and attack-roll chat messages with `flags.pf2e.context` as pf2e writes them:

- The first Strike against the bearer ends the effect, whether it hits or misses, after the roll.
- A Strike against someone else, or a skill check, does not.
- A spell attack ends the Sythi row's effect but not Create Opening's.
- The Threatening Dance row ignores an attack by its own source.
- A changed pack text disables the row.
- A duplicate message deletes nothing twice.

## Architecture impact

New `scripts/incoming-attack-lifecycle.mjs`, imported by `scripts/module.mjs`; new `data/effect-incoming-attack-ends.json`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
