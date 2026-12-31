// #4373: keeps terrain Drawings in step with terrain Regions. The Region stays the rules object; the Drawing is only its picture
// (terrain-art.mjs builds the data). One set of createRegion / updateRegion / deleteRegion / canvasReady hooks on the active GM
// client, so none of the three Region builders changes. A scene never builds without a picture and this layer never throws.
import {
  FALLBACK_ONLY, LEGEND_TEXT, terrainArtKey, buildTerrainArtDrawingData, createArtResolver, terrainLegendEntries,
} from "./terrain-art.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const TERRAIN_ART_SETTING = "terrainArt";
const MANIFEST_URL = `modules/${MODULE_ID}/assets/terrain/manifest.json`;
/** Region fields whose change can change the picture. */
const PICTURE_FIELDS = ["shapes", "color", "hidden", "visibility", "behaviors"];

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const flagOf = (drawing) => drawing?.flags?.[MODULE_ID]?.terrainArt ?? drawing?.getFlag?.(MODULE_ID, "terrainArt") ?? null;
const idOf = (doc) => doc?.id ?? doc?._id ?? null;
const r1 = (n) => (typeof n === "number" ? Math.round(n * 10) / 10 : n);

/** What makes two Drawings look the same: position, shape, fill. Used to skip a Region whose picture is already right. */
export function drawingSignature(d) {
  const data = d?.toObject?.() ?? d ?? {};
  const s = data.shape ?? {};
  return JSON.stringify([r1(data.x), r1(data.y), s.type, r1(s.width), r1(s.height), (s.points ?? []).map(r1), data.fillType, data.texture ?? null, data.fillType === 1 ? data.fillColor : null]);
}

/**
 * One Region through the sync's gates, in order; the first that stops it names `outcome`. `summary` is `{ regionId, name, key, outcome }`
 * (outcome `drawn` or `skipped: <why>`), `data` the Drawing data to create (`[]` when skipped). Shared by the sync and the dry run.
 */
async function evaluateRegion(region, resolver, excludeRegionId = null) {
  const regionId = idOf(region);
  const summary = { regionId, name: region?.name ?? null, key: null, outcome: "drawn" };
  const skip = (why) => { summary.outcome = `skipped: ${why}`; return { regionId, summary, data: [] }; };
  if (!regionId) return skip("the Region has no id");
  if (regionId === excludeRegionId) return skip("it was just deleted");
  const key = terrainArtKey(region);
  summary.key = key;
  if (!key) return skip(`no art kind (behaviours: ${listOf(region.behaviors).map((b) => `${b?.type}${b?.disabled ? " disabled" : ""} kind=${b?.system?.kind ?? "-"}`).join("; ") || "none"})`);
  if (region.visibility !== 2) return skip(`visibility is ${region.visibility}, not 2 (always)`);
  if (region.hidden) return skip("the Region is hidden");
  const art = FALLBACK_ONLY.includes(key) ? null : await resolver(key);
  summary.art = art ? art.path : "solid fallback";
  const data = buildTerrainArtDrawingData(region, { regionId, art });
  if (!data.length) return skip("no usable shape (every shape is a hole or unknown)");
  summary.drawings = data.length;
  return { regionId, summary, data };
}

/**
 * #4373 dry run: what a sync of `scene` WOULD do, and the first gate that stops it, with no writes (`deps` as the sync's; a texture load
 * is the only effect and is client-side). `gates` lists each scene-level gate in order; `regions` is one `evaluateRegion` summary each.
 */
export async function explainSceneTerrainArt(scene, deps = activeDeps ?? defaultDeps()) {
  const gates = [];
  const gate = (name, pass, detail = null) => { gates.push({ name, pass, ...(detail != null ? { detail } : {}) }); return pass; };
  const out = { sceneId: scene?.id ?? null, hooksRegistered: activeDeps != null, queuePending: queues.has(scene?.id ?? "none"), gates, regions: [], firstStop: null };
  const stop = (name) => { out.firstStop ??= name; };
  if (!gate("hooks registered (registerTerrainArt ran at ready)", activeDeps != null)) stop("hooks registered");
  if (!gate("a scene", !!scene)) { stop("a scene"); return out; }
  if (!gate("this client is the active GM", deps.isActiveGm() === true)) stop("active GM");
  const enabled = deps.enabled();
  if (!gate("the terrainArt setting is on", enabled)) stop("setting");
  const existing = listOf(scene.drawings).filter((d) => flagOf(d));
  gate("terrain Drawings already on the scene", true, existing.length);
  gate("this is the viewed scene", deps.viewedScene?.()?.id === scene.id, deps.viewedScene?.()?.id ?? null);
  const regions = listOf(scene.regions);
  gate("the scene has Regions", regions.length > 0, regions.length);
  if (!regions.length) stop("no Regions");
  if (!enabled) return out;
  const resolver = await deps.resolverFor(scene);
  let wouldCreate = 0;
  for (const region of regions) {
    const ev = await evaluateRegion(region, resolver);
    out.regions.push(ev.summary);
    const have = existing.filter((d) => flagOf(d).regionId === ev.regionId).length;
    ev.summary.existingDrawings = have;
    if (ev.data.length && have !== ev.data.length) wouldCreate += ev.data.length;
    else if (ev.data.length) ev.summary.outcome = "drawn already (existing Drawings match by count)";
  }
  out.wouldCreate = wouldCreate;
  if (!wouldCreate) stop(out.regions.every((r) => String(r.outcome).startsWith("skipped")) ? "every Region was skipped (see regions[].outcome)" : "nothing to create (Drawings already present)");
  return out;
}

const warned = new Set();
/** One on-screen warning per scene (`deps.notify(message)`), so a failed create is seen without the console. Never throws. */
function warnOnce(scene, deps, err) {
  const id = scene?.id ?? "none";
  if (warned.has(id)) return;
  warned.add(id);
  try { deps.notify?.(`Terrain art could not be drawn for scene "${scene?.name ?? id}": ${String(err?.message ?? err)}`); } catch { /* the warning must never break the sync */ }
}
/** Test hook: forget which scenes were warned about. */
export function resetTerrainArtWarnings() { warned.clear(); }

/**
 * Brings the scene's terrain Drawings in line with its Regions. Idempotent: it builds the wanted Drawings from the Regions (none when
 * disabled), leaves a Region whose existing Drawings already match, replaces those that differ and removes Drawings whose Region is
 * gone. `deps`: `enabled()`, `isActiveGm()`, `resolverFor(scene)`, `createDrawings(scene, data[])`, `deleteDrawings(scene, ids[])`,
 * `log(...)`. `excludeRegionId` leaves a just-deleted Region out. Never throws: a failure is logged and the sync resolves.
 */
export async function syncSceneTerrainArt(scene, deps, { excludeRegionId = null } = {}) {
  const result = { created: 0, removed: 0 };
  try {
    if (!scene || !deps.isActiveGm()) { (deps.info ?? (() => {}))(`${MODULE_ID} | #4373: terrain art sync of scene ${scene?.id ?? "none"} skipped: ${scene ? "this client is not the active GM" : "no scene"}`); return result; }
    const existing = new Map();
    for (const d of listOf(scene.drawings)) {
      const flag = flagOf(d);
      if (flag) (existing.get(flag.regionId) ?? existing.set(flag.regionId, []).get(flag.regionId)).push(d);
    }
    const wanted = new Map();
    const regionsById = new Map();
    const report = [];
    if (deps.enabled()) {
      const resolver = await deps.resolverFor(scene);
      for (const region of listOf(scene.regions)) {
        const ev = await evaluateRegion(region, resolver, excludeRegionId);
        report.push(ev.summary);
        if (ev.data.length) { wanted.set(ev.regionId, ev.data); regionsById.set(ev.regionId, region); }
      }
    }
    const stale = [];
    const toCreate = [];
    for (const [regionId, drawings] of existing) {
      const want = wanted.get(regionId);
      const same = want && want.length === drawings.length && want.every((w) => drawings.some((d) => drawingSignature(d) === drawingSignature(w)));
      if (!same) stale.push(...drawings.map(idOf).filter(Boolean));
    }
    for (const [regionId, data] of wanted) {
      const have = existing.get(regionId);
      const same = have && have.length === data.length && data.every((w) => have.some((d) => drawingSignature(d) === drawingSignature(w)));
      if (!same) toCreate.push(...data);
    }
    if (stale.length) {
      await deps.deleteDrawings(scene, stale);
      result.removed = stale.length;
    }
    if (toCreate.length) {
      try {
        await deps.createDrawings(scene, toCreate);
        result.created = toCreate.length;
      } catch (err) {
        // #4373 live: a rejected pattern create left the scene with no art and only a console line. Say so on screen once per scene,
        // then draw the solid fallback so the Region is still marked.
        warnOnce(scene, deps, err);
        if (!toCreate.some((d) => d.fillType === 2)) throw err;
        const solid = [...wanted.keys()].filter((id) => toCreate.some((d) => d.flags?.[MODULE_ID]?.terrainArt?.regionId === id))
          .flatMap((id) => buildTerrainArtDrawingData(regionsById.get(id), { regionId: id, art: null }));
        await deps.createDrawings(scene, solid);
        result.created = solid.length;
      }
    }
    (deps.info ?? (() => {}))(`${MODULE_ID} | #4373: terrain art sync of scene ${scene.id}: ${deps.enabled() ? "" : "setting off; "}created ${result.created}, removed ${result.removed}; regions: ${report.length ? report.map((r) => `${r.name ?? r.regionId}=${r.key ?? "-"}:${r.outcome}`).join(", ") : "none"}`);
  } catch (err) {
    (deps.log ?? console.error)(`${MODULE_ID} | #4373: terrain art for scene ${scene?.id} could not be synced`, err);
    warnOnce(scene, deps, err);
  }
  return result;
}

const queues = new Map();
/** Syncs one scene at a time (a second request waits for the first), so two quick Region changes never double-create. */
export function queueSceneSync(scene, deps, options) {
  const id = scene?.id ?? "none";
  const run = (queues.get(id) ?? Promise.resolve()).then(() => syncSceneTerrainArt(scene, deps, options));
  const tail = run.catch(() => {});
  queues.set(id, tail);
  tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
  return run;
}

/** The world setting "Terrain art" (default on). Registered with the module's other settings at init; `onChange` re-syncs every scene. */
export function registerTerrainArtSetting(register, onChange) {
  register(MODULE_ID, TERRAIN_ART_SETTING, {
    name: "PF2EDC.Settings.TerrainArt.Name",
    hint: "PF2EDC.Settings.TerrainArt.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange,
  });
}

function defaultDeps() {
  const resolvers = new Map();
  let manifestPromise = null;
  const loadManifest = () => (manifestPromise ??= fetch(MANIFEST_URL).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return {
    hooks: globalThis.Hooks,
    enabled: () => game.settings.get(MODULE_ID, TERRAIN_ART_SETTING) !== false,
    isActiveGm: () => game.users?.activeGM?.isSelf === true,
    scenes: () => listOf(game.scenes),
    viewedScene: () => canvas?.scene ?? null,
    resolverFor: async (scene) => {
      if (!resolvers.has(scene.id)) {
        const manifest = await loadManifest();
        resolvers.set(scene.id, createArtResolver({
          manifest, gridSize: scene.grid?.size ?? 100,
          loadTexture: (path) => foundry.canvas.loadTexture(path),
          log: (info) => console.info(`${MODULE_ID} | #4373: terrain art for ${info.key} falls back to a solid fill (${info.path ?? "no tile"}: ${info.reason})`),
        }));
      }
      return resolvers.get(scene.id);
    },
    forgetScene: (scene) => resolvers.delete(scene?.id),
    createDrawings: (scene, data) => scene.createEmbeddedDocuments("Drawing", data),
    deleteDrawings: (scene, ids) => scene.deleteEmbeddedDocuments("Drawing", ids),
    log: (...args) => console.error(...args),
    info: (...args) => console.info(...args),
    notify: (message) => ui.notifications?.warn(message, { console: false }),
  };
}

let activeDeps = null;

/** Registers the hooks (call at `ready`, through safeRegister). Returns the deps. */
export function registerTerrainArt(deps = defaultDeps()) {
  const { hooks } = deps;
  activeDeps = deps;
  hooks.on("canvasReady", () => { const s = deps.viewedScene(); if (s) void queueSceneSync(s, deps); });
  hooks.on("createRegion", (region) => void queueSceneSync(region?.parent, deps));
  hooks.on("updateRegion", (region, changes) => {
    if (PICTURE_FIELDS.some((f) => changes && Object.hasOwn(changes, f))) void queueSceneSync(region?.parent, deps);
  });
  hooks.on("deleteRegion", (region) => void queueSceneSync(region?.parent, deps, { excludeRegionId: idOf(region) }));
  hooks.on("deleteScene", (scene) => deps.forgetScene?.(scene));
  return deps;
}

/** The setting changed: re-sync every scene (off removes every terrain Drawing, on rebuilds them). Before `ready` there is nothing to do. */
export function resyncAllScenes(deps = activeDeps) {
  if (!deps) return Promise.resolve([]);
  return Promise.all(deps.scenes().map((scene) => queueSceneSync(scene, deps)));
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The legend dialog body: one row per kind on the scene (swatch, name, meaning); a line saying so when the scene has none. Pure. */
export function terrainLegendHtml(entries, localize) {
  if (!entries.length) return `<p>${esc(localize("PF2EDC.TerrainArt.Legend.Empty"))}</p>`;
  const rows = entries.map(({ key, swatch }) => {
    const style = swatch.path ? `background-image:url('${esc(swatch.path)}');background-size:cover` : `background:${esc(swatch.color)}`;
    return `<li style="display:flex;gap:8px;align-items:center;margin-bottom:4px"><span style="width:32px;height:32px;flex:none;border:1px solid #444;${style}"></span><span><strong>${esc(localize(LEGEND_TEXT[key].name))}</strong>: ${esc(localize(LEGEND_TEXT[key].meaning))}</span></li>`;
  });
  return `<ul style="list-style:none;padding:0;margin:0">${rows.join("")}</ul>`;
}

/** Opens the legend for the viewed scene (any user). `deps`: `viewedScene()`, `manifest()`, `localize(k)`, `show(title, html)`. */
export async function openTerrainLegend(deps = legendDeps()) {
  const scene = deps.viewedScene();
  const entries = terrainLegendEntries(scene?.drawings, { manifest: await deps.manifest() });
  deps.show(deps.localize("PF2EDC.TerrainArt.Legend.Title"), terrainLegendHtml(entries, deps.localize));
}

function legendDeps() {
  return {
    viewedScene: () => canvas?.scene ?? null,
    manifest: () => fetch(MANIFEST_URL).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    localize: (k) => game.i18n.localize(k),
    show: (title, html) => foundry.applications.api.DialogV2.prompt({ window: { title }, content: html, ok: { label: game.i18n.localize("PF2EDC.TerrainArt.Legend.Close") } }),
  };
}
