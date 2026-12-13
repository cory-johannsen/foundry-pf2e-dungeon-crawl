import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { makeUnsettlingDeps } from "../scripts/unsettling-movement-hooks.mjs";
import { readActorImmunity, immunitySourceKey } from "../scripts/npc-ability-immunity-record.mjs";
import { windowActive } from "../scripts/unsettling-movement.mjs";

// #2016: the real wiring. The window is written in the #1817 live shape (the source token UUID encoded, one record per target actor) and read back by windowActive.
const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  globalThis.game = { time: { worldTime: 5000 } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const target = () => {
  let stored;
  return {
    id: "t", name: "T",
    actor: {
      flags: {}, itemTypes: { effect: [] },
      getFlag: (m, k) => (m === MODULE && k === "npcAbilityImmunity" ? stored : undefined),
      setFlag: vi.fn(async (_m, _k, v) => { stored = { ...(stored ?? {}), ...v }; }),
      createEmbeddedDocuments: vi.fn(async () => []),
    },
  };
};
const verm = { id: "v", actor: { id: "va", name: "Vermlek", uuid: "Actor.va" }, token: { uuid: "Scene.s1.Token.verm" } };
const core = { rollSaveDetailed: vi.fn(async () => ({ outcome: "failure" })), applyDegree: vi.fn(async () => "ok") };

describe("makeUnsettlingDeps", () => {
  it("writes the 24-hour window under the vermlek's token UUID and windowActive reads it back; another vermlek is not covered", async () => {
    const deps = makeUnsettlingDeps({ scene: { grid: { size: 100, distance: 5 } } }, verm, core);
    expect(deps.sourceKey).toBe(immunitySourceKey(verm.actor, verm.token));
    const t = target();
    await deps.writeWindow(t, 86400, { id: "i1", name: "Unsettling Movement", system: {} });
    expect(readActorImmunity(t.actor, "Scene.s1.Token.verm", "unsettling-movement")).toBe(5000 + 86400);
    expect(windowActive(t.actor, "Scene.s1.Token.verm", 5000)).toBe(true);
    expect(windowActive(t.actor, "Scene.s1.Token.other", 5000)).toBe(false);
    expect(windowActive(t.actor, "Scene.s1.Token.verm", 5000 + 86400)).toBe(false);
  });
  it("rolls Will at the entry's DC through the core save roll and returns the outcome", async () => {
    const deps = makeUnsettlingDeps({}, verm, core);
    const item = { system: { traits: { value: ["fear", "mental"] } } };
    expect(await deps.rollSave({ id: "t" }, item, { dc: 19 })).toBe("failure");
    expect(core.rollSaveDetailed).toHaveBeenCalledWith(verm, { id: "t" }, item, { save: "will", dc: 19, traits: ["fear", "mental"], rollOptions: [], area: null });
  });
  it("blinded reads the live condition list", () => {
    const deps = makeUnsettlingDeps({}, verm, core);
    expect(deps.blinded({ conditions: [{ slug: "blinded" }] })).toBe(true);
    expect(deps.blinded({ conditions: [] })).toBe(false);
  });
});

describe("module wiring", () => {
  it("the Inhabit/Abandon executor wraps its result with withUnsettlingMovement", () => {
    const core = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");
    expect(core).toMatch(/withUnsettlingMovement\(combat, combatant, result, makeUnsettlingDeps\(/);
  });
});
