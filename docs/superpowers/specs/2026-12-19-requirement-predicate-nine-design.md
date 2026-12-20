# The nine requirement-predicate abilities (#3041)

Refs #3041, #1586, #1685, #1684, #1759, #1590, #982, #1574. Builds on `docs/superpowers/specs/2026-10-09-ai-npc-corpse-abilities-design.md` (the reviewed corpse table `scripts/npc-corpse-table.mjs`, once-per-corpse memory), `docs/superpowers/specs/2026-12-10-npc-drain-family-design.md`, `scripts/npc-ally-single-table.mjs`, `scripts/npc-marked-target.mjs`, `scripts/npc-own-state.mjs`, the grab store (`scripts/dungeon-strike-riders.mjs`) and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Nine abilities (18 creature rows) still carry a Requirements clause outside the closed predicate set although their capability tickets are closed, so the AI never offers them. Each text is reviewed here (pf2e 8.7.2) and either modeled or recorded as correctly never-offered with its reason. Whole-or-nothing applies.

## Review

**Modeled (two abilities, five creature texts):**

- **Consume Flesh** (Skaveling, Kanker, Ghast Cultist, Yurgak): the base corpse path (#982: adjacent to a corpse that died within the last hour, once per corpse) is built and pinned by `descriptionHash`, but these four texts differ from the pinned ghoul text.
  - Skaveling: "1d6 plus 1d6 for every 2 levels" is `1 + floor(level/2)` d6, which is 3d6 at level 5.
  - Kanker (7d6) and Ghast Cultist (5d6): the same sentence, plus an adventure-specific line (a trough of gore in area J12, a bowl of maggots in area J1).
  - Yurgak (7d6): "also absorbs a portion of the memories... at the GM's discretion, and also gains a +1 status bonus to all skill checks for 1 minute".
  - Each gets a reviewed corpse entry with its heal read from the text. Yurgak gets a 1-minute +1 status skill-check effect, as #982's Feed gets its timed buff; the memory sentence goes on the chat card as narrative.
- **There, There** (Demom): "Requirements: the demom has a creature Grabbed. Effect: ... restoring 10 Hit Points to the creature." The grab store knows who the demom holds, so it is a heal of 10 on the held creature and nothing else.

**Correctly never-offered (seven abilities and one Consume Flesh text):**

- **Drain Thoughts** (Kemnebi, Taviah, two vetalarana): the user "views one of the victim's memories", a benefit the module cannot give, so the completeness rule fails (#1684).
- **Drain Qi** (Kannijo, Minister of Tumult, Provincial Jiang-shi): the victim "can spend 1 Focus Point" if it can cast "ki spells", and no spell in the pf2e packs carries a qi or ki trait, so the module cannot tell (checked and decided in #1684).
- **Drink Blood** (Zinogyvaz): she "may inject the victim with vampire drider venom", and `data/npc-afflictions.json` holds no such entry. The rest is the modeled drink shape, but the venom is a benefit the module cannot give.
- **Absorb Memories** (Leng Ghoul): the corpse must be "a creature that retains flesh on its bones", which no corpse record identifies; offering it on any corpse would over-offer.
- **Restore My Masterpiece** (Fleshwarper): the target is an "aberration or creature they modified using fleshwarping", and no actor data names the modified creatures; an aberration-only filter would be incomplete (#1759).
- **Hunter's Onslaught** (Monster Hunter): "favored game" names no readable predicate, the allies' half bonus has no mechanism, and the Fascinated condition and 10 temporary HP are not run by the marked-target family (#1590).
- **One for All** (Musketeer): an adjacent-ally bonus that stacks across creatures to +2, judged as creatures move; the module has no adjacency aura with stacking.
- **Consume Flesh, Canker Cultist's text:** its second source is "a specially prepared lump of decaying flesh", for which the module has no item.

## Design

1. Consume Flesh (four texts) and There, There are modeled as above: each entry hash-pinned, whole-or-nothing, with the text-derived numbers in the entry and a real-text fixture.
2. The audit lists each never-offered ability with its reason; the golden `tests/fixtures/npc-self-ability-audit.json` fails on a changed text; the reasons are written next to the existing entries in code.
3. The tracker #1586 closes once the plan for this ticket is merged, because every one of the nine now has a recorded outcome.
4. Left out: a Drain Qi qi/ki identification and a Zinogyvaz venom entry; each can be ticketed later if wanted.

## Owner-review points

Kanker and Ghast Cultist: the corpse path is accepted and the adventure-area line (a second feeding spot in one location) is recorded as not modeled, because it adds an opportunity the module cannot represent and never changes what the modeled part does; the strict alternative is leaving both out. There, There heals the creature the demom holds; whether the AI chooses it is the model's decision.

## Testing

Each of the four Consume Flesh texts matches its entry by hash and heals by its own dice (Skaveling's 3d6 from its level); a once-per-corpse repeat is refused; Yurgak's effect applies for 1 minute; a changed text disables an entry. There, There is offered only while the demom holds a creature, heals that creature 10 and nothing else, and never targets an unheld creature. Each never-offered row stays unoffered and the golden fails on a changed text. Fixtures carry the live shape of the corpse records and the grab store as well as plain objects.

## Architecture impact

None expected.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.
