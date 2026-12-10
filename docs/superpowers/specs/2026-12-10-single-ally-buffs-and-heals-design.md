# Buffs, heals and temp HP for one chosen ally (#1759)

Refs #1759, stays open as the tracker. Capability ticket from the #1590 screen (unmodeledTarget gap, group B).

**Builds on:** #981 (`docs/superpowers/specs/2026-10-09-ai-npc-ally-buffs-design.md`; `allyEffectSingle`, `resolveAllyBuffTargets`), #1056 (`resolveAllyHealTargets`, `abilityImmunity`), #922 (one vocabulary entry per legal target), and #1758 (`docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md`; the reviewed-table approach and completeness rule).

## Scope

About 20 abilities in two groups.
- **A (a buff on one chosen ally):** Word of Heroism, Word of Caution, Word of Vigor, Bosun's, Leader's, Plunderer's and Captain's Command, Words of Encouragement, Profane Gift.
- **B (temp HP or a heal on one chosen ally):** Sting of the Lash, Vitality of Hell, Medic!, Eat a Pickle, Mend Soul, Bound in Death, Damned Restoration, Serve Tea, Inspiring Display.

The completeness rule decides each one at build time; Serve Tea (a drinking action), Profane Gift (a curse and link) and any entry whose effect plus fields do not cover the text are left out and listed in the audit with the reason.

Not here (ticketed or pointed):
- Bodyguard's Defense and Activate Defenses (end when the ally is no longer adjacent): added to #1945.
- Granted actions and reactions (Word of Advice, I Am the Law!, Artificer's Command): #1949.
- Long-lived bargains (Fox's Wager, Gift of Hospitality, Pilgrim's Ward, Inspire Envoy, Inspiration, Bond in Light): #1950.
- Spotlight, Raise Defenses, Commanding Shout: pointer on #1762. Living Shield is a passive, not an action.
- Odd target models and Call Dancers: #1946.

## Approaches

1. **A reviewed table producing an `allyEffectSingle`-shaped descriptor, with the #1758 completeness rule (chosen).**
2. Loosen the regex parser. Puts all the risk in one parser. Rejected, as in #1758.
3. Take all 32 abilities here. Puts an action-grant model and a bargain model in one spec. Rejected.

## Design

1. **Table** `data/npc-ally-single-effects.json`, keyed by ability and pinned by `descriptionHash` (a changed description disables the entry). It takes precedence over the regex parser by name and hash, which is unchanged. Each entry has the range, the target filter (any creature, undead, willing, minion, adjacent), the effect, a `tempHp` or `heal` payload, and a per-target `abilityImmunity` window where the text gives one (#1056).
2. **Target selection.** One vocabulary entry per legal ally (#922). `resolveAllyBuffTargets` and `resolveAllyHealTargets` compute the legal allies, ranked deterministically and capped at the existing ally cap of 3.
3. **The four Commands.** One entry per (ally, choice), such as "Leader's Command: Goblin Warrior, +2 attack". The attack choice favors allies with a Strike in reach of a hostile creature, and the Speed choice favors allies far from their targets. Once per round per ability.
4. **Gates** ("undead", "willing", "a minion", "adjacent") are evaluated when candidates are built and again at execution; nothing is spent if one no longer holds. Inspiring Display also needs the creature's previous action to have been Casting a Spell, read through the existing last-action record.
5. **Completeness rule.** An entry is accepted only when its linked effect plus its own fields cover every benefit in the text; anything else is left out and listed with the missing part.
6. **Effects** keep the ally-buff path's tagging and combat-end cleanup. Temp HP is written directly and tracked by a flagged effect, as in #1744.
7. **Vocabulary and audit.** Each entry is described to the model with its ally and choice. The rows move from `unmodeledTarget` to modeled and the table's fixture fails on a new unreviewed variant.

## Testing

Each gate passes and fails; the Command choices and ranking; the immunity window blocks a repeat; temp HP and heal payloads; the completeness rule leaves Serve Tea out; the table takes precedence over the regex parser; the fixture.

## Architecture impact

A new `scripts/npc-ally-single-table.mjs` unless the plan reuses #1758's loader; the plan decides and records it.

## Deployment impact

None.
