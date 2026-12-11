# Triggered frenzies: Blood Frenzy and Poison Frenzy (#1669)

Refs #1669, stays open as the tracker. Capability ticket split from #1584 (`docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md`).

**Depends on:** #1668's rage table and `endRage` funnel (`docs/superpowers/specs/2026-12-10-npc-rage-frenzy-family-design.md`), #1699's trigger framework and its new `ownDamageDealt` trigger (`docs/superpowers/specs/2026-12-10-trigger-abilities-reaction-framework-design.md`), `scripts/npc-reactions.mjs`.

## Scope

Blood Frenzy (Bunyip, Saddleback Bunyip and the Sea Devils: 4 texts, 4 rows) and Poison Frenzy (Poison Eater). Free actions with the rage trait on a trigger. Blood Frenzy: the creature deals bleed damage to a living creature while not Fatigued or already in a frenzy. Poison Frenzy: it damages a creature while Consume Poison is in effect (the `consume-poison` roll option). The frenzy lasts 1 minute: +1 status to attack rolls and +4 status to damage rolls with the named attacks, temporary HP for the frenzy's duration, -2 status to AC, no voluntary stop, Fatigued after.

## Approaches

1. **Entries in #1668's rage table, fired by a decision-policy reaction on #1699's trigger (chosen).**
2. Policy `always`, as #1699's free benefits. Simpler, but a nearly dead creature would take -2 AC and a guaranteed Fatigued for a bonus it may not live to use. Rejected.

## Design

1. **Table entries.** Five entries in #1668's `data/npc-rage-abilities.json`, hand-entered and hash-pinned: Sea Devil Invader, Brute, Impaler and Baron Utomo (3-4): +1 attack and +4 damage with claws and jaws, 11 temporary HP; Sea Devil Scout: the same with 7; Sea Devil Baron, the Saboteur and Baron Utomo (5-6): the same with 15; Bunyip and Saddleback Bunyip: +4 damage with its jaws, no attack bonus, 8 temporary HP, -2 AC; Poison Eater: +1 attack and +4 damage with melee Strikes, 20 temporary HP, -2 AC. The cross-check against the item's own rule elements applies and a mismatch fails the test. The marker, `endRage` funnel, fatigue-after and can't-voluntarily-stop riders are #1668's.
2. **Triggers.** Each is a reaction definition in `npc-reactions.mjs` on #1699's `ownDamageDealt` trigger. Blood Frenzy: the damage dealt includes bleed damage to a living creature, including persistent bleed the creature caused if the damage event records its source; the plan confirms the source is recorded and otherwise restricts it to direct bleed damage and notes it. Poison Frenzy: damage dealt while the `consume-poison` roll option is on. Requirement: not Fatigued and not already in a frenzy, read from the rage marker and the Fatigued condition.
3. **Policy.** A decision, not `always`. When the trigger fires the AI is offered the frenzy with its costs and benefits described as in the other rage entries (-2 AC, no voluntary stop, Fatigued after; the damage and temporary HP gain). On a hybrid-decision timeout it uses the framework's existing default; the plan confirms what that is and, if it is not "decline", sets the entry's fallback to decline.
4. **Free action.** Both use #1675's free-action step and do not spend the creature's reaction.
5. **Audit.** The five rows move to modeled; #1584 stays the tracker.

## Testing

Each entry's numbers match its item's rules where they exist; the frenzy is offered on bleed damage to a living creature and not on other damage or a non-living target, and Poison Frenzy only with Consume Poison on; it is refused while Fatigued or already frenzied; an accept applies the marker, temporary HP and penalties and a decline or timeout does not; the frenzy ends after 1 minute, leaves Fatigued and cannot be dismissed; a free action does not use the reaction; the hash pins and audit fixture pass.

## Architecture impact

None expected: edits to existing files and rows in an existing table.

## Deployment impact

None.
