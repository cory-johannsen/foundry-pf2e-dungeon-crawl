/**
 * #2235: a sound when a condition is first applied to an actor with a token on the viewed scene.
 * One slot per pf2e condition (`condition.<slug>`, sound-slots.mjs), unassigned and silent by default.
 * The `createItem` listener is registered in module.mjs; this file holds the pure decision and the handler.
 *
 * Plays on the active GM client only (`playSound` broadcasts, so everyone hears it once), on first creation
 * only (a value change is an update, a removal fires deleteItem), never before `game.ready` (world load),
 * and at most once per condition per DEDUPE_MS (an area spell lands one condition on many tokens).
 */
import { CONDITION_SLUGS, conditionSlotKey } from "./sound-slots.mjs";
import { playConditionSound } from "./dungeon-sound.mjs";

const MODULE_LOG = "pf2e-dungeon-crawl | condition sound";
/** One sound per condition within this window (ms). */
export const DEDUPE_MS = 500;

const SLUGS = new Set(CONDITION_SLUGS);
/** pf2e `sluggify` (default mode) for a name: the live `item.slug` is null on a compendium-shaped item. */
const sluggify = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** module-level dedupe state: slot key -> time (ms) of the last sound. */
const lastPlayed = new Map();
/** Test seam. */
export function resetConditionSoundDedupe() {
  lastPlayed.clear();
}

/** The slot key for a condition item (type `condition` with a known slug), else null. */
export function conditionSlotFor(item) {
  if (item?.type !== "condition") return null;
  const slug = item.slug ?? item.system?.slug ?? sluggify(item.name);
  return SLUGS.has(slug) ? conditionSlotKey(slug) : null;
}

const sceneIdOf = (t) => t?.scene?.id ?? t?.parent?.id ?? t?.document?.parent?.id ?? null;

/** Whether the actor has a token on the scene: getActiveTokens() (an Array of Tokens or TokenDocuments), or an unlinked token's own actor.token. */
function hasTokenOnScene(actor, sceneId) {
  if (!actor || !sceneId) return false;
  if (actor.token && sceneIdOf(actor.token) === sceneId) return true;
  let tokens = [];
  try {
    tokens = Array.from(actor.getActiveTokens?.(false, true) ?? []);
  } catch {
    /* no tokens known */
  }
  return tokens.some((t) => sceneIdOf(t) === sceneId);
}

/** Pure: should this created item play its condition sound now. `last` maps slot key -> last play time. */
export function shouldPlayConditionSound({ item, isActiveGM, ready, viewedSceneId, now, last = lastPlayed }) {
  if (!isActiveGM || !ready) return false;
  const slot = conditionSlotFor(item);
  if (!slot) return false;
  if (!hasTokenOnScene(item.parent, viewedSceneId)) return false;
  const prev = last.get(slot);
  return !(prev !== undefined && now - prev < DEDUPE_MS);
}

/** The `createItem` handler. Never throws; a failing sound is logged and never blocks the condition. */
export function handleConditionCreatedSound(item, deps = {}) {
  const log = deps.log ?? ((m, e) => console.warn(m, e));
  try {
    const isActiveGM = deps.isActiveGM ?? globalThis.game?.users?.activeGM?.isSelf === true;
    const ready = deps.ready ?? globalThis.game?.ready === true;
    const viewedSceneId = deps.viewedSceneId ?? globalThis.game?.scenes?.viewed?.id;
    const now = deps.now ?? globalThis.performance?.now?.() ?? Date.now();
    if (!shouldPlayConditionSound({ item, isActiveGM, ready, viewedSceneId, now })) return;
    const slot = conditionSlotFor(item);
    lastPlayed.set(slot, now);
    const play = deps.play ?? playConditionSound;
    const r = play(slot);
    if (r && typeof r.then === "function") r.catch((e) => log(`${MODULE_LOG} | #2235: playing ${slot} failed`, e));
  } catch (e) {
    try {
      log(`${MODULE_LOG} | #2235: handling a created condition failed`, e);
    } catch {
      /* logging must not throw either */
    }
  }
}
