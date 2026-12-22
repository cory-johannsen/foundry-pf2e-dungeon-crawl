/**
 * #1156: the ostovite's bone chariot and its Scuttle Away reaction.
 *
 * Rules as written (Monster Core 2, p. 245; the pf2e pack item "Bone Chariot"):
 *   - The ostovite's base statistics, particularly its immunities, assume it
 *     is inside its bone chariot. The chariot is destroyed when the ostovite
 *     is reduced to LESS THAN HALF its Hit Points, or immediately after it
 *     takes damage from a critical hit.
 *   - Damage that can specifically affect the ostovite controlling the
 *     chariot even while inside (the item's own example: the spell spirit
 *     blast) does not destroy the chariot and bypasses its immunities.
 *   - Without the chariot the ostovite loses its immunities and its bone
 *     spike Strike, is reduced to Tiny, and gains weakness 5 to mental and
 *     physical damage as well as damage with the holy trait.
 *   - Scuttle Away (reaction), trigger "the ostovite's bone chariot is
 *     destroyed": the ostovite Steps or Strides.
 *
 * This file is the Foundry-free half: the reviewed-definition match, the
 * chariot state, the pure destruction rule, the rider-bypass table lookup,
 * the Strike gate, and Scuttle Away's cell enumeration/scoring. The
 * Foundry-facing transition and damage detector are in later sections /
 * wired by dungeon-combat.mjs and module.mjs.
 *
 * #1247: rebuildChariot reverses the destroyed state (GM-attested rebuild).
 */

import { descriptionHash } from "./npc-prose-table.mjs";
import { creatureArtUrl } from "./art-module.mjs";
import { rewriteArtPath } from "./art-module-migration.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

export const MODULE_ID = "pf2e-dungeon-crawl";

/** Flag on the actor: `{ round, cause }` once the chariot is destroyed. */
export const CHARIOT_DESTROYED_FLAG = "chariotDestroyed";
/** Flag on an item (the Bone Spike): its Strike needs the chariot. */
export const CHARIOT_ONLY_FLAG = "chariotOnly";

/** Scuttle Away cell scoring weights (fixed, per the spec). */
export const COVER_BONUS = 2;
export const ADJACENT_PENALTY = 3;
export const HAZARD_PENALTY = 4;
/** A Stride must beat the best Step by this much to be worth the move. */
export const STRIDE_MARGIN = 2;

const sluggify = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// --- definition match and state ------------------------------------------

/**
 * The reviewed definition `actor` matches, or null. An ostovite is an actor
 * whose slug (falling back to its name) is the definition's AND whose own
 * Bone Chariot item still reads as the text the entry was reviewed against
 * (drift disables the feature, the #959/#1019/npc-ability-overrides pattern).
 */
export function ostoviteDefinition(actor, table) {
  if (!actor || !Array.isArray(table?.definitions)) return null;
  const slug = actor.slug ?? actor.system?.slug ?? sluggify(actor.name);
  const source = actor.sourceId ?? actor._stats?.compendiumSource ?? "";
  for (const def of table.definitions) {
    const bySource = def.compendiumActorId && String(source).endsWith(`.Actor.${def.compendiumActorId}`);
    if (!bySource && slug !== def.slug && sluggify(actor.name) !== def.slug) continue;
    const items = Array.from(actor.items ?? []);
    const chariot = items.find((i) => i?.name === def.chariotItem.name);
    if (!chariot) continue;
    if (descriptionHash(chariot.system?.description?.value) !== def.chariotItem.descriptionHash) continue;
    return def;
  }
  return null;
}

export function isOstovite(actor, table) {
  return ostoviteDefinition(actor, table) !== null;
}

/** "intact" | "destroyed" | "notOstovite". Healing never restores the chariot. */
export function chariotState(actor, table) {
  if (!isOstovite(actor, table)) return "notOstovite";
  return actor.getFlag?.(MODULE_ID, CHARIOT_DESTROYED_FLAG) ? "destroyed" : "intact";
}

/** The marker alone, for hot paths that must stay synchronous and
 * table-free (the Strike gate): "destroyed" once the flag is set, else "intact". */
export function chariotFlagState(actor) {
  return actor?.getFlag?.(MODULE_ID, CHARIOT_DESTROYED_FLAG) ? "destroyed" : "intact";
}

// --- destruction rule ------------------------------------------------------

/**
 * Whether one HP change destroys the chariot (spec rules, in order):
 * already destroyed / targeted rider / unreadable numbers -> no; a critical
 * hit that reduced HP -> "critical"; HP crossing below half -> "belowHalf".
 * Half is `maxHp / 2` unrounded and "less than half" is strict.
 */
export function chariotDestroyedBy({ hpBefore, hpAfter, maxHp, critical = false, targetedRider = false, alreadyDestroyed = false } = {}) {
  if (alreadyDestroyed || targetedRider) return { destroyed: false };
  if (!isNum(hpBefore) || !isNum(hpAfter) || !isNum(maxHp) || maxHp <= 0) return { destroyed: false };
  if (critical && hpAfter < hpBefore) return { destroyed: true, cause: "critical" };
  const half = maxHp / 2;
  if (hpAfter < half && hpBefore >= half) return { destroyed: true, cause: "belowHalf" };
  return { destroyed: false };
}

/**
 * Whether the damage message names the controlling ostovite itself (the
 * reviewed table `{ entries: [{ rollOption?, itemSlug?, note }] }`): a match
 * on the message's `flags.pf2e.context.options` or its origin item slug.
 */
export function isRiderTargeted(message, table) {
  const entries = table?.entries;
  if (!Array.isArray(entries) || !entries.length) return false;
  const pf2e = message?.flags?.pf2e;
  if (!pf2e) return false;
  const options = new Set([...(pf2e.context?.options ?? []), ...(pf2e.origin?.rollOptions ?? [])]);
  const originSlug = pf2e.origin?.slug ?? null;
  return entries.some(
    (e) =>
      (e.rollOption && options.has(e.rollOption)) ||
      (e.itemSlug && (originSlug === e.itemSlug || options.has(`item:slug:${e.itemSlug}`))),
  );
}

/** The Strikes only the chariot provides (reviewed: the ostovite's bone spike). */
export const CHARIOT_ONLY_STRIKE_SLUGS = Object.freeze(["bone-spike"]);

/**
 * Whether a Strike may be used given the chariot state. A Strike carrying the
 * `chariotOnly` mark (or the reviewed slug, in case the mark was never
 * written) is unavailable once the chariot is destroyed.
 */
export function strikeAvailable(strike, state) {
  if (state !== "destroyed") return true;
  const item = strike?.item;
  if (!item) return true;
  if (item.getFlag?.(MODULE_ID, CHARIOT_ONLY_FLAG) === true) return false;
  if (item.flags?.[MODULE_ID]?.[CHARIOT_ONLY_FLAG] === true) return false;
  const slug = item.slug ?? sluggify(item.name);
  return !CHARIOT_ONLY_STRIKE_SLUGS.includes(slug);
}

// --- Scuttle Away: cells and scoring --------------------------------------

const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/** Chebyshev gap in squares between two footprints (adjacent = 1, overlap = 0). */
export function gapSquares(a, b) {
  const gx = Math.max(0, a.gx - (b.gx + (b.gw ?? 1) - 1), b.gx - (a.gx + (a.gw ?? 1) - 1));
  const gy = Math.max(0, a.gy - (b.gy + (b.gh ?? 1) - 1), b.gy - (a.gy + (a.gh ?? 1) - 1));
  return Math.max(gx, gy);
}

/**
 * Every legal Step and Stride destination from `origin`. `walkable(cell)`
 * (injected; it owns walls, occupancy, bounds and terrain) returns null or
 * `{ cost, steps }` -- the cheapest route's movement cost in squares and its
 * cell list. A Step is exactly one ordinary square (5 ft); a Stride is any
 * other reachable cell whose route costs at most the Speed. Cells are
 * visited in a fixed (gy, gx) order so the result is deterministic.
 */
export function scuttleCandidates({ origin, speedFeet, gridDistanceFt = 5, walkable }) {
  const speedSquares = Math.floor((Number(speedFeet) || 0) / gridDistanceFt);
  const step = [];
  const stride = [];
  const radius = Math.max(1, speedSquares);
  for (let gy = origin.gy - radius; gy <= origin.gy + radius; gy += 1) {
    for (let gx = origin.gx - radius; gx <= origin.gx + radius; gx += 1) {
      const cell = { gx, gy };
      if (cheb(cell, origin) === 0) continue;
      const route = walkable(cell);
      if (!route || !Array.isArray(route.steps) || !route.steps.length) continue;
      if (route.steps.length === 1 && route.cost <= 1) {
        step.push({ cell, mode: "step", cost: route.cost, steps: route.steps });
      } else if (route.cost <= speedSquares) {
        stride.push({ cell, mode: "stride", cost: route.cost, steps: route.steps });
      }
    }
  }
  return { step, stride };
}

/**
 * The cell's desirability: distance (squares) to the nearest opponent, plus
 * COVER_BONUS when EVERY opponent is blocked from it (`coverFn(cell, opp)`),
 * minus ADJACENT_PENALTY per adjacent opponent, minus HAZARD_PENALTY on a
 * hazard cell (`hazardFn(cell)`). `footprint` is the mover's `{gw, gh}`.
 */
export function scoreScuttleCell(cell, { opponents = [], coverFn = null, hazardFn = null, footprint = { gw: 1, gh: 1 } } = {}) {
  const mine = { gx: cell.gx, gy: cell.gy, gw: footprint.gw ?? 1, gh: footprint.gh ?? 1 };
  let score = 0;
  if (opponents.length) {
    const gaps = opponents.map((o) => gapSquares(mine, o));
    score += Math.min(...gaps);
    score -= ADJACENT_PENALTY * gaps.filter((g) => g <= 1).length;
    if (coverFn && opponents.every((o) => coverFn(cell, o))) score += COVER_BONUS;
  }
  if (hazardFn?.(cell)) score -= HAZARD_PENALTY;
  return score;
}

/**
 * The destination: the best-scoring Stride cell only if it beats the best
 * Step cell by at least STRIDE_MARGIN, else the best Step cell (or the best
 * Stride when no Step exists). Ties break on score, then lower route cost,
 * then lower gy, then lower gx, whatever the input order. Null when there is
 * no legal cell. `scoreOf(cell)` is the caller's scoring function.
 */
export function pickScuttleCell({ step = [], stride = [] }, scoreOf) {
  const best = (list) => {
    let top = null;
    for (const c of list) {
      const scored = { ...c, score: scoreOf(c.cell) };
      if (!top || compare(scored, top) < 0) top = scored;
    }
    return top;
  };
  const compare = (a, b) =>
    b.score - a.score || (a.cost ?? 0) - (b.cost ?? 0) || a.cell.gy - b.cell.gy || a.cell.gx - b.cell.gx;
  const bestStep = best(step);
  const bestStride = best(stride);
  if (!bestStep) return bestStride;
  if (bestStride && bestStride.score - bestStep.score >= STRIDE_MARGIN) return bestStride;
  return bestStep;
}

// --- the transition -------------------------------------------------------
//
// Discovery (pf2e 8.5.0 source + the pack's own Bone Chariot item):
//  - The item carries the native rules the stat block describes:
//      RollOption "bone-chariot" (toggleable, default on)
//      CreatureSize small   [predicate: bone-chariot]
//      Immunity bleed, death-effects, disease, doomed, drained, fatigued,
//               healing, mental, nonlethal-attacks, paralyzed, poison,
//               sickened, unconscious   [predicate: bone-chariot]
//      Weakness mental/physical 5   [predicate: not bone-chariot]
//    and the actor's base size is already Tiny. So destroying the chariot is
//    switching that roll option off (`actor.toggleRollOption(domain, option,
//    itemId, false)` -> RollOptionRuleElement#toggle writes the rule's
//    `value` on the item): the immunities and the Small override stop
//    applying and the weakness starts, with no source-data write. This
//    replaces the spec's "store the original immunities and write []" route.
//  - The item's prose also gives weakness 5 to holy damage, which the shipped
//    rule element omits; the module's own effect carries mental, physical and
//    holy (the Weakness rule element does not stack with itself, it takes the
//    highest) plus a Tiny CreatureSize override, as a belt-and-braces layer.
//    It is NOT tagged agentSelfEffect: that tag is swept at combat end, and
//    the destroyed state is durable (healing never restores a chariot).
//  - A placed token follows the actor's size only when `linkToActorSize`
//    (TokenDocumentPF2e#_onRelatedUpdate, run by the active GM); an unlinked
//    token is resized here. Tiny is 0.5 x 0.5 (ActorSizePF2e#tokenDimensions).

export const EFFECT_SLUG = "pf2edc-chariot-destroyed";
/** Flag on the actor: the token size and art saved before the chariot fell. */
export const CHARIOT_TOKEN_FLAG = "chariotToken";
const TOKEN_DIMENSIONS = { tiny: 0.5, sm: 1, med: 1, lg: 2, huge: 3, grg: 4 };

const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The native effect the destroyed chariot adds: the missing weakness
 * (mental, physical and holy, 5 each) and a Tiny size override. */
export function chariotEffectSource(def) {
  return {
    type: "effect",
    name: "Bone Chariot Destroyed",
    img: "systems/pf2e/icons/default-icons/effect.svg",
    system: {
      slug: EFFECT_SLUG,
      description: { value: "<p>The bone chariot is destroyed: no immunities, Tiny, weakness 5 to mental, physical and holy damage.</p>" },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      tokenIcon: { show: false },
      rules: [
        ...def.destroyed.weaknesses.map((w) => ({ key: "Weakness", type: w.type, value: w.value })),
        { key: "CreatureSize", value: def.destroyed.size },
      ],
    },
    flags: { [MODULE_ID]: { chariotEffect: true } },
  };
}

/** Actor ids whose marker write is in flight (two paths firing for one hit
 * must run the transition once). */
const markerInFlight = new Set();

/**
 * The idempotent destroyed-chariot transition. Marker first (a failure there
 * applies nothing, so the state is never half-recorded), then each step
 * independently: a failing step is logged, reported as "failed" and never
 * blocks the rest. `deps`: `table` (the reviewed definitions), `postChat(html)`,
 * `onDestroyed(info)` (the chariotDestroyed reaction trigger, emitted once
 * after the transition; its failure is logged and swallowed).
 */
export async function applyChariotDestroyed({ actor, token = null, combat = null, cause, lethal = false }, deps = {}) {
  const def = ostoviteDefinition(actor, deps.table);
  if (!def || actor.getFlag?.(MODULE_ID, CHARIOT_DESTROYED_FLAG) || markerInFlight.has(actor.id)) {
    return { applied: false, steps: {} };
  }
  const steps = {};
  const warn = (what, err) => console.warn(`${MODULE_ID} | #1156: ${what} failed:`, err?.message ?? err);
  const step = async (key, fn) => {
    try {
      steps[key] = (await fn()) ?? "ok";
    } catch (err) {
      steps[key] = "failed";
      warn(`chariot transition step "${key}"`, err);
    }
  };

  markerInFlight.add(actor.id);
  try {
    await actor.setFlag(MODULE_ID, CHARIOT_DESTROYED_FLAG, { round: combat?.round ?? null, cause });
    steps.marker = "ok";
  } catch (err) {
    steps.marker = "failed";
    warn("recording the destroyed chariot", err);
    return { applied: false, steps };
  } finally {
    markerInFlight.delete(actor.id);
  }

  await step("immunities", async () => {
    const { name, rollOption, rollOptionDomain = "all" } = def.chariotItem;
    const item = Array.from(actor.items ?? []).find((i) => i?.name === name);
    if (!item) throw new Error("no Bone Chariot item");
    let toggled = null;
    try {
      toggled = await actor.toggleRollOption(rollOptionDomain, rollOption, item.id, false);
    } catch (err) {
      warn("toggling the bone-chariot roll option", err);
    }
    if (toggled !== null && toggled !== undefined) return "ok";
    // The toggle is exactly a rule-value write on the item; do that directly.
    const rules = (item.system?.rules ?? []).map((r) => (r?.key === "RollOption" && r.option === rollOption ? { ...r, value: false } : r));
    await item.update({ "system.rules": rules });
  });

  await step("effect", async () => {
    const existing = Array.from(actor.items ?? []).some((i) => i?.system?.slug === EFFECT_SLUG);
    if (existing) return "skipped";
    await actor.createEmbeddedDocuments("Item", [chariotEffectSource(def)]);
  });

  await step("strike", async () => {
    const spikes = Array.from(actor.items ?? []).filter((i) => def.chariotOnlyStrikes.includes(i?.slug ?? sluggify(i?.name)));
    if (!spikes.length) return "skipped";
    for (const spike of spikes) await spike.setFlag(MODULE_ID, CHARIOT_ONLY_FLAG, true);
  });

  let remembered = false;
  const rememberToken = async () => {
    if (remembered || !token) return;
    await actor.setFlag(MODULE_ID, CHARIOT_TOKEN_FLAG, { width: token.width ?? 1, height: token.height ?? 1, src: token.texture?.src ?? null });
    remembered = true;
  };

  await step("tokenSize", async () => {
    if (!token) return "skipped";
    await rememberToken();
    if (token.linkToActorSize) return "skipped";
    const dim = TOKEN_DIMENSIONS[def.destroyed.size];
    if (!dim || (token.width === dim && token.height === dim)) return "skipped";
    await token.update({ width: dim, height: dim });
  });

  await step("art", async () => {
    const variant = def.art?.destroyedVariant;
    if (!variant || !token) return "skipped";
    await rememberToken();
    const src = creatureArtUrl(variant, globalThis.game);
    if (!src) return "skipped";
    await token.update({ "texture.src": src });
  });

  await step("chat", async () => {
    const line = globalThis.game?.i18n?.format?.("PF2EDC.Ostovite.ChariotDestroyed", { name: esc(actor.name) });
    // Without the i18n table (tests, early load) the English default is used.
    const html = line && line !== "PF2EDC.Ostovite.ChariotDestroyed" ? line : `${esc(actor.name)}'s bone chariot is destroyed!`;
    await deps.postChat?.(`<p>${html}</p>`);
  });

  try {
    await deps.onDestroyed?.({ actor, token, combat, cause, lethal });
  } catch (err) {
    warn("the chariotDestroyed reaction", err);
  }
  return { applied: true, steps };
}

/** Actor ids whose rebuild is in flight (a double click runs it once). */
const rebuildInFlight = new Set();

/**
 * #1247: reverse applyChariotDestroyed once the GM attests a Small-or-larger
 * skeleton is present. Each undo step is idempotent; if any fails the
 * destroyed marker stays so the action can be re-run. The marker is cleared
 * last. `deps`: `table`, `postChat(html)`, `whisperGM(html)`.
 */
export async function rebuildChariot({ actor, token = null }, deps = {}) {
  const def = ostoviteDefinition(actor, deps.table);
  if (!def || !actor.getFlag?.(MODULE_ID, CHARIOT_DESTROYED_FLAG) || rebuildInFlight.has(actor.id)) {
    return { applied: false, steps: {} };
  }
  rebuildInFlight.add(actor.id);
  try {
    const steps = {};
    const warn = (what, err) => console.warn(`${MODULE_ID} | #1247: ${what} failed:`, err?.message ?? err);
    const step = async (key, fn) => {
      try {
        steps[key] = (await fn()) ?? "ok";
      } catch (err) {
        steps[key] = "failed";
        warn(`chariot rebuild step "${key}"`, err);
      }
    };

    await step("immunities", async () => {
      const { name, rollOption, rollOptionDomain = "all" } = def.chariotItem;
      const item = Array.from(actor.items ?? []).find((i) => i?.name === name);
      if (!item) throw new Error("no Bone Chariot item");
      let toggled = null;
      try {
        toggled = await actor.toggleRollOption(rollOptionDomain, rollOption, item.id, true);
      } catch (err) {
        warn("toggling the bone-chariot roll option", err);
      }
      if (toggled !== null && toggled !== undefined) return "ok";
      const rules = (item.system?.rules ?? []).map((r) => (r?.key === "RollOption" && r.option === rollOption ? { ...r, value: true } : r));
      await item.update({ "system.rules": rules });
    });

    await step("effect", async () => {
      const ids = Array.from(actor.items ?? []).filter((i) => i?.system?.slug === EFFECT_SLUG).map((i) => i.id);
      if (!ids.length) return "skipped";
      await actor.deleteEmbeddedDocuments("Item", ids);
    });

    await step("strike", async () => {
      const spikes = Array.from(actor.items ?? []).filter(
        (i) => def.chariotOnlyStrikes.includes(i?.slug ?? sluggify(i?.name)) && i.getFlag?.(MODULE_ID, CHARIOT_ONLY_FLAG),
      );
      if (!spikes.length) return "skipped";
      for (const spike of spikes) await spike.unsetFlag(MODULE_ID, CHARIOT_ONLY_FLAG);
    });

    await step("token", async () => {
      const saved = actor.getFlag?.(MODULE_ID, CHARIOT_TOKEN_FLAG);
      if (!token || !saved) return "skipped";
      const update = {};
      if (!token.linkToActorSize) {
        if (saved.width != null && token.width !== saved.width) update.width = saved.width;
        if (saved.height != null && token.height !== saved.height) update.height = saved.height;
      }
      // #1992: a chariot destroyed before the art split stored the old art prefix.
      const savedSrc = rewriteArtPath(saved.src);
      if (savedSrc && token.texture?.src !== savedSrc) update["texture.src"] = savedSrc;
      if (Object.keys(update).length) await token.update(update);
      await clearFlag(actor, MODULE_ID, CHARIOT_TOKEN_FLAG);
    });

    if (["immunities", "effect", "strike", "token"].some((k) => steps[k] === "failed")) {
      return { applied: false, steps };
    }

    try {
      await clearFlag(actor, MODULE_ID, CHARIOT_DESTROYED_FLAG);
      steps.marker = "ok";
    } catch (err) {
      steps.marker = "failed";
      warn("clearing the destroyed marker", err);
      return { applied: false, steps };
    }

    const fmt = (key, fallback) => {
      const line = globalThis.game?.i18n?.format?.(key, { name: esc(actor.name) });
      return line && line !== key ? line : fallback;
    };
    await step("chat", async () => {
      await deps.postChat?.(`<p>${fmt("PF2EDC.Ostovite.ChariotRebuilt", `${esc(actor.name)} rebuilds its bone chariot (10 minutes).`)}</p>`);
    });
    try {
      await deps.whisperGM?.(
        `<p>${fmt("PF2EDC.Ostovite.ChariotRebuiltGm", `GM confirmed a Small or larger skeleton was present for ${esc(actor.name)}'s rebuild.`)}</p>`,
      );
    } catch (err) {
      warn("whispering the skeleton attestation", err);
    }
    return { applied: true, steps };
  } finally {
    rebuildInFlight.delete(actor.id);
  }
}

// --- the damage detector --------------------------------------------------
//
// One preUpdateActor/updateActor pair sees EVERY HP change, whichever path
// applied the damage (the module's executors, a manual Apply click, the
// system's own handlers), instead of ~15 call-site edits. The pair works on
// `options`, which Foundry carries from preUpdateActor to every client's
// updateActor. The critical-hit fact is not in the update, so it comes from
// (1) a short-lived hint the module's own damage funnel notes just before it
// applies critical damage, else (2) a recent critical-success chat message
// targeting the actor (`flags.pf2e.context.outcome` / `.target`, the shape
// this module already reads for manual damage, see dungeon-combat.mjs
// handleManualStrikeDamage). Live-only unknown: whether `context.target.actor`
// is set on a strike damage message (the token uuid, `context.target.token`,
// is relied on elsewhere); both are accepted.

/** How long a critical hint / critical message stays attributable (ms). */
export const CRITICAL_HINT_TTL_MS = 10_000;

const criticalHints = new Map();
const usedMessageIds = new Set();
const transitionsInFlight = new Map();

/** Test/teardown helper: forgets every hint, used message and in-flight transition. */
export function resetChariotDetectorState() {
  criticalHints.clear();
  usedMessageIds.clear();
  transitionsInFlight.clear();
  markerInFlight.clear();
  rebuildInFlight.clear();
}

/** Records that critical damage is about to be applied to `actorId`. */
export function noteCriticalDamage(actorId, { round = null, turn = null } = {}, now = Date.now()) {
  if (!actorId) return;
  for (const [id, hint] of criticalHints) if (hint.expires <= now) criticalHints.delete(id);
  criticalHints.set(actorId, { round, turn, expires: now + CRITICAL_HINT_TTL_MS });
}

/** Drops a pending hint (the funnel clears it once its damage call returns). */
export function clearCriticalHint(actorId) {
  criticalHints.delete(actorId);
}

export function messageTargets(message, actorId, tokenIds) {
  const target = message?.flags?.pf2e?.context?.target;
  if (!target) return false;
  const actorRef = typeof target.actor === "string" ? target.actor : null;
  if (actorRef && (actorRef === `Actor.${actorId}` || actorRef.endsWith(`.Actor.${actorId}`))) return true;
  const tokenRef = typeof target.token === "string" ? target.token : null;
  return Boolean(tokenRef && tokenIds.some((t) => tokenRef === `Token.${t}` || tokenRef.endsWith(`.Token.${t}`)));
}

/**
 * Whether the damage being applied to `actorId` came from a critical hit:
 * a live (unexpired) hint, consumed once; else the newest unused
 * critical-success chat message targeting the actor within the TTL (also
 * consumed). Anything absent or unreadable is "not critical".
 */
export function takeCriticalHint(actorId, { now = Date.now(), messages = [], tokenIds = [] } = {}) {
  const hint = criticalHints.get(actorId);
  if (hint) {
    criticalHints.delete(actorId);
    if (hint.expires > now) return true;
  }
  const list = Array.from(messages ?? []);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i];
    if (!m || m.flags?.pf2e?.context?.outcome !== "criticalSuccess") continue;
    if (m.id && usedMessageIds.has(m.id)) continue;
    const stamp = Number(m.timestamp);
    if (!Number.isFinite(stamp) || now - stamp > CRITICAL_HINT_TTL_MS) continue;
    if (!messageTargets(m, actorId, tokenIds)) continue;
    if (m.id) {
      usedMessageIds.add(m.id);
      if (usedMessageIds.size > 200) usedMessageIds.delete(usedMessageIds.values().next().value);
    }
    return true;
  }
  return false;
}

/** preUpdateActor: remembers the HP before an update that touches it. */
export function stashHpBefore(actor, changes, options) {
  if (!options || typeof changes?.system?.attributes?.hp?.value !== "number") return;
  const hp = actor?.system?.attributes?.hp?.value;
  if (isNum(hp)) options.pf2edcHpBefore = hp;
}

/** Resolves once any chariot transition running for `actorId` has finished
 * (the defeat seam awaits it so the transition lands before the defeat). */
export function awaitChariotTransition(actorId) {
  return transitionsInFlight.get(actorId) ?? Promise.resolve();
}

/**
 * updateActor: decides whether this HP change destroyed an intact chariot
 * and, if so, runs `deps.applyTransition({ actor, token, combat, cause,
 * lethal })` (registered as in flight). `deps`: table, riderTable,
 * isActiveGM(), now(), messages(), locate(actor) -> { token, combat },
 * applyTransition. Never throws.
 */
export async function detectChariotDamage({ actor, changes, options, deps }) {
  const none = { handled: false };
  let decision;
  try {
    if (!actor || !deps?.isActiveGM?.()) return none;
    if (typeof changes?.system?.attributes?.hp?.value !== "number") return none;
    const hpAfter = actor.system?.attributes?.hp?.value;
    const maxHp = actor.system?.attributes?.hp?.max;
    let hpBefore = options?.pf2edcHpBefore;
    if (!isNum(hpBefore) && isNum(options?.damageTaken) && options.damageTaken > 0 && isNum(hpAfter)) {
      hpBefore = hpAfter + options.damageTaken;
    }
    if (!isNum(hpBefore) || !isNum(hpAfter) || !isNum(maxHp) || hpAfter >= hpBefore) return none;
    if (chariotState(actor, deps.table) !== "intact") return none;

    const now = deps.now?.() ?? Date.now();
    const messages = deps.messages?.() ?? [];
    const tokenIds = Array.from(actor.getActiveTokens?.(false, true) ?? []).map((t) => t?.id).filter(Boolean);
    const critical = takeCriticalHint(actor.id, { now, messages, tokenIds });
    let targetedRider = false;
    if (deps.riderTable?.entries?.length) {
      const recent = Array.from(messages)
        .filter((m) => messageTargets(m, actor.id, tokenIds) && now - Number(m.timestamp) <= CRITICAL_HINT_TTL_MS)
        .at(-1);
      targetedRider = isRiderTargeted(recent, deps.riderTable);
    }
    decision = chariotDestroyedBy({ hpBefore, hpAfter, maxHp, critical, targetedRider, alreadyDestroyed: false });
    if (!decision.destroyed) return none;
    const { token = null, combat = null } = deps.locate?.(actor) ?? {};
    const work = (async () => {
      try {
        await deps.applyTransition({ actor, token, combat, cause: decision.cause, lethal: hpAfter <= 0 });
      } catch (err) {
        console.error(`${MODULE_ID} | #1156: the destroyed-chariot transition failed:`, err?.message ?? err);
      }
    })();
    transitionsInFlight.set(actor.id, work);
    try {
      await work;
    } finally {
      if (transitionsInFlight.get(actor.id) === work) transitionsInFlight.delete(actor.id);
    }
    return { handled: true, destroyed: true, cause: decision.cause };
  } catch (err) {
    console.error(`${MODULE_ID} | #1156: chariot damage detection failed:`, err?.message ?? err);
    return none;
  }
}

let TABLES_CACHE = null;

/** The cached reviewed tables, or null before they are loaded. */
export const cachedOstoviteTables = () => TABLES_CACHE;

/** Loads data/ostovite-chariot.json and data/ostovite-rider-targeting.json
 * (cached on success). Never rejects: a failure logs and yields no
 * definitions, which disables the feature. */
export async function loadOstoviteTables() {
  if (TABLES_CACHE) return TABLES_CACHE;
  try {
    const get = async (file) => {
      const res = await fetch(`modules/${MODULE_ID}/data/${file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    const [table, riderTable] = await Promise.all([get("ostovite-chariot.json"), get("ostovite-rider-targeting.json")]);
    TABLES_CACHE = { table, riderTable };
    return TABLES_CACHE;
  } catch (err) {
    console.error(`${MODULE_ID} | #1156: ostovite chariot data unavailable:`, err?.message ?? err);
    return { table: { definitions: [] }, riderTable: { entries: [] } };
  }
}
