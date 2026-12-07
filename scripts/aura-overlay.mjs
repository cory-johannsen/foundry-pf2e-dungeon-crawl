/**
 * Always-visible token auras (#1709): pf2e draws an Aura rule element's
 * border only while its token is hovered / the highlight key is held, so
 * other players never see e.g. Champion's Aura. Each client draws its own
 * persistent PIXI overlay from `actor.auras`; nothing is written to any
 * document and no pf2e internal is wrapped.
 *
 * pf2e 8.7.2 `actor.auras` shape (confirmed from pf2e.mjs, AuraRuleElement
 * #afterPrepareData): a Map slug -> { slug, radius (feet, 5..240), level,
 * effects[], traits[], appearance: { border: { color: number, alpha } | null,
 * highlight: { color: number, alpha }, texture } }. The rule element's
 * predicate is already applied (afterPrepareData returns early when
 * `!this.test()`), so a failing aura is absent from the Map. There is NO
 * `origin` and NO shape field: auras are always circular emanations, and the
 * source item is reachable only through `actor.rules` (the Aura rule element
 * with the same slug -> `.item`). The opt-out flag is read from that item.
 */

import { isPositionChange } from "./placement.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const OVERLAY_NAME = "pf2edc-aura";
const SETTING_KEY = "alwaysShowAuras";
const DEFAULT_COLOR = 0x4488ff;
const FILL_ALPHA = 0.12;
const DEFAULT_BORDER_ALPHA = 0.6;

/** Pixel radius of an emanation: the token's half-extent plus the aura
 * radius converted with the scene's feet-per-square. 0 for a non-positive
 * or non-finite radius / grid distance. */
export function auraRadiusPx({ radiusFeet, gridDistance, gridSize, tokenHalfExtentPx }) {
  if (!(Number.isFinite(radiusFeet) && radiusFeet > 0)) return 0;
  if (!(Number.isFinite(gridDistance) && gridDistance > 0)) return 0;
  if (!(Number.isFinite(gridSize) && gridSize > 0)) return 0;
  const half = Number.isFinite(tokenHalfExtentPx) ? tokenHalfExtentPx : 0;
  return half + (radiusFeet / gridDistance) * gridSize;
}

/** True when the aura's source item carries the opt-out flag. `aura.origin`
 * is the source item (pf2e 8.7.2 does not set it; see `visibleAuras`, which
 * resolves it from the actor's rules). */
export function isAuraHidden(aura) {
  const origin = aura?.origin;
  if (!origin) return false;
  try {
    if (typeof origin.getFlag === "function")
      return !!origin.getFlag(MODULE_ID, "hideAura");
  } catch {
    return false;
  }
  return !!origin.flags?.[MODULE_ID]?.hideAura;
}

function toPixiColor(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const m = /^#?([0-9a-f]{6})$/i.exec(value.trim());
    if (m) return parseInt(m[1], 16);
  }
  return DEFAULT_COLOR;
}

function toAlpha(value, fallback) {
  return typeof value === "number" && value >= 0 && value <= 1 ? value : fallback;
}

function auraList(actor) {
  const auras = actor?.auras;
  if (!auras) return [];
  if (auras instanceof Map) return [...auras.values()];
  if (typeof auras.values === "function" && !Array.isArray(auras)) return [...auras.values()];
  return Object.values(auras);
}

/** The aura's source item: `aura.origin` if present, else the actor's Aura
 * rule element with the same slug. */
function sourceOf(actor, aura) {
  if (aura.origin) return aura;
  const rule = (actor.rules ?? []).find((r) => r?.key === "Aura" && r.slug === aura.slug);
  return rule?.item ? { ...aura, origin: rule.item } : aura;
}

/** Auras to draw for `actor`: opt-out-flagged and zero-radius auras dropped,
 * colours defaulted. `isHidden(aura)` defaults to the flag lookup. */
export function visibleAuras(actor, { isHidden } = {}) {
  const hidden = isHidden ?? ((aura) => isAuraHidden(sourceOf(actor, aura)));
  const out = [];
  for (const aura of auraList(actor)) {
    if (!aura) continue;
    const radiusFeet = Number(aura.radius);
    if (!(Number.isFinite(radiusFeet) && radiusFeet > 0)) continue;
    if (hidden(aura)) continue;
    const border = aura.appearance?.border;
    const fillColor = aura.appearance?.highlight?.color;
    const borderColor = border ? toPixiColor(border.color) : toPixiColor(fillColor);
    out.push({
      slug: aura.slug,
      radiusFeet,
      shape: "circle",
      colors: {
        fill: toPixiColor(fillColor),
        fillAlpha: FILL_ALPHA,
        border: borderColor,
        borderAlpha: toAlpha(border?.alpha, DEFAULT_BORDER_ALPHA),
      },
    });
  }
  return out;
}

function signature(auras, radii) {
  return auras
    .map((a, i) => {
      const c = a.colors;
      return `${a.slug}|${radii[i]}|${c.fill}|${c.fillAlpha}|${c.border}|${c.borderAlpha}`;
    })
    .join(";");
}

function halfExtentPx(placeable, gridSize) {
  const w = placeable.w ?? (placeable.document?.width ?? 1) * gridSize;
  return w / 2;
}

/** Owns the aura overlays for one client. `deps`: `isEnabled()`;
 * `getPlaceables()` -> token placeables of the viewed scene;
 * `gridDistance()` feet per square; `gridSize()` pixels per square;
 * `createOverlay(placeable, auras, radiiPx[])` -> `{ destroy(),
 * isAttached(placeable) }`; `defer(fn)`; `onError(err)`; `warnOnce(msg)`. */
export function createAuraOverlay(deps) {
  const overlays = new Map(); // tokenId -> { overlay, sig }

  function drop(id) {
    const entry = overlays.get(id);
    if (!entry) return;
    entry.overlay.destroy();
    overlays.delete(id);
  }

  function clear() {
    for (const { overlay } of overlays.values()) overlay.destroy();
    overlays.clear();
  }

  function refreshOne(placeable) {
    const id = placeable.id;
    if (!placeable.visible) return drop(id);
    const actor = placeable.actor;
    let auras = [];
    try {
      auras = visibleAuras(actor);
    } catch (err) {
      deps.warnOnce?.(`could not read actor.auras: ${err?.message ?? err}`);
      return drop(id);
    }
    const gridDistance = deps.gridDistance();
    const gridSize = deps.gridSize();
    const half = halfExtentPx(placeable, gridSize);
    const drawn = [];
    const radii = [];
    for (const aura of auras) {
      const r = auraRadiusPx({
        radiusFeet: aura.radiusFeet,
        gridDistance,
        gridSize,
        tokenHalfExtentPx: half,
      });
      if (r > 0) {
        drawn.push(aura);
        radii.push(r);
      }
    }
    if (!drawn.length) return drop(id);
    const sig = signature(drawn, radii);
    const existing = overlays.get(id);
    if (existing && existing.sig === sig && existing.overlay.isAttached(placeable)) return;
    existing?.overlay.destroy();
    overlays.set(id, { overlay: deps.createOverlay(placeable, drawn, radii), sig });
  }

  function refresh() {
    if (!deps.isEnabled()) return clear();
    const placeables = deps.getPlaceables();
    const present = new Set(placeables.map((p) => p.id));
    for (const id of [...overlays.keys()]) if (!present.has(id)) drop(id);
    for (const placeable of placeables) {
      try {
        refreshOne(placeable);
      } catch (err) {
        deps.onError?.(err);
      }
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    deps.defer(() => {
      scheduled = false;
      try {
        refresh();
      } catch (err) {
        deps.onError?.(err);
      }
    });
  }

  return { refresh, schedule, clear, overlayCount: () => overlays.size };
}
