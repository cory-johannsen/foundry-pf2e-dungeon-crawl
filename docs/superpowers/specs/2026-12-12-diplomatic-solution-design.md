# Diplomatic Solution: an initiative-trigger reaction that casts Calm (#1903)

Refs #1903, stays open as the tracker. Deferred from #1105 (found in #1352's save-ability screen). Parent: #984.

**Builds on:** #1105's spell-outcome path (`scripts/npc-spell-outcome.mjs`, `applySpellEffects`), the Charm `hostileActionBlock` marker and its "ends on the caster's hostile action" hook (`runSpellOutcomeMessage` in `scripts/module.mjs`), `scripts/antagonize.mjs`'s hostile-action test, and #1026's initiative-timing triggers in `scripts/npc-reactions.mjs`. Texts are from pf2e 8.7.2.

## The ability

Diplomatic Solution (Whisper Dragon family, 8 stat blocks in four texts, a reaction): trigger "The dragon rolls initiative". "The dragon targets all enemies it can see within 60 feet with Calm heightened to a rank equal to half the dragon's level rounded up (Will DC 23, 28, 35 or 42 by age). The dragon doesn't need to Sustain this effect, but if the dragon takes any hostile action against those affected, it breaks the effect for all creatures."

Calm (rank 2, 1 minute, sustained): critical success, unaffected; success, a -1 status penalty to attack rolls; failure, emotion effects that would affect the creature are suppressed and it can't use hostile actions, and if the target is subject to hostility from any other creature it ceases to be affected; critical failure, as failure but hostility doesn't end the effect.

## Approaches

One sensible way: a reviewed entry per text on the existing spell-outcome path and the Charm break. A bespoke Calm model would duplicate #1105. The alternative of enforcing the no-hostile-actions rule on players is not possible and is not attempted.

## Design

1. **Four reviewed entries**, one per distinct text, pinned by `descriptionHash`, each with its Will DC and the rank read from the dragon's level.
2. **Trigger.** A new initiative-timing trigger `rolledInitiative`, evaluated when the dragon's initiative is rolled, using the same fixture-matching path #1026's triggers use (no round exists before initiative). It targets each enemy the dragon can see within 60 feet.
3. **Outcome.** Each target's Will save is rolled and #1105's spell-outcome path applies Calm's degrees. Success: the -1 status attack penalty as a timed effect for 1 minute. Failure: a Calm `hostileActionBlock` marker; for an AI target it stops the creature using hostile actions, for a player character it is a visible marker with a GM note, as Charm's is. Critical failure: the marker with no hostility break. Critical success: unaffected.
4. **Break rule.** The dragon's own hostile action ends every Calm marker it applied, reusing #1105's Charm break (a hostile action by the caster, detected from the chat-message context) and the hostile-action test. Hostility from another creature ending the effect on a failure is not modelled, because it cannot be detected reliably; the marker shows it as a GM note (**owner-review point**).
5. **Left out.** Nothing is dropped by this spec beyond the limitation in item 4; the plan records it as the audit's reason.

## Testing

Each text parses to its DC and rank, and the trigger fires on rolling initiative. Each degree applies the right outcome. The dragon's hostile action removes every marker it applied and a non-hostile action does not. The audit's eight stat blocks move to offered and a changed text disables its entry. After merge the ticket goes to `verification`: a live Whisper Dragon rolling initiative against a party, then breaking the Calm by attacking.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
