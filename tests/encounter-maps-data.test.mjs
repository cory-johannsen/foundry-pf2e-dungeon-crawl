import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import { ENVIRONMENTS } from "../scripts/environments.mjs";
import { parseCatalogue, environmentsWithMaps } from "../scripts/encounter-maps.mjs";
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
  it("returns [] on failure without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadEncounterMaps()).toEqual([]);
  });
});
