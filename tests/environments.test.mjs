import { describe, it, expect } from "vitest";
import { ENVIRONMENTS, ADJACENCY, normalizeEnvironment, buildEnvironmentLookup, environmentsFor,
  creatureFitsEnvironment, widenEnvironments, pickRandomEnvironment, normalizeEnvironmentList, roomTerrainFor } from "../scripts/environments.mjs";

describe("vocabulary", () => {
  it("adjacency lists are valid, non-self, for every environment", () => {
    for (const e of ENVIRONMENTS) {
      expect(ADJACENCY[e], e).toBeDefined();
      for (const a of ADJACENCY[e]) { expect(ENVIRONMENTS).toContain(a); expect(a).not.toBe(e); }
    }
    expect(Object.keys(ADJACENCY).sort()).toEqual([...ENVIRONMENTS].sort());
  });
  it("normalizeEnvironment", () => {
    expect(normalizeEnvironment("swamp")).toBe("swamp");
    for (const bad of ["", "none", "Swamp", "any", null, undefined, 3]) expect(normalizeEnvironment(bad)).toBeNull();
  });
});

const art = [
  { id: "a__gob", pack: "pf2e.x", docId: "D1" },
  { id: "a__frog", pack: "pf2e.x", docId: "D2" },
  { id: "a__zombie", pack: "pf2e.x", docId: "D3" },
  { id: "a__bad", pack: "pf2e.x", docId: "D4" },
];
const map = { version: 1, creatures: { a__gob: ["forest", "cave"], a__frog: ["swamp"], a__zombie: ["any"], a__bad: ["lava", "swamp"] } };
const lookup = buildEnvironmentLookup(art, map);

describe("lookup and fit", () => {
  it("keys by pack:docId, drops invalid ids", () => {
    expect(environmentsFor({ pack: "pf2e.x", id: "D1" }, lookup)).toEqual(["forest", "cave"]);
    expect(environmentsFor({ pack: "pf2e.x", id: "D4" }, lookup)).toEqual(["swamp"]);
    expect(environmentsFor({ pack: "pf2e.x", id: "ZZ" }, lookup)).toBeNull();
  });
  it("fits mapped, any; excludes unmapped", () => {
    expect(creatureFitsEnvironment({ pack: "pf2e.x", id: "D1" }, "cave", lookup)).toBe(true);
    expect(creatureFitsEnvironment({ pack: "pf2e.x", id: "D1" }, "swamp", lookup)).toBe(false);
    expect(creatureFitsEnvironment({ pack: "pf2e.x", id: "D3" }, "desert", lookup)).toBe(true);
    expect(creatureFitsEnvironment({ pack: "pf2e.x", id: "ZZ" }, "desert", lookup)).toBe(false);
  });
  it("tolerates a missing/malformed map", () => {
    expect(buildEnvironmentLookup(art, null).size).toBe(0);
    expect(buildEnvironmentLookup(art, { creatures: "x" }).size).toBe(0);
    expect(buildEnvironmentLookup(null, map).size).toBe(0);
  });
});

describe("widenEnvironments", () => {
  it("strict then adjacent", () => {
    expect(widenEnvironments("swamp")).toEqual([["swamp"], ["swamp", "forest", "underwater"]]);
    expect(widenEnvironments("planar")).toEqual([["planar"], ["planar"]]);
  });
});

describe("pickRandomEnvironment", () => {
  const big = buildEnvironmentLookup(
    [...Array(30).keys()].map((i) => ({ id: `c${i}`, pack: "p", docId: `d${i}` })),
    { creatures: Object.fromEntries([...Array(30).keys()].map((i) => [`c${i}`, [i < 27 ? "forest" : "desert"]])) },
  );
  it("deterministic per seed, only environments with creatures, weighted", () => {
    expect(pickRandomEnvironment("seed-1", big)).toBe(pickRandomEnvironment("seed-1", big));
    const picks = Array.from({ length: 400 }, (_, i) => pickRandomEnvironment(`s${i}`, big));
    expect(new Set(picks)).toEqual(new Set(["forest", "desert"]));
    expect(picks.filter((p) => p === "forest").length).toBeGreaterThan(picks.filter((p) => p === "desert").length * 3);
  });
  it("null when nothing is mapped", () => { expect(pickRandomEnvironment("s", new Map())).toBeNull(); });
});

describe("widenEnvironments inherited keys", () => {
  it("does not throw or use prototype members", () => {
    expect(widenEnvironments("constructor")).toEqual([["constructor"], ["constructor"]]);
    expect(widenEnvironments("toString")).toEqual([["toString"], ["toString"]]);
  });
});

describe("environment lists (#1296)", () => {
  it("normalizeEnvironmentList", () => {
    expect(normalizeEnvironmentList("swamp")).toEqual(["swamp"]);
    expect(normalizeEnvironmentList(["swamp", "bogus", "swamp", "forest"])).toEqual(["swamp", "forest"]);
    for (const bad of [[], "", null, 3, ["bogus"]]) expect(normalizeEnvironmentList(bad)).toBeNull();
  });
  it("widenEnvironments accepts a list", () => {
    const steps = widenEnvironments(["forest", "swamp"]);
    expect(steps[0]).toEqual(["forest", "swamp"]);
    expect(steps[1]).toEqual(expect.arrayContaining(["forest", "swamp", "plains", "mountain", "underwater"]));
    expect(new Set(steps[1]).size).toBe(steps[1].length);
    expect(steps[1].slice(0, 2)).toEqual(["forest", "swamp"]);
  });
  it("widenEnvironments string is unchanged", () => {
    expect(widenEnvironments("forest")).toEqual([["forest"], ["forest", "swamp", "plains", "mountain"]]);
  });
});

describe("seededRng (#1296)", () => {
  it("is deterministic per seed and in [0,1)", async () => {
    const { seededRng } = await import("../scripts/environments.mjs");
    const a = seededRng("x"), b = seededRng("x"), c = seededRng("y");
    const sa = [a(), a(), a()], sb = [b(), b(), b()];
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual([c(), c(), c()]);
    for (const v of sa) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
    expect(new Set(sa).size).toBe(3);
  });
});

import { OUTDOOR_ENVIRONMENTS, INDOOR_ENVIRONMENTS, isOutdoorMap } from "../scripts/environments.mjs";

describe("isOutdoorMap (#1459)", () => {
  it("the outdoor and indoor lists partition ENVIRONMENTS exactly", () => {
    expect([...OUTDOOR_ENVIRONMENTS, ...INDOOR_ENVIRONMENTS].sort()).toEqual([...ENVIRONMENTS].sort());
    expect(OUTDOOR_ENVIRONMENTS.filter((e) => INDOOR_ENVIRONMENTS.includes(e))).toEqual([]);
  });
  it.each(["forest", "swamp", "desert", "urban", "mountain", "arctic", "plains"])("%s is outdoor", (e) => {
    expect(isOutdoorMap({ environments: [e] })).toBe(true);
  });
  it.each(["cave", "underground-ruin", "underwater", "planar"])("%s is not outdoor", (e) => {
    expect(isOutdoorMap({ environments: [e] })).toBe(false);
  });
  it("mixed outdoor plus indoor is not outdoor; several outdoor is", () => {
    expect(isOutdoorMap({ environments: ["forest", "cave"] })).toBe(false);
    expect(isOutdoorMap({ environments: ["forest", "plains"] })).toBe(true);
  });
  it("empty, missing, unknown and non-array values are not outdoor and never throw", () => {
    for (const m of [{ environments: [] }, {}, { environments: ["nonsense"] }, { environments: "forest" },
      { environments: null }, null, undefined, "x", 5]) {
      expect(isOutdoorMap(m)).toBe(false);
    }
  });
});

describe("roomTerrainFor (#1393)", () => {
  it("is mud for swamp or a list containing swamp", () => {
    expect(roomTerrainFor("swamp")).toBe("mud");
    expect(roomTerrainFor(["forest", "swamp"])).toBe("mud");
  });
  it("is null otherwise and never throws", () => {
    for (const v of [["forest"], "underwater", null, undefined, 42, [], {}]) expect(roomTerrainFor(v)).toBeNull();
  });
});
