# Flurry of Blows against two different targets for human players (#1720)

Refs #1720, stays open as the tracker. Follow-up to #1718, which merged on 2026-12-08 (PR #1731); the ticket was unblocked by the owner on 2026-12-12.

**Builds on:** #1718's player Flurry (`scripts/flurry-of-blows.mjs`, `scripts/flurry-of-blows-logic.mjs`, `docs/superpowers/specs/2026-12-07-flurry-of-blows-automation-design.md`) and #1751's Stunning Blows. Human players only, as the ticket says; the AI Monk's Flurry is unchanged.

## The rule

Flurry of Blows (Monk flourish, 1 action): "Make two unarmed Strikes. If both hit the same creature, combine their damage for the purpose of resistances and weaknesses. Apply your multiple attack penalty to the Strikes normally." Each Strike picks its own target. Damage is combined only when both Strikes hit the same creature.

## The problem

Today `validateFlurryTarget` requires exactly one hostile targeted token and sends both Strikes at it. Foundry's target set has no order, so a rule is needed for which target gets which Strike.

## Approaches

1. **A picker shown whenever the player has two or more eligible targets (chosen).** The first Strike has the lower multiple attack penalty, so it is the more valuable one and the player chooses it. The nearest targets are the defaults, so Enter accepts the obvious order.
2. Nearest first with no picker. Fast, but the player cannot choose.
3. A picker on every two-target Flurry with no default. Slower for the common case.

## Design

1. **Which targets count.** Every targeted token that is hostile to the Monk, in the combat, not defeated and not the Monk itself. Other targeted tokens are ignored. With none eligible the player gets the existing "no valid target" notice and nothing is rolled.
2. **The picker.** With two or more eligible targets, a dialog opens on the player's client with two choices, "First Strike at" and "Second Strike at", each listing the eligible targets by name. The two nearest are the defaults (the nearest for the first). Picking the same creature twice is allowed and is the existing one-target case. Cancelling rolls nothing, shows a notice and leaves the player able to finish by hand, as the module's other notices do. With exactly one eligible target there is no picker, as today.
3. **Reach.** Each Strike uses the highest-modifier ready unarmed melee Strike that reaches its own target. If either chosen target has no such Strike in reach, the player gets the existing "no Strike in reach" notice and nothing is rolled.
4. **Rolling.** Two Strikes through the pf2e pipeline, the first at the current multiple attack penalty step and the second at the next, each at its own target; the penalty is unchanged. If the first Strike defeats its target the second is still rolled when it goes to a different creature, and skipped only when both Strikes share a target (today's rule).
5. **Damage.** Same creature twice: the two hits' damage is combined into one message, so resistances and weaknesses apply once, exactly as today. Two different creatures: each Strike's damage is posted to its own creature and never combined across them, so resistances and weaknesses apply to each separately. The chat card names both targets.
6. **Stunning Blows.** It runs once per creature that was hit, with that creature's own outcome and applied damage. A failure on one creature never stops the other.
7. **Flourish limit and cost.** Unchanged: one flourish per turn, one action charged by the tracker.
8. **Left out.** Nothing is dropped by this spec.

## Testing

The eligible-target filter, the one-target path unchanged, and the picker defaults (nearest first). Two different targets and the same target twice. A target out of reach of every Strike. The first Strike defeating its target, with and without a shared target. Combined damage for the same creature and separate damage, with resistance applied to each, for two creatures. Stunning Blows run once per creature hit. Fixtures carry the live shape of the user's targets (a Set of tokens). After merge the ticket goes to `verification`: a live Monk with two enemies targeted and with one targeted, the picker order and the damage on each.

## Architecture impact

None expected: edits to the Flurry files and a language string.

## Deployment impact

`scripts/` and `lang/` changes, so a world reload after the update; no restart.
