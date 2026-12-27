import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { makeUnsettlingDeps } from "../scripts/unsettling-movement-hooks.mjs";
import { readActorImmunity, immunitySourceKey } from "../scripts/npc-ability-immunity-record.mjs";
import { windowActive, withUnsettlingMovement, validateUnsettlingTable } from "../scripts/unsettling-movement.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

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
    const core = readCombatSource();
    expect(core).toMatch(/withUnsettlingMovement\(combat, combatant, result, makeUnsettlingDeps\(/);
  });
});

// #2016 owner decision: an ally of the vermlek rolls too. Through the real trigger and the hook's own dep bag (distance, sight, blinded, window).
describe("the real trigger rolls an ally of the vermlek", () => {
  const data = checkPf2eDataDir();
  class Conditions extends Map { *[Symbol.iterator]() { yield* this.values(); } }
  const tok = (id, x, disposition) => ({ id, uuid: `Scene.s1.Token.${id}`, x: x * 100, y: 0, width: 1, height: 1, disposition });
  const creature = (id, x, disposition, o = {}) => {
    const t = target();
    return { id, name: id, isDefeated: false, token: tok(id, x, disposition), actor: { ...t.actor, conditions: new Conditions((o.blinded ? ["blinded"] : []).map((s) => [s, { slug: s }])) } };
  };
  it.skipIf(data.missing)("a real vermlek's Inhabit result rolls an ally within 30 ft, writes its 24 h window, and skips one 8 squares away", async () => {
    requirePf2eDataDir();
    const real = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/vermlek.json`, "utf8"));
    const item = real.items.find((i) => i.name === "Unsettling Movement");
    const table = validateUnsettlingTable(JSON.parse(readFileSync(new URL("../data/npc-unsettling-movement.json", import.meta.url), "utf8"))).entries;
    const vermlek = { id: "v", name: "Vermlek", isDefeated: false, token: tok("verm", 0, -1), actor: { id: "va", name: "Vermlek", uuid: "Actor.va", flags: {}, getFlag: () => undefined, itemTypes: { action: [{ type: "action", name: item.name, system: item.system }] } } };
    const ally = creature("ally", 3, -1), enemy = creature("enemy", 4, 1), far = creature("far", 8, -1), blind = creature("blind", 2, -1, { blinded: true });
    const combat = { scene: { grid: { size: 100, distance: 5 } }, combatants: [vermlek, ally, enemy, far, blind] };
    const save = vi.fn(async () => ({ outcome: "failure" }));
    const deg = vi.fn(async () => "Frightened 1");
    const deps = { ...makeUnsettlingDeps(combat, vermlek, { rollSaveDetailed: save, applyDegree: deg }), loadTable: async () => table };
    const out = await withUnsettlingMovement(combat, vermlek, { performed: true, text: "inhabits a body" }, deps);
    expect(save.mock.calls.map((c) => c[1].id)).toEqual(["ally", "enemy"]);
    expect(deg.mock.calls.map((c) => c[3].id)).toEqual(["ally", "enemy"]);
    expect(windowActive(ally.actor, deps.sourceKey, 5000)).toBe(true);
    expect(windowActive(far.actor, deps.sourceKey, 5000)).toBe(false);
    expect(out.text).toMatch(/Unsettling Movement: 2 creatures/);
    expect(deps).not.toHaveProperty("allies");
  });
});
