/**
 * #4281: the Foundry glue for ambient sound. The module manages ONE world playlist, "Dungeon Crawl Ambience" (flag
 * `flags["pf2e-dungeon-crawl"].ambient = true`; a playlist without the flag is never touched), holding the run's `bed` and
 * `encounter` sounds, both looping (`repeat`). The bed plays for the run; the layer plays while a module combat runs in the
 * run's scene. Only the ACTIVE GM client manages the playlist (a playlist is a world document every client hears).
 *
 * Foundry 14 facts used (API docs, v14.371): `PlaylistSound` fields `name path channel playing repeat volume fade`;
 * `CONST.AUDIO_CHANNELS` is `environment | interface | music` (there is NO "ambient" channel, so the playlist and its sounds use
 * "environment"); `CONST.PLAYLIST_MODES.SIMULTANEOUS` is 2; `Playlist#playSound/stopSound/stopAll` each return a Promise. The docs
 * do not state `fade`'s unit (Foundry's own sheet takes milliseconds) nor that a stop fades out, so a stop is immediate.
 *
 * A leaf over ambient-sound.mjs and sound-pack-maps.mjs: every Foundry collaborator and the combat predicates (`isActiveGm`,
 * `isModuleCombat`, `isRealPlayScene`, `isScratchScene`) are injected, so no combat module is imported (#2388) and nothing reads
 * `game` at load. Every function never throws: a failure logs one `#4281` warning and the run carries on silent.
 */
import { DEFAULT_AMBIENT_VOLUME, clampVolume, pickAmbient, planAmbient, ambientTriggerFor } from "./ambient-sound.mjs";
import { ambientMapFor, collectFiles } from "./sound-pack-maps.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #4281:`;
export const AMBIENT_PLAYLIST_NAME = "Dungeon Crawl Ambience";
export const AMBIENT_CHANNEL = "environment";
const RUNS_SETTING = `${MODULE_ID}.dungeonRuns`;

const flagsOf = (doc) => doc?.flags?.[MODULE_ID] ?? {};
const soundsOf = (playlist) => Array.from(playlist?.sounds?.contents ?? playlist?.sounds ?? []);
const bedOf = (playlist) => soundsOf(playlist).find((s) => flagsOf(s).ambientKey === "bed");
const layerOf = (playlist) => soundsOf(playlist).find((s) => flagsOf(s).ambientKey === "encounter");

/** The run's ambient settings: an older run without `state.ambient` reads as enabled at the default volume. */
export function ambientSettingsOf(state) {
  const a = state?.ambient;
  return { enabled: a?.enabled !== false, volume: clampVolume(a?.volume) };
}

function world(deps) {
  const g = deps.game ?? globalThis.game;
  return {
    game: g,
    playlists: () => Array.from(g?.playlists?.contents ?? g?.playlists ?? []),
    runs: () => deps.runs?.() ?? g?.settings?.get?.(MODULE_ID, "dungeonRuns") ?? {},
  };
}

/** The managed playlist (the first flagged one), or null. */
export function managedPlaylist(deps = {}) {
  return world(deps).playlists().find((p) => flagsOf(p).ambient === true) ?? null;
}

const warn = (deps, err, what) => {
  try {
    (deps.log ?? console).warn(`${TAG} ${what} failed (${err?.message ?? err})`);
  } catch {
    /* a failing logger never breaks play */
  }
};

/** True only on the active GM client, and only when the scene is real play (a scratch scene plays nothing). */
function mayManage(scene, deps) {
  if (!scene || !deps.isActiveGm?.()) return false;
  if (deps.isScratchScene?.(scene)) return false;
  return deps.isRealPlayScene ? !!deps.isRealPlayScene(scene) : true;
}

async function browseFolders(folders, deps) {
  const files = {};
  for (const folder of folders) {
    try {
      files[folder] = await collectFiles(folder, deps.browse);
    } catch (err) {
      warn(deps, err, `listing ${folder}`);
      files[folder] = [];
    }
  }
  return files;
}

async function ensurePlaylist(deps, sceneId) {
  let playlist = managedPlaylist(deps);
  if (playlist) return playlist;
  const Pl = deps.Playlist ?? globalThis.Playlist;
  const mode = deps.simultaneousMode ?? globalThis.CONST?.PLAYLIST_MODES?.SIMULTANEOUS ?? 2;
  playlist = await Pl.create({
    name: AMBIENT_PLAYLIST_NAME,
    mode,
    channel: AMBIENT_CHANNEL,
    flags: { [MODULE_ID]: { ambient: true, runScene: sceneId } },
  });
  return playlist;
}

/**
 * Run start (or the run's scene becoming the active one): creates the managed playlist lazily, adds the bed and the layer
 * for the run's seed and environment (each once: a reload adds no duplicate) and plays the bed. Plays nothing and creates no playlist for a
 * scratch scene, a non-GM client, a run with ambient off, or a world with no mapped library folder for the environment.
 */
export async function startAmbient(scene, state, deps = {}) {
  try {
    if (!mayManage(scene, deps) || !state) return false;
    const { enabled, volume } = ambientSettingsOf(state);
    if (!enabled) return await stopAmbient(deps);
    const env = typeof state.environment === "string" ? state.environment : "";
    const bedFolders = env ? ambientMapFor(env) : [];
    const layerFolders = ambientMapFor("encounter");
    if (!bedFolders.length && !layerFolders.length) return false;
    const map = { [env || "bed"]: bedFolders, encounter: layerFolders };
    const files = await browseFolders([...new Set([...bedFolders, ...layerFolders])], deps);
    const picked = pickAmbient(map, env, state.seed ?? scene.id, files);
    const plan = planAmbient({ ...picked, volume, enabled });
    if (!plan.sounds.length) return false;
    const playlist = await ensurePlaylist(deps, scene.id);
    for (const s of plan.sounds) {
      const have = soundsOf(playlist).find((x) => flagsOf(x).ambientKey === s.key);
      if (have) continue;
      await playlist.createEmbeddedDocuments("PlaylistSound", [
        { name: s.key, path: s.path, channel: AMBIENT_CHANNEL, repeat: s.repeat, volume: s.volume, fade: s.fade, flags: { [MODULE_ID]: { ambientKey: s.key } } },
      ]);
    }
    const bed = bedOf(playlist);
    const trigger = ambientTriggerFor("runStart");
    if (trigger === "startBed" && bed && !bed.playing) await playlist.playSound(bed);
    return true;
  } catch (err) {
    warn(deps, err, "starting the bed");
    return false;
  }
}

/**
 * A module combat began (`started`) or ended in the run's scene: the layer fades in over the bed, or stops (the bed carries on).
 * A second end for the same combat, or an end while another module combat still runs in the scene, stops nothing.
 */
export async function combatAmbient(combat, started, deps = {}) {
  try {
    if (!combat || !deps.isActiveGm?.() || !deps.isModuleCombat?.(combat)) return false;
    const playlist = managedPlaylist(deps);
    if (!playlist) return false;
    const sceneId = combat.scene?.id ?? combat.sceneId ?? null;
    if (!sceneId || flagsOf(playlist).runScene !== sceneId) return false;
    const layer = layerOf(playlist);
    if (!layer) return false;
    if (started) {
      if (!ambientSettingsOf(world(deps).runs()[sceneId]).enabled) return false;
      if (ambientTriggerFor("combatStart") === "startLayer" && !layer.playing) await playlist.playSound(layer);
      return true;
    }
    const others = Array.from(world(deps).game?.combats?.contents ?? world(deps).game?.combats ?? []).filter(
      (c) => c !== combat && c.id !== combat.id && (c.scene?.id ?? c.sceneId) === sceneId && deps.isModuleCombat(c),
    );
    if (others.length) return false;
    if (ambientTriggerFor("combatEnd") === "stopLayer" && layer.playing) await playlist.stopSound(layer);
    return true;
  } catch (err) {
    warn(deps, err, "the combat layer");
    return false;
  }
}

/** The run ended, was abandoned, or the party left the scene: stops the managed playlist and removes it with its sounds. */
export async function stopAmbient(deps = {}) {
  try {
    if (!deps.isActiveGm?.()) return false;
    const playlist = managedPlaylist(deps);
    if (!playlist) return false;
    if (ambientTriggerFor("runEnd") === "stopAll") {
      if (playlist.playing || soundsOf(playlist).some((s) => s.playing)) await playlist.stopAll();
      await playlist.delete();
    }
    return true;
  } catch (err) {
    warn(deps, err, "stopping the ambience");
    return false;
  }
}

/** A run's ambient toggle or volume changed: enabled off stops it, on starts it, a new volume is written to the managed sounds. */
export async function applyAmbientSettings(scene, state, deps = {}) {
  try {
    if (!deps.isActiveGm?.() || !scene) return false;
    const { enabled, volume } = ambientSettingsOf(state);
    const playlist = managedPlaylist(deps);
    if (!enabled) return playlist ? await stopAmbient(deps) : false;
    if (!playlist) return await startAmbient(scene, state, deps);
    for (const s of soundsOf(playlist)) if (s.volume !== volume) await s.update({ volume });
    return true;
  } catch (err) {
    warn(deps, err, "applying the ambient settings");
    return false;
  }
}

/** The scene the GM's world shows as the dungeon scene right now (active, else viewed). */
const currentSceneOf = (deps) => {
  const g = world(deps).game;
  return g?.scenes?.active ?? g?.scenes?.viewed ?? null;
};

/**
 * `ready` (a reload or late join): the playlist's own `playing` state is the restore, so a live playlist whose run is still going
 * is left alone (no re-trigger, no duplicate sound); one whose run is gone or whose scene is no longer the current one is stopped;
 * none but a run in the current scene starts the bed.
 */
export async function restoreAmbient(deps = {}) {
  try {
    if (!deps.isActiveGm?.()) return false;
    const w = world(deps);
    const scene = currentSceneOf(deps);
    const state = scene ? w.runs()[scene.id] : null;
    const playlist = managedPlaylist(deps);
    const live = state && !state.completed;
    if (playlist) {
      if (!live || flagsOf(playlist).runScene !== scene.id) return await stopAmbient(deps);
      return await startAmbient(scene, state, deps); // adds nothing that is already there
    }
    return live ? await startAmbient(scene, state, deps) : false;
  } catch (err) {
    warn(deps, err, "restoring the ambience");
    return false;
  }
}

const parseRuns = (value) => {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) ?? {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? value : {};
};

/** Reacts to a change of the `dungeonRuns` setting by diffing the last seen map against the new one. */
export async function runsChanged(prev, next, deps = {}) {
  try {
    const current = currentSceneOf(deps);
    for (const [sceneId, state] of Object.entries(next)) {
      const before = prev[sceneId];
      const over = !!state?.completed;
      if (over) {
        if (before && !before.completed) await endRunAmbient(sceneId, deps);
        continue;
      }
      if (current?.id !== sceneId) continue;
      if (!before || before.completed) await startAmbient(current, state, deps);
      else if (JSON.stringify(ambientSettingsOf(before)) !== JSON.stringify(ambientSettingsOf(state))) await applyAmbientSettings(current, state, deps);
    }
    for (const sceneId of Object.keys(prev)) if (!(sceneId in next)) await endRunAmbient(sceneId, deps);
  } catch (err) {
    warn(deps, err, "reading the run change");
  }
}

async function endRunAmbient(sceneId, deps) {
  const playlist = managedPlaylist(deps);
  if (playlist && flagsOf(playlist).runScene === sceneId) await stopAmbient(deps);
}

/**
 * Registers the hooks (call once, from a `safeRegister` in module.mjs; nothing touches `game` here): `ready`, `createCombat` and
 * `deleteCombat`, `createSetting`/`updateSetting`/`deleteSetting` for the run map and `updateScene` for the party entering or
 * leaving the dungeon scene.
 */
export function registerAmbientHooks(hooks = globalThis.Hooks, deps = {}) {
  let lastRuns = {};
  const readRuns = () => parseRuns(world(deps).runs());
  hooks.once("ready", async () => {
    lastRuns = readRuns();
    await restoreAmbient(deps);
  });
  hooks.on("createCombat", (combat) => combatAmbient(combat, true, deps));
  hooks.on("deleteCombat", (combat) => combatAmbient(combat, false, deps));
  const onSetting = async (setting) => {
    if (setting?.key !== RUNS_SETTING) return;
    const next = parseRuns(setting.value);
    const prev = lastRuns;
    lastRuns = next;
    await runsChanged(prev, next, deps);
  };
  hooks.on("createSetting", onSetting);
  hooks.on("updateSetting", onSetting);
  hooks.on("deleteSetting", (setting) => (setting?.key === RUNS_SETTING ? onSetting({ key: RUNS_SETTING, value: {} }) : undefined));
  hooks.on("updateScene", async (scene, changes) => {
    try {
      if (changes?.active === undefined || !deps.isActiveGm?.()) return;
      const playlist = managedPlaylist(deps);
      if (changes.active === false) {
        if (playlist && flagsOf(playlist).runScene === scene.id) await stopAmbient(deps);
        return;
      }
      const state = world(deps).runs()[scene.id];
      if (state && !state.completed) await startAmbient(scene, state, deps);
      else if (playlist) await stopAmbient(deps);
    } catch (err) {
      warn(deps, err, "following the active scene");
    }
  });
}

export { DEFAULT_AMBIENT_VOLUME };
