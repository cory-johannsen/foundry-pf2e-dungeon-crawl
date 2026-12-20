import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { takeOff } from "../scripts/flyer-takeoff.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { setCarryTable } from "../scripts/npc-carry.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { takeoffBoard, DIVE_TABLE, installDiveGlobals } from "./helpers/flyer-takeoff-board.mjs";

// #2917: executing the take-off: Fly straight up in the same square, one action, only when the elevation really changed.
beforeEach(() => { installGlobals(); installDiveGlobals(); setDiveTable(DIVE_TABLE); setCarryTable([]); globalThis.ui = { notifications: { warn: vi.fn() } }; });
afterEach(() => { setDiveTable(null); setCarryTable(null); delete globalThis.fetch; vi.restoreAllMocks(); });

describe("takeOff", () => {
  it("raises a grounded flyer to 10 ft with one token write, in the same square", async () => {
    const { carrier } = takeoffBoard();
    const { x, y } = carrier.token;
    const result = await takeOff(carrier);
    expect(result).toMatchObject({ performed: true });
    expect(result.text).toContain("takes off");
    expect(carrier.token.update).toHaveBeenCalledTimes(1);
    expect(carrier.token.update).toHaveBeenCalledWith({ elevation: 10 });
    expect(carrier.token.elevation).toBe(10);
    expect([carrier.token.x, carrier.token.y]).toEqual([x, y]);
  });
  it("an already airborne creature (re-read fresh) writes nothing and reports not performed", async () => {
    const { carrier } = takeoffBoard({ elevation: 10 });
    const result = await takeOff(carrier);
    expect(result).toMatchObject({ performed: false, skipped: "already airborne" });
    expect(carrier.token.update).not.toHaveBeenCalled();
  });
  it("reads the elevation at execution, not at the offer: airborne by then spends nothing", async () => {
    const { carrier } = takeoffBoard();
    carrier.token.elevation = 10; // lifted between the offer and the execution
    expect((await takeOff(carrier)).performed).toBe(false);
    expect(carrier.token.update).not.toHaveBeenCalled();
  });
  it("a failed token write is reported to the GM and counts as no take-off", async () => {
    const { carrier } = takeoffBoard();
    carrier.token.update = vi.fn(async () => { throw new Error("denied"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await takeOff(carrier);
    expect(result.performed).toBe(false);
    expect(globalThis.ui.notifications.warn).toHaveBeenCalledTimes(1);
    expect(carrier.token.elevation).toBe(0);
  });
  it("goes through setMoverElevation(combatant, 'fly')", async () => {
    const { carrier } = takeoffBoard();
    const raise = vi.fn(async (c) => { c.token.elevation = 10; });
    await takeOff(carrier, { setMoverElevation: raise });
    expect(raise).toHaveBeenCalledWith(carrier, "fly");
  });
});

const ids = (pending) => pending.candidates.map((c) => c.id);
const actionsLeft = (b) => b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").actionsRemaining;

describe("through the decision apply", () => {
  it("take-off spends one action, raises the token, keeps the turn and then offers the dive (start elevation 10)", async () => {
    const b = takeoffBoard();
    const before = await getPendingAgentTurn(b.combat);
    expect(ids(before)).toContain("fly:takeoff");
    expect(ids(before).filter((id) => id.startsWith("npcMove:dive1"))).toEqual([]);
    const next = await applyAgentDecision(b.combat, "npc", "fly:takeoff", "r");
    expect(b.carrier.token.elevation).toBe(10);
    expect(b.carrier.token.update).toHaveBeenCalledTimes(1);
    expect(actionsLeft(b)).toBe(2);
    expect(ids(next)).toContain("npcMove:dive1:approach:pc");
    expect(ids(next)).not.toContain("fly:takeoff");
  });
  it("a write that changes nothing spends no action", async () => {
    const b = takeoffBoard();
    b.carrier.token.update = vi.fn(async () => {}); // resolves, elevation unchanged
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "npc", "fly:takeoff", "r");
    expect(b.carrier.token.elevation).toBe(0);
    expect(actionsLeft(b)).toBe(3);
  });
});
