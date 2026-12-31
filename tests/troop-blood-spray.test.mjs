import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeBloodSpray, setBloodSprayTable, validateBloodSprayTable, bloodSprayEntries, ENGORGED_FLAG } from "../scripts/blood-engorged.mjs";
import { packItem, pack } from "./helpers/drain-riders-world.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4431 item 8 (#4393 audit): Blood Spray is a 20-foot emanation: each troop SEGMENT inside it saves on its own (NPC Core p. 231). LIVE shape (#4448): the segments' synthetic
// actors share the base actor id. The item is the REAL Strangleroot pack document.
const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  stubGlobals();
  setBloodSprayTable(validateBloodSprayTable(JSON.parse(readFileSync(new URL("../data/npc-blood-spray.json", import.meta.url), "utf8"))).entries);
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; this.total = 30; } async evaluate() { return this; } async toMessage() {} }] } };
});
afterEach(() => { setBloodSprayTable(null); vi.restoreAllMocks(); });

function world(cells) {
  const spray = plainCombatant("strangleroot", 0, 0, { disposition: -1, name: "Strangleroot" });
  const effects = [{ id: "eng", flags: { [MODULE]: { [ENGORGED_FLAG]: { expiresAtWorldTime: 999999 } } } }];
  spray.actor.itemTypes = { effect: effects };
  spray.actor.deleteEmbeddedDocuments = vi.fn(async () => {});
  const t = troopCombatant("tr", cells, { size: 1, disposition: 1 });
  t.actors.forEach((a) => { a.id = "a-base"; });
  const combat = makeCombat([spray, t.combatant], t.tokens);
  combat.combatants = [spray, t.combatant];
  const deps = {
    opponents: () => [t.combatant], lineOfSight: () => true,
    rollSave: vi.fn(async () => "failure"), applyBasicSaveDamage: vi.fn(async () => {}), areaOriginFor: () => null,
  };
  return { spray, t, combat, deps };
}

describe.runIf(pack.ok)("Blood Spray against a troop (#4431)", () => {
  it("each segment fully inside the emanation saves and takes the damage on its own actor; a segment outside does not", async () => {
    const w = world([[2, 0], [3, 0], [20, 0]]);
    const item = { ...packItem("Strangleroot", "Blood Spray"), id: "bs", toMessage: async () => {} };
    const out = await executeBloodSpray(w.combat, w.spray, { cost: 2 }, item, w.deps);
    expect(out.performed).toBe(true);
    expect(w.deps.rollSave).toHaveBeenCalledTimes(2);
    expect(w.deps.rollSave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
    expect(w.deps.applyBasicSaveDamage.mock.calls.map((c) => c[2].actor)).toEqual([w.t.actors[0], w.t.actors[1]]);
  });
  it("a segment inside is caught when the lead token is outside", async () => {
    const w = world([[20, 0], [3, 0]]);
    const item = { ...packItem("Strangleroot", "Blood Spray"), id: "bs", toMessage: async () => {} };
    await executeBloodSpray(w.combat, w.spray, { cost: 2 }, item, w.deps);
    expect(w.deps.rollSave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([w.t.tokens[1].id]);
  });
});
