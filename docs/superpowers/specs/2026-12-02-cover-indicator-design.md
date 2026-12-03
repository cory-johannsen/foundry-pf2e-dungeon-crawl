# Cover Indicator Badges and a Shared Cover Calculator

**Issue:** #1441 — visual indicator on tokens with partial cover and full cover.

**Builds on:** #96 (cover items), `scripts/cover-items.mjs` (`lineCells`, `coverBlocksLineOfFire`, `COVER_EFFECT_DATA`), `scripts/dungeon-combat.mjs` (`withCoverBonus`, `activeCoverCells`, `tokenCell`, `areHostile` via `force-hostility.mjs`), the PF2e system's "Effect: Cover" item. Related: #1452 (cover for Reflex saves and Stealth).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

Show on the canvas when a token has cover against an attacker, using a small **corner badge**, and make the **attack roll and the badge read the same cover calculation** so the canvas never disagrees with the AC. The calculator follows the PF2e cover rules (lesser, standard and greater), including **lesser cover from creatures in the line of effect**, so attacks across other creatures now give the target +1 AC. That is a deliberate gameplay change.

## Investigation findings

- **PF2e does not calculate cover.** PF2e 8.5.0 ships an "Effect: Cover" item with a `cover-level` choice (lesser, standard, greater) that a person applies by hand (for example through Take Cover). There is no geometric cover detection in the system bundle to reuse.
- **The module's only geometric cover is #96's cover items.** `withCoverBonus` (`dungeon-combat.mjs`) asks `coverBlocksLineOfFire` whether a cover cell lies strictly between attacker and target, then creates the flat +2 `COVER_EFFECT_DATA` effect for the single roll and deletes it afterwards. Nothing is drawn on the canvas.
- `lineCells(a, b)` is an existing supercover grid line; it is the geometry primitive to reuse.
- **Rules (Archives of Nethys summaries of Player Core; the plan verifies the wording):** lesser cover +1 AC (the line crosses only creatures; any creature, including allies); standard cover +2 AC, Reflex vs area effects and Stealth (the line crosses an object that blocks the effect; also a creature two or more sizes larger than both attacker and target); greater cover +4 (an extreme obstruction, or the target has Taken Cover). Take Cover turns no cover into standard and standard into greater. The line runs from the center of the attacker's space to the center of the target's space.
- Force rings and tints (#1083, #1328) already mark tokens, so the indicator is a corner badge, not a ring recolor.

## Resolved decisions

1. **Perspective (owner):** in combat the **current combatant** is the attacker for everyone; outside combat the indicator shows only on the **hovered or targeted** token, measured from the user's selected token.
2. **Style (owner):** a **corner badge**.
3. **Full calculator now (owner):** badge and rolls share one calculator, covering lesser (creatures), standard (cover items) and greater (Take Cover effect), accepting the change to combat results.
4. **Roll scope (owner):** **AC on attack rolls only.** Reflex saves against area effects and Stealth are filed as **#1452**.
5. **System effect (proposed, approved):** the roll applies the PF2e "Effect: Cover" item at the computed level instead of the module's flat +2 effect.
6. **Walls (proposed, approved):** a Foundry wall on the line is **no line of effect**, not cover; it gets its own badge and no AC bonus.
7. **Visibility and cost (proposed, approved):** tokens the user cannot see get no badge; rendering is throttled and capped for large scenes.

## Approaches considered

- **A shared pure calculator used by the roll and the badge (chosen).** One source of truth, unit-testable, no divergence.
- **Badge mirrors today's cover items only; lesser cover as a follow-up.** Smaller, but most badges would then never appear and the owner wanted the rules-complete version now.
- **Draw rays from the attacker to each target.** Shows exactly what blocks, but far noisier in a crowded fight. Rejected by the owner in favor of badges.

## Design

### Calculator (`scripts/cover-calc.mjs`, pure)

```js
coverBetween({ attacker, target, creatures, coverCells, targetEffectLevel, lineBlocked })
  → { level: "none" | "lesser" | "standard" | "greater" | "noLineOfEffect", bonus: 0 | 1 | 2 | 4, source }
```

- `attacker`, `target`: `{ id, gx, gy, size }` (grid cell of the token center and PF2e size).
- `creatures`: the other tokens as `{ id, gx, gy, size }`; any creature whose cell lies strictly between the two on `lineCells` gives **lesser** cover. A creature at least two sizes larger than both attacker and target gives **standard**. The attacker, the target and tokens that are removed from play never count; allies count.
- `coverCells`: #96 cover cells strictly between attacker and target give **standard** (the existing `coverBlocksLineOfFire` rule).
- `targetEffectLevel`: the level of an existing cover effect on the target's actor (Take Cover), or null.
- `lineBlocked`: a boolean supplied by the caller from the canvas wall-collision test; true yields `noLineOfEffect` and wins over every other result.
- The result is the **highest** of the sources, in the order none < lesser < standard < greater; `source` names which one decided it. Same-cell and adjacent cases yield `none`.

### Rolls (`withCoverBonus`)

- `withCoverBonus` builds the calculator input (creatures from the combat's tokens, `activeCoverCells(combat)`, the target actor's cover effect level, the wall test) and calls `coverBetween`.
- For lesser, standard or greater it creates the PF2e "Effect: Cover" item at that level on the target actor for the single roll and deletes it afterwards, in a `finally`, as today. `COVER_EFFECT_DATA` is retired.
- `noLineOfEffect` applies no bonus (and the existing line-of-effect handling for the attack is unchanged).
- **Gameplay change:** an attack whose line crosses another creature now gives the target +1 AC, including for AI-driven attacks. A failed calculation falls back to no cover and never blocks the attack.

### Badge (`scripts/cover-indicator.mjs`)

A small badge drawn on the token layer, in the corner opposite the token's name and status icons:

```
  Lesser / standard                    Greater                    No line of effect
  ┌────────┐                           ┌────────┐                 ┌────────┐
  │ token  │ ◐ +1 / +2 (amber)         │ token  │ ● +4 (red)      │ token  │ ⊘
  └────────┘                           └────────┘                 └────────┘
```

- Lesser and standard: a half-filled amber shield with "+1" or "+2". Greater: a solid red shield with "+4". The number carries the meaning, so the badge is readable without color.
- **In combat:** the current combatant is the attacker; every token hostile to it (`areHostile`) shows its badge, for all users. Allies of the attacker show nothing. The badges refresh on turn change, on any token move, and when a cover item is destroyed or a cover effect is added or removed.
- **Outside combat:** only the hovered or targeted token shows a badge, measured from the user's selected token; it clears when the hover or target ends.
- Tokens the user cannot see (hidden or out of sight) get no badge, so the indicator never leaks information.
- Rendering is throttled and capped for large scenes. Badges are removed when the combat ends.
- All user-facing strings (tooltips such as "Standard cover, +2 AC") are localized in `lang/en.json`.

## Error handling

- A calculator or wall-test failure shows no badge and is logged; the roll proceeds with no cover bonus.
- A missing token, actor or grid size yields `none`.
- The temporary cover effect is always deleted in a `finally`, as today.
- A badge for a token that has been deleted or moved is cleared on the next refresh.

## Testing

- **Calculator table:** open ground; one creature in line (lesser); a creature two sizes larger than both (standard); a cover item (standard); creature plus cover item (standard); Take Cover on the target (standard to greater, none to standard); the highest source wins; attacker and target excluded; removed tokens ignored; allies count; adjacent and same-cell cases; `lineBlocked` gives `noLineOfEffect` over everything.
- **`withCoverBonus`:** the right "Effect: Cover" level is created per result, `noLineOfEffect` and `none` create nothing, the effect is deleted when the roll throws, and a calculator failure falls back to no cover.
- **Badge selection (pure):** combat mode (current combatant, hostile tokens only, allies excluded); out-of-combat mode (hovered or targeted token from the selected token); invisible tokens excluded; throttling and cap.
- **Live verification:** the badges appear and refresh on turn change and movement; an attack across another creature gives the target +1 AC (the roll shows it); a cover item still gives +2; Take Cover raises the badge to greater; a wall shows the no-line-of-effect badge.

## Architecture impact

Adds `scripts/cover-calc.mjs` and `scripts/cover-indicator.mjs`, imported from `scripts/dungeon-combat.mjs` and `scripts/module.mjs` (and `cover-calc` from `cover-items.mjs` helpers). The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Cover bonuses to area-effect Reflex saves and Stealth checks (**#1452**).
- Cover from Foundry walls as a bonus (they are no line of effect).
- Take Cover action automation.
- Rays drawn from attacker to target, and outline or ring indicators.
- The dungeon-room path's cover-item layout (#96) is unchanged.

## Left to the plan

How to locate the PF2e "Effect: Cover" item and set its `cover-level` choice (compendium uuid and rule-element shape); the exact wall-collision call; the badge drawing method and hook points; the throttle and cap values; verifying the cover rule wording against Player Core.
