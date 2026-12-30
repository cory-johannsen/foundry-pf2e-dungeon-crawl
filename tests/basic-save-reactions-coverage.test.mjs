// #4328: the inventory (docs/basic-save-damage-reaction-inventory.md) is the single source of the wired callers: the union of the three driver tables' COVERS equals its wired rows,
// so a new wired caller needs a real-driver test, and a table entry for a row that is not wired (or is gone) fails.
import { describe, it, expect } from "vitest";
import { WIRED_ROWS } from "./helpers/basic-save-reaction-world.mjs";
import { readFileSync } from "node:fs";

/** The `export const COVERS = [ "file n", ... ]` literal of a table file, read from its source (importing a test file would run its tests a second time). */
const coversOf = (file) => {
  const m = /export const COVERS\s*=\s*\[([^\]]*)\]/.exec(readFileSync(new URL(`./${file}`, import.meta.url), "utf8"));
  if (!m) throw new Error(`${file}: no "export const COVERS = [...]" literal`);
  return [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
};
const A = coversOf("basic-save-reactions-spell-executors.test.mjs");
const B = coversOf("basic-save-reactions-emanations.test.mjs");
const C = coversOf("basic-save-reactions-abilities.test.mjs");

// A row recorded as a gap on #4328 (not drivable without a source change) is listed here with its reason; the list is expected to stay empty or shrink.
export const GAPS = {};

describe("the driver tables cover exactly the wired inventory rows (#4328)", () => {
  const covered = [...A, ...B, ...C];
  it("no row is claimed by two tables", () => {
    expect(covered.filter((k, i) => covered.indexOf(k) !== i)).toEqual([]);
  });
  it("every wired inventory row has a driver (or a recorded gap)", () => {
    expect(WIRED_ROWS.filter((r) => !covered.includes(r) && !(r in GAPS)), "add a real-driver entry for the row").toEqual([]);
  });
  it("every table entry names a wired inventory row", () => {
    expect(covered.filter((r) => !WIRED_ROWS.includes(r)), "the row is not wired in the inventory (or is gone)").toEqual([]);
  });
  it("a recorded gap names a wired row and is not also covered", () => {
    for (const r of Object.keys(GAPS)) { expect(WIRED_ROWS).toContain(r); expect(covered).not.toContain(r); }
  });
  it("the check is not vacuous: the wired row list is the 27 from the inventory", () => {
    expect(WIRED_ROWS).toHaveLength(27);
  });
});
