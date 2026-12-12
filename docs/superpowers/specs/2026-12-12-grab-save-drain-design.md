# AI NPC grabbed-creature save-and-drain abilities (#2023)

Refs #2023, stays open as the tracker. Split from #1684 (which builds the Athletics-based drink shape). Tracker: #1586.

**Builds on:** #1684's drain table (`data/npc-drain-abilities.json`, `scripts/npc-drain.mjs`, `scripts/npc-drain-apply.mjs`), the Fortitude basic-save pipeline and the reviewed-table pattern pinned by `descriptionHash`. Texts are from pf2e 8.7.2.

## Scope

The ticket names eight abilities. The real texts split as follows.
- **Modelled:** Take Root (Corpse Sugi DC 32 1d6+13 piercing, Corpseroot DC 30 1d6+11, Blood-Pear Tree DC 38 2d6+17), Crush Chitin (Khravgodon and Tangle Khravgodon, DC 28, 2d12+9 piercing) and Suck Innards (Rakkatak, DC 22, 3d6 untyped).
- **Left out:** the Blood Drain family (every save-based text ends "Drained 1 until it receives any kind or amount of healing"), the last-action and attached-target shapes, the other Drain Blood variants, Smothering Grasp, Mortal Reflection; There There has no creature in 8.7.2.

## Approaches

One sensible way: a reviewed table with a family per shape, on the save and drain machinery that already exists. Modelling the until-healed Blood Drain family as well was considered; it covers about twelve more creatures but needs a new until-healed rule on the drained condition, so it is ticketed instead.

## Design

1. **Entries**, each pinned by `descriptionHash`:
   - **Take Root** (once per round; requires a Grabbed or Restrained creature): basic Fortitude save for piercing damage. On a failure the creature becomes Drained 1 (or its value rises by 1), Enfeebled for the Blood-Pear Tree, and the user regains 10 HP (15 for the Blood-Pear Tree). A creature that would reach 5 dies.
   - **Crush Chitin** (requires a Grabbed or Restrained creature): basic Fortitude save; the damage ignores the first 5 of the target's Hardness or resistance to physical damage; on a failed save the target takes -2 circumstance AC for 1 round.
   - **Suck Innards** (requires a Grabbed, Paralyzed, Restrained, Unconscious or willing creature within reach): basic Fortitude save; if the creature takes at least 12 damage the user regains 10 HP.
2. **How they run.** One new reviewed table, `data/npc-grab-save-abilities.json`, with a family per shape (a basic-save strike, plus the escalating-condition and kill-at-5 rules #1684's `drainStep` already has). The requirement reads the target, not the actor: a Grabbed or Restrained creature the user holds, or the wider list for Suck Innards. Damage uses the module's damage pipeline; the Hardness and resistance bypass reuses the "ignores" support the damage code has (the plan confirms it); healing is capped at maximum HP.
3. **Left out, filed by the reporter.** The no-save and save Blood Drain families whose text needs "Drained 1 until healed" (one ticket for the until-healed rule plus these entries); the last-action and attached-target shapes (Void Zombie, Giant Bloodseeker, the Bloodseekers); the Drain Blood variants other than the Blood Hag's (Sabosan, Drainberry Bush, Strangleroot, Fulthrethu, Anophilex); the Middenworm, the Mandragora Swarm reaction and the Blood Drain trap; Smothering Grasp; Mortal Reflection. There There is noted on the ticket and not filed.

## Testing

Each entry is offered only against a target meeting its requirement. Take Root: the save degrees, Drained rising by 1, the kill at 5, the heal on a failure and the once-per-round limit. Crush Chitin: the resistance bypass and the -2 AC for 1 round on a failure. Suck Innards: the heal only at 12 or more damage. A changed text disables its entry. The audit rows move to offered. Fixtures carry the live shape of the grabbed and restrained conditions. After merge the ticket goes to `verification`: a live Corpseroot or Khravgodon against a grabbed party member, then a Rakkatak.

## Architecture impact

A new data table and a small executor file: the plan updates the architecture docs.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
