import { describe, it, expect, beforeEach, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const {
  TRAP_TAGS, validateTrapPlacementTable, setTrapPlacementTable, getTrapPlacementTable, placementFor, siteSatisfies,
  trapDescriptionText, trapTextHash, resetTrapDriftWarnings, loadTrapPlacementTable,
} = await import("../scripts/trap-placement.mjs");

const SHIPPED = JSON.parse(readFileSync(new URL("../data/trap-placement.json", import.meta.url), "utf8"));
const PACK = checkPf2eDataDir();
const hash = "0123456789abcdef".slice(0, 14);
const entry = (tag, extra = {}) => ({ tag, trigger: "walk", textHash: hash, reviewer: "reviewed by the test author", ...extra }); // #4140: every entry carries a trigger

describe("the shipped table (#4138)", () => {
  it("validates with no problems and uses only known tags", () => {
    const { ok, entries, problems } = validateTrapPlacementTable(SHIPPED);
    expect(problems).toEqual([]);
    expect(ok).toBe(true);
    for (const e of entries.values()) expect(TRAP_TAGS).toContain(e.tag);
    expect(TRAP_TAGS).toHaveLength(8);
  });

  it("Poisoned Dart Gallery carries a corridor minimum, no other entry does", () => {
    const { entries } = validateTrapPlacementTable(SHIPPED);
    expect(entries.get("Poisoned Dart Gallery")).toMatchObject({ tag: "corridor", minCells: 6 });
    expect([...entries].filter(([, e]) => e.minCells !== undefined).map(([n]) => n)).toEqual(["Poisoned Dart Gallery"]);
  });
});

describe.skipIf(PACK.missing || !PACK.ok)("the hash ratchet against the pinned pack", () => {
  const dir = `${PACK.packsDir}/hazards`;
  const traps = PACK.ok
    ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8"))).filter((d) => (d.system?.traits?.value ?? []).includes("trap"))
    : [];

  it("every trap-tagged hazard in the pack has an entry whose hash still matches", () => {
    expect(traps).toHaveLength(24);
    for (const doc of traps) {
      const e = SHIPPED.traps[doc.name];
      expect(e, `${doc.name} has no entry`).toBeTruthy();
      expect(trapTextHash(doc), `${doc.name} text changed: re-pin with tools/gen-trap-placement.mjs after review`).toBe(e.textHash);
    }
    expect(Object.keys(SHIPPED.traps).sort()).toEqual(traps.map((d) => d.name).sort());
  });

  it("a changed pack text fails the hash ratchet", () => {
    const doc = structuredClone(traps.find((d) => d.name === "Hidden Pit"));
    doc.system.details.description += "<p>It is also in every hallway.</p>";
    expect(trapTextHash(doc)).not.toBe(SHIPPED.traps["Hidden Pit"].textHash);
    const action = structuredClone(traps.find((d) => d.name === "Hidden Pit"));
    action.items.find((i) => i.type === "action").system.description.value += " Anywhere.";
    expect(trapTextHash(action)).not.toBe(SHIPPED.traps["Hidden Pit"].textHash);
  });

  it("a live Collection of items hashes like the pack array", () => {
    const doc = traps.find((d) => d.name === "Poisoned Dart Gallery");
    const live = { ...doc, items: { contents: [...doc.items].reverse() } };
    expect(trapTextHash(live)).toBe(trapTextHash(doc));
    expect(trapDescriptionText(doc)).toContain("Continuous Barrage");
  });
});

describe("the validator", () => {
  it("rejects an unknown tag, a missing hash, minCells on a non-corridor tag", () => {
    const { ok, entries, problems } = validateTrapPlacementTable({
      traps: { A: entry("moat"), B: { tag: "room", reviewer: "reviewed by the test author" }, C: entry("room", { minCells: 4 }), D: entry("corridor", { minCells: 4 }) },
    });
    expect(ok).toBe(false);
    expect([...entries.keys()]).toEqual(["D"]);
    expect(problems).toHaveLength(4) // #4140: B also lacks a trigger;
    expect(problems.join("|")).toMatch(/A: tag must be one of/);
    expect(problems.join("|")).toMatch(/B: textHash/);
    expect(problems.join("|")).toMatch(/C: minCells belongs to the corridor tag only/);
  });

  it("rejects a table that is not an object with traps", () => {
    expect(validateTrapPlacementTable(null).ok).toBe(false);
    expect(validateTrapPlacementTable({ entries: [] }).ok).toBe(false);
  });
});

describe("placementFor", () => {
  beforeEach(() => resetTrapDriftWarnings());
  const table = new Map([["Pit X", entry("pit")], ["Gal X", entry("corridor", { minCells: 5 })]]);

  it("returns the tag, and minCells when the entry has one", () => {
    expect(placementFor({ name: "Pit X" }, table)).toEqual({ tag: "pit" });
    expect(placementFor({ name: "Gal X", hash }, table)).toEqual({ tag: "corridor", minCells: 5 });
  });

  it("returns null for a missing entry", () => {
    expect(placementFor({ name: "Nope" }, table)).toBeNull();
  });

  it("returns null for a drifted hash and reports it once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(placementFor({ name: "Pit X", hash: "ffffffffffffff" }, table)).toBeNull();
    expect(placementFor({ name: "Pit X", hash: "ffffffffffffff" }, table)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("siteSatisfies", () => {
  const cell = { gx: 1, gy: 1 };
  const room = { kind: "room", doorCells: [cell], lockedDoorCells: [], pitBlocks: [cell], wallCells: [cell] };
  const bare = { kind: "room", doorCells: [], lockedDoorCells: [], pitBlocks: [], wallCells: [] };
  const hall = (n) => ({ kind: "corridor", corridorCells: n });
  const ok = (tag, site, extra) => siteSatisfies({ tag, ...extra }, site);

  it("door needs doors, lockedDoor needs locked doors, in a room only", () => {
    expect(ok("door", room)).toBe(true);
    expect(ok("door", bare)).toBe(false);
    expect(ok("door", hall(9))).toBe(false);
    expect(ok("door", { ...hall(9), doorCells: [cell] })).toBe(false);
    expect(ok("lockedDoor", room)).toBe(false);
    expect(ok("lockedDoor", { ...room, lockedDoorCells: [cell] })).toBe(true);
  });

  it("pit needs a free 2x2 in a room and never fits a corridor", () => {
    expect(ok("pit", room)).toBe(true);
    expect(ok("pit", bare)).toBe(false);
    expect(ok("pit", { ...hall(9), pitBlocks: [cell] })).toBe(false);
  });

  it("corridor needs a corridor of at least minCells", () => {
    expect(ok("corridor", hall(6), { minCells: 6 })).toBe(true);
    expect(ok("corridor", hall(5), { minCells: 6 })).toBe(false);
    expect(ok("corridor", hall(1))).toBe(true);
    expect(ok("corridor", room)).toBe(false);
  });

  it("room, wallAdjacent, any, never", () => {
    expect(ok("room", room)).toBe(true);
    expect(ok("room", hall(9))).toBe(false);
    expect(ok("wallAdjacent", room)).toBe(true);
    expect(ok("wallAdjacent", bare)).toBe(false);
    expect(ok("any", bare)).toBe(true);
    expect(ok("any", hall(1))).toBe(true);
    expect(ok("never", room)).toBe(false);
    expect(ok("never", hall(9))).toBe(false);
  });

  it("no placement or no site satisfies nothing", () => {
    expect(siteSatisfies(null, room)).toBe(false);
    expect(siteSatisfies({ tag: "any" }, null)).toBe(false);
  });
});

describe("the table seam", () => {
  it("setTrapPlacementTable takes a Map, pairs or an object", () => {
    setTrapPlacementTable({ A: entry("room") });
    expect(getTrapPlacementTable().get("A").tag).toBe("room");
    setTrapPlacementTable([["B", entry("any")]]);
    expect(getTrapPlacementTable().has("B")).toBe(true);
    setTrapPlacementTable(new Map());
    expect(getTrapPlacementTable().size).toBe(0);
  });

  it("a failed fetch leaves the table empty and logs", async () => {
    setTrapPlacementTable(new Map());
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await loadTrapPlacementTable();
    expect(getTrapPlacementTable().size).toBe(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    delete globalThis.fetch;
  });

  it("a good fetch loads the validated entries once", async () => {
    setTrapPlacementTable(new Map());
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => SHIPPED }));
    await loadTrapPlacementTable();
    await loadTrapPlacementTable();
    expect(getTrapPlacementTable().size).toBe(24);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    setTrapPlacementTable(new Map());
    delete globalThis.fetch;
  });
});
