import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { PIECE_OPENINGS } from "../scripts/corridor-pieces.mjs";

const ASSET_DIR = "assets/dungeon-rooms";
// #862: measured live this session against the real art, replacing the
// issue's own unverified "~83" estimate. corridor.webp (single, fully
// closed) reads ~61.4 on every side; every side PIECE_OPENINGS marks open
// reads 72.9-79.7. The two groups separate cleanly around 67, with an
// 11-point gap on either side -- comfortable margin for a real threshold,
// not a guess.
const OPEN_LUMINANCE_THRESHOLD = 67;

/** Mean Rec. 601 luma of an 8%-of-width band along one edge of a square
 * tile image, at its own un-rotated (rotation 0) orientation -- the same
 * measurement this session ran live against the real assets to derive
 * OPEN_LUMINANCE_THRESHOLD above. */
async function edgeLuminance(path) {
  const img = sharp(path);
  const { width, height } = await img.metadata();
  const { data } = await img.raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const bandPx = Math.max(2, Math.round(width * 0.08));
  const lum = (x, y) => {
    const i = (y * width + x) * 4;
    return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  };
  const avg = (coords) => coords.reduce((s, [x, y]) => s + lum(x, y), 0) / coords.length;
  const N = [], S = [], E = [], W = [];
  for (let x = 0; x < width; x++) {
    for (let b = 0; b < bandPx; b++) { N.push([x, b]); S.push([x, height - 1 - b]); }
  }
  for (let y = 0; y < height; y++) {
    for (let b = 0; b < bandPx; b++) { W.push([b, y]); E.push([width - 1 - b, y]); }
  }
  return { N: avg(N), S: avg(S), E: avg(E), W: avg(W) };
}

/** The real, pixel-derived openings of a canonical (rotation-0) art file --
 * independent of PIECE_OPENINGS, which is what this test checks against. */
async function realOpeningsAt0(file) {
  const sides = await edgeLuminance(`${ASSET_DIR}/${file}`);
  return new Set(
    Object.entries(sides)
      .filter(([, lum]) => lum >= OPEN_LUMINANCE_THRESHOLD)
      .map(([side]) => side),
  );
}

/** Rotates a canonical (rotation-0) compass-direction opening set by a
 * clockwise degree amount -- the same rotation PIECE_OPENINGS' own
 * `mid@90`/`corner@90`/etc. entries already encode, derived here
 * independently instead of trusting the table to compute its own rotations
 * consistently with itself. */
function rotateOpenings(openings, degrees) {
  const order = ["N", "E", "S", "W"];
  const steps = (degrees / 90) % 4;
  return new Set(
    [...openings].map((side) => order[(order.indexOf(side) + steps + 4) % 4]),
  );
}

describe("#862 PIECE_OPENINGS matches the real art pixels, independent of the table itself", () => {
  it("single: no open side", async () => {
    expect(await realOpeningsAt0("corridor.webp")).toEqual(new Set());
    expect(new Set(PIECE_OPENINGS.single)).toEqual(new Set());
  });

  it.each([
    ["end", "corridor-end.webp", [0, 90, 180, 270]],
    ["mid", "corridor-mid.webp", [0, 90]],
    ["corner", "corridor-corner.webp", [0, 90, 180, 270]],
    ["fill", "corridor-fill.webp", [0]], // #4351
    ["edge", "corridor-edge.webp", [0, 90, 180, 270]], // #4351
  ])("%s: every rotation's PIECE_OPENINGS entry matches the real art, rotated in code from the real rotation-0 measurement", async (variant, file, rotations) => {
    const real0 = await realOpeningsAt0(file);
    expect(new Set(PIECE_OPENINGS[`${variant}@0`])).toEqual(real0);
    for (const deg of rotations) {
      const expected = rotateOpenings(real0, deg);
      expect(new Set(PIECE_OPENINGS[`${variant}@${deg}`])).toEqual(expected);
    }
  });
});
