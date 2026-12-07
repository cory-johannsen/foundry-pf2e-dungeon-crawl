# Always-Visible Token Auras (Champion's Aura and Other pf2e Aura Rule Elements)

**Issue:** #1709 — pf2e draws an Aura rule element's border only while the token is hovered or the highlight key is held, so other players cannot see an aura such as Champion's Aura (15 ft) around a token. The owner wants it always visible to everyone.

**Builds on:** `scripts/curse.mjs` and `scripts/flanking-indicator.mjs` (per-client `refreshToken` visuals). Related but not reused: #984 zones (`scripts/prose-zones.mjs`).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; client-side overlay chosen, all auras shown by default with a per-aura opt-out).

## Summary

Each client draws a persistent overlay around any visible token whose actor has an active aura, using the aura's own radius and pf2e appearance. A world setting turns it on or off; a per-aura flag hides one aura.

## Intent and why

A live table session (Herman Brightshield, Champion's Aura; Foundry 14.371, pf2e 8.7.2) showed no pf2e setting makes an aura permanent: `AuraRenderers.draw` shows it only when `token.hover || layer.highlightObjects`, and highlight squares need the token's combat to be the active encounter. The Aura Effects module cannot help: pf2e's `ActiveEffectPF2e` refuses its effect type on actors and items. Interim workaround: hold Alt (unverified).

## Goals, non-goals, anti-goals

- **Goals:** every client sees active auras of visible tokens without hovering; the aura moves, resizes and disappears with its token and predicate; scene grid scale is respected; the owner's appearance edits (gold) apply.
- **Non-goals:** highlighting the squares inside the aura; applying aura effects (pf2e already does); Region-based auras; changing pf2e's hover behavior when the setting is off.
- **Anti-goals:** writing scene documents (no orphaned Regions to clean up); wrapping a pf2e internal such as `AuraRenderers.draw`; showing the aura of a token the viewer cannot see.

## Approaches

- **A. Module-owned Regions per aura token.** Persistent and Foundry-drawn, but writes scene documents, needs GM-only sync on move, resize, aura and predicate change, orphan cleanup, and separation from the #984 zone cleanups (`removeAllZones`, `sweepExpiredZones`, defeat cleanup). Rejected.
- **B. Client-side overlay (chosen).** Each client draws a PIXI shape from `actor.auras` on `refreshToken`. No documents, no cleanup, follows moves, reuses pf2e's radius, appearance and predicates. Costs: drawing it ourselves and relying on pf2e's aura data staying stable.
- **C. Patch pf2e's `AuraRenderers.draw` to always draw.** Smallest change but wraps a pf2e internal and fragile across pf2e updates. Rejected.

## Design

1. **Setting.** World setting "Always show auras", default on. When off, pf2e's own hover and highlight-key behavior is unchanged and nothing is drawn.
2. **Overlay.** For each token the viewer can see, draw a PIXI circle (or square, per the aura's shape) of the aura's radius measured from the token's edge (an emanation), in the aura's pf2e appearance colour: low-opacity fill, outline, no square highlight. It sits under the token art.
3. **Redraw.** On `refreshToken` (move, resize), an aura change and a predicate change (for example unconscious). It disappears when the token is hidden or deleted or the aura stops applying.
4. **Opt-out.** A flag on the aura's source item hides that aura, for players and GM alike. The control's location (item sheet or flag) is the builder's.
5. **Visibility.** The overlay follows token visibility: a viewer who cannot see the token sees no aura. Monster auras show to players the same as party auras (specifier's call, below).
6. **Scale.** The radius converts feet to pixels with the scene's `grid.distance`, so a 15 ft aura on a 50 ft-per-square scene is drawn at its true, small size.
7. **Data.** The radius, shape, appearance and the predicate are read from `actor.auras`. The shape of that data in pf2e 8.7.2 is unverified; the builder confirms it, including that the predicate is already applied there, and applies it if not.

## Error handling and edge cases

- An aura with no appearance data gets a default colour.
- A token with several auras draws each, in its own colour.
- A missing or unreadable `actor.auras` draws nothing and logs a warning once.
- An aura radius of zero draws nothing.

## Testing

- Pure helpers: feet to pixel radius at several grid scales (including 50 ft per square); opt-out flag filtering; shape selection.
- With a stub token and `actor.auras` map: the overlay is created, redrawn on move and removed when the aura or token goes away.
- The setting off draws nothing; the opt-out flag hides one aura and leaves others.
- A token the viewer cannot see draws nothing.

## Architecture impact

A new `scripts/aura-overlay.mjs`, imported from `scripts/module.mjs` (hook registration). The plan runs the `update-architecture-docs` skill and refreshes `docs/architecture.md` in the same PR.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Specifier's calls (marked for owner review)

- Monster auras are visible to players like party auras, so an unidentified aura on a visible monster is shown. Hidden or unseen monsters show nothing.
- The overlay is drawn on every client, so the GM and players see the same.
- Settings and opt-out strings are localized under `PF2EDC`.

## Left to the builder

The PIXI layer and z-order; performance with many tokens; where the opt-out control lives; the exact `actor.auras` field names.
