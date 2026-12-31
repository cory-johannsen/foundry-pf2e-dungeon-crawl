/**
 * #3512: a troop's other segments follow the segment that moved. Rules as written (pf2e `TroopMovement`, NPC Core pg 231): "Whenever a troop
 * moves, you move one of its segments and the other segments follow behind it ... provided none of them moves farther than the moving segment."
 * Troop Defenses: segments are 10-foot squares that must stay contiguous (5 ft of shared edge; diagonal adjacency does not count).
 *
 * This file is the planner (pure, no Foundry import, never throws) plus the active-GM `updateToken` handler, the GM-only reshape toggle and the
 * registration function module.mjs calls through safeRegister. It imports nothing from dungeon-combat.mjs (frozen, #2388): the combat
 * predicate, the GM check and the Foundry reads come in as `deps`.
 */
import { troopTokens } from "./troop-segments.mjs";
import { combatantForToken, troopIdOf } from "./troop-combatants.mjs";
import { sceneWallBlockedEdges, sceneBounds, isActiveGmClient, whisperGmContent } from "./combat-primitives.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { placeToken } from "./scripted-move.mjs"; // #3820
import { isForced } from "./troop-forced-moves.mjs"; // #4431

const MODULE_ID = "pf2e-dungeon-crawl";

/** Bound on the re-seat search (a troop is a handful of segments; a pathological layout gives up as "no layout" instead of hanging). */
const MAX_SEARCH_NODES = 200000;

const num = (v) => (Number.isFinite(v) ? v : 0);

/** The squares along the shared border of two footprints: true when they share at least one full grid edge (corner contact does not count). */
function sharesEdge(a, b) {
  const xOverlap = Math.min(a.gx + a.gw, b.gx + b.gw) - Math.max(a.gx, b.gx);
  const yOverlap = Math.min(a.gy + a.gh, b.gy + b.gh) - Math.max(a.gy, b.gy);
  const touchX = a.gx + a.gw === b.gx || b.gx + b.gw === a.gx;
  const touchY = a.gy + a.gh === b.gy || b.gy + b.gh === a.gy;
  return (touchX && yOverlap > 0) || (touchY && xOverlap > 0);
}

/**
 * True when the footprints form ONE group whose neighbours share at least one full grid edge (4-neighbour; corner contact does not join).
 * An empty list or a single footprint is contiguous.
 */
export function isContiguous(cells) {
  try {
    const list = Array.from(cells ?? []);
    if (list.length <= 1) return true;
    const seen = new Set([0]);
    const queue = [0];
    while (queue.length) {
      const i = queue.pop();
      for (let j = 0; j < list.length; j += 1) {
        if (!seen.has(j) && sharesEdge(list[i], list[j])) {
          seen.add(j);
          queue.push(j);
        }
      }
    }
    return seen.size === list.length;
  } catch {
    return false;
  }
}

const NO_LAYOUT = () => ({ ok: false, moves: [], reason: "noLayout" });

/**
 * The follow plan. Every non-mover segment gets the mover's displacement `to - from`, so the formation translates (contiguity preserved, nobody
 * moves farther than the mover). A translated footprint that is `blocked(cell, id)` or that lands on another placed segment is re-seated by a
 * bounded search: a free footprint within the mover's Chebyshev distance of the segment's origin, minimising the total movement, with the whole
 * result contiguous whenever the formation was contiguous to begin with (a troop that was already split is not made to join by this move).
 * Ties break by lowest id, then row-major. `{ ok: false, moves: [], reason: "noLayout" }` when nothing legal exists; zero displacement is `{ ok: true, moves: [] }`.
 * `moves` lists only the segments that change square.
 */
export function planFollow({ segments, moverId, from, to, blocked } = {}) {
  try {
    const list = Array.from(segments ?? []);
    const mover = list.find((s) => s.id === moverId);
    if (!mover || !from || !to || !Number.isFinite(from.gx) || !Number.isFinite(to.gx)) return NO_LAYOUT();
    const dx = num(to.gx) - num(from.gx);
    const dy = num(to.gy) - num(from.gy);
    if (dx === 0 && dy === 0) return { ok: true, moves: [] };
    const reach = Math.max(Math.abs(dx), Math.abs(dy));
    const isBlocked = typeof blocked === "function" ? blocked : () => false;
    const others = list.filter((s) => s.id !== moverId).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const moverAt = { ...mover, gx: mover.gx + dx, gy: mover.gy + dy };
    const translated = others.map((s) => ({ ...s, gx: s.gx + dx, gy: s.gy + dy }));
    const needContiguity = isContiguous(list);

    const free = (cell, id, placed) => !isBlocked(cell, id) && !placed.some((p) => overlaps(cell, p));
    const fixed = [moverAt];
    const needSeat = [];
    others.forEach((s, i) => {
      const t = translated[i];
      if (free(t, s.id, fixed)) fixed.push(t);
      else needSeat.push(s);
    });
    const finish = (placedExtra) => {
      const all = [...fixed, ...placedExtra];
      if (needSeat.length && needContiguity && !isContiguous(all)) return null;
      return all;
    };
    const toMoves = (all) => others
      .map((s) => ({ s, p: all.find((p) => p.id === s.id) }))
      .filter(({ s, p }) => p && (p.gx !== s.gx || p.gy !== s.gy))
      .map(({ p }) => ({ id: p.id, gx: p.gx, gy: p.gy }));

    if (!needSeat.length) return { ok: true, moves: toMoves(fixed) };

    // Candidate footprints per blocked segment: within `reach` squares of its origin, cheapest first, then row-major.
    const candidates = needSeat.map((s) => {
      const out = [];
      for (let oy = -reach; oy <= reach; oy += 1) {
        for (let ox = -reach; ox <= reach; ox += 1) {
          const cell = { ...s, gx: s.gx + ox, gy: s.gy + oy };
          if (!isBlocked(cell, s.id)) out.push({ cell, cost: Math.max(Math.abs(ox), Math.abs(oy)) });
        }
      }
      return out.sort((a, b) => a.cost - b.cost || a.cell.gy - b.cell.gy || a.cell.gx - b.cell.gx);
    });

    let best = null;
    let nodes = 0;
    const search = (i, placed, cost) => {
      if (nodes > MAX_SEARCH_NODES) return;
      if (best && cost >= best.cost) return;
      if (i === needSeat.length) {
        const all = finish(placed);
        if (all) best = { cost, placed: all };
        return;
      }
      for (const cand of candidates[i]) {
        nodes += 1;
        if (nodes > MAX_SEARCH_NODES) return;
        if (best && cost + cand.cost >= best.cost) break; // candidates are sorted by cost
        if (fixed.concat(placed).some((p) => overlaps(cand.cell, p))) continue;
        search(i + 1, [...placed, cand.cell], cost + cand.cost);
      }
    };
    search(0, [], 0);
    if (!best) return NO_LAYOUT();
    return { ok: true, moves: toMoves(best.placed) };
  } catch {
    return NO_LAYOUT();
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The follow hook
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** Combat flag: an Array of troop ids whose follow is switched off (the GM's reshape toggle, cleared at the next turn or round change). */
export const RESHAPE_FLAG = "troopReshape";

/** Mover id -> the move the followers already took (`from`/`to` in pixels, `at` ms). See `effectiveOrigin`. */
const applied = new Map();
/** A re-fire of the same move lands within moments; an entry older than this is a stale record, never a re-fire. */
const APPLIED_TTL_MS = 5000;
/**
 * `preUpdateToken` stash (GM client): `sceneId:tokenId` -> the token's position BEFORE an x/y update, `{ x, y, at }`. An AI `displace` move (and any
 * scripted `diff: false` write) reaches updateToken with the document already at the destination and no movement origin in the payload,
 * so the pre-update position is the only origin there is. Consumed (deleted) by the follow, replaced by the next stash for the same token and
 * ignored after STASH_TTL_MS, so it never leaks into a later move.
 */
const stash = new Map();
const STASH_TTL_MS = 5000;
const stashKey = (tokenDoc) => `${tokenDoc?.parent?.id ?? ""}:${tokenDoc?.id}`;
/** Forgets every remembered follow and pre-update stash (tests). */
export const clearFollowState = () => { applied.clear(); stash.clear(); };
/** The stashed pre-update position of `tokenDoc` (fresh only), removing the entry. Never throws. */
function takeStash(tokenDoc, now) {
  try {
    const key = stashKey(tokenDoc);
    const entry = stash.get(key);
    stash.delete(key);
    return entry && now - entry.at <= STASH_TTL_MS ? finitePoint(entry) : null;
  } catch {
    return null;
  }
}

const asArray = (c) => (Array.isArray(c) ? c : c && typeof c[Symbol.iterator] === "function" ? Array.from(c) : []);
const samePoint = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;
const finitePoint = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null);

/** Whether `troopId`'s follow is switched off on `combat`. Never throws. */
export function isReshaping(combat, troopId) {
  try {
    if (!combat || !troopId) return false;
    return asArray(combat.getFlag?.(MODULE_ID, RESHAPE_FLAG)).includes(troopId);
  } catch {
    return false;
  }
}

const movesPosition = (changes) => !!changes && typeof changes === "object" && ("x" in changes || "y" in changes || !!changes._movement || Array.isArray(changes._movementHistory));

/** A token the troop can no longer field: a dead creature (the actor's `statuses` is a Set live), or whatever `deps.isDefeated` says. */
function defeated(token, deps) {
  try {
    if (typeof deps.isDefeated === "function") return !!deps.isDefeated(token);
    const statuses = token?.actor?.statuses;
    return !!(statuses?.has?.("dead") ?? (Array.isArray(statuses) && statuses.includes("dead")));
  } catch {
    return false;
  }
}

/**
 * Where the mover WAS (pixels). The `preUpdateToken` stash is the origin an AI/teleport move has no other trace of (#3512 live). v14 fires updateToken at move START, so the document (and `_source`) still hold the old square unless the move
 * already landed; the first source that differs from the destination wins: the movement's own origin when the payload carries one, `_source`,
 * then the document. A source equal to the destination is a move that already landed, so it cannot be the origin.
 */
function originOf(tokenDoc, changes, dest, stashed = null) {
  const movements = Object.values(changes?._movement && typeof changes._movement === "object" ? changes._movement : {});
  const candidates = [finitePoint(movements.at(-1)?.origin), stashed, finitePoint(tokenDoc?._source), finitePoint(tokenDoc)];
  return candidates.find((p) => p && !samePoint(p, dest)) ?? null;
}

/**
 * A wall-constrained write can fire updateToken twice for one drag (the requested move, then the constrained one), both with the document still
 * at the old square. The followers already took the first, so when this move starts from the same origin as a recent one the effective origin is
 * where that move sent the mover: the followers then take only the difference (a zero difference, an identical re-fire, moves nobody).
 */
function effectiveOrigin(moverId, origin, now) {
  const prior = applied.get(moverId);
  if (prior && now - prior.at <= APPLIED_TTL_MS && samePoint(prior.from, origin)) return prior.to;
  return origin;
}

/** True when moving a `gw x gh` footprint from `origin` to `target` crosses a wall on BOTH orthogonal routes (x then y, y then x): walls stop a follower, a corner does not. */
function wallsBlock(isBlockedEdge, origin, target) {
  const route = (xFirst) => {
    let { gx, gy } = origin;
    const leg = (axis) => {
      const goal = axis === "x" ? target.gx : target.gy;
      while ((axis === "x" ? gx : gy) !== goal) {
        const step = Math.sign(goal - (axis === "x" ? gx : gy));
        // only the leading edge of the footprint crosses into new squares
        for (let k = 0; k < (axis === "x" ? origin.gh : origin.gw); k += 1) {
          const a = axis === "x" ? { gx: step > 0 ? gx + origin.gw - 1 : gx, gy: gy + k } : { gx: gx + k, gy: step > 0 ? gy + origin.gh - 1 : gy };
          const b = axis === "x" ? { gx: a.gx + step, gy: a.gy } : { gx: a.gx, gy: a.gy + step };
          if (isBlockedEdge(a, b)) return true;
        }
        if (axis === "x") gx += step; else gy += step;
      }
      return false;
    };
    return xFirst ? leg("x") || leg("y") : leg("y") || leg("x");
  };
  return route(true) && route(false);
}

const nameOf = (combatant, tokens) => combatant?.name ?? tokens?.[0]?.actor?.name ?? tokens?.[0]?.name ?? "A troop";

async function defaultWhisperGm(text) {
  await whisperGmContent(`<p>${globalThis.foundry?.utils?.escapeHTML?.(text) ?? text}</p>`);
}

function defaultCombat(tokenDoc) {
  const g = globalThis.game;
  const sceneId = tokenDoc?.parent?.id ?? null;
  const onScene = (c) => !sceneId || (c?.scene?.id ?? c?.sceneId) === sceneId;
  if (g?.combat && onScene(g.combat)) return g.combat;
  return asArray(g?.combats).find(onScene) ?? null;
}

/**
 * updateToken: a troop segment that moved during this module's combat drags the other segments with it (#3512). One trigger for every driver:
 * the AI's token.move hops, a player's drag and a GM's drag all end in one segment token's update. Active GM only; the mover's own move is never
 * touched and any failure is logged, never thrown. Followers are written through placeToken with `{ fromTroopFollow: true }` (#141, #3820: an ordinary
 * update is wall-collision constrained; the flag keeps this hook from re-entering on its own writes).
 * deps: { isActiveGm, isModuleCombat, getCombat(tokenDoc), whisperGm(text), isDefeated(token), now(), log }.
 * Returns `{ moved, reason? }`, `moved` = followers written.
 */
export async function followTroop(tokenDoc, changes, options, deps = {}) {
  const log = deps.log ?? console;
  const skip = (reason) => ({ moved: 0, reason });
  try {
    if (options?.fromTroopFollow) return skip("fromTroopFollow");
    if (!movesPosition(changes)) return skip("noMove");
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return skip("notGm");
    const troopId = troopIdOf(tokenDoc);
    if (!troopId) return skip("notTroop");
    const combat = (deps.getCombat ?? defaultCombat)(tokenDoc);
    if (!combat || combat.started === false || !deps.isModuleCombat?.(combat)) return skip("noCombat");
    const combatant = combatantForToken(combat, tokenDoc);
    if (!combatant) return skip("noCombatant");

    const scene = tokenDoc.parent ?? combat.scene;
    const size = scene?.grid?.size ?? combat.scene?.grid?.size ?? 100;
    const cell = (p, t) => footprint({ x: p.x, y: p.y, width: t.width, height: t.height }, size);

    noteArrival(tokenDoc, changes);
    const dest = positionOf(tokenDoc);
    const to = finitePoint(dest);
    const now = (deps.now ?? Date.now)();
    const stashed = takeStash(tokenDoc, now);
    const rawOrigin = to ? originOf(tokenDoc, changes, to, stashed) : null;
    if (!to || !rawOrigin) {
      if (to) log.warn?.(`${MODULE_ID} | #3512: troop segment ${tokenDoc.id} moved with no readable origin (no movement origin, no pre-update stash); the other segments stay.`);
      return skip("noMove");
    }
    const from = effectiveOrigin(tokenDoc.id, rawOrigin, now);

    if (isReshaping(combat, troopId)) {
      applied.delete(tokenDoc.id);
      return skip("reshaping");
    }

    const tokens = troopTokens(combatant).filter((t) => t?.id === tokenDoc.id || !defeated(t, deps));
    if (!tokens.some((t) => t.id === tokenDoc.id)) return skip("moverNotSegment");
    const moverCell = cell(from, tokenDoc);
    const toCell = cell(to, tokenDoc);
    if (moverCell.gx === toCell.gx && moverCell.gy === toCell.gy) return skip("noMove");

    const segments = tokens.map((t) => (t.id === tokenDoc.id ? { id: t.id, ...moverCell } : { id: t.id, ...cell(positionOf(t), t) }));
    const origins = new Map(segments.map((s) => [s.id, s]));
    const segmentIds = new Set(tokens.map((t) => t.id));
    const occupants = asArray(scene?.tokens).filter((t) => t && !segmentIds.has(t.id)).map((t) => cell(positionOf(t), t));
    const bounds = sceneBounds({ scene }, size);
    let edge = null;
    try { edge = sceneWallBlockedEdges({ scene }); } catch (err) { log.error?.(`${MODULE_ID} | #3512: reading the scene walls failed (the follow ignores walls):`, err?.message ?? err); }

    const blocked = (c, id) => {
      if (bounds && (c.gx < bounds.gx0 || c.gy < bounds.gy0 || c.gx + c.gw - 1 > bounds.gx1 || c.gy + c.gh - 1 > bounds.gy1)) return true;
      if (occupants.some((o) => overlaps(c, o))) return true;
      const own = origins.get(id);
      return !!(edge && own && wallsBlock(edge, own, c));
    };

    const plan = planFollow({ segments, moverId: tokenDoc.id, from: moverCell, to: toCell, blocked });
    if (!plan.ok) {
      try {
        await (deps.whisperGm ?? defaultWhisperGm)(`${nameOf(combatant, tokens)} moved, but no legal layout keeps its segments contiguous: the other segments stay where they were. Place them by hand (Reshape troop).`);
      } catch (err) {
        log.error?.(`${MODULE_ID} | #3512: the no-layout whisper failed:`, err?.message ?? err);
      }
      return skip("noLayout");
    }

    applied.set(tokenDoc.id, { from: rawOrigin, to, at: now });
    let moved = 0;
    for (const m of plan.moves) {
      const follower = tokens.find((t) => t.id === m.id);
      if (isForced(m.id)) continue; // #4431: a segment a forced move (Hurricane Blast) is pushing on its own is not dragged a second time
      try {
        await placeToken(follower, { x: m.gx * size, y: m.gy * size }, { fromTroopFollow: true });
        moved += 1;
      } catch (err) {
        log.error?.(`${MODULE_ID} | #3512: moving troop segment ${m.id} failed:`, err?.message ?? err);
      }
    }
    return { moved };
  } catch (err) {
    try { (deps.log ?? console).error?.(`${MODULE_ID} | #3512: the troop follow failed:`, err?.message ?? err); } catch { /* never throws */ }
    return skip("error");
  }
}

/**
 * preUpdateToken (GM client only): remembers where a troop segment is BEFORE an update that moves it, for `followTroop` (see `stash`). A player's
 * drag fires this only on the player's client, so the GM has no stash for it and the follow falls back to the payload/document. Ignores the
 * follower writes (`fromTroopFollow`, never `teleport`: the AI move is a teleport and must follow). Never throws.
 */
export function stashPreUpdate(tokenDoc, changes, options, deps = {}) {
  try {
    if (options?.fromTroopFollow) return false;
    if (!changes || typeof changes !== "object" || !("x" in changes || "y" in changes)) return false;
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return false;
    if (!troopIdOf(tokenDoc)) return false;
    const combat = (deps.getCombat ?? defaultCombat)(tokenDoc);
    if (!combat || combat.started === false || !deps.isModuleCombat?.(combat)) return false;
    const at = finitePoint(tokenDoc);
    if (!at) return false;
    stash.set(stashKey(tokenDoc), { ...at, at: (deps.now ?? Date.now)() });
    return true;
  } catch (err) {
    try { (deps.log ?? console).error?.(`${MODULE_ID} | #3512: stashing the pre-update position failed:`, err?.message ?? err); } catch { /* never throws */ }
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The reshape toggle (GM only)
// ---------------------------------------------------------------------------------------------------------------------------------------------

export const RESHAPE_ACTION = "pf2edc-troop-reshape-toggle";
export const RESHAPE_SELECTOR = `button[data-action="${RESHAPE_ACTION}"]`;
const gmNow = () => globalThis.game?.user?.isGM === true;

/**
 * GM only: switch `troopId`'s follow off (true) or on (false) for this combat. The module cannot tell a reshape from a move by the drag alone, so
 * the GM says so; RAW lets the troop reshape instead of moving as long as one segment stays in place (the GM checks that). Returns true when written;
 * false for a non-GM, a missing combat or a failed write (logged).
 */
export async function setReshaping(combat, troopId, value, { isGM = gmNow, log = console } = {}) {
  try {
    if (!isGM() || !combat || !troopId) return false;
    const current = asArray(combat.getFlag?.(MODULE_ID, RESHAPE_FLAG));
    const next = value === true ? [...new Set([...current, troopId])] : current.filter((id) => id !== troopId);
    if (next.length) await combat.setFlag(MODULE_ID, RESHAPE_FLAG, next);
    else await combat.unsetFlag(MODULE_ID, RESHAPE_FLAG);
    return true;
  } catch (err) {
    log.error?.(`${MODULE_ID} | #3512: setting the troop reshape flag failed:`, err?.message ?? err);
    return false;
  }
}

/** `renderTokenHUD` handler: a GM-only "Reshape troop (no follow)" button on a troop segment's HUD while this module's combat runs. deps: as followTroop, plus `isGM`, `run(combat, troopId, value)` (test seam). */
export function handleReshapeHud(app, element, deps = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(RESHAPE_SELECTOR)?.remove();
    if (!(deps.isGM ?? gmNow)()) return;
    const doc = app?.object?.document ?? null;
    const troopId = troopIdOf(doc);
    if (!troopId) return;
    const combat = (deps.getCombat ?? defaultCombat)(doc);
    if (!combat || !deps.isModuleCombat?.(combat)) return;
    const label = globalThis.game.i18n.localize("PF2EDC.TroopMovement.ReshapeButton");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = RESHAPE_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    const sync = () => {
      const on = isReshaping(combat, troopId);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      button.classList?.toggle?.("active", on);
    };
    sync();
    button.innerHTML = '<i class="fa-solid fa-up-down-left-right"></i>';
    const run = deps.run ?? ((c, id, value) => setReshaping(c, id, value, { isGM: deps.isGM ?? gmNow, log: deps.log ?? console }));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      return Promise.resolve(run(combat, troopId, !isReshaping(combat, troopId))).then(sync);
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #3512: the reshape HUD toggle failed:`, err?.message ?? err);
  }
}

/** updateCombat: a turn or round change switches every troop's follow back on, so a reshape cannot stick. Active GM, module combats only; returns the number of troops cleared; never throws. */
export async function clearReshapeAtTurnEnd(combat, changes, deps = {}) {
  try {
    if (!combat || !changes || !("turn" in changes || "round" in changes)) return 0;
    if (!(deps.isActiveGm ?? isActiveGmClient)() || !deps.isModuleCombat?.(combat)) return 0;
    const ids = asArray(combat.getFlag?.(MODULE_ID, RESHAPE_FLAG));
    if (!ids.length) return 0;
    await combat.unsetFlag(MODULE_ID, RESHAPE_FLAG);
    return ids.length;
  } catch (err) {
    (deps.log ?? console).error?.(`${MODULE_ID} | #3512: clearing the troop reshape flag failed:`, err?.message ?? err);
    return 0;
  }
}

/**
 * Registers the hooks. `deps` as `followTroop`; `isModuleCombat` is injected because dungeon-combat.mjs (frozen, #2388) owns it.
 * Also the reshape toggle: the HUD button and the turn-end clear.
 */
export function registerTroopMovementHooks(Hooks, deps = {}) {
  Hooks.on("preUpdateToken", (tokenDoc, changes, options) => { stashPreUpdate(tokenDoc, changes, options, deps); });
  Hooks.on("updateToken", (tokenDoc, changes, options) => followTroop(tokenDoc, changes, options, deps));
  Hooks.on("renderTokenHUD", (app, element) => handleReshapeHud(app, element, deps));
  Hooks.on("updateCombat", (combat, changes) => clearReshapeAtTurnEnd(combat, changes, deps));
}
