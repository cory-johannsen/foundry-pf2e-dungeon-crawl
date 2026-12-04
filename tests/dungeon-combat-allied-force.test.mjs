import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  applyDetection,
  combatantAllies,
  combatantOpponents,
  computeNpcSelfEntries,
  isAgentEligible,
  resolveSlotCombat,
} from "../scripts/dungeon-combat.mjs";
import { totalCombatXp } from "../scripts/combat-rewards.mjs";
import { installGlobals, makeCombatant as fixtureCombatant, makeCombat as fixtureCombat } from "./helpers/feat-execution-fixture.mjs";

// #1443 audit of every raw `token.disposition` read in dungeon-combat.mjs.
// An allied force's tokens are friendly (disposition 1, PF2e alliance "party")
// with the forceId flag kept, and the combat's `forces` table marks the force
// `allied`. Each test below pins the verdict recorded in the PR audit table.

const MOD = "pf2e-dungeon-crawl";
const TABLE = () => ({
  g: { hostility: "players", hostileTo: [], allied: true, flipped: { "t-ga": -1 } },
  h: { hostility: "players", hostileTo: [] },
});

function mk(id, disposition, forceId, { type = "npc" } = {}) {
  const flags = forceId ? { forceId } : {};
  const actor = {
    id: `actor-${id}`, type, size: "med", items: [], perception: { dc: { value: 15 } },
    skills: { stealth: { dc: { value: 20 } } },
    system: { attributes: { hp: { value: 10 } }, traits: { size: { value: "med" } } },
  };
  const token = { id: `t-${id}`, x: 0, y: 0, width: 1, height: 1, disposition, actor, getFlag: (_m, k) => flags[k] };
  return { id, name: id, isDefeated: false, token, actor, tokenId: token.id, getFlag: () => undefined };
}
const combatOf = (combatants, table = TABLE()) => {
  const flags = { forces: table };
  return {
    id: "c", combatants, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    flags,
    scene: { id: "s", grid: { size: 100, distance: 5 }, tokens: combatants.map((c) => c.token), walls: { contents: [] } },
  };
};
const ids = (list) => list.map((c) => c.id).sort();

describe("#1443 audit: opponents / allies (rows 2209-2215, 2322-2328, 10086)", () => {
  const pc = () => mk("pc", 1, null, { type: "character" });
  it("a hostile-force creature and an allied creature pick each other's side correctly, both ways", () => {
    const p = pc(), ga = mk("ga", 1, "g"), hb = mk("hb", -1, "h");
    const combat = combatOf([p, ga, hb]);
    expect(ids(combatantOpponents(combat, hb))).toEqual(["ga", "pc"]);
    expect(ids(combatantOpponents(combat, ga))).toEqual(["hb"]);
    expect(ids(combatantOpponents(combat, p))).toEqual(["hb"]);
    expect(ids(combatantAllies(combat, ga))).toEqual(["pc"]);
    expect(ids(combatantAllies(combat, p))).toEqual(["ga"]);
  });
  it("the no-table disposition branches are unreachable for an allied force (it requires a table)", () => {
    // Without a table the old disposition rule applies and nothing is marked
    // allied; the friendly token is simply on the party's side.
    const p = pc(), ga = mk("ga", 1, "g"), hb = mk("hb", -1, "h");
    const combat = combatOf([p, ga, hb], null);
    expect(ids(combatantOpponents(combat, hb))).toEqual(["ga", "pc"]);
    expect(ids(combatantOpponents(combat, ga))).toEqual(["hb"]);
  });
});

describe("#1443 audit: stealth observers (rows 742-750)", () => {
  beforeEach(() => {
    globalThis.foundry = { utils: {} };
    globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true }, messages: { contents: [] }, modules: { get: () => ({ version: "0" }) } };
    globalThis.CONST = {
      WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
      WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
      WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
    };
  });
  it("an allied creature is not an observer for a sneaking PC; a hostile force is", async () => {
    const sneaker = mk("s", 1, null, { type: "character" });
    const ga = mk("ga", 1, "g");
    const hb = mk("hb", -1, "h");
    const combat = combatOf([sneaker, ga, hb]);
    const d = { chat: vi.fn(async () => {}), hasCondition: () => false, setCondition: vi.fn(async () => {}) };
    await applyDetection(combat, combat.combatants, [{ combatant: sneaker, result: 14 }], d, new Set([sneaker.actor.id]));
    expect(Object.keys(combat.flags.detection.s)).toEqual(["hb"]);
  });
});

describe("#1443 audit: XP, loot and removal at combat end (row 1382)", () => {
  let tokenDeletes, actorCreates, grants;
  const install = (combat) => {
    globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
    globalThis.Actor = { deleteDocuments: async () => {}, createDocuments: vi.fn(async (d) => { actorCreates.push(d); return [{ id: "loot" }]; }) };
    globalThis.game = {
      user: { isGM: true }, users: { activeGM: { isSelf: true } }, actors: { party: { members: [{ id: "pc" }] } },
      combats: { find: (fn) => [combat].find(fn), filter: (fn) => [combat].filter(fn), has: () => true, contents: [combat] },
    };
  };
  const npc = (id, disposition, level, forceId) => {
    const c = {
      id, actorId: `a-${id}`, tokenId: `tok-${id}`, isDefeated: true,
      getFlag: () => undefined,
      token: { disposition, flags: forceId ? { [MOD]: { forceId } } : {}, getFlag: (_m, k) => (k === "forceId" ? forceId : undefined), update: vi.fn(async () => {}) },
      actor: {
        id: `a-${id}`, type: "npc", name: id,
        system: { attributes: { hp: { value: 0 } }, details: { level: { value: level } } },
        toObject: () => ({ items: [{ type: "weapon", name: "Sword" }] }),
        inventory: { coins: {} },
      },
    };
    return c;
  };
  const run = async (combatants) => {
    tokenDeletes = []; actorCreates = []; grants = [];
    const flags = { dungeonSlot: 1, forces: TABLE() };
    const combat = {
      id: "combat1", combatants, getFlag: (_m, k) => flags[k], delete: async () => {},
      scene: { id: "scene1", tokens: [], deleteEmbeddedDocuments: async (_t, idList) => { tokenDeletes.push(...idList); } },
    };
    install(combat);
    await resolveSlotCombat({ id: "scene1" }, 1, "victory", { partyLevel: async () => 3, grantPartyXp: async (xp) => grants.push(xp) });
  };
  it("pays XP and loot for the defeated hostile only, and removes the surviving allied creature without either", async () => {
    const hostile = npc("hb", -1, 3, "h");
    const allied = npc("ga", 1, 5, "g");
    allied.isDefeated = false;
    allied.actor.system.attributes.hp.value = 8;
    await run([hostile, allied]);
    expect(grants).toEqual([totalCombatXp([3], 3)]);
    // the allied token is removed with the other non-hostile cleanup...
    expect(tokenDeletes).toContain("tok-ga");
    // ...and only the hostile became a lootable corpse
    expect(actorCreates).toHaveLength(1);
    expect(actorCreates[0][0].name).toBe("hb (corpse)");
  });
  it("a defeated allied creature pays no XP and no loot either", async () => {
    const hostile = npc("hb", -1, 3, "h");
    const allied = npc("ga", 1, 9, "g");
    await run([hostile, allied]);
    expect(grants).toEqual([totalCombatXp([3], 3)]);
    expect(actorCreates.map((d) => d[0].name)).toEqual(["hb (corpse)"]);
    expect(tokenDeletes).toContain("tok-ga");
  });
});

describe("#1443 audit: AI turn driver", () => {
  it("a flipped NPC (not a party actor) is still agent-eligible, so it is AI-driven", () => {
    expect(isAgentEligible("actor-ga", new Set(["pc"]), new Set())).toBe(true);
    expect(isAgentEligible("pc", new Set(["pc"]), new Set())).toBe(false);
  });
});

describe("#1443 audit: hazard side by disposition (rows 7243-7246)", () => {
  beforeEach(() => installGlobals());
  const hazard = (id, disposition) => ({
    id, name: id, x: 200, y: 100, width: 1, height: 1, disposition,
    actor: {
      type: "hazard", traits: new Set(), saves: { fortitude: { dc: { value: 15 } } },
      system: { attributes: { hp: { value: 5, max: 20 } }, details: { level: { value: 1 } } }, flags: {},
      applyDamage: vi.fn(async () => {}), setFlag: vi.fn(async () => {}),
    },
  });
  it("an allied creature (disposition 1) sees a party-side hazard as an ally; a hostile hazard is not an ally", async () => {
    const SLICE = JSON.parse((await import("node:fs")).readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8")).entries;
    const raw = SLICE.find((e) => e.actor === "Morlock" && e.name === "Instinctual Tinker").item;
    const item = { ...structuredClone(raw), id: "t1", slug: "instinctual-tinker", uuid: "Actor.npc.Item.t1", getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const npc = fixtureCombatant({ id: "npc", gx: 1, gy: 1, disposition: 1 });
    npc.actor.uuid = "Actor.npc";
    npc.actor.system.details = { level: { value: 2 } };
    npc.actor.system.attributes.hp = { value: 30, max: 30 };
    npc.actor.items = [item];
    npc.actor.itemTypes.action = [item];
    npc.actor.itemTypes.melee = [];
    npc.actor.getRollData = () => ({});
    npc.actor.skills.crafting = { roll: vi.fn(async () => ({ degreeOfSuccess: 3, total: 20 })) };
    const combat = fixtureCombat(npc, [], { picks: [] });
    combat.turns = [npc];
    combat.scene.tokens = [hazard("friendlyTrap", 1), hazard("hostileTrap", -1)];
    const entries = await computeNpcSelfEntries(combat, npc, 3);
    expect(entries.map((e) => e.targetId)).toEqual(["friendlyTrap"]);
  });
});
