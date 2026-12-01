import { describe, it, expect, vi } from "vitest";
import {
  electricReflexesFormula,
  damageTypesInclude,
  executeElectricReflexes,
} from "../scripts/npc-reactions-bespoke.mjs";
import { REACTION_DEFS, reactionItemsFor } from "../scripts/npc-reactions.mjs";

describe("electricReflexesFormula (#1022)", () => {
  it("is 3d6 on a success, 6d6 on a critical success, none otherwise", () => {
    expect(electricReflexesFormula("success")).toBe("3d6[electricity]");
    expect(electricReflexesFormula("criticalSuccess")).toBe("6d6[electricity]");
    expect(electricReflexesFormula("failure")).toBeNull();
    expect(electricReflexesFormula("criticalFailure")).toBeNull();
  });
});

describe("damageTypesInclude (#1022)", () => {
  it("detects electricity among a roll's damage types", () => {
    expect(damageTypesInclude(["fire", "electricity"])).toBe(true);
    expect(damageTypesInclude(["fire"])).toBe(false);
    expect(damageTypesInclude(undefined)).toBe(false);
  });
});

describe("executeElectricReflexes (#1022)", () => {
  const reactor = { id: "golem" };
  const target = { id: "hero" };

  it("grapples, then deals 3d6 electricity on a success", async () => {
    const deps = {
      grapple: vi.fn().mockResolvedValue({ outcome: "success", text: "target is Grabbed" }),
      dealDamage: vi.fn().mockResolvedValue(11),
    };
    const r = await executeElectricReflexes({ reactor, target }, deps);
    expect(deps.grapple).toHaveBeenCalledWith(reactor, target);
    expect(deps.dealDamage).toHaveBeenCalledWith(target, "3d6[electricity]");
    expect(r).toMatchObject({ performed: true, outcome: "success", damage: 11 });
  });

  it("deals 6d6 on a critical success", async () => {
    const deps = {
      grapple: vi.fn().mockResolvedValue({ outcome: "criticalSuccess" }),
      dealDamage: vi.fn().mockResolvedValue(21),
    };
    await executeElectricReflexes({ reactor, target }, deps);
    expect(deps.dealDamage).toHaveBeenCalledWith(target, "6d6[electricity]");
  });

  it("deals no damage on a failure, and reports not performed when no check result arrives", async () => {
    const dealDamage = vi.fn();
    const fail = await executeElectricReflexes(
      { reactor, target },
      { grapple: async () => ({ outcome: "failure" }), dealDamage },
    );
    expect(fail).toMatchObject({ performed: true, damage: 0 });
    const none = await executeElectricReflexes({ reactor, target }, { grapple: async () => null, dealDamage });
    expect(none.performed).toBe(false);
    expect(dealDamage).not.toHaveBeenCalled();
  });
});

describe("Electric Reflexes registry row (#1022)", () => {
  const def = REACTION_DEFS.find((d) => d.id === "electric-reflexes");
  it("matches the real item name and is claimed by the registry, not a derived def", () => {
    expect(def.match.test("Electric Reflexes")).toBe(true);
    const item = { id: "i1", name: "Electric Reflexes", type: "action", system: { actionType: { value: "reaction" }, description: { value: "" }, rules: [] } };
    const found = reactionItemsFor({ items: [item] });
    expect(found.map((f) => f.def.id)).toEqual(["electric-reflexes"]);
  });
  it("needs electricity damage, an adjacent opponent, and a hit that does not drop the golem", () => {
    const base = { takesElectricity: true, adjacentOpponentId: "h", incomingDamage: 10, reactorHp: 30 };
    expect(def.policy(base)).toBe(true);
    expect(def.policy({ ...base, takesElectricity: false })).toBe(false);
    expect(def.policy({ ...base, adjacentOpponentId: null })).toBe(false);
    expect(def.policy({ ...base, incomingDamage: 30 })).toBe(false);
  });
});
