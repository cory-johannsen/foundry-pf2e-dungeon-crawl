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
    expect(out.system.duration).toEqual({ value: 6, unit: "seconds", expiry: null, sustained: false });
    expect(out.system.start.value).toBe(1000);
    expect(out.flags[MODULE_ID][HAZARD_BUFF_FLAG]).toMatchObject({ expiresAtWorldTime: 1006, sourceActorUuid: "Actor.crowd" });
    expect(out._id).toBeUndefined();
    expect(out.name).toBe("Effect: Catchy Slogan");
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
