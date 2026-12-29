// #3920: derivedMarks lives in scripts/ (the window uses it live) and the sound-index tool re-exports it: one implementation, one shared test.
import { describe, it, expect } from "vitest";
import * as fromScripts from "../scripts/sound-marks.mjs";
import * as fromTool from "../tools/lib/sound-derived.mjs";

const tables = {
  defaults: { slotA: ["modules/fake-pack/d/one.ogg"] },
  shortlist: { slotA: ["modules/fake-pack/d"], slotB: ["modules/fake-pack/d"], slotC: ["modules/gAudioBundle-9/b"] },
  matches: (slot, p) => !(slot === "slotB" && p.endsWith("two.ogg")) && !(slot === "slotC" && !/hit/.test(p)),
  offered: () => true,
};
const cases = [
  ["modules/fake-pack/d/one.ogg", {}],
  ["modules/fake-pack/d/two.ogg", {}],
  ["modules/fake-pack/d/one.ogg", { slotA: ["modules/fake-pack/x/else.ogg"] }],
  ["modules/gAudioBundle-9/b/hit-1.ogg", {}],
  ["modules/gAudioBundle-9/b/miss-1.ogg", { slotC: ["modules/fake-pack/x/else.ogg"] }],
  ["modules/fake-pack/elsewhere/z.ogg", {}],
];

describe("derivedMarks is one implementation behind two entry points", () => {
  it("is the same function from the scripts leaf and the tool re-export", () => {
    expect(fromTool.derivedMarks).toBe(fromScripts.derivedMarks);
    expect(fromTool.REAL_TABLES).toBe(fromScripts.REAL_TABLES);
  });
  it("gives identical results for default, shortlist, bundle pattern and replaced inputs", () => {
    for (const [path, overrides] of cases) {
      expect(fromTool.derivedMarks(path, { tables, overrides })).toEqual(fromScripts.derivedMarks(path, { tables, overrides }));
    }
    const marks = fromScripts.derivedMarks("modules/gAudioBundle-9/b/hit-1.ogg", { tables });
    expect(marks.pattern).toEqual(["slotC"]);
    expect(fromScripts.derivedMarks("modules/fake-pack/d/one.ogg", { tables }).default).toEqual(["slotA"]);
    expect(fromScripts.derivedMarks("modules/fake-pack/d/one.ogg", { tables, overrides: { slotA: ["modules/fake-pack/x/else.ogg"] } }).replaced).toContain("slotA");
  });
  it("layers: a file in a saved layer's pool is marked `slot (layer N)`, identically through both entry points (#3922)", () => {
    const layers = { slotA: [{ pool: ["modules/fake-pack/d/two.ogg"] }, { pool: ["modules/fake-pack/d/one.ogg", "modules/fake-pack/d/two.ogg"] }], slotB: [{ pool: ["modules/fake-pack/d/two.ogg"] }] };
    const a = fromScripts.derivedMarks("modules/fake-pack/d/two.ogg", { tables, layers });
    expect(a.layers).toEqual(["slotA (layer 1)", "slotA (layer 2)", "slotB (layer 1)"]);
    expect(fromTool.derivedMarks("modules/fake-pack/d/two.ogg", { tables, layers })).toEqual(a);
    expect(fromScripts.derivedMarks("modules/fake-pack/d/one.ogg", { tables, layers }).layers).toEqual(["slotA (layer 2)"]);
    expect(fromScripts.derivedMarks("modules/fake-pack/d/one.ogg", { tables }).layers).toEqual([]);
    expect(fromScripts.derivedMarks("modules/fake-pack/d/one.ogg", { tables, layers: { slotA: "junk" } }).layers).toEqual([]);
  });
  it("the scripts leaf imports no Foundry global and nothing outside sound-slots", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/sound-marks.mjs", import.meta.url), "utf8");
    expect([...src.matchAll(/^import .* from "(.*)";/gm)].map((m) => m[1])).toEqual(["./sound-slots.mjs"]);
  });
});

// #4172: a supported module's mapped sounds count as default-pool members of their slot (made-up paths).
describe("derivedMarks with mapped sounds (#4172)", () => {
  const M = "modules/fake-pack/m/one.ogg";
  const t = { defaults: { slotA: [], slotB: ["modules/fake-pack/b.ogg"] }, shortlist: {}, matches: () => true, offered: () => true };
  it("a mapped path lists its slot under default, and under replaced when an override replaces the pool", () => {
    const marks = fromScripts.derivedMarks(M, { tables: t, mapped: { slotA: [M], slotB: [] } });
    expect(marks.default).toEqual(["slotA"]);
    expect(marks.replaced).toEqual([]);
    const over = fromScripts.derivedMarks(M, { tables: t, mapped: { slotA: [M] }, overrides: { slotA: ["modules/fake-pack/x.ogg"] } });
    expect(over.default).toEqual(["slotA"]);
    expect(over.replaced).toEqual(["slotA"]);
  });
  it("an encoded mapped name matches the decoded game path once", () => {
    const marks = fromScripts.derivedMarks("modules/fake-pack/m/a b.ogg", { tables: t, mapped: { slotA: ["modules/fake-pack/m/a%20b.ogg"] } });
    expect(marks.default).toEqual(["slotA"]);
  });
  it("without a mapped argument (or an empty one) the result is the old one", () => {
    for (const [path, overrides] of cases) {
      const base = fromScripts.derivedMarks(path, { tables, overrides });
      expect(fromScripts.derivedMarks(path, { tables, overrides, mapped: {} })).toEqual(base);
      expect(fromScripts.derivedMarks(path, { tables, overrides, mapped: undefined })).toEqual(base);
    }
  });
  it("a slot in both the defaults and the mapped list is reported once", () => {
    const marks = fromScripts.derivedMarks("modules/fake-pack/b.ogg", { tables: t, mapped: { slotB: ["modules/fake-pack/b.ogg"] } });
    expect(marks.default).toEqual(["slotB"]);
  });
});
