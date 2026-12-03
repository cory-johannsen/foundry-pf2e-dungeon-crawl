import { describe, it, expect, vi } from "vitest";
import { restPartyForTheNight } from "../scripts/dungeon-scene.mjs";

function installGameStub({ partyMembers = [] } = {}) {
  globalThis.game = {
    actors: { party: { members: partyMembers } },
    pf2e: { actions: { restForTheNight: vi.fn().mockResolvedValue([]) } },
  };
}

describe("restPartyForTheNight", () => {
  it("calls PF2e's real Rest for the Night with the party and skipDialog: true", async () => {
    const members = [{ id: "pc1", type: "character" }, { id: "pc2", type: "character" }];
    installGameStub({ partyMembers: members });

    await restPartyForTheNight();

    expect(game.pf2e.actions.restForTheNight).toHaveBeenCalledWith({
      actors: members,
      skipDialog: true,
    });
  });

  it("does not call restForTheNight at all when there is no party", async () => {
    installGameStub({ partyMembers: [] });

    await restPartyForTheNight();

    expect(game.pf2e.actions.restForTheNight).not.toHaveBeenCalled();
  });

  it("propagates (does not swallow) a rejection from restForTheNight -- the caller is responsible for catching it", async () => {
    const members = [{ id: "pc1", type: "character" }];
    installGameStub({ partyMembers: members });
    game.pf2e.actions.restForTheNight.mockRejectedValue(new Error("boom"));

    await expect(restPartyForTheNight()).rejects.toThrow("boom");
  });
});

describe("restPartyForTheNight: mythic point refill (#1117)", () => {
  const mythic = (value) => {
    const a = {
      id: "m1",
      type: "character",
      system: { resources: { mythicPoints: { value, max: 3 } } },
      itemTypes: { feat: [{ slug: "hunters-calling", system: { category: "calling" } }], action: [] },
      update: vi.fn(async (patch) => {
        a.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
      }),
      getFlag: () => ({ "avenger-of-envy": 9 }),
      unsetFlag: vi.fn(async () => {}),
    };
    return a;
  };

  it("refills mythic party members to their start value after the rest, clearing the gain windows", async () => {
    const m = mythic(0);
    const plain = { id: "pc2", type: "character", system: { resources: { mythicPoints: { value: 0, max: 0 } } }, update: vi.fn(), unsetFlag: vi.fn() };
    installGameStub({ partyMembers: [m, plain] });
    await restPartyForTheNight();
    expect(m.system.resources.mythicPoints.value).toBe(3);
    expect(m.unsetFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "mythicGainUsed");
    expect(plain.update).not.toHaveBeenCalled();
    expect(plain.unsetFlag).not.toHaveBeenCalled();
  });

  it("refills only AFTER the system's rest has completed", async () => {
    const m = mythic(0);
    installGameStub({ partyMembers: [m] });
    const order = [];
    game.pf2e.actions.restForTheNight.mockImplementation(async () => order.push("rest"));
    m.update.mockImplementation(async () => order.push("refill"));
    await restPartyForTheNight();
    expect(order).toEqual(["rest", "refill"]);
  });

  it("a failed rest does not refill (the rejection still propagates)", async () => {
    const m = mythic(0);
    installGameStub({ partyMembers: [m] });
    game.pf2e.actions.restForTheNight.mockRejectedValue(new Error("boom"));
    await expect(restPartyForTheNight()).rejects.toThrow("boom");
    expect(m.update).not.toHaveBeenCalled();
    expect(m.unsetFlag).not.toHaveBeenCalled();
  });

  it("a refill failure never fails the rest; its notes reach the GM", async () => {
    const m = mythic(0);
    m.update.mockRejectedValue(new Error("write failed"));
    installGameStub({ partyMembers: [m] });
    const warn = vi.fn();
    globalThis.ui = { notifications: { warn } };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(restPartyForTheNight()).resolves.toBeUndefined();
    err.mockRestore();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

