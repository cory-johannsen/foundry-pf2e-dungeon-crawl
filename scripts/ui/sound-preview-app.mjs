import { soundPreviewEntries, getSoundOverrides } from "../dungeon-sound.mjs";
import { playSound } from "../audio.mjs";
import { fillDurations, clearDurationCache } from "../sound-duration.mjs"; // #3857
import { buildLibrary, filterLibrary, slotPickerGroups, LIBRARY_DEFAULTS } from "./sound-library.mjs"; // #3920
import { REAL_TABLES } from "../sound-marks.mjs"; // #3920
import { getSoundTags, validateTags, tagsOfPath, taggedFilesForSlot, SOUND_TAGS_SETTING } from "../sound-tags.mjs";
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, SHORTLIST, MAX_POOL_SIZE, MAX_CANDIDATES_PER_FOLDER, MAX_BROWSE_DEPTH, isAllowedSoundPath, shortlistFileMatches, validateOverrides } from "../sound-slots.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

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

/**
 * Allowed audio file paths in `folder` and, while it holds none directly,
 * its sub-folders down to MAX_BROWSE_DEPTH (names only; no file is opened).
 * The first listing failing throws; a failing sub-folder is skipped.
 */
async function collectFiles(folder, depth = 0) {
  const { files, dirs } = await browseFn(folder);
  const own = files.filter(isAllowedSoundPath);
  if (own.length || depth >= MAX_BROWSE_DEPTH) return own.slice(0, MAX_CANDIDATES_PER_FOLDER);
  const out = [];
  for (const dir of dirs) {
    if (out.length >= MAX_CANDIDATES_PER_FOLDER) break;
    try {
      out.push(...(await collectFiles(dir, depth + 1)));
    } catch {
      /* a sub-folder that cannot be listed is skipped */
    }
  }
  return out.slice(0, MAX_CANDIDATES_PER_FOLDER);
}

/** Default file picker: a hidden <input type="file"> (the module never reads a local path); resolves the File or null. */
function defaultPickFile() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.display = "none";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    document.body.append(input);
    input.addEventListener("change", () => input.remove(), { once: true });
    input.addEventListener("cancel", () => input.remove(), { once: true });
    input.click();
  });
}
let pickFileFn = defaultPickFile;
/** Test seam: inject `pick() -> { text() } | null`; `null` restores the real one. */
export function setPickFileForTests(fn) {
  pickFileFn = fn ?? defaultPickFile;
}

const decoded = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
const i18n = (key, data) => (data ? globalThis.game?.i18n?.format?.(key, data) : globalThis.game?.i18n?.localize?.(key)) ?? key;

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
      importTags: SoundPreviewApp.#onImportTags,
      exportOverrides: SoundPreviewApp.#onExportOverrides,
      toggleTaggedOnly: SoundPreviewApp.#onToggleTaggedOnly,
      showTab: SoundPreviewApp.#onShowTab,
      toggleFolder: SoundPreviewApp.#onToggleFolder,
      assignUse: SoundPreviewApp.#onAssignUse,
      assignAdd: SoundPreviewApp.#onAssignAdd,
    },
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/sound-preview.hbs` },
  };

  /** Slots whose candidate list is filtered to files tagged for them (#2474; window state only). */
  #taggedOnly = new Set();

  /** folder -> { files: [path], failed } for this window's lifetime (browsing ~60 folders on every render is slow). */
  #browsed = new Map();

  /** #3920: the Library tab. Nothing is browsed until it first opens; the list is cached for the window's lifetime. */
  #tab = "slots";
  #library = null; // the unfiltered { packs, failed } once built
  #libraryLoading = false;
  #libraryProgress = null;
  #openFolders = new Set();
  #query = "";
  #tag = "";
  #unassignedOnly = false;
  #refocus = null;

  async #startLibrary() {
    if (this.#library || this.#libraryLoading) return;
    this.#libraryLoading = true;
    this.#libraryProgress = { folders: 0, files: 0 };
    try {
      this.#library = await buildLibrary({
        ...LIBRARY_DEFAULTS,
        browse: (folder) => browseFn(folder),
        roots: ALLOWED_PREFIXES.map((p) => p.replace(/\/$/, "")),
        onProgress: (p) => {
          this.#libraryProgress = p;
          const el = this.element?.querySelector?.('[data-role="library-progress"]');
          if (el) el.textContent = `${p.files}`;
        },
      });
    } catch (err) {
      console.warn(`${MODULE_ID} | #3920: the sound library scan failed`, err);
      this.#library = { packs: [], failed: ALLOWED_PREFIXES.map((p) => p.replace(/\/$/, "")) };
    }
    this.#libraryLoading = false;
    this.render?.();
  }

  #libraryContext(sounds) {
    const loading = this.#libraryLoading || !this.#library;
    const tags = getSoundTags();
    const tagOptions = [...new Set(Object.values(tags ?? {}).flatMap((files) => Object.values(files).flat()))].sort().map((value) => ({ value, selected: value === this.#tag }));
    const view = loading
      ? { packs: [], failed: [] }
      : filterLibrary(this.#library, { query: this.#query, tag: this.#tag, unassignedOnly: this.#unassignedOnly, tags, overrides: getSoundOverrides(), tables: REAL_TABLES, openFolders: this.#openFolders });
    return {
      ...view,
      loading,
      progressText: this.#libraryProgress ? `${this.#libraryProgress.files}` : "",
      query: this.#query,
      tag: this.#tag,
      unassignedOnly: this.#unassignedOnly,
      tagOptions,
      canAssign: isGM(),
      slotGroups: isGM() ? slotPickerGroups(sounds).map((g) => ({ ...g, groupKey: `PF2EDC.SoundLibrary.Group.${g.group}` })) : [],
    };
  }

  async _preFirstRender(context, options) {
    await super._preFirstRender?.(context, options);
    try {
      await foundry.applications.handlebars.loadTemplates([
        `modules/${MODULE_ID}/templates/sound-library.hbs`,
        `modules/${MODULE_ID}/templates/partials/sound-sample-row.hbs`,
      ]);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3920: the sound library templates did not load`, err);
    }
  }

  async #browseFolder(folder) {
    if (this.#browsed.has(folder)) return this.#browsed.get(folder);
    let result;
    try {
      const files = await collectFiles(folder);
      result = { files: files.slice(0, MAX_CANDIDATES_PER_FOLDER), failed: files.length === 0 };
    } catch {
      result = { files: [], failed: true };
    }
    this.#browsed.set(folder, result);
    return result;
  }

  async _prepareContext() {
    const overrides = getSoundOverrides();
    const soundTags = getSoundTags();
    const sounds = await Promise.all(
      soundPreviewEntries().map(async (entry) => {
        const folders = SHORTLIST[entry.key] ?? [];
        const browsed = await Promise.all(folders.map((f) => this.#browseFolder(f)));
        // #2326/#2238: bundle files are listed only when their name fits the slot (PSFX candidates pass unfiltered).
        const listed = browsed.flatMap((b) => b.files).filter((p) => shortlistFileMatches(entry.key, p));
        // #2474: files tagged with this slot's key join the list after that filter (it must not drop them), once each (decoded compare).
        const seen = new Set(listed.map(decoded));
        const extra = taggedFilesForSlot(soundTags, entry.key).filter((p) => !seen.has(p));
        const all = [...listed, ...extra].map((path) => {
          const tags = tagsOfPath(soundTags, path);
          return { path, name: fileName(path), tags, tagged: tags.includes(entry.key) };
        });
        const taggedOnly = this.#taggedOnly.has(entry.key);
        const candidates = taggedOnly ? all.filter((c) => c.tagged) : all;
        const defaults = SLOT_DEFAULTS[entry.key] ?? [entry.path];
        const pool = overrides[entry.key] ?? defaults;
        return {
          ...entry,
          defaults,
          pool,
          poolRows: pool.map((path) => ({ path, name: fileName(path) })),
          overridden: !!overrides[entry.key],
          candidates,
          totalCandidates: all.length,
          taggedOnly,
          packMissing: folders.length > 0 && browsed.every((b) => b.failed),
        };
      }),
    );
    // #2235: the condition slots get their own group; the template renders each group's rows.
    const groups = [
      { label: "", rows: sounds.filter((r) => r.group !== "conditions") },
      { label: globalThis.game?.i18n?.localize?.("PF2EDC.SoundPreview.ConditionsGroup") ?? "Conditions", rows: sounds.filter((r) => r.group === "conditions") },
    ];
    const showLibrary = this.#tab === "library";
    if (showLibrary) this.#startLibrary();
    return {
      sounds,
      groups,
      isGM: isGM(),
      showLibrary,
      tabs: [
        { id: "slots", labelKey: "PF2EDC.SoundLibrary.TabSlots", active: !showLibrary },
        { id: "library", labelKey: "PF2EDC.SoundLibrary.TabLibrary", active: showLibrary },
      ],
      ...(showLibrary ? { library: this.#libraryContext(sounds) } : {}),
    };
  }

  /**
   * #3857: lengths are filled in after the render, never awaited by _prepareContext: the pool rows at once,
   * a candidate list when its <details> opens (it may hold hundreds of files). A cached length makes a re-render cheap.
   */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const root = this.element;
    if (!root?.querySelectorAll) return;
    fillDurations(root, { selector: ".pf2edc-sound-preview__pool .pf2edc-sound-preview__duration[data-sound-path]" }).catch(() => {});
    fillDurations(root, { selector: ".pf2edc-sound-library .pf2edc-sound-preview__duration[data-sound-path]" }).catch(() => {});
    this.#wireLibraryControls(root);
    for (const details of root.querySelectorAll("details.pf2edc-sound-preview__candidates")) {
      const fill = () => { if (details.open) fillDurations(details).catch(() => {}); };
      details.addEventListener("toggle", fill);
      fill();
    }
  }

  /** #3920: the search box, the tag select and the unassigned box re-render the window; the search keeps its focus and caret. */
  #wireLibraryControls(root) {
    const q = root.querySelector?.('[data-role="library-query"]');
    if (!q) return;
    if (this.#refocus === "query") {
      q.focus?.();
      q.setSelectionRange?.(q.value.length, q.value.length);
      this.#refocus = null;
    }
    let timer = null;
    q.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        this.#query = q.value;
        this.#refocus = "query";
        this.render?.();
      }, 200);
    });
    root.querySelector('[data-role="library-tag"]')?.addEventListener("change", (e) => {
      this.#tag = e.target.value;
      this.render?.();
    });
    root.querySelector('[data-role="library-unassigned"]')?.addEventListener("change", (e) => {
      this.#unassignedOnly = !!e.target.checked;
      this.render?.();
    });
  }

  static async #onShowTab(event, target) {
    const tab = target?.dataset?.tab === "library" ? "library" : "slots";
    this.#tab = tab;
    this.render?.();
  }

  static async #onToggleFolder(event, target) {
    const folder = target?.dataset?.folder;
    if (!folder) return;
    if (!this.#openFolders.delete(folder)) this.#openFolders.add(folder);
    this.render?.();
  }

  /** #3920: the row's slot picker + the EXISTING use-this / add-to-pool handlers, so GM-only, the allow-list, validateOverrides and the pool cap apply unchanged. */
  static async #assign(handler, event, target) {
    const slot = target?.closest?.("li")?.querySelector?.('[data-role="library-slot"]')?.value;
    if (!slot) {
      globalThis.ui?.notifications?.warn?.(i18n("PF2EDC.SoundLibrary.PickSlotFirst"));
      return;
    }
    await handler.call(this, event, { dataset: { slot, soundPath: target?.dataset?.soundPath } });
  }

  static async #onAssignUse(event, target) {
    await SoundPreviewApp.#assign.call(this, SoundPreviewApp.#onUseThis, event, target);
  }

  static async #onAssignAdd(event, target) {
    await SoundPreviewApp.#assign.call(this, SoundPreviewApp.#onAddToPool, event, target);
  }

  async _onClose(options) {
    clearDurationCache();
    return super._onClose?.(options);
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

  /** #2474: GM-only. Reads a picked sound-tags.json (File.text()) and replaces the world setting `soundTags`; anything invalid changes nothing. */
  static async #onImportTags() {
    if (!isGM()) return;
    const file = await pickFileFn();
    if (!file) return;
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      globalThis.ui?.notifications?.warn?.(i18n("PF2EDC.SoundPreview.TagsInvalid"));
      return;
    }
    const { tags, problems, fatal } = validateTags(raw);
    if (fatal) {
      globalThis.ui?.notifications?.warn?.(i18n("PF2EDC.SoundPreview.TagsInvalid"));
      return;
    }
    for (const p of problems) console.warn(`pf2e-dungeon-crawl | #2474: ${p}`);
    await game.settings.set(MODULE_ID, SOUND_TAGS_SETTING, { version: 1, packs: tags });
    globalThis.ui?.notifications?.info?.(i18n("PF2EDC.SoundPreview.TagsImported", { count: Object.values(tags).reduce((n, m) => n + Object.keys(m).length, 0) }));
    this.render?.();
  }

  /** #2474: GM-only download of { slot: [paths] } (the saved overrides) for the sound index tool. */
  static async #onExportOverrides() {
    if (!isGM()) return;
    foundry.utils.saveDataToFile(JSON.stringify(getSoundOverrides(), null, 2), "application/json", "sound-overrides.json");
  }

  static async #onToggleTaggedOnly(event, target) {
    const slot = target?.dataset?.slot;
    if (!(slot in SLOT_DEFAULTS)) return;
    if (!this.#taggedOnly.delete(slot)) this.#taggedOnly.add(slot);
    this.render?.();
  }

  static async #onClearAll(event, target) {
    await this.#change(target, { needsPath: false }, () => ({}));
  }
}
