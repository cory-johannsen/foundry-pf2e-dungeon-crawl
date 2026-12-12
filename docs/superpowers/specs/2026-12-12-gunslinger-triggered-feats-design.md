# Gunslinger triggered and free-reload feats: Hit the Dirt!, Deflecting Shot, Nightwave Springing Reload (#1880)

Refs #1880, stays open as the tracker. Cut from #1390's first slice (`docs/superpowers/plans/2026-12-09-gunslinger-firearm-state.md`); parent #997.

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`), the reaction framework (`scripts/npc-reactions.mjs`: the `rangedAttack` and `allyAttacked` triggers, `acBonusTurnsHitToMiss`, the hybrid decision, #1386's Use/Decline card for players) and Running Reload's sequence. Texts are from pf2e 8.7.2.

## The feats

- **Hit the Dirt!** (level 1, reaction): "Trigger A creature you can see attempts a ranged Strike against you. You fling yourself out of harm's way. You Leap. Your movement gives you a +2 circumstance bonus to AC against the triggering attack. Regardless of whether or not the triggering attack hits, you land Prone after completing your Leap."
- **Deflecting Shot** (level 10, reaction): "Trigger An ally within the first range increment of your firearm or crossbow is hit by an attack, and you can see the attacker. Requirements You're wielding a loaded firearm or crossbow. ... The ally gains a +2 circumstance bonus to their AC against the triggering attack. You use this reaction after the result of the attack roll is revealed, so you know whether the +2 will make a sufficient difference."
- **Nightwave Springing Reload** (level 6, 1 action): "You Leap and then Interact to reload, or Interact to reload and then Leap. You can perform this ability as a 2-action activity to use your Leap to High Jump or Long Jump without needing to Stride at least 10 feet first."
- **Left out:** Redirecting Shot, Fake Out, Instant Return, Grit and Tenacity, Instant Backup (below).

## Approaches

1. **Model the three that fit existing triggers and sequences; ticket the other five (chosen).**
2. Hit the Dirt! and Deflecting Shot only. Nightwave Springing Reload is a free-reload feat that fits Running Reload, so it is kept. Rejected.

## Design

1. **Hit the Dirt!** One reviewed reaction pinned by description hash, on the ranged-attack trigger: a creature the reactor can see attempts a ranged Strike against it. The reactor Leaps, gains +2 circumstance to AC against the triggering attack, and lands Prone whether it hits or not. The plan confirms how the Leap is built from the existing movement helpers and that the Prone applies after the attack resolves. The Leap distance is an **owner-review point**.
2. **Deflecting Shot.** One reviewed reaction on the ally-attacked trigger, used after the roll. It needs a loaded firearm or crossbow, an ally within the first range increment and a visible attacker. It adds +2 circumstance to the ally's AC against that attack, offered only when that turns the hit into a miss, as the existing AC-bonus reactions do. The plan confirms whether the shot spends ammunition and records it (**owner-review point**).
3. **Nightwave Springing Reload.** One reviewed sequence following Running Reload: Leap then reload, or reload then Leap, one candidate per order. The 2-action High or Long Jump variant is left out, since the module's Leap covers only a normal distance.
4. **Feat items.** These are class feats, not `action` items, so the registry lookup needs the per-row feat-item flag the planner added for #1872 (Sustaining Steel). The plan reuses it.
5. **Left out, three tickets filed by the reporter.** Redirecting Shot, Fake Out and Instant Return (swapping a d20 roll between creatures, an Aid attack roll as a reaction, loading a foe's ammunition); Grit and Tenacity (a save reroll after the result, waiting on async interception, #1035); Instant Backup (waiting on #1876's misfire rule, now pinned, so it can proceed once #1876 merges).

## Testing

Hit the Dirt! is offered on a visible ranged Strike against the reactor and not on a melee Strike; +2 AC against the triggering attack only; Prone afterwards on a hit and on a miss. Deflecting Shot is offered for an ally in the first range increment with a loaded weapon, only when +2 turns the hit into a miss, and not for a critical hit that +2 cannot change. Nightwave Springing Reload: both orders reload one round and Leap, and it is not offered without ammunition. A changed text disables an entry; the audit fixture lists the five left-out feats with their reasons; existing reaction and Gunslinger tests still pass. After merge the ticket goes to `verification`: a live AI gunslinger reacting with Hit the Dirt! and Deflecting Shot and using Nightwave Springing Reload.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
