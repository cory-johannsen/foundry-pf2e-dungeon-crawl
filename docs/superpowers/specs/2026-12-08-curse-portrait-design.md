# Grayscale Portrait for Curse of Darkness (#1211)

**Issue:** #1211 — recolor the cursed creature's actor portrait while the curse lasts. Deferred from #1096. Sibling: #1208 (grayscale item icons).

**Builds on:** `docs/superpowers/specs/2026-10-09-curse-suppression-and-removal-design.md` (#1096), `docs/superpowers/specs/2026-12-08-curse-item-icons-design.md` (#1208: `isDesaturated`, the `pf2edc-desaturated` class and its hooks), `scripts/curse.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: the sheet portrait, chat avatars and the combat tracker thumbnail.

## Summary

#1096 applies a grayscale filter to the cursed token only, and #1208 extends it to item icons while excluding the portrait. This draws the actor portrait in grayscale on the surfaces the table sees all session, as a display-only filter driven by the same curse record.

## Intent and why

Curse of Darkness turns the creature's coloration to gray. The portrait is the creature's face in the sheet, in chat and in the tracker, and should match the token.

## Goals, non-goals, anti-goals

- **Goals:** a grayscale portrait on the actor sheet, chat avatars and the combat tracker thumbnail; the same lifecycle as the token filter; fully reversible with no stored state.
- **Non-goals:** rewriting any image; the Actors directory and compendium thumbnails; the token HUD and tooltips; other curses.
- **Anti-goals:** changing the actor's `img`; the portrait and the token disagreeing about whether the creature is cursed.

## Findings

#1208's design provides a pure `isDesaturated(actor)` and a `pf2edc-desaturated` class applied by render hooks, and its stylesheet rule excludes the portrait on purpose. A portrait is drawn in the sheet header, as a speaker avatar on chat messages, as a thumbnail in the combat tracker and in directories.

## Approaches

1. **Sheet portrait, chat avatars and the combat tracker (chosen).** The three surfaces the table sees all session.
2. The sheet portrait only. Smallest, but chat and the tracker would stay in color. Rejected.
3. Everywhere the actor's art appears, including the directory. Thorough but recolors places nobody is looking at. Rejected.

## Design

1. **Source of truth.** `isDesaturated(actor)` and the `pf2edc-desaturated` class from #1208, which follow the curse record that drives the token filter. A suppressed curse stays gray, as with the token; only removal clears it.
2. **Three surfaces.** The sheet-render hook that tags the sheet root for #1208 also applies the grayscale rule to the header portrait. The `renderChatMessageHTML` hook tags the speaker avatar for a message whose speaker actor is desaturated. The `renderCombatTracker` hook tags the combatant's thumbnail when its actor is desaturated. The Actors directory and compendium thumbnails stay in color.
3. **Refreshing.** Applying or removing the curse re-renders the actor's open sheets (#1208's refresh) and the combat tracker.
4. **No data changes.** The actor's `img` is never written.

## Error handling and edge cases

- An unreadable actor means not desaturated: no class.
- A combatant with no actor is skipped.
- Whatever #1208 does for a suppressed curse, this follows, so the two never disagree.

## Testing

The class lands on the portrait, the chat avatar and the tracker thumbnail for a desaturated actor and on none of them otherwise; a removed curse clears them; the directory is never touched; a test pins that this and #1208 share one helper and agree.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

The exact CSS selectors for the PF2e sheet header, chat avatar and combat tracker; whether the portrait rule lives beside #1208's stylesheet rule.
