# Blood Soak and Bloodletting (#2088)

Refs #2088, stays open as the tracker. Two audit rows had no owning ticket (from worker-1's #1699 report, refs #1699 and #1688). Icy Protection is split to #2149.

**Builds on:** #1685's corpse family (`docs/superpowers/specs/2026-12-10-npc-corpse-family-exceptions-design.md`, `scripts/corpses.mjs`), #1688's event log (`docs/superpowers/specs/2026-12-10-creature-event-log-design.md`, `scripts/creature-events.mjs`), #1699's reaction framework (`docs/superpowers/specs/2026-12-10-trigger-abilities-reaction-framework-design.md`, `scripts/npc-reactions.mjs`).

## Findings

The three audit names are different shapes:

- **Blood Soak** (Redcap and Carl the Cobbler, 1 manipulate action, 2 rows): "dips their cap in the blood of a slain foe. The foe must have died in the last minute, and the redcap must have helped kill it"; +4 status bonus to damage rolls for 1 minute. The Redcap Brigade's Blood Soak is a different text (a trigger with a bonus scaling with Bloody Reaping actions) needing troop-segment mechanics the module lacks.
- **Bloodletting** (the audit row is Father Skinsaw): "Trigger: adjacent to a creature that takes persistent bleed damage. Frequency: once per round. Effect: 40 temporary Hit Points for 1 minute." The other eight "Bloodletting" texts (Sea Devil, Hamatula, Witch's Eye and Gaze, Naptha) are passive riders with their own damage rule elements, or Naptha's different action, and are not audit rows.
- **Icy Protection** (Szvetneera, 2 rows): a spell-cast trigger plus a set of "her bodyguards" that no encounter data names. Split to #2149.

## Approaches

1. **Blood Soak and Bloodletting in one spec and one plan, Icy Protection split out (chosen).** Both read a memory the module keeps about earlier events and neither needs a new target model.
2. One ticket for all three audit rows. Blocks two buildable abilities behind a designation that does not exist. Rejected.

## Design

1. **Blood Soak (reviewed table entry pinned by `descriptionHash`).** 1 manipulate action; requirement: a slain enemy foe that died within the last minute and that the user helped kill; effect: +4 status bonus to damage rolls for 1 minute through the existing self-effect path. Death time: the corpse record already stores `diedAtWorldTime` and `corpseNear` supports a `maxAgeSeconds` window, so "died in the last minute" is `maxAgeSeconds: 60`. Helped kill: a new per-combat record on each creature of which combatants damaged it; every damage application adds the attacker's id, and when the creature dies the ids are copied into its corpse record as `helpedKillBy`. A new corpse predicate flag `helpedKillBySelf` reads it. Reach: the text states no distance; the action is treated as touching the corpse, so the requirement is a corpse adjacent to the user (the specifier's reading, flagged for owner review). Redcap and Carl carry the same text (Carl's says "its" for "their"), so there are two table rows pinned by their own hashes.
2. **Bloodletting (Father Skinsaw).** A reaction in #1699's framework, pinned by `descriptionHash`: trigger "adjacent to a creature that takes persistent bleed damage", once per round (the framework's per-round limit), effect 40 temporary Hit Points for 1 minute, never lowering existing temporary HP. A new trigger kind: a creature within 5 feet of the user took persistent damage of type bleed, fed by the system's damage-taken message when the persistent damage is applied. The plan verifies against live message data that the message carries the persistent flag and the damage type; if it does not, the ability is left out and listed.
3. **Left out.** Icy Protection (#2149: needs a bodyguard designation like #2012's). The Redcap Brigade's Blood Soak (troop segments are not modeled). The other eight Bloodletting texts are passive riders or belong to #1763's strike-shape family.
4. **Audit.** The ticket map in `tools/npc-self-audit.mjs` (lines 198 and 199) is re-pointed: Blood Soak and Bloodletting to #2088, Icy Protection to #2149. The fixture moves accepted rows to modeled.

## Testing

A foe killed 30 seconds ago by the user is eligible and one killed 90 seconds ago is not; a foe the user never damaged is not; a foe the user damaged but another killed is; the corpse must be adjacent and an enemy; the +4 status bonus lasts 1 minute. For Bloodletting, a persistent bleed tick on an adjacent creature grants 40 temporary HP and one on a non-adjacent creature or of another damage type does not; the once-per-round limit holds; existing temporary HP is never lowered. Hash pins and the audit fixture.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
