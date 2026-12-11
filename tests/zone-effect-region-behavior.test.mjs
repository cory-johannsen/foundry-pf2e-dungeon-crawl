import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  buildZoneEffectRegionBehaviorType, registerZoneEffectRegionBehavior, setZoneEffectHandler, ZONE_EFFECT_BEHAVIOR_TYPE,
} from "../scripts/zone-effect-region-behavior.mjs";
import { readFileSync } from "node:fs";

beforeEach(() => {
  globalThis.foundry = {
    data: { fields: {}, regionBehaviors: { RegionBehaviorType: class {} } },
    abstract: { TypeDataModel: class {} },
  };
  globalThis.CONST = { REGION_EVENTS: { TOKEN_ENTER: "tokenEnter", TOKEN_EXIT: "tokenExit" } };
  setZoneEffectHandler(null);
});

const ev = (name, token = { id: "t1" }) => ({ name, data: { token }, region: { id: "r1" }, user: { id: "u1" } });

describe("ZoneEffectRegionBehaviorType (#1762)", () => {
  it("registers under the module's zoneEffect type with a label and icon", () => {
    const config = { RegionBehavior: { dataModels: {}, typeIcons: {}, typeLabels: {} } };
    const Type = registerZoneEffectRegionBehavior(config);
    expect(ZONE_EFFECT_BEHAVIOR_TYPE).toBe("pf2e-dungeon-crawl.zoneEffect");
    expect(config.RegionBehavior.dataModels[ZONE_EFFECT_BEHAVIOR_TYPE]).toBe(Type);
    expect(config.RegionBehavior.typeIcons[ZONE_EFFECT_BEHAVIOR_TYPE]).toBeTruthy();
    expect(config.RegionBehavior.typeLabels[ZONE_EFFECT_BEHAVIOR_TYPE]).toBe("PF2EDC.Region.ZoneEffect.Label");
  });

  it("subscribes to the native token enter and exit events only", () => {
    expect(Object.keys(buildZoneEffectRegionBehaviorType().events).sort()).toEqual(["tokenEnter", "tokenExit"]);
  });

  it("forwards enter and exit to the handler with the token and region", async () => {
    const handler = vi.fn();
    setZoneEffectHandler(handler);
    const Type = buildZoneEffectRegionBehaviorType();
    await Type.events.tokenEnter.call({}, ev("tokenEnter"));
    await Type.events.tokenExit.call({}, ev("tokenExit", { id: "t2" }));
    expect(handler.mock.calls.map(([a]) => [a.event, a.tokenDocument.id, a.region.id])).toEqual([["enter", "t1", "r1"], ["exit", "t2", "r1"]]);
  });

  it("never throws: no handler, a throwing handler, a missing token", async () => {
    const Type = buildZoneEffectRegionBehaviorType();
    await expect(Type.events.tokenEnter.call({}, ev("tokenEnter"))).resolves.toBeUndefined();
    setZoneEffectHandler(() => { throw new Error("boom"); });
    await expect(Type.events.tokenEnter.call({}, ev("tokenEnter"))).resolves.toBeUndefined();
    const handler = vi.fn();
    setZoneEffectHandler(handler);
    await Type.events.tokenEnter.call({}, { name: "tokenEnter", data: {}, region: { id: "r1" } });
    expect(handler).not.toHaveBeenCalled();
  });

  it("module.json declares the RegionBehavior subtype and the label key exists", () => {
    const manifest = JSON.parse(readFileSync("module.json", "utf8"));
    expect(manifest.documentTypes.RegionBehavior).toHaveProperty("zoneEffect");
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    expect(lang["PF2EDC.Region.ZoneEffect.Label"]).toBeTruthy();
  });
});
