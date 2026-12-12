# NPC save abilities: the remainder below the #1352 cut-off (#1613)

Refs #1613, stays open as the tracker. Follow-up to #1352 (batch of #988).

**Builds on:** #935/#987's outcome grammars, #984's reviewed override table pinned by `descriptionHash`, and #1352's cut-off (`tests/fixtures/npc-save-ability-audit.json`, `remainder.ranked`). Texts are from pf2e 8.7.2.

## Scope

The audit fixture's remainder is 195 entries, almost all used by one creature: 106 `notOffered`, 43 `blockUnparsed`, 40 `inlineUnparsed`, 2 `targetFilter`, 2 `openEndedEffect`, 1 `randomTable`, 1 `inlineRoll`. Trample (#986) is excluded by the ticket, which leaves 194 abilities. Thrash (added by #1587) belongs here and is in class U; Project Terror has no text in 8.7.2 and is in class U. This spec classifies the remainder and sets the method for the batches that model it; it does not write the entries.

## Approaches

1. **The method plus a classification, with the entries done in batches (chosen).** Each batch is plan-sized and the owner approves its entries when it is planned, as #935 and #984 did.
2. Spec only the 43 `blockUnparsed` abilities now. Rejected: it leaves most of the umbrella unclassified.
3. Write every entry into the spec. Rejected: 194 entries are too long to review, and a screened entry needs its full text read in the plan.

## Design

1. **The rule.** An ability fits a reviewed override only if every degree is a per-degree condition or penalty, an immunity, a target filter or an optional shape. Anything else stays report-only until its own capability exists. A changed text disables an entry (`descriptionHash`).
2. **The classification** below is a first pass from the real texts. Each batch re-screens its entries against the full text before writing them, and a mismatch moves the ability to its right class.
3. **Batches.** Class A (30 abilities) is the first batches, about twenty at a time, in a reviewed table (`data/npc-save-overrides.json`) ranked by creature count; the owner approves the entries when each batch is planned. Class U is re-screened after A and what fits joins a later batch.
4. **Capability tickets, filed by the reporter:** class B (a Strike that carries a save on a hit), class C (move-through saves), class E (ongoing and indefinite effects), class F (conditions ended by Escape or Interact). Classes D, G and H map to #1105, #1762 and #1104, which exist; class I stays report-only by design with no ticket; class J is owned by the named tickets.
5. **Left out.** Nothing is dropped beyond the classes above; each is either batched, ticketed, owned or report-only by design.

## Testing

A test checks that every one of the 194 abilities is in the appendix exactly once. Each override entry is pinned and a changed text disables it. The fixture's remainder rows move to offered as batches land. Fixtures carry the live shape of the save outcomes. After each batch merges the ticket stays at `verification` for a live check of one ability from it. The umbrella closes when every class A and U entry is modelled or listed.

## Architecture impact

None for this spec. The batches add a data table.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.

## Appendix: first-pass classification

### A. Fits a reviewed override (per-degree conditions or penalties, immunity, target filter) (30)

Am I Pretty?, Blinding Mane, Confusing Display, Cruel Majesty, Dab, Derghodaemon's Stare, Drink Flesh, Even Now?, Fascinating Display, Frighten, Funereal Dirge, Intimidating Display, Light Flash, Light Pulse, Menacing Growl, Mesmerizing Melody, Otherworldly Laugh, Paralyzing Display, Piercing Shriek, Radiant Wings, Regal Shriek, Shameful Touch, Sickening Display, Sleep Gas, Soul Reflection, Spray Blinding Musk, Spray Musk, Stunning Screech, Torturous Buzz, Trumpet Blast

### B. A Strike that carries a save on a hit (16)

Aging Strikes, Calculated Blow, Concussive Blow, Create Boulder, Daeodon Charge, Exquisite Pain, Frightful Strike, Hat Toss, Isolating Lash, Ramming Speed, Shadow Chain, Shadowed Blade, Spectral Corruption, Stunning Flurry, Stunning Strike, Thundering Charge

### C. Saves against creatures a Stride or Fly passes through (12)

Awful Approach, Burning Rush, Captivating Dance, Choking Swoop, Devour All, Flying Wheel, Heavy Stride, Keelhaul, Rainbow Flight, Ravenous Void, Wailing Dive, Whilring Slice

### D. The effect is a named spell (#1105) (13)

Crew's Call, Desert Wind, Despairing Weep, Dominate, Draxie Dust, Furious Possession, Ghaele's Gaze, Light of Truth, Mass Laughter, Resize Plant, Specious Suggestion, Swear, Tormenting Dreams

### E. Curses and ongoing effects (unlimited duration, stacking, repeat saves, extends on reuse) (23)

All Becomes Flame, Beckoning Call, Bore into Brain, Braincloud, Brand of the Impenitent, Compel Condemned, Dancer's Curse, Death Grip, Devour Life, Dreadful Prediction, False Foe, Fiddle, Generate Sphere, Hurtful Critique, Isolating Words, Lamia's Caress, Luring Cry, Matriarch's Caress, Spray Pollen, Suspend Soul, Vanth's Curse, Worm Trill, Wrath of Fate

### F. Conditions ended by Escape or Interact (10)

Amber Strikes, Cone of Chalk, Hair Snare, Hydraulic Asphyxiation, Ravenous Earthunholy, Rootbound, Smother, Stick a Fork in It, Viscous Choke, Web Burst

### G. Lingering areas and zones (#1762) (8)

Captivating Pollen, Fume, Glowing Mucus, Hallucinogenic Cloud, Heliotrope, Redirect River, Scrabbling Swarm, Spotlight

### H. Forced movement (#1104) (4)

Enormous Inhalation, Forceful Winds, Hungry Winds, Treasure Dive

### I. Bespoke or report-only by design (36)

Bay, Blackaxe - Owner's Authority, Change Size, Collect Prayer, Consume Soul, Deadly Throw, Devour Soul, Drain Soul, Extract Memory, Fling, Gnaw, Howl, Incite Violence, Inexorable March, Infrasonic Moan, Invigorating Feast, Invigorating Passion, Isolate Foes, Landslide, Manipulate Luck, Mimic Shadow, Ominous Dreams, Painful Exhalations, Pose a Riddle, Reclaim Life, Sap Mind, Shape Flesh, Steal Memories, Temper thy Words, Temporal Strike, Thought Whispers, Transpose, Trap Soul, Whip Drain, Wicked Bite, Wrench Spirit

### J. Owned by another ticket (4)

Briar's Hold (#1980), Diplomatic Solution (#1903), Drain Blood (#2369), Light of Avarice (#2353)

### U. Unscreened: the first-pass snippet does not settle it; a batch reads the full text first (38)

Baffling Bluff, Baleful Shriek, Behold!, Bittersweet Dreams, Breath Weapon, Calcifying Cloud, Captivating Lure, Cytillesh Stare, Dance of Death, Dazzling Brilliance, Disturbing Vision, Draining Gaze, Dread Gaze, Drowning Touch, Eternal Fear, Euphoric Breath, Flashing Runes, Focused Gaze, Frightening Rant, Godslayer, Grizzly Arrival, Inflict Misery, Inflict Warpwave, Label Memories, Maddening Gibbers, Paralytic Fear, Pluck Dream, Project Terror, Shriek, Song of the Swamp, Soul Lock, Spore Domination, Spray Perfume, Warbling Song, Weep, Whip Tail, Whisper Earworm, Window to the Soul
