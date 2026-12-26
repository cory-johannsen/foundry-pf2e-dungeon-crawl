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

import { parseDamageLink, parseBasicCheckLink } from "./damage-link-options.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TIMED_FLAG = "iwrTimed";

// --- Erosion Aura (moved from strike-equipment-riders.mjs) -----------------

export const EROSION_AURA = "Erosion Aura";
// #3636: the reduction amount is the aura text's own "Hardness and resistances reduced by N" (Guthallath 10, Avatar of Yig 15);
// there is no default, so a text without a readable number applies none.
const DEFAULT_AURA_RADIUS_FEET = 120;

/** `{ radiusFeet, damage, save, dc, rollOptions, reduction }` from the aura item's own text, or null
 * when the damage line is not the expected `@Damage` + basic `@Check` (#3636: either may carry an
 * `|options:` tail, read by damage-link-options.mjs; `rollOptions` is the `@Damage` tail, `[]` when none).
 * `reduction` is N of the text's single "Hardness and resistances reduced by N", or null when absent or
 * unreadable (the aura still parses; no reduction is applied, never a default).
 * The radius defaults to 120 feet when the text does not state one. */
export function parseErosionAura(item) {
  const html = String(item?.system?.description?.value ?? "");
  const radius = /^\s*(?:<p>)?\s*(\d+)\s*feet/i.exec(html);
  const reductions = [...html.matchAll(/\bhardness and resistances reduced by (\d+)\./gi)];
  const mention = [...html.matchAll(/\breduced\b/gi)];
  const damage = parseDamageLink(html);
  const check = parseBasicCheckLink(html);
  if (!damage || !check) return null;
  return {
    radiusFeet: radius ? Number(radius[1]) : DEFAULT_AURA_RADIUS_FEET,
    damage: `${damage.formula}[${damage.damageType}]`,
    save: check.save,
    dc: check.dc,
    rollOptions: damage.rollOptions,
    reduction: reductions.length === 1 && mention.length === 1 ? Number(reductions[0][1]) : null,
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
    if (!aura || aura.reduction === null) return null; // #3636: no readable number, no reduction
    return {
      radiusFeet: aura.radiusFeet,
      adjustments: [
        { source: EROSION_AURA, stackKey: EROSION_AURA, kind: "resistanceReduction", amount: aura.reduction, types: "all", appliesTo: "creatures" },
        { source: EROSION_AURA, stackKey: EROSION_AURA, kind: "hardnessReduction", amount: aura.reduction, types: "all", appliesTo: "both" },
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
  out.push(...effectAdjustments(target?.actor, worldTime));
  return dedupe(out);
}

/**
 * #2746: the adjustments carried by effects on `actor` itself (`flags[MODULE].iwrAdjustments`), e.g. the Strangleroot's Blood Engorged (no
 * bleed immunity). Derived from the live effects at damage time, so nothing is stored that could go stale: a deleted effect adds nothing, and an
 * effect whose `iwrAdjustmentsUntil` (or `bloodEngorged.expiresAtWorldTime`) is not above `worldTime`, or that pf2e marks `isExpired`, is ignored (its own expiry may not have run yet). Never throws.
 */
export function effectAdjustments(actor, worldTime = worldTimeNow()) {
  const out = [];
  try {
    const typed = actor?.itemTypes?.effect;
    const items = actor?.items;
    const effects = typed && typeof typed[Symbol.iterator] === "function" ? Array.from(typed)
      : items && typeof items[Symbol.iterator] === "function" ? Array.from(typeof items.values === "function" ? items.values() : items).filter((i) => i?.type === "effect") : [];
    for (const effect of effects) {
      const flags = effect?.flags?.[MODULE_ID];
      if (!Array.isArray(flags?.iwrAdjustments)) continue;
      if (effect?.isExpired === true) continue; // #2766: pf2e marks a timed effect expired before it deletes it
      const until = flags.iwrAdjustmentsUntil ?? flags.bloodEngorged?.expiresAtWorldTime; // #2766: an effect says its own stamp (Brand of the Impenitent)
      if (until != null && !(until > worldTime)) continue;
      out.push(...flags.iwrAdjustments.filter((a) => a && typeof a === "object"));
    }
  } catch { /* unreadable effects: no adjustments */ }
  return out;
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

// --- The in-memory IWR view --------------------------------------------------

/*
 * Installed PF2e 8.5.0 (verified in systems/pf2e/pf2e.mjs, applyIWR and the
 * IWR / Immunity / Weakness / Resistance classes): `actor.attributes.immunities`,
 * `.weaknesses` and `.resistances` are plain arrays of class instances with
 * `type`, `exceptions` and `source`; Weakness adds `value` and `applyOnce`,
 * Resistance adds `value` and `doubleVs`. `applyIWR` reads them synchronously
 * from `actor.attributes` and duck-reads each entry (`test(optionSet)`,
 * `value`, `type`, `exceptions`, `applyOnce`, `label`/`applicationLabel`). The
 * Weakness class is not exported, so a synthetic weakness is built through an
 * existing weakness's constructor when the actor has one, else as a duck-typed
 * object (`test` matches `damage:type:<type>`, or any damage for "all-damage").
 *
 * Hazard Hardness is NOT adjusted here: `ActorPF2e#applyDamage` reads
 * `this.hardness` (`re = this.hardness`) only AFTER its first `await`
 * (`await Promise.all(...)` of the extra damage dice), outside the synchronous
 * window, so a temporary lowering would already be restored. Hazards keep
 * their Hardness (#1052).
 */
const IWR_KINDS = new Set(["resistanceReduction", "immunityIgnore", "weaknessAdd", "weakerOf"]);

const isIwrArray = (v, needsValue) =>
  Array.isArray(v) && v.every((e) => e && typeof e === "object" && "type" in e && (!needsValue || typeof e.value === "number"));

/** Whether the actor's prepared IWR collections have the shape this layer can
 * safely adjust: three arrays of objects with a `type`, numeric `value` on
 * resistances and weaknesses. */
export function iwrShapeOk(actor) {
  const a = actor?.attributes;
  return !!a && isIwrArray(a.resistances, true) && isIwrArray(a.weaknesses, true) && isIwrArray(a.immunities, false);
}

/** True when `adjustments` holds anything the view can apply. */
export function hasIwrRelevantAdjustments(adjustments) {
  return (adjustments ?? []).some((a) => IWR_KINDS.has(a?.kind));
}

const PHYSICAL_TYPES = Object.freeze(["bludgeoning", "piercing", "slashing"]);

const NOOP = () => ({ restore() {}, changes: [] });

function matchesType(adj, type) {
  return adj.types === "all" || (Array.isArray(adj.types) && adj.types.includes(type));
}

/**
 * #3726: whether an IWR entry applies to damage of the physical `type` (pf2e 8.7.2 `IWR#test(optionSet)`, read in applyIWR: the predicate is
 * `describe(entry.type)` and, per exception, `not describe(exception)`; `physical` describes `damage:category:physical`, a damage type
 * `damage:type:<type>`, `all-damage` `damage`). A live entry is asked through its own `test`; a plain entry (no `test`) is read the same way by hand.
 * Only the damage's type and category are known here, so an exception about the item (material, trait) is not evaluated.
 */
function iwrEntryMatches(entry, type) {
  const options = new Set(["damage", `damage:type:${type}`, "damage:category:physical"]);
  if (typeof entry?.test === "function") {
    try {
      return entry.test(options) === true;
    } catch {
      return false;
    }
  }
  const covers = (t) => t === type || t === "physical" || t === "all-damage";
  return covers(entry?.type) && !(Array.isArray(entry?.exceptions) ? entry.exceptions : []).some((e) => typeof e === "string" && covers(e));
}

function syntheticWeakness(actor, adj) {
  const Ctor = actor.attributes.weaknesses[0]?.constructor;
  const data = { type: adj.type, value: adj.amount ?? 0, exceptions: [], source: adj.source ?? null };
  if (Ctor && Ctor !== Object) {
    try {
      return new Ctor(data);
    } catch {
      /* fall through to the duck-typed object */
    }
  }
  const label = String(adj.type);
  return {
    ...data,
    applyOnce: false,
    label,
    applicationLabel: label,
    typeLabel: label,
    test: (options) => {
      const set = options instanceof Set ? options : new Set(options ?? []);
      return adj.type === "all-damage" ? set.has("damage") : set.has(`damage:type:${adj.type}`);
    },
  };
}

/**
 * Temporarily adjusts `actor`'s prepared IWR arrays IN PLACE and returns
 * `{ restore, changes }`. `restore()` puts back the original array contents
 * (same entry objects, same order) and every mutated `value`; it is
 * idempotent. A shape-broken actor or no relevant adjustment gives a no-op.
 * If applying throws, the partial change is restored before rethrowing.
 */
export function applyViewAdjustments(actor, adjustments) {
  if (!hasIwrRelevantAdjustments(adjustments) || !iwrShapeOk(actor)) return NOOP();
  const attrs = actor.attributes;
  const targetKind = actor.type === "hazard" ? "objects" : "creatures";
  const scoped = adjustments.filter((a) => {
    const scope = a.appliesTo ?? "both";
    return scope === "both" || scope === targetKind;
  });
  const snapshots = {
    resistances: attrs.resistances.slice(),
    weaknesses: attrs.weaknesses.slice(),
    immunities: attrs.immunities.slice(),
  };
  const values = new Map();
  const changes = [];
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    for (const [entry, value] of values) entry.value = value;
    for (const key of Object.keys(snapshots)) attrs[key].splice(0, attrs[key].length, ...snapshots[key]);
  };
  try {
    const resistances = [];
    for (const entry of snapshots.resistances) {
      const amount = summarize(scoped, "resistanceReduction", { type: entry.type });
      if (amount <= 0) {
        resistances.push(entry);
        continue;
      }
      const to = Math.max(0, entry.value - amount);
      changes.push({ kind: "resistanceReduction", type: entry.type, from: entry.value, to });
      values.set(entry, entry.value);
      entry.value = to;
      if (to > 0) resistances.push(entry);
    }
    attrs.resistances.splice(0, attrs.resistances.length, ...resistances);

    const ignores = scoped.filter((a) => a.kind === "immunityIgnore");
    if (ignores.length) {
      const kept = snapshots.immunities.filter((entry) => {
        const ignored = ignores.some((a) => matchesType(a, entry.type));
        if (ignored) changes.push({ kind: "immunityIgnore", type: entry.type, from: null, to: null });
        return !ignored;
      });
      attrs.immunities.splice(0, attrs.immunities.length, ...kept);
    }

    // #3726: "uses the weaker of its resistance or immunity to <type>": a creature with BOTH loses the immunity (the resistance then applies);
    // one with only an immunity stays immune, one with only a resistance is unchanged. Weaknesses and resistance values are never touched.
    const weakers = scoped.filter((a) => a.kind === "weakerOf" && Array.isArray(a.types));
    if (weakers.length) {
      const types = [...new Set(weakers.flatMap((a) => a.types))].filter((t) => PHYSICAL_TYPES.includes(t));
      let kept = attrs.immunities.slice();
      for (const type of types) {
        const resistance = attrs.resistances.find((r) => Number(r.value) > 0 && iwrEntryMatches(r, type));
        if (!resistance || !kept.some((i) => iwrEntryMatches(i, type))) continue;
        kept = kept.filter((i) => !iwrEntryMatches(i, type));
        changes.push({ kind: "weakerOf", type, from: null, to: null, value: resistance.value });
      }
      if (kept.length !== attrs.immunities.length) attrs.immunities.splice(0, attrs.immunities.length, ...kept);
    }

    for (const adj of scoped.filter((a) => a.kind === "weaknessAdd" && a.type)) {
      attrs.weaknesses.push(syntheticWeakness(actor, adj));
      changes.push({ kind: "weaknessAdd", type: adj.type, from: 0, to: adj.amount ?? 0 });
    }
  } catch (err) {
    restore();
    throw err;
  }
  return { restore, changes };
}

// --- The applyDamage seam ------------------------------------------------------

/**
 * Runs `callOriginal(args)` (the system's `applyDamage`) with `adjustments`
 * applied to `actor`'s prepared IWR collections. The system reads them in
 * `applyIWR` before `applyDamage`'s first `await`, so the adjust -> call ->
 * restore sequence is SYNCHRONOUS (no await between adjust and restore) and the
 * adjusted values are never visible to anything else. Bypassed (plain call)
 * for plain-number damage, `skipIWR`/`final`, no relevant adjustment, or a
 * shape-broken actor (`onShapeBroken` is told). Any failure while applying the
 * view restores it and still calls the original with the original args. `hold` (#3329: the one-shot immunity bypass) keeps the view until the
 * original's promise settles instead of restoring at once.
 * `onChange(changes)` receives what changed (fire-and-forget; errors ignored).
 */
export function withIwrAdjustments(actor, args, callOriginal, { adjustments, onChange, onShapeBroken, hold = false } = {}) {
  if (!args || typeof args.damage === "number" || !args.damage || args.skipIWR || args.final) return callOriginal(args);
  if (!hasIwrRelevantAdjustments(adjustments)) return callOriginal(args);
  if (!iwrShapeOk(actor)) {
    try {
      onShapeBroken?.();
    } catch {
      /* best effort */
    }
    return callOriginal(args);
  }
  let view;
  try {
    view = applyViewAdjustments(actor, adjustments);
  } catch (err) {
    console.error(`${MODULE_ID} | #1052: applying IWR adjustments failed:`, err?.message ?? err);
    return callOriginal(args);
  }
  let promise;
  try {
    promise = callOriginal(args);
  } catch (err) {
    view.restore();
    throw err;
  }
  // #3329: `hold` keeps the view until the original SETTLES. The system reads the IWR arrays before its own first await, but another module's
  // wrapper between ours and the system may yield first (live: a libWrapper layer), and a view restored before that read is never seen.
  if (hold) promise = Promise.resolve(promise).finally(() => view.restore());
  else view.restore();
  if (view.changes.length) {
    try {
      onChange?.(view.changes);
    } catch {
      /* best effort */
    }
  }
  return promise;
}

/** One human line per change, for the GM whisper (plain text; the caller
 * escapes). Sources come from the adjustments of the matching kind. */
export function describeChanges(targetName, changes, adjustments) {
  const sourceOf = (kind) =>
    [...new Set((adjustments ?? []).filter((a) => a.kind === kind).map((a) => a.source))].join(", ") || "An adjustment";
  return (changes ?? []).map((c) => {
    if (c.kind === "resistanceReduction") return `${sourceOf(c.kind)} reduced ${targetName}'s ${c.type} resistance ${c.from} -> ${c.to}`;
    if (c.kind === "immunityIgnore") return `${sourceOf(c.kind)} ignored ${targetName}'s ${c.type} immunity`;
    if (c.kind === "weakerOf") return `${sourceOf(c.kind)} used ${targetName}'s resistance ${c.value}, not its immunity`; // #3726
    return `${sourceOf(c.kind)} gave ${targetName} weakness ${c.type} ${c.to}`;
  });
}
