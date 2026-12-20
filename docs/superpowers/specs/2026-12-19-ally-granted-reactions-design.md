# Abilities that grant allies actions or reactions (#1949)

Refs #1949, #1759, #1946, #2831, #1772, #1574. Builds on `docs/superpowers/specs/2026-12-10-single-ally-buffs-and-heals-design.md` (`data/npc-ally-single-effects.json`, the completeness rule), the Word of Advice plan (`docs/superpowers/plans/2026-12-14-word-of-advice.md`, the granted-action-at-once precedent), `getReactionUsed` and its setter (`scripts/combat-leaves.mjs`) and `hearsAndUnderstands` (#1772).

## Problem

Three abilities ask the module to give another creature an action or reaction. Word of Advice was split off and built as #2831; the other two remain, plus Bark Orders, pointed here by #1946.

## Findings (pf2e 8.7.2)

- **Artificer's Command** (Ulistul, free action, once per round): "directs one construct within 60 feet that can perceive her and has a level lower than hers... The construct gains a +1 status bonus to attack rolls, damage rolls, and saving throws." The linked effect has exactly that (`FlatModifier` on attack, damage and saving throws, `turn-start` expiry). It grants no action, so it is a single-ally buff for #1759's table.
- **I Am the Law!** (Grand Inquisitor, 2 actions, auditory and linguistic): "Up to three lower-level allies within 60 feet ... can use their reaction to Grapple, Strike, or Trip with a +2 status bonus." The linked effect gives +2 on the Strike attack roll and on Grapple or Trip skill checks, removed after the roll.
- **Bark Orders** (Laslunn and three sergeants, 1 action, auditory and linguistic): "Allies who hear and understand this order can use a reaction to Step." No bonus and no trigger.
- **Precedent:** Word of Advice (#2831) takes the granted action at once, during the user's action, at no cost to the ally's own actions, and offers only AI-controlled allies because the module cannot act for a player.

## Design

1. **Artificer's Command goes into `data/npc-ally-single-effects.json`** (#1759), pinned by `descriptionHash`. Its target filter is new: a construct of lower level than the user that can perceive her, within 60 feet, once per round. The linked effect covers the whole text, so it passes the completeness rule.
2. **I Am the Law! and Bark Orders use one reaction-grant module**, `scripts/ally-reaction-grants.mjs`, with a reviewed table keyed by name and `descriptionHash`. The user's action is a normal candidate. On resolution:
   - **Who:** the AI-controlled allies that qualify (I Am the Law!: lower level, within 60 feet, up to three; Bark Orders: `hearsAndUnderstands`), not defeated, Dying or Unconscious, and whose reaction is not already spent this round (`getReactionUsed`). A player-controlled ally is not offered (noted on the card, as for Word of Advice). Ranking is by the ally's best Strike, then distance, then name, so the choice is deterministic.
   - **When:** at once, during the user's action; each chosen ally's reaction is spent and recorded.
   - **What each ally does:** I Am the Law!: a Strike with its best Strike at a foe in reach, with the effect's +2 status bonus on that attack roll (removed after the roll); Grapple and Trip are left out for now, so every use is a correct reading but a subset of the options. Bark Orders: a 5-foot Step toward the nearest foe when none is in reach; an ally with a foe already in reach, or no room, declines and keeps its reaction. The multiple attack penalty is the ally's own, as for any Strike.
3. **Completeness.** An entry is accepted only when its module behaviour covers the text; Grapple and Trip for I Am the Law! are listed in the audit as the missing part.
4. **Audit.** The three rows move from the ally-grant gap to modeled (Artificer's Command fully, the other two with the listed limits) and the fixtures fail on a new unreviewed variant.
5. **Left out.** Word of Advice (built, #2831), player-controlled allies and Grapple and Trip as chosen options.

## Owner-review points

I Am the Law! offers Strike only; Grapple and Trip are a later ticket if wanted. Granted reactions run at once on the user's turn rather than as a trigger on someone else's, matching the Word of Advice decision; the texts have no trigger, so that is the written reading.

## Testing

The new filter passes a lower-level perceiving construct within 60 feet and fails a higher-level one, a non-construct, an unperceiving one and an out-of-range one; Artificer's Command applies once per round. I Am the Law! offers up to three allies, skips a spent reaction, a player-controlled ally and a defeated one, and the Strike gets the +2 bonus. Bark Orders steps only the hearing allies, declines when a foe is in reach and spends no reaction on a decline. A changed description disables an entry. Fixtures carry the live shape of the combat's `reactionUsed` flag and the allies' `agentControlled` flag as well as plain objects.

## Architecture impact

A new `scripts/ally-reaction-grants.mjs` and its table; the plan refreshes `docs/architecture.md`.

## Deployment impact

`data/` and `scripts/` changes: a world reload after the update.
