import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  startCombatForEncounterId,
  stageCombatForEncounterId,
} from "../scripts/dungeon-combat.mjs";

// #1296: staging creates the Combat but never rolls initiative or starts it.
function makeCombat() {
  const flags = {};
  return {
    id: "cbt",
    flags,
    getFlag: (m, k) => flags[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => {
      flags[`${m}.${k}`] = v;
    }),
    rollInitiative: vi.fn(async () => {}),
    setMultipleInitiatives: vi.fn(async () => {}),
    startCombat: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(),
    combatants: new Map(),
  };
}
const actor = (id) => ({ id, name: id, system: { exploration: [] }, items: [], skills: {} });
const tok = (id, a, encId) => ({
  id,
  actor: a,
  getFlag: (m, k) => (k === "encounterId" ? encId : undefined),
});

describe("stageCombatForEncounterId", () => {
  let combat;
  let scene;
  beforeEach(() => {
    combat = makeCombat();
    globalThis.Combat = { create: vi.fn(async () => combat) };
    globalThis.Hooks = { on: () => {} };
    globalThis.game = {
      user: { isGM: true },
      i18n: { format: (k) => k },
      actors: { party: { members: [{ id: "pc" }] } },
      settings: { get: () => undefined },
      combats: { contents: [], has: () => false },
      modules: { get: () => ({ version: "0" }) },
    };
    const m = actor("m1");
    const pc = actor("pc");
    const tokens = [tok("t1", m, "enc1"), tok("t2", pc, undefined)];
    scene = { id: "sc", tokens: { filter: (f) => tokens.filter(f) } };
    combat.createEmbeddedDocuments = vi.fn(async () => [
      { id: "c1", actor: m },
      { id: "c2", actor: pc },
    ]);
  });

  it("creates the combat, flag and combatants without rolling or starting", async () => {
    const forces = { f1: { hostility: "players", hostileTo: [] } };
    const result = await stageCombatForEncounterId(scene, "enc1", { forces });
    expect(result).toBe(combat);
    expect(combat.flags["pf2e-dungeon-crawl.encounterId"]).toBe("enc1");
    expect(combat.flags["pf2e-dungeon-crawl.forces"]).toEqual(forces);
    const created = combat.createEmbeddedDocuments.mock.calls[0][1];
    expect(created.map((c) => c.tokenId)).toEqual(["t1", "t2"]);
    expect(created[0].flags["pf2e-dungeon-crawl"].agentControlled).toBe(true);
    expect(created[1].flags).toBeUndefined();
    expect(combat.rollInitiative).not.toHaveBeenCalled();
    expect(combat.startCombat).not.toHaveBeenCalled();
  });

  it("#2208: a force's own loot list rides in the forces flag on both the staged and the started path", async () => {
    const loot = { items: [{ source: { name: "Rope", type: "equipment" }, quantity: 2 }], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: false };
    const forces = { f1: { hostility: "players", hostileTo: [], retaliation: "force", loot } };
    await stageCombatForEncounterId(scene, "enc1", { forces });
    expect(combat.flags["pf2e-dungeon-crawl.forces"].f1.loot).toEqual(loot);
    const c2 = makeCombat();
    globalThis.Combat = { create: vi.fn(async () => c2) };
    c2.createEmbeddedDocuments = combat.createEmbeddedDocuments;
    await startCombatForEncounterId(scene, "enc1", { forces }).catch(() => {});
    expect(c2.flags["pf2e-dungeon-crawl.forces"].f1.loot).toEqual(loot);
  });

  it("#1562: a non-empty loot record is stored as the loot flag; null or empty stores nothing", async () => {
    const loot = { items: [{ source: { name: "Rope", type: "equipment" }, quantity: 2 }], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: false };
    await stageCombatForEncounterId(scene, "enc1", { loot });
    expect(combat.flags["pf2e-dungeon-crawl.loot"]).toEqual(loot);
    for (const none of [null, { items: [], coins: { gp: 0 }, includeNpcGear: true }]) {
      const c2 = makeCombat();
      globalThis.Combat = { create: vi.fn(async () => c2) };
      c2.createEmbeddedDocuments = combat.createEmbeddedDocuments;
      await stageCombatForEncounterId(scene, "enc1", { loot: none });
      expect(c2.flags).not.toHaveProperty("pf2e-dungeon-crawl.loot");
    }
  });

  it("startCombatForEncounterId rolls initiative and starts", async () => {
    await startCombatForEncounterId(scene, "enc1");
    expect(combat.rollInitiative).toHaveBeenCalledTimes(1);
    expect(combat.startCombat).toHaveBeenCalledTimes(1);
  });
});
