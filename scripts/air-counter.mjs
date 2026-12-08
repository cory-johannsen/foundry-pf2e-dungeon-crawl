/**
 * Remaining-air counter (#1202): a small per-client number beside a
 * breath-holding token (the badge of `Effect: Remaining Air`, #1095) plus a
 * coalesced public chat line when the count drops. Reads effects by their
 * module flag; writes nothing except the chat line.
 */

import { isPositionChange } from "./placement.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const SETTING_KEY = "showAirCounters";
const OVERLAY_NAME = "pf2edc-air";
const LOW_AT = 2;

function itemList(actor) {
  const items = actor?.items;
  if (!items) return [];
  if (Array.isArray(items)) return items;
  if (Array.isArray(items.contents)) return items.contents;
  if (typeof items.values === "function") return [...items.values()];
  return [];
}

export function outcomeKind(item) {
  return item?.flags?.[MODULE_ID]?.saveOutcome?.kind;
}

/** The actor's readable remaining air, or null (value must be a finite number >= 1). */
export function readAir(actor) {
  const item = itemList(actor).find((i) => outcomeKind(i) === "remainingAir");
  const badge = item?.system?.badge;
  const value = badge?.value;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) return null;
  const max = typeof badge.max === "number" && Number.isFinite(badge.max) ? badge.max : null;
  return { value, max };
}

export function isSuffocating(actor) {
  return itemList(actor).some((i) => outcomeKind(i) === "suffocating");
}

export function airLabel(actor) {
  const air = readAir(actor);
  if (air) return { text: String(air.value), style: air.value <= LOW_AT ? "low" : "normal" };
  if (isSuffocating(actor)) return { text: "0", style: "zero" };
  return null;
}

/** True only for a drop from a known value to a value >= 1. */
export function shouldAnnounceDrop(previous, next) {
  return (
    Number.isFinite(previous) && Number.isFinite(next) && next >= 1 && next < previous
  );
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function airChatLine(name, rounds) {
  const unit = rounds === 1 ? "round" : "rounds";
  return `<p><strong>${escapeHtml(name)}</strong> has ${rounds} ${unit} of air left.</p>`;
}

/** Decides and coalesces the chat line. Tracks the last seen value per item;
 * an unknown item id only records. */
export function createAirChat({ isActiveGm, isEnabled, announce, setTimer, clearTimer, windowMs = 400 }) {
  const last = new Map(); // itemId -> value
  const pending = new Map(); // actorKey -> timer id

  function onValue(itemId, actorKey, name, next, { created = false } = {}) {
    const previous = last.get(itemId);
    if (Number.isFinite(next)) last.set(itemId, next);
    else last.delete(itemId);
    if (created) return;
    if (!isEnabled() || !isActiveGm()) return;
    if (!shouldAnnounceDrop(previous, next)) return;
    if (pending.has(actorKey)) clearTimer(pending.get(actorKey));
    pending.set(
      actorKey,
      setTimer(() => {
        pending.delete(actorKey);
        announce(airChatLine(name, next));
      }, windowMs),
    );
  }

  function forget(itemId) {
    last.delete(itemId);
  }

  return { onValue, forget };
}

/** Owns the air labels for one client. `deps`: `isEnabled()`,
 * `getPlaceables()`, `canSee(placeable)`, `createLabel(placeable, label)` ->
 * `{ update(label), destroy(), isAttached(placeable) }`, `defer(fn)`,
 * `onError(err)`. */
export function createAirOverlay(deps) {
  const overlays = new Map(); // tokenId -> { label, text, style }

  function drop(id) {
    const entry = overlays.get(id);
    if (!entry) return;
    entry.label.destroy();
    overlays.delete(id);
  }

  function clear() {
    for (const { label } of overlays.values()) label.destroy();
    overlays.clear();
  }

  function refreshOne(placeable) {
    const id = placeable.id;
    const label = deps.canSee(placeable) ? airLabel(placeable.actor) : null;
    if (!label) return drop(id);
    const existing = overlays.get(id);
    if (existing && existing.label.isAttached(placeable)) {
      if (existing.text !== label.text || existing.style !== label.style) {
        existing.label.update(label);
        existing.text = label.text;
        existing.style = label.style;
      }
      return;
    }
    existing?.label.destroy();
    overlays.delete(id);
    overlays.set(id, {
      label: deps.createLabel(placeable, label),
      text: label.text,
      style: label.style,
    });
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

const STYLES = {
  normal: { fill: 0xffffff },
  low: { fill: 0xffb000 },
  zero: { fill: 0xff3030 },
};

/** A bold number at the token's lower-right corner, a named child of the
 * placeable so it follows animation and is destroyed with it. */
export function createPixiAirLabel(placeable, label) {
  const size = canvas.grid?.size ?? 100;
  const w = placeable.w ?? (placeable.document?.width ?? 1) * size;
  const h = placeable.h ?? (placeable.document?.height ?? 1) * size;
  const text = new PIXI.Text(label.text, {
    fontFamily: "Signika, sans-serif",
    fontSize: 14,
    fontWeight: "bold",
    fill: STYLES[label.style]?.fill ?? STYLES.normal.fill,
    stroke: 0x000000,
    strokeThickness: 3,
  });
  text.name = OVERLAY_NAME;
  text.eventMode = "none";
  text.anchor.set(1, 1);
  text.position.set(w - 4, h - 4);
  text.zIndex = 5;
  placeable.sortableChildren = true;
  placeable.addChild(text);
  return {
    update(next) {
      if (text.destroyed) return;
      text.text = next.text;
      text.style.fill = STYLES[next.style]?.fill ?? STYLES.normal.fill;
    },
    destroy() {
      if (!text.destroyed) text.destroy();
    },
    isAttached(p) {
      return !text.destroyed && text.parent === p;
    },
  };
}

const AIR_KINDS = new Set(["remainingAir", "suffocating"]);

/** Registers the "Show air counters" world setting, the overlay hooks and
 * the GM chat line. */
export function registerAirCounter() {
  const isEnabled = () => {
    try {
      return !!game.settings.get(MODULE_ID, SETTING_KEY);
    } catch {
      return false;
    }
  };
  const overlay = createAirOverlay({
    isEnabled,
    getPlaceables: () => (canvas?.ready ? (canvas.tokens?.placeables ?? []) : []),
    canSee: (p) => game.user?.isGM === true || p.isOwner === true || p.visible === true,
    createLabel: createPixiAirLabel,
    defer: (fn) => setTimeout(fn, 50),
    onError: (err) => console.error(`${MODULE_ID} | air counter refresh failed`, err),
  });
  const chat = createAirChat({
    isActiveGm: () => game.users?.activeGM?.isSelf === true,
    isEnabled,
    announce: (html) => ChatMessage.create({ content: html }),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id),
  });

  const actorOf = (item) => ({ key: item.parent?.id ?? item.id, name: item.parent?.name ?? "" });
  const isAirKind = (item) => AIR_KINDS.has(outcomeKind(item));

  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, SETTING_KEY, {
      name: "PF2EDC.AirCounter.SettingName",
      hint: "PF2EDC.AirCounter.SettingHint",
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      onChange: () => overlay.refresh(),
    });
  });

  Hooks.on("refreshToken", (_token, flags) => {
    if (flags?.redraw || flags?.refreshVisibility || flags?.refreshPosition || flags?.refreshSize)
      overlay.schedule();
  });
  Hooks.on("updateToken", (doc, changes) => {
    if (doc.parent?.id !== canvas?.scene?.id) return;
    if (isPositionChange(changes) || changes.hidden !== undefined) overlay.schedule();
  });
  Hooks.on("createItem", (item) => {
    if (!isAirKind(item)) return;
    if (outcomeKind(item) === "remainingAir") {
      const { key, name } = actorOf(item);
      chat.onValue(item.id, key, name, item.system?.badge?.value, { created: true });
    }
    overlay.schedule();
  });
  Hooks.on("updateItem", (item, changes) => {
    if (!isAirKind(item)) return;
    if (outcomeKind(item) === "remainingAir" && changes?.system?.badge?.value !== undefined) {
      const { key, name } = actorOf(item);
      chat.onValue(item.id, key, name, changes.system.badge.value);
    }
    overlay.schedule();
  });
  Hooks.on("deleteItem", (item) => {
    if (!isAirKind(item)) return;
    chat.forget(item.id);
    overlay.schedule();
  });
  Hooks.on("canvasReady", () => {
    for (const p of canvas.tokens?.placeables ?? []) {
      for (const item of itemList(p.actor)) {
        if (outcomeKind(item) !== "remainingAir") continue;
        chat.onValue(item.id, p.actor.id, p.actor.name, item.system?.badge?.value, { created: true });
      }
    }
    overlay.schedule();
  });
  Hooks.on("sightRefresh", () => overlay.schedule());
  Hooks.on("canvasTearDown", () => overlay.clear());

  return overlay;
}
