import { soundPreviewEntries, getSoundOverrides } from "../dungeon-sound.mjs";
import { playSound } from "../audio.mjs";
import { SLOT_DEFAULTS, SHORTLIST, MAX_POOL_SIZE, isAllowedSoundPath, validateOverrides } from "../sound-slots.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Candidate files listed per shortlisted folder (#2120). */
const MAX_CANDIDATES_PER_FOLDER = 60;

/** Lists a folder's file and sub-folder paths (names only; no file is ever opened). */
async function defaultBrowse(folder) {
  const picker = foundry.applications.apps.FilePicker.implementation;
  const res = await picker.browse("data", folder);
  return { files: res?.files ?? [], dirs: res?.dirs ?? [] };
}
let browseFn = defaultBrowse;
/** Test seam: inject `browse(folder) -> { files, dirs }`; `null` restores the real one. */
export function setBrowseForTests(fn) {
  browseFn = fn ?? defaultBrowse;
}

const fileName = (p) => {
  const last = p.split("/").pop() ?? p;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};
const isGM = () => !!globalThis.game?.user?.isGM;

/** GM-facing settings-menu form (#600) listing every dungeon-crawl sound
 * effect with a play button, so a GM can audition them without triggering
 * the real game event each one is tied to. #2120: each slot also lists the
 * candidate files browsed from the installed packs' shortlisted folders,
 * and the GM can choose one file, build a random pool, or reset (stored in
 * the world setting `soundOverrides`). Mirrors DungeonApp's own
 * ApplicationV2/HandlebarsApplicationMixin shape (scripts/ui/dungeon-app.mjs)
 * -- the established pattern for this module's custom UI. */
export class SoundPreviewApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "pf2edc-sound-preview-app",
    tag: "section",
    window: { title: "PF2EDC.SoundPreview.Title", icon: "fa-solid fa-volume-high", resizable: true },
    position: { width: 560, height: 640 },
    actions: {
      play: SoundPreviewApp.#onPlay,
      useThis: SoundPreviewApp.#onUseThis,
      addToPool: SoundPreviewApp.#onAddToPool,
      removeFromPool: SoundPreviewApp.#onRemoveFromPool,
      resetSlot: SoundPreviewApp.#onResetSlot,
      clearAll: SoundPreviewApp.#onClearAll,
    },
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/sound-preview.hbs` },
  };

  /** folder -> { files: [path], failed } for this window's lifetime (browsing ~60 folders on every render is slow). */
  #browsed = new Map();

  async #browseFolder(folder) {
    if (this.#browsed.has(folder)) return this.#browsed.get(folder);
    let result;
    try {
      let { files, dirs } = await browseFn(folder);
      files = files.filter(isAllowedSoundPath);
      if (!files.length) {
        // One level down for a folder that only holds sub-folders (names only, still no file opened).
        for (const dir of dirs.slice(0, 10)) {
          try {
            files.push(...(await browseFn(dir)).files.filter(isAllowedSoundPath));
          } catch {
            /* a sub-folder that cannot be listed is skipped */
          }
        }
      }
      result = { files: files.slice(0, MAX_CANDIDATES_PER_FOLDER), failed: false };
    } catch {
      result = { files: [], failed: true };
    }
    this.#browsed.set(folder, result);
    return result;
  }

  async _prepareContext() {
    const overrides = getSoundOverrides();
    const sounds = await Promise.all(
      soundPreviewEntries().map(async (entry) => {
        const folders = SHORTLIST[entry.key] ?? [];
        const browsed = await Promise.all(folders.map((f) => this.#browseFolder(f)));
        const candidates = browsed.flatMap((b) => b.files).map((path) => ({ path, name: fileName(path) }));
        const defaults = SLOT_DEFAULTS[entry.key] ?? [entry.path];
        const pool = overrides[entry.key] ?? defaults;
        return {
          ...entry,
          defaults,
          pool,
          poolRows: pool.map((path) => ({ path, name: fileName(path) })),
          overridden: !!overrides[entry.key],
          candidates,
          packMissing: folders.length > 0 && browsed.every((b) => b.failed),
        };
      }),
    );
    return { sounds, isGM: isGM() };
  }

  /** #600: broadcast:false so auditioning a sound as GM doesn't also play
   * it for every connected player -- playSound's own default is
   * broadcast:true, meant for real in-play triggers, not previewing. */
  static #onPlay(event, target) {
    const path = target?.dataset?.soundPath;
    if (!path) return;
    playSound(path, { broadcast: false });
  }

  /** Validates, stores and re-renders; a non-GM or an unknown slot/disallowed path changes nothing. */
  async #change(target, { needsPath }, mutate) {
    if (!isGM()) return;
    const slot = target?.dataset?.slot;
    const path = target?.dataset?.soundPath;
    if (slot !== undefined && !(slot in SLOT_DEFAULTS)) return;
    if (needsPath && !isAllowedSoundPath(path)) return;
    const next = mutate({ ...getSoundOverrides() }, slot, path);
    if (!next) return;
    await game.settings.set(MODULE_ID, "soundOverrides", validateOverrides(next).overrides);
    this.render?.();
  }

  static async #onUseThis(event, target) {
    await this.#change(target, { needsPath: true }, (o, slot, path) => ({ ...o, [slot]: [path] }));
  }

  static async #onAddToPool(event, target) {
    await this.#change(target, { needsPath: true }, (o, slot, path) => {
      const pool = o[slot] ?? [];
      if (pool.includes(path) || pool.length >= MAX_POOL_SIZE) return null;
      return { ...o, [slot]: [...pool, path] };
    });
  }

  static async #onRemoveFromPool(event, target) {
    await this.#change(target, { needsPath: false }, (o, slot, path) => {
      const pool = (o[slot] ?? []).filter((p) => p !== path);
      if (pool.length) o[slot] = pool;
      else delete o[slot];
      return o;
    });
  }

  static async #onResetSlot(event, target) {
    await this.#change(target, { needsPath: false }, (o, slot) => {
      delete o[slot];
      return o;
    });
  }

  static async #onClearAll(event, target) {
    await this.#change(target, { needsPath: false }, () => ({}));
  }
}
