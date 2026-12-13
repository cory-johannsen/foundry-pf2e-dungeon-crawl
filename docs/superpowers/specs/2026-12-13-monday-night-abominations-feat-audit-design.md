# Feat audit for the Monday Night Abominations characters (#2569)

Refs #2569, stays open as the tracker. Owner request (2026-12-12): "audit all feats of the players in Monday Night Abominations and make sure they are automated in combat". Compendium ids and texts are from pf2e 8.7.2; the roster was read from the world's actor database (a read-only copy; the live files were not touched).

## Roster

Five player characters, all level 2, 60 feat-type items (51 distinct entries; some are listed twice on one sheet, such as Shield Block as a general feat and a class feature):

- Griffith VanMercer: Fighter, Human (Versatile Human).
- Renjiro "Itchy": Ranger, Tengu (Dogtooth Tengu).
- Father Threepwood: Cleric (Warpriest), Human (Skilled Human).
- Herman Brightshield: Champion (Redeemer), Human (Nephilim).
- Badoink Kizzler: Monk, Dwarf (Strong-Blooded).

## Approaches

1. **The spec delivers the audit for these five characters plus a reusable method (chosen).**
2. Method only; a later ticket does the audit. Leaves the roster unread and delays the gap tickets. Rejected.
3. An automatic audit on every level-up. A new mechanism and an open question on the ticket. Rejected.

## Method

One row per distinct entry: its compendium source, who has it, its action type (`system.actionType` and `system.actions.value`), then a status from the evidence, checked in this order:

- **System:** the item's own `system.rules` do the work through pf2e (`DamageDice`, `FlatModifier`, `Strike`, `ItemAlteration`, `GrantItem`, `ActiveEffectLike` and the like).
- **Module:** this module's code or data handles it, named by file.
- **Note only:** the rules are a `Note` that prints a reminder and applies nothing (counted as a gap).
- **Not combat:** out-of-combat or downtime, with the reason.
- **Gap:** an action, reaction, stance or effect that nothing automates.

For a human player "automated" means the module prompts, applies and rolls it; for an AI-controlled player it means it is offered as a candidate. A row that already has a ticket links it instead of filing a duplicate. Each gap becomes its own ticket, filed by the reporter, and I cite the numbers it returns. Per-feat live verification is each gap ticket's own plan, with a read-only query against the live world, since a feat's live shape (Set versus Array, flags versus system data) can only be checked there.

## Audit table

Statuses are a first pass from the pack text, the item's own rule elements and a search of `scripts/` and `data/`; the plan for each gap ticket confirms its row.

| Feat | Category | Who | Type | Status | Evidence | Note |
|---|---|---|---|---|---|---|
| Additional Lore | skill 1 | Renjiro | passive | Not combat | no rules |  |
| Adopted Ancestry (Hobgoblin) | general 1 | Griffith | passive | System | ActiveEffectLike, ChoiceSet |  |
| Archer Dedication | class 2 | Renjiro | passive | System | CriticalSpecialization, MartialProficiency |  |
| Battle Medicine | skill 1 | Father,Griffith | action 1 | Gap | no rules | 1-action healing skill action; no module handling |
| Cat Fall | skill 1 | Badoink | passive | Gap | no rules | passive; should reduce fall damage in the module's fall code (area-move.mjs) and does not |
| Cause | classfeature 1 | Herman | passive | System | ChoiceSet, GrantItem |  |
| Champion's Aura | classfeature 1 | Herman | passive | Module | aura-overlay.mjs, npc-reactions-ally.mjs |  |
| Clan Dagger | ancestryfeature 1 | Badoink | passive | System | ChoiceSet, GrantItem, RollOption |  |
| Cleric Spellcasting | classfeature 1 | Father | passive | System | no rules |  |
| Deadly Simplicity | class 1 | Father | passive | System | ItemAlteration |  |
| Defensive Advance | class 1 | Herman | action 2 | Module | defensive-advance.mjs |  |
| Deific Weapon | classfeature 1 | Herman | passive | System | ItemAlteration, MartialProficiency, Strike |  |
| Deity (Champion) | classfeature 1 | Herman | passive | System | ActorTraits, AdjustStrike, ChoiceSet, GrantItem |  |
| Deity (Cleric) | classfeature 1 | Father | passive | System | ActiveEffectLike, ActorTraits, ChoiceSet, GrantItem, Strike |  |
| Devoted Guardian | class 2 | Herman | action 1 | Gap | no rules | 1-action reaction-like stance of guarding an ally; nothing in the module handles it |
| Devotion Spells | classfeature 1 | Herman | passive | System | no rules | focus spells are native; npc-marked-target-* code also exists |
| Divine Font (Healing) | classfeature 1 | Father | passive | System | ChoiceSet |  |
| Doctrine | classfeature 1 | Father | passive | System | ChoiceSet, GrantItem |  |
| First Doctrine | classfeature 1 | Father | passive | System | GrantItem |  |
| First Doctrine (Warpriest) | classfeature 1 | Father | passive | System | ActiveEffectLike, GrantItem |  |
| Flurry of Blows | classfeature 1 | Badoink | action 1 | Module | flurry-of-blows.mjs |  |
| Halo | ancestry 1 | Herman | passive | System | RollOption, TokenEffectIcon, TokenLight |  |
| Healing Hands | class 1 | Father | passive | System | DamageDice |  |
| Hunt Prey | classfeature 1 | Renjiro | passive | Module | npc-marked-target.mjs, targeted-feat-actions.mjs |  |
| Hunter's Edge | classfeature 1 | Renjiro | passive | System | ChoiceSet, GrantItem |  |
| Improvise Tool | skill 1 | Renjiro | passive | Not combat | no rules |  |
| Intimidating Glare | skill 1 | Griffith | passive | Not combat | no rules | the Demoralize use is the system's own action |
| Intimidating Strike | class 2 | Griffith | action 2 | Module | feat-action-shapes.mjs, dungeon-combat.mjs |  |
| Monster Hunter | class 1 | Renjiro | passive | Gap | no rules | passive with no rules; the audit decides whether it is combat or Recall Knowledge only |
| Mountain Stance | class 1 | Badoink | action 1 | System | selfEffect `Stance: Mountain Stance` (Strike, FlatModifier, DexterityModifierCap, AdjustModifier) | the system applies the effect; module additions (requirement, Reposition and forced-movement bonus, Flurry and Stunning Blows) are #2587 |
| Natural Skill (Acrobatics) (Occultism) | ancestry 1 | Father | passive | System | ActiveEffectLike, ChoiceSet |  |
| Natural Skill (Nature) (Deception) | ancestry 1 | Father | passive | System | ActiveEffectLike, ChoiceSet |  |
| No Cause for Alarm | skill 1 | Herman | action 3 | Gap | no rules | 3-action aura-style calming action; unhandled |
| Outwit | classfeature 1 | Renjiro | passive | System | FlatModifier, ItemAlteration |  |
| Panic the Dead | class 2 | Father | passive | Gap | Note | rules are a Note only, so nothing applies |
| Pickpocket | skill 1 | Renjiro | passive | Not combat | no rules |  |
| Powerful Fist | classfeature 1 | Badoink | passive | System | ItemAlteration, Strike |  |
| Quick Repair | skill 1 | Herman | passive | Not combat | no rules |  |
| Reactive Strike | classfeature 1 | Griffith | passive | Module | agent-candidates.mjs, dungeon-combat.mjs |  |
| Redemption | classfeature 1 | Herman | passive | Module | dungeon-combat.mjs, npc-reactions.mjs |  |
| Remorseless Lash | ancestry 1 | Griffith | passive | Gap | Note | rules are a Note only, so nothing applies |
| Rock Runner | ancestry 1 | Badoink | passive | System | AdjustDegreeOfSuccess, Note | AdjustDegreeOfSuccess plus a Note; the audit confirms the Note part |
| Sharp Beak | ancestryfeature 1 | Renjiro | passive | System | Strike |  |
| Shield Block | general 1 | Father,Griffith,Herman | reaction | Module | reaction-intercept.mjs, strike-equipment-riders.mjs |  |
| Stunning Blows | class 2 | Badoink | passive | Module | stunning-blows.mjs |  |
| Tattoo Artist | skill 2 | Badoink | passive | Not combat | no rules |  |
| Tengu Lore | ancestry 1 | Renjiro | passive | System | ActiveEffectLike, GrantItem | lore part is not combat; the rest is rule elements |
| Terrain Expertise (Swamp) | skill 1 | Father | passive | System | ChoiceSet, FlatModifier |  |
| Vicious Swing | class 1 | Griffith | action 2 | Module | vicious-swing.mjs |  |
| Warpriest | classfeature 1 | Father | passive | System | ActiveEffectLike |  |
| Warpriest's Armor | class 2 | Father | passive | System | ActiveEffectLike |  |

## Result

Of 51 distinct entries: 28 are done by the system's own rule elements, 10 by this module (38 automated), 6 are not combat, and 7 are gaps. (An earlier summary to the owner said 38, 7 and 7 before an arithmetic slip, then 37, 6 and 8; Mountain Stance moved from Gap to System on #2587's finding. The table is the authority.)

## Gap tickets

The reporter files one ticket per gap (Mountain Stance, #2587, is kept as a ticket for its module-side additions), each citing the pack text and its row: Devoted Guardian, Battle Medicine, No Cause for Alarm, Panic the Dead, Remorseless Lash, Cat Fall, Monster Hunter. Where one already has a ticket, the row links it.

## Re-running the audit

A documented procedure the owner invokes at a level-up or when a character joins: read the world's actors read-only, list the distinct feats, classify each by the method, and file tickets for the new gaps. A script that reads the roster may be committed under `tools/` by the plan if the owner wants it.

## Owner-review points

The row classification is this spec's call from the evidence; please skim the gap list.

## Architecture impact

None.

## Deployment impact

None: this spec and the audit change no installed file; each gap ticket carries its own.
