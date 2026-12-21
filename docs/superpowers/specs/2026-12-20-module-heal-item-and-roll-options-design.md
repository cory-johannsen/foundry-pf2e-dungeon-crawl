# Module-driven heals pass the item and roll options (#3228, #3277)

Refs #3228 and #3277, which stay open as trackers. From worker-1's #2763 (PR #3227) and #2766 work. On the #1574 list.

## Intent

pf2e's `applyDamage` learns a heal's traits only from the `item` and `rollOptions` it is
given. Two module wrappers read them: `scripts/cursed-healing.mjs` (#2763, halves healing
for the Death Grip curse) and the Suspend Soul seam in `scripts/suspend-soul.mjs` (#2766,
decides whether a heal is magical). Every module-driven heal passes only
`{ damage: -n, token }`, so the traits are unreadable. Result: a cursed creature healed by
the module is not halved (#3228), and a suspended creature's HP stays frozen because the
magical re-save cannot fire (#3277).

## Correction to #3228

The ticket names the Baykok's Wasting Curse. The pack's Wasting Curse text (baykok) only
makes the target Drained 1 and says nothing about halving healing. The halving is the Death
Grip curse: "While the curse lasts, the creature regains only half as many HP from effects
with both the healing and vitality traits" (the module's own #2763 text; the Slithermaw:
"from vitality healing effects"), rounded down with no minimum. The reporter is asked to
retitle #3228.

## Goals

- Every module-driven heal gives the wrappers a readable item and its traits.
- A new heal path added later cannot skip this.

## Non-goals

- No change to either wrapper's rule. No traits are ever guessed.

## Approaches

1. Patch each site by hand. Rejected: a new heal path would repeat the gap.
2. A shared pure helper plus a scan guard. **Chosen.**
3. Make the wrappers infer traits from the chat card. Rejected: module heals post their own
   roll cards and the inference would be a guess.

## Heal paths (every module-driven negative `applyDamage`)

- `castHealSpellAndApply` (`dungeon-combat.mjs` ~11401) and `castDualHealAndApply` (~11502).
- Two more spell-heal sites (~11581 and ~11671).
- The NPC area heal (~12574).
- Battle Medicine (`battle-medicine.mjs` 395).
- The ally-effect heal (`combat-leaves-4.mjs` 4545, `skipIWR: true`).
- A reaction heal (`combat-leaves.mjs` 2495).
- The shared heal helper (`combat-primitives.mjs` 3038).
- Any further site the scan finds (regeneration or fast healing, if any).

## Design

1. New pure `scripts/heal-args.mjs`: `healApplyArgs({ amount, token, item, skipIWR })`
   returns `{ damage: -amount, token, item, rollOptions, skipIWR? }`, where `rollOptions`
   is a Set of `item:trait:<t>` for the item's traits (`item.system.traits.value`, an Array
   in the source, or `item.traits`, a Set on a live document). That is the shape both
   wrappers already read, so neither changes.
2. Each site passes its real source item: the spell, the Battle Medicine feat or action,
   or the ability or feature item.
3. A heal with no real item (regeneration or fast healing, if the scan finds any) passes
   none and keeps today's GM note; traits are never guessed.
4. A scan guard test over `scripts/`, the pattern of the `strike-damage-guard` (#1284):
   every `applyDamage` with a negative amount must be built through the helper or be on a
   short reviewed allowlist with a reason (the wrapper itself, the no-item heals). It joins
   the whole-scripts scan guards run before pushing.
5. Battle Medicine carries only healing and manipulate, so Death Grip correctly does not
   halve it (it needs both healing and vitality) and Suspend Soul correctly treats it as
   non-magical; in both cases the "traits could not be read" whisper no longer fires.
6. The plan first confirms with a read-only live query that pf2e's `applyDamage` accepts
   `item` and `rollOptions` on a negative amount with no side effects.

## Live data shape

Item traits are `system.traits.value` (an Array) in source and `item.traits` (a Set) on a
live document; `rollOptions` is a Set. Fixtures give a live cursed actor and the live heal
call (a spell item with a Set of traits, a Battle Medicine item) alongside the compendium
shape, and a case with no item.

## Left to the builder

The scan's allowlist entries; the helper's handling of items with no traits.

## Architecture impact

Adds `scripts/heal-args.mjs`, imported by the heal sites; `docs/architecture.md` prose and
the `GROUPS` list are refreshed in the same merge (update-architecture-docs).

## Deployment impact

World reload; no containers or hosts.
