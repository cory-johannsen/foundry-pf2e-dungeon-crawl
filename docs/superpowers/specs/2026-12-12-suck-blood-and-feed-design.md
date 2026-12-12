# Suck Blood and Feed in the event-history table (#1587)

Refs #1587, stays open as the tracker. The `conditionalRider` screen (`docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md`) mapped Suck Blood (Flea Swarm, Giant Flea) and Feed (Vampire Rival Necromancer) to #1688, which closed without modelling them or listing them in `LEFT_OUT`. Every other not-offered conditionalRider ability has a live owner (#1613, #1701, #2051, #2088, #1758) or a never-offered reason, so these three are the whole remaining gap.

**Builds on:** #1688's event-history table (`scripts/npc-event-history.mjs`, entries pinned by `descriptionHash`, the `lastActionWas` predicate in `scripts/creature-events.mjs`) and the Drained and healing appliers Feed on Blood and Soulfire Inhalation already use. Texts are from pf2e 8.7.2.

## The abilities

- **Suck Blood** (Flea Swarm): "Requirements The flea swarm's last action was Swarming Bites, and it dealt damage to at least one enemy. Effect The flea swarm drinks the creatures' blood. Each victim becomes Drained 1 and the swarm regains 3 HP for each victim drained."
- **Suck Blood** (Giant Flea): "Requirements The giant flea's last action was a successful proboscis Strike. Effect The giant flea drinks the creature's blood. The victim becomes Drained 1 and the flea regains 5 HP."
- **Feed** (Vampire Rival Necromancer): "Requirements The vampiric creature's most recent action was a successful jaws Strike that dealt damage. Effect The vampiric creature drains blood from its victim, dealing minimum jaws damage and regaining 10 Hit Points."

## Approaches

1. **All three as reviewed event-history entries (chosen).**
2. The fleas only, leaving Feed out because the module has no "minimum damage" helper. Rejected: it is one entry and the plan can settle it.

## Design

1. **Giant Flea's Suck Blood.** Offered when the flea's last action was a successful proboscis Strike that damaged its target, read from the event log. The victim becomes Drained 1 and the flea heals 5 HP.
2. **Flea Swarm's Suck Blood.** Offered when the swarm's last action was Swarming Bites and it damaged at least one enemy. Each victim in the event's `damagedIds` becomes Drained 1 and the swarm heals 3 HP per victim.
3. **Vampire Rival Necromancer's Feed.** Offered when the creature's most recent action was a successful jaws Strike that dealt damage. The victim takes the jaws' minimum damage and the creature heals 10 HP. The plan settles how to apply minimum damage; if it cannot be done as the text reads, the entry stays off and the audit says why (**owner-review point**).
4. **Drained.** A victim already Drained gets the system's normal stacking. Healing is capped at maximum HP.
5. **Left out.** Nothing. The other two "Feed" rows (Arctic Bloom, Yaiafineti) are a different ability and not self buffs, unchanged.

## Testing

Giant Flea: offered only after a proboscis Strike hit that damaged, not after a miss or another action; Drained 1 and 5 HP healed, capped at maximum HP. Flea Swarm: offered only after Swarming Bites that damaged at least one enemy; each damaged victim becomes Drained 1 and the swarm heals 3 per victim, none for an undamaged one. Feed: offered only after a jaws hit that dealt damage; minimum damage and 10 HP healed; Drained stacking is the system's. A changed text disables an entry; the audit golden moves Suck Blood x2 and Feed x1 from not-offered to offered and `MIN_OFFERED_COUNT` rises; the other abilities' reasons are unchanged. The ticket stays open as the tracker; a live check has a Giant Flea bite and use Suck Blood, and a Flea Swarm use it on two victims.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
