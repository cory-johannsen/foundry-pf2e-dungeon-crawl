# Iron Command for NPC reactors (#4189)

Refs #4189, #3602, #1030, #1887, #4177, #4188. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

Iron Command never fires for the Tyrannical Interrogator, so #3602 check 2 (Prone seen from another troop segment) cannot run, and check 1 (a Quickened troop read) names no creature. The only `iron-command` def (`scripts/npc-reactions.mjs`) is the champion's: no `npcReactor`, so `collectChampionOptions` (`scripts/combat-leaves-3.mjs`) skips it for an NPC actor, and its trigger is the champion's aura.

## What the pack says (pf2e 8.7.2, read)

Tyrannical Interrogator (L5, `pfs-season-3-bestiary/3-04`): reaction, divine. Trigger "An enemy within 15 feet damages you" (no champion aura). The foe chooses: it kneels, dropping Prone as a free action; or it refuses and the interrogator deals `2d6` mental damage to it (no save named). Either way the interrogator's Strikes against the triggering creature deal 1 extra damage until the end of its next turn; it chooses spirit or void each time. Seldeg Bhedlis (L20, 6d6, 3 extra) and Seldeg Bheldis (L17, 5d6, 3 extra) have the same shape. Drustan (L14) differs (every enemy within 15 feet chooses, persistent spirit damage, always spirit extra damage).

## Design

1. **Reviewed row `iron-command-npc`** in `npc-reactions.mjs`, on the #1887 pattern: pinned by `descriptionHashes` (the Interrogator and the two Seldeg texts), `triggers: ["enemyDamagesSelf"]`, `kind: "selfChoice"`, `enemyChoice: "ironCommand"`, `npcReactor: true`, plus `withinFeet: 15` measured from the reactor to the damaging enemy. `collectChampionOptions`' `bothWithinFeet` branch rejects self rows, so a small branch handles `withinFeet`. Dice and extra damage are read from the item's own text (`readIronCommandNumbers`, like `readGlimpseNumbers`); an unreadable text is never offered.
2. **The champion row is unchanged**: its aura trigger, level table and Champion's Extra Damage effect.
3. **Execution** reuses `executeIronCommand` (`combat-base-reactions.mjs`) with the row's numbers instead of the level table. Kneel applies Prone, Refuse deals the mental damage, as today. The extra-damage effect carries the text's number and the chosen type. The reaction is spent, and it does not resolve if the damage dropped the reactor to 0 HP.
4. **Spirit or void (my call, flagged).** The text lets the interrogator choose. The module picks the type the target resists less, spirit on a tie, and never a type the target is immune to unless both are.
5. **Left out.** Drustan's area version (different effect, needs its own reviewed row); the reporter files it if wanted.
6. **Troops (check 2).** A troop is one creature for conditions. Kneel keeps applying Prone to the damaging segment's actor, and the #3480 troop-wide reads (`troopHasCondition`) see it from any segment. Verification: a Skeleton Infantry troop damages the Interrogator, the reaction runs, and Prone is read from another segment with `troopHasCondition`. Whether the rules want Prone on every segment is a separate question and is not changed here (flagged).
7. **Check 1 (Quickened troop read).** The ticket names no creature. My call: the same Skeleton Infantry (L11, drivable); a scratch script gives one segment the Quickened condition and check 1 reads the troop's Quickened from another segment. Chanter Choir's Haste is the pack source of Quickened on a troop but is a spell, not a row, so it is not used.
8. **Safety.** The reaction runs only in a combat the module already runs. The #4188 forced-decision hook forces the foe's choice (kneel or refuse) in a scratch combat; the #4177 shape (GM-only, scratch-only, no agent service) holds.

## Tests

Offered at 15 ft and not at 16 ft; the reactor must be the damaged creature; each of the three texts gives its own dice and extra damage; a changed text is not offered; Kneel and Refuse both work, including with a troop attacker; the type choice (less resisted, tie spirit, immune excluded); the champion row still behaves as before. Fixtures carry the live NPC item shape (a `reaction` action item) alongside the compendium shape.

## Approaches considered

(a) A reviewed NPC row reading its own numbers (chosen: the #1887 pattern, per-creature numbers, no change to the champion row). (b) Widening the champion def to NPCs (rejected: its aura, level table and fixed spirit damage are wrong for these texts). (c) Hand-coding the Interrogator only (rejected: the Seldegs share the shape).

## Architecture impact

None expected: a row in an existing table plus one reader in an existing module.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
