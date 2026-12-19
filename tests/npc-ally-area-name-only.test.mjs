import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { nameOnlyMatchLists, loadAllyAreaTable, setAllyAreaTable, validateAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";

// #2468: a `nameMatches` list with only names (no 16-character pack id) is flagged, so a rename gap cannot ship again.
const shipped = JSON.parse(readFileSync(new URL("../data/npc-ally-area-effects.json", import.meta.url), "utf8"));
const entry = (key, value) => ({ key, name: key, filters: [{ type: "ancestryOrTrait", value: ["x"] }, { type: "nameMatches", value }] });

describe("nameOnlyMatchLists", () => {
  it("names a name-only list by its entry key", () => {
    const out = nameOnlyMatchLists([entry("ally-area|swarm", ["Vescavor Swarm", "Damned Vescavor Swarm"])]);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("ally-area|swarm");
  });
  it("passes a list with a pack id, and an entry with no nameMatches filter", () => {
    expect(nameOnlyMatchLists([entry("a", ["Vescavor Swarm", "ksJuhQGIyTejZYWS"]), { key: "b", filters: [{ type: "living", value: true }] }])).toEqual([]);
  });
  it("a 15- or 17-character value is not a pack id", () => {
    expect(nameOnlyMatchLists([entry("a", ["ksJuhQGIyTejZYW"]), entry("b", ["ksJuhQGIyTejZYWSx"])])).toHaveLength(2);
  });
  it("the shipped table has no name-only list (Chaotic Spawning and Commanding Shout both carry ids)", () => {
    expect(nameOnlyMatchLists(validateAllyAreaTable(shipped).entries)).toEqual([]);
  });
});

describe("loadAllyAreaTable warns, and still loads, a name-only entry", () => {
  afterEach(() => { setAllyAreaTable(null); vi.restoreAllMocks(); delete globalThis.fetch; });
  it("logs one warning per list and keeps the entry", async () => {
    const raw = structuredClone(shipped);
    const spawning = raw.entries.find((e) => e.name === "Chaotic Spawning");
    spawning.filters.find((f) => f.type === "nameMatches").value = ["Vescavor Swarm", "Damned Vescavor Swarm"];
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    setAllyAreaTable(null);
    const table = await loadAllyAreaTable();
    expect(table.some((e) => e.name === "Chaotic Spawning")).toBe(true);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("#2468"))).toHaveLength(1);
  });
  it("logs nothing for the shipped table", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => shipped }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setAllyAreaTable(null);
    await loadAllyAreaTable();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("#2468"))).toEqual([]);
  });
});
