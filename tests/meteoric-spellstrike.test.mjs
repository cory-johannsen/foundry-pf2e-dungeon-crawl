import { describe, it, expect, vi } from "vitest";
import { MAGUS_FEATS, findMagusFeat } from "../scripts/spellstrike.mjs";
import { creaturesOnLine, applyMeteoricTrail, meteoricLineDamage, meteoricReachFeet, meteoricStrikes, readMeteoricType } from "../scripts/meteoric-spellstrike.mjs";
import { real } from "./helpers/magus-fixture.mjs";

// #2225: Meteoric Spellstrike (pf2e 8.7.2 level 10 Magus feat, 2 actions): a ranged Spellstrike against a target inside the
// weapon's first range increment; every creature on the line between the Magus and the target (both excluded) takes damage equal to
// double the spell's rank, no save, in force unless Arcane Cascade carries another type.

const G = 100;
const token = (gx, gy, { w = 1, h = 1 } = {}) => ({ x: gx * G, y: gy * G, width: w, height: h });
const body = (id, gx, gy, over = {}) => ({ id, name: id, isDefeated: false, token: token(gx, gy, over), actor: { applyDamage: vi.fn(async () => {}) } });
const combatOf = (...combatants) => ({ combatants, scene: { grid: { size: G, distance: 5 } } });
const clear = () => true;

describe("the table entry", () => {
  it("pins four real 8.7.2 sentences and reads the 2-action cost from the item", () => {
    const entry = MAGUS_FEATS.get("meteoric-spellstrike");
    expect(entry.kind).toBe("meteoric");
    expect(entry.verifiedText).toHaveLength(4);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("meteoric-spellstrike");
    expect(findMagusFeat(item)).toBe(entry);
    expect(item.system.actions.value).toBe(2);
    expect(warn).not.toHaveBeenCalled();
  });
  it("a drifted text disables the entry", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("meteoric-spellstrike");
    item.system.description.value = item.system.description.value.replace("double the spell's rank", "triple the spell's rank");
    expect(findMagusFeat(item)).toBeNull();
  });
});

describe("meteoricLineDamage", () => {
  it("is double the spell's rank", () => {
    expect(meteoricLineDamage(1)).toBe(2);
    expect(meteoricLineDamage(3)).toBe(6);
    expect(meteoricLineDamage(10)).toBe(20);
  });
  it("is 0 for a rank that is not a positive number", () => {
    for (const bad of [0, -2, NaN, undefined, null, "3"]) expect(meteoricLineDamage(bad)).toBe(0);
  });
});

describe("meteoricStrikes: ready ranged or thrown Strikes with a finite first increment", () => {
  const strike = (slug, { range = null, traits = [], type = "weapon", ready = true } = {}) => ({
    type: "strike", ready, slug, label: slug, traits: [],
    item: { slug, type, system: { range, traits: { value: traits }, category: "martial" } },
  });
  const actor = (...actions) => ({ system: { actions } });

  it("keeps a bow (compendium shape: a bare Number) and a live NPC-style `{ increment }` range", () => {
    expect(meteoricStrikes(actor(strike("shortbow", { range: 60 }))).map((a) => a.slug)).toEqual(["shortbow"]);
    expect(meteoricStrikes(actor(strike("sling", { range: { increment: 50 } }))).map((a) => a.slug)).toEqual(["sling"]);
  });
  it("keeps a thrown weapon's own thrown Strike (the system's clone has the range set) but not its melee Strike, which carries the thrown-N trait too", () => {
    expect(meteoricStrikes(actor(strike("dagger-thrown", { range: 10, traits: ["thrown-10"] }))).map((a) => a.slug)).toEqual(["dagger-thrown"]);
    expect(meteoricStrikes(actor(strike("dagger", { range: null, traits: ["thrown-10"] })))).toEqual([]);
  });
  it("never offers a melee weapon, an unready strike or a non-strike", () => {
    expect(meteoricStrikes(actor(strike("longsword")))).toEqual([]);
    expect(meteoricStrikes(actor(strike("shortbow", { range: 60, ready: false })))).toEqual([]);
    expect(meteoricStrikes(actor({ type: "action", slug: "x", item: { system: { range: 60 } } }))).toEqual([]);
    expect(meteoricStrikes({ system: {} })).toEqual([]);
  });
  it("the reach is the first range increment, in feet", () => {
    expect(meteoricReachFeet(strike("shortbow", { range: 60 }))).toBe(60);
    expect(meteoricReachFeet(strike("sling", { range: { increment: 50 } }))).toBe(50);
    expect(meteoricReachFeet(strike("dagger", { traits: ["thrown-10"] }))).toBeNull();
    expect(meteoricReachFeet(strike("longsword"))).toBeNull();
  });
});

describe("creaturesOnLine", () => {
  it("returns the creatures on the cells strictly between the Magus and the target", () => {
    const magus = body("mag", 0, 0);
    const target = body("tgt", 4, 0);
    const a = body("a", 1, 0);
    const b = body("b", 3, 0);
    const off = body("off", 2, 1);
    const hit = creaturesOnLine(combatOf(magus, a, off, b, target), magus, target, { hasLineOfSight: clear });
    expect(hit.map((c) => c.id)).toEqual(["a", "b"]);
  });
  it("hits allies, enemies and neutrals alike, never the Magus or the target", () => {
    const magus = body("mag", 0, 0);
    magus.token.disposition = -1;
    const target = body("tgt", 3, 0);
    target.token.disposition = -1;
    const ally = body("ally", 1, 0);
    ally.token.disposition = -1;
    const neutral = body("neutral", 2, 0);
    neutral.token.disposition = 0;
    const ids = creaturesOnLine(combatOf(magus, ally, neutral, target), magus, target, { hasLineOfSight: clear }).map((c) => c.id);
    expect(ids).toEqual(["ally", "neutral"]);
  });
  it("lists a creature once however many line cells its footprint covers, and counts one partly on the line", () => {
    const magus = body("mag", 0, 0);
    const target = body("tgt", 5, 0);
    const big = body("big", 2, 0, { w: 2, h: 2 }); // covers (2,0) (3,0) (2,1) (3,1): two line cells
    const partly = body("partly", 1, -1, { w: 1, h: 2 }); // covers (1,-1) (1,0): one line cell
    const ids = creaturesOnLine(combatOf(magus, big, partly, target), magus, target, { hasLineOfSight: clear }).map((c) => c.id);
    expect(ids).toEqual(["partly", "big"]);
  });
  it("skips a defeated creature, a combatant with no token, and one the Magus has no line of effect to", () => {
    const magus = body("mag", 0, 0);
    const target = body("tgt", 4, 0);
    const dead = body("dead", 1, 0);
    dead.isDefeated = true;
    const none = { id: "none", token: null, actor: {} };
    const walled = body("walled", 2, 0);
    const open = body("open", 3, 0);
    const los = vi.fn((_combat, _from, to) => to !== walled.token);
    const ids = creaturesOnLine(combatOf(magus, dead, none, walled, open, target), magus, target, { hasLineOfSight: los }).map((c) => c.id);
    expect(ids).toEqual(["open"]);
    expect(los).toHaveBeenCalledWith(expect.anything(), magus.token, walled.token);
  });
  it("walks the diagonal and a bent line over the same cells lineCells gives", () => {
    const magus = body("mag", 0, 0);
    const target = body("tgt", 3, 3);
    const mid = body("mid", 1, 1);
    expect(creaturesOnLine(combatOf(magus, mid, target), magus, target, { hasLineOfSight: clear }).map((c) => c.id)).toEqual(["mid"]);
  });
  it("is empty when the target is adjacent", () => {
    const magus = body("mag", 0, 0);
    const target = body("tgt", 1, 0);
    expect(creaturesOnLine(combatOf(magus, target), magus, target, { hasLineOfSight: clear })).toEqual([]);
  });
});

describe("readMeteoricType", () => {
  const actor = (flag, { stance = true } = {}) => ({
    getFlag: (_m, key) => (key === "arcaneCascadeType" ? flag : undefined),
    itemTypes: { effect: stance ? [{ slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade" }] : [] },
  });
  it("is force with no note when the Magus is not in the stance", () => {
    expect(readMeteoricType(actor(undefined, { stance: false }))).toEqual({ type: "force", note: null });
  });
  it("is the recorded type while in the stance", () => {
    expect(readMeteoricType(actor("fire"))).toEqual({ type: "fire", note: null });
  });
  it("is force with a GM note when in the stance with no record, or a record that is not a damage type", () => {
    for (const flag of [undefined, null, "", 7, {}, "not-a-type"]) {
      const r = readMeteoricType(actor(flag));
      expect(r.type).toBe("force");
      expect(r.note).toMatch(/Arcane Cascade/);
    }
  });
  it("is force with a GM note when the stance cannot be read", () => {
    const r = readMeteoricType({ getFlag: () => undefined });
    expect(r.type).toBe("force");
    expect(r.note).toMatch(/Arcane Cascade/);
  });
});

describe("applyMeteoricTrail", () => {
  class Roll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(String(this.formula).split("[")[0]); return this; }
  }
  const setup = (...others) => {
    const magus = body("mag", 0, 0);
    const target = body("tgt", 4, 0);
    const combat = combatOf(magus, ...others, target);
    const applyDefeat = vi.fn(async () => {});
    const deps = { hasLineOfSight: clear, applyDefeat, DamageRoll: Roll };
    return { magus, target, combat, deps, applyDefeat };
  };
  const spell = { name: "Fireball", system: { damage: { d0: { formula: "6d6", type: "fire" } } } };

  it("deals 2 x rank to each creature on the line through the system's damage path, force by default", async () => {
    const a = body("a", 1, 0);
    const b = body("b", 3, 0);
    const t = setup(a, b);
    const out = await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 3, type: "force", ...t.deps });
    expect(out.hits).toEqual([{ targetId: "a", damage: 6 }, { targetId: "b", damage: 6 }]);
    for (const c of [a, b]) {
      expect(c.actor.applyDamage).toHaveBeenCalledTimes(1);
      const arg = c.actor.applyDamage.mock.calls[0][0];
      expect(arg.damage.formula).toBe("6[force]");
      expect(arg.token).toBe(c.token);
    }
    expect(t.target.actor.applyDamage).not.toHaveBeenCalled();
    expect(t.magus.actor.applyDamage).not.toHaveBeenCalled();
    expect(t.applyDefeat).toHaveBeenCalledTimes(2);
  });
  it("uses the given damage type", async () => {
    const a = body("a", 2, 0);
    const t = setup(a);
    await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 4, type: "fire", ...t.deps });
    expect(a.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("8[fire]");
  });
  it("names the spell and each creature with its damage on the card line", async () => {
    const a = body("a", 1, 0);
    const t = setup(a);
    const out = await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 2, type: "force", ...t.deps });
    expect(out.line).toMatch(/Meteoric Spellstrike.*Fireball.*a.*4 force/);
  });
  it("says so when no creature is on the line", async () => {
    const t = setup();
    const out = await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 2, type: "force", ...t.deps });
    expect(out.hits).toEqual([]);
    expect(out.line).toMatch(/no creature on the line/);
  });
  it("a creature whose damage fails becomes a GM line and the others still take theirs", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = body("a", 1, 0);
    const b = body("b", 3, 0);
    a.actor.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const t = setup(a, b);
    const out = await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 3, type: "cold", ...t.deps });
    expect(out.hits).toEqual([{ targetId: "b", damage: 6 }]);
    expect(out.gmLines.join("\n")).toMatch(/a.*apply 6 cold by hand/);
    expect(b.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("never throws and falls back to a GM line when the line cannot be walked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = setup();
    const out = await applyMeteoricTrail({ combatants: null }, t.magus, { token: null }, { spell, rank: 3, type: "force", ...t.deps });
    expect(out.hits).toEqual([]);
    expect(out.gmLines.join("\n")).toMatch(/by hand/);
  });
  it("a rank that gives no damage applies nothing", async () => {
    const a = body("a", 1, 0);
    const t = setup(a);
    const out = await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 0, type: "force", ...t.deps });
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
    expect(out.gmLines.join("\n")).toMatch(/rank/);
  });
  it("the type note from the stance read is carried into the GM lines", async () => {
    const a = body("a", 1, 0);
    const t = setup(a);
    const out = await applyMeteoricTrail(t.combat, t.magus, t.target, { spell, rank: 3, type: "fire", typeNote: "Arcane Cascade note", ...t.deps });
    expect(out.gmLines).toContain("Arcane Cascade note");
  });
});
