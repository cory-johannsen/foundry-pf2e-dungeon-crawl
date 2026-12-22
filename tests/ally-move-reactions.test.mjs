/**
 * #3626: the `allyMoveEnd` trigger and the Step that Sythi: Nervous Retreat takes (the Saboteur, pfs-season-2-bestiary 3-4 / 5-6). The
 * reaction item is the real pf2e 8.7.2 pack item on an unlinked-NPC-shaped actor; tokens, grid and flags use the live shapes (token x/y in
 * pixels, `getFlag` on the combatant for agentControlled, the combat's reactionUsed flag). The pure picker is covered on its own.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import {
  pickRetreatCell, nervousRetreatSquare, allyMoveEndOptions, executeStepThenSelfEffect, offerAllyMoveEndReactions,
} from "../scripts/ally-move-reactions.mjs";

const GRID = 100;
const data = checkPf2eDataDir();
const packItem = (file) => JSON.parse(readFileSync(`${data.packsDir}/pfs-season-2-bestiary/2-06/${file}.json`, "utf8")).items.find((i) => i.name === "Sythi: Nervous Retreat");

let flags;
let log;
function installGlobals() {
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s), randomID: () => "rid" } };
  globalThis.ChatMessage = { create: async (d) => { log.push(`chat:${d.content}`); return d; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } } },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k) => k, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [] },
    settings: { get: () => undefined },
    combat: { round: 1, turn: 0 },
    time: { worldTime: 100 },
  };
}

const token = (id, cell, disposition, size = 1) => ({ id: `${id}-token`, x: cell.gx * GRID, y: cell.gy * GRID, width: size, height: size, disposition });
function creature(id, cell, { disposition = -1, agent = true, sythi = null, defeated = false } = {}) {
  const items = sythi ? [{ id: `${id}-sythi`, type: "action", name: "Sythi: Nervous Retreat", slug: null, system: { actionType: sythi.system.actionType, actions: sythi.system.actions, traits: sythi.system.traits, description: sythi.system.description, rules: [] } }] : [];
  const effects = [];
  const actor = {
    id: `${id}-actor`, name: id, type: "npc", items, itemTypes: { effect: effects, action: items },
    system: { attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 25 } } }, traits: { value: ["humanoid"] } },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { effects.push(...docs.map((d, i) => ({ ...d, id: `fx${effects.length + i}` }))); return docs; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) effects.splice(effects.findIndex((e) => e.id === i), 1); }),
  };
  return { id, name: id, actorId: actor.id, isDefeated: defeated, actor, token: token(id, cell, disposition), getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined) };
}
function makeCombat(combatants, { round = 1 } = {}) {
  flags = {};
  const combat = {
    id: "c1", round, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "s1", width: 2000, height: 2000, grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
  };
  for (const c of combatants) c.parent = combat;
  game.combats.contents.push(combat);
  return combat;
}
const cell = (gx, gy) => ({ gx, gy });
const sythiItem = () => packItem("the-saboteur-3-4");

beforeEach(() => {
  log = [];
  installGlobals();
});

describe("the registry row", () => {
  it("allyMoveEnd is a trigger and the row is a pinned, always-automatic stepThenSelfEffect row for an ally within one square", () => {
    expect(REACTION_TRIGGERS).toContain("allyMoveEnd");
    const row = REACTION_DEFS.find((d) => d.id === "nervous-retreat");
    expect(row).toMatchObject({ kind: "stepThenSelfEffect", triggers: ["allyMoveEnd"], subject: { relation: "ally", alive: true, within: "adjacent" } });
    expect(row.policy()).toBe(true);
    expect(row.descriptionHashes).toHaveLength(1);
  });
  for (const file of ["the-saboteur-3-4", "the-saboteur-5-6"]) {
    it(`the real ${file} item is found by reactionItemsFor`, () => {
      expect(reactionItemsFor(creature("sab", cell(5, 5), { sythi: packItem(file) }).actor).map((f) => f.def.id)).toContain("nervous-retreat");
    });
  }
  it("a changed pack text disables the row", () => {
    const sab = creature("sab", cell(5, 5), { sythi: sythiItem() });
    sab.actor.items[0].system.description.value += "<p>Changed.</p>";
    expect(reactionItemsFor(sab.actor).map((f) => f.def.id)).not.toContain("nervous-retreat");
  });
});

describe("pickRetreatCell (pure)", () => {
  const cand = (gx, gy) => ({ cell: { gx, gy }, mode: "step", steps: [{ gx, gy }] });
  const ally = { gx: 6, gy: 5, gw: 1, gh: 1 };
  it("takes the square adjacent to the ally that is farthest from the nearest enemy; ties go to the first", () => {
    const list = [cand(5, 4), cand(6, 4), cand(5, 6), cand(6, 6)];
    expect(pickRetreatCell(list, ally, [{ gx: 1, gy: 5, gw: 1, gh: 1 }]).cell).toEqual({ gx: 6, gy: 4 });
    expect(pickRetreatCell(list, ally, [{ gx: 10, gy: 5, gw: 1, gh: 1 }]).cell).toEqual({ gx: 5, gy: 4 });
  });
  it("skips a square not adjacent to the ally, and is null with none", () => {
    expect(pickRetreatCell([cand(4, 5)], ally, [])).toBeNull();
    expect(pickRetreatCell([], ally, [])).toBeNull();
  });
  it("with no enemies the first adjacent square is taken", () => {
    expect(pickRetreatCell([cand(5, 4), cand(6, 4)], ally, []).cell).toEqual({ gx: 5, gy: 4 });
  });
});

describe("nervousRetreatSquare (the live-shaped board)", () => {
  const board = (extra = [], enemyCell = cell(1, 5)) => {
    const sab = creature("sab", cell(5, 5), { sythi: sythiItem() });
    const ally = creature("ally", cell(6, 5));
    const hero = creature("hero", enemyCell, { disposition: 1, agent: false });
    return { sab, ally, hero, combat: makeCombat([sab, ally, hero, ...extra]) };
  };
  it("picks the free adjacent square farthest from the enemy", () => {
    const { sab, ally, combat } = board();
    expect(nervousRetreatSquare(combat, sab, ally)).toMatchObject({ cell: { gx: 6, gy: 4 }, mode: "step" });
  });
  it("skips an occupied square", () => {
    const blocker = creature("blk", cell(6, 4));
    const { sab, ally, combat } = board([blocker]);
    expect(nervousRetreatSquare(combat, sab, ally).cell).toEqual({ gx: 6, gy: 6 });
  });
  it("is null when every candidate square is taken", () => {
    const fillers = [cell(5, 4), cell(6, 4), cell(5, 6), cell(6, 6)].map((c, i) => creature(`f${i}`, c));
    const { sab, ally, combat } = board(fillers);
    expect(nervousRetreatSquare(combat, sab, ally)).toBeNull();
  });
  it("never throws on an unreadable position or a combat with no scene", () => {
    const { sab, ally, combat } = board();
    expect(nervousRetreatSquare(combat, { ...sab, token: null }, ally)).toBeNull();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(nervousRetreatSquare({ combatants: [] }, sab, ally)).toBeNull();
    warn.mockRestore();
  });
});

describe("allyMoveEndOptions", () => {
  const setup = (moverCell, { sabOver = {}, mover = "ally" } = {}) => {
    const sab = creature("sab", cell(5, 5), { sythi: sythiItem(), ...sabOver });
    const ally = creature("ally", moverCell);
    const hero = creature("hero", cell(1, 5), { disposition: 1, agent: false });
    const combat = makeCombat([sab, ally, hero]);
    return { sab, ally, hero, combat, mover: { sab, ally, hero }[mover] };
  };
  it("an ally ending a move adjacent offers the reaction", () => {
    const { combat, ally, sab } = setup(cell(6, 5));
    const opts = allyMoveEndOptions(combat, ally);
    expect(opts).toHaveLength(1);
    expect(opts[0].reactor).toBe(sab);
    expect(opts[0].def.id).toBe("nervous-retreat");
    expect(opts[0].ctx.ally).toBe(ally);
  });
  it("an ally ending two squares away offers nothing", () => {
    const { combat, ally } = setup(cell(7, 5));
    expect(allyMoveEndOptions(combat, ally)).toEqual([]);
  });
  it("the Saboteur's own move and an enemy's move offer nothing", () => {
    const own = setup(cell(6, 5), { mover: "sab" });
    expect(allyMoveEndOptions(own.combat, own.mover)).toEqual([]);
    const enemy = setup(cell(6, 5), { mover: "hero" });
    enemy.hero.token.x = 6 * GRID;
    enemy.hero.token.y = 6 * GRID;
    expect(allyMoveEndOptions(enemy.combat, enemy.mover)).toEqual([]);
  });
  it("a used reaction, a defeated reactor and a non-agent reactor offer nothing", () => {
    const used = setup(cell(6, 5));
    flags.reactionUsed = { sab: 1 };
    expect(allyMoveEndOptions(used.combat, used.ally)).toEqual([]);
    expect(allyMoveEndOptions(setup(cell(6, 5), { sabOver: { defeated: true } }).combat, setup(cell(6, 5), { sabOver: { defeated: true } }).ally)).toEqual([]);
    const na = setup(cell(6, 5), { sabOver: { agent: false } });
    expect(allyMoveEndOptions(na.combat, na.ally)).toEqual([]);
  });
  it("with no free square it is not offered", () => {
    const { combat, ally } = setup(cell(6, 5));
    for (const [i, c] of [cell(5, 4), cell(6, 4), cell(5, 6), cell(6, 6)].entries()) combat.combatants.push(creature(`f${i}`, c));
    expect(allyMoveEndOptions(combat, ally)).toEqual([]);
  });
  it("a combatant with no position never throws", () => {
    const { combat } = setup(cell(6, 5));
    expect(allyMoveEndOptions(combat, { id: "x", token: null })).toEqual([]);
    expect(allyMoveEndOptions(null, null)).toEqual([]);
  });
});

describe("executeStepThenSelfEffect", () => {
  const reactor = { id: "sab", name: "Saboteur" };
  const ally = { id: "ally", name: "Ally" };
  const combat = { round: 3 };
  const plan = { cell: { gx: 6, gy: 4 }, mode: "step", steps: [{ gx: 6, gy: 4 }] };
  it("spends the reaction, walks the Step, builds the effect and announces, in that order", async () => {
    const order = [];
    const deps = {
      plan: () => plan, markUsed: vi.fn(async () => order.push("spend")), walk: vi.fn(async () => order.push("walk")),
      createEffect: vi.fn(async () => { order.push("effect"); return {}; }), announce: vi.fn(async () => order.push("announce")),
    };
    const r = await executeStepThenSelfEffect({ combat, reactor, ally }, deps);
    expect(order).toEqual(["spend", "walk", "effect", "announce"]);
    expect(deps.markUsed).toHaveBeenCalledWith(combat, "sab", 3);
    expect(deps.walk).toHaveBeenCalledWith(combat, reactor, plan);
    expect(r).toMatchObject({ performed: true, moved: true, effect: true });
  });
  it("with no square nothing is spent, walked or built", async () => {
    const deps = { plan: () => null, markUsed: vi.fn(), walk: vi.fn(), createEffect: vi.fn(), announce: vi.fn() };
    expect(await executeStepThenSelfEffect({ combat, reactor, ally }, deps)).toEqual({ performed: false });
    for (const f of Object.values(deps)) if (f.mock) expect(f).not.toHaveBeenCalled();
  });
  it("a Step that fails spends the slot but applies no effect", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = { plan: () => plan, markUsed: vi.fn(async () => {}), walk: vi.fn(async () => { throw new Error("blocked"); }), createEffect: vi.fn(), announce: vi.fn() };
    expect(await executeStepThenSelfEffect({ combat, reactor, ally }, deps)).toMatchObject({ performed: true, moved: false, error: true });
    expect(deps.createEffect).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("offerAllyMoveEndReactions (end to end through resolveReactions)", () => {
  const world = () => {
    const sab = creature("sab", cell(5, 5), { sythi: sythiItem() });
    const ally = creature("ally", cell(6, 5));
    const hero = creature("hero", cell(1, 5), { disposition: 1, agent: false });
    return { sab, ally, hero, combat: makeCombat([sab, ally, hero]) };
  };
  it("the Saboteur Steps behind the ally, gets the +2 effect, and the reaction is marked used once", async () => {
    const { sab, ally, combat } = world();
    const walked = [];
    const core = { walk: vi.fn(async (_c, reactor, plan) => { walked.push(plan.cell); reactor.token.x = plan.cell.gx * GRID; reactor.token.y = plan.cell.gy * GRID; }), loadTable: async () => {} };
    const ran = await offerAllyMoveEndReactions(combat, ally, core);
    expect(ran).toHaveLength(1);
    expect(walked).toEqual([{ gx: 6, gy: 4 }]);
    expect(flags.reactionUsed).toEqual({ sab: 1 });
    expect(sab.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(sab.actor.itemTypes.effect[0].system.rules).toEqual([{ key: "FlatModifier", selector: ["ac"], type: "circumstance", value: 2, label: "Sythi: Nervous Retreat" }]);
    expect(log.some((l) => /hides behind ally/.test(l))).toBe(true);
    // the slot is spent: a second ally move the same round offers nothing
    expect(await offerAllyMoveEndReactions(combat, ally, core)).toEqual([]);
    expect(core.walk).toHaveBeenCalledTimes(1);
  });
  it("an ally two squares away runs nothing", async () => {
    const { ally, combat } = world();
    ally.token.x = 7 * GRID;
    const core = { walk: vi.fn() };
    expect(await offerAllyMoveEndReactions(combat, ally, core)).toEqual([]);
    expect(core.walk).not.toHaveBeenCalled();
  });
  it("never throws on a failing walker", async () => {
    const { ally, combat } = world();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const core = { walk: vi.fn(async () => { throw new Error("x"); }), loadTable: async () => {} };
    await expect(offerAllyMoveEndReactions(combat, ally, core)).resolves.toBeDefined();
    warn.mockRestore();
  });
});
