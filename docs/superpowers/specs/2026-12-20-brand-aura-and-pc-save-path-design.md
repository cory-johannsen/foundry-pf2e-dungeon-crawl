# Brand of the Impenitent: the whole aura, and the player-character save path (#3278, #3279)

Refs #3278 and #3279, which stay open as trackers. From worker-1's #2766 work (`docs/superpowers/specs/2026-12-19-suspend-soul-brand-design.md`). Related: #2381. On the #1574 list.

## #3278: Brand's target range

pf2e 8.7.2 (Balisse, Monster Core): Confessor's Aura, 20 feet ("Creatures in the balisse's aura are
subject to Ring of Truth"). Brand of the Impenitent (2 actions, once per day): "marks a creature within
their confessor's aura as irredeemable. They can do so only after a failed attempt to convince the
creature to repent." It has no touch attack and no reach; "the touched creature" is leftover flavour.
`brandTargets` caps the target at `min(reach, auraFeet)`, so a creature in the aura but outside the
Balisse's reach is never offered.

Design: the target is any creature in the aura: the gap from the Balisse's edge to the creature within the
entry's `auraFeet` (20, read from the reviewed entry, which is pinned to the Confessor's Aura text, not
hard-coded), still requiring the GM "refused to repent" toggle and a creature not already branded. Line
of effect comes from the module's existing aura targeting helper (the plan locates it). "Touched" is read
as flavour: no Strike and no touch roll. The offer text changes from "within reach" to "in the aura".

## #3279: which save flow for player-character targets

The #2381 GM-whisper flow is only for scheduled repeat saves: "an AI-controlled creature's due save is
rolled automatically... for a player character the module whispers the GM that a save is due". The first
save of any NPC ability against a character is the module's own save path (`rollNpcAbilitySave`), which
rolls the character's statistic automatically.

Brand's single save and Suspend Soul's first save already go through that path, the norm for every NPC
save ability, and neither has a scheduled repeat save. Suspend Soul's new Will save fires when a magical
heal lands on the suspended creature, through `deps.rollSave`.

Design: no flow change. The spec records that both already match #2381's rule and why (nothing is due
later, so the whisper flow never applies). A heal-triggered save on a player character is automatic with
the roll visible in chat, like any module-rolled save. The plan adds a live-shaped test with a character
target for both.

## Approaches

1. Keep the reach cap. Rejected: the text names the aura.
2. Whisper the GM for player-character saves. Rejected: it breaks the module-wide norm.
3. Aura range, no flow change. **Chosen.**

## Live data shape

A live balisse is an NPC token with the aura item and the daily-use frequency on the Brand item; a
character target's saves come from `actor.saves.will`. Tests give a balisse and a target at 15 ft edge to
edge (outside its reach), a character target for Brand's save and for Suspend Soul's heal-triggered
save, and `auraFeet` read from the entry, alongside the pack shape.

## Left to the builder

Which aura helper supplies line of effect; the offer text's exact wording.

## Architecture impact

None.

## Deployment impact

World reload; no containers or hosts.
