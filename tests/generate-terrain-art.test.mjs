// #4373: the generation tool. Never the network: fetchImage is a stub. `--go` is the only path that calls it.
import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { terrainPrompt, planRun, generate, pick, STYLE_LINE, COST_PER_CALL } from "../tools/generate-terrain-art.mjs";
import { ART_KEYS, TILE_SIZES } from "../scripts/terrain-art.mjs";

describe("terrainPrompt", () => {
  it.each(ART_KEYS)("%s has a reviewed prompt: seamless, top-down, no creatures, no text, the shared style line", (key) => {
    const p = terrainPrompt(key);
    for (const word of ["seamless", "top-down", "no creatures", "no text", STYLE_LINE]) expect(p).toContain(word);
  });
  it("an unknown kind throws", () => {
    expect(() => terrainPrompt("forbidden")).toThrow(/no terrain prompt/);
  });
  it("the style line matches the room art wording", () => {
    expect(readFileSync("tools/room-feature-art-prompts.mjs", "utf8")).toContain("Hand-painted dark fantasy illustration with intricate linework and rich saturated colors. Not a photograph, not a 3D render.");
  });
});

describe("planRun", () => {
  it("counts kinds times candidates and refuses a run over the cap", () => {
    expect(planRun({ kinds: ART_KEYS, perKind: 4, maxCalls: 40 })).toEqual({ calls: 40 });
    expect(() => planRun({ kinds: ART_KEYS, perKind: 5, maxCalls: 40 })).toThrow(/over the cap/);
    expect(() => planRun({ kinds: ["rubble"], perKind: 3, maxCalls: 2 })).toThrow(/over the cap/);
  });
});

describe("generate", () => {
  it("without go it prints every prompt, the call count and the cost, and calls nothing", async () => {
    const fetchImage = vi.fn();
    const lines = [];
    const out = await generate({ go: false }, { fetchImage, log: (l) => lines.push(l) });
    expect(fetchImage).not.toHaveBeenCalled();
    expect(out).toEqual({ calls: 40, made: 0 });
    for (const key of ART_KEYS) expect(lines.some((l) => l.startsWith(`${key}: `))).toBe(true);
    expect(lines.join("\n")).toContain(`40 calls, estimated cost $${(40 * COST_PER_CALL).toFixed(2)}`);
    expect(lines.join("\n")).toContain("dry run");
  });
  it("with go and a stub failing on the first model, the second model is tried and the file is written; a contact sheet lists every candidate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terr-"));
    const fetchImage = vi.fn(async (model) => { if (model === "m1") throw new Error("filtered"); return Buffer.from(`png-${model}`); });
    const out = await generate({ kinds: ["rubble", "chasm"], perKind: 2, go: true, outDir: dir }, { fetchImage, models: ["m1", "m2"], apiKey: () => "k", log: () => {} });
    expect(out).toEqual({ calls: 4, made: 4 });
    expect(fetchImage).toHaveBeenCalledTimes(8);
    expect(readFileSync(join(dir, "rubble/1.png"), "utf8")).toBe("png-m2");
    const sheet = readFileSync(join(dir, "contact-sheet.html"), "utf8");
    for (const f of ["rubble:1", "rubble:2", "chasm:1", "chasm:2"]) expect(sheet).toContain(f);
  });
  it("a missing key with go rejects as fatal before any call", async () => {
    const fetchImage = vi.fn();
    await expect(generate({ kinds: ["rubble"], perKind: 1, go: true, outDir: join(tmpdir(), "terr-x") }, { fetchImage, apiKey: () => null, log: () => {} })).rejects.toMatchObject({ fatal: true });
    expect(fetchImage).not.toHaveBeenCalled();
  });
  it("a run over the cap throws before printing a cost or calling anything", async () => {
    const fetchImage = vi.fn();
    await expect(generate({ perKind: 9, go: true }, { fetchImage, apiKey: () => "k", log: () => {} })).rejects.toThrow(/over the cap/);
    expect(fetchImage).not.toHaveBeenCalled();
  });
});

describe("pick", () => {
  async function candidate(dir, key, n) {
    mkdirSync(join(dir, "out", key), { recursive: true });
    await sharp({ create: { width: 300, height: 300, channels: 3, background: "#808080" } }).png().toFile(join(dir, "out", key, `${n}.png`));
  }
  it("writes a square webp at each tile size, an edged border in the kind's colour, and the manifest entry in the shipped shape", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terr-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets/manifest.json"), JSON.stringify({ version: 1, tiles: {} }));
    await candidate(dir, "rubble", 2);
    const entry = await pick("rubble", 2, { outDir: join(dir, "out"), assetsDir: join(dir, "assets") });
    expect(entry).toEqual({ 64: "assets/terrain/rubble-64.webp", 100: "assets/terrain/rubble-100.webp" });
    for (const px of TILE_SIZES) {
      const file = join(dir, "assets", `rubble-${px}.webp`);
      const meta = await sharp(file).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(["webp", px, px]);
      const { data } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
      expect(data[(Math.floor(px / 2) * px + 1) * 3 + 0]).toBeGreaterThan(110); // edge column at the middle row: #8a7b63 red 0x8a
      expect(data[(Math.floor(px / 2) * px + 1) * 3 + 2]).toBeLessThan(115); // blue 0x63 is lower than the grey fill's 0x80
    }
    expect(JSON.parse(readFileSync(join(dir, "assets/manifest.json"), "utf8")).tiles.rubble).toEqual(entry);
  });
  it("an unknown kind or a missing candidate throws", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terr-"));
    await expect(pick("forbidden", 1, { outDir: dir, assetsDir: dir })).rejects.toThrow(/unknown terrain kind/);
    await expect(pick("rubble", 9, { outDir: dir, assetsDir: dir })).rejects.toThrow(/no candidate/);
    expect(existsSync(join(dir, "rubble-64.webp"))).toBe(false);
  });
});

describe("shipping", () => {
  it("the tool is dry-run unless --go is passed (source pin on the CLI entry)", () => {
    const src = readFileSync("tools/generate-terrain-art.mjs", "utf8");
    expect(src).toContain("go: args.includes('--go')");
    expect(src).toContain("if (!go) {");
  });
});
