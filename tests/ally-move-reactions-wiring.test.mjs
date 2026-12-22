/**
 * #3626 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): an ally's REAL Stride
 * (`stepToward` and `strideByPosture`, the two module-driven Stride hubs) ending adjacent to the Saboteur makes the Saboteur take Sythi:
 * Nervous Retreat through the real `resolveReactions`, the real Scuttle Away walker and the real reaction-used flag. The reaction item is the
 * real pf2e 8.7.2 pack item; nothing here calls the collector or the executor directly.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { stepToward, strideByPosture } from "../scripts/dungeon-combat.mjs";

const G = 100;
const MODULE_ID = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
const sythi = JSON.parse(readFileSync(`${data.packsDir}/pfs-season-2-bestiary/2-06/the-saboteur-3-4.json`, "utf8")).items.find((i) => i.name === "Sythi: Nervous Retreat");
const table = JSON.parse(readFileSync(new URL("../data/effect-incoming-attack-ends.json", import.meta.url), "utf8"));

let flags;
beforeEach(() => {
  flags = {};
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s), randomID: () => "rid" } };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => structuredClone(table) }));
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k) => k, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [] },
    modules: { get: () => ({ version: "0" }) },
    settings: { get: () => undefined },
    time: { worldTime: 0 },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

const token = (gx, gy, disposition) => ({
  x: gx * G, y: gy * G, disposition, width: 1, height: 1,
  update: vi.fn(async function (c) { Object.assign(this, c); }),
  move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
});
function mk(id, gx, gy, disposition, { agent = true, speed = 25, items = [] } = {}) {
  const effects = [];
  return {
    id, name: id, isDefeated: false, token: token(gx, gy, disposition),
    getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined),
    actor: {
      id: `${id}-actor`, name: id, type: "npc", items, itemTypes: { effect: effects, action: items },
      system: { attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: speed } } }, traits: { value: [] } },
      createEmbeddedDocuments: vi.fn(async (_t, docs) => { effects.push(...docs); }),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
}
function scenario() {
  const sab = mk("sab", 8, 4, -1, { items: [{ id: "sy", type: "action", name: "Sythi: Nervous Retreat", slug: null, system: { actionType: sythi.system.actionType, actions: sythi.system.actions, traits: sythi.system.traits, description: sythi.system.description, rules: [] } }] });
  const ally = mk("ally", 5, 5, -1, { speed: 10 }); // two squares: it ends in column 7 (the planner picks among equal squares), adjacent to the Saboteur at (8, 4)
  const hero = mk("hero", 12, 5, 1, { agent: false });
  const combat = {
    id: "c1", round: 1, turn: 0, started: true, combatants: [sab, ally, hero],
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 2000, height: 2000, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
  };
  for (const c of combat.combatants) c.parent = combat;
  game.combats.contents.push(combat);
  return { sab, ally, hero, combat };
}
const cellOf = (t) => ({ gx: Math.round(t.x / G), gy: Math.round(t.y / G) });

describe("an ally's real Stride ends adjacent to the Saboteur", () => {
  const check = (sab, ally) => {
    const a = cellOf(ally.token);
    const s = cellOf(sab.token);
    expect(a.gx).toBe(7);
    expect(s).not.toEqual({ gx: 8, gy: 4 }); // it moved
    expect(Math.max(Math.abs(s.gx - a.gx), Math.abs(s.gy - a.gy))).toBe(1); // one square from the ally, not on it
    expect(Math.max(Math.abs(s.gx - 8), Math.abs(s.gy - 4))).toBe(1); // a Step: one square
    expect(flags.reactionUsed).toEqual({ sab: 1 });
    expect(sab.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const fx = sab.actor.itemTypes.effect[0];
    expect(fx.system.rules[0]).toMatchObject({ selector: ["ac"], type: "circumstance", value: 2 });
    expect(fx.flags[MODULE_ID].endsOnIncomingAttack).toMatchObject({ attackKinds: ["strike", "spell"], attacker: "any" });
  };
  it("stepToward: the Saboteur Steps behind it, spends the reaction and gets the stamped +2 effect", async () => {
    const { sab, ally, hero, combat } = scenario();
    expect(await stepToward(combat, ally, hero, 2)).toBe("moved");
    check(sab, ally);
  });
  it("strideByPosture: the same", async () => {
    const { sab, ally, hero, combat } = scenario();
    expect(await strideByPosture(combat, ally, "approach", hero)).toBe("moved");
    check(sab, ally);
  });
  it("an ally whose Stride ends two squares from the Saboteur triggers nothing", async () => {
    const { sab, ally, hero, combat } = scenario();
    sab.token.x = 10 * G;
    await stepToward(combat, ally, hero, 2);
    expect(flags.reactionUsed).toBeUndefined();
    expect(sab.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
