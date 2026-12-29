import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { selectTrap } from "../scripts/trap-library.mjs";
import { classifyTrap } from "../scripts/trap-combat.mjs";

function makeStubApi({ hazards, automatableIds = new Set() }) {
  const calls = [];
  return {
    calls,
    async findHazards(opts) {
      calls.push({ method: "findHazards", opts });
      return hazards.filter((h) => {
        if (opts.minLevel != null && h.level < opts.minLevel) return false;
        if (opts.maxLevel != null && h.level > opts.maxLevel) return false;
        return true;
      });
    },
    async classifyHazard({ pack, id }) {
      calls.push({ method: "classifyHazard", pack, id });
      return { automatable: automatableIds.has(id) };
    },
  };
}

describe("selectTrap", () => {
  it("returns null when the compendium has nothing within level tolerance", async () => {
    const api = makeStubApi({ hazards: [] });
    const result = await selectTrap({ api, partyLevel: 5, rng: () => 0 });
    expect(result).toBeNull();
  });

  it("queries at partyLevel + levelOffsetBias, wider tolerance than creature encounters", async () => {
    const api = makeStubApi({ hazards: [] });
    await selectTrap({ api, partyLevel: 5, levelOffsetBias: 2, rng: () => 0 });
    expect(api.calls[0]).toMatchObject({
      method: "findHazards",
      opts: { minLevel: 4, maxLevel: 10 }, // 5+2-3 .. 5+2+3
    });
  });

  it("picks from the level-filtered pool", async () => {
    const hazards = [
      {
        pack: "pf2e.hazards",
        id: "a",
        name: "Hidden Pit",
        level: 5,
        traits: ["trap"],
      },
      {
        pack: "pf2e.hazards",
        id: "b",
        name: "Out of Range",
        level: 20,
        traits: ["trap"],
      },
    ];
    const api = makeStubApi({ hazards, automatableIds: new Set(["a"]) });
    const result = await selectTrap({ api, partyLevel: 5, rng: () => 0 });
    expect(result.id).toBe("a");
  });

  it("prefers automatable candidates when at least one is in range", async () => {
    const hazards = [
      {
        pack: "pf2e.hazards",
        id: "complex",
        name: "Wheel of Misery",
        level: 5,
        traits: ["trap"],
      },
      {
        pack: "pf2e.hazards",
        id: "simple",
        name: "Hidden Pit",
        level: 5,
        traits: ["trap"],
      },
    ];
    const api = makeStubApi({ hazards, automatableIds: new Set(["simple"]) });
    // rng() => 0.99 would pick the last candidate in an unfiltered pool of 2;
    // with automatable-preference filtering there's only one candidate left
    // ('simple'), so any rng value must still land on it.
    const result = await selectTrap({ api, partyLevel: 5, rng: () => 0.99 });
    expect(result.id).toBe("simple");
    expect(result.automatable).toBe(true);
  });

  it("falls back to the full pool (GM-narrated) when nothing in range is automatable", async () => {
    const hazards = [
      {
        pack: "pf2e.hazards",
        id: "complex-a",
        name: "Wheel of Misery",
        level: 5,
        traits: ["trap"],
      },
      {
        pack: "pf2e.hazards",
        id: "complex-b",
        name: "Telekinetic Swarm Trap",
        level: 5,
        traits: ["trap"],
      },
    ];
    const api = makeStubApi({ hazards, automatableIds: new Set() });
    const result = await selectTrap({ api, partyLevel: 5, rng: () => 0 });
    expect(result.id).toBe("complex-a");
    expect(result.automatable).toBe(false);
  });

  it("classifies every in-range candidate exactly once", async () => {
    const hazards = [
      { pack: "pf2e.hazards", id: "a", name: "A", level: 5, traits: ["trap"] },
      { pack: "pf2e.hazards", id: "b", name: "B", level: 5, traits: ["trap"] },
      { pack: "pf2e.hazards", id: "c", name: "C", level: 20, traits: ["trap"] }, // out of range
    ];
    const api = makeStubApi({ hazards, automatableIds: new Set(["a"]) });
    await selectTrap({ api, partyLevel: 5, rng: () => 0 });
    const classifyCalls = api.calls.filter(
      (c) => c.method === "classifyHazard",
    );
    expect(classifyCalls).toHaveLength(2);
    expect(classifyCalls.map((c) => c.id).sort()).toEqual(["a", "b"]);
  });
});

describe("selectTrap with basic-save hazards (#839)", () => {
  const disable = "<p>@Check[thievery|dc:20] to disable</p>";
  const doc = (description, extra = {}) => ({
    system: { details: { disable, isComplex: false }, actions: [] },
    items: [{ type: "action", system: { description: { value: description } } }],
    ...extra,
  });
  const STEAM = doc("<p><strong>Effect</strong> @Damage[3d6[bludgeoning],3d6[fire]] (@Check[reflex|dc:24|basic]) to all creatures within 15 feet.</p>");
  const LATCH = doc("<p><strong>Effect</strong> @Damage[3d12[electricity]] to the triggering creature (@Check[reflex|dc:22|basic] save).</p>");
  const WHEEL = doc("<p>The wheel rolls initiative.</p>");
  const docs = { steam: STEAM, latch: LATCH, wheel: WHEEL };
  const hazards = [
    { pack: "pf2e.hazards", id: "steam", name: "Steam Vents", level: 4, traits: ["trap"] },
    { pack: "pf2e.hazards", id: "latch", name: "Electric Latch Rune", level: 3, traits: ["trap"] },
    { pack: "pf2e.hazards", id: "wheel", name: "Wheel of Misery", level: 6, traits: ["trap"] },
  ];
  const api = {
    findHazards: async ({ minLevel, maxLevel }) =>
      hazards.filter((h) => h.level >= minLevel && h.level <= maxLevel),
    classifyHazard: async ({ id }) => classifyTrap(docs[id]),
  };

  it("can select a basic-save hazard when it is the automatable one in range", async () => {
    // party level 4: all three are in range; only steam + latch are automatable.
    const picks = new Set();
    for (const rng of [0, 0.99]) {
      picks.add((await selectTrap({ api, partyLevel: 4, rng: () => rng })).name);
    }
    expect(picks).toEqual(new Set(["Electric Latch Rune", "Steam Vents"]));
  });

  it("never picks the initiative-rolling hazard while an automatable one is in range", async () => {
    for (const rng of [0, 0.5, 0.99]) {
      expect((await selectTrap({ api, partyLevel: 4, rng: () => rng })).name).not.toBe("Wheel of Misery");
    }
  });
});

// #4138: selectTrap filters the level pool by what the site can hold.
describe("selectTrap with a site (#4138)", () => {
  const H = "0123456789abcdef".slice(0, 14);
  const e = (tag, extra = {}) => ({ tag, textHash: H, reviewer: "reviewed by the test author", ...extra });
  const cell = { gx: 2, gy: 2 };
  const ROOM = { kind: "room", doorCells: [], lockedDoorCells: [], pitBlocks: [], wallCells: [] };
  const hazards = ["Door Thing", "Lock Thing", "Hall Thing", "Pit Thing", "Room Thing", "Never Thing", "Free Thing", "Unlisted Thing"].map((name, i) => ({
    pack: "pf2e.hazards", id: `h${i}`, name, level: 4, traits: ["trap"],
  }));
  const table = new Map([
    ["Door Thing", e("door")], ["Lock Thing", e("lockedDoor")], ["Hall Thing", e("corridor", { minCells: 3 })], ["Pit Thing", e("pit")],
    ["Room Thing", e("room")], ["Never Thing", e("never")], ["Free Thing", e("any")],
  ]);
  const api = (extra = {}) => ({
    findHazards: async ({ minLevel, maxLevel }) => hazards.filter((h) => h.level >= minLevel && h.level <= maxLevel),
    classifyHazard: async () => ({ automatable: true }),
    ...extra,
  });
  const names = async (site, over = {}) => {
    const out = new Set();
    for (let i = 0; i < 40; i++) out.add((await selectTrap({ api: api(over.api), partyLevel: 4, rng: () => i / 40, site }))?.name ?? null);
    return out;
  };
  let setTable;
  beforeAll(async () => {
    ({ setTrapPlacementTable: setTable } = await import("../scripts/trap-placement.mjs"));
  });
  beforeEach(() => setTable(table));
  afterAll(() => setTable(new Map()));

  it("a door trap is never picked for a doorless site", async () => {
    expect(await names(ROOM)).not.toContain("Door Thing");
    expect(await names({ ...ROOM, doorCells: [cell] })).toContain("Door Thing");
  });

  it("a locked-door trap needs a locked door", async () => {
    expect(await names({ ...ROOM, doorCells: [cell] })).not.toContain("Lock Thing");
    expect(await names({ ...ROOM, doorCells: [cell], lockedDoorCells: [cell] })).toContain("Lock Thing");
  });

  it("the corridor pool excludes room-only traps and honours minCells", async () => {
    const hall = await names({ kind: "corridor", corridorCells: 4 });
    expect(hall).toEqual(new Set(["Hall Thing", "Free Thing"]));
    expect(await names({ kind: "corridor", corridorCells: 2 })).toEqual(new Set(["Free Thing"]));
  });

  it("a pit needs a free 2x2 block", async () => {
    expect(await names(ROOM)).not.toContain("Pit Thing");
    expect(await names({ ...ROOM, pitBlocks: [cell] })).toContain("Pit Thing");
  });

  it("a never trap and an unlisted trap are never picked", async () => {
    const all = await names({ kind: "room", doorCells: [cell], lockedDoorCells: [cell], pitBlocks: [cell], wallCells: [cell] });
    expect(all).not.toContain("Never Thing");
    expect(all).not.toContain("Unlisted Thing");
    expect(all).toEqual(new Set(["Door Thing", "Lock Thing", "Pit Thing", "Room Thing", "Free Thing"]));
  });

  it("an empty filtered pool returns null as today", async () => {
    setTable(new Map([["Door Thing", e("door")]]));
    expect(await selectTrap({ api: api(), partyLevel: 4, rng: () => 0, site: ROOM })).toBeNull();
  });

  it("with no table loaded the pool is unfiltered, site or not", async () => {
    setTable(new Map());
    expect(await names(undefined)).toContain("Unlisted Thing");
    expect(await names(ROOM)).toContain("Unlisted Thing");
  });

  // #756: with a table loaded a trap needs an `on` row even when the caller passes no site (changed from #4138, where no site meant no filter).
  it("with a table loaded and no site, a trap with no row is never picked", async () => {
    const got = await names(undefined);
    expect(got).not.toContain("Unlisted Thing");
    expect(got).toContain("Door Thing");
  });

  it("the same seed picks the same trap", async () => {
    const site = { ...ROOM, doorCells: [cell] };
    const a = await selectTrap({ api: api(), partyLevel: 4, rng: () => 0.37, site });
    const b = await selectTrap({ api: api(), partyLevel: 4, rng: () => 0.37, site });
    expect(a.name).toBe(b.name);
  });

  it("a trap whose live text drifted from its pin is not picked, and a matching one is", async () => {
    const hashOf = async ({ name }) => (name === "Free Thing" ? "ffffffffffffff" : H);
    const got = await names(ROOM, { api: { hazardTextHash: hashOf } });
    expect(got).not.toContain("Free Thing");
    expect(got).toContain("Room Thing");
  });

  it("the picked row carries its placement", async () => {
    const pick = await selectTrap({ api: api(), partyLevel: 4, rng: () => 0, site: { kind: "corridor", corridorCells: 5 } });
    expect(pick.placement).toEqual({ tag: "corridor", minCells: 3 });
  });
});

// #756: rows for adventure packs, keyed (pack, name), gated by status.
describe("selectTrap with reviewed rows from several packs (#756)", () => {
  const H = "0123456789abcdef".slice(0, 14);
  const row = (tag, extra = {}) => ({ tag, textHash: H, reviewer: "reviewed by the test author", ...extra });
  const P = "pf2e.a-bestiary";
  const Q = "pf2e.b-bestiary";
  const hz = (pack, id, name, level = 4) => ({ pack, id, name, level, traits: ["trap"] });
  const ROOM = { kind: "room", doorCells: [], lockedDoorCells: [], pitBlocks: [], wallCells: [] };
  let setTable;
  beforeAll(async () => { ({ setTrapPlacementTable: setTable } = await import("../scripts/trap-placement.mjs")); });
  afterAll(() => setTable(new Map()));
  const apiOf = (hazards) => ({
    findHazards: async ({ minLevel, maxLevel }) => hazards.filter((h) => h.level >= minLevel && h.level <= maxLevel),
    classifyHazard: async () => ({ automatable: true }),
  });
  const picks = async (hazards, site = ROOM) => {
    const out = new Set();
    for (let i = 0; i < 40; i++) out.add((await selectTrap({ api: apiOf(hazards), partyLevel: 4, rng: () => i / 40, site }))?.id ?? null);
    return out;
  };

  it("an off row is never picked; a trap with no row is never picked", async () => {
    setTable(new Map([
      ["Live", row("room")],
      [`${P}/Dead`, row("never", { pack: P, name: "Dead", status: "off", reason: "not automatable: the engine cannot run it" })],
    ]));
    const got = await picks([hz("pf2e.hazards", "1", "Live"), hz(P, "2", "Dead"), hz(P, "3", "Norow")]);
    expect(got).toEqual(new Set(["1"]));
  });

  it("a document is loaded for an on row only, never for an off row or a trap with no row", async () => {
    setTable(new Map([["Live", row("room")], [`${P}/Dead`, row("never", { pack: P, name: "Dead", status: "off", reason: "not automatable: the engine cannot run it" })]]));
    const asked = [];
    const api = { ...apiOf([hz("pf2e.hazards", "1", "Live"), hz(P, "2", "Dead"), hz(P, "3", "Norow")]), hazardTextHash: async ({ id }) => { asked.push(id); return H; } };
    await selectTrap({ api, partyLevel: 4, rng: () => 0, site: ROOM });
    expect(asked).toEqual(["1"]);
  });

  it("a pack-qualified row picks the right one of two same-named traps", async () => {
    setTable(new Map([
      [`${P}/Twin`, row("room", { pack: P, name: "Twin" })],
      [`${Q}/Twin`, row("never", { pack: Q, name: "Twin", status: "off", reason: "a duplicate of an earlier on row" })],
    ]));
    expect(await picks([hz(Q, "q", "Twin"), hz(P, "p", "Twin")])).toEqual(new Set(["p"]));
    setTable(new Map([
      [`${P}/Twin`, row("never", { pack: P, name: "Twin", status: "off", reason: "a duplicate of an earlier on row" })],
      [`${Q}/Twin`, row("room", { pack: Q, name: "Twin" })],
    ]));
    expect(await picks([hz(Q, "q", "Twin"), hz(P, "p", "Twin")])).toEqual(new Set(["q"]));
  });

  it("a drifted row disables only itself", async () => {
    setTable(new Map([["Old", row("room")], [`${P}/New`, row("room", { pack: P, name: "New" })]]));
    const api = { ...apiOf([hz("pf2e.hazards", "1", "Old"), hz(P, "2", "New")]), hazardTextHash: async ({ name }) => (name === "Old" ? "ffffffffffffff" : H) };
    const out = new Set();
    for (let i = 0; i < 20; i++) out.add((await selectTrap({ api, partyLevel: 4, rng: () => i / 20, site: ROOM })).id);
    expect(out).toEqual(new Set(["2"]));
  });

  it("with only base rows the pool is exactly the #4138 pool", async () => {
    setTable(new Map([["A", row("room")], ["B", row("pit")], ["C", row("any")]]));
    const got = await picks([hz("pf2e.hazards", "a", "A"), hz("pf2e.hazards", "b", "B"), hz("pf2e.hazards", "c", "C")]);
    expect(got).toEqual(new Set(["a", "c"]));
  });

  it("an empty pool still returns null", async () => {
    setTable(new Map([["A", row("room")]]));
    expect(await selectTrap({ api: apiOf([hz(P, "z", "Z")]), partyLevel: 4, rng: () => 0, site: ROOM })).toBeNull();
  });
});
