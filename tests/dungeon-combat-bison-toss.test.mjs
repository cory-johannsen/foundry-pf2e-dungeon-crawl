import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { classifyReactionItem, buildDerivedReactionDefs, WIRED_TRIGGERS, EXECUTABLE_SHAPES } from "../scripts/npc-reaction-triggers.mjs";
import { collectOwnEventOptions } from "../scripts/npc-own-event.mjs";
import { collectProximityReactionOptions, executeShoveReaction, executeTossMove } from "../scripts/dungeon-combat.mjs";

// #2312: the Long-horned Bison's Toss (Shove a creature that ends its movement within reach of its horn) and the Beheaded Bison's Toss
// (after its own damaging horn Strike, Athletics vs Fortitude DC moves the target to another space within horn reach).
// Fixture: the two real Toss items from the pf2e 8.7.2 Quest for the Frozen Flame bestiary.
const REAL = JSON.parse(readFileSync(new URL("./fixtures/bison-toss-real.json", import.meta.url), "utf8"));
const GRID = 100;
const FT = 5;

let seq = 0;
const tossItem = (which, mutate = (h) => h) => ({
  id: `toss${++seq}`, type: "action", name: "Toss",
  system: { actionType: { value: "reaction" }, rules: [], traits: structuredClone(REAL[which].toss.system.traits), description: { value: mutate(REAL[which].toss.system.description.value) } },
});

function strike(slug, reachFt) {
  return {
    type: "strike", ready: true, slug, label: slug,
    traits: reachFt ? [{ name: `reach-${reachFt}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    variants: [{ roll: async () => {} }],
  };
}

function creature(id, gx, gy, { disposition = 1, which = null, mutate, reachFt = null, agent = true, hasHorn = true } = {}) {
  const flags = { agentControlled: agent };
  const items = which ? [tossItem(which, mutate)] : [];
  return {
    id, name: id, isDefeated: false, tokenId: `${id}-t`,
    token: { id: `${id}-t`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-a`, uuid: `Actor.${id}`, type: "npc", items, attributes: { shield: null },
      system: { actions: which && hasHorn ? [strike("horn", reachFt)] : [], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      saves: { fortitude: { dc: { value: 21 } } },
      applyDamage: async () => {},
    },
  };
}

function makeCombat(combatants, { round = 2 } = {}) {
  const flags = { dungeonSlot: 1 };
  return {
    id: `c${++seq}`, round,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    turns: combatants,
    scene: { id: "s1", grid: { size: GRID, distance: FT }, tokens: [], walls: { contents: [] } },
    getFlag: (_m, key) => (key === "reactionUsed" ? flags.reactionUsed : flags[key]),
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
}

beforeEach(() => {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) }, audio: { AudioHelper: { play: async () => {} } } };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: "m", ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = { user: { id: "gm1", isGM: true }, users: { activeGM: { isSelf: true } }, i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k }, settings: { get: () => 0 }, messages: { contents: [] } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("classification: the two Toss texts, pinned by hash", () => {
  it("the Long-horned Toss is an executable shoveReaction on proximityEndTurn with limb horn", () => {
    const c = classifyReactionItem(tossItem("longHorned"));
    expect(c.executable).toBe(true);
    expect(c.trigger).toMatchObject({ kind: "proximityEndTurn", params: { limb: "horn", reach: true } });
    expect(c.effect).toMatchObject({ shape: "shoveReaction", params: { limb: "horn" } });
  });
  it("the Beheaded Toss is an executable tossMove on ownStrikeHit that needs damage", () => {
    const c = classifyReactionItem(tossItem("beheaded"));
    expect(c.executable).toBe(true);
    expect(c.trigger).toMatchObject({ kind: "ownStrikeHit", params: { limb: "horn", requiresDamage: true } });
    expect(c.effect).toMatchObject({ shape: "tossMove", params: { limb: "horn" } });
  });
  it("a one-word change matches neither element, so it is not executable", () => {
    for (const which of ["longHorned", "beheaded"]) {
      const drifted = tossItem(which, (h) => h.replace("horns", "antlers"));
      expect(classifyReactionItem(drifted).executable).toBe(false);
    }
  });
  it("the new triggers and shapes are wired", () => {
    expect(WIRED_TRIGGERS).toContain("ownStrikeHit");
    expect(EXECUTABLE_SHAPES).toEqual(expect.arrayContaining(["shoveReaction", "tossMove"]));
  });
  it("the derived defs carry the shape and its params", () => {
    const [def] = buildDerivedReactionDefs({ items: [tossItem("beheaded")] });
    expect(def).toMatchObject({ shape: "tossMove", limb: "horn", triggers: ["ownStrikeHit"] });
    const [shove] = buildDerivedReactionDefs({ items: [tossItem("longHorned")] });
    expect(shove).toMatchObject({ shape: "shoveReaction", limb: "horn", triggers: ["proximityEndTurn"] });
  });
});

describe("Long-horned Toss: collectProximityReactionOptions (horn reach, not adjacency)", () => {
  const bison = () => creature("bison", 0, 0, { which: "longHorned", reachFt: 10 });
  const collect = (combat, subject) => collectProximityReactionOptions(combat, subject, { trigger: "proximityEndTurn" }, GRID, FT);
  it("offers the Toss to a creature ending its move two squares away (within the 10 ft horn reach)", () => {
    const pc = creature("pc", 2, 0, { disposition: -1 });
    const opts = collect(makeCombat([bison(), pc]), pc);
    expect(opts).toHaveLength(1);
    expect(opts[0].def.shape).toBe("shoveReaction");
    expect(opts[0].ctx.actionSlug).toBe("horn");
  });
  it("and to an adjacent one, but not to one outside reach", () => {
    const near = creature("pc", 1, 0, { disposition: -1 });
    expect(collect(makeCombat([bison(), near]), near)).toHaveLength(1);
    const far = creature("pc", 3, 0, { disposition: -1 });
    expect(collect(makeCombat([bison(), far]), far)).toEqual([]);
  });
  it("not when the reaction is spent or the horn is not ready", () => {
    const pc = creature("pc", 2, 0, { disposition: -1 });
    const combat = makeCombat([bison(), pc]);
    combat.flags.reactionUsed = { bison: 2 };
    expect(collect(combat, pc)).toEqual([]);
    const noHorn = creature("bison", 0, 0, { which: "longHorned", hasHorn: false });
    expect(collect(makeCombat([noHorn, pc]), pc)).toEqual([]);
  });
  it("a drifted text is never offered", () => {
    const drifted = creature("bison", 0, 0, { which: "longHorned", reachFt: 10, mutate: (h) => h.replace("horns", "antlers") });
    const pc = creature("pc", 2, 0, { disposition: -1 });
    expect(collect(makeCombat([drifted, pc]), pc)).toEqual([]);
  });
});

describe("executeShoveReaction", () => {
  const setup = () => {
    const reactor = creature("bison", 0, 0, { which: "longHorned", reachFt: 10 });
    const target = creature("pc", 2, 0, { disposition: -1 });
    const combat = makeCombat([reactor, target]);
    const [def] = buildDerivedReactionDefs(reactor.actor);
    return { combat, reactor, target, chosen: { reactor, def, ctx: { item: reactor.actor.items[0], actionSlug: "horn" } } };
  };
  it("spends the reaction once, runs the shove with no map, applies the degree and posts one card with the stride note", async () => {
    const { combat, reactor, target, chosen } = setup();
    const check = vi.fn(async () => "success");
    const apply = vi.fn(async () => "target pushed 5 ft");
    const result = await executeShoveReaction(combat, chosen, target, null, { check, apply });
    expect(result).toMatchObject({ performed: true, outcome: "success" });
    expect(check).toHaveBeenCalledWith(reactor, target);
    expect(apply).toHaveBeenCalledWith(reactor, target, "success");
    expect(combat.flags.reactionUsed).toEqual({ bison: 2 });
    const card = ChatMessage.calls.at(-1).content;
    expect(card).toContain("pushed 5 ft");
    expect(card).toContain("can't Stride");
  });
  it("each degree is passed through to the applier; a failed roll still spends the reaction", async () => {
    for (const outcome of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      const { combat, target, chosen } = setup();
      const apply = vi.fn(async () => "x");
      await executeShoveReaction(combat, chosen, target, null, { check: async () => outcome, apply });
      expect(apply.mock.calls[0][2]).toBe(outcome);
      expect(combat.flags.reactionUsed).toEqual({ bison: 2 });
    }
    const { combat, target, chosen } = setup();
    const apply = vi.fn();
    const r = await executeShoveReaction(combat, chosen, target, null, { check: async () => null, apply });
    expect(apply).not.toHaveBeenCalled();
    expect(r.performed).toBe(true);
  });
  it("refuses when the reaction is already spent, and never throws", async () => {
    const { combat, target, chosen } = setup();
    combat.flags.reactionUsed = { bison: 2 };
    expect(await executeShoveReaction(combat, chosen, target, null, { check: async () => "success", apply: vi.fn() })).toEqual({ performed: false });
    const fresh = setup();
    expect(await executeShoveReaction(fresh.combat, fresh.chosen, fresh.target, null, { check: async () => { throw new Error("boom"); }, apply: vi.fn() })).toEqual({ performed: false });
  });
});

describe("Beheaded Toss: the own-Strike offer", () => {
  const beheaded = () => creature("beheaded", 0, 0, { which: "beheaded" });
  const hit = (over = {}) => ({ target: creature("pc", 1, 0, { disposition: -1 }), outcome: "success", damaged: 7, limb: "horn", damageTypes: ["piercing"], ...over });
  const offer = (reactor, ctx, combat = makeCombat([reactor, ctx.target])) => collectOwnEventOptions(combat, reactor, "ownStrikeHit", ctx);
  it("offered after the bison's own horn Strike that dealt damage", () => {
    const opts = offer(beheaded(), hit());
    expect(opts).toHaveLength(1);
    expect(opts[0].def.shape).toBe("tossMove");
  });
  it("not after a miss, a Strike that dealt none, another limb, or with the reaction spent", () => {
    expect(offer(beheaded(), hit({ outcome: "failure" }))).toEqual([]);
    expect(offer(beheaded(), hit({ damaged: 0 }))).toEqual([]);
    expect(offer(beheaded(), hit({ limb: "hoof" }))).toEqual([]);
    const reactor = beheaded();
    const ctx = hit();
    const combat = makeCombat([reactor, ctx.target]);
    combat.flags.reactionUsed = { beheaded: 2 };
    expect(offer(reactor, ctx, combat)).toEqual([]);
  });
});

describe("executeTossMove", () => {
  const setup = (reactionUsed = null) => {
    const reactor = creature("beheaded", 0, 0, { which: "beheaded" });
    const target = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([reactor, target]);
    if (reactionUsed) combat.flags.reactionUsed = reactionUsed;
    const [def] = buildDerivedReactionDefs(reactor.actor);
    return { combat, reactor, target, chosen: { reactor, def, ctx: { item: reactor.actor.items[0], target, limb: "horn", damaged: 5, outcome: "success" } } };
  };
  const deps = (over = {}) => ({
    rollSkill: vi.fn(async () => ({ degree: "success", total: 25 })),
    freeCells: vi.fn(() => [{ gx: 1, gy: 1 }, { gx: 0, gy: 1 }]),
    allies: vi.fn(() => []),
    place: vi.fn(async () => {}),
    hazards: vi.fn(async () => []),
    ...over,
  });
  it("rolls Athletics against the target's Fortitude DC; a success places the target and runs the hazards over the new cell", async () => {
    const { combat, reactor, target, chosen } = setup();
    const d = deps();
    const result = await executeTossMove(combat, chosen, null, d);
    expect(d.rollSkill).toHaveBeenCalledWith(reactor.actor, "athletics", 21);
    expect(d.place).toHaveBeenCalledWith(target, { gx: 0, gy: 1 }); // row then column: (0,1) before (1,1)
    expect(d.hazards).toHaveBeenCalledWith(combat, target, [{ gx: 0, gy: 1 }]);
    expect(result).toMatchObject({ performed: true, moved: true });
    expect(combat.flags.reactionUsed).toEqual({ beheaded: 2 });
    expect(ChatMessage.calls.at(-1).content).toContain("pc");
  });
  it("a critical success moves too; a failure or critical failure leaves the target in place", async () => {
    const cs = deps({ rollSkill: vi.fn(async () => ({ degree: "criticalSuccess", total: 40 })) });
    expect((await executeTossMove(setup().combat, setup().chosen, null, cs)).moved).toBe(true);
    for (const degree of ["failure", "criticalFailure"]) {
      const { combat, chosen } = setup();
      const d = deps({ rollSkill: vi.fn(async () => ({ degree, total: 5 })) });
      const result = await executeTossMove(combat, chosen, null, d);
      expect(d.place).not.toHaveBeenCalled();
      expect(result).toMatchObject({ performed: true, moved: false });
      expect(combat.flags.reactionUsed).toEqual({ beheaded: 2 });
    }
  });
  it("with no free cell the target stays and the card says so", async () => {
    const { combat, chosen } = setup();
    const d = deps({ freeCells: vi.fn(() => []) });
    const result = await executeTossMove(combat, chosen, null, d);
    expect(d.place).not.toHaveBeenCalled();
    expect(result.moved).toBe(false);
    expect(ChatMessage.calls.at(-1).content).toContain("stays");
  });
  it("refuses when the reaction is spent or the Fortitude DC is unreadable (nothing spent), and never throws", async () => {
    const spent = setup({ beheaded: 2 });
    expect(await executeTossMove(spent.combat, spent.chosen, null, deps())).toEqual({ performed: false });
    const noDc = setup();
    noDc.chosen.ctx.target.actor.saves = {};
    expect(await executeTossMove(noDc.combat, noDc.chosen, null, deps())).toEqual({ performed: false });
    expect(noDc.combat.flags.reactionUsed).toBeUndefined();
    const boom = setup();
    expect(await executeTossMove(boom.combat, boom.chosen, null, deps({ rollSkill: async () => { throw new Error("x"); } }))).toEqual({ performed: false });
  });
});
