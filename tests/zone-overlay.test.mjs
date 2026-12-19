// #2414 Task 2: the zone overlay tool (draws a map's forbidden zones on its art for the owner's review).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { parseCatalogueWithProblems } from "../scripts/encounter-maps.mjs";
import { zoneOverlaySvg, renderOverlay, sceneFrame } from "../tools/zone-overlay.mjs";

const TOOL = new URL("../tools/zone-overlay.mjs", import.meta.url).pathname;
const entry = (zones) => parseCatalogueWithProblems([{ id: "m", label: "Map M", file: "assets/encounter-maps/m.webp", environments: ["forest"], forbiddenZones: zones }]).maps[0];
const terrainEntry = (terrainZones, forbiddenZones) => parseCatalogueWithProblems([{ id: "m", label: "Map M", file: "assets/encounter-maps/m.webp", environments: ["forest"], terrainZones, forbiddenZones }]).maps[0];
const count = (s, re) => (s.match(re) ?? []).length;

describe("terrain zones in the overlay (#2740)", () => {
  const dim = { width: 960, height: 512, gridSize: 64 };
  it("draws one terrain-zone element per zone at scaled coordinates, coloured by kind and depth", () => {
    const svg = zoneOverlaySvg(terrainEntry([
      { kind: "difficult", x: 2, y: 3, w: 4, h: 2 }, { kind: "greater-difficult", x: 1, y: 1, w: 1, h: 1 },
      { kind: "water", depth: "shallow", x: 5, y: 5, w: 1, h: 1 }, { kind: "water", depth: "deep", x: 7, y: 7, w: 1, h: 1 },
    ]), dim);
    expect(count(svg, /class="terrain-zone"/g)).toBe(4);
    expect(svg).toMatch(/<rect class="terrain-zone"[^>]* x="64" y="96" width="128" height="64"/);
    expect(svg).toContain('fill="#b8862b"');
    expect(svg).toContain('fill="#a14a1e"');
    expect(svg).toContain('fill="#6fb1e8"');
    expect(svg).toContain('fill="#1d4a8a"');
  });
  it("labels T<index>: <kind> <depth>: <note>, escaped", () => {
    const svg = zoneOverlaySvg(terrainEntry([{ kind: "water", depth: "deep", x: 1, y: 1, w: 2, h: 2, note: "a <b>" }]), dim);
    expect(svg).toContain("T0: water deep: a &lt;b&gt;");
    expect(svg).not.toContain("<b>");
  });
  it("a polygon terrain zone is a polygon element", () => {
    expect(zoneOverlaySvg(terrainEntry([{ kind: "difficult", points: [[1, 1], [5, 1], [3, 4]] }]), dim)).toMatch(/<polygon class="terrain-zone"[^>]* points="32,32 160,32 96,128"/);
  });
  it("forbidden zones are still drawn exactly as before beside terrain zones", () => {
    const f = [{ x: 2, y: 3, w: 4, h: 2 }];
    const without = zoneOverlaySvg(terrainEntry(undefined, f), dim);
    const withT = zoneOverlaySvg(terrainEntry([{ kind: "difficult", x: 9, y: 9, w: 1, h: 1 }], f), dim);
    expect(withT).toContain(without.replace("</svg>", ""));
  });
});

describe("zoneOverlaySvg", () => {
  it("draws a rectangle at scaled coordinates (500 px wide = 1920 scene px / 3.84)", () => {
    const svg = zoneOverlaySvg(entry([{ x: 2, y: 3, w: 4, h: 2 }]), { width: 960, height: 512, gridSize: 64 });
    expect(svg).toMatch(/^<svg [^>]*width="960" height="512"/);
    // cell (2,3) = 128,192 scene px = 64,96 at half scale; 4x2 cells = 128 x 64
    expect(svg).toMatch(/<rect class="zone"[^>]* x="64" y="96" width="128" height="64"/);
  });
  it("draws a triangle as a polygon at scaled coordinates", () => {
    const svg = zoneOverlaySvg(entry([{ points: [[1, 1], [5, 1], [3, 4]] }]), { width: 960, height: 512, gridSize: 64 });
    expect(svg).toMatch(/<polygon class="zone"[^>]* points="32,32 160,32 96,128"/);
  });
  it("labels the zone with its escaped note", () => {
    const svg = zoneOverlaySvg(entry([{ x: 1, y: 1, w: 2, h: 2, note: 'a <b> & "c"' }]), { width: 960, height: 512 });
    expect(svg).toContain("a &lt;b&gt; &amp; &quot;c&quot;");
    expect(svg).not.toContain("<b>");
  });
  it("dashes the outline only when walls are on", () => {
    const on = zoneOverlaySvg(entry([{ x: 1, y: 1, w: 2, h: 2 }]), { width: 960, height: 512 });
    const off = zoneOverlaySvg(entry([{ x: 1, y: 1, w: 2, h: 2, walls: false }]), { width: 960, height: 512 });
    expect(on).toMatch(/class="zone"[^>]*stroke-dasharray/);
    expect(off).not.toMatch(/class="zone"[^>]*stroke-dasharray/);
  });
  it("draws 29 vertical and 15 horizontal grid lines", () => {
    const svg = zoneOverlaySvg(entry([]), { width: 960, height: 512 });
    expect(count(svg, /class="grid-v"/g)).toBe(29);
    expect(count(svg, /class="grid-h"/g)).toBe(15);
  });
  it("a map with no zones draws only the grid", () => {
    expect(count(zoneOverlaySvg(entry(undefined), { width: 960, height: 512 }), /class="zone"/g)).toBe(0);
  });
});

describe("sceneFrame", () => {
  it("the shipped 1920x1072 art maps to the 1920x1024 scene: stretch scales y by 1024/1072, crop keeps scale 1 and drops 48 px", () => {
    expect(sceneFrame({ width: 1920, height: 1072 }, "stretch")).toMatchObject({ resize: { width: 1920, height: 1024 }, extract: null });
    expect(sceneFrame({ width: 1920, height: 1072 }, "crop")).toMatchObject({ resize: { width: 1920, height: 1072 }, extract: { left: 0, top: 24, width: 1920, height: 1024 } });
  });
  it("the 2752x1536 source scales by 1920/2752 either way (height 1071.6)", () => {
    expect(sceneFrame({ width: 2752, height: 1536 }, "crop").resize).toEqual({ width: 1920, height: 1072 });
  });
});

describe("CLI and renderOverlay", () => {
  let dir;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "zone-overlay-"));
    await sharp({ create: { width: 192, height: 107, channels: 3, background: "#336699" } }).webp().toFile(join(dir, "m.webp"));
    writeFileSync(join(dir, "maps.json"), JSON.stringify({ version: 2, maps: [{ id: "m", label: "M", file: "m.webp", environments: ["forest"], forbiddenZones: [{ x: 2, y: 3, w: 4, h: 2, note: "pillar" }] }] }));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8" });

  it("writes a 1000 px wide JPEG for a generated test image", async () => {
    const r = run("m", "--data", join(dir, "maps.json"), "--assets", dir, "--out", join(dir, "out"));
    expect(r.status, r.stderr).toBe(0);
    const meta = await sharp(join(dir, "out", "m.jpg")).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(1000);
    expect(meta.height).toBe(533);
  });
  it("an unknown map id exits non-zero and writes nothing", () => {
    const r = run("no-such-map", "--data", join(dir, "maps.json"), "--assets", dir, "--out", join(dir, "out2"));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/no-such-map/);
    expect(existsSync(join(dir, "out2"))).toBe(false);
  });
  it("an unknown id against the REAL catalogue exits non-zero too", () => {
    expect(run("no-such-map", "--out", join(dir, "out3")).status).not.toBe(0);
  });
  it("renderOverlay works on a REAL map's art (in memory, nothing written) at the scene's aspect", async () => {
    const real = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8"));
    const m = parseCatalogueWithProblems(real.maps).maps[0];
    const buf = await renderOverlay({ ...m, forbiddenZones: [{ kind: "rect", x: 2, y: 3, w: 4, h: 2, walls: true, note: "x" }] }, { imagePath: new URL(`../${m.file}`, import.meta.url).pathname });
    const meta = await sharp(buf).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 1000, 533]);
  });
});
