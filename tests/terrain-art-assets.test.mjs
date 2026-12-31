// #4373: guards the shipped tile manifest. It shipped empty with the code PR (every kind kept the solid fallback); the art PR fills it, and these checks
// guard it: every listed tile exists, is a square webp of the pixel size it is listed under, and names a known kind.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { ART_KEYS, TILE_SIZES } from "../scripts/terrain-art.mjs";

const root = new URL("..", import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(join(root, "assets/terrain/manifest.json"), "utf8"));

describe("assets/terrain/manifest.json", () => {
  it("has the documented shape and only known kinds and sizes", () => {
    expect(manifest.version).toBe(1);
    expect(typeof manifest.tiles).toBe("object");
    for (const [key, sizes] of Object.entries(manifest.tiles)) {
      expect(ART_KEYS, key).toContain(key);
      for (const [size, path] of Object.entries(sizes)) {
        expect(TILE_SIZES, `${key} ${size}`).toContain(Number(size));
        expect(path).toBe(`assets/terrain/${key}-${size}.webp`);
      }
    }
  });
  it("every listed tile exists and is a square webp of its listed pixel size", async () => {
    for (const [key, sizes] of Object.entries(manifest.tiles)) {
      for (const [size, path] of Object.entries(sizes)) {
        expect(existsSync(join(root, path)), `${key} ${size} exists`).toBe(true);
        const meta = await sharp(join(root, path)).metadata();
        expect(meta.format, path).toBe("webp");
        expect([meta.width, meta.height], path).toEqual([Number(size), Number(size)]);
      }
    }
  });
  it("the art PR ships a tile at every size for every kind (the owner's picks, #4373)", () => {
    expect(Object.keys(manifest.tiles).sort()).toEqual([...ART_KEYS].sort());
    for (const key of ART_KEYS) expect(Object.keys(manifest.tiles[key]).map(Number).sort((a, b) => a - b), key).toEqual([...TILE_SIZES].sort((a, b) => a - b));
  });
});

describe("the guard itself catches a bad entry (checked against an in-memory bad manifest)", () => {
  const bad = { version: 1, tiles: { rubble: { 64: "assets/terrain/rubble-100.webp" }, lava: { 64: "x" }, chasm: { 50: "y" } } };
  it("a wrong path, an unknown kind and an unknown size each fail the shape check", () => {
    const problems = [];
    for (const [key, sizes] of Object.entries(bad.tiles)) {
      if (!ART_KEYS.includes(key)) problems.push(`kind ${key}`);
      for (const [size, path] of Object.entries(sizes)) {
        if (!TILE_SIZES.includes(Number(size))) problems.push(`size ${key} ${size}`);
        if (path !== `assets/terrain/${key}-${size}.webp`) problems.push(`path ${key} ${size}`);
      }
    }
    expect(problems).toEqual(["path rubble 64", "kind lava", "path lava 64", "size chasm 50", "path chasm 50"]);
  });
});
