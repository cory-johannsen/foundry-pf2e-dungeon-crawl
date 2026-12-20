# Stance requirements for every stance a player enters (#3124)

Refs #3124, #2587, #2197. Builds on PR #3123 (`scripts/stance-guard.mjs`, `scripts/mountain-stance.mjs`; not merged when this was written), `scripts/combat-leaves-3.mjs` (the held-item reads) and `scripts/npc-prose-table.mjs` (`descriptionHash`).

## Problem

The #2587 guard enforces one stance at a time for every stance but a stance's own Requirements for Mountain Stance only. A player can apply the effect of any other stance (Crane Stance while armored, a shield stance with no shield) with no check.

## What the real texts say (pf2e 8.7.2)

45 stance feats and actions carry a Requirements line; Mountain Stance is the one already enforced. The system's own Stance trait text says: "A stance lasts until you get knocked out, until its requirements (if any) are violated, until the encounter ends, or until you enter a new stance". So requirements matter to enter and to stay, except Rough Terrain Stance, which says it is "only to enter".

## The 44 others

- **Unarmored only (16):** Crane, Dragon, Ironblood, Jellyfish, Kaiju, Rain of Embers, Reflective Ripple, Rushing Goat, Six Pillars, Sky and Heaven, Stoked Flame, Stunt Performer, Tangled Forest, Tiger, Twisting Petal, Wolf. Reuses `isUnarmoredForStance`.
- **Unarmored plus a weapon (2):** Monastic Archer (longbow, shortbow or a bow with the monk trait); Bullet Dancer (simple firearm or simple combination weapon).
- **Wielding a shield (4):** Cenotaph, Everstand, Paragon's Guard, Buckler Dance (a buckler).
- **Wielding weapons (12):** Lunging (a melee weapon); Point Blank (a ranged weapon); Multishot (ranged, reload 0); Haft Striker (a two-handed hammer, spear or polearm); Peafowl (a sword with the monk trait in one hand); Disarming and Dueling Dance (Fighter) (a single one-handed melee weapon and nothing else in hand); Dueling Dance (Swashbuckler) (only that, other hands free); Duelist's Form (only an Aldori dueling sword, hands free, not Fatigued); Twinned Defense (Fighter, Swashbuckler) (two melee weapons, one in each hand); Whirlwind (your staff, with the parry trait).
- **Armor or load (2):** Tenacious (wearing armor); Stellar Dance (not encumbered, not in medium or heavy armor).
- **A trait (1):** Defy Hell ("You aren't unholy"), read from the actor's traits.

That is 37 enforceable. **Not enforceable (7), recorded with reasons:** Anchor Stance ("in or under water": no per-token water reading), Forest's Heart and Jester's Gambol (attuned apparition skills), Intensified Element Stance (an elemental medicine record from daily preparations), Rough Terrain Stance (a terrain attunement benefit this turn), Spear of Doom (damage-type history plus Doomed), Unified Stance (the united companion's distance).

## Design

1. **Reviewed table** `data/stance-requirements.json`, keyed by the feat's slug and pinned by `descriptionHash` (a drifted text turns the entry off, as for Mountain Stance). Each entry lists predicates from a small closed vocabulary: `unarmored`, `wearingArmor`, `notEncumberedNoMediumHeavy`, `wieldingShield` (optional base item), `wieldingWeapon` (filters on melee or ranged, base items, group, traits, hands, reload), `onlyWielding`, `handsFree`, `notCondition`, `notTrait`. Mountain Stance's check keeps working and moves into the table.
2. **Pure evaluator** `scripts/stance-requirements.mjs` returns `{ ok, failed: [predicate...] }`, with `ok: null` when a value cannot be read, as `mountainStanceRequirement` does. `stance-guard.mjs` looks the stance up before its duplicate and replace logic: a failing requirement removes the new effect, ends nothing and whispers the message.
3. **Live shape read** (each with a live-shaped fixture; verified in the plan): worn armor via `actor.wornArmor`, else the equipped `armor` item with `carryType: "worn"`; shields via `actor.heldShield`, else a held `shield` item; held weapons as `itemTypes.weapon` with `system.equipped.carryType === "held"` and `handsHeld`, the reads `combat-leaves-3.mjs` uses for the AI; weapon facts from `system.group`, `system.traits.value`, `system.baseItem`, `system.range`, `system.reload.value`, `system.usage.value`.
4. **Message on failure**, in Mountain Stance's form: "Crane Stance needs you unarmored, but you are wearing armor, so the stance was not entered." It names the feat's own requirement and the failed fact. A value that cannot be read allows the stance and puts the existing "could not be read, check by hand" note on the card.

## Left out

Ending an active stance when its requirement is later violated (the trait text says it ends then; enforcing it needs a hook on equipment changes; the reporter tickets it), and the seven above.

## Owner-review points

None. Entering only is enforced, as the ticket asks, so the rule is half-enforced until the follow-up ticket exists.

## Testing

Each predicate passes and fails on a live-shaped actor (a worn-armor object, a held weapon with `handsHeld`, an `itemTypes` shape) and on the compendium shape; every table entry's hash matches its real feat (covered by #2197's check); a failing stance is removed and whispered; unreadable allows with a note; the seven stay unenforced. The plan waits for #3123 to merge.

## Architecture impact

New `scripts/stance-requirements.mjs`, imported by `stance-guard.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.
