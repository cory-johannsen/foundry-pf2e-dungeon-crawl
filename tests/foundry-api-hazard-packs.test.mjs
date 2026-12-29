import { describe, it, expect, vi, beforeEach } from "vitest";

// #756: findHazards searches the packs the placement table names, skips a pack the world lacks without throwing, and hazardTextHash loads each document once.
const { makeFoundryApi } = await import("../scripts/foundry-api.mjs");
const { setTrapPlacementTable } = await import("../scripts/trap-placement.mjs");

const H = "0123456789abcdef".slice(0, 14);
const row = (extra = {}) => ({ tag: "room", textHash: H, reviewer: "reviewed by the test author", ...extra });
const hazard = (id, name) => ({ _id: id, name, type: "hazard", system: { details: { level: { value: 3 } }, traits: { value: ["trap"] } } });

function installGame(packs) {
  const asked = [];
  const docCalls = [];
  globalThis.game = {
    packs: {
      get: (id) => {
        asked.push(id);
        const p = packs[id];
        if (!p) return undefined;
        return { getIndex: async () => p, getDocument: async (docId) => { docCalls.push(`${id}/${docId}`); return { name: "N", system: { details: { description: "<p>text</p>" } }, items: [] }; } };
      },
    },
  };
  return { asked, docCalls };
}

describe("findHazards packs (#756)", () => {
  beforeEach(() => setTrapPlacementTable(new Map()));

  it("with no table it searches pf2e.hazards only", async () => {
    const { asked } = installGame({ "pf2e.hazards": [hazard("a", "A")] });
    const rows = await makeFoundryApi({}).findHazards({});
    expect(asked).toEqual(["pf2e.hazards"]);
    expect(rows.map((r) => r.pack)).toEqual(["pf2e.hazards"]);
  });

  it("with a table it searches the table's packs, base first, and skips a pack the world lacks", async () => {
    setTrapPlacementTable(new Map([
      ["A", row()],
      ["pf2e.x-bestiary/B", row({ pack: "pf2e.x-bestiary", name: "B" })],
      ["pf2e.gone-bestiary/C", row({ pack: "pf2e.gone-bestiary", name: "C" })],
    ]));
    const { asked } = installGame({ "pf2e.hazards": [hazard("a", "A")], "pf2e.x-bestiary": [hazard("b", "B")] });
    const rows = await makeFoundryApi({}).findHazards({});
    expect(asked).toEqual(["pf2e.hazards", "pf2e.x-bestiary", "pf2e.gone-bestiary"]);
    expect(rows.map((r) => `${r.pack}/${r.name}`)).toEqual(["pf2e.hazards/A", "pf2e.x-bestiary/B"]);
  });

  it("an explicit packs argument still wins", async () => {
    setTrapPlacementTable(new Map([["pf2e.x-bestiary/B", row({ pack: "pf2e.x-bestiary", name: "B" })]]));
    const { asked } = installGame({ "pf2e.hazards": [hazard("a", "A")] });
    await makeFoundryApi({}).findHazards({ packs: ["pf2e.hazards"] });
    expect(asked).toEqual(["pf2e.hazards"]);
  });

  it("hazardTextHash loads a document once and returns null for a missing one", async () => {
    const { docCalls } = installGame({ "pf2e.hazards": [] });
    const api = makeFoundryApi({});
    const a = await api.hazardTextHash({ pack: "pf2e.hazards", id: "z1" });
    const b = await api.hazardTextHash({ pack: "pf2e.hazards", id: "z1" });
    expect(a).toMatch(/^[0-9a-f]{14}$/);
    expect(b).toBe(a);
    expect(docCalls).toEqual(["pf2e.hazards/z1"]);
    expect(await api.hazardTextHash({ pack: "pf2e.nowhere", id: "q" })).toBeNull();
  });

  it("a missing document is not cached: a later load of the pack finds it", async () => {
    installGame({});
    const api = makeFoundryApi({});
    expect(await api.hazardTextHash({ pack: "pf2e.late", id: "q" })).toBeNull();
    installGame({ "pf2e.late": [] });
    expect(await api.hazardTextHash({ pack: "pf2e.late", id: "q" })).toMatch(/^[0-9a-f]{14}$/);
  });
});
