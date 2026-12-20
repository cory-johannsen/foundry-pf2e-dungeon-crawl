# Body Shield and Call Dancers target models (#3142)

Refs #3142, #1946, #1758, #3094. Builds on `docs/superpowers/specs/2026-12-19-ally-abilities-target-models-design.md` (PR #3141, not merged when this was written), `data/npc-ally-area-effects.json`, `data/npc-ally-single-effects.json`, `scripts/npc-ally-area-table.mjs` and `scripts/npc-ally-single-table.mjs`.

## Problem

Body Shield (Favored Thrall) and Call Dancers (Laruhao) were left out of #1946's spec with a pointer to #1758, a closed ticket, so nothing tracked them. Each text was read in pf2e 8.7.2.

## Call Dancers (Laruhao, 2 actions, traits auditory and healing): modeled

Text: "Laruhao sends out a pulse of inviting melody that calls more yokai from the ether, restoring 30 Hit Points to the dancing night parade." A creature with exactly that name exists: the Dancing Night Parade (level 19, troop, 450 HP, darkvision), Laruhao's horde in the same book.

- **Entry** in `data/npc-ally-area-effects.json`, pinned by `descriptionHash`: heal 30, `includeSelf: false`, `ignoreImmunity: true` (the table's reviewed healing shape; the ability carries the `healing` trait, not `mental`), `distanceFeet: "scene"` (the text gives no range, and Stoke the Fervent already uses `"scene"`), and the `hears` filter without a language requirement (the `auditory` trait needs a target that can hear).
- **New filter** `{ type: "identity", slugs: ["dancing-night-parade"] }`: an ally matches when its own identity is on the list. The plan reads the live and the compendium shapes of that identity (the actor's compendium source, then its slug or name for an unlinked copy). A unit added to the table's filter vocabulary and its validator.
- Whole-or-nothing: the entry covers every benefit in the text (the heal), so it is accepted.

## Body Shield (Favored Thrall, 1 action): correctly never-offered

Text: "The favored thrall Strides up to their speed, ending their move adjacent to Ilnaphrae or Xarbaene. Until the beginning of their next turn, they grant any adjacent vampires a +1 circumstance bonus to AC, as they use their body as a shield. This bonus is in addition to any bonuses granted by cover they would provide." The linked effect carries the +1 AC and a cover adjustment.

It needs what the module lacks: a Stride whose destination must be adjacent to one of two named creatures, followed by an effect on whichever vampires are adjacent then, ending when they are not (`endsWhenNotAdjacent` exists). That is a new two-step family (move to a named ally, then buff its neighbours). It serves one creature, in one adventure, and only when Ilnaphrae or Xarbaene is in the encounter, so it is recorded instead: the gaps are a Stride-ending-adjacent-to-a-named-creature destination and a "vampire" recipient filter on the single-ally table; either can be ticketed later.

## Design

1. One new table entry (Call Dancers) and the `identity` filter.
2. `LEFT_OUT` in `scripts/npc-ally-single-table.mjs` keeps Body Shield with the reason above (replacing the pointer to the closed #1758); the golden's Body Shield and Call Dancers rows are updated.
3. Left out: the composite family above, and Protect the Lord (the Thrall's reaction, outside this ticket).

## Owner-review points

Whether to build the composite family for Body Shield; recommended not (one creature in one adventure).

## Testing

Call Dancers is offered to Laruhao when a Dancing Night Parade ally is in the scene and heals 30 (capped at its maximum); a deaf or defeated parade is skipped; an ally with a different identity is not healed; a changed description disables the entry; Body Shield stays unoffered. Fixtures carry the live shape of a troop actor (compendium source and HP) next to the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update. The plan waits for PR #3141 (the #1946 build) to merge, since it extends the same table filters.
