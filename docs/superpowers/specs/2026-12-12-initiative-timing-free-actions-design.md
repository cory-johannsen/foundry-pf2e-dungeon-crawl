# AI NPC initiative-timing free actions (Read the Cards, Warning Hoot) (#2051)

Refs #2051, stays open as the tracker. Split from #1701 (and from #1699, which left these out). Tracker: #1587.

**Builds on:** `scripts/npc-ambush.mjs` (`applyInitiativeReactions`, called from the combat-start flow in `scripts/dungeon-combat.mjs`), the All This Has Happened Before precedent (#1026), and #987's roll-twice modifier. Texts are from pf2e 8.7.2. These abilities bypass `resolveReactions`: no round exists before initiative is rolled, so the new code runs in the initiative flow.

## The abilities

- **Read the Cards** (17 harrowkin, one identical text; free action): "The harrowkin is about to roll initiative. Roll 1d6 to determine a suit. The harrowkin gains the effects of the suit for 1 minute. If the suit matches the harrowkin's suit, the value is doubled." Hammers +2 status to damage rolls; Keys +1 status to AC; Shields fast healing 5; Books +1 status to skill checks; Stars +1 status to saving throws; Crown can reroll 1 check within the next minute and take the higher (a fortune effect).
- **Warning Hoot** (Stone-Breasted Owl, Aspect of Ruun; one text; free action): "The stone-breasted owl is about to roll a Perception or Survival check to determine initiative... granting each ally a +1 circumstance bonus to their initiative roll."

## Approaches

1. **The module rolls the d6 and builds its own effect from a reviewed six-suit table (chosen).** As far as the pack data reads, "Effect: Read the Cards" keys its rules off the harrowkin's own suit (the `harrow-suit` roll option set by its Harrowkin Suit item) and not the rolled suit, and has no rule for the Crown reroll, so it does not apply the suit the text says.
2. Create the pack effect as is. Smaller, but it would apply the wrong suit's bonus if that reading is right, and it cannot give the Crown reroll.

## Design

1. **Read the Cards.** A reviewed entry pinned by `descriptionHash` with a six-suit table. For each NPC harrowkin, before its initiative is rolled, the module rolls 1d6 publicly (1 Hammers, 2 Keys, 3 Shields, 4 Books, 5 Stars, 6 Crown) and creates an effect on it for 1 minute carrying the suit's value as a rule element (Shields as fast healing; Crown as #987's roll-twice-take-higher with a 1-minute window and one use). When the rolled suit matches the harrowkin's own suit (its `harrow-suit` roll option) the value is doubled: +4, +2, fast healing 10, +2, +2. Crown has no number to double and stays at one reroll (**owner-review point**). A harrowkin whose suit cannot be read is not offered. The plan's first step confirms on a live harrowkin what the pack effect actually does, as a gate; the design is revisited only if it applies the rolled suit correctly.
2. **Warning Hoot.** A reviewed entry pinned by `descriptionHash`. It triggers when the owl rolls Perception for initiative (what the module rolls for NPCs); an owl that rolls Stealth does not trigger it. Each of the owl's allies in the combat (not the owl) gets +1 circumstance to its initiative, added after the roll as All This Has Happened Before does, so ordering and ties match a bonus on the roll. Circumstance bonuses do not stack: an ally that already received a larger circumstance bonus to initiative (the anchorite's +4) keeps the larger and gets nothing more. The hoot is announced publicly.
3. **Where it runs.** A new step in `applyInitiativeReactions`: Read the Cards before the roll, Warning Hoot after the allies' totals are set, with the combat flag the existing bonus uses to avoid double application. It never throws; an error in one entry does not stop the others.
4. **Left out.** Nothing is dropped by this spec. The harrowkin's other family abilities are not part of #2051.

## Testing

Read the Cards: each of the six suits applies its value, the doubling applies on a matching suit, Crown gives one roll-twice-take-higher, the effect lasts 1 minute and an unreadable suit is not offered. Warning Hoot: +1 to every ally but the owl, no bonus when the owl rolls Stealth, no stacking over a larger circumstance bonus, and the final order matches a bonus on the roll. A changed text disables its entry. Fixtures carry the live shape of the harrowkin's suit item (a ChoiceSet selection and roll option) as well as the compendium shape. After merge the ticket goes to `verification`: a live harrowkin and a Stone-Breasted Owl entering combat, with the suit roll and effect, then the owl's allies' initiative.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
