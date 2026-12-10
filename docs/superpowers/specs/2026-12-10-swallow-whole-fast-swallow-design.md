# Swallow Whole and Fast Swallow (#1421)

Refs #1421, stays open as the tracker.

## Intent

AI actors can't use Swallow Whole (52 variants, 164 items; the compendium
entries are only a size, damage, Rupture value and a glossary pointer), and
Fast Swallow ("Trigger: the rumindrol Grabs a creature. Effect: it uses
Swallow Whole") has no executor. This spec makes Swallow Whole executable
with the full glossary rules, and invokes it from Fast Swallow.

Rules source: `PF2E.NPC.Abilities.Glossary.SwallowWhole` in the installed
system's `lang/en.json`.

## Goals

- Swallow Whole as an action: Athletics against the grabbed creature's
  Reflex DC.
- Fast Swallow as a reaction through #1403's `reactorGrabs` trigger.
- The full swallowed state, damage, escape, Rupture and corpse-cutting.

## Non-goals

- Variant-specific swallow clauses beyond the glossary (ticketed).
- Swallowed-creature spellcasting limits (ticketed).

## Approaches

1. **Token stays on the map, snapped into the swallower's space (chosen).**
   Reuses #1385's carry mechanism; the creature stays in the tracker, so
   targeting and end-of-turn hooks keep working.
2. Remove the token from the scene. Breaks the tracker, targeting and
   end-of-turn hooks.
3. Narrate only. No board state; nothing enforceable.

Scope: full (chosen) versus a smaller swallow/damage/Escape slice with
Rupture and corpse-cutting ticketed. Capacity: default 1 with an override
(chosen) versus uncapped below the maximum size.

## Design

### Invoking
- Requires a creature the NPC has grabbed (`grabRecordOf` from
  `scripts/dungeon-strike-riders.mjs`).
- The target must be at or below the listed size.
- Athletics versus the target's Reflex DC. On success the creature is
  swallowed; on failure nothing changes.
- Fast Swallow uses `reactorGrabs` (#1403) with the same executor.

### Capacity
- Default 1; an optional per-ability `capacity` override in the reviewed
  table.
- A swallowed creature of the maximum listed size makes the swallower full
  regardless of capacity.

### Board representation
- The token snaps into the swallower's space and follows it via the #1385
  carry mechanism, staying in the combat tracker.
- A "Swallowed" effect marks it.

### Swallowed state
- Native Grabbed and Slowed 1.
- Breath-holding through #987 Remaining Air.
- The listed damage on swallow and at the end of each of the swallowed
  creature's turns.
- The grab no longer occupies the swallower's jaws, so it may Strike or
  Grab again; it can't attack swallowed creatures.

### Swallowed creature's attacks
- Only unarmed attacks or weapons of light Bulk or less may target the
  swallower; the swallower is Off-Guard to them.
- Enforced in the candidate generator for AI-controlled swallowed
  creatures; the Off-Guard effect is applied to the swallower.

### Getting out
- **Escape** against the grab: the creature exits into an adjacent space and
  any other creature grabbed in the jaws is freed.
- **Rupture:** a single piercing or slashing hit on the swallower at or
  above the Rupture value frees the creature. Detected with the #1156
  `preUpdateActor`/`updateActor` damage-detector pattern
  (`scripts/ostovite-chariot.mjs`).
- Either exit ends Swallowed and breath-holding; the creature can breathe
  immediately and exits the swallower's space.
- **Corpse cutting:** a GM token action on a dead swallower spends 3
  combined adjacent actions to free the creature.

### Data
- `data/npc-swallow-whole.json`, reviewed, built from the 52 variants:
  size, damage, Rupture and optional `capacity` per ability.
- Audit fixture coverage in the style of the other `tests/fixtures/*-audit.json`
  fixtures so a new variant fails a test until reviewed.

## Architecture impact

New `scripts/npc-swallow.mjs`, wired into the reaction framework
(`scripts/npc-reactions.mjs`, `scripts/npc-reaction-triggers.mjs`) and the
grab and carry code. `docs/architecture.md` is refreshed in the plan.

## Deployment impact

None.

## Left to the builder

- Exact exit-space selection; effect names; the corpse-cutting action UI.
- Depends on #1403 (`reactorGrabs`) for Fast Swallow, and #1385 (merged).
