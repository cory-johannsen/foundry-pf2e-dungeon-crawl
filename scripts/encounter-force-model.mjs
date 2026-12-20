/**
 * #1223: the encounter-force data model (defaults, share split, normalization),
 * split out of encounter-forces-dialog.mjs so force-presets.mjs can use it
 * without importing the dialog (which imports presets). No Foundry globals.
 */
import { TIERS } from "./force-budget.mjs";
import { normalizeEnvironmentList } from "./environments.mjs";
import { normalizePins } from "./encounter-pins.mjs";
import { isEmptyLoot, normalizeLoot } from "./encounter-loot.mjs"; // #2208

export const HOSTILITIES = ["players", "all"];
export const RARITIES = ["", "common", "uncommon", "rare", "unique"];
// #1225: mirrors force-hostility's RETALIATIONS (kept local to avoid a new import edge).
export const RETALIATIONS = ["force", "attackerOnly", "victimOnly"];

export function defaultForce(index, overrides = {}) {
  return {
    id: `f${index + 1}`,
    name: "",
    hostility: "players",
    retaliation: "force", // #1225: how this force responds when another non-party force attacks it
    share: 100,
    tier: "moderate", // #1226: this force's own difficulty tier (perForce budget mode)
    filters: {
      traits: [],
      excludeTraits: [],
      levelOffsetMin: null,
      levelOffsetMax: null,
      rarity: "",
      environments: [],
    },
    placement: { mode: "nearParty" },
    pinned: [],
    ...overrides,
  };
}

export function equalShares(n) {
  if (!(n > 0)) return [];
  const base = Math.floor(100 / n);
  const shares = Array(n).fill(base);
  shares[0] += 100 - base * n;
  return shares;
}

function offset(v) {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function normalizeForce(raw = {}, index = 0) {
  const f = raw.filters ?? {};
  return {
    id: raw.id ?? `f${index + 1}`,
    name: String(raw.name ?? "").trim(),
    hostility: HOSTILITIES.includes(raw.hostility) ? raw.hostility : "players",
    retaliation: RETALIATIONS.includes(raw.retaliation) ? raw.retaliation : "force",
    share: Number(raw.share),
    tier: TIERS.includes(raw.tier) ? raw.tier : "moderate",
    filters: {
      traits: f.traits ?? [],
      excludeTraits: f.excludeTraits ?? [],
      levelOffsetMin: offset(f.levelOffsetMin),
      levelOffsetMax: offset(f.levelOffsetMax),
      rarity: RARITIES.includes(f.rarity) ? f.rarity : "",
      environments: normalizeEnvironmentList(f.environments) ?? [],
    },
    placement: { mode: raw.placement?.mode || "nearParty" },
    pinned: normalizePins(raw.pinned),
    // #1443: allied with the party (spawned friendly); present only when true.
    ...(raw.allied === true ? { allied: true } : {}),
    // #2208: this force's own loot list, paid when the whole force is defeated; present only when non-empty.
    ...(raw.loot && !isEmptyLoot(raw.loot) ? { loot: normalizeLoot(raw.loot) } : {}),
  };
}
