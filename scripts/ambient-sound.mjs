/**
 * #4281: ambient sound for dungeons and encounters. The PURE rules: the ambient map (an owner-editable file in the sound
 * library module, declared by `flags["pf2e-dungeon-crawl"].ambientMap`), the seeded pick of one file per run, the playlist plan and
 * the trigger table. Foundry collaborators (playlists, browsing) are arguments of `ambient-runtime.mjs`, never imported here.
 *
 * A leaf: imports only environments.mjs, prng.mjs and sound-slots.mjs (no combat module, #2388). Library FOLDER names only;
 * no third-party file name appears in this repository.
 */
import { ENVIRONMENTS } from "./environments.mjs";
import { splitmix32, seedFromString } from "./prng.mjs";
import { isAllowedSoundFolder } from "./sound-slots.mjs";

/** The keys a map may name: the 11 environments and the combat layer. */
export const AMBIENT_KEYS = Object.freeze([...ENVIRONMENTS, "encounter"]);

/** Default ambient volume, lower than the event sounds' `SOUND_VOLUME` (0.7); a loop sits under the fight. */
export const DEFAULT_AMBIENT_VOLUME = 0.4;

/** Foundry's `PlaylistSound#fade` is the fade-in length; the bed fades in slowly, the combat layer faster (ms). */
export const BED_FADE_MS = 3000;
export const LAYER_FADE_MS = 1500;

const SAFE_ID = /^[A-Za-z0-9._-]+$/;
const safeRelative = (p) =>
  typeof p === "string" && p.length > 0 && !p.startsWith("/") && !p.startsWith("modules/") && !p.includes(":") && !p.includes("//") && !p.includes("\\") && !p.split("/").includes("..");
const hasExtension = (p) => /\.[A-Za-z0-9]{1,5}$/.test(p.split("/").pop() ?? "");

/**
 * Raw `{ version: 1, ambient: { <environment|"encounter">: folder | [folder] } }` -> `{ map: { key: [full game folder] }, problems, fatal }`.
 * Pure. A wrong version, a non-object or an unsafe module id is fatal; an unknown key, a non-folder, a path outside the module
 * and a disallowed prefix are dropped with one problem line apiece. Folders are relative to the module, like the sound map's.
 */
export function validateAmbientMap(raw, moduleId) {
  const map = {};
  const problems = [];
  const fatal = (msg) => ({ map: {}, problems: [...problems, msg], fatal: true });
  if (typeof moduleId !== "string" || !SAFE_ID.test(moduleId) || moduleId === "." || moduleId === "..") return fatal("the module id is not safe; map ignored");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fatal("the ambient map is not an object; ignored");
  if (raw.version !== 1) return fatal(`the ambient map version ${JSON.stringify(raw.version)} is not supported; ignored`);
  if (!raw.ambient || typeof raw.ambient !== "object" || Array.isArray(raw.ambient)) return fatal("the ambient map has no ambient object; ignored");
  for (const [key, value] of Object.entries(raw.ambient)) {
    if (!AMBIENT_KEYS.includes(key)) {
      problems.push(`unknown ambient key "${key}"; ignored`);
      continue;
    }
    const list = typeof value === "string" ? [value] : value;
    if (!Array.isArray(list)) {
      problems.push(`ambient key "${key}" is not a folder or a list of folders; ignored`);
      continue;
    }
    const kept = [];
    for (const entry of list) {
      const full = safeRelative(entry) && !hasExtension(entry) ? `modules/${moduleId}/${entry}` : null;
      if (!full || !isAllowedSoundFolder(full)) {
        problems.push(`ambient key "${key}": entry ${JSON.stringify(entry)} is not an allowed folder inside the module; dropped`);
        continue;
      }
      if (!kept.includes(full)) kept.push(full);
    }
    if (kept.length) map[key] = kept;
  }
  return { map, problems, fatal: false };
}

/** The file for `key` from its mapped folders' contents, chosen by the run's seed so a run keeps its sound; null when none. */
function pickFor(map, key, seed, files) {
  const folders = Array.isArray(map?.[key]) ? map[key] : [];
  const pool = [];
  for (const folder of folders) {
    for (const p of Array.isArray(files?.[folder]) ? files[folder] : []) if (typeof p === "string" && !pool.includes(p)) pool.push(p);
  }
  if (!pool.length) return null;
  const rand = splitmix32(seedFromString(`${seed}:ambient:${key}`));
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
}

/**
 * `{ bed, encounter }` (game paths or null). `files` is `{ [folder]: [path] }`, each mapped folder's browsed contents. The bed
 * comes from the run's environment key, the layer from `encounter`; an unmapped key or an empty folder gives null. Never throws.
 */
export function pickAmbient(map, environment, seed, files) {
  const env = typeof environment === "string" ? environment : "";
  return {
    bed: env && env !== "encounter" ? pickFor(map, env, seed, files) : null,
    encounter: pickFor(map, "encounter", seed, files),
  };
}

/** A volume 0-1; anything that is not a finite number reads as the default. */
export function clampVolume(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return DEFAULT_AMBIENT_VOLUME;
  return Math.min(1, Math.max(0, v));
}

/** The looping playlist sounds for a run: `{ sounds: [{ key, path, repeat: true, volume, fade }] }`; none when disabled. */
export function planAmbient({ bed, encounter, volume, enabled } = {}) {
  if (enabled === false || !enabled) return { sounds: [] };
  const vol = clampVolume(volume);
  const sounds = [];
  if (typeof bed === "string" && bed) sounds.push({ key: "bed", path: bed, repeat: true, volume: vol, fade: BED_FADE_MS });
  if (typeof encounter === "string" && encounter) sounds.push({ key: "encounter", path: encounter, repeat: true, volume: vol, fade: LAYER_FADE_MS });
  return { sounds };
}

const TRIGGERS = Object.freeze({
  runStart: "startBed",
  combatStart: "startLayer",
  combatEnd: "stopLayer",
  runEnd: "stopAll",
  sceneLeft: "stopAll",
});

/** The action for an event (`runStart`, `combatStart`, `combatEnd`, `runEnd`, `sceneLeft`); null for anything else. */
export function ambientTriggerFor(event) {
  return typeof event === "string" && Object.hasOwn(TRIGGERS, event) ? TRIGGERS[event] : null;
}

/**
 * The dungeon panel's Ambient control (#4281): null for a non-GM (no control at all); otherwise `{ available, enabled, volume, percent, reasonKey }`.
 * An older run without `state.ambient` reads as enabled at the default volume; `available` false (no sound library) carries the lang key of the reason.
 */
export function ambientPanelModel({ isGM, available, state } = {}) {
  if (isGM !== true) return null;
  const volume = clampVolume(state?.ambient?.volume);
  return {
    available: available === true,
    enabled: state?.ambient?.enabled !== false,
    volume,
    percent: Math.round(volume * 100),
    reasonKey: available === true ? null : "PF2EDC.Dungeon.Ambient.NoLibrary",
  };
}
