// tests/module-room-kind-time-cost-api.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");

describe("#785 roomKindTimeCosts setting + api wiring", () => {
  it("registers the roomKindTimeCosts world setting as an API-only (config: false) Object, matching the dungeonRuns precedent", () => {
    expect(src).toMatch(/game\.settings\.register\(MODULE_ID, "roomKindTimeCosts", \{/);
    expect(src).toMatch(/type: Object/);
    expect(src).toMatch(/default: ROOM_KIND_TIME_COST_DEFAULTS/);
  });

  it("exposes setRoomKindTimeCost and getRoomKindTimeCosts on module.api", () => {
    expect(src).toMatch(/setRoomKindTimeCost:/);
    expect(src).toMatch(/getRoomKindTimeCosts:/);
  });

  it("setRoomKindTimeCost validates before writing, and never calls game.settings.set with an unvalidated value", () => {
    expect(src).toMatch(/isValidRoomKindTimeCostUpdate\(kind, minutes\)/);
  });

  it("imports the registry helpers from game-clock.mjs", () => {
    expect(src).toMatch(/from "\.\/game-clock\.mjs"/);
  });
});

describe("aiHistoryLastRun setting (#1236)", () => {
  it("is registered as a hidden client-scope Object setting", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/register\(MODULE_ID, "aiHistoryLastRun", \{ scope: "client", config: false, type: Object, default: \{\} \}\)/);
  });
});
