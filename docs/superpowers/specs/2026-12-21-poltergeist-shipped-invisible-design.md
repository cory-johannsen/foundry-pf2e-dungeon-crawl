# Poltergeist actors that ship with an Invisible item (#3328)

Refs #3328, #2874. Date 2026-12-21.

## Problem

The pack actors Poltergeist, Pathfinder Sentinel and Erissa ship with an embedded Invisible condition item (`_id` `cEtedKLuFRVTGjvK`, `_stats.compendiumSource` `Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML`). Saggorak, Watchtower and Holy Hand do not. `grantNaturalInvisibility` (`scripts/natural-invisibility.mjs`) returns `alreadyInvisible` for the first group and sets no `naturalInvisibility` flag, so `revealForFrighten` fails its `addedByModule` check: Frighten never reveals them and they never fade back.

Nothing on the item marks its origin: a condition the GM adds later through pf2e carries the same `compendiumSource`, and only the runtime-generated `_id` differs, which is too fragile to rely on.

## Design (owner approved 2026-12-21)

1. **Adopt an existing Invisible as the natural one.** The creature's reviewed Natural Invisibility text says it is naturally Invisible. For a table-matched creature entering combat, an Invisible already present is treated as that ability's condition. The module sets the flag `{addedByModule: false, adopted: true, combatId}`. A creature without it gets the module-added condition as before.
2. **Reveal and restore keep their shape.** `revealForFrighten` accepts `addedByModule` or `adopted`, removes the condition and sets `frightenRevealed`. `restoreInvisibility` at the start of its next turn re-adds it, as for the Saggorak group.
3. **Recorded deviation from #2874.** A GM-applied Invisible on a poltergeist is no longer "kept and left alone". Frighten's text, "The poltergeist becomes visible", is unqualified, so Frighten removes any Invisible condition on it and the next turn restores one. The creature ends up Invisible either way; the card says so.
4. **No re-adoption of a revealed creature.** A creature with a `frightenRevealed` record is not adopted again.
5. **Left to the GM.** An Invisible from a spell with its own duration expires on its own timer; after the restore, the module's condition stands in for it.

## Tests (live-shaped)

- A creature with the shipped item (`_id` `cEtedKLuFRVTGjvK`) is adopted and flagged `adopted`; Frighten is offered and reveals it.
- The next turn's start re-adds Invisible.
- A creature without the item still gets the module-added condition.
- A defeated combatant is not restored.
- An unlinked token actor and a world actor both carry the live item shape.
- A changed ability text still disables the entry.

## Architecture impact

None.

## Deployment impact

World reload.
