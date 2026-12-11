# Creature event log and the history abilities (#1688)

Refs #1688, stays open as the tracker. Capability ticket split from #1586 (`docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`); extended to action history from #1587 (`docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`, group A).

**Depends on:** `lastAction` in the turn state (#978, `scripts/npc-strike-shapes.mjs`), #1672's per-combat memory store and `abilityUsedSince` (`docs/superpowers/specs/2026-12-10-stitch-skin-use-memory-design.md`), #1858's predicate set, the self-effect and save-outcome machinery.

## Scope

About 19 abilities whose requirement depends on what happened earlier. Wicked Bite (13 texts) stays with #1701 for its choice of sub-effects; its requirement reads the new log. The module remembers only the previous Strike (`lastAction`) and, with #1672, whether one named ability was used. Missing: which abilities were used and when, whether a Strike succeeded, which grabbed or swallowed creature was damaged.

## Approaches

1. **One per-creature event log, then offer the abilities whose whole text the existing effects can carry (chosen).**
2. The log and predicates only, every ability ticketed. Leaves most of the abilities unreachable. Rejected.

## Design

1. **The event log.** A combat-scoped record per creature extending `lastAction` and #1672's store. Each entry: the ability or action used and its kind (Strike, Fly with a distance, ability name), the outcome (success, critical success, failure), the target ids and which were damaged, and the round and action index. It keeps the current and previous turn and clears at combat end. Strike and ability executors write through one funnel so every path records the same way.
2. **Predicates**, added to the closed set, reading the log: `lastActionWas` (a kind, an optional minimum distance, an optional limb, `success` or `damaged`, an optional target filter such as a condition or trait; generalizes `lastActionSatisfies`); `usedAbilityRecently` (an ability name and a window: this turn, last turn, or within a minute of game time); `heldCreatureTookDamage` (the grabbed or swallowed creature's HP against the log's last-turn-end snapshot, plus "no other action yet this turn").
3. **Built, if the plan confirms each effect fits.**
   - Paracountess's Parry (Vorrea Talminari): just used Arcane Strike; the compendium effect for +2 AC and resistance 5 physical except silver until its next turn.
   - Rime Shield (Rime Dragon, 4 texts): last action was a Fly of at least 40 feet; +2 AC and 10 temporary HP until the end of its next turn.
   - Soulfire Inhalation (Mogaran): last action was Soulfire Breath; heals 10 per creature damaged, excess as temporary HP for 1 minute.
   - Feed on Blood (Void Zombie) and Feast on Illness (Furnerico): last action was a successful Strike (the second against a Sickened creature); heals 4 and Drains the target until healed, or gains 30 temporary HP for 1 minute.
   - Keep Up With Me! (Drill Sergeant): last action was a Strike that hit; an ally within 30 feet gains +3 status to its next Strike before the start of the sergeant's next turn.
   - Parasitic Rejuvenation (Wraithvine) and Rampant Growth (Praskith): a held creature took damage since the last turn and no other action this turn; heals 3d8, removes Fatigued and slowed, reduces Enfeebled by 2.
4. **Plan-time classification.** Eye Pluck, Tooth Tug, Consume Thoughts and Drain Dreams are save-outcome abilities whose texts carry lasting effects the module may not hold (a severed eye or tooth with a penalty, Stupefied for a week, an immunity window). The plan reads each against the machinery and accepts it only if its whole text is covered; the rest are listed with their reasons.
5. **Left out and listed.** My Turn! (Kar): its bonus depends on doing something similar to an earlier activity, which cannot be evaluated. Heart Break (Narcela): needs Hold the Heart modeled, with its bloodstone and recharge. Painted Replica: needs an engulf model. Revealing Hypothesis (Zhuraita): a precision damage rider on one marked creature. Barghest Feed and Suck Blood appeared in the groupings but are not history abilities (Feed is a monthly passive, Suck Blood needs only a grabbed creature) and stay with their own families.
6. **Audit.** Accepted rows move to modeled; left-out rows stay listed with reasons; Wicked Bite's row names #1701 as its owner.

## Testing

Entries are written for Strikes, Flies and abilities, kept for two turns and cleared at combat end; each predicate is true and false for the right histories (a miss, the wrong target, a Fly of 35 versus 40 feet, an expired window); each ability is offered only when its history holds, applies its effect and respects its frequency; damage taken before the last turn's end does not count and a second action this turn blocks the held-creature abilities; the hash pins and audit fixture pass.

## Architecture impact

The shared log is likely a new `scripts/` file; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.
