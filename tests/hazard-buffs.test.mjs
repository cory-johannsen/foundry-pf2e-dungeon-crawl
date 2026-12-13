// #1966: Catchy Slogan -- finding and buffing the hazards in an emanation.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { buffableHazardsInEmanation, hazardBuffSource, applyHazardBuff, HAZARD_BUFF_FLAG } from "../scripts/hazard-buffs.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = { size: 100, distance: 5 };

/** Live shape: HazardPF2e#system.actions is a prepared Array of strike statistics (pf2e 8.7.2 prepareDerivedData). */
const strike = (over = {}) => ({ type: "strike", ready: true, variants: [{ roll: vi.fn() }], ...over });

/** A hazard token. `flags` are read through actor.getFlag (the live path); `plain` puts them in actor.flags only. */
function hazardToken({ id = "h", gx, gy = 0, actions = [strike()], flags = {}, plain = false, type = "hazard", w = 1, h = 1 } = {}) {
  const actor = { id: `a-${id}`, type, name: id, system: { actions }, items: [], itemTypes: { effect: [] } };
  if (plain) actor.flags = { [MODULE_ID]: flags };
  else actor.getFlag = (_m, k) => flags[k];
  return { id, x: gx * GRID.size, y: gy * GRID.size, width: w, height: h, actor };
}
const source = (gx = 0, gy = 0) => ({ id: "crowd", x: gx * GRID.size, y: gy * GRID.size, width: 1, height: 1 });
const scene = (tokens) => ({ grid: GRID, tokens });
/** Foundry Collection stand-in: iterable of values with .contents. */
const collection = (arr) => Object.assign(new Map(arr.map((t) => [t.id, t])), { contents: arr });

describe("buffableHazardsInEmanation (#1966)", () => {
  const ids = (list) => list.map((r) => r.token.id);

  it("returns a strike trap 25 ft away and not one at 35 ft", () => {
    const near = hazardToken({ id: "near", gx: 5 }); // 5 squares from the source square = 25 ft
    const far = hazardToken({ id: "far", gx: 7 }); // 35 ft;
    const got = buffableHazardsInEmanation(scene([near, far]), source(0), 30);
    expect(ids(got)).toEqual(["near"]);
    expect(got[0].actor).toBe(near.actor);
  });

  it("#1966: the source's own token is never counted (an emanation does not include its source)", () => {
    const self = hazardToken({ id: "crowd", gx: 0 });
    const trap = hazardToken({ id: "trap", gx: 1 });
    expect(ids(buffableHazardsInEmanation(scene([self, trap]), source(0), 30))).toEqual(["trap"]);
    // the TokenDocument shape (a `.document`) and a source with no id behave the same
    expect(ids(buffableHazardsInEmanation(scene([self, trap]), { ...source(0), document: undefined }, 30))).toEqual(["trap"]);
    expect(ids(buffableHazardsInEmanation(scene([trap]), { x: 0, y: 0, width: 1, height: 1 }, 30))).toEqual(["trap"]);
  });

  it("skips fired, disabled, basic-save (no Strike), not-ready and non-hazard tokens", () => {
    const tokens = [
      hazardToken({ id: "ok", gx: 1 }),
      hazardToken({ id: "fired", gx: 1, flags: { trapTriggered: true } }),
      hazardToken({ id: "disabled", gx: 1, flags: { trapDisabled: true } }),
      hazardToken({ id: "basic", gx: 1, actions: [] }),
      hazardToken({ id: "notready", gx: 1, actions: [strike({ ready: false })] }),
      hazardToken({ id: "npc", gx: 1, type: "npc" }),
    ];
    expect(ids(buffableHazardsInEmanation(scene(tokens), source(0), 30))).toEqual(["ok"]);
  });

  it("skips a trap with two ready Strikes (the plan buffs exactly one)", () => {
    const two = hazardToken({ id: "two", gx: 1, actions: [strike(), strike()] });
    expect(buffableHazardsInEmanation(scene([two]), source(0), 30)).toEqual([]);
  });

  it("skips a token whose own spent flag is set (markTrapSpent)", () => {
    const t = hazardToken({ id: "spent", gx: 1 });
    t.getFlag = (_m, k) => (k === "trapSpent" ? true : undefined);
    expect(buffableHazardsInEmanation(scene([t]), source(0), 30)).toEqual([]);
  });

  it("reads the fired/disabled flags through getFlag and through a plain flags object", () => {
    const viaGet = hazardToken({ id: "g", gx: 1, flags: { trapTriggered: true } });
    const viaPlain = hazardToken({ id: "p", gx: 1, flags: { trapDisabled: true }, plain: true });
    const okPlain = hazardToken({ id: "okp", gx: 1, plain: true });
    expect(ids(buffableHazardsInEmanation(scene([viaGet, viaPlain, okPlain]), source(0), 30))).toEqual(["okp"]);
  });

  it("accepts scene.tokens as a Collection (live) and as an Array", () => {
    const list = [hazardToken({ id: "a", gx: 1 }), hazardToken({ id: "b", gx: 2 })];
    expect(ids(buffableHazardsInEmanation(scene(collection(list)), source(0), 30))).toEqual(["a", "b"]);
    expect(ids(buffableHazardsInEmanation(scene(list), source(0), 30))).toEqual(["a", "b"]);
  });

  it("uses the scene's grid by default and an override when given", () => {
    const t = hazardToken({ id: "t", gx: 2 }); // 2 squares = 10 ft
    expect(ids(buffableHazardsInEmanation(scene([t]), source(0), 10))).toEqual(["t"]);
    expect(ids(buffableHazardsInEmanation(scene([t]), source(0), 10, { gridDistance: 10 }))).toEqual([]);
  });

  it("never throws on a token with no actor", () => {
    expect(buffableHazardsInEmanation(scene([{ id: "x", x: 0, y: 0 }]), source(0), 30)).toEqual([]);
  });
});

// The real pack effect (pf2e 8.7.2, bestiary-effects, id wFpKEx9KSjoVg9xq); the compendium shape.
const data = checkPf2eDataDir();
const packEffect = () => JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/bestiary-effects/effect-catchy-slogan.json`, "utf8"));
// A fixture of the same effect for runs without the data checkout (same rules, shape copied from the pack file).
const EFFECT_FIXTURE = {
  _id: "wFpKEx9KSjoVg9xq", name: "Effect: Catchy Slogan", type: "effect", img: "icons/magic/control/buff-flight-wings-red.webp",
  system: {
    description: { value: "<p>You gain a +1 status bonus to attack and damage rolls.</p>" },
    duration: { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 },
    rules: [{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 1 }],
    start: { initiative: null, value: 0 },
    level: { value: 1 },
  },
};

describe("hazardBuffSource (#1966)", () => {
  it("builds a 6-second world-time effect from the pack effect, rules unchanged", () => {
    const out = hazardBuffSource(EFFECT_FIXTURE, { worldTime: 1000, sourceActorUuid: "Actor.crowd" });
    expect(out.system.rules).toEqual(EFFECT_FIXTURE.system.rules);
    expect(out.system.duration).toEqual({ value: 1, unit: "rounds", expiry: null, sustained: false });
    expect(out.system.start.value).toBe(1000);
    expect(out.flags[MODULE_ID][HAZARD_BUFF_FLAG]).toMatchObject({ expiresAtWorldTime: 1006, sourceActorUuid: "Actor.crowd" });
    expect(out._id).toBeUndefined();
    expect(out.name).toBe("Effect: Catchy Slogan");
  });

  // #1966 (live failure on 0.134.150): the effect's duration unit must be one pf2e's effect schema accepts, or Foundry
  // refuses to create it and Catchy Slogan "could not be used". Read live from CONFIG.Item.dataModels.effect (v14, pf2e 8.7.2).
  const PF2E_DURATION_UNITS = ["rounds", "minutes", "hours", "days", "unlimited", "encounter"];
  const PF2E_DURATION_EXPIRY = [null, "turn-start", "turn-end", "round-end"];
  it("uses a duration unit and expiry the pf2e effect schema accepts, for any length", () => {
    for (const seconds of [6, 12, 30]) {
      const { duration } = hazardBuffSource(EFFECT_FIXTURE, { worldTime: 0, seconds }).system;
      expect(PF2E_DURATION_UNITS, `${seconds}s`).toContain(duration.unit);
      expect(PF2E_DURATION_EXPIRY).toContain(duration.expiry);
      expect(Number.isInteger(duration.value) && duration.value >= 1).toBe(true);
    }
    expect(hazardBuffSource(EFFECT_FIXTURE, { worldTime: 0, seconds: 12 }).system.duration.value).toBe(2);
  });

  it("does not mutate its input and honours a custom length", () => {
    const copy = structuredClone(EFFECT_FIXTURE);
    const out = hazardBuffSource(EFFECT_FIXTURE, { worldTime: 10, seconds: 12 });
    expect(EFFECT_FIXTURE).toEqual(copy);
    expect(out.flags[MODULE_ID][HAZARD_BUFF_FLAG].expiresAtWorldTime).toBe(22);
  });

  it.skipIf(!data.ok)("matches the real pack file: same rules, FlatModifier status +1 on attack and damage", () => {
    const real = packEffect();
    expect(real._id).toBe("wFpKEx9KSjoVg9xq");
    const out = hazardBuffSource(real, { worldTime: 0 });
    expect(out.system.rules).toEqual(real.system.rules);
    expect(out.system.rules).toEqual([{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 1 }]);
    expect(EFFECT_FIXTURE.system.rules).toEqual(real.system.rules);
  });
});

describe("applyHazardBuff (#1966)", () => {
  /** A live-shaped hazard actor: itemTypes.effect is an Array, effects carry their flags and a delete(). */
  function liveHazard() {
    const effects = [];
    const actor = {
      itemTypes: { effect: effects },
      createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => {
        const doc = { ...d, id: `e${effects.length}`, delete: vi.fn(async () => { effects.splice(effects.indexOf(doc), 1); }) };
        effects.push(doc);
        return doc;
      })),
    };
    return actor;
  }

  it("creates the effect on the hazard", async () => {
    const actor = liveHazard();
    const src = hazardBuffSource(EFFECT_FIXTURE, { worldTime: 5 });
    expect(await applyHazardBuff(actor, src)).toBe(true);
    expect(actor.itemTypes.effect).toHaveLength(1);
  });

  it("removes a prior hazard-buff effect first: two uses leave one effect", async () => {
    const actor = liveHazard();
    await applyHazardBuff(actor, hazardBuffSource(EFFECT_FIXTURE, { worldTime: 5 }));
    await applyHazardBuff(actor, hazardBuffSource(EFFECT_FIXTURE, { worldTime: 8 }));
    expect(actor.itemTypes.effect).toHaveLength(1);
    expect(actor.itemTypes.effect[0].flags[MODULE_ID][HAZARD_BUFF_FLAG].expiresAtWorldTime).toBe(14);
  });

  it("leaves an unrelated effect alone and returns false when creation fails", async () => {
    const actor = liveHazard();
    const other = { name: "Effect: Catchy Slogan", flags: {}, delete: vi.fn() };
    actor.itemTypes.effect.push(other);
    await applyHazardBuff(actor, hazardBuffSource(EFFECT_FIXTURE, { worldTime: 5 }));
    expect(other.delete).not.toHaveBeenCalled();
    actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("nope"); });
    expect(await applyHazardBuff(actor, hazardBuffSource(EFFECT_FIXTURE, { worldTime: 6 }))).toBe(false);
  });
});

// ---- expiry (Task 3) ---------------------------------------------------------------------------------------
import { sweepExpiredHazardBuffs, registerHazardBuffHooks } from "../scripts/hazard-buffs.mjs";

/** A hazard token whose actor carries effects. Live shape: effect documents answer getFlag; plain ones carry `flags`. */
function buffedToken(id, effects) {
  const list = effects.map((e, i) => {
    const doc = { id: `${id}e${i}`, name: e.name ?? "Effect: Catchy Slogan", delete: vi.fn(async () => { list.splice(list.indexOf(doc), 1); }) };
    if (e.live) doc.getFlag = (_m, k) => (k === HAZARD_BUFF_FLAG ? e.flag : undefined);
    else doc.flags = { [MODULE_ID]: e.flag ? { [HAZARD_BUFF_FLAG]: e.flag } : {} };
    return doc;
  });
  return { id, x: 0, y: 0, width: 1, height: 1, actor: { type: "hazard", itemTypes: { effect: list } }, list };
}

describe("sweepExpiredHazardBuffs (#1966)", () => {
  it("removes an expired effect, keeps an unexpired one and one with no hazardBuff flag", async () => {
    const t = buffedToken("t", [
      { flag: { expiresAtWorldTime: 100 }, live: true },
      { flag: { expiresAtWorldTime: 200 } },
      { flag: null, name: "Effect: Something Else" },
    ]);
    expect(await sweepExpiredHazardBuffs(scene([t]), 100)).toBe(1);
    expect(t.list.map((e) => e.id)).toEqual(["te1", "te2"]);
  });

  it("removes at exactly the expiry second and later, whether or not the trap fired", async () => {
    const fired = buffedToken("fired", [{ flag: { expiresAtWorldTime: 106 }, live: true }]);
    fired.actor.getFlag = (_m, k) => (k === "trapTriggered" ? true : undefined);
    const unfired = buffedToken("unfired", [{ flag: { expiresAtWorldTime: 106 } }]);
    expect(await sweepExpiredHazardBuffs(scene(collection([fired, unfired])), 105)).toBe(0);
    expect(await sweepExpiredHazardBuffs(scene(collection([fired, unfired])), 106)).toBe(2);
    expect(fired.list).toHaveLength(0);
    expect(unfired.list).toHaveLength(0);
  });

  it("never throws: a failing delete or a token with no actor is skipped, the rest still go", async () => {
    const bad = buffedToken("bad", [{ flag: { expiresAtWorldTime: 1 } }]);
    bad.list[0].delete = vi.fn(async () => { throw new Error("nope"); });
    const good = buffedToken("good", [{ flag: { expiresAtWorldTime: 1 } }]);
    expect(await sweepExpiredHazardBuffs(scene([bad, { id: "x" }, good]), 50)).toBe(1);
    expect(good.list).toHaveLength(0);
  });

  it("reads the clock from game.time.worldTime by default and treats a missing clock as nothing expired", async () => {
    const t = buffedToken("t", [{ flag: { expiresAtWorldTime: 100 } }]);
    globalThis.game = { time: { worldTime: 99 } };
    expect(await sweepExpiredHazardBuffs(scene([t]))).toBe(0);
    globalThis.game = { time: { worldTime: 100 } };
    expect(await sweepExpiredHazardBuffs(scene([t]))).toBe(1);
    globalThis.game = {};
    const u = buffedToken("u", [{ flag: { expiresAtWorldTime: 1 } }]);
    expect(await sweepExpiredHazardBuffs(scene([u]))).toBe(0);
    delete globalThis.game;
  });
});

describe("registerHazardBuffHooks (#1966)", () => {
  function setup({ gm = true } = {}) {
    const handlers = {};
    const Hooks = { on: vi.fn((name, fn) => { handlers[name] = fn; }) };
    const t = buffedToken("t", [{ flag: { expiresAtWorldTime: 100 } }]);
    const sc = { id: "s1", ...scene([t]) };
    registerHazardBuffHooks(Hooks, () => gm, { scenes: () => [sc], worldTime: () => 100 });
    return { handlers, t, sc };
  }

  it("registers updateWorldTime, updateCombat and deleteCombat", () => {
    const { handlers } = setup();
    expect(Object.keys(handlers).sort()).toEqual(["deleteCombat", "updateCombat", "updateWorldTime"]);
  });

  it("updateWorldTime sweeps every scene at the new time (the hook's first argument)", async () => {
    const { handlers, t } = setup();
    await handlers.updateWorldTime(99, 1);
    expect(t.list).toHaveLength(1);
    await handlers.updateWorldTime(100, 1);
    expect(t.list).toHaveLength(0);
  });

  it("updateCombat sweeps on a turn or round change only; deleteCombat removes every buff left on the scene", async () => {
    const { handlers, t, sc } = setup();
    await handlers.updateCombat({ scene: sc }, { flags: {} });
    expect(t.list).toHaveLength(1);
    await handlers.updateCombat({ scene: sc }, { round: 2 });
    expect(t.list).toHaveLength(0);
    const again = setup();
    again.t.list[0].flags[MODULE_ID][HAZARD_BUFF_FLAG].expiresAtWorldTime = 9999;
    await again.handlers.deleteCombat({ scene: again.sc });
    expect(again.t.list).toHaveLength(0);
  });

  it("does nothing on a client that is not the active GM", async () => {
    const { handlers, t, sc } = setup({ gm: false });
    await handlers.updateWorldTime(500, 1);
    await handlers.updateCombat({ scene: sc }, { turn: 1 });
    await handlers.deleteCombat({ scene: sc });
    expect(t.list).toHaveLength(1);
  });
});

describe("module wiring (#1966)", () => {
  it("module.mjs imports and registers the hazard-buff hooks once", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src.match(/import \{[^}]*registerHazardBuffHooks[^}]*\} from "\.\/hazard-buffs\.mjs";/g)).toHaveLength(1);
    expect(src.match(/registerHazardBuffHooks\(Hooks\);/g)).toHaveLength(1);
  });
});
