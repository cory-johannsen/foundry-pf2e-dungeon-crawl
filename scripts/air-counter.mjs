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
