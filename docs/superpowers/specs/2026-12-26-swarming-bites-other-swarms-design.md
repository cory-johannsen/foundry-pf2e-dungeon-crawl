# Swarming Bites rows for the other swarms (#2993)

Refs #2993, #2799, #2370, #2367. Date 2026-12-26. Its parent #2799 is built (`scripts/swarming-bites.mjs`, `data/npc-swarming-bites.json` with Mandragora Swarm and Flea Swarm).

## Re-derived from the pack (pf2e 8.7.2)

40 creatures carry a Swarming Bites item (not "about thirty"). Mandragora Swarm and Flea Swarm are done; King of Biting Ants is not an area bite (it has no cost; it is a Clumsy rider on its persistent damage). That leaves **37 rows**. All the texts were read.

## Design (owner approved 2026-12-26)

One reviewed row per creature, pinned by `descriptionHash`, with the row schema grown by optional fields. Rows with none of them stay exactly as Mandragora and Flea are today.

New optional row fields: `damage` becomes a list (formula, type, optional `persistent`); `audience` (`enemies` by default, or `all`); per-degree results (`degrees: { failure: { conditions, persistent }, criticalFailure: { ... } }`); `tempHpFromDamage`; `untilHealed` on a condition; `gmNote`.

### The 37, by shape

| Shape | Creatures |
|---|---|
| Plain damage, enemies only (5) | Cockroach, Hoarding Bat, Locust, Ravenous Locust, Vibrant Pup |
| Plain damage to "each creature" (3) | Monkey, Tern Flock, Sportlebore. The text says "each creature", so `audience: all`: allies in the space are hit too |
| Extra damage inside the basic save (3) | Krooth Hatchlings (+1d4 bleed), Sarcovalt (4d6 piercing + 2d4 persistent bleed), Gibtas Spawn (2d8 piercing + 1d6 acid, plus 1d4 persistent acid on a failure) |
| Condition on a failed save (8) | Ice, Bore, Lava, Necral and Mage-Eater Worms (Sickened 1), Silverfish (Sickened 1, Fortitude), Bhanyada (Slowed 1 for 1 round), Bejeweled Rat (Clumsy 1 for 1 round) |
| Critical-failure results (2) | Abyssal Bunny (Clumsy 1 on a critical failure), Vicious Abyssal Bunny (Clumsy 1 for 1 round on a failure, plus 1d6 persistent bleed on a critical failure) |
| Persistent on a failure (1) | Riptide Octopus (1d4 piercing, plus 1d4 persistent piercing on a failure) |
| Afflictions (10 creatures, 9 new reviewed entries in `data/npc-afflictions.json`) | Spider and Weak Spider (spider swarm venom), Centipede (centipede swarm venom), Rat (putrid plague), Partially Decomposed Rat (zombie plague), Skeletal Rat (ravenous sickness), Fen Mosquito (pyrexic malaria, plus 1d4 bleed on a failure), Bone Skipper (marrow rot), Tick (tick fever), Karumzek (karumzek venom). The stage texts are real items on those NPCs; none is in the table yet |
| Army Ant family (3) | Army Ant, Vicious Army Ant, Apocalypse Ant: Clumsy 1 for 1 round (1 minute on an Apocalypse critical failure), with "flat DC 5 on concentrate or manipulate or the action is lost" as a GM note |
| Young Bloodseeker (1) | 1d8 piercing + 1 bleed, temporary HP equal to the damage dealt, Drained 1 until healed (`untilHealed`, #2367) |
| Skin Beetle (1) | 5d6 piercing; a failure also takes 1d4 bleed and is Clumsy 1 while it is bleeding |

### GM notes (flagged for the owner)

Army Ant's lost-action rider; Mage-Eater's counteract check against one spell; Tick's "Cling"; Skin Beetle's Clumsy that ends with the bleed. Each applies the modelled part and whispers the rest, as in the #3924 rows. If a swarm that only half works should not be offered, those rows move to never offered.

### My readings

Skin Beetle's "1d4 bleed" is persistent (its Clumsy lasts "as long as it's taking bleed damage"). The worms' Sickened has no stated duration, so it carries none.

## The ratchet

`tests/fixtures/swarming-bites-review.json` lists all 40 creatures as `done`, `row`, or `not an area bite`. A test fails on a new pack swarm that is not listed and on a hash that no longer matches.

## Plan Task 1

Confirm the row validator and the executor can carry per-degree results, persistent damage and `audience: all`, and where each affliction's save DC and onset are stored.

## Left out

Swarms are excluded from generated encounters, so this matters only when a GM places one; modelling the GM-note riders.

## Tests (live-shaped)

A live swarm NPC and unlinked enemy and ally tokens in its space, through `executeSwarmingBites`:

- each shape resolves its per-degree result;
- an "each creature" row hits an ally and an "each enemy" row does not;
- persistent damage is applied as persistent with the right multiplier;
- an exposure is recorded for each new affliction;
- the Bloodseeker's temporary HP and Drained until healed;
- Mandragora and Flea are unchanged;
- the ratchet fails on a missing creature.

## Architecture impact

None beyond rows and the executor's schema.

## Deployment impact

World reload (data and module code).
