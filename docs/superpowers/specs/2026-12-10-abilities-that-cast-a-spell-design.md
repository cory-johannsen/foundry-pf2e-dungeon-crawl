# Abilities that cast a spell as part of themselves (#1748)

Refs #1748, stays open as the tracker. Capability ticket from the #1589 screen (selfEffectOutsideGrammar gap).

**Soft dependency:** #1743 (`docs/superpowers/specs/2026-12-10-timed-self-states-and-teleports-design.md`) for its flagged-effect and world-time lockout helpers.

## Scope

Don Mask (Iruxi Masked Mummer, 3 actions, once per 10 minutes) and Telepathic Ballad (Love Siktempora, 1 action).

## Approaches

1. **A reviewed table plus an executor that casts and applies effects (chosen).**
2. Hand-build each spell's effect inside the ability. Reimplements five spells and drifts from the system. Rejected.
3. Wait for #1758's general ally-area helper before Ballad. Leaves the ability unmodeled although both effects already exist. Rejected; the entry moves onto the helper if it lands first.

## Design

1. **Table** `data/npc-cast-with-ability.json`, keyed by ability and pinned by `descriptionHash`. Each entry has the spell slug, rank, DC, any area override and the effects to apply.
2. **Don Mask, one entry per mask.** Each is offered to the model as its own named option ("Don Mask: Fiery Akkarok"):
   - Fiery Akkarok: Blazing Bolt (3-action version); boon: melee Strikes deal an extra 2d6 fire.
   - Hazi Zephyr-Borne: Wall of Wind; boon: fly Speed 20.
   - King of Storms: Howling Blizzard; boon: a Reactive Strike reaction usable only with its tail.
   - Nessek, the Wave Dancer: Slither; boon: claw Strikes deal an extra 2d4 persistent bleed.
   - Zalok: Hydraulic Torrent; boon: +10-foot status bonus to land and swim Speed.
   A mask whose spell the AI cannot yet cast is left out and listed in the audit.
3. **Casting.** The spell is materialized from the compendium into a temporary module-flagged primal innate entry at rank 5, DC 27, cast through `castInnateSpell` (`scripts/npc-innate-cast.mjs`), then the spell and entry are removed when the cast resolves, even on failure. The actor ends as it started.
4. **Boon, duration and cost.** The boon is a module-authored effect lasting 1 minute with its own flag (not `agentSelfEffect`), so the combat-end sweep does not remove it early. When it ends the creature becomes Fatigued natively. Removing the mask early is not modeled (the AI never does it). The once-per-10-minutes frequency outlives a combat, so it is a world-time lockout on the actor, as in #1743.
5. **Telepathic Ballad.** One action, offered as Courageous Anthem or Rallying Anthem. The creature casts the chosen anthem from its own innate entry (the builder confirms it carries them), then the module applies `Effect: Inspire Courage (Love Siktempora)` (+2 status to attack, damage and saves against fear) or `Effect: Inspire Defense (Love Siktempora)` (+2 status to AC and saves, resistance 4 to physical) to every ally within the 200-ft emanation, itself included, through the ally-effect application the hear-command family (#1772) uses. Each lasts until the siktempora's next turn start, as the compendium effect says.
6. **Vocabulary and audit.** Each option is described to the model with its spell, boon and cost. Both abilities move from `selfEffectOutsideGrammar` to modeled; the audit lists any mask left out and why; a fixture fails on a new unreviewed variant.

## Testing

The temporary entry is created, used and removed (including on a failed cast); each mask's boon and the Fatigued cost; the world-time lockout; Ballad's allies-in-range selection and an ally beyond 200 ft excluded; both effects; the audit fixture.

## Not included

Removing the mask early; masks beyond the five the text names.

## Architecture impact

New `scripts/npc-cast-with-ability.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.
