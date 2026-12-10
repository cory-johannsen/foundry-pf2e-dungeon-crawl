# Vermlek Inhabit Body, Inhabit Centaur Body and Abandon Body (#1674)

Refs #1674, stays open as the tracker. Capability ticket split from #1585 (`docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md`).

**Depends on:** #1858's requirement predicates (`npcSelfRequirementHolds`) and #982's corpse tracking (`scripts/corpses.mjs`).

## Scope

The vermlek family (Vermlek, Vermlek Centaur 3-4 and 5-6, Veteran Vermlek, Festering Vermlek) gets the inhabit and abandon cycle. Abandon Body (2 actions, manipulate): requires inhabiting a body; the vermlek crawls out, regains 10 HP (15 for the centaurs) and leaves a husk. Inhabit Body (3 actions): requires not already inhabiting a body and an adjacent Medium humanoid dead for at most a week; Inhabit Centaur Body is the same for a dead centaur. While inhabited the vermlek loses its bite, wields weapons, and gains +3 circumstance to AC (the items already carry a toggleable `inhabit-body` / `inhabit-centaur` roll option for that).

Out of scope, ticketed: Unsettling Movement, the 30-ft Will save (DC 19 or 23) for Frightened 1 with a 24-hour immunity per source, fired on both abilities.

## Approaches

1. **Build Inhabit, Inhabit Centaur and Abandon together (chosen).** Abandon's state is only ever set by Inhabit.
2. Abandon Body alone against a hand-set toggle. Nothing in play would ever inhabit a body. Rejected.

## Design

1. **State.** The vermlek's own `inhabit-body` or `inhabit-centaur` roll option is the state, with a record on the actor naming the inhabited corpse (token id and name). They are set and cleared together; if they disagree the record wins and the roll option is corrected.
2. **Inhabit.** Two reviewed entries pinned by `descriptionHash`. Corpse filter: adjacent, dead for at most a week, unused; Medium humanoid for Inhabit Body, a centaur for the variant. Effect: sets the roll option and the record, and drops the bite Strike from candidates while inhabited, at the same choke point as the form restrictions (#1554). Requirement: not already inhabiting, read from the same state.
3. **Abandon Body.** Five reviewed entries pinned by `descriptionHash`. Requirement: a new `inhabitingBody` predicate in the #1858 set, true when the record names a corpse and the roll option is on; it takes the kind, since the centaur texts require a centaur body. Effect: turns the roll option off, clears the record, heals 10 or 15 through the self-heal path (cross-checked against the item's `@Damage[N[healing]]`), and marks the corpse a husk. A husk cannot be inhabited again or used by other corpse abilities.
4. **Death while inhabiting.** The record is dropped with the actor; nothing further.
5. **Audit.** The three Abandon Body `statefulResource` rows move to modeled; Unsettling Movement stays listed and is ticketed.

## Testing

Inhabit is offered only against the right corpse (adjacent, in time, unused, right kind), sets the state and drops the bite Strike; Abandon is offered only while inhabiting, heals the right amount per creature, clears the state and husks the corpse, and a husk is no longer a valid target; the record and roll option stay consistent; the hash pins and audit fixture pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.
