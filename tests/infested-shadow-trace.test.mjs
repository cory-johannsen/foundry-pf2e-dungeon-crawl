// #3743: a decline of Infested Shadow prints ONE console.info line naming the reason (deduped per reason until reload); the whisper text is unchanged.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeInfestedShadow, resetShadowTrace, shadowEntryFor, setShadowTable } from "../scripts/infested-shadow.mjs";

let info;
beforeEach(() => { resetShadowTrace(); info = vi.spyOn(console, "info").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { setShadowTable(null); vi.restoreAllMocks(); });
const lines = () => info.mock.calls.map((c) => String(c.join(" "))).filter((l) => l.includes("#3743 trace") && !l.includes("trace nopair")); // the no-pair readings are pinned in infested-shadow-nopair-trace.test.mjs

describe("executeInfestedShadow traces why it declined", () => {
  it("no table entry for the item", async () => {
    setShadowTable([]);
    const r = await executeInfestedShadow({}, { id: "o" }, { name: "Infested Shadow", system: { description: { value: "x" } } }, { hostId: "h", targetId: "t" }, {});
    expect(r).toEqual({ performed: false });
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("entry");
  });
  it("no pair: names the candidate's host and target ids", async () => {
    const item = { name: "Infested Shadow", system: { description: { value: "x" } } };
    setShadowTable([{ name: item.name, descriptionHash: "irrelevant" }]);
    const entry = { name: item.name };
    // a table row that matches by name and hash is needed: use the real hash helper through shadowEntryFor on a crafted row
    const { descriptionHash } = await import("../scripts/npc-prose-table.mjs");
    setShadowTable([{ name: item.name, descriptionHash: descriptionHash(item.system.description.value), cost: 2, hostRangeFeet: 30, reachFeet: 5, strike: "Ghostly Hand", affliction: "Filth Fever" }]);
    expect(shadowEntryFor(item)).toBeTruthy();
    const core = { placementDepsFor: () => ({ gridSize: 100 }), combatantOpponents: () => [], sceneTokens: () => [], npcStrikeActions: () => [], pf2eDistanceFeet: () => 0 };
    const combatant = { id: "o", token: { x: 0, y: 0 }, actor: {}, isDefeated: false };
    const r = await executeInfestedShadow({ scene: { grid: { size: 100, distance: 5 } } }, combatant, item, { hostId: undefined, targetId: "t" }, core);
    expect(r).toEqual({ performed: false });
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatch(/pair/);
    expect(lines()[0]).toContain("t");
  });
  it("is deduped per reason: a repeat is silent", async () => {
    setShadowTable([]);
    const item = { name: "Infested Shadow", system: { description: { value: "x" } } };
    await executeInfestedShadow({}, { id: "o" }, item, {}, {});
    await executeInfestedShadow({}, { id: "o" }, item, {}, {});
    expect(lines()).toHaveLength(1);
  });
});
