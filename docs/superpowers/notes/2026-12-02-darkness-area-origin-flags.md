# Darkness area origin flags (live check for #1422 Task 0)

Captured 2026-12-03 from the live PF2ETest world (Foundry 14.368, pf2e 8.5.0) by building
the same Region payload pf2e's `placeRegionFromItem` builds (pf2e.mjs, `placeRegionFromItem`),
from a throwaway NPC (level 1, no spellcasting entry) holding the compendium Darkness spell
(`Compendium.pf2e.spells-srd.Item.4GE2ZdODgIQtg51c`). The temporary actor and Region were
deleted by id afterwards and the deletion was verified (no TMP actor, no regions on the scene).
Only the interactive placement step (`canvas.regions.placeRegion`) was bypassed; the payload
is otherwise pf2e's own, and the `origin` object came from the real `item.getOriginData()`.

## Document type

A spell area is a **Region** (`documentName: "Region"`), not a MeasuredTemplate. The system
creates it with `canvas.regions.placeRegion(...)`. A Region placed by the system has
`behaviors: 0` (no Template behavior) and one shape, `{ type: "circle", x, y, radius }`
(burst 20 ft -> radius 100 px on a 5 ft/50 px grid). The Region's `flags.pf2e.messageId` is the
chat message id when placed from a chat card (absent otherwise).

## Flag paths (all under `region.flags.pf2e`)

| Path | Value on the live Darkness Region |
|---|---|
| `areaShape` | `"burst"` |
| `origin.name` | `"Darkness"` |
| `origin.slug` | `"darkness"` |
| `origin.traits` | `["concentrate", "darkness", "manipulate"]` |
| `origin.actor` | **string actor UUID**, e.g. `"Actor.azQ5KocjfWwOLrbG"` (resolve with `fromUuid`) |
| `origin.uuid` | **string item UUID**, e.g. `"Actor.azQ5KocjfWwOLrbG.Item.NAGm722JTD4YI3iY"` |
| `origin.type` | `"spell"` |
| `origin.castRank` | `2` (the cast rank; heightened casts carry the heightened rank) |
| `origin.variant` | `null` |
| `origin.rollOptions` | array incl. `origin:item:darkness`, `origin:item:slug:darkness`, `origin:item:trait:darkness`, `origin:item:rank:2`, `origin:item:level:2`, `origin:item:area:type:burst`, `origin:item:area:size:20` |

The darkness trait is available three ways: `origin.traits` (contains `"darkness"`),
`origin.rollOptions` (`origin:item:trait:darkness`), and the item itself via `origin.uuid`.
Recognise a magical darkness area by the `darkness` trait on `origin.traits`, not by name.

## Rank and DC

- **Rank:** recoverable directly: `origin.castRank` (primary), falling back to
  `origin:item:rank:<n>` in `rollOptions`, then the spell item's level via `origin.uuid`.
- **Caster's spell DC:** **not stored on the Region.** It must be resolved from the origin
  actor: `fromUuid(origin.actor)` -> the spell item (`origin.uuid`) -> its spellcasting entry
  (`item.system.location.value` names the entry id) -> that entry's statistic DC.
  The throwaway NPC had no spellcasting entry (`spellDC: null`; `classDC.value: 15`), so the
  entry-statistic read could not be exercised live; **this step is implemented from source and
  needs verification on a real caster** (see below). Fallbacks per the plan: no resolvable DC
  -> `dc: null` (reaction not offered, per the plan's gate).
- **Missing caster:** if `fromUuid(origin.actor)` is null (caster deleted), `dc: null`; rank is
  still known from `origin.castRank`.

## Gaps for #1424

None blocking: type, darkness trait, rank and the caster/item UUIDs are all on the Region. The
spell DC needs one extra hop (actor -> spellcasting entry) and is not a flag.

## Still unverified live

- The spellcasting-entry statistic DC read on an actor that really casts Darkness.
- A Region placed interactively from a chat card (carries `messageId`; otherwise the same shape).
