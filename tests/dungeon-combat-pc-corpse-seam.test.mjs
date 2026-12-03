// #1065: the defeat seam and the updateActor fallback write a PC corpse record.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyDefeatIfReducedToZero, autoDefeatZeroHpNpcs } from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";

function tokenDoc() {
  let flag;
  return {
    x: 10, y: 20,
    getFlag: vi.fn((m, k) => (m === MODULE && k === "corpse" ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
  };
}

function character({ dyingAfter, statuses = [], tokens }) {
  const actor = {
    id: "pc1", type: "character", name: "Seoni",
    system: { attributes: { hp: { value: 0 }, dying: { value: 0, max: 4 } }, traits: { value: ["human", "humanoid"] }, details: { level: { value: 3 } } },
    statuses: new Set(statuses),
    getCondition: () => null,
    getDependentTokens: () => tokens,
    increaseCondition: vi.fn(async () => { actor.system.attributes.dying.value = dyingAfter; }),
  };
  return actor;
}

beforeEach(() => {
  globalThis.game = { time: { worldTime: 900 }, combat: { round: 1 }, users: { activeGM: { isSelf: true } }, combats: [], settings: { get: () => true } };
  globalThis.Hooks = globalThis.Hooks ?? { callAll: vi.fn() };
});

describe("defeat seam, character branch (#1065)", () => {
  it("writes a PC corpse record when the dying increase reaches death", async () => {
    const t = tokenDoc();
    const actor = character({ dyingAfter: 4, tokens: [t] });
    await applyDefeatIfReducedToZero({ id: "c1", parent: null, actor, token: t });
    expect(actor.increaseCondition).toHaveBeenCalledWith("dying");
    expect(t.setFlag).toHaveBeenCalledWith(MODULE, "corpse", expect.objectContaining({ pc: true, diedAtWorldTime: 900 }));
  });
  it("writes nothing when the character is only downed", async () => {
    const t = tokenDoc();
    const actor = character({ dyingAfter: 1, tokens: [t] });
    await applyDefeatIfReducedToZero({ id: "c1", parent: null, actor, token: t });
    expect(t.setFlag).not.toHaveBeenCalled();
  });
});

describe("updateActor fallback (#1065)", () => {
  it("lets a dead character through to the PC writer only", async () => {
    const t = tokenDoc();
    const actor = character({ dyingAfter: 4, statuses: ["dead"], tokens: [t] });
    await autoDefeatZeroHpNpcs(actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(t.setFlag).toHaveBeenCalledWith(MODULE, "corpse", expect.objectContaining({ pc: true }));
  });
  it("does nothing for a downed (not dead) character", async () => {
    const t = tokenDoc();
    const actor = character({ dyingAfter: 2, tokens: [t] });
    actor.system.attributes.dying.value = 2;
    await autoDefeatZeroHpNpcs(actor, null);
    expect(t.setFlag).not.toHaveBeenCalled();
  });
});

describe("module wiring (#1065)", () => {
  it("registers the PC corpse hooks in module.mjs", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    for (const needle of ['"createActiveEffect"', '"deleteActiveEffect"', "onPcDeadSignal", "onPcReviveSignal"]) {
      expect(src).toContain(needle);
    }
  });
});
