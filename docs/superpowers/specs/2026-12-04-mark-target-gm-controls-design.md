# Mark Target: GM Dismiss, Trusted-Ally Editing and Source-Death Ruling

**Issues:** #1624 (GM Dismiss action), #1625 (GM ally-list editing), #1628 (dead source and Mark Target). Follow-ups from #1102 (owner-approved descope, PR #1615).

**Builds on:** #1102 (`docs/superpowers/specs/2026-10-09-sustained-save-effects-design.md`; `scripts/sustained-effects.mjs`: `readSustaining`, `recordSustaining`, `executeDismissMark`, `shouldDismissMark`, `designateAllies`, `extendMarkEffect`, `markAllyRules`), #1224 (`scripts/force-hostility-dialog.mjs`, the GM-only tracker context-menu entry pattern).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; tracker-menu dialog chosen; rules as written for a dead source).

## Summary

The GM gets a way to dismiss a sustained effect and to edit Mark Target's trusted allies, from a dialog on the source combatant. For a dead source, the owner ruled rules as written: the mark stays.

## Intent and why

Mark Target can today only be dismissed by the AI candidate, and the trusted-allies list is only editable through the `trustedAllies` flag. The GM needs both as overrides.

## Goals, non-goals, anti-goals

- **Goals:** a GM-only dialog listing a source's sustained effects with a Dismiss button and a trusted-ally editor; no change to the AI's Sustain and Dismiss behavior.
- **Non-goals:** controls for non-dismissible abilities (Soul Scream, Hypnosis); ending a mark when its source dies; a control on the mark effect or sheet.
- **Anti-goals:** a house rule on source death; patching pf2e's effect sheet; a dialog write that leaves effects and the record out of step.

## Approaches

- **A. A dialog from the source combatant's tracker context menu (chosen).** One record per source drives it; matches the #1224 pattern.
- **B. Controls on the mark effect or its chat card.** Easier to find from the target but needs sheet patching and splits one record across several targets. Rejected by the owner.

## Design

1. **Entry point.** A GM-only "Sustained effects…" item in the combatant context menu, registered beside the #1224 item in the `getCombatTrackerEntryContext` hook in `scripts/module.mjs`. It shows only when the combatant's actor has a non-empty `sustaining` record, including a defeated source.
2. **Dialog.** A new `scripts/sustained-effects-dialog.mjs` lists each sustained ability from `readSustaining`: name, its living marked targets, and rounds sustained against its cap.
3. **Dismiss (#1624).** A button on each ability whose record is `dismissible` (Mark Target only today). It removes the mark effects from every target and clears the record, as the AI's `executeDismissMark` does; the AI's hostile-alive check (`shouldDismissMark`) does not apply, because the GM decides. The GM confirms first, and a chat note records the dismissal.
4. **Trusted allies (#1625).** For an ability with `allyDesignation`, a checklist of the source's allies defaulting to the current `trustedAllies`. The GM can check up to `allyDesignation.max` and can also remove allies (the AI never does). Saving rebuilds each target's mark effect through `extendMarkEffect` and writes the record through `recordSustaining`. Allies are the combat's party-side creatures relative to the source, with no line-of-sight requirement (a GM override).
5. **Pure helpers.** `applyAllyEdit(entry, tokenIds, max)` normalizes, de-duplicates, drops unknown tokens and caps the list; a dismissal planner decides which effects to remove. Both are testable without Foundry.
6. **Dead source (#1628), rules as written.** Mark Target "fades away naturally after 1 day"; nothing ties it to the venator staying alive. The mark stays when its source dies and is still removed at combat end, as today. No `deleteToken` listener. The ticket closes with this ruling.

## Error handling and edge cases

- A vanished mark effect is skipped with a whisper, as `sustainMarks` does; the record is still written for the rest.
- Only the GM who opened the dialog applies the edit. Non-GMs never see the menu item.
- Editing allies on a record with no live targets writes the list and changes no effects.

## Testing

- `applyAllyEdit`: caps at the max, de-duplicates, removes, drops unknown tokens.
- Dismiss clears the record and removes the effects; the menu item shows only with a record, including for a defeated source.
- Saving allies rebuilds each mark's rules (the `trusted-ally` slug) through `extendMarkEffect`.
- Non-dismissible abilities show no Dismiss button; an ability without `allyDesignation` shows no ally editor.
- Existing #1102 tests still pass.

## Architecture impact

A new `scripts/sustained-effects-dialog.mjs` imported from `module.mjs`: the plan includes running the `update-architecture-docs` skill in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Dialog layout and wording; localization strings; how the source's allies are gathered (the combat's `combatantAllies` helper is the likely reuse).
