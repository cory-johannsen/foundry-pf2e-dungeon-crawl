# Basic-save bursts with a condition or persistent damage on a failure (#3649)

Refs #3649, #3481, #3647, #3653, #3718, #3447. Date 2026-12-25.

## What the 12 texts add (pf2e 8.7.2)

| Text | Carriers | On a failure | Use frequency |
|---|---|---|---|
| Admonishing Hymn | Angelic Chorus | Critical failure: Deafened for 1 minute | none |
| Exploding Red Breath (4 texts, 1d6 to 4d6) | Underworld dragons and archdragons | Failure: also persistent fire damage; 1d4-round recharge | none |
| Impaling Barrage | Vordine Legion | Failure: Clumsy 1 until the start of the legion's next turn; critical failure: Clumsy 2 | none |
| Stop Where You Are | Dottari Excruciator Division | Failure: -10 ft circumstance penalty to Speeds for 1 round; critical failure: also Immobilized (Escape DC 25) | none |
| Tremor | Mountain Guardian | Critical failure: Prone; the area is difficult terrain until the start of the guardian's next turn | none |
| Firecracker Salvo | Bill-Band | Failure: Dazzled for 1 round | once per round |
| Grem-a-pult | Gremlin Swarm | Critical failure: Clumsy 1 for 1 round; the swarm then loses 1d4 Hit Points | once per round |
| Storm of Paper | Willowshore Waldgeist | Critical failure: Slowed 1 for 1 round | once per day |
| Pistol Salvo | Black Powder Crew | Critical failure: 10 extra piercing damage after doubling; each creature uses the weaker of its piercing or bludgeoning resistance or immunity | once per 10 minutes |

## What the code has

The hazard degree-row vocabulary (#3447, `scripts/hazard-routine-save.mjs`) already applies per-degree conditions with durations, penalties and persistent damage (`addPersistentDamage`, the condition pf2e itself builds). The burst executor (`scripts/npc-basic-burst-execute.mjs`) rolls a basic save per creature and has no per-degree rider. Use frequency is not read by the burst family (#3653), so any text with a frequency waits on it.

## Design (owner approved 2026-12-25)

1. **A `riders` field on a burst row** with `fail` (a failure or a critical failure; RAW "fail" includes both) and `criticalFailure` (critical failure only) lists, in the hazard vocabulary: `{ condition: { slug, value?, duration } }`, `{ penalty: { type, value, selectors, duration } }`, `{ persistent: { formula, type } }`. If both lists name the same condition, the critical failure's value replaces the failure's (Impaling Barrage). The executor applies them after the damage, per creature, from that creature's own degree.
2. **Durations:** seconds (1 round, 1 minute), `untilSourceTurn` (Impaling Barrage; reuses the expiring-effect builder of #3627 and #3610), or none for Immobilized (the card states the Escape DC). The plan checks that the AI offers Escape for Immobilized.
3. **A `selfHpLoss` rider** for Grem-a-pult: the swarm "loses 1d4 Hit Points" once after the burst. This is HP loss, not typed damage, so no resistance applies. The plan reads how the troop or swarm combatant takes it.
4. **Tremor's terrain sentence is a `gmNote`** (the #3647 mechanism): the use whispers the burst centre, radius and "difficult terrain until the start of the guardian's next turn" to the GM. An automated area waits on #3718.
5. **Rows now (8 texts):** Admonishing Hymn, Exploding Red Breath (4), Impaling Barrage, Stop Where You Are, Tremor. Exploding Red Breath also uses #3647's `recharge` field, so #3647 lands first.
6. **Rows waiting on #3653's frequency capability (3 texts):** Firecracker Salvo, Grem-a-pult, Storm of Paper. Their riders are covered here; the rows are added when #3653 lands, since an unlimited once-per-day ability would be wrong.
7. **Left as a GM card (explicit decision): Pistol Salvo.** "Each creature uses the weaker of its resistance or immunity to piercing or bludgeoning" rewrites the target's resistances for the damage, which the damage path cannot do; it also has a frequency. The reporter is asked to ticket a per-use resistance override.
8. **Audit:** `tools/audit-basic-burst-saves.mjs` recognises these rider shapes; the 8 texts move to covered, the 3 to "waiting on frequency", and Pistol Salvo stays uncovered.

## Tests (live-shaped)

Unlinked carriers from the pack items (Angelic Chorus, a Vordine Legion, a Mountain Guardian, Underworld Dragon (Young)):

- A failure gives Clumsy 1 and a critical failure Clumsy 2; the Clumsy 1 expires at the start of the legion's next turn.
- Persistent fire applies only on a failure or worse, never on a success.
- A critical failure of Stop Where You Are gets the Speed penalty and Immobilized; a plain failure gets the penalty only.
- The Tremor whisper goes to the GM only.
- A creature immune to the condition takes none of it; a changed pack text disables the row.

## Architecture impact

`scripts/npc-basic-burst.mjs` and its executor gain the `riders` field and appliers, importing the hazard rider helper. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
