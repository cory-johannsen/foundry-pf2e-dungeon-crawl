# The Juggernaut's Self-Destruct arms: power-source damage type and the `type:emanation` template (#4348)

Refs #4348, #4343, #4318. Stays open as the tracker.

## Problem

`parseDelayedBlast` (`scripts/npc-reactions-death.mjs`) returns null for the Juggernaut's Self-Destruct, so it never arms
(#4343 logs one warning and pins it in the sweep as the one known unparsed text).

## Rules text (pf2e 8.7.2, `pathfinder-npc-core/engineer/juggernaut`)

- Self-Destruct: "At the beginning of what would have been the juggernaut's next turn, the armor's power source explodes,
  destroying it completely and dealing `@Damage[10d6[@actor.flags.system.powerSource]|options:area-damage]` damage in a
  `@Template[type:emanation|distance:30]` with a `@Check[reflex|dc:33|basic|options:area-effect]` save. The explosion deals
  the damage type of the armor's power source. An adjacent creature can cancel ... DC 33 Thievery check to
  `[[/act disable-device dc=33]]`."
- Power Source item: "This determines a damage type - cold, electricity, fire, or poison - for certain abilities." Its rule
  elements: a `RollOption` `power-source` with those four suboptions, and an `ActiveEffectLike` writing
  `flags.system.powerSource`.
- Live (read-only query of the compendium Juggernaut): `flags.system.powerSource` is the string `"cold"` (the first
  suboption, the default), next to the roll option `power-source:cold`.

## Differences from the Clockwork Spy / Dragon text

1. Damage type is the placeholder `[@actor.flags.system.powerSource]`, not a literal type.
2. Template is `@Template[type:emanation|distance:30]`; the parser reads only `@Template[emanation|distance:N]`.
3. Timing: "what would have been the next turn". `nextTurnStartOf(combat, reactor.id)` (combat-primitives) already records
   exactly that (the start of the reactor's own next turn), so **no timing change**. (The ticket's "two rounds later" worry
   does not apply.)

The cancel clause (`/act disable-device dc=N`) is already read (#4343). The emanation blast itself is already supported.
Out of scope: the Clockwork Sphinx's Self-Destruct (a passive); the Juggernaut's Energy Projector, which uses the same
flag (a separate ability: ticket through the reporter).

## Design

1. `parseDelayedBlast` accepts the `type:emanation` template shape, and a damage type written as the actor-flag
   placeholder, returning `damageType: null, damageTypeFrom: "powerSource"`. The literal form is unchanged.
2. A pure helper `resolveBlastDamageType(params, actor)` (in `npc-reactions-death.mjs`) reads
   `actor.flags.system.powerSource`, accepts only `cold | electricity | fire | poison`, and returns params with the literal
   type. `collectDeathReactionOptions` (`combat-leaves-4.mjs`) calls it before building the option, so the pending-blast
   record stores a literal type (the creature has collapsed when the blast fires).
3. A missing or invalid flag: the Self-Destruct does not arm and the existing one-time `#4343` warning fires (naming the
   flag). **My call (owner may overrule):** no silent default to cold; the text names no default and a missing flag means a
   custom actor.
4. The #4347 sweep test moves the Juggernaut from "known unparsed" to parsed.

## Tests

- Parser: the Juggernaut text parses to the emanation, 30 ft, reflex DC 33 basic, `thievery` DC 33 cancel and
  `damageTypeFrom: "powerSource"`; literal-type texts are unchanged.
- Fixtures in both shapes: the compendium shape (the item's rules) and the live shape (`flags.system.powerSource` a
  string on the actor).
- Resolver: each of the four types resolves; missing, empty and an unknown value do not arm and warn once.
- Real driver (held scratch combat, `zz`, scratch actors only): a Juggernaut dies, the blast arms with `cold` and a 30 ft
  emanation and detonates at its next turn; a second actor with `fire` deals fire damage; one with no flag does not arm.

## Architecture impact

None (no new file or import).

## Deployment impact

None (module code only).
