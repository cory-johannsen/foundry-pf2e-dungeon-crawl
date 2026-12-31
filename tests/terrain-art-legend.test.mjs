// #4373: the legend. Pure builders plus the dialog body; the scene tool is pinned by source.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { terrainLegendEntries, terrainLegendSceneTool, LEGEND_TEXT, LEGEND_KEYS, ART_KEYS, FALLBACK_ONLY, ART_EDGE_COLORS } from "../scripts/terrain-art.mjs";
import { terrainLegendHtml, openTerrainLegend } from "../scripts/terrain-art-hooks.mjs";

const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
const drawing = (key) => ({ flags: { "pf2e-dungeon-crawl": { terrainArt: { regionId: "R", key, shapeIndex: 0 } } } });
const manifest = { version: 1, tiles: { rubble: { 64: "assets/terrain/rubble-64.webp", 100: "assets/terrain/rubble-100.webp" } } };

describe("terrainLegendEntries", () => {
  it("lists only the kinds present, once each, in legend order", () => {
    const out = terrainLegendEntries({ contents: [drawing("chasm"), drawing("rubble"), drawing("rubble"), drawing("difficult")] }, { manifest: null });
    expect(out.map((e) => e.key)).toEqual(["rubble", "chasm", "difficult"]);
  });
  it("a scene with no terrain Drawings (or other Drawings) lists none; a hidden Region has no Drawing so is never listed", () => {
    expect(terrainLegendEntries({ contents: [] })).toEqual([]);
    expect(terrainLegendEntries({ contents: [{ flags: {} }] })).toEqual([]);
    expect(terrainLegendEntries(undefined)).toEqual([]);
  });
  it("the swatch is the tile path when the manifest has the tile, else the flat colour", () => {
    const [a, b] = terrainLegendEntries({ contents: [drawing("rubble"), drawing("chasm")] }, { manifest });
    expect(a.swatch).toEqual({ path: "modules/pf2e-dungeon-crawl/assets/terrain/rubble-64.webp" });
    expect(b.swatch).toEqual({ color: ART_EDGE_COLORS.chasm });
  });
  it("fallback-only kinds use a flat colour even if a manifest lists a tile for them", () => {
    const withLava = { version: 1, tiles: { lava: { 64: "assets/terrain/lava-64.webp" } } };
    expect(terrainLegendEntries({ contents: [drawing("lava")] }, { manifest: withLava })[0].swatch).toHaveProperty("color");
  });
  it("fallback-only kinds always use a flat colour", () => {
    expect(terrainLegendEntries({ contents: [drawing("lava")] }, { manifest })[0].swatch.color).toMatch(/^#/);
  });
});

describe("legend text", () => {
  it("every art and fallback-only kind has a name and a meaning string", () => {
    expect(LEGEND_KEYS).toEqual([...ART_KEYS, ...FALLBACK_ONLY]);
    for (const k of LEGEND_KEYS) {
      expect(typeof lang[LEGEND_TEXT[k].name], k).toBe("string");
      expect(typeof lang[LEGEND_TEXT[k].meaning], k).toBe("string");
    }
    for (const k of ["Title", "Close", "Empty"]) expect(typeof lang[`PF2EDC.TerrainArt.Legend.${k}`]).toBe("string");
  });
  it("difficult terrain says moving into it costs double", () => {
    expect(lang[LEGEND_TEXT.difficult.meaning]).toBe("Moving into it costs double.");
  });
});

describe("terrainLegendHtml / openTerrainLegend", () => {
  const localize = (k) => lang[k] ?? k;
  it("renders a row per kind with its name, meaning and swatch; escapes text", () => {
    const html = terrainLegendHtml([{ key: "rubble", swatch: { path: "a/b.webp" } }, { key: "chasm", swatch: { color: "#2a2230" } }], (k) => `<${k}>`);
    expect(html.match(/<li /g)).toHaveLength(2);
    expect(html).toContain("background-image:url('a/b.webp')");
    expect(html).toContain("background:#2a2230");
    expect(html).not.toContain("<PF2EDC");
  });
  it("an empty scene says there is none", () => {
    expect(terrainLegendHtml([], localize)).toContain("No terrain is marked on this scene.");
  });
  it("opening it shows the viewed scene's kinds only", async () => {
    const show = vi.fn();
    await openTerrainLegend({ viewedScene: () => ({ drawings: { contents: [drawing("stone")] } }), manifest: async () => null, localize, show });
    expect(show).toHaveBeenCalledWith("Terrain legend", expect.stringContaining("Solid stone"));
    expect(show.mock.calls[0][1]).not.toContain("Chasm");
  });
});

describe("the scene tool", () => {
  it("has the marching-order tool's shape: a button visible to everyone that opens the legend", () => {
    const open = vi.fn();
    const tool = terrainLegendSceneTool((k) => k, open);
    expect(tool).toMatchObject({ name: "pf2edc-terrain-legend", visible: true, button: true, title: "PF2EDC.TerrainArt.Legend.Title" });
    tool.onChange(); tool.onClick();
    expect(open).toHaveBeenCalledTimes(2);
  });
  it("module.mjs adds it in both the array and the object branch of the controls", () => {
    const m = readFileSync("scripts/module.mjs", "utf8");
    expect(m).toContain("cursePanelButton, terrainLegendButton);");
    expect(m).toContain("tokenControl.tools[terrainLegendButton.name] = terrainLegendButton;");
    expect(m).toContain("terrainLegendSceneTool((k) => game.i18n.localize(k), () => openTerrainLegend())");
  });
});
