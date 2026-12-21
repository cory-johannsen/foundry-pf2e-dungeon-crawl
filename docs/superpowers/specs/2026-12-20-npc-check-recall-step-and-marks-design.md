# Check family: Recall Knowledge, a Step outcome, and marks that end on a critical hit (#3266, #3267, #3268)

Refs #3266, #3267 and #3268, which stay open as trackers. From worker-1's #3043 work. On the #1574 list. Builds on #1761 (the check family) and #1760 (check-first marks).

## #3266: a Recall Knowledge check (Sage's Analysis)

The `LEFT_OUT` reason ("the module computes no Recall Knowledge DC") is stale: `runRecallKnowledge`
(#1874, `combat-leaves.mjs`) runs the system's own Recall Knowledge action, which fills the DC from
the target NPC's `identificationDCs`.

pf2e 8.7.2 text: the Sage attempts an arcana, nature, occultism, religion or society check against
the creature's Recall Knowledge DC. On a success it gains +2 circumstance to attack rolls and AC against
that creature and deals an extra 2d6 damage with weapon attacks, for 1 minute or until it uses the
ability again. The linked effect is a `TokenMark` (slug `sages-analysis`) with those three modifiers.

Design: a new check kind `recallKnowledge: { skills: [...] }`. The module picks the listed skill with
the highest modifier and runs `runRecallKnowledge`. A success or critical success applies the mark
and its effect through the existing `mark` outcome; re-use replaces the old mark. The Sage's
Analysis `LEFT_OUT` row is deleted and a hash-pinned entry added.

## #3267: a Step outcome kind (Accelerating Inquest)

Text: occultism against the creature's Will DC; on a success the raw nerve can Step and gains +2
circumstance to AC against that creature until the start of its next turn (a `TokenMark` effect).
Step (pf2e `actions/basic/step`): "Your Speed is at least 10 feet. You carefully move 5 feet...
Stepping doesn't trigger reactions... that can be triggered by move actions or upon leaving or
entering a square. You can't Step into difficult terrain, and you can't Step using a Speed other
than your land Speed."

Design: an outcome kind `step: { feet: 5 }` in the check table's vocabulary. It moves the creature
one legal adjacent square (land Speed at least 10, no difficult terrain), with no reaction
triggers. If no legal square exists the Step is skipped and the mark still applies, because the
text says "can Step". The executor is a new `scripts/npc-step.mjs` reusing the grid pathing the
move code uses; the plan finds whether `ally-reaction-grants.mjs`'s `step` kind already has one to
share. The row is Accelerating Inquest (The Antediluvian, Raw Nerve), hash-pinned.

## #3268: marks that end on a critical hit, with a per-creature daily limit

Shared shape, checked against the pack: only two abilities. Conduct the Experiment (Fleshwarper:
Medicine against Fortitude; extra 2d8 precision on melee Strikes for 1 minute or until it
critically hits the creature; once per creature per day) and Medical Malpractice (Surgeon: the
same shape, 1d6, or 2d6 on a critical success; it links no effect).

Not this shape: the 44 Hunt Prey rows have no critical-hit end and no daily limit; they are
`LEFT_OUT` because the `first-attack` and `hunted-prey` roll options are never flipped (the
reporter's #3352). Stalk Prey (Strix Hunter) is the same gap. Stalk Prey (Hungersome Wolf, "sapient
creature they can smell and hear", plus a reaction only for Run If You Can) is an outlier and stays
off.

Design for the two:
- The mark entry gains `endsOnCritHit: true`: when the caster critically hits the marked creature,
  the effect is removed.
- A per-use record on the caster, `usedOn`, holds the target's scene-token uuid and the world time;
  it blocks a second use on the same individual for 24 hours of world time (the module has no rest
  for NPCs). A different token of the same monster is a different individual.
- Medical Malpractice gets a module-created effect through `createNpcMarkEffect`, 1d6 on a success
  and 2d6 on a critical success.
- The plan checks the check table's target conditions for "living" and adds it if missing.

## Approaches

1. One bespoke executor per ability. Rejected: they share the check family's vocabulary.
2. Wait for the first-hit driver (#3352) and do all marks together. Rejected: these two do not
   need it.
3. Extend the check table's kinds and outcomes, hash-pinned. **Chosen.**

## Live data shape

A live NPC target has `identificationDCs` (derived), skills as `system.skills.<slug>.base`/`mod`
statistics, and a scene token with its own uuid. Tests give a live Sage with the five skills' real
modifiers and a target whose `identificationDCs` is read live, a token with a mark that a critical
hit ends, a repeated use on the same token and on a different token of the same monster, and the pack
shape.

## Left to the builder

The `usedOn` record's flag key; the executor's placement.

## Architecture impact

A new `scripts/npc-step.mjs` and edges from the check family; the plan refreshes
`docs/architecture.md` with the `update-architecture-docs` skill.

## Deployment impact

World reload; no containers or hosts.
