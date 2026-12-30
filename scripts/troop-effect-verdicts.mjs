/**
 * #3489: the per-family verdict on every persistent effect creator that still wrote to one actor when #3445/#3479 wired the self- and
 * foe-effect families through `createCopiesOnEachSegment` / `createOnEachSegment` (troop-segments.mjs). Foundry-free and import-free: a
 * record the tests read, so a later change cannot drop a family silently.
 *
 * pf2e puts a troop on the grid as several unlinked tokens, each with its own synthetic actor and items, so an attack, a save or a roll
 * reads the items of the SEGMENT it lands on. The rule (the plan's decision rule):
 *   - "wire": the effect persists, and a later read can come from whichever segment is attacked, asked or rolled (AC, saves, roll
 *     options, a duration). The creator creates it on the combatant's own actor and every other segment.
 *   - "oneActor": it stays on one actor. Either it is created, one roll runs and it is deleted in one scope (a transient wrapper), or
 *     a copy would be wrong (a record only one document ever updates, a display-only mirror), or the creator cannot be a troop.
 * `file` is where the creating line lives; `fn` the creating function.
 */
const row = (family, file, verdict, reason) => Object.freeze({ family, file, verdict, reason });

export const TROOP_EFFECT_VERDICTS = Object.freeze([
  row("castBuffSpellAndApply", "scripts/dungeon-combat.mjs", "wire",
    "the spell's pack effect persists on an ally target; a troop ally's AC, saves and roll options are read from the segment asked"),
  row("applyBaseManeuverOutcome (Disarm effect)", "scripts/dungeon-combat.mjs", "wire",
    "the Disarm (Success) effect lasts until the end of the disarmer's next turn and penalises the target's attacks; any segment may roll them (its Item create only: the increaseCondition calls are #3480). #4276: a troop TARGET is typically immune to Disarm (Troop Defenses: non-damaging effects that target a single creature) and the AI never offers it, so this is reached only by a troop disarmer or a troop lacking the immunity (none of the 95 pack troops read); the row stays as a defensive record"),
  row("applyNpcCheckHeal (tinker effect)", "scripts/dungeon-combat.mjs", "wire",
    "the +1 attack effect lasts a minute on the repaired construct; a troop construct's attack comes from whichever segment rolls"),
  row("executeGunslingerFeat (Cover Fire ranged penalty)", "scripts/dungeon-combat.mjs", "wire",
    "the -2 circumstance penalty to the ducking target's ranged attacks lasts until the end of its next turn, so it persists beyond the Strike that caused it"),
  row("executeGunslingerFeat (Cover Fire duck AC)", "scripts/dungeon-combat.mjs", "oneActor",
    "created before the one Strike and deleted in a finally: the Strike reads the target's own actor, the same scope as withCoverBonus"),
  row("executeGunslingerFeat (Final Shot aftermath)", "scripts/dungeon-combat.mjs", "oneActor",
    "created on the user, who must carry the Final Shot feat; no troop in the pf2e 8.7.2 packs carries a Gunslinger feat (163 troops read)"),
  row("applyRevealingLight", "scripts/combat-leaves.mjs", "wire",
    "the Dazzled-granting effect lands on the attacker until the end of the champion's next turn; a troop does carry Revealing Light (Watchmage Squadron), so a troop can be the attacker"),
  row("applyIronCommandExtraDamage", "scripts/combat-leaves.mjs", "oneActor",
    "created on the reactor, who must carry the Iron Command reaction; no troop in the pf2e 8.7.2 packs carries it (163 troops read)"),
  row("afflictions createMarker", "scripts/afflictions.mjs", "oneActor",
    "the marker is a stateful record: every stage, save and end is written to that one document, so a copy on another segment would never advance or end"),
  row("mirrorImmunity (#1210)", "scripts/immunity-effect.mjs", "oneActor",
    "display only (its own header): the gate reads the combatant's own flag, so a copy on another segment changes nothing and would need its own refresh"),
  row("applyUntilHealed", "scripts/until-healed.mjs", "wire",
    "the condition effect persists until healed; pf2e mirrors an HP change to every segment (NPCPF2e#_preUpdate), so each segment's updateActor ends its own copy"),
  row("npc-ended-by-execute", "scripts/npc-ended-by-execute.mjs", "wire",
    "already wired: its createEffect is createTimedEffectFromRules, which creates through createCopiesOnEachSegment (#3445)"),
  row("sound-mimicry", "scripts/sound-mimicry.mjs", "wire",
    "already wired: its createEffect is createTimedEffectFromRules, which creates through createCopiesOnEachSegment (#3445)"),
  row("false-foe", "scripts/false-foe.mjs", "wire",
    "already wired: its createEffect is createTimedEffectFromRules, which creates through createCopiesOnEachSegment (#3445)"),
  row("withCoverBonus", "scripts/dungeon-combat.mjs", "oneActor",
    "a transient wrapper: created, one roll runs and it is deleted in a finally; the roll reads the attacked segment's own actor"),
  row("withSwallowOffGuard", "scripts/combat-leaves-3.mjs", "oneActor",
    "a transient wrapper: created, one roll runs and it is deleted in a finally; the roll reads the swallower's own actor"),
]);

export const wiredFamilies = () => TROOP_EFFECT_VERDICTS.filter((v) => v.verdict === "wire").map((v) => v.family);
