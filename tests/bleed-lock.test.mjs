import { describe, it, expect, vi } from "vitest";
import { buildZoneRegionData } from "../scripts/prose-zones.mjs";
import { CHECK_ROLL_CANCELLED } from "../scripts/check-roll-intercept.mjs";
import { bleedLockedAt, isBleedRecovery, bleedLockIntercept, bleedLockedRecovery } from "../scripts/bleed-lock.mjs";

// #1965: Sanguine Rain's bleed lock. The zone flag comes from the real producer (buildZoneRegionData). The roll shape
// is read from the pf2e 8.7.2 source (ConditionPF2e#rollRecovery: a statistic with slug "pd-recovery", check type
// "flat-check", extraRollOptions = the condition's getRollOptions("item"), which holds `item:damage:type:<type>`;
// StatisticCheck#roll builds `options` as a Set and CheckModifier(slug = the statistic's slug)). NOT captured live:
// the live capture is a ops-verifier gate.
const MODULE_ID = "pf2e-dungeon-crawl";
const circle = (cx, cy, r) => ({ x, y }) => Math.hypot(x - cx, y - cy) <= r;

/** A Region built from the real producer's data, as a live Region (getFlag) or as flags only. */
function region(id, cx, cy, r, over = {}, flagMode = "both") {
  const data = buildZoneRegionData({
    name: "Sanguine Rain", shape: "emanation", distanceFeet: 15, center: { x: cx, y: cy }, tokenRadiusPx: 0,
    concealsWithin: true, bleedLock: true, durationSeconds: 60, followsSource: false, sourceTokenId: "src", itemKey: "sanguine-rain|vitalia",
    behaviorRegistered: true, ...over,
  });
  const reg = { id, ...data, testPoint: circle(cx, cy, r) };
  if (flagMode === "flagsOnly") return reg;
  const flags = reg.flags;
  reg.getFlag = (ns, key) => flags?.[ns]?.[key];
  if (flagMode === "getFlagOnly") delete reg.flags;
  return reg;
}
const sceneOf = (regions, shape = "array") => ({
  grid: { size: 100, distance: 5 },
  regions: shape === "collection" ? { contents: regions, size: regions.length } : regions,
});
const P = (x, y) => ({ x, y, elevation: 0 });
const tokenIn = (scene, x, y, extra = {}) => ({ id: "t1", x, y, width: 1, height: 1, elevation: 0, parent: scene, ...extra });

describe("the zone flag from the real producer", () => {
  it("carries bleedLock only when asked", () => {
    expect(region("r", 0, 0, 100).flags[MODULE_ID].zone.bleedLock).toBe(true);
    expect(region("r", 0, 0, 100, { bleedLock: false }).flags[MODULE_ID].zone).not.toHaveProperty("bleedLock");
  });
});

describe("bleedLockedAt", () => {
  for (const mode of ["both", "getFlagOnly", "flagsOnly"]) {
    for (const shape of ["array", "collection"]) {
      it(`inside a bleedLock zone is locked (flag read ${mode}, scene.regions ${shape})`, () => {
        const sc = sceneOf([region("r", 0, 0, 100, {}, mode)], shape);
        expect(bleedLockedAt(sc, P(10, 10))).toBe(true);
        expect(bleedLockedAt(sc, P(500, 0))).toBe(false);
      });
    }
  }
  it("a zone without bleedLock does not lock, even concealing", () => {
    expect(bleedLockedAt(sceneOf([region("r", 0, 0, 100, { bleedLock: false })]), P(0, 0))).toBe(false);
  });
  it("bleedLock must be exactly true", () => {
    const r = region("r", 0, 0, 100);
    r.flags[MODULE_ID].zone.bleedLock = "yes";
    expect(bleedLockedAt(sceneOf([r]), P(0, 0))).toBe(false);
  });
  it("a throwing Region is skipped and an unreadable scene is false", () => {
    const broken = region("b", 0, 0, 100);
    broken.testPoint = () => { throw new Error("boom"); };
    expect(bleedLockedAt(sceneOf([broken, region("ok", 0, 0, 100)]), P(0, 0))).toBe(true);
    expect(bleedLockedAt(sceneOf([broken]), P(0, 0))).toBe(false);
    expect(bleedLockedAt(null, P(0, 0))).toBe(false);
    expect(bleedLockedAt({ get regions() { throw new Error("x"); } }, P(0, 0))).toBe(false);
  });
  it("works again once the zone is removed", () => {
    const regions = [region("r", 0, 0, 100)];
    const sc = sceneOf(regions);
    expect(bleedLockedAt(sc, P(0, 0))).toBe(true);
    regions.splice(0, 1);
    expect(bleedLockedAt(sc, P(0, 0))).toBe(false);
  });
});

describe("isBleedRecovery", () => {
  const opts = (...o) => new Set(["check:statistic:pd-recovery", "check:type:flat", "item:slug:persistent-damage", ...o]);
  const ctx = (o = opts("item:damage:type:bleed", "damage:type:bleed"), over = {}) => ({ type: "flat-check", actor: {}, options: o, ...over });
  it("a pd-recovery flat check for a bleed condition, options as a Set or an Array", () => {
    expect(isBleedRecovery({ slug: "pd-recovery" }, ctx())).toBe(true);
    expect(isBleedRecovery({ slug: "pd-recovery" }, ctx([...opts("item:damage:type:bleed")]))).toBe(true);
  });
  it("not a fire recovery, another flat check, another slug or a non-flat check", () => {
    expect(isBleedRecovery({ slug: "pd-recovery" }, ctx(opts("item:damage:type:fire")))).toBe(false);
    expect(isBleedRecovery({ slug: "flat" }, ctx())).toBe(false);
    expect(isBleedRecovery({ slug: "pd-recovery" }, ctx(undefined, { type: "skill-check" }))).toBe(false);
    expect(isBleedRecovery({ slug: "pd-recovery" }, ctx(new Set(["check:type:flat"])))).toBe(false);
  });
  it("never throws on missing parts", () => {
    expect(isBleedRecovery(undefined, undefined)).toBe(false);
    expect(isBleedRecovery({ slug: "pd-recovery" }, { type: "flat-check" })).toBe(false);
  });
});

describe("bleedLockIntercept", () => {
  const check = { slug: "pd-recovery" };
  const bleedCtx = (token, over = {}) => ({ type: "flat-check", actor: { deleteEmbeddedDocuments: vi.fn(), id: "a" }, token, options: new Set(["item:damage:type:bleed"]), ...over });
  const setup = () => {
    const sc = sceneOf([region("r", 0, 0, 400)]);
    const notify = vi.fn();
    return { sc, notify, run: bleedLockIntercept({ getScene: () => sc, notify }) };
  };

  it("cancels a bleed recovery by a creature in the zone and tells the roller; deletes nothing", () => {
    const { sc, notify, run } = setup();
    const ctx = bleedCtx(tokenIn(sc, 100, 100));
    expect(run(check, ctx)).toEqual({ [CHECK_ROLL_CANCELLED]: true });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(ctx.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("reads a Token placeable (document under .document) as well as a TokenDocument, and a scene taken from getScene", () => {
    const { sc, run } = setup();
    expect(run(check, bleedCtx({ document: tokenIn(sc, 100, 100) }))).toEqual({ [CHECK_ROLL_CANCELLED]: true });
    expect(run(check, bleedCtx(tokenIn(null, 100, 100)))).toEqual({ [CHECK_ROLL_CANCELLED]: true });
  });
  it("lets the roll through outside the zone, for fire, for another flat check, with no token", () => {
    const { sc, notify, run } = setup();
    expect(run(check, bleedCtx(tokenIn(sc, 5000, 5000)))).toBeNull();
    expect(run(check, bleedCtx(tokenIn(sc, 100, 100), { options: new Set(["item:damage:type:fire"]) }))).toBeNull();
    expect(run({ slug: "flat" }, bleedCtx(tokenIn(sc, 100, 100), { type: "flat-check", options: new Set(["target:hidden"]) }))).toBeNull();
    expect(run(check, bleedCtx(undefined))).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });
  it("fails open (null) when the scene cannot be read", () => {
    const run = bleedLockIntercept({ getScene: () => { throw new Error("x"); }, notify: vi.fn() });
    expect(run(check, bleedCtx(tokenIn(null, 100, 100)))).toBeNull();
  });
  it("a notify that throws still cancels", () => {
    const { sc } = setup();
    const run = bleedLockIntercept({ getScene: () => sc, notify: () => { throw new Error("ui"); } });
    expect(run(check, bleedCtx(tokenIn(sc, 100, 100)))).toEqual({ [CHECK_ROLL_CANCELLED]: true });
  });
  it("the same bleed recovery goes through once the zone is gone", () => {
    const regions = [region("r", 0, 0, 400)];
    const sc = sceneOf(regions);
    const run = bleedLockIntercept({ getScene: () => sc, notify: vi.fn() });
    expect(run(check, bleedCtx(tokenIn(sc, 100, 100)))).toEqual({ [CHECK_ROLL_CANCELLED]: true });
    regions.length = 0;
    expect(run(check, bleedCtx(tokenIn(sc, 100, 100)))).toBeNull();
  });
});

describe("bleedLockedRecovery (the module's own flat check, Wallow)", () => {
  // The live condition: actor.itemTypes.condition entry, slug "persistent-damage", system.persistent.damageType
  // (pf2e.mjs ConditionPF2e prepareBaseData reads system.persistent.{formula,damageType,dc}).
  const cond = (damageType) => ({ id: "c1", slug: "persistent-damage", system: { slug: "persistent-damage", persistent: { damageType, dc: 15, formula: "1d6" } } });
  const combatantAt = (sc, x, y, name = "Goblin") => ({ id: "cb", token: tokenIn(sc, x, y), actor: { name } });
  it("a bleed recovery in the zone returns the refusal text, naming the creature", () => {
    const sc = sceneOf([region("r", 0, 0, 400)]);
    expect(bleedLockedRecovery(combatantAt(sc, 100, 100), cond("bleed"))).toEqual({ text: "Goblin: the rain keeps persistent bleed damage from ending" });
  });
  it("a fire recovery in the zone, and a bleed recovery outside it, are not locked", () => {
    const sc = sceneOf([region("r", 0, 0, 400)]);
    expect(bleedLockedRecovery(combatantAt(sc, 100, 100), cond("fire"))).toBeNull();
    expect(bleedLockedRecovery(combatantAt(sc, 5000, 5000), cond("bleed"))).toBeNull();
  });
  it("falls back to the combatant's combat scene and falls open on an unreadable token", () => {
    const sc = sceneOf([region("r", 0, 0, 400)]);
    const cb = { id: "cb", token: { x: 100, y: 100, width: 1, height: 1 }, combat: { scene: sc }, actor: { name: "Ghoul" } };
    expect(bleedLockedRecovery(cb, cond("bleed"))?.text).toMatch(/^Ghoul:/);
    expect(bleedLockedRecovery({ id: "x", actor: {} }, cond("bleed"))).toBeNull();
    expect(bleedLockedRecovery(null, cond("bleed"))).toBeNull();
  });
  it("is unlocked after the zone is removed", () => {
    const regions = [region("r", 0, 0, 400)];
    const sc = sceneOf(regions);
    regions.length = 0;
    expect(bleedLockedRecovery(combatantAt(sc, 100, 100), cond("bleed"))).toBeNull();
  });
});

// recoverFromPersistent is a private function of the 28k-line dungeon-combat.mjs and cannot be driven alone, so its
// one-call wiring is pinned by source (a pin, not a behavior test: the behavior is bleedLockedRecovery above).
import { readFileSync } from "node:fs";
describe("recoverFromPersistent wiring (source pin)", () => {
  // #2388: recoverFromPersistent moved to combat-leaves.mjs with the leaf layer.
  const src = readFileSync(new URL("../scripts/combat-leaves.mjs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("async function recoverFromPersistent("), src.indexOf("async function rollPersistentRecovery("));
  it("asks bleedLockedRecovery after finding the condition and before rolling", () => {
    expect(src).toMatch(/import \{ bleedLockedRecovery \} from "\.\/bleed-lock\.mjs"/);
    const iFound = body.indexOf("if (!found) return null;");
    const iLock = body.indexOf("bleedLockedRecovery(combatant, found)");
    const iRoll = body.indexOf("rollPersistentRecovery(");
    expect(iFound).toBeGreaterThan(-1);
    expect(iLock).toBeGreaterThan(iFound);
    expect(iRoll).toBeGreaterThan(iLock);
  });
});
