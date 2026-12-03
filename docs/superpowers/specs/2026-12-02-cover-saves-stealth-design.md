# Cover Bonuses for Area-Effect Reflex Saves and Stealth

**Issue:** #1452 — apply cover bonuses to area-effect Reflex saves and Stealth checks.

**Builds on:** #1441 (`docs/superpowers/specs/2026-12-02-cover-indicator-design.md`: the shared calculator `scripts/cover-calc.mjs` and the use of PF2e's "Effect: Cover" item), `scripts/dungeon-combat.mjs` (`rollSaveWithReactions`, `performSeek`, `applyDetection`), `scripts/stealth-detection.mjs` (`initialDetection`). Related: #96.

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

**Dependency:** the plan must be sequenced after #1441, whose calculator and "Effect: Cover" wiring this reuses.

## Summary

#1441 gives cover to AC on attack rolls. Under PF2e, standard (+2) and greater (+4) cover also add to **Reflex saves against area effects** and to **Stealth checks to Hide, Sneak or otherwise avoid detection**. This spec extends the shared calculator to those two rolls. Area effects measure from the effect's origin to the creature; Stealth is judged **per observer**, the way the module's detection matrix already works.

## Investigation findings

- **PF2e's "Effect: Cover" item describes all three bonuses** (AC, Reflex saves against area effects, Stealth to Hide, Sneak or avoid detection). The compendium pack is compressed and its rule elements could not be read in recon, so the plan must confirm which selectors the item carries and any roll option or predicate they need (for example an area-effect option on the save).
- **Module saves** go through one function, `rollSaveWithReactions(combat, caster, target, saveSlug, dc, options)`, with 14 call sites. Area-shaped callers include `castAreaSpellAndApplySaves`, `castTierScalingAreaSpellAndApplySaves`, `castDualAreaAndApply`, `castAutoHitAreaSpellAndApplyDamage`, `executePointAreaSave`, `executeStrikeWithAreaSave` and the trap area saves; other callers are single-target (for example NPC ability saves such as Spit Venom).
- **Stealth is one roll, judged per pair.** `rollStealthInitiativeAndDetect` rolls one Stealth per sneaker (the initiative roll). `initialDetection` then compares that result with each hostile's Perception DC (`result >= dc` is unnoticed). `performSeek` rolls the hostile's Perception against the sneaker's Stealth DC for each (sneaker, hostile) pair and exposes an `aroundRoll` hook. Cover differs by observer position, so the bonus belongs to the pair, not to the roll.
- **Rules (Archives of Nethys summaries, carried from #1441; the plan verifies the wording against Player Core):** standard cover +2 and greater cover +4 apply to AC, to Reflex saves against area effects and to Stealth; **lesser cover (+1) applies to AC only**. For an area effect, the line runs from the effect's origin to the creature.

## Resolved decisions

1. **Stealth per observer (owner):** the sneaker's single Stealth roll is kept; the cover bonus is computed per (sneaker, hostile) pair and applied to the comparison, not to the roll.
2. **Saves only where the module knows an area and origin (owner):** burst, cone, line and emanation spells and abilities, and trap area saves. Single-target saves are untouched.
3. **Approach A (owner):** an explicit `area` option on `rollSaveWithReactions`, the shared calculator, and PF2e's "Effect: Cover" item around the roll.
4. **Player-rolled saves out of scope (proposed, not objected to):** the module does not roll them.
5. **NPC Stealth initiative out of scope (proposed):** the Warning Howl NPCs' Stealth initiative is unchanged.
6. **Lesser cover (proposed from the rules):** counts as none for saves and Stealth.

## Approaches considered

- **A. Explicit area context, shared calculator, system effect (chosen).** Each area call site passes `area`; nothing is guessed, and the cover shows in the roll breakdown like AC cover.
- **B. Add the bonus as a plain modifier.** No temporary item, but the cover would not show as an effect, would not match #1441, and could double-count with an existing Take Cover effect.
- **C. Infer the area from spell data inside `rollSaveWithReactions`.** Touches no call sites, but the data gives no origin for the module's own bursts and placements, so the origin would be a guess.

## Design

### Calculator (`scripts/cover-calc.mjs`)

`coverBetween` gains `forRoll: "ac" | "save" | "stealth"` (default `"ac"`, so #1441 behavior is unchanged).

- `"save"` and `"stealth"`: a **lesser** result becomes `none` (bonus 0). Standard (+2) and greater (+4) stand. `noLineOfEffect` stays and means no bonus.
- The calculator's `attacker` argument is the **origin**: the area's origin cell for a save, the observing hostile for Stealth. Everything else (creatures, cover cells, `targetEffectLevel`, `lineBlocked`) is as in #1441.

### Reflex saves (`rollSaveWithReactions`)

- New optional `options.area = { origin: { gx, gy }, shape }`. Without it, behavior is unchanged.
- **Origin rule:** a burst uses its center cell; a cone, line or emanation uses the caster's cell.
- With `area` and a save of `reflex`, the function builds the calculator input from the combat's tokens, `activeCoverCells(combat)`, the target actor's cover effect level and the wall test, and calls `coverBetween(..., forRoll: "save")`.
- For standard or greater, it creates PF2e's "Effect: Cover" item at that level on the target actor for the single roll and deletes it afterwards in a `finally`, the same mechanism #1441 uses for AC. Any roll option the system effect needs for the area-effect predicate is passed with the save roll.
- Area call sites pass `area`. Single-target call sites do not.
- A calculator or effect failure is logged and falls back to no cover; the save is never blocked.

### Stealth

- `initialDetection` accepts an optional per-pair bonus (for example `coverBonus(sneakerId, hostileId)`), and the comparison becomes `result + bonus >= dc`. The default is zero, so existing tests and callers are unchanged.
- `applyDetection` builds the per-pair bonus with `coverBetween(..., forRoll: "stealth")`, with the hostile as the origin and the sneaker as the target.
- `performSeek` adds the pair's bonus to the sneaker's Stealth DC for that roll, using the same per-pair calculation.
- The Stealth chat lines (`StealthNoticedChat`, `StealthUnnoticedChat`) note the cover when it changed the pair's outcome, for example "Stealth 14 (+2 cover vs Goblin)". Strings are localized in `lang/en.json`.
- Walls: a wall on the line is no line of effect, so no bonus (as in #1441). A calculator failure means no bonus and never changes whether detection runs.

## Error handling

- A missing token, actor or grid size yields `none`.
- The temporary cover effect is always deleted in a `finally`.
- A failed calculation never blocks a save or a detection roll.

## Testing

- **Calculator:** table for `forRoll`: `ac` unchanged; `save` and `stealth` turn lesser into none; standard and greater pass through; `noLineOfEffect` wins; origin cases for burst center and caster.
- **`rollSaveWithReactions`:** with `area`, the right "Effect: Cover" level is created for standard and greater and none for lesser or none; the effect is deleted when the roll throws; no `area` means no calculator call; a calculator failure falls back to no cover.
- **Call sites:** each area caller passes `area` with the right origin (burst center versus caster); single-target callers do not.
- **Detection:** `initialDetection` with per-pair bonuses (the same sneaker unnoticed by one hostile and observed by another, and the alarm rule still applies); `performSeek` adds the pair's bonus to the DC; default zero bonus reproduces today's matrix.
- **Live verification:** a creature behind a crate takes a fireball and its Reflex save shows the +2 cover effect; a creature in the open does not. A sneaker behind cover is unnoticed by one hostile and observed by another, and a Seek against it uses the raised DC.

## Architecture impact

`scripts/stealth-detection.mjs` gains an optional dependency on the per-pair bonus (injected, so it imports nothing new); `scripts/dungeon-combat.mjs` imports `coverBetween` from `scripts/cover-calc.mjs` for saves and detection. The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Player-rolled saves and Stealth rolls the module does not make.
- NPC Warning Howl Stealth initiative.
- Cover on Reflex saves that are not against area effects, and lesser cover on saves or Stealth.
- Take Cover action automation, and a badge or indicator for save or Stealth cover.

## Left to the plan

Confirming the "Effect: Cover" rule elements (selectors, predicates and the roll option for area effects); the exact area-origin value for each area call site; where to read the per-pair line of effect for Stealth; the chat wording; verifying the cover rule wording against Player Core.
