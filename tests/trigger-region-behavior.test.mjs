import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  buildTriggerRegionBehaviorType, registerTriggerRegionBehavior, setTriggerHandler, TRIGGER_BEHAVIOR_TYPE,
} from "../scripts/trigger-region-behavior.mjs";
import { readFileSync } from "node:fs";

class Field { constructor(options = {}) { this.options = options; } }
class StringField extends Field {}

beforeEach(() => {
  globalThis.foundry = {
    data: { fields: { StringField }, regionBehaviors: { RegionBehaviorType: class {} } },
    abstract: { TypeDataModel: class {} },
  };
  globalThis.CONST = { REGION_EVENTS: { TOKEN_ENTER: "tokenEnter", TOKEN_EXIT: "tokenExit", TOKEN_TURN_END: "tokenTurnEnd" } };
  setTriggerHandler(null);
});

const ev = (name, token = { id: "t1" }) => ({ name, data: { token }, region: { id: "r1" }, user: { id: "u1" } });

describe("TriggerRegionBehaviorType (#1611)", () => {
  it("registers under the module's trigger type with a label and icon", () => {
    const config = { RegionBehavior: { dataModels: {}, typeIcons: {}, typeLabels: {} } };
    const Type = registerTriggerRegionBehavior(config);
    expect(TRIGGER_BEHAVIOR_TYPE).toBe("pf2e-dungeon-crawl.trigger");
    expect(config.RegionBehavior.dataModels[TRIGGER_BEHAVIOR_TYPE]).toBe(Type);
    expect(config.RegionBehavior.typeIcons[TRIGGER_BEHAVIOR_TYPE]).toBeTruthy();
    expect(config.RegionBehavior.typeLabels[TRIGGER_BEHAVIOR_TYPE]).toBe("PF2EDC.Region.Trigger.Label");
  });

  it("subscribes to the native token enter, exit and turn-end events", () => {
    const Type = buildTriggerRegionBehaviorType();
    expect(Object.keys(Type.events).sort()).toEqual(["tokenEnter", "tokenExit", "tokenTurnEnd"]);
  });

  it("forwards enter, turnEnd and exit to the registered handler with the token", async () => {
    const handler = vi.fn();
    setTriggerHandler(handler);
    const Type = buildTriggerRegionBehaviorType();
    const e1 = ev("tokenEnter");
    await Type.events.tokenEnter.call({}, e1);
    await Type.events.tokenTurnEnd.call({}, ev("tokenTurnEnd", { id: "t2" }));
    await Type.events.tokenExit.call({}, ev("tokenExit"));
    expect(handler.mock.calls.map(([a]) => [a.event, a.tokenDocument.id, a.region.id])).toEqual([
      ["enter", "t1", "r1"], ["turnEnd", "t2", "r1"], ["exit", "t1", "r1"],
    ]);
  });

  it("never throws: no handler, a throwing handler, a missing token", async () => {
    const Type = buildTriggerRegionBehaviorType();
    await expect(Type.events.tokenEnter.call({}, ev("tokenEnter"))).resolves.toBeUndefined();
    setTriggerHandler(() => { throw new Error("boom"); });
    await expect(Type.events.tokenEnter.call({}, ev("tokenEnter"))).resolves.toBeUndefined();
    const handler = vi.fn();
    setTriggerHandler(handler);
    await Type.events.tokenEnter.call({}, { name: "tokenEnter", data: {}, region: { id: "r1" } });
    expect(handler).not.toHaveBeenCalled();
  });

  it("module.json declares the RegionBehavior subtype and the label key exists", () => {
    const manifest = JSON.parse(readFileSync("module.json", "utf8"));
    expect(manifest.documentTypes.RegionBehavior).toHaveProperty("trigger");
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    expect(lang["PF2EDC.Region.Trigger.Label"]).toBeTruthy();
  });
});
