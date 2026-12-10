import { describe, it, expect, vi, beforeEach } from "vitest";
import { coverBetween } from "../scripts/cover-calc.mjs";
import { withCoverBonus, coverInputFor, COVER_EFFECT_UUID } from "../scripts/dungeon-combat.mjs";
import { coverFlatEffectData } from "../scripts/cover-items.mjs";

// #1441: attack rolls use the shared calculator and the system "Effect: Cover".
//
// Discovery (pf2e 8.5.0 packs, read not recalled):
//  - "Effect: Cover" lives in pack pf2e.other-effects, _id I9lfZUiCwMiGogVi
//    (also the Take Cover action's selfEffect), slug effect-cover.
//  - rules[0] is a ChoiceSet { flag: "cover", choices: [{value:{bonus:1,level:"lesser"}},
//    {value:{bonus:2,level:"standard"}}, {value:{bonus:4,level:"greater"}}, greater-prone] }.
//    ChoiceSet.#getPreselection skips the prompt when the rule source already
//    carries `selection` equal to a choice value, and preCreate then writes
//    flags.pf2e.rulesSelections.cover = that value. The FlatModifier rules read
//    @item.flags.system.rulesSelections.cover.bonus.
//  - Wall test: hasLineOfSight (grid-edge sightLineClear over scene walls) is
//    the module's existing line-of-effect convention; reused as-is.

const G = 100;
const EFFECT_COVER_SRC = {
  _id: "I9lfZUiCwMiGogVi",
  name: "Effect: Cover",
  type: "effect",
  system: { rules: [{ key: "ChoiceSet", flag: "cover", choices: [] }, { key: "FlatModifier", selector: "ac" }] },
};

function actor(type = "npc", size = "med", items = []) {
  const created = [];
  return {
    type,
    size,
    system: { attributes: { hp: { value: 10 } }, traits: { size: { value: size } } },
    items,
    created,
    createEmbeddedDocuments: vi.fn(async (_t, data) => {
      const docs = data.map((d) => ({ ...d, delete: vi.fn(async () => {}) }));
      created.push(...docs);
      return docs;
    }),
  };
}
function tok(id, gx, gy, a, flags = {}) {
  return { id, x: gx * G, y: gy * G, width: 1, height: 1, actor: a, getFlag: (_m, k) => flags[k] };
}
function setup({ creatures = [], covers = [], targetItems = [], walls = [], targetGx = 4, attackerSize = "med", targetSize = "med" } = {}) {
  const attacker = { id: "ca", isDefeated: false, token: tok("ta", 0, 0, actor("npc", attackerSize)), actor: null };
  attacker.actor = attacker.token.actor;
  const target = { id: "ct", isDefeated: false, token: tok("tt", targetGx, 0, actor("character", targetSize, targetItems)), actor: null };
  target.actor = target.token.actor;
  const others = creatures.map(([id, gx, gy, size = "med", extra = {}]) => tok(id, gx, gy, actor(extra.type ?? "npc", size), extra.flags ?? {}));
  const coverToks = covers.map(([gx, gy, hp = 10]) => {
    const a = actor("hazard"); a.system.attributes.hp.value = hp;
    return tok(`cv${gx}${gy}`, gx, gy, a, { coverItem: true });
  });
  const combat = {
    combatants: [attacker, target],
    scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [attacker.token, target.token, ...others, ...coverToks], walls: { contents: walls } },
    getFlag: () => undefined,
  };
  return { combat, attacker, target, others };
}
const effectItem = (level, bonus) => ({
  type: "effect", slug: "effect-cover", name: "Effect: Cover",
  flags: { pf2e: { rulesSelections: { cover: { level, bonus } } } },
});

beforeEach(() => {
  globalThis.foundry = { utils: {} };
  globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true }, modules: { get: () => ({ version: "0" }) } };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => structuredClone(EFFECT_COVER_SRC) }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

describe("withCoverBonus applies the system effect at the computed level", () => {
  it.each([
    ["lesser", 1, { creatures: [["c", 2, 0]] }],
    ["standard", 2, { covers: [[2, 0]] }],
    ["greater", 4, { targetItems: [effectItem("greater", 4)], creatures: [["c", 2, 0]] }],
  ])("%s", async (level, bonus, opts) => {
    const { combat, attacker, target } = setup(opts);
    const roll = vi.fn(async () => "rolled");
    const out = await withCoverBonus(combat, attacker, target, roll);
    expect(out).toBe("rolled");
    if (level === "greater") {
      // the target already has greater: nothing extra is created
      expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      return;
    }
    expect(globalThis.fromUuid).toHaveBeenCalledWith(COVER_EFFECT_UUID);
    const [data] = target.actor.created;
    expect(data.name).toBe("Effect: Cover");
    expect(data.system.rules[0].selection).toEqual({ bonus, level });
    expect(data.flags.pf2e.rulesSelections.cover).toEqual({ bonus, level });
    expect(data.delete).toHaveBeenCalledTimes(1);
  });

  it("creates the greater effect when only the line supports greater via a lower existing one", async () => {
    // Existing standard Take Cover effect + nothing else => standard == existing: no second copy.
    const { combat, attacker, target } = setup({ targetItems: [effectItem("standard", 2)] });
    await withCoverBonus(combat, attacker, target, async () => 1);
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a lower existing effect still gets the higher temporary one", async () => {
    const { combat, attacker, target } = setup({ targetItems: [effectItem("lesser", 1)], covers: [[2, 0]] });
    await withCoverBonus(combat, attacker, target, async () => 1);
    expect(target.actor.created).toHaveLength(1);
    expect(target.actor.created[0].flags.pf2e.rulesSelections.cover.level).toBe("standard");
  });

  it("open ground creates nothing", async () => {
    const { combat, attacker, target } = setup();
    const out = await withCoverBonus(combat, attacker, target, async () => 7);
    expect(out).toBe(7);
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a wall (no line of effect) creates nothing, even with a cover item on the line", async () => {
    const wall = { move: 20, door: 0, ds: 0, c: [2 * G, -G, 2 * G, G] };
    const { combat, attacker, target } = setup({ covers: [[1, 0]], walls: [wall] });
    expect(coverInputFor(combat, attacker, target).lineBlocked).toBe(true);
    await withCoverBonus(combat, attacker, target, async () => 1);
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("deletes the temporary effect when the roll throws", async () => {
    const { combat, attacker, target } = setup({ covers: [[2, 0]] });
    await expect(withCoverBonus(combat, attacker, target, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(target.actor.created[0].delete).toHaveBeenCalledTimes(1);
  });

  it("a calculator/input failure falls back to no cover and the roll still runs", async () => {
    const { combat, attacker, target } = setup({ covers: [[2, 0]] });
    Object.defineProperty(combat.scene, "tokens", { get() { throw new Error("scene gone"); } });
    const roll = vi.fn(async () => "ok");
    await expect(withCoverBonus(combat, attacker, target, roll)).resolves.toBe("ok");
    expect(roll).toHaveBeenCalledTimes(1);
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });

  it.each([[ "lesser", 1, { creatures: [["c", 2, 0]] }], ["standard", 2, { covers: [[2, 0]] }]])(
    "an unresolvable system item falls back to the flat effect (%s)", async (level, value, opts) => {
      globalThis.fromUuid = vi.fn(async () => null);
      const { combat, attacker, target } = setup(opts);
      await withCoverBonus(combat, attacker, target, async () => 1);
      const [data] = target.actor.created;
      expect(data.system.rules[0]).toMatchObject({ key: "FlatModifier", selector: "ac", type: "circumstance", value });
    });
});

describe("coverInputFor", () => {
  it("collects creatures (allies included) but not the attacker, target, cover items, corpses, defeated or hazards", () => {
    const { combat, attacker, target, others } = setup({
      creatures: [
        ["ally", 1, 0], ["dead", 2, 0], ["corpse", 3, 0, "med", { flags: { corpse: { diedAtWorldTime: 1 } } }],
        ["haz", 1, 1, "med", { type: "hazard" }],
      ],
      covers: [[2, 1]],
    });
    combat.combatants.push({ id: "cd", isDefeated: true, token: others[1] });
    const input = coverInputFor(combat, attacker, target);
    expect(input.creatures.map((c) => c.id).sort()).toEqual(["ally"]);
    expect(input.coverCells).toEqual([{ gx: 2, gy: 1 }]);
    expect(input.attacker).toMatchObject({ id: "ta", gx: 0, gy: 0, size: "med" });
    expect(input.lineBlocked).toBe(false);
    expect(input.targetEffectLevel).toBeNull();
  });

  it("sends every creature's full footprint, and the Huge Elephant case gives standard cover at both positions (#1869)", () => {
    for (const topY of [6, 5]) {
      const { combat, attacker, target, others } = setup({ creatures: [["ele", 3, topY, "huge"]], targetGx: 4 });
      attacker.token.x = 2 * G; attacker.token.y = 6 * G;
      target.token.x = 6 * G; target.token.y = 6 * G;
      others[0].width = 3; others[0].height = 3;
      const input = coverInputFor(combat, attacker, target);
      const ele = input.creatures.find((c) => c.id === "ele");
      expect(ele.cells).toHaveLength(9);
      expect(ele.cells).toContainEqual({ gx: 3, gy: topY });
      expect(coverBetween(input)).toMatchObject({ level: "standard", source: "largeCreature" });
    }
  });

  it("reads the target's existing effect level and ignores greater-prone", () => {
    let s = setup({ targetItems: [effectItem("standard", 2)] });
    expect(coverInputFor(s.combat, s.attacker, s.target).targetEffectLevel).toBe("standard");
    s = setup({ targetItems: [effectItem("greater-prone", 4)] });
    expect(coverInputFor(s.combat, s.attacker, s.target).targetEffectLevel).toBeNull();
  });
});

describe("coverFlatEffectData", () => {
  it.each([["lesser", 1], ["standard", 2], ["greater", 4]])("%s is a +%i circumstance AC FlatModifier", (level, value) => {
    const d = coverFlatEffectData(level);
    expect(d.type).toBe("effect");
    expect(d.system.rules[0]).toEqual({ key: "FlatModifier", selector: "ac", type: "circumstance", value, label: "Cover" });
  });
});
