# Advanced Encounter Builder: GM Changes a Force's Hostility Mid-Combat

**Issue:** #1224 — GM changes a force's hostility mode or hostile pairings between forces during combat.

**Builds on:** #1083 (`docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`), `scripts/force-hostility.mjs` (`areHostile`, `areHostileForces`, `readForces`, `withRetaliation`, `recordAttack`), `scripts/dungeon-combat.mjs` (`autoResolveIfDecided`, `combatSideStatus`), `scripts/module.mjs` (`getCombatTrackerEntryContext` hook).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

During a running combat built from the multi-force builder, the GM can change **who fights whom** among the non-party forces: switch a force between "Party only" and "Everyone", and make any two forces hostile to each other or at peace. This covers two enemy forces making peace, a faction turning on the other enemy forces, and undoing a retaliation pairing that a stray attack or area spell created.

## Investigation findings

- The combat flag `pf2e-dungeon-crawl.forces` is `{ [forceId]: { hostility: "players" | "all", hostileTo: [forceId] } }`. `areHostileForces` treats two non-party forces as hostile when either is `all`, or when either force's `hostileTo` names the other. The party is hard-wired hostile to every non-party force (`areHostileForces`, `forceIdOf`).
- `recordAttack` / `withRetaliation` already write pairings into the same table during play, so GM edits and retaliation share one store.
- AI targeting, stealth detection, area-spell ally awareness and combat end read the relation each time, so a table change takes effect on the next evaluation with no consumer changes.
- `autoResolveIfDecided` ends the combat when no two living combatants are hostile (#1083 decision 6).
- There is no GM control surface for forces during combat. The module already registers a combat-tracker context menu (`scripts/module.mjs`, `getCombatTrackerEntryContext`).
- #1083 excluded a friendly or neutral force mode; an "allied with the party" state would touch every consumer of the relation.

## Resolved decisions

1. **Scenarios in scope (owner):** two enemy forces make peace; remove a retaliation pairing; flip a force between "Party only" and "Everyone".
2. **No ally state (owner):** the party stays hostile to every non-party force. "A faction turns on the party's side" becomes its own ticket, **#1443**.
3. **Peace with an `all` force (owner):** the pair control is **disabled with an explanation**; the GM changes modes explicitly. No automatic mode change.
4. **Entry point (proposed, approved):** a GM-only **Force hostility…** entry in the combat-tracker context menu, shown only when the combat has a `forces` table with at least two non-party forces.
5. **Combat-end check (proposed, approved):** after applying, run the same check as after a defeat; if no hostile pair remains, the combat resolves, with a warning in the dialog beforehand.
6. **Retaliation can re-add a pairing** (accepted limitation); a permanent peace is **#1444**.

## Approaches considered

- **Pure edit helper plus one table write (chosen).** `applyHostilityEdit(forces, edit)` returns a new, normalized table; the dialog applies it with one `combat.setFlag`. Testable without Foundry.
- **Per-click writes.** Each toggle writes immediately. Rejected: no way to review or cancel, and a combat-end check per click.
- **Extending the retaliation path** (`withRetaliation`) to also remove edges. Rejected: it is an attack-driven hook; GM edits are a separate, explicit action.

## Design

### Pure helper (`scripts/force-hostility.mjs`)

```js
applyHostilityEdit(forces, { modes, pairs }) → { forces, changes }
// modes: { [forceId]: "players" | "all" }
// pairs: [{ a, b, hostile: boolean }]
```

- Mode edits set `hostility` on existing forces only; unknown ids are ignored.
- A pair edit with `hostile: true` adds each force to the other's `hostileTo`; `false` removes both directions. A pair edit is **rejected** (reported in `changes` as locked, table unchanged for that pair) when, after the mode edits, either force is `all`.
- The result is normalized: `hostileTo` lists are de-duplicated and contain no self-pairing and no id missing from the table. The input is not mutated.
- `changes` is a list of human-readable edit records used for the GM whisper.
- `isPairLocked(forces, a, b)` backs the dialog's disabled state.

### Dialog and entry point

A DialogV2 opened from the context menu entry. One row per non-party force with a mode select, and a pair matrix:

```
Force            Hostile to
Undead           Everyone ▾          (Party only | Everyone)
Goblins          Party only ▾
Bandits          Party only ▾

Pairs            Undead   Goblins   Bandits
Undead             —      locked*   locked*
Goblins          locked*    —       [ ] hostile
Bandits          locked*  [ ] hostile   —
* Undead is hostile to everyone; set it to Party only to edit this pair.
Party: always hostile to every other force (not editable).
```

- Pair checkboxes start from the current table, so retaliation pairings appear checked and can be unchecked.
- A pair is disabled while either force's mode in the form is "Everyone", with the explanation; changing a mode in the form re-evaluates the locks.
- If the edit would leave no hostile pair among living combatants (so the combat would end), the dialog shows a warning before Apply.
- The entry is GM-only and absent for legacy or dungeon-room combats (no `forces` table) and for combats with fewer than two non-party forces.
- All strings localized in `lang/en.json`.

### Apply

1. Re-read the live table (retaliation may have changed it while the dialog was open) and apply only the GM's edits to it with `applyHostilityEdit`.
2. Write the result with one `combat.setFlag(MODULE_ID, "forces", next)`.
3. Whisper the GM a one-line record built from `changes` (for example "Undead → Party only; Goblins–Bandits now hostile").
4. Run the same combat-end check used after a defeat (`autoResolveIfDecided`).

AI contexts, stealth detection and area-spell checks pick the change up on their next evaluation; no other code changes.

## Error handling

- A failed `setFlag` notifies the GM and leaves the table untouched; no whisper, no combat-end check.
- A locked pair edit is reported and skipped, never silently applied.
- A missing or malformed table hides the entry and makes `applyHostilityEdit` a no-op.
- Edits naming unknown force ids are ignored.

## Testing

- **`applyHostilityEdit` (pure):** mode flips; pair add and remove with symmetry; locked pairs rejected when either force is `all`, including after a mode edit in the same call; normalization (duplicates, self-pairings, unknown ids); input not mutated; merge with a concurrent retaliation pairing; `changes` text.
- **`isPairLocked`:** all mode combinations.
- **Relation after edit:** `areHostileForces` before and after for each scenario (peace, undo retaliation, mode flip).
- **Combat end:** peace leaving no hostile pair resolves the combat; a remaining hostile pair does not.
- **Entry visibility:** shown only for a GM, with a table, with at least two non-party forces.
- **Live verification:** a three-force combat (Undead = Everyone, Goblins and Bandits = Party only): make Goblins and Bandits hostile and confirm they fight; set Undead to Party only and make peace between all three; confirm the combat ends when only non-hostile combatants remain.

## Architecture impact

None expected: `applyHostilityEdit` lives in the existing `scripts/force-hostility.mjs`. If the dialog is added as a new `scripts/` file the plan runs `update-architecture-docs` in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- An "allied with the party" force state — **#1443**.
- A permanent "never retaliate" option so peace holds against later attacks — **#1444**.
- Per-creature hostility and retaliation granularities (#1225).
- Changing a force's budget, filters or membership during combat.
- Restricting players' manual targeting.

## Left to the plan

The dialog markup and localization keys; where the dialog lives (new file or an existing combat UI module); how the combat-end preview is computed without applying the edit; the exact whisper wording.
