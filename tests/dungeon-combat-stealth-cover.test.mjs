import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  stealthCoverBonus,
  applyDetection,
  performSeek,
} from "../scripts/dungeon-combat.mjs";

// #1452: per-observer cover on Stealth to avoid detection.
//
// Rules (pf2e 8.5.0 packs, read not recalled): gm-screen "Terrain and Cover"
// gives standard cover +2 (greater +4) to "Stealth checks to Hide or Sneak"
// and marks lesser cover "Can Hide: No"; Take Cover repeats "+4 ... to Stealth
// checks to [[/act hide]], [[/act sneak]], or otherwise avoid detection".
// Effect: Cover's own stealth modifier is predicated on action:hide /
// action:sneak / avoid-detection, which the module's initiative Stealth roll
// does not carry, so the bonus is applied to the (sneaker, hostile) pair
// instead of the roll: the line runs from the observing hostile to the sneaker.

const G = 100;
const MOD = "pf2e-dungeon-crawl";

const actor = (id, type, extra = {}) => ({
  id: `actor-${id}`, type, size: "med", items: [], system: { attributes: { hp: { value: 10 } }, traits: { size: { value: "med" } } }, ...extra,
});
function tok(id, gx, gy, a, disposition, flags = {}) {
  return { id, x: gx * G, y: gy * G, width: 1, height: 1, disposition, actor: a, getFlag: (_m, k) => flags[k] };
}
function cmb(id, gx, gy, type, disposition, { dc = 15, items = [] } = {}) {
  const a = actor(id, type, { items, perception: { dc: { value: dc } }, skills: { stealth: { dc: { value: 20 } } } });
  const token = tok(`t-${id}`, gx, gy, a, disposition);
  return { id, name: id, isDefeated: false, token, actor: a };
}
function mkCombat(combatants, { covers = [], walls = [] } = {}) {
  const flags = {};
  const toks = combatants.map((c) => c.token);
  for (const [gx, gy] of covers) toks.push(tok(`cv${gx}${gy}`, gx, gy, actor("cv", "hazard"), 0, { coverItem: true }));
  return {
    id: "c",
    combatants,
    flags,
    getFlag: (_m, k) => flags[`${k}`],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    scene: { id: "s", grid: { size: G, distance: 5 }, tokens: toks, walls: { contents: walls } },
  };
}
const deps = (over = {}) => ({
  chat: vi.fn(async () => {}),
  hasCondition: () => false,
  setCondition: vi.fn(async () => {}),
  ...over,
});

beforeEach(() => {
  globalThis.foundry = { utils: {} };
  globalThis.game = { i18n: { format: (k, d) => (k.endsWith("StealthCoverNote") ? ` (+${d.bonus} cover vs ${d.hostile})` : k) }, user: { isGM: true }, messages: { contents: [] }, modules: { get: () => ({ version: "0" }) } };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

describe("stealthCoverBonus", () => {
  const pair = (opts) => {
    const hostile = cmb("h", 0, 0, "npc", -1);
    const sneaker = cmb("s", 4, 0, "character", 1);
    const combat = mkCombat([hostile, sneaker], opts);
    return { combat, hostile, sneaker };
  };
  it("a cover item between the hostile and the sneaker is +2", () => {
    const { combat, hostile, sneaker } = pair({ covers: [[2, 0]] });
    expect(stealthCoverBonus(combat, sneaker.token, hostile.token)).toBe(2);
  });
  it("a lone creature in the line is lesser: no Stealth bonus (lesser cover cannot Hide)", () => {
    const hostile = cmb("h", 0, 0, "npc", -1);
    const sneaker = cmb("s", 4, 0, "character", 1);
    const bystander = cmb("b", 2, 0, "npc", -1);
    const combat = mkCombat([hostile, sneaker, bystander]);
    expect(stealthCoverBonus(combat, sneaker.token, hostile.token)).toBe(0);
  });
  it("greater cover from an existing Take Cover effect is +4", () => {
    const { combat, hostile, sneaker } = pair();
    sneaker.actor.items = [{ type: "effect", slug: "effect-cover", flags: { pf2e: { rulesSelections: { cover: { level: "greater", bonus: 4 } } } } }];
    expect(stealthCoverBonus(combat, sneaker.token, hostile.token)).toBe(4);
  });
  it("a wall on the line gives no bonus", () => {
    const wall = { c: [2 * G, 0, 2 * G, G], move: 20, door: 0, ds: 0 };
    const { combat, hostile, sneaker } = pair({ covers: [[1, 0]], walls: [wall] });
    expect(stealthCoverBonus(combat, sneaker.token, hostile.token)).toBe(0);
  });
  it("open ground and missing tokens are 0, and a throwing scene is 0 (never throws)", () => {
    const { combat, hostile, sneaker } = pair();
    expect(stealthCoverBonus(combat, sneaker.token, hostile.token)).toBe(0);
    expect(stealthCoverBonus(combat, null, hostile.token)).toBe(0);
    expect(stealthCoverBonus(null, sneaker.token, hostile.token)).toBe(0);
    Object.defineProperty(combat.scene, "tokens", { get() { throw new Error("gone"); } });
    expect(stealthCoverBonus(combat, sneaker.token, hostile.token)).toBe(0);
  });
});

describe("applyDetection with per-observer cover", () => {
  // sneaker rolled 14; both hostiles have Perception DC 15
  const setup = ({ covers = [] } = {}) => {
    const sneaker = cmb("s", 4, 0, "character", 1);
    const a = cmb("a", 0, 0, "npc", -1); // line (0,0)->(4,0)
    const b = cmb("b", 4, 4, "npc", -1); // line (4,4)->(4,0): column 4
    const combat = mkCombat([sneaker, a, b], { covers });
    return { combat, sneaker, a, b };
  };
  const run = async (s, d) =>
    applyDetection(s.combat, s.combat.combatants, [{ combatant: s.sneaker, result: 14 }], d, new Set([s.sneaker.actor.id]));

  it("one hostile misses behind cover while another, with a clear line, notices", async () => {
    const s = setup({ covers: [[2, 0]] });
    const d = deps();
    await run(s, d);
    // a has cover (14+2>=15) -> unnoticed then alarm -> undetected; b observed
    expect(s.combat.flags.detection).toEqual({ s: { a: "undetected", b: "observed" } });
    const [key, data] = d.chat.mock.calls[0];
    expect(key).toBe("PF2EDC.Dungeon.Combat.StealthNoticedChat");
    expect(data.cover).toContain("+2");
    expect(data.cover).toContain("a");
  });
  it("cover against every observer: unnoticed, with the cover note", async () => {
    const s = setup({ covers: [[2, 0], [4, 2]] });
    const d = deps();
    await run(s, d);
    expect(s.combat.flags.detection).toEqual({ s: { a: "unnoticed", b: "unnoticed" } });
    const [key, data] = d.chat.mock.calls[0];
    expect(key).toBe("PF2EDC.Dungeon.Combat.StealthUnnoticedChat");
    expect(data.cover).toMatch(/\+2.*a/);
    expect(data.cover).toMatch(/\+2.*b/);
  });
  it("no cover: today's matrix and no cover note", async () => {
    const s = setup();
    const d = deps();
    await run(s, d);
    expect(s.combat.flags.detection).toEqual({ s: { a: "observed", b: "observed" } });
    expect(d.chat.mock.calls[0][1].cover).toBe("");
  });
  it("cover that did not change the outcome adds no note (already beats the DC)", async () => {
    const s = setup({ covers: [[2, 0]] });
    const d = deps();
    await applyDetection(s.combat, s.combat.combatants, [{ combatant: s.sneaker, result: 30 }], d, new Set([s.sneaker.actor.id]));
    expect(d.chat.mock.calls[0][1].cover).toBe("");
  });
  it("a throwing cover helper counts 0 and detection still runs", async () => {
    const s = setup({ covers: [[2, 0]] });
    const d = deps({ coverBonus: () => { throw new Error("boom"); } });
    await run(s, d);
    expect(s.combat.flags.detection).toEqual({ s: { a: "observed", b: "observed" } });
  });
});

describe("performSeek raises the Stealth DC by the pair's cover", () => {
  const setup = (covers) => {
    const hostile = cmb("h", 0, 0, "npc", -1);
    const sneaker = cmb("s", 4, 0, "character", 1);
    const combat = mkCombat([hostile, sneaker], { covers });
    combat.flags.detection = { s: { h: "hidden" } };
    return { combat, hostile, sneaker };
  };
  it("DC = sneaker's Stealth DC + cover bonus, noted on the chat line", async () => {
    const { combat, hostile } = setup([[2, 0]]);
    const rollPerception = vi.fn(async () => "success");
    const d = deps({ rollPerception });
    const res = await performSeek(combat, hostile, d);
    expect(rollPerception).toHaveBeenCalledWith(hostile.actor, 22);
    expect(res[0].dc).toBe(22);
    const [key, data] = d.chat.mock.calls[0];
    expect(key).toBe("PF2EDC.Dungeon.Combat.SeekChat");
    expect(data.cover).toMatch(/\+2.*h/);
  });
  it("no cover: the plain DC and no note", async () => {
    const { combat, hostile } = setup([]);
    const rollPerception = vi.fn(async () => "success");
    const d = deps({ rollPerception });
    await performSeek(combat, hostile, d);
    expect(rollPerception).toHaveBeenCalledWith(hostile.actor, 20);
    expect(d.chat.mock.calls[0][1].cover).toBe("");
  });
});

describe("tokens without a position (bare stubs)", () => {
  it("is 0 and returns promptly instead of walking NaN cells", () => {
    const combat = mkCombat([cmb("h", 0, 0, "npc", -1)]);
    expect(stealthCoverBonus(combat, { disposition: 1 }, { disposition: -1 })).toBe(0);
  });
});
