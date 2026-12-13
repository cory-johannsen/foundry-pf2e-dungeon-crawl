# Vomit stolen items on consuming an extradimensional space (#2355)

Refs #2355, #1979, #1591, stays open as the tracker. Left out of #1979 (`docs/superpowers/specs/2026-12-12-claim-wealth-design.md`). Text is from pf2e 8.7.2 (Nalfeshnee, Claim Wealth).

**Builds on:** `scripts/stolen-items.mjs` (#1979: `claimItems`, `releaseStolenItems` and its reason table) and #2354's regurgitate control.

## Problem

Claim Wealth: "If the demon dies, is affected by a teleportation effect, or consumes an extradimensional space (such as a bag of holding), they vomit up all the items." #1979 handles death and teleportation only. The demon has no ability that consumes or swallows anything, so the only way it takes an extradimensional space into its own is Claim Wealth stealing one. 45 pf2e items carry the `extradimensional` trait.

## Approaches

1. **Claiming an item with the `extradimensional` trait triggers the vomit (chosen).** The only way the module can have the demon take a space into its own, and it reads a trait the data already carries.
2. A GM-only "the demon consumed a space" button. More flexible, but the claim itself would not trigger it. Rejected; #2354's "regurgitate all" already covers a GM ruling.

## Design

1. **The trigger.** When Claim Wealth claims an item whose traits include `extradimensional`, the demon vomits up everything it holds, including that item. The trait is read the way the module reads other item traits (the Set on the item; `system.traits.value` is the written Array).
2. **How it is released.** `claimItems` stores the claim as today, so the item is in `stolenItems` with the rest. The claim path then calls `releaseStolenItems` with a new reason, `extradimensional`, at the demon's own square. The existing release creates the vomit loot actor and token holding every stored item with its data unchanged and clears the record, so everything lands together, the bag too.
3. **The reason text.** The reason table gets `extradimensional: "consumes an extradimensional space"`, so the chat line reads as for death and teleportation, and the GM whisper names the item that triggered it.
4. **The AI** does not avoid such items: the text gives it no way to know and nothing in the module values them, so Claim Wealth's item choice is unchanged.
5. **Any other case** is a GM ruling, covered by #2354's "regurgitate all".
6. **Left out.** Detecting a space by anything other than the trait, such as a container with extradimensional text but no trait.

## Owner-review points

Vomiting the triggering item with the rest, rather than leaving it claimed, is this spec's reading of "vomit up all the items". Reading "extradimensional space" as the `extradimensional` trait is also this spec's call.

## Testing

Claiming an item with the `extradimensional` trait releases every stored item, including it, as one vomit loot actor at the demon's square, with a chat line and a GM whisper naming the item; the record is cleared. Claiming an item without the trait stores it and releases nothing. Death and teleport still release as before. The reason text is correct for the new reason. Fixtures carry the live shape of item traits (Set on the item, Array in `system.traits.value`) as well as the compendium shape.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
