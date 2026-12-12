# Scout's Charge: Feint matches the rules text (#1860)

Refs #1860, stays open as the tracker. Follow-up from #1118, where the owner accepted a generous Off-Guard for the first override entry. CLAUDE.md makes PF2e rules as written the source of truth; this closes the deviation so the approval is no longer needed.

**Builds on:** #1118's sequence machinery (`scripts/feat-action-sequences.mjs`, `scripts/feat-action-overrides.mjs` `SCOUTS_CHARGE_PARAMS`, `docs/superpowers/specs/2026-10-10-archetype-feat-overrides-design.md`).

## The rules (pf2e 8.7.2, the Feint action)

- **Critical success:** the target is off-guard "against melee attacks that you attempt against it until the end of your next turn."
- **Success:** the target is off-guard "against the next melee attack that you attempt against it before the end of your current turn."
- **Critical failure:** "You are off-guard against melee attacks the target attempts against you until the end of your next turn."

## What ships today, and the gaps

1. **Success:** Off-Guard lasts until the actor's next turn start (`actorNextTurnStart`), far longer than "the next melee attack this turn". This is the deviation the ticket names.
2. **Both successes:** the plain Off-Guard condition makes the target off-guard against every attacker and every attack type, not only melee attacks by the Scout, so allies and ranged attacks benefit too. An unrecorded second deviation.
3. **Critical failure:** the entry has no critical-failure branch, so the backfire never happens.

## Approaches

1. **Close all three (chosen).** They are one rule text, and a rules-as-written project allows no unrecorded deviations.
2. Fix only the duration, as the ticket reads. Smaller, but leaves the any-attacker deviation and the missing backfire. Rejected.

## Design

1. **A conditional off-guard effect.** The `skillCheck` step gains a Feint-shaped outcome: a timed effect that applies the Off-Guard penalty (-2 circumstance to AC) only against melee attacks by one named creature, the effect's origin. It follows the system's own pattern for origin-tied effects (Distracting Feint and Goading Feint use a `target:signature:{item|origin.signature}` predicate). The plan confirms the exact melee-by-the-origin predicate against the live system.
2. **The three outcomes.**
   - **Success:** the effect sits on the target, tied to the Scout, and is removed after the Scout's next melee attack or at the end of the current turn, whichever comes first. In Scout's Charge the next melee attack is the sequence's own Strike, so the Strike benefits and the effect ends.
   - **Critical success:** the same effect, lasting until the end of the Scout's next turn, with every melee attack by the Scout benefitting.
   - **Critical failure:** the same kind of effect on the Scout, tied to the target, lasting until the end of the Scout's next turn, so the target's melee attacks against the Scout benefit. The existing "approximate" critical-failure note is replaced by this.
3. **Deviations removed.** The generous success duration and the any-attacker plain condition go, so the #1118 approval for Scout's Charge's Off-Guard is no longer needed. The comment on `SCOUTS_CHARGE_PARAMS` is updated to say the entry matches the rules text.
4. **Text pins and audit.** `verifiedText` gains the Feint outcomes' wording, so a changed Feint text disables the entry. The golden audit row and the sequence fixtures are regenerated.
5. **Unchanged.** Stride, the Stealth alternative, the Strike step, the flourish limit and the reviewer record.

## Testing

Success: the Scout's Strike benefits, a second melee attack by the Scout does not, an ally's melee attack never benefits, and the effect expires at the end of the turn if no melee attack happened. Critical success: every Scout melee attack up to the end of its next turn benefits, ranged attacks and other attackers do not, and the effect ends after that turn. Critical failure: the target's melee attacks against the Scout benefit until the end of the Scout's next turn, and attacks by others do not. A changed Feint text disables the entry; the audit fixture. After merge the ticket goes to `verification`: a live check with an AI scout and an ally attacking the same target.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
