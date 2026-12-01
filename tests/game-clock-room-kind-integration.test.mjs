import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const appSrc = readFileSync(new URL("../scripts/ui/dungeon-app.mjs", import.meta.url), "utf8");
const sceneSrc = readFileSync(new URL("../scripts/dungeon-scene.mjs", import.meta.url), "utf8");

describe("#785 room-kind resolution time wiring", () => {
  it("resolveCurrentRoom advances game time using the room's attempt count, gated on effectKey", () => {
    expect(appSrc).toMatch(/const attempts = currentRoom\.challenge\?\.attemptsUsed \?\? currentRoom\.puzzle\?\.attemptsUsed \?\? 1;/);
    expect(appSrc).toMatch(/advanceGameTime\(minutesForRoomResolution\(currentRoom\.kind, \{ attempts \}\) \* 60\)/);
  });

  it("resolveCurrentRoom imports minutesForRoomResolution/advanceGameTime from game-clock.mjs", () => {
    expect(appSrc).toMatch(/from "\.\.\/game-clock\.mjs"/);
  });

  it("the safe_rest auto-resolve branch also calls advanceGameTime after markRoomOutcome", () => {
    expect(sceneSrc).toMatch(/await advanceGameTime\(minutesForRoomResolution\(room\.kind, \{ attempts: 1 \}\) \* 60\);/);
  });
});
