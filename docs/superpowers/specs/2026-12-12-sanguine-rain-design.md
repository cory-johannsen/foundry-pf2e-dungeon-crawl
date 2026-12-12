# AI NPC zones: relational effects, Sanguine Rain (#1965)

Refs #1965, stays open as the tracker. Left out of #1762 by the completeness rule. Tracker: #1590.

**Builds on:** #1762's zone machinery (`docs/superpowers/specs/2026-12-10-npc-zone-and-area-abilities-design.md`, `scripts/prose-zones.mjs`, `createZone`), #1774's obscuring-cloud visibility (`scripts/obscuring-zones.mjs`, `obscuringVisibility` in `scripts/light-model.mjs`), `visibilityBetween` and its DC 5 flat check for concealed targets, and the persistent-damage recovery code in `scripts/dungeon-combat.mjs`. Texts are from pf2e 8.7.2.

## The ability

Sanguine Rain (Vitalia, 2 actions, once per day): "creating a cascading rain of vital fluids in a 15-foot emanation. All creatures in the area are Concealed from one another. A creature that benefits from consuming blood (such as bloodseekers or vampires) gains fast healing 10 while in the area. While in the area, a creature taking persistent bleed damage cannot end that condition, even if it spends actions to attempt a flat check to do so. The rain lasts for 1 minute."

## Approaches

One sensible way: a reviewed entry on #1762's zone machinery, with the relational concealment as a new rule beside #1774's obscuring clouds. Building only the fast healing would give foes a partial ability, which is why it was left out of #1762.

## Design

1. **One reviewed entry** (Vitalia, pinned by `descriptionHash`): a 15-foot emanation zone lasting 1 minute through `createZone`.
2. **Concealed from one another.** A new zone flag `concealsWithin: true`, read the way #1774 reads `obscuring`. A new visibility rule `mutualConcealment` makes an observer see a target as "concealed" when both are inside the same zone and the observer has no precise non-visual sense. It is folded in through `worseVisibility`, so the existing DC 5 flat check applies and a creature outside the zone sees inside as normal. The cloud lookup gets a variant that skips #1774's water-only restriction.
3. **Fast healing 10 for blood-drinkers.** #1762's zone effect gives fast healing 10 while a creature is in the zone. A creature "benefits from consuming blood" when it has the vampire trait or one of #1684's blood-drain abilities (Drink Blood, Blood Drain, Suck Blood); a GM can add the effect by hand for any other creature (**owner-review point**, since the text's list is not exhaustive).
4. **The bleed lock.** While a creature is inside the zone, a persistent bleed condition cannot be removed by the flat check. The plan intercepts the condition's deletion with a `preDeleteItem` hook that refuses it while the actor is inside an active zone, but only if it can attribute the deletion to the flat check, since healing and other effects must still end the condition. If it cannot, the lock stays off and the audit says why (**owner-review point**), while concealment and fast healing still ship.
5. **Zone lifetime.** The zone ends after 1 minute through #1762's world-time expiry, which removes the concealment and the lock together.
6. **Left out.** Nothing is dropped by this spec beyond the fail-closed lock.

## Testing

Two creatures inside a zone see each other as concealed and a creature outside sees inside as clear; a precise non-visual sense is unaffected; the DC 5 flat check applies to an attack on a concealed target. A vampire gains fast healing 10 inside the zone and not outside. A flat-check recovery is blocked inside the zone and other removal is not, and it works again once the zone ends. A changed text disables the entry and the audit row moves to offered. After merge the ticket goes to `verification`: a live Vitalia casting Sanguine Rain over a party and a bloodseeker.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
