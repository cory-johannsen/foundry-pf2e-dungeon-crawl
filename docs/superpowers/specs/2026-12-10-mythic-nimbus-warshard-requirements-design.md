# Nimbus and warshard Requirements for five mythic feats (#1858)

Refs #1858, stays open as the tracker. Follow-up from #1117 and #1118.

## Problem

56 point-spending mythic feat rows do not parse. Five fail only on a Requirement the closed set does not model: Army of One and Shining Glory ("Your nimbus is active"), Athlete's Ally ("wielding your warshard weapon"), Throw and Catch ("wielding a melee warshard weapon"), and Writhing Runelord Weapon ("wielding a polearm or spear").

## Findings

- **Nimbus** is native: Ascended Celestial Dedication grants a toggleable roll option `ascended-celestial-nimbus`, disabled while `self:effect:channel-divine-spark` is present.
- **Warshard weapon** is not modeled by the system: the Dedication has the player choose one weapon (expert proficiency or better) at daily preparations, one at a time, and its rules only grant Call Warshard Weapon. The module must define where the choice lives.

## Approaches

Warshard weapon storage: a module flag on the weapon item with a GM control and a default (chosen by the owner); inferring the best wielded weapon each time (changes mid-fight, breaks "only one"); leaving it unmodeled.

## Design

1. **`nimbusActive`** reads the roll option `ascended-celestial-nimbus` (on, not disabled). Sheet-derived, so it lives with the stateless predicates in `npcSelfRequirementHolds`. A missing option is false (closed-world).
2. **`wieldingWarshardWeapon`** and **`wieldingMeleeWarshardWeapon`**: a wielded weapon carries the module flag `warshardWeapon: true`; the melee variant also needs a melee weapon. The existing wielding helper decides "wielded".
3. **Choosing the weapon.** A GM Token HUD action "Set warshard weapon" flags the chosen weapon and clears the flag on the actor's other weapons. Offered only to actors with Warshard Warrior Dedication. A character with the Dedication and no flagged weapon defaults, for AI-controlled characters, to its primary wielded weapon at expert proficiency or better; the default is marked as a default and the GM can override it.
4. **`wieldingWeaponGroup`** for "a polearm or spear": a predicate over the wielded weapon's `group` with `polearm` and `spear`. The builder confirms the group slugs against real items.
5. **Parser.** `scripts/marked-target-requirements.mjs` maps the Requirement text of the five feats to the new predicates, with the usual exact-text pinning.
6. **Audit and approval.** The audit moves the five rows from "requirement outside the closed set" to parsing through the existing shapes. The plan's last task posts the five rows on #1858 and #1117 for the owner's approval; none is enabled before then.

## Testing

Each predicate true and false; the default-weapon rule; one-at-a-time flag clearing; parser text for all five feats; the audit fixture change.

## Not included

The other 51 point-spending rows (new effect shapes, see #1118) and the 42 `mythicPointExcluded` rows.

## Architecture impact

Possibly a new `scripts/warshard-weapon.mjs` (the flag and the HUD action); if added, the plan refreshes `docs/architecture.md`.

## Deployment impact

None.
