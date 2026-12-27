import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { installTroopFlankable } from "../scripts/troop-flankable.mjs";
import { computeFlankedTokenIds } from "../scripts/flanking-indicator.mjs";

/**
 * #2938. A faithful stand-in for the pf2e 8.7.2 pieces (pf2e.mjs is a bundle, not importable here):
 *  - NPCPF2e.prepareBaseData (37843-37850): `flanking.flankable = !system.traits.value.includes("troop")`
 *    (traits.value is an Array live: pf2e calls .includes on it);
 *  - Document#prepareData order: prepareBaseData -> prepareEmbeddedDocuments (33743-33744: every rule's
 *    onApplyActiveEffects, ActiveEffectLike phase "applyAEs" by default, 41545/41593) -> prepareDerivedData;
 *  - Token#canFlank (28358), Token#isFlanking (28403), Token#onOppositeSides (28388-28401), isOffGuardFromFlanking (20199).
 */
function makeNpcClass() {
  return class NPC {
    constructor(traits, rules = []) {
      this.system = { traits: { value: traits }, attributes: { flanking: { canFlank: true, flankable: true, offGuardable: true } } };
      this.rules = rules; // live item.system.rules objects
    }
    prepareBaseData() {
      this.system.attributes.flanking.flankable = !this.system.traits.value.includes("troop");
    }
    prepareData() {
      this.prepareBaseData();
      for (const r of this.rules) if (r.key === "ActiveEffectLike" && (r.phase ?? "applyAEs") === "applyAEs" && r.mode === "override") {
        const parts = r.path.split(".");
        let o = this;
        for (const p of parts.slice(0, -1)) o = o[p];
        o[parts.at(-1)] = r.value;
      }
    }
  };
}
const SHED_ARMOR_RULE = { key: "ActiveEffectLike", mode: "override", path: "system.attributes.flanking.flankable", value: false };

function prepared(NPC, traits, rules) {
  const a = new NPC(traits, rules);
  a.prepareData();
  return a;
}

describe("installTroopFlankable", () => {
  it("a troop is flankable after preparation (and a re-prepare keeps it)", () => {
    const NPC = makeNpcClass();
    expect(installTroopFlankable({ npcClass: NPC })).toBe(true);
    const a = prepared(NPC, ["animal", "dinosaur", "troop"]);
    expect(a.system.attributes.flanking.flankable).toBe(true);
    a.prepareData();
    expect(a.system.attributes.flanking.flankable).toBe(true);
  });

  it("without the wrapper a troop is not flankable (the stand-in reproduces the system)", () => {
    expect(prepared(makeNpcClass(), ["troop"]).system.attributes.flanking.flankable).toBe(false);
  });

  it("a later ActiveEffectLike override (Shed Armor) still wins, also on a troop", () => {
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC });
    expect(prepared(NPC, ["humanoid"], [SHED_ARMOR_RULE]).system.attributes.flanking.flankable).toBe(false);
    expect(prepared(NPC, ["troop"], [SHED_ARMOR_RULE]).system.attributes.flanking.flankable).toBe(false);
  });

  it("a non-troop is unchanged", () => {
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC });
    expect(prepared(NPC, ["humanoid"]).system.attributes.flanking.flankable).toBe(true);
    expect(prepared(NPC, []).system.attributes.flanking.flankable).toBe(true);
  });

  it("installs once: a second install does not double wrap", () => {
    const NPC = makeNpcClass();
    const spy = vi.spyOn(NPC.prototype, "prepareBaseData");
    expect(installTroopFlankable({ npcClass: NPC })).toBe(true);
    const first = NPC.prototype.prepareBaseData;
    expect(installTroopFlankable({ npcClass: NPC })).toBe(true);
    expect(NPC.prototype.prepareBaseData).toBe(first);
    prepared(NPC, ["troop"]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("a throwing original propagates and leaves the system's value alone", () => {
    const NPC = makeNpcClass();
    NPC.prototype.prepareBaseData = function () { this.system.attributes.flanking.flankable = false; throw new Error("boom"); };
    installTroopFlankable({ npcClass: NPC });
    const a = new NPC(["troop"]);
    expect(() => a.prepareBaseData()).toThrow("boom");
    expect(a.system.attributes.flanking.flankable).toBe(false);
  });

  it("never throws on a malformed actor (no system / flanking / traits), and accepts a Set of traits", () => {
    const NPC = makeNpcClass();
    NPC.prototype.prepareBaseData = function () {};
    installTroopFlankable({ npcClass: NPC });
    const bare = new NPC([]);
    bare.system = undefined;
    expect(() => bare.prepareBaseData()).not.toThrow();
    const noFlanking = new NPC([]);
    noFlanking.system = { traits: { value: new Set(["troop"]) }, attributes: {} };
    expect(() => noFlanking.prepareBaseData()).not.toThrow();
  });

  it("live shape (verifier probe): unlinked synthetic actor, traits Array, flanking {flankable:false, canFlank:true, offGuardable:true}", () => {
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC });
    for (const segments of [2, 4]) {
      const actors = Array.from({ length: segments }, () => {
        const a = new NPC(["animal", "troop"]);
        a.system.attributes.flanking = { flankable: false, canFlank: true, offGuardable: true };
        a.otherSegments = new Array(segments - 1).fill({});
        a.prepareData();
        return a;
      });
      for (const a of actors) expect(a.system.attributes.flanking).toEqual({ flankable: true, canFlank: true, offGuardable: true });
    }
  });

  it("returns false (no throw) when there is no class or no prepareBaseData", () => {
    expect(installTroopFlankable({ npcClass: null })).toBe(false);
    expect(installTroopFlankable({ npcClass: class {} })).toBe(false);
  });

  it("takes the NPC class from CONFIG.PF2E.Actor.documentClasses.npc, not the Actor proxy", () => {
    const NPC = makeNpcClass();
    const saved = globalThis.CONFIG;
    globalThis.CONFIG = { PF2E: { Actor: { documentClasses: { npc: NPC } } }, Actor: { documentClass: class Proxyish {} } };
    try {
      expect(installTroopFlankable()).toBe(true);
      expect(NPC.prototype.prepareBaseData.__pf2edcWrapped).toBe(true);
    } finally {
      globalThis.CONFIG = saved;
    }
  });
});

// ---- flanking through the stand-in token code ----
const SQ = 100;
function tokenFor(NPC, id, { traits = ["humanoid"], alliance, x, y, w = 1, h = 1, rules }) {
  const actor = prepared(NPC, traits, rules);
  actor.alliance = alliance;
  actor.level = 1;
  actor.isAllyOf = (o) => o.alliance === alliance;
  const t = {
    id, actor, x: x * SQ, y: y * SQ, w: w * SQ, h: h * SQ, hidden: false,
    bounds() { return { left: this.x, top: this.y, right: this.x + this.w, bottom: this.y + this.h, cx: this.x + this.w / 2, cy: this.y + this.h / 2 }; },
    distanceTo(o) { // squares between bounds, 1 = adjacent (Chebyshev)
      const a = this.bounds(), b = o.bounds();
      const dx = Math.max(0, a.left - b.right, b.left - a.right) / SQ, dy = Math.max(0, a.top - b.bottom, b.top - a.bottom) / SQ;
      return Math.max(dx, dy) * 5 + 5;
    },
    // pf2e Token#canFlank (28358)
    canFlank(o, opts = {}) {
      if (this.hidden || o.hidden || this === o) return false;
      const a = this.actor, flankable = opts.ignoreFlankable || o.actor?.system.attributes.flanking.flankable;
      if (!(a.system.attributes.flanking.canFlank && flankable) || a.isAllyOf(o.actor)) return false;
      return 5 >= this.distanceTo(o);
    },
    // pf2e Token#isFlanking (28403), without Gang Up
    isFlanking(o) {
      if (!this.canFlank(o)) return false;
      const allies = layer.filter((r) => r.actor.isAllyOf(this.actor) && r.canFlank(o, { ignoreFlankable: true }));
      return allies.some((al) => onOppositeSides(this, al, o));
    },
  };
  layer.push(t);
  return t;
}
let layer = [];
// pf2e Token#onOppositeSides (28388-28401): the line between the two centers crosses two opposite edges of the TARGET's bounds
function seg(p, q, r, s) {
  const o = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const A = { x: p[0], y: p[1] }, B = { x: q[0], y: q[1] }, C = { x: r[0], y: r[1] }, D = { x: s[0], y: s[1] };
  return o(A, B, C) * o(A, B, D) <= 0 && o(C, D, A) * o(C, D, B) <= 0;
}
function onOppositeSides(a, b, target) {
  const A = a.bounds(), B = b.bounds(), T = target.bounds();
  const ca = [A.cx, A.cy], cb = [B.cx, B.cy];
  const x = (p, q) => seg(ca, cb, p, q);
  return (x([T.left, T.top], [T.left, T.bottom]) && x([T.right, T.top], [T.right, T.bottom])) || (x([T.left, T.top], [T.right, T.top]) && x([T.left, T.bottom], [T.right, T.bottom]));
}
// pf2e isOffGuardFromFlanking (20199)
const offGuardFromFlanking = (target) => !!target.actor.system.attributes.flanking.flankable && target.actor.system.attributes.flanking.offGuardable;

describe("flanking a troop segment (stand-in token code, wrapper installed)", () => {
  function scene() {
    layer = [];
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC });
    // a 2x2-square (10 ft) segment at squares (4,4)-(5,5); a sibling segment east of it at (6,4)
    const segment = tokenFor(NPC, "seg1", { traits: ["troop"], alliance: "opposition", x: 4, y: 4, w: 2, h: 2 });
    const sibling = tokenFor(NPC, "seg2", { traits: ["troop"], alliance: "opposition", x: 6, y: 4, w: 2, h: 2 });
    return { NPC, segment, sibling };
  }
  it("two PCs on opposite sides of ONE segment flank it and the attack gets off-guard", () => {
    const { NPC, segment } = scene();
    const west = tokenFor(NPC, "w", { alliance: "party", x: 3, y: 4 });
    const north = tokenFor(NPC, "n", { alliance: "party", x: 4, y: 3 });
    const south = tokenFor(NPC, "s", { alliance: "party", x: 4, y: 6 });
    expect(north.isFlanking(segment)).toBe(true);
    expect(south.isFlanking(segment)).toBe(true);
    expect(offGuardFromFlanking(segment)).toBe(true);
    expect(west.isFlanking(segment)).toBe(false); // no ally opposite west (east is the sibling, an enemy)
  });
  it("opposite sides of the whole troop, not of the targeted segment, do not flank", () => {
    const { NPC, segment } = scene();
    // west of segment 1 and east of the sibling: opposite sides of the troop, but the east PC is not adjacent to seg1
    const west = tokenFor(NPC, "w", { alliance: "party", x: 3, y: 4 });
    tokenFor(NPC, "e", { alliance: "party", x: 8, y: 4 });
    expect(west.isFlanking(segment)).toBe(false);
  });
  it("the Flanked badge set contains the flanked segment only", () => {
    const { NPC, segment, sibling } = scene();
    tokenFor(NPC, "n", { alliance: "party", x: 4, y: 3 });
    tokenFor(NPC, "s", { alliance: "party", x: 4, y: 6 });
    const ids = computeFlankedTokenIds(layer);
    expect(ids.has(segment.id)).toBe(true);
    expect(ids.has(sibling.id)).toBe(false);
  });
  it("a four-segment block: PCs on opposite sides of the whole troop (not of one segment) flank nothing; two PCs that are not opposite flank nothing", () => {
    layer = [];
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC });
    [[4, 4], [6, 4], [4, 6], [6, 6]].forEach(([x, y], i) => tokenFor(NPC, `q${i}`, { traits: ["troop"], alliance: "opposition", x, y, w: 2, h: 2 }));
    tokenFor(NPC, "w", { alliance: "party", x: 3, y: 4 });
    tokenFor(NPC, "e", { alliance: "party", x: 8, y: 4 });
    expect([...computeFlankedTokenIds(layer)].filter((id) => id.startsWith("q"))).toEqual([]);
    layer = [];
    [[4, 4], [6, 4], [4, 6], [6, 6]].forEach(([x, y], i) => tokenFor(NPC, `q${i}`, { traits: ["troop"], alliance: "opposition", x, y, w: 2, h: 2 }));
    tokenFor(NPC, "n", { alliance: "party", x: 4, y: 3 });
    tokenFor(NPC, "n2", { alliance: "party", x: 3, y: 5 }); // west of q0: not opposite the north PC
    expect([...computeFlankedTokenIds(layer)].filter((id) => id.startsWith("q"))).toEqual([]);
  });
  it("a troop wearing Shed Armor cannot be flanked", () => {
    layer = [];
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC });
    const segment = tokenFor(NPC, "seg1", { traits: ["troop"], alliance: "opposition", x: 4, y: 4, w: 2, h: 2, rules: [SHED_ARMOR_RULE] });
    const n = tokenFor(NPC, "n", { alliance: "party", x: 4, y: 3 });
    tokenFor(NPC, "s", { alliance: "party", x: 4, y: 6 });
    expect(n.isFlanking(segment)).toBe(false);
    expect(offGuardFromFlanking(segment)).toBe(false);
  });
});

describe("refresh of already-prepared troops at install (#2938: actors prepared before ready)", () => {
  // live shape: Array traits, unlinked synthetic actor per segment, flanking {flankable:false, canFlank, offGuardable}
  function preparedBeforeInstall(NPC, traits, rules, type = "npc") {
    const a = new NPC(traits, rules);
    a.type = type;
    a.system.attributes.flanking = { flankable: false, canFlank: true, offGuardable: true };
    a.prepareData(); // prepared by the UNwrapped class, as at world load
    a.reset = vi.fn(() => a.prepareData()); // pf2e's own idiom (actor.reset(), pf2e.mjs:3793) re-runs prepareData
    return a;
  }
  it.each([2, 4])("re-prepares each already-prepared troop segment (%i segments) so flankable becomes true", (n) => {
    const NPC = makeNpcClass();
    const segs = Array.from({ length: n }, () => preparedBeforeInstall(NPC, ["animal", "troop"]));
    segs.forEach((a) => expect(a.system.attributes.flanking.flankable).toBe(false));
    expect(installTroopFlankable({ npcClass: NPC, refreshTargets: () => segs })).toBe(true);
    for (const a of segs) {
      expect(a.reset).toHaveBeenCalledTimes(1);
      expect(a.system.attributes.flanking.flankable).toBe(true);
    }
  });
  it("a Shed Armor troop stays false (its rule runs in the re-prepare); a non-troop and a non-NPC are not touched; already-true is skipped", () => {
    const NPC = makeNpcClass();
    const shed = preparedBeforeInstall(NPC, ["troop"], [SHED_ARMOR_RULE]);
    const plain = preparedBeforeInstall(NPC, ["humanoid"]);
    plain.system.attributes.flanking.flankable = false; // a non-troop that is false for some other reason is still not ours to touch
    const pc = preparedBeforeInstall(NPC, ["troop"], [], "character");
    const done = preparedBeforeInstall(NPC, ["troop"]);
    done.system.attributes.flanking.flankable = true;
    installTroopFlankable({ npcClass: NPC, refreshTargets: () => [shed, plain, pc, done] });
    expect(shed.reset).toHaveBeenCalledTimes(1);
    expect(shed.system.attributes.flanking.flankable).toBe(false);
    expect(plain.reset).not.toHaveBeenCalled();
    expect(pc.reset).not.toHaveBeenCalled();
    expect(done.reset).not.toHaveBeenCalled();
  });
  it("a throwing re-prepare on one actor does not stop the others, and install never throws", () => {
    const NPC = makeNpcClass();
    const bad = preparedBeforeInstall(NPC, ["troop"]);
    bad.reset = vi.fn(() => { throw new Error("boom"); });
    const good = preparedBeforeInstall(NPC, ["troop"]);
    expect(installTroopFlankable({ npcClass: NPC, refreshTargets: () => [bad, good] })).toBe(true);
    expect(good.system.attributes.flanking.flankable).toBe(true);
  });
  it("a throwing target source is swallowed", () => {
    const NPC = makeNpcClass();
    expect(installTroopFlankable({ npcClass: NPC, refreshTargets: () => { throw new Error("no game"); } })).toBe(true);
  });
  it("falls back to prepareData when an actor has no reset()", () => {
    const NPC = makeNpcClass();
    const a = preparedBeforeInstall(NPC, ["troop"]);
    delete a.reset;
    installTroopFlankable({ npcClass: NPC, refreshTargets: () => [a] });
    expect(a.system.attributes.flanking.flankable).toBe(true);
  });
  it("no refresh on a second install", () => {
    const NPC = makeNpcClass();
    installTroopFlankable({ npcClass: NPC, refreshTargets: () => [] });
    const late = preparedBeforeInstall(NPC, ["troop"]);
    late.system.attributes.flanking.flankable = false;
    const targets = vi.fn(() => [late]);
    expect(installTroopFlankable({ npcClass: NPC, refreshTargets: targets })).toBe(true);
    expect(targets).not.toHaveBeenCalled();
    expect(late.reset).not.toHaveBeenCalled();
  });
  it("no refresh when the install fails", () => {
    const targets = vi.fn(() => []);
    expect(installTroopFlankable({ npcClass: null, refreshTargets: targets })).toBe(false);
    expect(targets).not.toHaveBeenCalled();
  });
  it("the default targets read game lazily: world actors plus troop-flagged scene tokens' actors, deduplicated", () => {
    const NPC = makeNpcClass();
    const world = preparedBeforeInstall(NPC, ["troop"]);
    const seg1 = preparedBeforeInstall(NPC, ["troop"]);
    const seg2 = preparedBeforeInstall(NPC, ["troop"]);
    const notTroopToken = preparedBeforeInstall(NPC, ["troop"]);
    const savedGame = globalThis.game;
    globalThis.game = {
      actors: [world],
      scenes: [{ tokens: [{ flags: { pf2e: { troop: { id: "t" } } }, actor: seg1 }, { flags: { pf2e: { troop: { id: "t" } } }, actor: seg2 }, { flags: {}, actor: notTroopToken }, { flags: { pf2e: { troop: { id: "t" } } }, actor: seg1 }] }],
    };
    try {
      installTroopFlankable({ npcClass: NPC });
    } finally {
      globalThis.game = savedGame;
    }
    for (const a of [world, seg1, seg2]) expect(a.system.attributes.flanking.flankable).toBe(true);
    expect(seg1.reset).toHaveBeenCalledTimes(1);
    expect(notTroopToken.reset).not.toHaveBeenCalled();
  });
});

describe("wiring and leaf hygiene", () => {
  const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  const leaf = readFileSync(new URL("../scripts/troop-flankable.mjs", import.meta.url), "utf8");
  it("module.mjs installs it once, from ready, through safeRegister", () => {
    expect(mod).toMatch(/import \{ installTroopFlankable \} from "\.\/troop-flankable\.mjs"/);
    expect(mod).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("installTroopFlankable", \(\) => installTroopFlankable\(\)\)\)/);
    expect(mod.match(/installTroopFlankable\(\)/g)).toHaveLength(1);
  });
  it("the leaf imports nothing and reads nothing at load", () => {
    expect(leaf).not.toMatch(/^\s*import\s/m);
    expect(leaf).not.toMatch(/dungeon-combat|cover-calc/);
  });
});
