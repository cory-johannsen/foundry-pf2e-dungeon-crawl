# Otari Ilvashti's Infested Shadow (#3743)

Refs #3743, #3665, #3562. Date 2026-12-26.

## What exists today

- Pack text (`abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti.json`), Infested Shadow (item action count 2, traits divine and teleportation; the earlier "1 action" was a misreading, so the cost is read from the item): "Otari fades away, momentarily emerges from the shadow of another creature within 30 feet, and makes a ghostly hand Strike against a single target within reach of this creature (but not against the creature whose shadow he infests). On a successful Strike, the target is also Off-Guard until the start of Otari's next turn. Otari then reappears at his starting point. The creature whose shadow Otari infests is exposed to filth fever."
- Ghostly Hand is a melee Strike (agile, finesse, magical) with no reach trait (5 ft). Otari's Filth Fever item is Fortitude DC 25; the `filth-fever-dc25` row exists in `data/npc-afflictions.json` (#3562).
- The Strike-disease spec (#3665) left this as a GM card. The pieces exist separately: `npcStrikeSeries`, `applyNpcAbilityDegree` (Off-Guard with an `actorNextTurnStart` duration) and `applyExposure`. No ability teleports to a creature, Strikes a different target and returns.

## Design (owner approved 2026-12-26): a reviewed offering row

1. **Reading of "this creature":** the Strike's target must be within Otari's reach of the host's square (the host is the only other creature named; the Strike comes from its shadow). The Strike is measured from there, not from Otari's start.
2. **The offer picks a (host, target) pair.** The host is another creature within 30 feet of Otari; the target is a different creature within 5 feet of the host. AI tuning, for the dispatcher to accept: the host is a foe only (the text allows any creature, but the exposure should land on an enemy); the target is the one the AI would Strike anyway; among hosts, one not already carrying filth fever first, then the nearest to Otari.
3. **No valid pair means not offered,** and nothing is spent: the Strike is the ability's point.
4. **Execution.** Otari makes one Ghostly Hand Strike at the target from the host's square. No token moves, so no hazard or zone triggers and "reappears at his starting point" needs no work (teleportation provokes no reactions). On a hit or critical hit the target gets Off-Guard until the start of Otari's next turn (`applyNpcAbilityDegree`, `actorNextTurnStart`). The host is exposed through `applyExposure` with `filth-fever-dc25`, so a disease-immune host is skipped and an already-affected host follows the existing branch. A miss still exposes the host.
5. **Plan Task 1** checks whether `npcStrikeSeries` (through its `extras`) can take an origin override for reach and cover. If not, the plan moves Otari's token to a free square beside the host with a `displace`, Strikes, and moves him back as one step, and says so.
6. **The row is hash-pinned** to the item text; changed text disables it.
7. **Left out:** other Strike-disease carriers (#3665) and an ally as host.

## Tests (live-shaped)

The real Otari Ilvashti on an unlinked actor.

- A foe host 20 ft away with a second foe beside it: the ability is offered at cost 2.
- A hit gives Off-Guard on the target until Otari's next turn start and exposes the host; a miss gives no Off-Guard and still exposes the host.
- A target equal to the host, or beyond the host's reach, is not a pair.
- No pair: nothing offered, nothing spent.
- A disease-immune host is exposed without effect.
- Changed text disables the row.

## Architecture impact

A new leaf and a table row, wired through the existing self-ability vocabulary. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
