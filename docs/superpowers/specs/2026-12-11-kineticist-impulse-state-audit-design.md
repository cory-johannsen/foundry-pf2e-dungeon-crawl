# Kineticist impulse-state rows: audit and the one modelled row (#1857)

Refs #1857, stays open as the tracker. Follow-up from #1120 (owner approved no kinetic impulse: none parses). Source of truth is the feat text in pf2e 8.7.2.

**Builds on:** #1120's kinetic state (`scripts/kinetic-state.mjs`, `scripts/kinetic-requires.mjs`, `docs/superpowers/specs/2026-10-10-kinetic-and-spellshape-state-design.md`) and the audit fixture `tests/fixtures/kineticist-feat-audit.json`.

## Finding

The kinetic-state machinery is merged but no real impulse uses it: all 14 kineticist rows that mention the aura, gate or junction go beyond the closed predicates (13 in the effect text, 1 in the Requirements line), so they stay `impulse-state`. Reading each against the machinery:

- **Turn-start triggers do not exist.** Imperious Aura ("Trigger: Your turn begins. Use a stance impulse that affects your kinetic aura") and Effortless Impulse ("Trigger: Your turn begins. Sustain one of your active impulses") need a turn-start trigger for feats; `scripts/` has none, and sustained-impulse tracking does not exist either.
- **"Gate deactivated" is cheap.** `kineticState` already reports whether the aura is active, so "gate deactivated" is the aura being off.
- **Elemental Transformation** (1 action, once per day, polymorph, primal; Requirements: "Your kinetic gate is deactivated"; effect: you are affected by an Elemental Form spell with the same trait as your kinetic element, heightened to any rank up to half your level rounded up) needs the module to cast Elemental Form on the kineticist with a chosen element and rank. Nothing in `scripts/` does that today.

## Approaches

1. **Model Elemental Transformation only; give every other row a reason (chosen).**
2. Also model Clear as Air and Walk Through the Conflagration (most combat value). Each pulls in a new mechanism (an invisibility sustain with a reuse penalty; open-flame detection), which makes this spec much larger. Rejected for now.

## Design

1. **Modelled row.** Elemental Transformation. The requirement becomes a closed predicate `gateDeactivated`, true when `kineticState` reports no active aura. The effect is Elemental Form with the trait of the kineticist's kinetic element, at the highest rank up to half their level rounded up. A kineticist with two elements uses the first for the AI. The row leaves `impulse-state` for the reviewed list, with its text pinned by hash like the other reviewed entries.
2. **Review gate.** At plan time the planner confirms that the existing self-cast spell path can cast Elemental Form with a chosen element and rank, and that it does not conflict with the form state in `scripts/form-state.mjs`. If it cannot, the row stays `impulse-state` with the reason and a follow-up ticket, and the modelled list is empty, which is a legitimate outcome of the audit.
3. **The other 13 rows, reasons recorded in the audit fixture.**
   - Turn-start triggers (new mechanism): Imperious Aura, Effortless Impulse. One follow-up ticket for a turn-start trigger shape; Effortless Impulse also needs sustained-impulse tracking.
   - Group B, a follow-up ticket per row: Clear as Air (invisibility sustain with a reuse penalty), Walk Through the Conflagration (open-flame detection), Two-Element Infusion (split damage types and an odd-total choice), Fresh Produce (an item a creature in the aura eats).
   - Group C, a reason only: Crawling Fire (summons a creature), Igneogenesis (creates a stone object), Rattle the Earth (Earthquake from you), Drowning Mist (aura terrain and breath-holding), Eternal Torch (unlimited-duration light), Omnikinesis (replaces an impulse feat outside combat), Extract Element (not found in the 8.7.2 packs by name; the audit entry is the reference).

## Testing

`gateDeactivated` holds with no aura and fails with one; Elemental Transformation is offered once per day and only when the gate is deactivated, with the element's form and the heightened rank; the pinned text disables the entry when it changes; every `impulse-state` row has a reason in the audit; the audit counts. After merge the ticket goes to `verification`: a kineticist NPC whose aura is off.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
