/**
 * #1052: a general registry of TEMPORARY IWR adjustments -- resistance
 * reduction, Hardness reduction, immunity ignore, weakness add -- driven by
 * auras (derived at damage time from the living bearers' passive items, so
 * nothing can go stale) or by timed entries (a combat flag).
 *
 * Pure data and arithmetic: this file imports nothing from the combat
 * modules. `reaction-intercept.mjs` applies the adjustments at the
 * `applyDamage` seam and `strike-equipment-riders.mjs` reads the Hardness
 * part.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const TIMED_FLAG = "iwrTimed";

// --- Erosion Aura (moved from strike-equipment-riders.mjs) -----------------

export const EROSION_AURA = "Erosion Aura";
/** "Creatures and objects in the emanation ... have their Hardness and resistances reduced by 10." */
export const EROSION_AURA_HARDNESS_REDUCTION = 10;
export const EROSION_AURA_RESISTANCE_REDUCTION = 10;
const DEFAULT_AURA_RADIUS_FEET = 120;

/** `{ radiusFeet, damage, save, dc }` from the aura item's own text, or null
 * when the damage line is not the expected `@Damage` + basic `@Check`. The
 * radius defaults to 120 feet when the text does not state one. */
export function parseErosionAura(item) {
  const html = String(item?.system?.description?.value ?? "");
  const radius = /^\s*(?:<p>)?\s*(\d+)\s*feet/i.exec(html);
  const damage = /@Damage\[(\d+d\d+\[[a-z]+\])\]/.exec(html);
  const check = /@Check\[(fortitude|reflex|will)\|dc:(\d+)\|basic\]/.exec(html);
  if (!damage || !check) return null;
  return {
    radiusFeet: radius ? Number(radius[1]) : DEFAULT_AURA_RADIUS_FEET,
    damage: damage[1],
    save: check[1],
    dc: Number(check[2]),
  };
}

/** Edge-to-edge Chebyshev gap in squares (footprint-aware), the module's
 * convention for emanations (dungeon-combat.mjs creaturesInEmanation). */
export function gapSquares(a, b, gridSize) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + ((bSize ?? 1) - 1)), bMin - (aMin + ((aSize ?? 1) - 1)), 0);
  };
  return Math.max(axis(a.x, a.width, b.x, b.width), axis(a.y, a.height, b.y, b.height));
}

// --- The registry -----------------------------------------------------------

/**
 * Adjustment: `{ source, stackKey, kind, amount?, types: string[] | "all",
 * appliesTo?: "creatures" | "objects" | "both" }` (+ `type` for weaknessAdd).
 * Same-`kind` adjustments sharing a `stackKey` count once (the largest);
 * different `stackKeys` sum (#979: Erosion Auras do not stack).
 */
export const AURA_ADJUSTMENT_SOURCES = Object.freeze({
  [EROSION_AURA]: (item) => {
    const aura = parseErosionAura(item);
    if (!aura) return null;
    return {
      radiusFeet: aura.radiusFeet,
      adjustments: [
        { source: EROSION_AURA, stackKey: EROSION_AURA, kind: "resistanceReduction", amount: EROSION_AURA_RESISTANCE_REDUCTION, types: "all", appliesTo: "creatures" },
        { source: EROSION_AURA, stackKey: EROSION_AURA, kind: "hardnessReduction", amount: EROSION_AURA_HARDNESS_REDUCTION, types: "all", appliesTo: "both" },
      ],
    };
  },
});

function dedupe(adjustments) {
  const best = new Map();
  for (const adj of adjustments) {
    const key = `${adj.kind}|${adj.stackKey ?? adj.source}|${adj.kind === "weaknessAdd" ? adj.type ?? "" : ""}`;
    const prev = best.get(key);
    if (!prev || (adj.amount ?? 0) > (prev.amount ?? 0)) best.set(key, adj);
  }
  return [...best.values()];
}

function worldTimeNow() {
  return globalThis.game?.time?.worldTime ?? 0;
}

/**
 * Every active adjustment for `target` (a combatant-like `{ id, token, actor }`):
 * the auras of living bearers (other than the target) whose emanation reaches
 * it, plus unexpired timed entries aimed at it. Pure over combat data.
 */
export function adjustmentsFor(combat, target, { timed = [], worldTime = worldTimeNow() } = {}) {
  const out = [];
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
  if (target?.token) {
    for (const bearer of Array.from(combat?.combatants ?? [])) {
      if (!bearer || bearer.isDefeated || !bearer.token) continue;
      if (target.id != null && bearer.id === target.id) continue;
      const items = bearer.actor?.itemTypes?.action ?? Array.from(bearer.actor?.items ?? []);
      for (const item of Array.from(items)) {
        const source = AURA_ADJUSTMENT_SOURCES[item?.name];
        if (!source) continue;
        const aura = source(item);
        if (!aura) continue;
        const squares = Math.floor(aura.radiusFeet / gridDistanceFt);
        if (gapSquares(bearer.token, target.token, gridSize) <= squares + 1e-6) out.push(...aura.adjustments);
      }
    }
  }
  const tokenId = target?.tokenId ?? target?.token?.id ?? null;
  const actorId = target?.actor?.id ?? null;
  for (const entry of timed ?? []) {
    if (!entry?.adjustment) continue;
    if (entry.expiresAtWorldTime != null && entry.expiresAtWorldTime <= worldTime) continue;
    const hit =
      (entry.targetTokenId != null && entry.targetTokenId === tokenId) ||
      (entry.targetActorId != null && entry.targetActorId === actorId);
    if (hit) out.push(entry.adjustment);
  }
  return dedupe(out);
}

/** Sum over distinct `stackKey` of `amount` for entries of `kind` whose
 * `types` is "all" or includes `type` (no `type`: every entry of the kind).
 * `targetKind` ("creatures" | "objects") drops entries scoped to the other. */
export function summarize(adjustments, kind, { type, targetKind } = {}) {
  const byKey = new Map();
  for (const adj of adjustments ?? []) {
    if (adj?.kind !== kind) continue;
    if (type !== undefined && adj.types !== "all" && !(Array.isArray(adj.types) && adj.types.includes(type))) continue;
    const scope = adj.appliesTo ?? "both";
    if (targetKind && scope !== "both" && scope !== targetKind) continue;
    const key = adj.stackKey ?? adj.source;
    byKey.set(key, Math.max(byKey.get(key) ?? 0, Number(adj.amount) || 0));
  }
  let total = 0;
  for (const v of byKey.values()) total += v;
  return total;
}

// --- Timed adjustments (combat flag; cleared with the combat document) -----

export function getTimedAdjustments(combat) {
  const v = combat?.getFlag?.(MODULE_ID, TIMED_FLAG);
  return Array.isArray(v) ? v : [];
}

export async function addTimedAdjustment(combat, entry) {
  if (!combat?.setFlag) return;
  await combat.setFlag(MODULE_ID, TIMED_FLAG, [...getTimedAdjustments(combat), entry]);
}

export async function pruneTimedAdjustments(combat, worldTime = worldTimeNow()) {
  if (!combat?.setFlag) return;
  const all = getTimedAdjustments(combat);
  const live = all.filter((e) => e?.expiresAtWorldTime == null || e.expiresAtWorldTime > worldTime);
  if (live.length !== all.length) await combat.setFlag(MODULE_ID, TIMED_FLAG, live);
}
