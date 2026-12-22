import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";

const spawnCreatures = vi.fn();
const findCreatures = vi.fn();
vi.mock("../scripts/foundry-api.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  makeFoundryApi: () => ({ spawnCreatures, findCreatures }),
}));
const mountRider = vi.fn();
vi.mock("../scripts/mount.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  mountRider: (...args) => mountRider(...args),
}));

const { computeNpcSummonEntries, executeNpcSummonCandidate } = await import("../scripts/dungeon-combat.mjs");
const { applyDerivedStats } = await import("../scripts/npc-summon.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";
const { entries: AUDIT } = JSON.parse(
  readFileSync(new URL("./fixtures/npc-summon-audit.json", import.meta.url), "utf8"),
);
const PHANTOM_ITEM = AUDIT.find((e) => e.creature === "Graveknight" && e.ability === "Phantom Mount").item;

function phantomItem({ frequency = null, actions = 3 } = {}) {
  return {
    id: "pm1", name: "Phantom Mount", type: "action", slug: null,
    toMessage: vi.fn(), update: vi.fn(),
    system: { ...PHANTOM_ITEM.system, frequency, actions: { value: actions } },
  };
}

const HORSE = { pack: "pf2e.pathfinder-monster-core", id: "h1", name: "War Horse", level: 1 };

/** A level-10 graveknight-like summoner at grid (5,5) in a 20x20 open scene. */
function setup({ flags = {}, conditions = [], sceneTokens = [], mountCombatants = [], stats = {}, combatFlags = {} } = {}) {
  const item = phantomItem();
  const token = { id: "tk1", x: 500, y: 500, width: 1, height: 1, disposition: -1 };
  const actor = {
    id: "sa", uuid: "Actor.sa", type: "npc", name: "Graveknight",
    items: [item], itemTypes: { action: [item] },
    conditions,
    getFlag: (_ns, k) => flags[k],
    setFlag: vi.fn(async (_ns, k, v) => { flags[k] = v; }),
    system: { details: { level: { value: 10 } }, attributes: { hp: { value: 175, max: 175 }, ac: { value: 31 } }, ...stats.system },
    saves: { fortitude: { mod: 21 }, reflex: { mod: 19 }, will: { mod: 18 }, ...stats.saves },
  };
  const combatant = { id: "cb1", name: "Graveknight", actor, token, isDefeated: false, initiative: 15, getFlag: () => undefined };
  const combat = {
    id: "c1", round: 1,
    scene: {
      id: "s1", width: 2000, height: 2000, grid: { size: 100, distance: 5 },
      tokens: [token, ...sceneTokens],
      walls: { contents: [] },
      deleteEmbeddedDocuments: vi.fn(),
    },
    combatants: [combatant, ...mountCombatants],
    getFlag: (_ns, k) => combatFlags[k],
    setFlag: vi.fn(async (_ns, k, v) => { combatFlags[k] = v; }),
    createEmbeddedDocuments: vi.fn(async () => [{ id: "cbNew", name: "Graveknight's Phantom Steed" }]),
    deleteEmbeddedDocuments: vi.fn(),
  };
  return { combat, combatant, actor, item };
}

/** A ring of 1x1 blockers filling every square within 3 of (5,5) except the summoner's. */
function crowd() {
  const t = [];
  for (let gx = 2; gx <= 8; gx += 1) for (let gy = 2; gy <= 8; gy += 1) {
    if (gx === 5 && gy === 5) continue;
    t.push({ id: `b${gx}-${gy}`, x: gx * 100, y: gy * 100, width: 1, height: 1 });
  }
  return t;
}

const entriesOf = async (ctx, actions = 3) =>
  (await computeNpcSummonEntries(ctx.combat, ctx.combatant, actions)).filter((e) => e.shape === "derivedMount");

beforeEach(() => {
  findCreatures.mockReset().mockResolvedValue([HORSE]);
  spawnCreatures.mockReset().mockResolvedValue([{ name: "War Horse", actorId: "newActor", tokenId: "newToken" }]);
  mountRider.mockReset().mockResolvedValue({ mounted: true });
  globalThis.game = { time: { worldTime: 1000 }, actors: { get: () => null }, packs: { get: () => ({ getDocument: async () => ({ items: [] }) }) } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(), getWhisperRecipients: () => [] };  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 },
  };
});

describe("Phantom Mount gates (#1069)", () => {
  it("offers one entry with the derived summary when every gate is open", async () => {
    const entries = await entriesOf(setup());
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      type: "npcSummon", shape: "derivedMount", itemId: "pm1", cost: 3, creatureRef: null,
      summary: "Summon a steed (rank 5, HP 58, AC 27, Speed 60, fly 60, walks on water) and ride it",
    });
  });

  it("is not offered with fewer than 3 actions left", async () => {
    expect(await entriesOf(setup(), 2)).toHaveLength(0);
  });

  it("is not offered while a live mount exists, but a stale flag is ignored", async () => {
    const live = { id: "mc1", isDefeated: false, token: {}, actor: { system: { attributes: { hp: { value: 20 } } } }, getFlag: (_ns, k) => (k === "mountOf" ? "cb1" : undefined) };
    expect(await entriesOf(setup({ flags: { mount: { mountCombatantId: "mc1" } }, mountCombatants: [live] }))).toHaveLength(0);
    // the flagged combatant is gone from the combat -> stale -> offered
    expect(await entriesOf(setup({ flags: { mount: { mountCombatantId: "mc1" } } }))).toHaveLength(1);
  });

  it("is not offered inside the lockout, and offered once the world clock reaches it", async () => {
    expect(await entriesOf(setup({ flags: { mountLockoutUntil: 1001 } }))).toHaveLength(0);
    expect(await entriesOf(setup({ flags: { mountLockoutUntil: 1000 } }))).toHaveLength(1);
    expect(await entriesOf(setup({ flags: { mountLockoutUntil: 500 } }))).toHaveLength(1);
  });

  it("an unreadable game clock treats the lockout as open once per combat", async () => {
    globalThis.game.time = {};
    expect(await entriesOf(setup({ flags: { mountLockoutUntil: 99999 } }))).toHaveLength(1);
    expect(await entriesOf(setup({ flags: { mountLockoutUntil: 99999 }, combatFlags: { mountClockWaived: true } }))).toHaveLength(0);
  });

  it("is not offered with no free 2x2 area beside the summoner", async () => {
    expect(await entriesOf(setup({ sceneTokens: crowd() }))).toHaveLength(0);
  });

  it("#1843: is not offered when every adjacent 2x2 area touches a forbidden zone, and is offered when only some do", async () => {
    const region = (gx0, gx1) => ({
      id: "A", getFlag: () => undefined,
      behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } }],
      testPoint: ({ x }) => Math.floor(x / 100) >= gx0 && Math.floor(x / 100) <= gx1,
    });
    const all = setup();
    all.combat.scene.regions = [region(0, 20)];
    expect(await entriesOf(all)).toHaveLength(0);
    const some = setup();
    some.combat.scene.regions = [region(0, 4)];
    expect(await entriesOf(some)).toHaveLength(1);
  });

  it("is not offered when a wall cuts the only adjacent areas", async () => {
    const ctx = setup({ sceneTokens: crowd().filter((t) => !(t.x >= 600 && t.x <= 700 && t.y >= 500 && t.y <= 600)) });
    expect(await entriesOf(ctx)).toHaveLength(1);
    // Walls on every edge around the summoner's square: nothing adjacent is reachable.
    ctx.combat.scene.walls = {
      contents: [
        { c: [500, 500, 600, 500], door: 0, ds: 0, move: 20 }, { c: [500, 600, 600, 600], door: 0, ds: 0, move: 20 },
        { c: [500, 500, 500, 600], door: 0, ds: 0, move: 20 }, { c: [600, 500, 600, 600], door: 0, ds: 0, move: 20 },
      ],
    };
    expect(await entriesOf(ctx)).toHaveLength(0);
  });

  it("is not offered when the summoner's statistics cannot be read", async () => {
    expect(await entriesOf(setup({ stats: { saves: { reflex: { mod: NaN } } } }))).toHaveLength(0);
    expect(await entriesOf(setup({ stats: { system: { attributes: { hp: { max: undefined }, ac: { value: 31 } } } } }))).toHaveLength(0);
  });

  it.each(["prone", "unconscious", "dying", "grabbed", "restrained", "paralyzed", "immobilized"])(
    "is not offered while the summoner is %s",
    async (slug) => {
      expect(await entriesOf(setup({ conditions: [{ slug }] }))).toHaveLength(0);
    },
  );

  it("is not offered when the war horse base cannot be resolved", async () => {
    findCreatures.mockResolvedValue([]);
    expect(await entriesOf(setup())).toHaveLength(0);
  });

  it("honours the item's frequency like other summons", async () => {
    const ctx = setup();
    ctx.item.system.frequency = { value: 0, max: 1, per: "day" };
    expect(await entriesOf(ctx)).toHaveLength(0);
  });
});

describe("applyDerivedStats (#1069)", () => {
  it("writes the derived values onto the NPC base fields and flags walk-on-water", async () => {
    const update = vi.fn();
    globalThis.game.actors = { get: () => ({ system: { traits: { value: ["animal"] } }, update }) };
    await applyDerivedStats("a1", {
      rank: 6, size: "lg", hp: { max: 58 }, ac: 27, saves: { fortitude: 17, reflex: 15, will: 14 },
      speeds: { land: 80, fly: 80, walkOnWater: true }, walkOnWater: true, traits: ["summoned", "minion"],
    }, { name: "Graveknight's Phantom Steed" });
    expect(update).toHaveBeenCalledWith({
      name: "Graveknight's Phantom Steed",
      "system.traits.value": ["animal", "summoned", "minion"],
      "system.traits.size.value": "lg",
      "system.attributes.hp.max": 58,
      "system.attributes.hp.value": 58,
      "system.attributes.ac.value": 27,
      "system.saves.fortitude.value": 17,
      "system.saves.reflex.value": 15,
      "system.saves.will.value": 14,
      "system.attributes.speed.value": 80,
      "system.attributes.speed.otherSpeeds": [{ type: "fly", value: 80 }],
      [`flags.${MODULE_ID}.walkOnWater`]: true,
    }, { allowHPOverage: true });
  });

  it("clears other speeds when there is no fly Speed and no walkOnWater flag change", async () => {
    const update = vi.fn();
    globalThis.game.actors = { get: () => ({ system: { traits: { value: [] } }, update }) };
    await applyDerivedStats("a1", {
      size: "lg", hp: { max: 10 }, ac: 15, saves: { fortitude: 5, reflex: 4, will: 3 },
      speeds: { land: 40, fly: null, walkOnWater: false }, walkOnWater: false, traits: ["summoned"],
    });
    const payload = update.mock.calls[0][0];
    expect(payload["system.attributes.speed.otherSpeeds"]).toEqual([]);
    expect(payload[`flags.${MODULE_ID}.walkOnWater`]).toBe(false);
  });
});

describe("applyDerivedStats #3471: the rank-3 end-of-turn condition", () => {
  const stats = (ends) => ({
    size: "lg", hp: { max: 10 }, ac: 15, saves: { fortitude: 5, reflex: 4, will: 3 },
    speeds: { land: 40, fly: null, walkOnWater: true }, walkOnWater: true, walkOnWaterEndsOnGround: ends, traits: ["summoned"],
  });
  it("writes walkOnWaterEndsOnGround only when the rank carries the condition", async () => {
    const update = vi.fn();
    globalThis.game.actors = { get: () => ({ system: { traits: { value: [] } }, update }) };
    await applyDerivedStats("a1", stats(true));
    await applyDerivedStats("a1", stats(false));
    expect(update.mock.calls[0][0][`flags.${MODULE_ID}.walkOnWaterEndsOnGround`]).toBe(true);
    expect(update.mock.calls[1][0]).not.toHaveProperty([`flags.${MODULE_ID}.walkOnWaterEndsOnGround`]);
  });
});

describe("applyDerivedStats #3614: the rank-5 surface clause", () => {
  const stats = (flyEndsOnSurface) => ({
    size: "lg", hp: { max: 10 }, ac: 15, saves: { fortitude: 5, reflex: 4, will: 3 },
    speeds: { land: 60, fly: 60, walkOnWater: true }, walkOnWater: true, flyEndsOnSurface, traits: ["summoned"],
  });
  it("writes flyEndsOnSurface only when the rank carries the clause", async () => {
    const update = vi.fn();
    globalThis.game.actors = { get: () => ({ system: { traits: { value: [] } }, update }) };
    await applyDerivedStats("a1", stats(true));
    await applyDerivedStats("a1", stats(false));
    expect(update.mock.calls[0][0][`flags.${MODULE_ID}.flyEndsOnSurface`]).toBe(true);
    expect(update.mock.calls[1][0]).not.toHaveProperty([`flags.${MODULE_ID}.flyEndsOnSurface`]);
  });
});

describe("applyMountSummon via executeNpcSummonCandidate (#1069)", () => {
  let summonActor;
  let tokenUpdate;
  beforeEach(() => {
    tokenUpdate = vi.fn();
    summonActor = {
      system: { traits: { value: ["animal"] } },
      items: [{ id: "coin", type: "treasure", name: "Gold", system: { stackGroup: "coins" } }],
      update: vi.fn(), deleteEmbeddedDocuments: vi.fn(), delete: vi.fn(),
    };
    globalThis.game.actors = { get: (id) => (id === "newActor" ? summonActor : null) };
  });

  const run = (ctx) => executeNpcSummonCandidate(ctx.combat, ctx.combatant, { shape: "derivedMount", itemId: "pm1" });
  const withToken = (ctx) => {
    ctx.combat.scene.tokens = Object.assign([...ctx.combat.scene.tokens], {
      get: (id) => (id === "newToken" ? { id, update: tokenUpdate } : undefined),
    });
    return ctx;
  };

  it("spawns the stock steed as a mount-kind minion, derives it, mounts the rider once, announces and posts the usage card", async () => {
    const ctx = withToken(setup());
    const result = await run(ctx);
    expect(result).toMatchObject({ performed: true, tone: "success", attacks: 0, summonedCombatantId: "cbNew" });
    expect(findCreatures).toHaveBeenCalledWith(expect.objectContaining({ packs: ["pf2e.pathfinder-monster-core"], namePattern: "^War Horse$" }));
    expect(spawnCreatures).toHaveBeenCalledWith(
      [{ pack: HORSE.pack, id: "h1" }],
      expect.objectContaining({
        nearActorId: "sa", disposition: -1, place: "beside",
        extraFlags: { [MODULE_ID]: { summon: expect.objectContaining({ kind: "mount", persistsUntil: "untilSlainDismissed", expiresAtWorldTime: null, lockoutSeconds: 3600, itemId: "pm1" }) } },
      }),
    );
    // derived values on the spawned actor
    const payload = summonActor.update.mock.calls[0][0];
    expect(payload).toMatchObject({
      name: "Graveknight's Phantom Steed",
      "system.attributes.hp.max": 58, "system.attributes.hp.value": 58, "system.attributes.ac.value": 27,
      "system.saves.fortitude.value": 17, "system.saves.reflex.value": 15, "system.saves.will.value": 14,
      "system.traits.size.value": "lg",
      "system.attributes.speed.value": 60, "system.attributes.speed.otherSpeeds": [{ type: "fly", value: 60 }],
    });
    expect(payload["system.traits.value"]).toEqual(["animal", "summoned", "minion"]);
    expect(tokenUpdate).toHaveBeenCalledWith({ name: "Graveknight's Phantom Steed" });
    expect(summonActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["coin"]);
    expect(mountRider).toHaveBeenCalledTimes(1);
    expect(mountRider.mock.calls[0][1]).toBe(ctx.combatant);
    expect(mountRider.mock.calls[0][3]).toMatchObject({ rank: 5, ac: 27, size: "lg" });
    expect(ctx.item.toMessage).toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith({ content: expect.stringContaining("Phantom Steed") });
  });

  it("spends a frequency use like other summons", async () => {
    const ctx = withToken(setup());
    ctx.item.system.frequency = { value: 1, max: 1, per: "day" };
    await run(ctx);
    expect(ctx.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });

  it("a failed mount rolls the steed back and spends nothing", async () => {
    mountRider.mockResolvedValue({ mounted: false, reason: "no room" });
    const ctx = withToken(setup());
    ctx.combat.combatants.push({ id: "cbNew", name: "x", tokenId: "newToken", actorId: "newActor", getFlag: () => undefined });
    const result = await run(ctx);
    expect(result).toEqual({ performed: false });
    expect(ctx.combat.deleteEmbeddedDocuments).toHaveBeenCalledWith("Combatant", ["cbNew"]);
    expect(ctx.item.toMessage).not.toHaveBeenCalled();
    expect(ctx.item.update).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("no action spent") }));
  });

  it("a failure while deriving cleans up the same way", async () => {
    summonActor.update.mockRejectedValue(new Error("boom"));
    const ctx = withToken(setup());
    ctx.combat.combatants.push({ id: "cbNew", name: "x", tokenId: "newToken", actorId: "newActor", getFlag: () => undefined });
    expect(await run(ctx)).toEqual({ performed: false });
    expect(mountRider).not.toHaveBeenCalled();
    expect(ctx.combat.deleteEmbeddedDocuments).toHaveBeenCalledWith("Combatant", ["cbNew"]);
  });

  it("re-checks the gates at execution time (a live mount or lockout since the vocabulary was built)", async () => {
    const live = { id: "mc1", isDefeated: false, token: {}, actor: { system: { attributes: { hp: { value: 20 } } } }, getFlag: () => undefined };
    expect(await run(withToken(setup({ flags: { mount: { mountCombatantId: "mc1" } }, mountCombatants: [live] })))).toEqual({ performed: false });
    expect(await run(withToken(setup({ flags: { mountLockoutUntil: 5000 } })))).toEqual({ performed: false });
    expect(spawnCreatures).not.toHaveBeenCalled();
  });

  it("an unresolvable base creature spawns nothing", async () => {
    findCreatures.mockResolvedValue([]);
    expect(await run(withToken(setup()))).toEqual({ performed: false });
    expect(spawnCreatures).not.toHaveBeenCalled();
  });

  it("records the waived clock on the combat when the game clock is unreadable", async () => {
    globalThis.game.time = {};
    const ctx = withToken(setup({ flags: { mountLockoutUntil: 99999 } }));
    await run(ctx);
    expect(ctx.combat.setFlag).toHaveBeenCalledWith(MODULE_ID, "mountClockWaived", true);
  });
});

// #1069 live (0.134.248): the steed's only HP update was `{max: 58, value: 58}` going in and
// `{max: 58, value: 36}` coming out. pf2e's ActorPF2e._preUpdate clamps an incoming hp.value to
// the CURRENT max (36, the stock War Horse's) unless the update option allowHPOverage is set
// (pf2e.mjs ~36220: `allowHPOverage ? Math.max(0, v) : Math.clamp(v, 0, max - unrecoverable)`).
describe("applyDerivedStats against pf2e's hp.value clamp (#1069)", () => {
  function pf2eLikeActor(hp) {
    const source = { max: hp.max, value: hp.value };
    return {
      _source: { system: { attributes: { hp: source } } },
      system: { traits: { value: ["animal"] } },
      async update(changes, options = {}) {
        const out = { ...changes };
        if (typeof out["system.attributes.hp.value"] === "number") {
          const v = out["system.attributes.hp.value"];
          out["system.attributes.hp.value"] = options.allowHPOverage ? Math.max(0, v) : Math.min(Math.max(0, v), source.max);
        }
        if (typeof out["system.attributes.hp.max"] === "number") source.max = out["system.attributes.hp.max"];
        if (typeof out["system.attributes.hp.value"] === "number") source.value = out["system.attributes.hp.value"];
      },
    };
  }
  const stats = (max) => ({
    size: "lg", hp: { max }, ac: 27, saves: { fortitude: 17, reflex: 15, will: 14 },
    speeds: { land: 80, fly: 80 }, walkOnWater: true, traits: ["summoned", "minion"],
  });

  it.each([[58], [133]])("a War Horse (36/36) made a %i-HP steed is at full HP", async (max) => {
    const actor = pf2eLikeActor({ max: 36, value: 36 });
    globalThis.game.actors = { get: () => actor };
    await applyDerivedStats("a1", stats(max), { name: "Steed" });
    expect(actor._source.system.attributes.hp).toEqual({ max, value: max });
  });

  it("a steed with a LOWER max than the stock horse is full too (value is not left above max)", async () => {
    const actor = pf2eLikeActor({ max: 36, value: 36 });
    globalThis.game.actors = { get: () => actor };
    await applyDerivedStats("a1", stats(20), { name: "Steed" });
    expect(actor._source.system.attributes.hp).toEqual({ max: 20, value: 20 });
  });
});
