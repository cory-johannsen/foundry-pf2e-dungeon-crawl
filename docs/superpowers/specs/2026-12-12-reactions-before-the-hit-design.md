# Reactions that act before the hit or damage resolves (#1887)

Refs #1887, stays open as the tracker. Split from #1402 at the owner's direction (2026-12-09): #1402's spec covers the after-the-event shapes only. Parents: #1402, #1344.

**Builds on:** the reaction registry (`scripts/npc-reactions.mjs`: `REACTION_DEFS`, the `acBonus` and `allyProtect` kinds, `acBonusTurnsHitToMiss`), #963's interceptor (`scripts/reaction-intercept.mjs`), #962's champion ally protection (`scripts/npc-reactions-ally.mjs`) and the audit fixture `tests/fixtures/npc-other-reaction-audit.json`. Texts are from pf2e 8.7.2.

## The reactions

- **Retract Body** (Conspirator Dragon, Vatumledor; 7 rows): trigger, the dragon is hit or critically hit by an attack from a creature it can see; +2 circumstance bonus to AC against the triggering attack.
- **Shell Block** (Dragon Turtle): trigger, a creature adjacent to it targets it with a melee attack; +2 circumstance bonus to AC against the triggering attack.
- **Nimble Dodge** (Drow Rogue): its registry entry already exists; the audit parsed the item under the hit trigger.
- **Archon's Protection** (nine archons, resistance 3, 5, 10, 15 or 20): trigger, an enemy damages the archon's ally and both are within 15 feet of the archon; the ally gains that resistance to all damage against the triggering damage and the archon can make a Strike against the enemy.
- **Archon's Aegis** (Archon Bastion): the same trigger, resistance 20, and the enemy takes 1d8+4 piercing damage (basic Reflex save, DC 34).
- **Glimpse of Redemption** (Shabti Redeemer): its registry entry already exists; the foe chooses between the ally being unharmed and resistance 6 with the rest of the item's text.

## Finding

The registry already has an AC-bonus kind with an interceptor that corrects a player's attack card before it lands, and a champion-style ally-protection kind that applies resistance at the damage seam. The gap is entries: Retract Body (7 rows), Shell Block (1), Archon's Protection (9) and Archon's Aegis (1) have no registry entry and fall to the generic parse path, which has no pre-resolution point; Nimble Dodge and Glimpse of Redemption have entries, but their audit rows are parsed under a different trigger name.

## Approaches

1. **Model all six as registry entries on the existing kinds; the plan turns off any whose interception point it cannot reach (chosen).**
2. The AC-bonus family only. Needs no new damage-side work, but the ally-protection family is most of the audit rows. Rejected.

## Design

1. **AC-bonus family.** Three registry entries of `kind: "acBonus"`, matched by item name and pinned by description hash: Retract Body (+2 circumstance to AC against the triggering attack), Shell Block (+2 against a melee attack from an adjacent creature), and Nimble Dodge matched to the Drow Rogue's item. Each uses `acBonusTurnsHitToMiss`, so it is offered only when the bonus turns a hit into a miss.
2. **Ally protection family.** Entries on the champion-style `allyProtect` kind with the resistance read from each item's own text, not typed by hand: Archon's Protection (all nine values), Archon's Aegis (resistance 20 plus the enemy's basic Reflex save and damage), and Glimpse of Redemption matched to the Shabti Redeemer, whose choice stays as the registry models it.
3. **Fail closed.** The plan confirms per entry that the resistance can be applied before the damage lands for each kind of attacker (a creature, or a player's Strike or spell). An entry for which it cannot is not offered and the audit says why (**owner-review point**).
4. **Overlap with #1392.** #1392 covers ally-resistance interception for player-side damage. The plan reads #1392's plan first and builds on it where the two meet.
5. **Left out.** Nothing is dropped by this spec; any entry the plan turns off is recorded in the audit with its reason.

## Testing

AC bonus: a hit that +2 turns into a miss offers the reaction and a hit it cannot change does not; Shell Block is offered only against a melee attack from an adjacent creature; a changed text disables an entry. Archon's Protection: the resistance equals the item's own value for each of the nine; offered only when both ally and enemy are within 15 ft; the Strike on the enemy follows. Archon's Aegis: the resistance, then the enemy's basic Reflex save and damage. Glimpse of Redemption: the registry entry is matched to the Shabti Redeemer's item. The audit rows move to offered, `MIN_OFFERED_COUNT` rises, and entries the plan turns off keep their reasons. After merge the ticket goes to `verification`: a live Conspirator Dragon turning a hit into a miss with Retract Body, and an Archon protecting an ally with Archon's Protection.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
