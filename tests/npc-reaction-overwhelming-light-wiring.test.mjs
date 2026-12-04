import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  collectDarknessCounteractOptions,
  runProximityTurnReactions,
  strideByPosture,
} from "../scripts/dungeon-combat.mjs";
import {
  installStubs,
  creature,
  makeCombat,
  spellAreaRegion,
  installCaster,
  GRID,
  OVERWHELMING_LIGHT_HTML,
  sq,
} from "./helpers/reaction-wiring-stubs.mjs";

// #1422: Overwhelming Light (shining child) -- the reactor's OWN movement into,
// or turn start inside, a darkness-trait spell area offers a counteract
// (rank 7, +23 from the item); success removes the area; the reaction is spent
// when a counteract is attempted, not when it succeeds.

const child = (id, x, y, over = {}) => creature(id, x, y, { reactions: [["Overwhelming Light", OVERWHELMING_LIGHT_HTML]], ...over });
const pc = (id, x, y) => creature(id, x, y, { disposition: -1 });
const event = (extra = {}) => ({ trigger: "enteredOrBeganInDarkness", ...extra });
const collect = (combat, subject, extra) => collectDarknessCounteractOptions(combat, subject, event(extra));
const chatText = () => ChatMessage.calls.map((m) => m.content).join("\n");

beforeEach(() => {
  installStubs();
  installCaster({ dc: 30 });
});

describe("collectDarknessCounteractOptions", () => {
  it("offers the reactor its own square's darkness (begin turn, no path)", () => {
    const c = child("c", 3, 3);
    const region = spellAreaRegion({ x0: 2, y0: 2, x1: 4, y1: 4 });
    const opts = collect(makeCombat([c, pc("pc", 9, 9)], { regions: [region] }), c);
    expect(opts).toHaveLength(1);
    expect(opts[0].reactor).toBe(c);
    expect(opts[0].def.id).toBe("overwhelming-light");
    expect(opts[0].def.kind).toBe("counteractEffect");
    expect(opts[0].ctx.darkness).toMatchObject({ name: "Darkness", rank: 2, dc: 30 });
    expect(opts[0].ctx.item).toBe(c.actor.items[0]);
  });

  it("is not offered when the reactor is outside every darkness area", () => {
    const c = child("c", 8, 8);
    const region = spellAreaRegion({ x0: 2, y0: 2, x1: 4, y1: 4 });
    expect(collect(makeCombat([c, pc("pc", 9, 9)], { regions: [region] }), c)).toEqual([]);
  });

  it("a non-darkness spell area and an unresolved caster DC do not offer it", () => {
    const c = child("c", 3, 3);
    const fireball = spellAreaRegion({ name: "Fireball", slug: "fireball", traits: ["fire"], castRank: 3 });
    expect(collect(makeCombat([c], { regions: [fireball] }), c)).toEqual([]);
    installCaster({ actor: false });
    expect(collect(makeCombat([c], { regions: [spellAreaRegion()] }), c)).toEqual([]);
  });

  it("movement: entering from outside offers it, including passing through to a final square outside", () => {
    const c = child("c", 3, 3);
    const region = spellAreaRegion({ x0: 4, y0: 3, x1: 6, y1: 3 });
    const combat = makeCombat([c], { regions: [region] });
    // Origin outside, final square inside.
    expect(collect(combat, c, { path: [sq(2, 3), sq(3, 3), sq(4, 3)] })).toHaveLength(1);
    // Origin outside, passes through, ends outside again.
    expect(collect(combat, c, { path: [sq(3, 3), sq(4, 3), sq(5, 3), sq(6, 3), sq(7, 3)] })).toHaveLength(1);
    // Never touches the area.
    expect(collect(combat, c, { path: [sq(0, 0), sq(1, 0), sq(2, 0)] })).toEqual([]);
  });

  it("movement: staying inside the same area is not entering it", () => {
    const c = child("c", 4, 3);
    const region = spellAreaRegion({ x0: 3, y0: 3, x1: 7, y1: 3 });
    const combat = makeCombat([c], { regions: [region] });
    expect(collect(combat, c, { path: [sq(4, 3), sq(5, 3), sq(6, 3)] })).toEqual([]);
    // Leaving and re-entering is entering.
    expect(collect(makeCombat([c], { regions: [spellAreaRegion({ x0: 3, y0: 3, x1: 4, y1: 3 }), spellAreaRegion({ id: "b", x0: 7, y0: 3, x1: 8, y1: 3 })] }), c, { path: [sq(4, 3), sq(5, 3), sq(6, 3)] })).toEqual([]);
  });

  it("is only for the reactor itself: another creature's movement offers nothing", () => {
    const c = child("c", 3, 3);
    const mover = pc("pc", 3, 4);
    const region = spellAreaRegion({ x0: 2, y0: 2, x1: 4, y1: 5 });
    // The subject is the mover; the shining child is not the subject, so it is never a reactor.
    expect(collect(makeCombat([c, mover], { regions: [region] }), mover)).toEqual([]);
  });

  it("gates: not agent-controlled, defeated, burrowed, reaction spent, no such item", () => {
    const region = spellAreaRegion({ x0: 0, y0: 0, x1: 9, y1: 9 });
    const mk = (over) => child("c", 3, 3, over);
    expect(collect(makeCombat([mk({ agent: false })], { regions: [region] }), mk({ agent: false }))).toEqual([]);
    const dead = mk({ defeated: true });
    expect(collect(makeCombat([dead], { regions: [region] }), dead)).toEqual([]);
    const buried = mk();
    buried.token.flags.burrowed = { depthFeet: 10, round: 1 };
    expect(collect(makeCombat([buried], { regions: [region] }), buried)).toEqual([]);
    const spent = mk();
    const combat = makeCombat([spent], { regions: [region] });
    combat.flags.reactionUsed = { c: 2 };
    expect(collect(combat, spent)).toEqual([]);
    const plain = creature("p", 3, 3);
    expect(collect(makeCombat([plain], { regions: [region] }), plain)).toEqual([]);
  });
});

describe("begin-turn emission", () => {
  const setup = ({ castRank = 2, deleteImpl = null, dc = 30 } = {}) => {
    installCaster({ dc });
    const c = child("c", 3, 3);
    const region = spellAreaRegion({ x0: 2, y0: 2, x1: 4, y1: 4, castRank, deleteImpl });
    const combat = makeCombat([c, pc("pc", 9, 9)], { regions: [region] });
    combat.combatant = c;
    return { c, region, combat };
  };

  it("a counteract success removes the area and spends the reaction", async () => {
    const { region, combat } = setup({ castRank: 2 });
    vi.spyOn(Math, "random").mockReturnValue(0.5); // roll 11 + 23 = 34 vs DC 30: success, rank 2 <= 8
    await runProximityTurnReactions(combat, { turn: 0 });
    vi.restoreAllMocks();
    expect(region.deleted).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
    expect(chatText()).toMatch(/dispels the Darkness/);
  });

  it("a failed counteract leaves the area but still spends the reaction", async () => {
    const { region, combat } = setup({ castRank: 10 });
    vi.spyOn(Math, "random").mockReturnValue(0.5); // success on the check, but rank 10 > 7 + 1
    await runProximityTurnReactions(combat, { turn: 0 });
    vi.restoreAllMocks();
    expect(region.deleted).toBe(false);
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
    expect(chatText()).toMatch(/fails to overcome/);
  });

  it("a removal failure is reported to the GM and never thrown", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { combat } = setup({ castRank: 2, deleteImpl: async () => { throw new Error("denied"); } });
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    await runProximityTurnReactions(combat, { turn: 0 });
    vi.restoreAllMocks();
    spy.mockRestore();
    expect(chatText()).toMatch(/could not be removed automatically/);
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
  });

  it("anti-goal: an unresolved caster DC spends nothing and removes nothing", async () => {
    const { region, combat } = setup({});
    installCaster({ actor: false });
    await runProximityTurnReactions(combat, { turn: 0 });
    expect(region.deleted).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("another creature's turn start inside the darkness does not trigger it", async () => {
    const { region, combat } = setup({});
    const other = pc("other", 3, 4);
    combat.combatants.push(other);
    combat.combatant = other;
    await runProximityTurnReactions(combat, { turn: 1 });
    expect(region.deleted).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("movement-end emission", () => {
  it("an AI Stride that passes through darkness offers the mover its own counteract once", async () => {
    installCaster({ dc: 30 });
    const c = child("c", 0, 0);
    const target = pc("pc", 12, 0);
    const region = spellAreaRegion({ x0: 4, y0: 0, x1: 6, y1: 0, castRank: 2 });
    const combat = makeCombat([c, target], { regions: [region] });
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const result = await strideByPosture(combat, c, "approach", target);
    vi.restoreAllMocks();
    expect(result).toBe("moved");
    expect(region.deleted).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
  });

  it("another creature's Stride through the darkness does not use the shining child's reaction", async () => {
    installCaster({ dc: 30 });
    const c = child("c", 9, 4);
    const mover = pc("pc", 0, 0);
    const region = spellAreaRegion({ x0: 4, y0: 0, x1: 6, y1: 0, castRank: 2 });
    const combat = makeCombat([c, mover], { regions: [region] });
    await strideByPosture(combat, mover, "approach", { token: { x: 12 * GRID, y: 0, width: 1, height: 1 } });
    expect(region.deleted).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a Stride that never touches the darkness offers nothing", async () => {
    installCaster({ dc: 30 });
    const c = child("c", 0, 15);
    const target = pc("pc", 12, 15);
    const region = spellAreaRegion({ x0: 4, y0: 0, x1: 6, y1: 0 });
    const combat = makeCombat([c, target], { regions: [region] });
    await strideByPosture(combat, c, "approach", target);
    expect(region.deleted).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});
