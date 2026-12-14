import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { getPendingAgentTurn, executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { validateMoveSaveTable, setMoveSaveTable, getMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2380 wiring: the move-save descriptor is part of the movement descriptor chain, and the reviewed table is loaded on both
// paths the chain is read on (the agent's offer list and the executor), like the strike-save and fire tables.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = read("data/npc-move-save-abilities.json");
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const { entries } = validateMoveSaveTable(raw);
const heavy = () => { const f = slice.find((s) => s.name === "Heavy Stride"); return Object.assign(structuredClone({ ...f.item, id: "hs1" }), { slug: "heavy-stride", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }); };

let fetched;
beforeEach(() => {
  installGlobals();
  fetched = [];
  setMoveSaveTable(null);
  globalThis.fetch = vi.fn(async (url) => {
    fetched.push(String(url));
    return String(url).includes("npc-move-save-abilities") ? { ok: true, json: async () => raw } : { ok: false, status: 404, json: async () => ({}) };
  });
});
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); delete globalThis.fetch; });

describe("npcMoveDescriptorFor reads the move-save table", () => {
  it("a reviewed move-through-save item gets its descriptor, and none without the table", () => {
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [heavy()] });
    const combat = makeCombat(mover, [], { picks: [], actionsRemaining: 3 });
    expect(npcMoveDescriptorFor(combat, mover, heavy())).toBeNull();
    setMoveSaveTable(entries);
    const d = npcMoveDescriptorFor(combat, mover, heavy());
    expect(d?.plan.kind).toBe("move");
    expect(d.plan.moveSave.entry.name).toBe("Heavy Stride");
  });
});

describe("the table is loaded on both paths the descriptor is read on", () => {
  it("the executor path loads it before it looks for the descriptor", async () => {
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [heavy()] });
    const combat = makeCombat(mover, [], { picks: [], actionsRemaining: 3 });
    await executeNpcMoveCandidate(combat, mover, { itemId: "hs1" });
    expect(fetched.some((u) => u.includes("npc-move-save-abilities"))).toBe(true);
    expect(getMoveSaveTable()).toHaveLength(18);
  });
  it("the agent's offer path loads it before it builds the move entries", async () => {
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [heavy()] });
    const foe = makeCombatant({ id: "pc", gx: 4, gy: 1, disposition: 1 });
    foe.token.elevation = 0;
    const combat = makeCombat(mover, [foe], { picks: [], actionsRemaining: 3, width: 24 });
    combat.turns = [mover, foe];
    await getPendingAgentTurn(combat);
    expect(fetched.some((u) => u.includes("npc-move-save-abilities"))).toBe(true);
  });
});
