import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const src = readFileSync(new URL("../scripts/dungeon-scene.mjs", import.meta.url), "utf8");

describe("#785 corridor-time wiring in dungeon-scene.mjs", () => {
  it("buildPopulateAndUnlockGraphNode persists corridor length at build time", () => {
    expect(src).toMatch(/recordCorridorLengthFeet\(\s*scene\.id,\s*room\.id,\s*corridorLengthFeetFromSegments\(corridorSegments, transitCells\),?\s*\)/);
  });

  it("handleDungeonDoorOpened advances game time using the entered room's corridorLengthFeet", () => {
    expect(src).toMatch(/feetToMinutesAtSlowestSpeed\(room\?\.corridorLengthFeet \?\? 0, partyMembers\)/);
    expect(src).toMatch(/advanceGameTime\(/);
  });

  it("imports the game-clock helpers it uses", () => {
    expect(src).toMatch(/from "\.\/game-clock\.mjs"/);
  });
});
