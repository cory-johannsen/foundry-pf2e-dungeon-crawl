# The 6 unmodeled-target abilities of capability #1685 (#3045)

Refs #3045, #1685, #982, #3041, #1590, #1574. Builds on `docs/superpowers/specs/2026-10-09-ai-npc-corpse-abilities-design.md`, `data/npc-corpse-abilities.json`, `scripts/npc-corpse-table.mjs` (`LEFT_OUT_CORPSE_ABILITIES`) and the golden `tests/fixtures/npc-self-ability-audit.json`.

## Problem

Six abilities (eight creature rows) are listed as still never reaching the AI. None of the six is in `data/npc-corpse-abilities.json`, so each needs a decision. The corpse table covers a creature that consumes an adjacent corpse for a heal, temp HP or an effect, with `maxAgeSeconds`, `oncePerCorpse` and `helpedKillBySelf`. Each text is reviewed (pf2e 8.7.2). Whole-or-nothing applies.

## Review

**To model (one ability, one creature text):**

- **Carrion Eater** (Riftweasel): "consumes flesh from an adjacent dead creature and regains 10d6 Hit Points. It can regain Hit Points from any given corpse only once." This is the existing family exactly: a `heal` effect of `10d6`, `oncePerCorpse: true`, no age limit (`maxAgeSeconds: null`, the text gives none), one action, the corpse kept. Entry key `carrion-eater`, hash `074f9da3fe2398`.

**Correctly never-offered (five abilities):**

- **Feast** (Zombie Horse, Zombie Riding Horse, Zombie Warhorse), three texts:
  - Zombie Horse: a helpless or unconscious creature, or a corpse that died within the hour, heals 1 HP, and "if the creature is alive, the zombie horse deals damage equal to its jaws damage". The corpse half fits the table, but the living-victim half (the damage) does not; by whole-or-nothing it is out.
  - Zombie Riding Horse and Zombie Warhorse: "Strikes with its jaws against an adjacent living creature or a creature that has died in the past hour. On a success, [it] can feast... to heal itself" (1d6 and 2d6). The heal depends on the Strike's outcome, and the corpse table has no heal-on-Strike-success rider.
- **Soak Cap** (Brensen Firecask): the blood branch matches Blood Soak (a creature he helped kill, died within the minute), but the text also allows "red wine... opened by Brensen within the last minute", and no wine item or state exists to test. The same reason the table gives for Canker Cultist's alternative Consume Flesh text.
- **Subsume** (Tyrroicese): holds a dying creature inside it, heals 30, "gains the ability to use one or two of the subsumed creature's special abilities... subject to the GM's discretion", and an adjacent creature extracts it with an Athletics check. The held state and the GM-chosen abilities cannot be applied.
- **Soul Gorge** (Soul Glutton): casts mind reading, forces a recovery check, heals 30 with excess as 24-hour temp HP, and restricts later resurrection. The spell cast, the death-by-recovery-check branch and the resurrection rule have no model.
- **Soul Lock** (Cacodaemon): once per day, ingests a soul that died within the minute, grows a gem that traps it (Hardness 2, HP 8), makes raising the dead require a Religion DC 30 check, and later lets a fiend ingest the gem for fast healing 5. The gem and the resurrection rule have no model.

## Design

1. One table entry, Carrion Eater, hash-pinned, with no code change.
2. `LEFT_OUT_CORPSE_ABILITIES` gains Feast (three texts), Soak Cap, Subsume, Soul Gorge and Soul Lock with these reasons, and the golden's rows are updated.
3. Left out: a heal-on-Strike-success rider for corpses, a wine item, and held, trapped or resurrection-restricting states. They would unlock the five never-offered abilities and can be ticketed later.

## Owner-review points

None that change the build. The one judgment call is Zombie Horse's Feast (the corpse half fits): never-offered, because offering half the text would give the heal without the damage the text requires.

## Testing

Carrion Eater is offered for an adjacent corpse and heals 10d6; a corpse already eaten from is not offered again (any age); a changed description disables the entry; each never-offered row stays unoffered. The fixture carries the live shape of a defeated combatant's token and actor next to the compendium one.

## Architecture impact

None.

## Deployment impact

`data/` change: a world reload after the update.
