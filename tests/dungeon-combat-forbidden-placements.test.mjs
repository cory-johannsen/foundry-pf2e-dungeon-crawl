import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #1843: the module's own placements (forced movement, teleport, carry, swallow exit, summon, corpse
// puppeteering, Dimensional Ambush) never put a creature inside a forbidden Terrain Region.
const spawnCreatures = vi.fn();
vi.mock("../scripts/foundry-api.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  makeFoundryApi: () => ({ spawnCreatures, findCreatures: vi.fn().mockResolvedValue([]) }),
}));

const {
  pushTokenAway, pullTokenToward, moveTokenBy, planPushDestination, finishCarry, endSwallow, resolvePuppeteerSubjects,
  applyAgentDecision, executeNpcSummonCandidate, readSwallows,
} = await import("../scripts/dungeon-combat.mjs");
const { recordGrab, grabRecordOf } = await import("../scripts/dungeon-strike-riders.mjs");
const { G, installGlobals, makeCombatant, makeCombat } = await import("./helpers/feat-execution-fixture.mjs");
const { ability, strike, opponent, setup: ambushSetup, installStrikeGlobals } = await import("./helpers/npc-strike-fixture.mjs");

/** A rectangular Region (grid cells, inclusive) with the forbidden Terrain behavior. */
function zone(id, gx0, gx1, gy0 = -50, gy1 = 50) {
  return {
    id,
    behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } }],
    getFlag: () => undefined,
    testPoint: ({ x, y }) => {
      const gx = Math.floor(x / G);
      const gy = Math.floor(y / G);
      return gx >= gx0 && gx <= gx1 && gy >= gy0 && gy <= gy1;
    },
  };
}
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });
const inZone = (cell, gx0, gx1, gy0 = -50, gy1 = 50) => cell.gx >= gx0 && cell.gx <= gx1 && cell.gy >= gy0 && cell.gy <= gy1;

describe("forced movement (#1843)", () => {
  function simple({ id, gx, gy, disposition = -1 }) {
    return {
      id, name: id, isDefeated: false,
      token: {
        x: gx * G, y: gy * G, disposition, width: 1, height: 1,
        update: vi.fn(async function (c) { Object.assign(this, c); }),
        move: vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); }),
      },
      actor: { system: { movement: { speeds: { land: { value: 30 } } } } },
    };
  }
  const board = (regions, tx, ty, sx = 5, sy = 5) => {
    const source = simple({ id: "s", gx: sx, gy: sy, disposition: 1 });
    const target = simple({ id: "t", gx: tx, gy: ty });
    const combat = {
      round: 2, turn: 1, combatants: [source, target],
      scene: { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, tokens: [], walls: { contents: [] }, regions },
      getFlag: () => undefined, setFlag: async () => {},
    };
    return { source, target, combat };
  };
  beforeEach(() => {
    globalThis.foundry = { utils: {} };
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, combats: { contents: [] }, modules: { get: () => ({ version: "9.9.9" }) } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.useFakeTimers();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
  const run = async (promise) => { await vi.runAllTimersAsync(); return promise; };
  const at = (c) => [c.token.x / G, c.token.y / G];

  it("a push stops one cell short of a zone, as it does at a wall", async () => {
    const { source, target, combat } = board([zone("A", 8, 8)], 6, 5);
    expect(planPushDestination(combat, source, target, 4)?.cell).toEqual({ gx: 7, gy: 5 });
    await run(pushTokenAway(combat, source, target, 4));
    expect(at(target)).toEqual([7, 5]);
  });

  it("a push with no terrain Regions is unchanged", async () => {
    const { source, target, combat } = board([], 6, 5);
    await run(pushTokenAway(combat, source, target, 4));
    expect(at(target)).toEqual([10, 5]);
  });

  it("a push that starts inside a zone may stay inside that zone but stops at a different one", async () => {
    const same = board([zone("A", 6, 9)], 6, 5);
    await run(pushTokenAway(same.combat, same.source, same.target, 3));
    expect(at(same.target)).toEqual([9, 5]);
    const other = board([zone("A", 6, 7), zone("B", 8, 9)], 6, 5);
    await run(pushTokenAway(other.combat, other.source, other.target, 4));
    expect(at(other.target)).toEqual([7, 5]);
  });

  it("a pull stops short of a zone", async () => {
    const { source, target, combat } = board([zone("A", 7, 7)], 10, 5);
    await run(pullTokenToward(combat, source, target, 4));
    expect(target.token.x / G).toBeGreaterThanOrEqual(8);
  });

  it("a fixed-direction move stops short of a zone", async () => {
    const { target, combat } = board([zone("A", 7, 7)], 10, 5);
    await run(moveTokenBy(combat, target, { dx: -1, dy: 0 }, 3));
    expect(target.token.x / G).toBeGreaterThan(7); // the control (no zone) ends in column 7
  });
});

describe("Necro Puppeteer destinations (#1843)", () => {
  const MODULE = "pf2e-dungeon-crawl";
  it("a corpse is never carried into a forbidden zone", async () => {
    const { readFileSync } = await import("node:fs");
    const { parseSelfAbility } = await import("../scripts/npc-self-parse.mjs");
    const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-corpse-targeting-slice.json", import.meta.url), "utf8"));
    const item = { ...structuredClone(slice["Necro Puppeteer"].find((r) => r.sample.includes("Ancient")).item), id: "np1", slug: null, update: vi.fn(), toMessage: vi.fn(async () => {}) };
    const creature = (id, gx, gy, disposition) => ({
      id, name: id, isDefeated: false, getFlag: () => undefined,
      actor: { type: "npc", uuid: `Actor.${id}`, name: id, traits: new Set(), system: { attributes: { hp: { value: 30, max: 30 } }, traits: { value: [] } }, getCondition: () => null },
      token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, getFlag: () => undefined },
    });
    const corpse = { id: "c", x: 5 * G, y: 6 * G, width: 1, height: 1, getFlag: (m, k) => (m === MODULE && k === "corpse" ? { diedAtWorldTime: 900, x: 5 * G, y: 6 * G, name: "Corpse", level: 3, traits: [], consumedBy: [] } : undefined) };
    const dragon = creature("dragon", 0, 6, -1);
    dragon.actor.items = [item];
    dragon.actor.itemTypes = { action: [item], effect: [], melee: [] };
    const others = [creature("e1", 12, 5, 1), creature("e2", 12, 6, 1)];
    const make = (regions) => ({
      id: "c", round: 1, turn: 0, combatants: [dragon, ...others], getFlag: () => undefined,
      scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, regions, tokens: [dragon.token, ...others.map((o) => o.token), corpse] },
    });
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    globalThis.game = { messages: { contents: [] }, time: { worldTime: 1000 }, users: { activeGM: { isSelf: true } } };
    const params = parseSelfAbility(item).params;
    const control = resolvePuppeteerSubjects(make([]), dragon, params).filter((s) => s.subject.id === "c");
    expect(control[0].destination.x).toBe(11 * G);
    const barred = resolvePuppeteerSubjects(make([zone("A", 9, 9, 0, 29)]), dragon, params).filter((s) => s.subject.id === "c");
    for (const s of barred) expect(s.destination.x / G).toBeLessThan(9);
  });
});

describe("teleport and Dimensional Ambush (#1843)", () => {
  const JAUNT = "<p>The poracha teleports up to 40 feet to a location it can see.</p>\n<p>It can't use Jaunt again for [[/gmr 1d4 #Recharge Jaunt]]{1d4 rounds}.</p>";
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
    globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
  });
  function jaunt(regions) {
    const item = { id: "ab1", name: "Jaunt", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: JAUNT } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], speed: 30 });
    const goblin = makeCombatant({ id: "gob", gx: 7, gy: 1, disposition: 1 });
    const combat = makeCombat(mover, [goblin], { picks: [{ type: "npcMove", slug: "jaunt", targetId: "gob" }], width: 16 });
    combat.turns = [mover, goblin];
    combat.scene.regions = regions;
    return { mover, combat };
  }

  it("with no terrain Regions the teleport lands next to the target (control)", async () => {
    const { mover, combat } = jaunt([]);
    await applyAgentDecision(combat, "npc", "npcMove:ab1:next-to:gob", "r");
    expect(mover.token.move).toHaveBeenLastCalledWith({ x: 6 * G, y: 1 * G, action: "displace" });
  });

  it("a teleport never picks a forbidden destination", async () => {
    const { mover, combat } = jaunt([zone("A", 6, 6, 0, 2)]);
    await applyAgentDecision(combat, "npc", "npcMove:ab1:next-to:gob", "r");
    const last = mover.token.move.mock.calls.at(-1)?.[0];
    expect(last).toBeDefined();
    expect(inZone({ gx: last.x / G, gy: last.y / G }, 6, 6, 0, 2)).toBe(false);
    expect(last.x).toBe(7 * G); // the next-nearest square beside the goblin, above or below the zone
  });

  it("Dimensional Ambush skips a forbidden square", async () => {
    installStrikeGlobals();
    const { readFileSync } = await import("node:fs");
    const { setSpellRiderTable } = await import("../scripts/npc-spell-riders.mjs");
    const table = JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"));
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
    setSpellRiderTable(table.entries);
    const real = fixture.entries.find((e) => e.actor === "katpaskir").item;
    const claw = strike("claw");
    const item = ability({ name: "Dimensional Ambush", description: real.system.description.value, cost: 2 });
    item.system.rules = [{ domain: "damage", key: "RollOption", option: "power-attack", toggleable: true }, real.system.rules[1]];
    const { combat, npc } = ambushSetup({ item, strikes: [claw], opponents: [opponent("mid", 5, 1)], mapIncrement: 0, picks: [{ type: "npcStrike", slug: "dimensional-ambush", targetId: "mid" }] });
    npc.actor.spellcasting = { contents: [{ id: "e1", system: { prepared: { value: "innate" } }, spells: { contents: [{ id: "sp-t", slug: "translocate", rank: 5, system: { location: { heightenedLevel: 5 }, level: { value: 4 }, range: { value: "120 feet" } } }] }, statistic: { dc: { value: 40 }, check: { mod: 32 } }, cast: vi.fn(async () => {}) }] };
    npc.actor.toggleRollOption = vi.fn(async () => {});
    combat.scene.regions = [zone("A", 4, 4, 0, 0)];
    const { getPendingAgentTurn } = await import("../scripts/dungeon-combat.mjs");
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(npc.token.move).toHaveBeenCalled();
    expect(npc.token.move).not.toHaveBeenCalledWith({ x: 4 * G, y: 0, action: "displace" });
  });
});

describe("carry and swallow exit (#1843)", () => {
  const MODULE = "pf2e-dungeon-crawl";
  function mk({ id, gx, gy, disposition, type = "npc", conditions = [] }) {
    const c = makeCombatant({ id, gx, gy, disposition, type });
    c.actor.conditions = conditions.map((slug) => ({ slug }));
    c.token.elevation = 0;
    c.actor.itemTypes.effect = [];
    c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
    c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
    return c;
  }
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.game.combats = { contents: [] };
  });

  async function carryBoard(regions) {
    const carrier = mk({ id: "carrier", gx: 5, gy: 1, disposition: -1 });
    const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character", conditions: ["grabbed"] });
    const combat = makeCombat(carrier, [pc], { picks: [], width: 24 });
    combat.turns = [carrier, pc];
    combat.combatants = Object.assign([carrier, pc], { get: (id) => [carrier, pc].find((c) => c.id === id) });
    combat.round = 1;
    combat.scene.regions = regions;
    await recordGrab(combat, carrier, pc, { limb: "jaws" });
    const { setCarryTable } = await import("../scripts/npc-carry.mjs");
    return { combat, carrier, pc, setCarryTable };
  }
  async function withCarry(fn) {
    const { readFileSync } = await import("node:fs");
    const { setCarryTable, validateCarryTable } = await import("../scripts/npc-carry.mjs");
    const table = validateCarryTable(JSON.parse(readFileSync(new URL("../data/npc-carry-abilities.json", import.meta.url), "utf8"))).entries;
    setCarryTable(table);
    try { return await fn(); } finally { setCarryTable(null); }
  }
  async function carried(regions) {
    const { combat, carrier, pc } = await carryBoard(regions);
    const { setGrabCarry } = await import("../scripts/dungeon-strike-riders.mjs");
    await setGrabCarry(combat, carrier.id, { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    const result = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    return { combat, carrier, pc, result };
  }

  it("a carried captive is placed on an open square, not in a zone (control without a zone is nearest the start)", async () => {
    await withCarry(async () => {
      const free = await carried([]);
      expect(free.result.placed).toBe(true);
      expect(cellOf(free.pc).gx).toBe(4);
      const barred = await carried([zone("A", 4, 4, 0, 2)]);
      expect(barred.result.placed).toBe(true);
      expect(inZone(cellOf(barred.pc), 4, 4, 0, 2)).toBe(false);
    });
  });

  it("with every adjacent square forbidden the grab releases", async () => {
    await withCarry(async () => {
      const { combat, carrier, pc, result } = await carried([zone("A", 4, 6, 0, 2)]);
      expect(result).toMatchObject({ placed: false, released: true });
      expect(grabRecordOf(combat, carrier.id)).toBeNull();
      expect(cellOf(pc)).toEqual({ gx: 0, gy: 1 });
    });
  });

  it("a swallowed creature is set down outside a zone", async () => {
    const npc = mk({ id: "npc", gx: 3, gy: 1, disposition: -1 });
    const pc = mk({ id: "pc", gx: 3, gy: 1, disposition: 1, type: "npc", conditions: ["grabbed", "slowed"] });
    const combat = makeCombat(npc, [pc], { picks: [], width: 20 });
    combat.turns = [npc, pc];
    combat.combatants = Object.assign([npc, pc], { get: (id) => [npc, pc].find((c) => c.id === id) });
    for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
    combat.unsetFlag = vi.fn(async () => {});
    combat.scene.regions = [zone("A", 2, 4, 0, 2)];
    await combat.setFlag(MODULE, "swallows", { pc: { swallowerId: "npc", damage: "(2d10+6)[bludgeoning]", rupture: 20, size: "huge", targetSize: "med", escapeDc: 27, restoreElevation: 0, effectIds: [], appliedConditions: ["grabbed", "slowed"] } });
    await endSwallow(combat, "pc", { reason: "escaped" });
    expect(readSwallows(combat)).toEqual({});
    expect(inZone(cellOf(pc), 2, 4, 0, 2)).toBe(false);
  });
});

describe("summons (#1843)", () => {
  const SPIDERS = "<p>The morrigna summons a @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Giant Tarantula] or @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Spider Swarm]. These spiders have the summoned trait and remain for 10 minutes or until reduced to 0 Hit Points, whichever comes first. The morrigna does not need to Sustain the Spell to direct these summoned creatures, and the morrigna can have any number of summoned spiders in existence at once.</p>";
  function build(regions) {
    const item = { id: "i1", name: "Summon Spiders", type: "action", slug: null, toMessage: vi.fn(), update: vi.fn(), system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, selfEffect: null, description: { value: SPIDERS } } };
    const actor = { id: "sa", uuid: "Actor.sa", type: "npc", items: [item], itemTypes: { action: [item] }, getFlag: () => undefined, setFlag: vi.fn(), system: { attributes: { hp: { value: 10, max: 10 } } } };
    const combatant = { id: "cb1", name: "Summoner", actor, token: { disposition: -1 }, isDefeated: false, initiative: 15, getFlag: () => undefined };
    const combat = {
      id: "c1", round: 1,
      scene: { id: "s1", grid: { size: 100, distance: 5 }, regions, tokens: { get: () => ({}) }, deleteEmbeddedDocuments: vi.fn() },
      combatants: [combatant], getFlag: () => undefined,
      createEmbeddedDocuments: vi.fn(async () => [{ id: "cbNew" }]), deleteEmbeddedDocuments: vi.fn(),
    };
    return { combat, combatant };
  }
  beforeEach(() => {
    spawnCreatures.mockReset();
    spawnCreatures.mockResolvedValue([{ name: "Spider", actorId: "newActor", tokenId: "newToken" }]);
    const summonActor = { system: { traits: { value: [] }, attributes: { hp: { max: 40 } } }, items: [], update: vi.fn(), deleteEmbeddedDocuments: vi.fn(), delete: vi.fn() };
    globalThis.game = { time: { worldTime: 1000 }, actors: { get: () => summonActor }, packs: { get: () => ({ getDocument: async () => ({ items: [] }) }) } };
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    globalThis.ChatMessage = { create: vi.fn(), getWhisperRecipients: () => [] };
  });
  const run = (regions) => {
    const { combat, combatant } = build(regions);
    return executeNpcSummonCandidate(combat, combatant, { shape: "namedCreature", itemId: "i1", creatureRef: { pack: "pf2e.pathfinder-monster-core", id: "h1", name: "Giant Tarantula", level: 1 } });
  };

  it("hands spawnCreatures an accept predicate that rejects forbidden squares", async () => {
    await run([zone("A", 3, 3, 0, 5)]);
    const accept = spawnCreatures.mock.calls[0][1].accept;
    expect(typeof accept).toBe("function");
    expect(accept({ gx: 3, gy: 2, gw: 1, gh: 1 })).toBe(false);
    expect(accept({ gx: 2, gy: 2, gw: 2, gh: 1 })).toBe(false); // a footprint that touches the zone
    expect(accept({ gx: 4, gy: 2, gw: 1, gh: 1 })).toBe(true);
  });

  it("a scene with no terrain Regions passes no extra predicate (unchanged)", async () => {
    await run([]);
    expect(spawnCreatures.mock.calls[0][1].accept).toBeUndefined();
  });
});
