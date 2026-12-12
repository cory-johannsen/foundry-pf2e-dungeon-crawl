# Trip Up: compound-trigger reaction (#1888)

Refs #1888, stays open as the tracker. Split from #1402 at the owner's direction (2026-12-09). Parents: #1402, #1344.

**Builds on:** the reaction registry and the `attackedInReach` seam (`scripts/dungeon-combat.mjs`, `scripts/npc-reaction-triggers.mjs`), the recognised-but-off override in `scripts/npc-reaction-overrides.mjs`, and the proximity events from #1422. Texts are from pf2e 8.7.2.

## The abilities

- **Trip Up** (Gimmerling): "A creature critically fails a melee attack to hit the gimmerling or moves into a space within the gimmerling's treacherous aura. The triggering creature must attempt a Reflex save (DC 32). Critical Success: unaffected. Success: Off-Guard until the start of its next turn. Failure: 2d10 bludgeoning damage and Off-Guard until the start of its next turn. Critical Failure: as failure, and knocked Prone."
- **Trip Up** (Werendegar): the same shape with a thorny aura, Reflex DC 44 and 3d10 bludgeoning damage.
- **Slink** (Viper): already wired by #1422 as an `escapeMove` registry entry; the audit's `registryInvoking` list counts it as offered. Nothing to build.

## Approaches

1. **Both triggers, crit-fail first, the aura trigger only if it can be built on the #1422 proximity events (chosen).**
2. The crit-fail trigger only, with the aura trigger ticketed. Rejected as the default, but it is the fallback below.

## Design

1. **Slink.** Only the audit note changes, so the row reads as offered.
2. **Two reviewed entries**, pinned by `descriptionHash`: Gimmerling (DC 32, 2d10) and Werendegar (DC 44, 3d10). A new `saveEffectWithDamage` executor (named by the existing override) rolls the save, applies the damage through the normal damage path (so resistances apply) and applies the conditions the degree grants: Off-Guard until the start of the creature's next turn on a success, damage and Off-Guard on a failure, and Prone as well on a critical failure. It is a reaction offered through the reaction framework and spends the reactor's reaction.
3. **Crit-fail trigger (first increment).** A creature critically fails a melee attack against the reactor. The `attackedInReach` seam already sees the attack's degree, so the entry gets a `critFail` condition. It is offered after the roll, only for a melee attack that targets the reactor.
4. **Aura trigger (second increment).** A creature moves into a space within the creature's aura. The plan reads the aura's size from each creature's aura item and builds the trigger on the #1422 proximity events if they can report entering the aura, as opposed to ending a move adjacent. If the aura size can't be read, or the trigger can't be built on those events, it stays off and the crit-fail trigger ships alone (**owner-review point**). The reaction is not offered twice for one creature in one round, because it spends the reactor's reaction.
5. **Fail closed.** A text that doesn't match its pinned hash disables its entry. The `executable: false` flag is lifted only when the crit-fail trigger and the executor both ship.
6. **Left out.** Nothing is dropped by this spec. If the plan turns the aura trigger off, the reporter files a ticket for it with the reason.

## Testing

Each degree gives the right conditions and damage for both creatures, with the DC pinned per entry. A critically failed melee attack offers the reaction; a plain miss or a ranged attack does not. The reaction is spent once per round. A changed text disables an entry. The audit's Trip Up rows move to offered, `MIN_OFFERED_COUNT` rises and the Slink row reads as offered. Entering the aura offers the reaction and a creature already inside doesn't re-trigger it. After merge the ticket goes to `verification`: a live gimmerling reacting to a critically failed melee attack and to a creature stepping into its aura.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
