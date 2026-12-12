# Sustaining Steel: a reviewed Magus reaction (#1872)

Refs #1872, stays open as the tracker. Cut from #1389's first slice (`docs/superpowers/plans/2026-12-09-magus-spellstrike.md`); parent #997.

**Builds on:** #1389's Spellstrike table (`scripts/spellstrike.mjs`, its reviewed Magus feats pinned by text hash), the reaction framework (`scripts/npc-reactions.mjs`, #1699's own-event reactions) and #1871's Arcane Cascade reading (`docs/superpowers/specs/2026-12-12-devastating-and-overwhelming-spellstrike-design.md`). Texts are from pf2e 8.7.2.

## The four feats

- **Sustaining Steel** (level 10, a reaction; trigger: you Cast a Spell using a spell slot): "You regain Hit Points equal to the triggering spell's rank and roll to end any persistent void damage you have. If you're in the Arcane Cascade stance, the healing is equal to double the spell's rank. If the spell had the vitality or void trait, any persistent vitality or void damage you have ends automatically, and you can change the damage type from Arcane Cascade to vitality or void if you wish."
- **Arcane Shroud** (level 14, no action): when you use Arcane Cascade, choose one of the spells you selected with the feat; you are affected by that aftereffect spell until the end of your next turn. It needs a hook on entering the stance and a stored choice of spells.
- **Whirlwind Spell** (level 20, 3 actions, charged Spellstrike): a Spellstrike with a melee Strike against each enemy in reach; a multi-target spell affects every foe hit. It needs a multi-target Spellstrike.
- **Maelstrom Flow** (level 10, 1 action, once per hour): overloads a wielded improvised weapon with a rune and then destroys it. It needs improvised weapons, the same gap as #2227.

## Approaches

1. **Model Sustaining Steel only (chosen).** The Arcane Cascade stance is read from the actor's own effect, which is cheap, as the kinetic aura is.
2. Also model Arcane Shroud. More interesting, but it needs a stance-entry hook and a feat-choice store, which are their own mechanism. Rejected for this ticket.

## Design

1. **The entry.** One reviewed entry pinned by `descriptionHash`, an own-event reaction on the Magus's own cast, the same family as the other #1699 reactions that heal the creature. A changed text disables it.
2. **The trigger.** Offered when the Magus casts a spell using a spell slot. A cantrip, a focus spell, or a cast from a staff or item does not use a spell slot and does not trigger it. A Spellstrike's spell counts when it uses a slot.
3. **The heal.** HP equal to the spell's rank (the rank it was cast at), doubled when the Arcane Cascade stance effect is on the actor, capped at maximum HP. The plan confirms the stance effect's slug against the system and gates on it. If the stance cannot be read, the entry is not offered, so it never under-heals against the rules.
4. **Persistent damage.** Using the module's existing persistent damage handling: after the heal, the flat check to end persistent void damage is rolled once per damage instance and each success removes its instance. If the spell had the vitality or void trait, any persistent vitality or void damage ends automatically with no check. Not modelled: changing Arcane Cascade's damage type to vitality or void, since that damage type is not modelled; the spec records it as a left-out choice.
5. **Decision.** Offered through the existing hybrid reaction decision, used when the Magus is below maximum HP or has persistent void damage, since otherwise it has nothing to do. Use is limited by the one reaction per round the creature already has.
6. **Left out, filed by the reporter.** Arcane Shroud, Whirlwind Spell and Maelstrom Flow, with the reason in the audit fixture.

## Testing

The entry is offered on a slot cast and not on a cantrip, a focus spell or an item cast; the heal equals the spell's rank, and double in Arcane Cascade; healing never exceeds maximum HP; persistent void damage gets its flat check, and a vitality or void spell ends it automatically; it is not offered at full HP with no persistent void damage; it is not offered when the stance cannot be read; a changed text disables the entry; the existing Magus and reaction tests still pass. After merge the ticket goes to `verification`: a live AI magus below full HP casting a slot spell, in and out of the stance.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
