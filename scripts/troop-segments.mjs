/**
 * #2231: troop segments, from the pf2e system's own thresholds.
 *
 * Rules as written (the Troop Defenses glossary entry, pf2e 8.7.2, lang
 * `PF2E.NPC.Abilities.Glossary.TroopDefenses`): a troop has two Hit Point
 * thresholds in its HP entry (typically 2/3 and 1/3 of its maximum) and loses
 * a segment as it crosses each; the threshold it crossed becomes its new
 * maximum Hit Points; at 0 Hit Points it disperses; troops are typically
 * immune to non-damaging effects that target a single creature (Charm,
 * Demoralize).
 *
 * The installed pf2e already derives `system.attributes.hp.thresholds` for an
 * NPC with the `troop` trait (pf2e.mjs ~37900) and counts segments with
 * `thresholds.findLast((t) => t.hp >= hp)` (~33924). This module reads that
 * data; it parses the stat block text only as a pinned fallback.
 *
 * This file is the Foundry-free half (pure rules + hook handlers that take
 * their Foundry dependencies as arguments); module.mjs registers the hooks.
 */

import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

/** Actor flag: a Number, the threshold HP the troop last dropped to (its new maximum). */
export const TROOP_HP_CAP_FLAG = "troopHpCap";

/**
 * `descriptionHash` of the Troop Defenses item texts the fallback parse was
 * reviewed against (#1888 pinning). Only the Giant Ant Army's text
 * ("HP 120 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)").
 */
export const TROOP_DEFENSES_HASHES = new Set(["0b86c51adabafa"]);

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const traitsOf = (actor) => Array.from(actor?.system?.traits?.value ?? []);

/** An NPC with the `troop` trait (or with derived thresholds). `system.traits.value` is an Array live. */
export function isTroop(actor) {
  if (!actor || actor.type !== "npc") return false;
  if (traitsOf(actor).includes("troop")) return true;
  return Array.isArray(actor.system?.attributes?.hp?.thresholds);
}

const stripTags = (html) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

/**
 * "HP 120 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)" as
 * `[{ hp, segments }]` (highest first), or null when the text does not state
 * all three or they are not strictly descending.
 */
export function parseTroopDefensesText(html) {
  const text = stripTags(html);
  const full = /\bHP\s+(\d+)\s*\(4 segments\)/i.exec(text);
  const rest = /\bThresholds\s+(\d+)\s*\(3 segments\)\s*,\s*(\d+)\s*\(2 segments\)/i.exec(text);
  if (!full || !rest) return null;
  const [a, b, c] = [Number(full[1]), Number(rest[1]), Number(rest[2])];
  if (!(a > b && b > c && c > 0)) return null;
  return [
    { hp: a, segments: 4 },
    { hp: b, segments: 3 },
    { hp: c, segments: 2 },
  ];
}

const validThresholds = (t) =>
  Array.isArray(t) && t.length > 0 && t.every((e) => e && isNum(e.hp) && isNum(e.segments));

/**
 * The troop's thresholds: the system's derived `hp.thresholds` (an Array of
 * `{ hp, segments }` live), else the pinned Troop Defenses text when it agrees
 * with the actor's maximum HP, else null (the troop is left alone).
 */
export function troopThresholds(actor) {
  if (!isTroop(actor)) return null;
  const derived = actor.system?.attributes?.hp?.thresholds;
  if (validThresholds(derived)) return derived;
  if (derived !== undefined && derived !== null) return null;
  if (!traitsOf(actor).includes("troop")) return null;
  const item = Array.from(actor.items ?? []).find((i) => i?.name === "Troop Defenses");
  const html = item?.system?.description?.value;
  if (!TROOP_DEFENSES_HASHES.has(descriptionHash(html))) return null;
  const parsed = parseTroopDefensesText(html);
  if (!parsed) return null;
  const max = actor.system?.attributes?.hp?.max;
  return isNum(max) && parsed[0].hp === max ? parsed : null;
}

/** The segment count (4, 3 or 2) of the last threshold at or above the current HP, as the system counts it; null when not a readable troop. */
export function troopSegments(actor) {
  const thresholds = troopThresholds(actor);
  const hp = actor?.system?.attributes?.hp?.value;
  if (!thresholds || !isNum(hp)) return null;
  const tier = thresholds.findLast((t) => t.hp >= hp);
  return tier ? tier.segments : thresholds[0].segments;
}
