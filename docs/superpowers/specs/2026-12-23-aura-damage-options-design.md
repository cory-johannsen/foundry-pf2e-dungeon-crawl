# Aura damage: carry the `|options:` tail of `@Damage` and `@Check` (#3635, #3636)

Refs #3635, #3636, #3385, #1795. Date 2026-12-23.

## What the pack and code say (pf2e 8.7.2)

- **The module passes no area option today.** `applyAuraBasicDamage` (`scripts/dungeon-combat.mjs`, ~16222) calls `applyBasicSaveDamage` with no roll options. The "always passes `area: emanation`" behaviour in #3635 exists only in the open PR #3632. On `main` the gap is that an aura whose pack text carries `options:area-damage` never gets the option.
- **The pack text decides.** Guthallath's Erosion Aura reads `@Damage[6d6[bludgeoning]]` (no option). Avatar of Yig's (`vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig.json`) reads `@Damage[6d10[bludgeoning]|options:area-damage]` with `@Check[fortitude|dc:43|basic|options:area-effect]`.
- **#3636 is the same text failing a stricter pattern.** `parseErosionAura` (`scripts/iwr-adjustments.mjs`, ~27) needs `]]` right after the damage type and `|basic]` right after `basic`, so Yig's aura returns null and is never applied. `scripts/npc-move-parse.mjs` has the same strictness at ~839 and ~897.
- **A helper exists:** `areaDamageOptionsFor({ item, text, area })` in `scripts/area-damage-option.mjs` (#3385).

## Design (owner approved 2026-12-23)

1. **Accept the tail in the shared patterns.** A new leaf module `scripts/damage-link-options.mjs` reads `@Damage[<formula>[<type>](|options:…)?]` and `@Check[<save>|dc:N|basic(|options:…)?]` and returns the formula, type and parsed option list. `parseErosionAura` and the two `npc-move-parse.mjs` patterns call it. Everything else stays strict, so unknown shapes still fail closed.
2. **Carry the options in the descriptor.** The aura parser puts `rollOptions` on `basicDamage` (`{ formula, damageType, rollOptions }`), taken from the `@Damage` tail. An aura with no tail gets an empty list, so Guthallath behaves as before.
3. **Pass only what the text says.** `applyAuraBasicDamage` forwards `basic.rollOptions` to `applyBasicSaveDamage`. It never adds `area-damage` itself, and the `area: "emanation"` default from PR #3632 is not used; if #3632 merges first, the plan's first task replaces that call with the carried options.
4. **`options:area-effect` on the `@Check` is parsed so the pattern matches, not forwarded.** pf2e's save roll reads it from the text; the plan verifies that live.

## Tests (live-shaped)

- Guthallath's pack HTML yields no options; Avatar of Yig's yields `area-damage`.
- Yig's aura now parses and applies (#3636).
- The `npc-move-parse.mjs` patterns accept the tail.
- A malformed tail still returns null.
- Fixtures use the real item description HTML.

## Left out

Other `@Damage` consumers (the plan's scan lists them), and any change to `areaDamageOptionsFor`.

## Architecture impact

One new leaf module, imported by `iwr-adjustments.mjs` and `npc-move-parse.mjs`. Run `update-architecture-docs` in the implementing PR. `dungeon-combat.mjs` gets only a one-line change (#2388).

## Deployment impact

World reload.
