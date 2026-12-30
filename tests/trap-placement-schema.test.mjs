// #4167: data/schema/trap-placement.schema.json describes the shipped table and mirrors the runtime validator's rules (#756 fields: pack, name, status, reason).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateTrapPlacementTable, rowKey, TRAP_TAGS, TRAP_TRIGGERS } from "../scripts/trap-placement.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const schema = load("data/schema/trap-placement.schema.json");
const table = load("data/trap-placement.json");
const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
const rows = Object.entries(table.traps);

const base = rows.find(([, r]) => r.pack === undefined && r.minCells === undefined)[1];
const offRow = rows.find(([, r]) => r.status === "off")[1];
const onRow = rows.find(([, r]) => r.status === "on")[1];
const wrap = (key, row) => ({ version: 1, traps: { [key]: row } });
const keyOf = (row, fallback = "Made-Up Trap") => (row.pack ? rowKey(row.pack, row.name) : fallback);

describe("the shipped table", () => {
  it("validates against the schema and the runtime validator", () => {
    const ok = validate(table);
    expect(ok, JSON.stringify(validate.errors?.slice(0, 5))).toBe(true);
    expect(validateTrapPlacementTable(table).problems).toEqual([]);
  });
  it("has the rows #756 recorded (a table change must update this deliberately): 123 = 24 original + 90 off + 9 on (#4309 adds Blood Drain)", () => {
    expect(rows).toHaveLength(123);
    expect(rows.filter(([, r]) => r.pack === undefined)).toHaveLength(24);
    const off = rows.filter(([, r]) => r.status === "off");
    expect(off).toHaveLength(90);
    for (const [, r] of off) expect([typeof r.pack, typeof r.name, typeof r.reason]).toEqual(["string", "string", "string"]);
    const on = rows.filter(([, r]) => r.status === "on");
    expect(on).toHaveLength(9);
    for (const [, r] of on) expect(r.reason).toBeUndefined();
  });
});

describe("Ajv and the runtime validator agree on each case", () => {
  const withPackName = { ...offRow };
  const cases = {
    "an off row without a reason": () => { const r = { ...offRow }; delete r.reason; return r; },
    "an on row with a reason": () => ({ ...onRow, reason: "a made-up reason" }),
    "a row with no status and a reason": () => ({ ...base, reason: "a made-up reason" }),
    "pack without name": () => { const r = { ...withPackName }; delete r.name; return r; },
    "name without pack": () => { const r = { ...withPackName }; delete r.pack; return r; },
    "an unknown field": () => ({ ...base, colour: "red" }),
    "a bad status": () => ({ ...onRow, status: "maybe" }),
    "a 5-character reason": () => ({ ...offRow, reason: "abcde" }),
    "an empty pack": () => ({ ...offRow, pack: "" }),
  };
  for (const [label, make] of Object.entries(cases)) {
    it(`rejects ${label}`, () => {
      const row = make();
      const key = keyOf(row);
      expect(validate(wrap(key, row)), "Ajv").toBe(false);
      expect(validateTrapPlacementTable(wrap(key, row)).problems.length, "runtime").toBeGreaterThan(0);
    });
  }
  it("accepts a base row with none of the new fields, an off row with a 6-character reason, and an on row with pack and name", () => {
    for (const row of [base, { ...offRow, reason: "abcdef" }, onRow]) {
      const t = wrap(keyOf(row), row);
      expect(validate(t), JSON.stringify(validate.errors)).toBe(true);
      expect(validateTrapPlacementTable(t).problems).toEqual([]);
    }
  });
});

describe("parity with the runtime validator", () => {
  it("the entry fields equal the runtime field list, and the enums equal TRAP_TAGS / TRAP_TRIGGERS", () => {
    const src = readFileSync(new URL("../scripts/trap-placement.mjs", import.meta.url), "utf8");
    const m = src.match(/\[("tag"[^\]]*)\]\.includes\(k\)/);
    if (!m) throw new Error("the runtime field list moved; update this test");
    const runtime = JSON.parse(`[${m[1]}]`);
    expect(new Set(Object.keys(schema.definitions.entry.properties))).toEqual(new Set(runtime));
    expect(schema.definitions.entry.properties.tag.enum).toEqual([...TRAP_TAGS]);
    expect(schema.definitions.entry.properties.trigger.enum).toEqual([...TRAP_TRIGGERS]);
  });
});
