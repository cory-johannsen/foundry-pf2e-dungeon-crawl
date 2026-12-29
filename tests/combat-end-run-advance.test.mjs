// #4194: a finished combat advances the run only when its room is the run's current room.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { combatIsRunsCurrentRoom, resolveRoomIfCurrent } from "../scripts/dungeon-runner.mjs";

describe("combatIsRunsCurrentRoom", () => {
  it("matches the current room; a different room does not", () => {
    expect(combatIsRunsCurrentRoom("r2", { currentRoomId: "r2" })).toBe(true);
    expect(combatIsRunsCurrentRoom("r3", { currentRoomId: "r2" })).toBe(false);
  });
  it("a null slot, a null run state or a run with no current room is false", () => {
    expect(combatIsRunsCurrentRoom(null, { currentRoomId: "r2" })).toBe(false);
    expect(combatIsRunsCurrentRoom("r2", null)).toBe(false);
    expect(combatIsRunsCurrentRoom("r2", {})).toBe(false);
    expect(combatIsRunsCurrentRoom(undefined, { currentRoomId: undefined })).toBe(false);
  });
  it("the string form of a missing id never matches", () => {
    expect(combatIsRunsCurrentRoom(null, { currentRoomId: "null" })).toBe(false);
    expect(combatIsRunsCurrentRoom("undefined", {})).toBe(false);
  });
  it("numeric and string ids compare equal", () => {
    expect(combatIsRunsCurrentRoom(2, { currentRoomId: "2" })).toBe(true);
    expect(combatIsRunsCurrentRoom("2", { currentRoomId: 2 })).toBe(true);
  });
});

describe("resolveRoomIfCurrent", () => {
  const scene = { id: "S1" };
  const mk = (state) => ({ getRunState: vi.fn(() => state), resolveCurrentRoom: vi.fn(async () => {}) });
  it("a combat of another room calls nothing but the run-state read", async () => {
    const d = mk({ currentRoomId: "r2" });
    expect(await resolveRoomIfCurrent({ outcome: "victory", dungeonSlot: "r5", scene }, d)).toBe(false);
    expect(d.resolveCurrentRoom).not.toHaveBeenCalled();
  });
  it("no run state does nothing", async () => {
    const d = mk(null);
    expect(await resolveRoomIfCurrent({ outcome: "victory", dungeonSlot: "r2", scene }, d)).toBe(false);
    expect(d.resolveCurrentRoom).not.toHaveBeenCalled();
  });
  it("no dungeonSlot (a scratch or standalone combat) does nothing and reads no run state", async () => {
    const d = mk({ currentRoomId: "r2" });
    expect(await resolveRoomIfCurrent({ outcome: "victory", dungeonSlot: null, scene }, d)).toBe(false);
    expect(await resolveRoomIfCurrent(null, d)).toBe(false);
    expect(d.getRunState).not.toHaveBeenCalled();
    expect(d.resolveCurrentRoom).not.toHaveBeenCalled();
  });
  it("a matching combat resolves once with (victory, { scene })", async () => {
    const d = mk({ currentRoomId: "r2" });
    expect(await resolveRoomIfCurrent({ outcome: "victory", dungeonSlot: "r2", scene }, d)).toBe(true);
    expect(d.getRunState).toHaveBeenCalledWith("S1");
    expect(d.resolveCurrentRoom).toHaveBeenCalledTimes(1);
    expect(d.resolveCurrentRoom).toHaveBeenCalledWith(true, { scene });
  });
  it("a defeat passes false", async () => {
    const d = mk({ currentRoomId: "r2" });
    await resolveRoomIfCurrent({ outcome: "defeat", dungeonSlot: "r2", scene }, d);
    expect(d.resolveCurrentRoom).toHaveBeenCalledWith(false, { scene });
  });
  it("a result with no scene does nothing", async () => {
    const d = mk({ currentRoomId: "r2" });
    expect(await resolveRoomIfCurrent({ outcome: "victory", dungeonSlot: "r2", scene: null }, d)).toBe(false);
  });
});

describe("module.mjs wiring (source pin)", () => {
  it("onCombatAutoResolved delegates to resolveRoomIfCurrent with the real getRunState and resolveCurrentRoom", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/async function onCombatAutoResolved\(result\) \{[^}]*await resolveRoomIfCurrent\(result, \{ getRunState, resolveCurrentRoom \}\);/);
  });
});
