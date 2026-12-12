# Cover Fire (#1878)

Refs #1878, stays open as the tracker. Cut from #1390's first slice (`docs/superpowers/plans/2026-12-09-gunslinger-firearm-state.md`); parent #997.

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: the reviewed `GUNSLINGER_FEATS` table, `firearmFacts`), the reaction framework's hybrid decision (`scripts/npc-reactions.mjs`, 5 s timeout) and #1386's Use/Decline card for player characters. Text is from pf2e 8.7.2.

## The feat

**Cover Fire** (level 1, 1 action, once per round; requires a loaded firearm or crossbow): "You lay down suppressive fire to protect allies by forcing foes to take cover from your wild attacks. Make a firearm or crossbow Strike; the target must decide before you roll your attack whether it will duck out of the way. If the target ducks, it gains a +2 circumstance bonus to AC against your attack, or a +4 circumstance bonus to AC if it has cover. It also takes a -2 circumstance penalty to ranged attack rolls until the end of its next turn. If the target chooses not to duck, you gain a +1 circumstance bonus to your attack roll for that Strike."

## Finding

The Gunslinger side is a plain Strike with a circumstance bonus. The new part is a decision by the target before the roll, and the module already has both ways to ask: the hybrid decision for NPCs and the Use/Decline card for player characters. Of the feats #1390 cut, Cover Fire is the only one with a target's choice; the rest belong to #1879 and #1880.

## Approaches

1. **Ask the target through the existing paths; no answer means no duck (chosen).**
2. Have the AI decide for every target, player characters included. Simpler, but it takes a decision the text gives the target away from a player. Rejected.

## Design

1. **The entry.** One reviewed entry in `GUNSLINGER_FEATS`, pinned by `verifiedText`, so a changed text disables it. It needs a wielded, loaded firearm or crossbow and an opponent in range. The once-per-round limit is spent when the Strike resolves.
2. **The question.** Before the attack roll the target decides whether to duck. An NPC target is asked through the hybrid decision (the agent service, 5 s timeout; a timeout means no duck). A player-character target gets the Use/Decline card to its owner (a decline, a closed card or no response means no duck). The decision is asked once per Cover Fire and is recorded on the chat card for the GM.
3. **If the target ducks.** +2 circumstance bonus to AC against that Strike, or +4 if it has cover, and a -2 circumstance penalty to ranged attack rolls until the end of its next turn. The AC bonus applies to the Strike only; the penalty is a timed effect.
4. **If it does not duck.** The Gunslinger gains a +1 circumstance bonus to the attack roll for that Strike.
5. **Candidates.** One per opponent in range, ranked as the other Gunslinger Strike candidates are.
6. **Owner-review points.** A timeout means no duck is my choice, since the text says the target "must decide" and gives no default; it favours the Gunslinger. The Strike always happens: the text does not let the target cancel the attack, so a duck only changes the numbers.
7. **Left out.** Nothing.

## Testing

Cover Fire is offered with a loaded firearm or crossbow and a target in range, not without a loaded weapon, and not twice in a round. An NPC target is asked through the hybrid decision and a timeout means no duck; a player-character target gets the Use/Decline card and a decline or no answer means no duck. A duck gives +2 AC (+4 with cover) against that Strike and the -2 ranged attack penalty until the end of its next turn; no duck gives the Gunslinger +1. A changed text disables the entry; existing Gunslinger tests still pass. After merge the ticket goes to `verification`: a live AI gunslinger using Cover Fire on an NPC and on a player character, and a forced timeout.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
