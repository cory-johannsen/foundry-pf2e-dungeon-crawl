# Basic-save bursts whose area shrinks "by squares" (#3648)

Refs #3648, #3481, #3651. Date 2026-12-25.

## Finding

The "squares" wording is the segment rule the module already uses. The Troop Defenses glossary entry (pf2e 8.7.2, `PF2E.NPC.Abilities.Glossary.TroopDefenses`): a troop has four segments, each 10 ft by 10 ft (4 squares). Crossing the higher threshold leaves "three segments (12 squares)"; crossing the lower leaves "two segments (8 squares)".

All 14 texts (13 distinct abilities; Aim as One is on two creatures) read "reduced to 8 or fewer squares", so the area shrinks at exactly 2 or fewer segments. `whenSegmentsAtMost: 2` in the existing burst row already expresses it, and `burstFeetFor` already shrinks the burst from 10 ft to 5 ft on it. All carriers are troops (the `troop` trait), and the module reads their segment count from the system's thresholds as for Sacred Salvo.

Abilities and carriers: Aim as One (Planar Terra-cotta Squadron, Terra-Cotta Garrison), Bolt Barrage (Hryngar Breccia Squad), Cosmic Explosion (Soul Swarm), Fire Crossbows! (Angry Mercenary Squad, Gorumite Infantry, Mercenary Squad), Hurl Axes (Besieged Logging Crew), Missile Volley (Nightmarchers), Rain of Knives (Hana's Hundreds), Rain of Seeds (Leshy Mob), Rain of Splinters (Twigjack Bramble), Seed Volley (Harvest Regiment), Seiya! Soiya! (Dancing Night Parade).

## Design (owner approved 2026-12-25): rows plus one validator guard

1. **Thirteen hash-pinned rows** in `data/npc-basic-burst-saves.json`, each with `burst: [{ feet: 10 }, { feet: 5, whenSquaresAtMost: 8 }]` and a reviewer note "8 squares = 2 segments (Troop Defenses glossary)": Aim as One (two texts), Bolt Barrage, Cosmic Explosion, Fire Crossbows! (three texts), Hurl Axes, Missile Volley, Rain of Knives, Rain of Seeds, Rain of Splinters, Seed Volley.
2. **A validator guard.** `burst` entries accept an optional `whenSquaresAtMost`, only as a multiple of 4. The loader converts it to segments (squares / 4), so "12 or fewer squares" maps to 3 segments and a value such as 6 is rejected as off a segment boundary. A row may not carry both `whenSquaresAtMost` and `whenSegmentsAtMost` on one entry.
3. **Untyped damage and flat bonuses already work.** `(3d8+13)` and `untyped` pass the current validator, so Aim as One (Planar), Missile Volley and Rain of Seeds need no change.
4. **Seiya! Soiya! (Dancing Night Parade) stays a GM card for now.** It deals "3d10 sonic and 4d6 mental" to all creatures in the burst with a Will save: a second damage line no trait limits, the #3651 category. It is not on #3651's list because the audit gave each text only its first failing reason. The reporter is asked to note it on #3651; its row waits on #3651's spec.
5. **Audit.** `tools/audit-basic-burst-saves.mjs` learns the squares wording: the 13 texts move to covered, and Seiya! Soiya! is reported under "second damage line".

## Tests (live-shaped)

Unlinked troops from the real pack items (Terra-Cotta Garrison, Gorumite Infantry, Leshy Mob):

- At 4 and 3 segments the burst is 10 ft; at 2 segments it is 5 ft.
- An unreadable segment count gives the larger burst.
- `whenSquaresAtMost: 6` is rejected; 12 loads as 3 segments.
- A changed pack text disables the row.
- Seiya! Soiya! stays a card.

## Architecture impact

`scripts/npc-basic-burst.mjs` (validator, loader) and the audit tool, with no new import; `update-architecture-docs` only if the imports change.

## Deployment impact

World reload.
