#!/usr/bin/env node
/**
 * #2414: draws an encounter map's forbidden zones on its art, for the owner's per-map review.
 *
 *   node tools/zone-overlay.mjs <mapId>... [--out docs/encounter-map-zones] [--fit stretch|crop] [--width 1000]
 *                                          [--data data/encounter-maps.json] [--assets <dir holding the art>]
 *
 * Writes <out>/<id>.jpg (quality 80, 1000 px wide by default). Zones are red; an outline that is dashed also makes real walls
 * (`walls` not false), a solid one is a Region only. The faint grid is the scene's 30 by 16 cells.
 *
 * Art to scene mapping (read from scripts/encounter-scene.mjs, which builds every encounter scene):
 *   - the scene is SCENE_WIDTH 1920 by SCENE_HEIGHT floor((1536 * 1920 / 2752) / 64) * 64 = 1024 px, 64 px squares, padding 0,
 *     with the art as the level background and no scale or offset set on it;
 *   - the bundled art on disk is NOT 2752 by 1536: tools/import-encounter-maps.py resizes it to 1920 wide at the source's
 *     aspect, so it is 1920 by 1072 (1536 * 1920 / 2752 = 1071.6, rounded up). The scene is 48 px (0.75 cell) shorter;
 *   - so the art is scaled to 1920 wide (a 2752 wide source scales by 1920 / 2752 = 0.6977) and then either
 *       stretch (default): height squeezed 1072 -> 1024 (y scale 1024 / 1072 = 0.955), what Foundry does when a background
 *                          is given a scene rectangle of another aspect (it fills the scene rectangle), or
 *       crop:              1920 x 1072 kept at scale 1 and 24 px dropped from the top and bottom.
 *   Foundry 14's level-background placement could not be read from the repo (core is not bundled) and was not checked live, so
 *   the verifier should compare one overlay with the live scene; `--fit crop` is the alternative if it differs.
 */
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { parseCatalogueWithProblems, ENCOUNTER_GRID_CELLS } from "../scripts/encounter-maps.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SCENE_WIDTH = 1920;
export const SCENE_HEIGHT = ENCOUNTER_GRID_CELLS.rows * 64; // 1024
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v) => Math.round(v * 100) / 100;

/** How art of `meta` ({ width, height }) is brought to the scene frame: a resize, then an optional extract (sharp options). */
export function sceneFrame(meta, fit = "stretch") {
  const height = Math.round((meta.height * SCENE_WIDTH) / meta.width);
  if (fit === "crop") {
    const top = Math.max(0, Math.floor((height - SCENE_HEIGHT) / 2));
    return { resize: { width: SCENE_WIDTH, height }, extract: height === SCENE_HEIGHT ? null : { left: 0, top, width: SCENE_WIDTH, height: SCENE_HEIGHT } };
  }
  return { resize: { width: SCENE_WIDTH, height: SCENE_HEIGHT }, extract: null };
}

/** Pure: the overlay SVG for `map`'s zones, `width` by `height` px (the scene scaled to that size), `gridSize` the scene's square. */
export function zoneOverlaySvg(map, { width, height, gridSize = 64 } = {}) {
  const { cols, rows } = ENCOUNTER_GRID_CELLS;
  const sx = width / (cols * gridSize);
  const sy = height / (rows * gridSize);
  const cx = (c) => c * gridSize * sx;
  const cy = (c) => c * gridSize * sy;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`];
  for (let i = 1; i < cols; i++) parts.push(`<line class="grid-v" x1="${n(cx(i))}" y1="0" x2="${n(cx(i))}" y2="${height}" stroke="#fff" stroke-opacity="0.25" stroke-width="1"/>`);
  for (let j = 1; j < rows; j++) parts.push(`<line class="grid-h" x1="0" y1="${n(cy(j))}" x2="${width}" y2="${n(cy(j))}" stroke="#fff" stroke-opacity="0.25" stroke-width="1"/>`);
  const zones = Array.isArray(map?.forbiddenZones) ? map.forbiddenZones : [];
  zones.forEach((z, i) => {
    const style = `fill="#d22" fill-opacity="0.35" stroke="#d22" stroke-width="2"${z.walls === false ? "" : ' stroke-dasharray="8 4"'}`;
    let lx;
    let ly;
    if (z.kind === "polygon") {
      parts.push(`<polygon class="zone" ${style} points="${z.points.map(([x, y]) => `${n(cx(x))},${n(cy(y))}`).join(" ")}"/>`);
      const top = z.points.reduce((a, p) => (p[1] < a[1] || (p[1] === a[1] && p[0] < a[0]) ? p : a));
      [lx, ly] = [cx(top[0]), cy(top[1])];
    } else {
      parts.push(`<rect class="zone" ${style} x="${n(cx(z.x))}" y="${n(cy(z.y))}" width="${n(cx(z.w))}" height="${n(cy(z.h))}"/>`);
      [lx, ly] = [cx(z.x), cy(z.y)];
    }
    parts.push(`<text class="label" x="${n(lx + 3)}" y="${n(ly + 13)}" font-family="sans-serif" font-size="12" fill="#fff" stroke="#000" stroke-width="0.6">${i}${z.note ? `: ${esc(z.note)}` : ""}</text>`);
  });
  // #2740: terrain zones, drawn after the forbidden ones: difficult amber, greater-difficult rust, shallow water light blue, deep water navy.
  const terrain = Array.isArray(map?.terrainZones) ? map.terrainZones : [];
  terrain.forEach((z, i) => {
    const color = z.zoneKind === "water" ? (z.depth === "deep" ? "#1d4a8a" : "#6fb1e8") : z.zoneKind === "greater-difficult" ? "#a14a1e" : "#b8862b";
    const style = `fill="${color}" fill-opacity="0.4" stroke="${color}" stroke-width="2"`;
    let lx;
    let ly;
    if (z.kind === "polygon") {
      parts.push(`<polygon class="terrain-zone" ${style} points="${z.points.map(([x, y]) => `${n(cx(x))},${n(cy(y))}`).join(" ")}"/>`);
      const top = z.points.reduce((a, p) => (p[1] < a[1] || (p[1] === a[1] && p[0] < a[0]) ? p : a));
      [lx, ly] = [cx(top[0]), cy(top[1])];
    } else {
      parts.push(`<rect class="terrain-zone" ${style} x="${n(cx(z.x))}" y="${n(cy(z.y))}" width="${n(cx(z.w))}" height="${n(cy(z.h))}"/>`);
      [lx, ly] = [cx(z.x), cy(z.y)];
    }
    parts.push(`<text class="label" x="${n(lx + 3)}" y="${n(ly + 13)}" font-family="sans-serif" font-size="12" fill="#fff" stroke="#000" stroke-width="0.6">T${i}: ${esc(z.zoneKind)}${z.depth ? ` ${esc(z.depth)}` : ""}${z.note ? `: ${esc(z.note)}` : ""}</text>`);
  });
  parts.push("</svg>");
  return parts.join("");
}

/** The overlay JPEG (Buffer) for `map` over the art at `imagePath`. */
export async function renderOverlay(map, { imagePath, fit = "stretch", outWidth = 1000, quality = 80 } = {}) {
  const meta = await sharp(imagePath).metadata();
  const frame = sceneFrame(meta, fit);
  let img = sharp(imagePath).resize({ ...frame.resize, fit: "fill" });
  if (frame.extract) img = sharp(await img.toBuffer()).extract(frame.extract);
  const scene = await img.toBuffer();
  const outHeight = Math.round((outWidth * SCENE_HEIGHT) / SCENE_WIDTH);
  const svg = zoneOverlaySvg(map, { width: outWidth, height: outHeight });
  return sharp(scene).resize(outWidth, outHeight, { fit: "fill" }).composite([{ input: Buffer.from(svg) }]).jpeg({ quality }).toBuffer();
}

function parseArgs(argv) {
  const opts = { ids: [], out: join(ROOT, "docs/encounter-map-zones"), fit: "stretch", width: 1000, data: join(ROOT, "data/encounter-maps.json"), assets: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--fit") opts.fit = argv[++i];
    else if (a === "--width") opts.width = Number(argv[++i]);
    else if (a === "--data") opts.data = resolve(argv[++i]);
    else if (a === "--assets") opts.assets = resolve(argv[++i]);
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else opts.ids.push(a);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.ids.length) throw new Error("usage: node tools/zone-overlay.mjs <mapId>... [--out dir] [--fit stretch|crop] [--width n]");
  if (!["stretch", "crop"].includes(opts.fit)) throw new Error(`--fit must be stretch or crop, not ${opts.fit}`);
  const { maps, problems } = parseCatalogueWithProblems(JSON.parse(readFileSync(opts.data, "utf8")).maps);
  for (const p of problems) console.warn(p);
  const missing = opts.ids.filter((id) => !maps.some((m) => m.id === id));
  if (missing.length) throw new Error(`unknown map id: ${missing.join(", ")}`);
  mkdirSync(opts.out, { recursive: true });
  for (const id of opts.ids) {
    const map = maps.find((m) => m.id === id);
    const imagePath = opts.assets ? join(opts.assets, map.file) : join(ROOT, map.file);
    const buf = await renderOverlay(map, { imagePath, fit: opts.fit, outWidth: opts.width });
    const file = join(opts.out, `${id}.jpg`);
    await sharp(buf).toFile(file);
    console.log(`${id}: ${map.forbiddenZones.length} forbidden zone(s), ${map.terrainZones.length} terrain zone(s) -> ${file}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(String(err?.message ?? err));
    process.exit(1);
  });
}
