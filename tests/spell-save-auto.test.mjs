// #4259: the pure rules: the stamp a player's save-spell card gets, who the acting client rolls for, and the area descriptor. Live shapes: spell.system.defense.save = { statistic, basic }, combatants with actor.saves.
import { describe, it, expect } from "vitest";
import { tokenIdsInShape, emanationAround, tokenIdsInCircle, buildSpellSaveStamp, aiSaveTargets, areaFor, pickSpellConditions, AI_SAVE_REGION_WAIT_MS, BURST_CENTRE_READING, regionForCard, cellOf, burstOriginCell, waitForRegion } from "../scripts/spell-save-auto.mjs";

const spell = (over = {}) => ({ name: "Made-Up Frost", system: { defense: { save: { statistic: "fortitude", basic: true } }, ...over }, spellcasting: { statistic: { dc: { value: 22 } } } });
const combat = { id: "cmb", round: 3, scene: { grid: { size: 100 } } };
const caster = { id: "cc" };
const tgt = (id, over = {}) => ({ id, isDefeated: false, actor: { saves: { fortitude: {}, reflex: {}, will: {} } }, ...over });

describe("buildSpellSaveStamp", () => {
  it("a Frostbite-shaped fixture: combat, caster, round, targets, dc, save, basic", () => {
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1"), tgt("t2")], spell: spell(), dc: 22 })).toEqual({ combatId: "cmb", casterId: "cc", round: 3, targetIds: ["t1", "t2"], dc: 22, save: "fortitude", basic: true, areaShape: null });
  });
  it("an area spell carries its shape; a non-basic save says so", () => {
    const s = spell({ area: { type: "cone", value: 15 }, defense: { save: { statistic: "reflex" } } });
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: s, dc: 20 })).toMatchObject({ areaShape: "cone", save: "reflex", basic: false });
  });
  it("null with no save, with no targets, with a non-number DC, with an unknown save slug", () => {
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: { system: {} }, dc: 20 })).toBeNull();
    expect(buildSpellSaveStamp({ combat, caster, targets: [], spell: spell(), dc: 20 })).toBeNull();
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: spell(), dc: NaN })).toBeNull();
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1")], spell: spell({ defense: { save: { statistic: "luck" } } }), dc: 20 })).toBeNull();
    expect(buildSpellSaveStamp({})).toBeNull();
  });
  it("a repeated target is listed once", () => {
    expect(buildSpellSaveStamp({ combat, caster, targets: [tgt("t1"), tgt("t1")], spell: spell(), dc: 20 }).targetIds).toEqual(["t1"]);
  });
});

describe("aiSaveTargets", () => {
  const stamp = { casterId: "cc", targetIds: ["ai", "pc", "dead", "cc", "done", "nosave", "gone"], save: "fortitude" };
  const members = [tgt("ai"), tgt("pc"), tgt("dead", { isDefeated: true }), tgt("cc"), tgt("done"), tgt("nosave", { actor: { saves: {} } })];
  const isAi = (c) => c.id !== "pc";
  it("keeps only living, non-caster, AI, rolling-capable, not-yet-rolled targets that exist", () => {
    expect(aiSaveTargets({ combatants: members }, stamp, { isAi, alreadyRolled: ["done"] }).map((c) => c.id)).toEqual(["ai"]);
  });
  it("reads a Collection-like combatants.contents too", () => {
    expect(aiSaveTargets({ combatants: { contents: members } }, stamp, { isAi, alreadyRolled: [] }).map((c) => c.id)).toEqual(["ai", "done"]);
  });
  it("no stamp or no isAi gives nothing", () => {
    expect(aiSaveTargets({ combatants: members }, null, { isAi })).toEqual([]);
    expect(aiSaveTargets({ combatants: members }, stamp, {})).toEqual([]);
  });
});

describe("areaFor", () => {
  const c = { token: { x: 300, y: 200 } };
  it("a cone, line or emanation starts at the caster's cell", () => {
    for (const shape of ["cone", "line", "emanation"]) expect(areaFor(combat, c, shape)).toEqual({ origin: { gx: 3, gy: 2 }, shape });
  });
  it("a burst (centre unknown), an unknown shape or no token position gives undefined", () => {
    expect(areaFor(combat, c, "burst")).toBeUndefined();
    expect(areaFor(combat, c, "wall")).toBeUndefined();
    expect(areaFor(combat, { token: {} }, "cone")).toBeUndefined();
    expect(areaFor(combat, null, "cone")).toBeUndefined();
  });
});

describe("pickSpellConditions (#4298)", () => {
  const row = { save: "reflex", degrees: { failure: { conditions: [{ slug: "slowed", value: 1 }] } } };
  const parsed = { failure: [{ slug: "frightened", value: 1 }], criticalFailure: [{ slug: "fleeing", value: null }] };
  it("a row for this save with the degree wins over the tags", () => {
    expect(pickSpellConditions({ row, parsed, outcome: "failure", save: "reflex" })).toEqual({ source: "row", degree: row.degrees.failure });
  });
  it("a row for this save without the degree is empty (the tags are not consulted)", () => {
    expect(pickSpellConditions({ row, parsed, outcome: "criticalFailure", save: "reflex" })).toEqual({ source: "none", reason: "empty" });
  });
  it("a row for another save is ignored: the tags apply", () => {
    expect(pickSpellConditions({ row, parsed, outcome: "failure", save: "will" })).toEqual({ source: "tags", conditions: parsed.failure });
  });
  it("tags for the degree; a degree without tags when others have them is empty; no tags at all is unreadable", () => {
    expect(pickSpellConditions({ parsed, outcome: "criticalFailure", save: "will" })).toEqual({ source: "tags", conditions: parsed.criticalFailure });
    expect(pickSpellConditions({ parsed, outcome: "success", save: "will" })).toEqual({ source: "none", reason: "empty" });
    expect(pickSpellConditions({ parsed: {}, outcome: "failure", save: "will" })).toEqual({ source: "none", reason: "unreadable" });
    expect(pickSpellConditions({ outcome: "failure", save: "will" })).toEqual({ source: "none", reason: "unreadable" });
    expect(pickSpellConditions()).toEqual({ source: "none", reason: "unreadable" });
    expect(pickSpellConditions({ parsed: { failure: [] }, outcome: "failure", save: "will" })).toEqual({ source: "none", reason: "unreadable" }); // an empty list is no tags
  });
});

describe("burst Region helpers (#4297)", () => {
  const live = (id, x = 250, y = 150) => ({ flags: { pf2e: { messageId: id } }, shapes: [{ type: "circle", x, y, radius: 300 }] });
  it("the wait bound is 30 s and the centre reading is one named constant", () => {
    expect(AI_SAVE_REGION_WAIT_MS).toBe(30000);
    expect(BURST_CENTRE_READING).toBe("round");
  });
  it("regionForCard matches the card id only, from an array or a Collection-like", () => {
    const a = live("m1");
    expect(regionForCard([live("m2"), a], "m1")).toBe(a);
    expect(regionForCard({ contents: [a] }, "m1")).toBe(a);
    expect(regionForCard([{ shapes: [] }, null], "m1")).toBeNull();
    expect(regionForCard([a], "")).toBeNull();
    expect(regionForCard(undefined, "m1")).toBeNull();
  });
  it("cellOf: the intersection reading rounds, the cell-centre reading floors", () => {
    expect(cellOf(250, 150, 100, "round")).toEqual({ gx: 3, gy: 2 });
    expect(cellOf(250, 150, 100, "floor")).toEqual({ gx: 2, gy: 1 });
    expect(cellOf(250, 150, 100)).toEqual(cellOf(250, 150, 100, BURST_CENTRE_READING));
    expect(cellOf(NaN, 1, 100)).toBeNull();
    expect(cellOf(1, 1, 0)).toBeNull();
  });
  it("burstOriginCell reads a live circle and refuses anything else", () => {
    expect(burstOriginCell(live("m"), 100)).toEqual({ gx: 3, gy: 2 });
    expect(burstOriginCell(live("m"), 100, "floor")).toEqual({ gx: 2, gy: 1 });
    expect(burstOriginCell({ shapes: [{ type: "rectangle", x: 0, y: 0 }] }, 100)).toBeNull();
    expect(burstOriginCell({ shapes: [] }, 100)).toBeNull();
    expect(burstOriginCell(null, 100)).toBeNull();
  });
  describe("waitForRegion", () => {
    const harness = (found) => {
      const subs = new Set();
      let timerFn = null;
      return {
        subs,
        fire: () => [...subs].forEach((f) => f()),
        timeout: () => timerFn?.(),
        opts: {
          find: () => found.value,
          subscribe: (cb) => { subs.add(cb); return () => subs.delete(cb); },
          timeoutMs: 50,
          setTimer: (fn, ms) => { timerFn = fn; return ms; },
          clearTimer: () => { timerFn = null; },
        },
        timerSet: () => timerFn !== null,
      };
    };
    it("an existing Region resolves at once with nothing subscribed", async () => {
      const found = { value: { id: 1 } };
      const h = harness(found);
      await expect(waitForRegion(h.opts)).resolves.toEqual({ id: 1 });
      expect(h.subs.size).toBe(0);
      expect(h.timerSet()).toBe(false);
    });
    it("a Region arriving through the subscription resolves it and unsubscribes", async () => {
      const found = { value: null };
      const h = harness(found);
      const p = waitForRegion(h.opts);
      h.fire();
      found.value = { id: 2 };
      h.fire();
      await expect(p).resolves.toEqual({ id: 2 });
      expect(h.subs.size).toBe(0);
      expect(h.timerSet()).toBe(false);
    });
    it("a notification with no matching Region does not resolve it; the timeout resolves null and unsubscribes", async () => {
      const found = { value: null };
      const h = harness(found);
      let settled = false;
      const p = waitForRegion(h.opts).then((v) => { settled = true; return v; });
      h.fire();
      await Promise.resolve();
      expect(settled).toBe(false);
      h.timeout();
      await expect(p).resolves.toBeNull();
      expect(h.subs.size).toBe(0);
    });
  });
});

describe("tokenIdsInCircle (#4393)", () => {
  const tok = (id, x, y, w = 1) => ({ id, x, y, width: w, height: w });
  it("a token is in when any part of its footprint is within the radius, the radius itself counting", () => {
    expect(tokenIdsInCircle({ x: 0, y: 0, radius: 100 }, [tok("on", 100, 0), tok("out", 101, 0), tok("in", -50, -50), tok("big", 150, 0, 2)])).toEqual(["on", "in"]);
  });
  it("no circle, or a non-finite one, is nothing", () => {
    expect(tokenIdsInCircle(null, [tok("a", 0, 0)])).toEqual([]);
    expect(tokenIdsInCircle({ x: NaN, y: 0, radius: 5 }, [tok("a", 0, 0)])).toEqual([]);
  });
});

describe("tokenIdsInShape / emanationAround (#4438)", () => {
  const tok = (id, gx, gy = 0) => ({ id, x: gx * 100, y: gy * 100, width: 1, height: 1 });
  it("a cone: a token with its centre or any corner in the wedge is in; behind the origin or past the radius is out; the rotation turns it", () => {
    const cone = { type: "cone", x: 0, y: 50, radius: 300, angle: 90, rotation: 0 };
    expect(tokenIdsInShape(cone, [tok("a", 1), tok("b", 5), tok("c", -3), tok("d", 1, 6)])).toEqual(["a"]);
    expect(tokenIdsInShape({ ...cone, rotation: 90 }, [tok("a", 1), tok("s", 0, 2)])).toEqual(["s"]);
  });
  it("a line runs from its origin along the rotation for its length and half its width either side", () => {
    const line = { type: "line", x: 0, y: 50, length: 250, width: 100, rotation: 0 };
    expect(tokenIdsInShape(line, [tok("a", 1), tok("far", 3), tok("side", 1, 3)])).toEqual(["a"]);
    expect(tokenIdsInShape({ ...line, rotation: 90 }, [tok("a", 1), tok("down", 0, 2)])).toEqual(["down"]);
  });
  it("fullyWithin (#4431, added late): an emanation catches a token only when its whole footprint is inside", () => {
    const shape = emanationAround({ x: 0, y: 0, width: 1, height: 1 }, 10, 5, 100); // -200..300 px
    const toks = [{ id: "in", x: 100, y: 0, width: 2, height: 1 }, { id: "half", x: 200, y: 0, width: 2, height: 1 }, { id: "out", x: 400, y: 0, width: 1, height: 1 }];
    expect(tokenIdsInShape(shape, toks, 100)).toEqual(["in", "half"]);
    expect(tokenIdsInShape(shape, toks, 100, { fullyWithin: true })).toEqual(["in"]); // "half" spans 200-400 px, past the 300 px edge
  });
  it("an emanation grows the base footprint by the radius; a square that only touches the edge is out", () => {
    const e = emanationAround({ x: 0, y: 0, width: 1, height: 1 }, 10, 5, 100);
    expect(e).toEqual({ type: "emanation", radius: 200, base: { x: 0, y: 0, width: 1, height: 1 } });
    expect(tokenIdsInShape(e, [tok("two", 2), tok("three", 3), tok("diag", 2, 2), tok("back", -2)])).toEqual(["two", "diag", "back"]);
  });
  it("a rectangle, an unknown shape and unreadable numbers", () => {
    expect(tokenIdsInShape({ type: "rectangle", x: 0, y: 0, width: 150, height: 100 }, [tok("a", 1), tok("b", 3)])).toEqual(["a"]);
    expect(tokenIdsInShape({ type: "ring" }, [tok("a", 0)])).toEqual([]);
    expect(tokenIdsInShape({ type: "cone", x: NaN, y: 0, radius: 1, angle: 90 }, [tok("a", 0)])).toEqual([]);
    expect(tokenIdsInShape(null, [tok("a", 0)])).toEqual([]);
    expect(emanationAround({ x: NaN }, 10)).toBeNull();
  });
});
