// #3922: layered sounds. A slot can carry up to MAX_LAYERS extra sound layers on top of its base pick (the override or default pool);
// each layer has its own pool (one existing file is picked at random), an offset and a volume. The setting is the world setting
// `soundLayers` ({ slot: [{ pool, offsetMs, volume }] }), written only through the Sound Preview window.
// A leaf: sound-slots.mjs and audio.mjs only (no combat core, #2388). playLayers never throws and never delays the base sound.
import { SLOT_DEFAULTS, MAX_POOL_SIZE, isAllowedSoundPath } from "./sound-slots.mjs";
import { playSound } from "./audio.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MAX_LAYERS = 4;
export const MAX_OFFSET_MS = 2000;
export const MIN_VOLUME = 0.1;
export const MAX_VOLUME = 1;
/** The same value as audio.mjs SOUND_VOLUME (a test pins them equal; audio.mjs is mocked in other suites, so it is not imported here). */
export const DEFAULT_LAYER_VOLUME = 0.7;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** One raw layer -> { layer, problems } (layer null when it cannot be kept). */
function validateLayer(slot, raw, i) {
  const where = `slot "${slot}" layer ${i + 1}`;
  const problems = [];
  if (!isObj(raw)) return { layer: null, problems: [`${where} is not an object; ignored`] };
  const list = Array.isArray(raw.pool) ? raw.pool : raw.pool == null ? [] : [raw.pool];
  if (list.length > MAX_POOL_SIZE) return { layer: null, problems: [`${where} pool has ${list.length} paths (max ${MAX_POOL_SIZE}); ignored`] };
  const pool = [];
  for (const p of list) {
    if (isAllowedSoundPath(p)) {
      if (!pool.includes(p)) pool.push(p);
    } else problems.push(`${where}: path ${JSON.stringify(p)} is not allowed; ignored`);
  }
  if (!pool.length) return { layer: null, problems: [...problems, `${where} has no usable path; ignored`] };
  const num = (v, name, lo, hi, dflt) => {
    if (v == null) return dflt;
    if (typeof v !== "number" || !Number.isFinite(v)) {
      problems.push(`${where}: ${name} ${JSON.stringify(v)} is not a number; using ${dflt}`);
      return dflt;
    }
    if (v < lo || v > hi) {
      problems.push(`${where}: ${name} ${v} is outside ${lo} to ${hi}; clamped`);
      return Math.min(hi, Math.max(lo, v));
    }
    return v;
  };
  return { layer: { pool, offsetMs: num(raw.offsetMs, "offset", 0, MAX_OFFSET_MS, 0), volume: num(raw.volume, "volume", MIN_VOLUME, MAX_VOLUME, DEFAULT_LAYER_VOLUME) }, problems };
}

/**
 * Raw setting value -> { layers: { slot: [{ pool, offsetMs, volume }] }, problems }. An unknown slot, a layer that is not an object or
 * has no usable path, and a fifth layer are dropped; an out-of-range offset or volume is clamped; each with a problem line.
 */
export function validateLayers(raw) {
  const layers = {};
  const problems = [];
  if (raw == null) return { layers, problems };
  if (!isObj(raw)) {
    problems.push("soundLayers is not an object; ignored");
    return { layers, problems };
  }
  for (const [slot, value] of Object.entries(raw)) {
    if (!(slot in SLOT_DEFAULTS)) {
      problems.push(`unknown sound slot "${slot}"; ignored`);
      continue;
    }
    const kept = [];
    (Array.isArray(value) ? value : [value]).forEach((rawLayer, i) => {
      const { layer, problems: p } = validateLayer(slot, rawLayer, i);
      problems.push(...p);
      if (!layer) return;
      if (kept.length >= MAX_LAYERS) problems.push(`slot "${slot}" has more than ${MAX_LAYERS} layers (at most ${MAX_LAYERS}); layer ${i + 1} ignored`);
      else kept.push(layer);
    });
    if (kept.length) layers[slot] = kept;
  }
  return { layers, problems };
}

/** The GM's validated layers (world setting `soundLayers`); `{}` on any error. */
export function getSoundLayers() {
  try {
    return validateLayers(game.settings.get(MODULE_ID, "soundLayers")).layers;
  } catch {
    return {};
  }
}

const timers = new Set();
/** Cancels every pending layer offset (a world or window teardown, and tests). */
export function clearLayerTimers({ clearTimeoutFn = clearTimeout } = {}) {
  for (const id of timers) clearTimeoutFn(id);
  timers.clear();
}

/**
 * Plays each layer once, after its offset: one of the layer pool's existing files at random, at the layer's volume and with the
 * base's `broadcast` rule. A layer with no existing file is silent (never replaced by a default). Never throws; resolves once every
 * layer has been scheduled or skipped (not after the offsets).
 */
export async function playLayers(slotKey, layers, { exists, rng = Math.random, play = playSound, broadcast = true, setTimeoutFn = setTimeout } = {}) {
  try {
    for (const layer of Array.isArray(layers) ? layers : []) {
      try {
        const present = [];
        for (const p of layer.pool ?? []) if (await exists(p)) present.push(p);
        if (!present.length) continue;
        const path = present[Math.min(present.length - 1, Math.floor(rng() * present.length))];
        const fire = () => {
          try {
            play(path, { volume: layer.volume, broadcast });
          } catch (e) {
            console.warn(`${MODULE_ID} | #3922: playing a layer of ${slotKey} failed`, e);
          }
        };
        if (layer.offsetMs > 0) {
          const id = setTimeoutFn(() => { timers.delete(id); fire(); }, layer.offsetMs);
          timers.add(id);
        } else fire();
      } catch (e) {
        console.warn(`${MODULE_ID} | #3922: a layer of ${slotKey} failed`, e);
      }
    }
  } catch (e) {
    console.warn(`${MODULE_ID} | #3922: layers of ${slotKey} failed`, e);
  }
}
