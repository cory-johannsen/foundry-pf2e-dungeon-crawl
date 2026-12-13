import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import { ENVIRONMENTS } from "../scripts/environments.mjs";
import { parseCatalogue, parseCatalogueWithProblems, environmentsWithMaps } from "../scripts/encounter-maps.mjs";
import { loadEncounterMaps } from "../scripts/data-loader.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));

describe("data/encounter-maps.json", () => {
  const schema = load("data/schema/encounter-maps.schema.json");
  const json = load("data/encounter-maps.json");

  it("validates against its schema", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    validate(json);
    expect((validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`)).toEqual([]);
  });
  it("has unique ids and every file exists", () => {
    const ids = json.maps.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of json.maps) {
      expect(m.file).toBe(`assets/encounter-maps/${m.id}.webp`);
      expect(existsSync(new URL(`../${m.file}`, import.meta.url)), m.file).toBe(true);
    }
  });
  it("#1928: is data version 2", () => {
    expect(json.version).toBe(2);
  });
  it("#2414: batch 1 maps ship at least one forbidden zone", () => {
    for (const id of ["alpine-meadow-tarn", "summit-plateau", "desert-basin", "crystal-cavern-stream"]) {
      expect(json.maps.find((m) => m.id === id).forbiddenZones?.length ?? 0, id).toBeGreaterThan(0);
    }
  });
  it("#1928: the schema accepts good zones and rejects a malformed one", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withZones = (forbiddenZones) => ({ version: 2, maps: [{ ...json.maps[0], forbiddenZones }] });
    expect(validate(withZones([{ x: 2, y: 3, w: 4, h: 2, note: "pillar" }, { points: [[1, 1], [5, 1], [3, 4]] }])), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ x: 1, y: 1, w: 0, h: 2 }, { x: -1, y: 1, w: 2, h: 2 }, { points: [[1, 1], [2, 2]] }, { points: [[1, 1], [2, 2], [3]] }, { x: 1, y: 1, w: 2, h: 2, extra: 1 }, { x: 1, y: 1, w: 2, h: 2, points: [[1, 1], [2, 2], [3, 3]] }, {}]) {
      expect(validate(withZones([bad])), JSON.stringify(bad)).toBe(false);
    }
  });
  it("#2414: the schema accepts walls booleans and rejects other values", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withZones = (forbiddenZones) => ({ version: 2, maps: [{ ...json.maps[0], forbiddenZones }] });
    expect(validate(withZones([{ x: 1, y: 1, w: 1, h: 1, walls: false }, { points: [[1, 1], [5, 1], [3, 4]], walls: true }])), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ x: 1, y: 1, w: 1, h: 1, walls: "no" }, { points: [[1, 1], [5, 1], [3, 4]], walls: 0 }]) expect(validate(withZones([bad])), JSON.stringify(bad)).toBe(false);
  });
  it("#2414: the real catalogue loads through parseCatalogueWithProblems with no problems", () => {
    const r = parseCatalogueWithProblems(json.maps);
    expect(r.problems).toEqual([]);
    expect(r.maps).toHaveLength(json.maps.length);
  });
  it("only uses known environments", () => {
    for (const m of json.maps) for (const e of m.environments) expect(ENVIRONMENTS, m.id).toContain(e);
  });
  it("parses without loss and covers every Environment", () => {
    const cat = parseCatalogue(json.maps);
    expect(cat).toHaveLength(json.maps.length);
    expect(environmentsWithMaps(cat)).toEqual(ENVIRONMENTS);
  });
});

describe("loadEncounterMaps", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("returns the parsed catalogue", async () => {
    const json = load("data/encounter-maps.json");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => json })));
    expect(await loadEncounterMaps()).toHaveLength(json.maps.length);
  });
  it("#1928: a bad zone is dropped with one warning, the map still loads", async () => {
    const json = load("data/encounter-maps.json");
    const maps = [{ ...json.maps[0], forbiddenZones: [{ x: 1, y: 1, w: 2, h: 2 }, { x: 99, y: 1, w: 2, h: 2 }] }];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ version: 2, maps }) })));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await loadEncounterMaps();
    expect(out).toHaveLength(1);
    expect(out[0].forbiddenZones).toEqual([{ kind: "rect", x: 1, y: 1, w: 2, h: 2, walls: true }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/pf2e-dungeon-crawl \| #1928: map .*forbidden zone 1/);
    warn.mockRestore();
  });
  it("returns [] on failure without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadEncounterMaps()).toEqual([]);
  });
});
