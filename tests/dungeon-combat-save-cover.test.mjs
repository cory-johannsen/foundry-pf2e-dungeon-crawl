import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  areaOriginFor,
  withSaveCover,
  rollSaveWithReactions,
  castAreaSpellAndApplySaves,
  castTierScalingAreaSpellAndApplySaves,
  castAutoHitAreaSpellAndApplyDamage,
  castDualAreaAndApply,
  castBreathWeaponAndApplyDamage,
  castSpellAndApplySave,
  executePointAreaSave,
  COVER_EFFECT_UUID,
} from "../scripts/dungeon-combat.mjs";
import { coverFlatEffectData } from "../scripts/cover-items.mjs";
import { triggerTrap } from "../scripts/trap-combat.mjs";

// #1452: standard/greater cover on Reflex saves against area effects.
//
// Rules, read from the installed pf2e 8.5.0 packs (not recalled):
//  - journals/gm-screen "Terrain and Cover": the line is drawn from "the
//    center of the attacker's space or burst"; Cover (Standard) gives +2 to
//    "Reflex saves against area effects"; lesser cover is AC-only.
//  - other-effects/effect-cover rules[]: FlatModifier selector `reflex`,
//    type circumstance, value @item.flags.system.rulesSelections.cover.bonus,
//    predicate ["area-effect", {not: "self:cover-level:greater-prone"}]. So
//    the REAL item already handles reflex; the roll just has to carry the
//    `area-effect` roll option (a Statistic#roll `extraRollOptions` entry --
//    pf2e.mjs builds it for spells/area strikes itself, the module's save
//    rolls must add it). Nothing needs the flat fallback except when the item
//    is unavailable (then selector `reflex` + predicate area-effect).
//  - actions/basic/take-cover: +4 "to Reflex saves against area effects".

const G = 100;
const EFFECT_COVER_SRC = {
  _id: "I9lfZUiCwMiGogVi",
  name: "Effect: Cover",
  type: "effect",
  system: {
    rules: [
      { key: "ChoiceSet", flag: "cover", choices: [] },
      { key: "FlatModifier", selector: "reflex", predicate: ["area-effect"] },
    ],
  },
};

function actor(type = "npc", size = "med", items = []) {
  const created = [];
  return {
    type,
    size,
    system: { attributes: { hp: { value: 10 } }, traits: { size: { value: size } } },
    items,
    created,
    applyDamage: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, data) => {
      const docs = data.map((d) => ({ ...d, deleted: false, delete: vi.fn(async function () { this.deleted = true; }) }));
      created.push(...docs);
      return docs;
    }),
  };
}
function tok(id, gx, gy, a, flags = {}) {
  return { id, x: gx * G, y: gy * G, width: 1, height: 1, actor: a, getFlag: (_m, k) => flags[k] };
}
const effectItem = (level, bonus) => ({
  type: "effect", slug: "effect-cover", name: "Effect: Cover",
  flags: { pf2e: { rulesSelections: { cover: { level, bonus } } } },
});

/** target's Reflex save records the roll args and the live cover effects. */
function reflexStat(tgtActor, outcome = "failure", { throws = false } = {}) {
  const calls = [];
  return {
    calls,
    roll: vi.fn(async (args) => {
      calls.push({ args, live: tgtActor.created.filter((d) => !d.deleted).map((d) => d.flags?.pf2e?.rulesSelections?.cover?.level) });
      if (throws) throw new Error("roll boom");
      game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      return { degreeOfSuccess: ["criticalFailure", "failure", "success", "criticalSuccess"].indexOf(outcome) };
    }),
  };
}

/**
 * caster at (0,0); target at (tx,0); optional burst-center combatant "cc" at
 * (cx,0); cover items at the given cells.
 */
function setup({ tx = 4, cx = null, covers = [], creatures = [], walls = [], targetItems = [], saveThrows = false, targetSize = "med" } = {}) {
  const caster = { id: "cas", isDefeated: false, token: tok("tcas", 0, 0, actor("npc")), actor: null, name: "Caster" };
  caster.actor = Object.assign(caster.token.actor, { name: "Caster" });
  const target = { id: "tgt", isDefeated: false, token: tok("ttgt", tx, 0, actor("character", targetSize, targetItems)), actor: null, name: "Target" };
  target.actor = target.token.actor;
  const stat = reflexStat(target.actor, "failure", { throws: saveThrows });
  target.actor.saves = { reflex: stat, fortitude: reflexStat(target.actor) };
  const members = [caster, target];
  const toks = [caster.token, target.token];
  if (cx !== null) {
    const cc = { id: "cc", isDefeated: false, token: tok("tcc", cx, 0, actor("npc")), actor: null };
    cc.actor = cc.token.actor;
    members.push(cc);
    toks.push(cc.token);
  }
  for (const [id, gx, gy, size = "med"] of creatures) toks.push(tok(id, gx, gy, actor("npc", size)));
  for (const [gx, gy] of covers) {
    const a = actor("hazard");
    toks.push(tok(`cv${gx}${gy}`, gx, gy, a, { coverItem: true }));
  }
  const combat = {
    combatants: members,
    scene: { id: "s", grid: { size: G, distance: 5 }, tokens: toks, walls: { contents: walls } },
    getFlag: () => undefined,
  };
  caster.combat = combat;
  return { combat, caster, target, stat };
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    messages: { contents: [] },
    modules: { get: () => ({ version: "0" }) },
    packs: { get: () => undefined },
  };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [], getSpeaker: () => ({}) };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.CONFIG = {
    PF2E: { actionTraits: {} },
    Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 10; } async evaluate() { return this; } async alter() { return this; } async toMessage() {} }] },
  };
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => structuredClone(EFFECT_COVER_SRC) }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("areaOriginFor (pure)", () => {
  const burstCenter = { gx: 3, gy: 1 };
  const casterCell = { gx: 0, gy: 0 };
  it("burst -> its center", () => {
    expect(areaOriginFor("burst", { burstCenter, casterCell })).toEqual({ gx: 3, gy: 1 });
  });
  it.each(["cone", "line", "emanation"])("%s -> the caster's cell", (shape) => {
    expect(areaOriginFor(shape, { burstCenter, casterCell })).toEqual({ gx: 0, gy: 0 });
  });
  it("unknown shape or missing cell -> null", () => {
    expect(areaOriginFor("sphere", { burstCenter, casterCell })).toBeNull();
    expect(areaOriginFor("burst", { casterCell })).toBeNull();
    expect(areaOriginFor("emanation", { burstCenter })).toBeNull();
    expect(areaOriginFor(undefined, {})).toBeNull();
  });
});

describe("withSaveCover", () => {
  const area = (gx = 0, gy = 0, shape = "burst") => ({ origin: { gx, gy }, shape });

  it("standard (cover item on the line) creates a standard Effect: Cover for the roll only", async () => {
    const { combat, target } = setup({ covers: [[2, 0]] });
    let live = null;
    const out = await withSaveCover(combat, area(), target, async () => {
      live = target.actor.created.filter((d) => !d.deleted).map((d) => d.flags.pf2e.rulesSelections.cover);
      return "rolled";
    });
    expect(out).toBe("rolled");
    expect(live).toEqual([{ bonus: 2, level: "standard" }]);
    expect(fromUuid).toHaveBeenCalledWith(COVER_EFFECT_UUID);
    expect(target.actor.created).toHaveLength(1);
    expect(target.actor.created[0].delete).toHaveBeenCalledOnce();
  });

  it("greater (Take Cover effect already on the target) is a source at its own level: nothing new is created", async () => {
    const { combat, target } = setup({ targetItems: [effectItem("greater", 4)], creatures: [["c", 2, 0]] });
    await withSaveCover(combat, area(), target, async () => "x");
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("an existing equal-level (standard) effect means no second copy", async () => {
    const a = setup({ covers: [[2, 0]], targetItems: [effectItem("standard", 2)] });
    await withSaveCover(a.combat, area(), a.target, async () => "x");
    expect(a.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("lesser (a lone creature on the line) and open ground create nothing", async () => {
    const lone = setup({ creatures: [["c", 2, 0]] });
    await withSaveCover(lone.combat, area(), lone.target, async () => "x");
    expect(lone.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const open = setup();
    await withSaveCover(open.combat, area(), open.target, async () => "x");
    expect(open.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a wall on the line is no line of effect: no bonus", async () => {
    const wall = { c: [2 * G, 0, 2 * G, G], move: 20, door: 0, ds: 0 };
    const { combat, target } = setup({ covers: [[1, 0]], walls: [wall] });
    await withSaveCover(combat, area(), target, async () => "x");
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a creature standing at the burst center gets no cover from itself (adjacent/same cell -> none)", async () => {
    const { combat, target } = setup({ tx: 4, covers: [[2, 0]] });
    await withSaveCover(combat, area(4, 0), target, async () => "x");
    await withSaveCover(combat, area(3, 0), target, async () => "x");
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("deletes the effect when the roll throws", async () => {
    const { combat, target } = setup({ covers: [[2, 0]] });
    await expect(withSaveCover(combat, area(), target, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(target.actor.created).toHaveLength(1);
    expect(target.actor.created[0].delete).toHaveBeenCalledOnce();
  });

  it("a calculator failure means no cover and the roll still runs", async () => {
    const { combat, target } = setup({ covers: [[2, 0]] });
    Object.defineProperty(combat.scene, "tokens", { get() { throw new Error("scene gone"); } });
    const out = await withSaveCover(combat, area(), target, async () => "rolled");
    expect(out).toBe("rolled");
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("no area / unusable combat just runs the roll", async () => {
    const { combat, target } = setup({ covers: [[2, 0]] });
    expect(await withSaveCover(combat, undefined, target, async () => "r")).toBe("r");
    expect(await withSaveCover(null, area(), target, async () => "r")).toBe("r");
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("falls back to a flat reflex effect predicated on area-effect when the system item is unavailable", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const { combat, target } = setup({ covers: [[2, 0]] });
    await withSaveCover(combat, area(), target, async () => "x");
    const [data] = target.actor.created;
    expect(data.system.rules).toEqual([
      { key: "FlatModifier", selector: "reflex", type: "circumstance", value: 2, label: "Cover", predicate: ["area-effect"] },
    ]);
  });
});

// #4333: a burst's origin is a point with no size, so the "two or more sizes larger than BOTH you and your target" test compares the blocker against the target only
// (Player Core p. 424 is silent on "you" for a point origin: the specifier's call, accepted by the dispatcher). Live: an Ogre blocker gave a Small target no cover.
describe("withSaveCover: a large creature between the burst's origin and the target (#4333)", () => {
  const area = { origin: { gx: 0, gy: 0 }, shape: "burst" };
  const covered = async ({ blocker, targetSize }) => {
    const s = setup({ creatures: [["ogre", 2, 0, blocker]], targetSize });
    let live = null;
    await withSaveCover(s.combat, area, s.target, async () => { live = s.target.actor.created.filter((d) => !d.deleted).map((d) => d.flags.pf2e.rulesSelections.cover); });
    return live;
  };
  it("an Ogre (Large) between the origin and a SMALL target is standard cover: +2 on the Reflex save", async () => {
    expect(await covered({ blocker: "lg", targetSize: "sm" })).toEqual([{ bonus: 2, level: "standard" }]);
  });
  it("an Ogre between the origin and a LARGE target is only lesser cover: no Reflex bonus (the control)", async () => {
    expect(await covered({ blocker: "lg", targetSize: "lg" })).toEqual([]);
  });
  it("two sizes larger is the line: a Large blocker vs a Medium target is one size (none), a Huge one is two (standard); a Tiny target needs only Medium", async () => {
    expect(await covered({ blocker: "lg", targetSize: "med" })).toEqual([]);
    expect(await covered({ blocker: "huge", targetSize: "med" })).toEqual([{ bonus: 2, level: "standard" }]);
    expect(await covered({ blocker: "med", targetSize: "tiny" })).toEqual([{ bonus: 2, level: "standard" }]);
  });
  it("a blocker of unknown size is lesser (none for a save)", async () => {
    expect(await covered({ blocker: undefined, targetSize: "sm" })).toEqual([]);
  });
});

describe("coverFlatEffectData selector option", () => {
  it("defaults to ac exactly as before", () => {
    expect(coverFlatEffectData("standard").system.rules[0]).toEqual({
      key: "FlatModifier", selector: "ac", type: "circumstance", value: 2, label: "Cover",
    });
  });
  it("selector reflex adds the area-effect predicate", () => {
    expect(coverFlatEffectData("greater", { selector: "reflex" }).system.rules[0]).toEqual({
      key: "FlatModifier", selector: "reflex", type: "circumstance", value: 4, label: "Cover", predicate: ["area-effect"],
    });
  });
});

describe("rollSaveWithReactions options.area", () => {
  it("with area on a reflex save: effect is live during the roll and the roll carries area-effect", async () => {
    const { combat, caster, target, stat } = setup({ covers: [[2, 0]] });
    await rollSaveWithReactions(combat, caster, target, "reflex", 20, { area: { origin: { gx: 0, gy: 0 }, shape: "emanation" } });
    expect(stat.calls).toHaveLength(1);
    expect(stat.calls[0].live).toEqual(["standard"]);
    expect(stat.calls[0].args).toEqual({ dc: { value: 20 }, createMessage: true, extraRollOptions: ["area-effect"] });
    expect(target.actor.created[0].delete).toHaveBeenCalledOnce();
  });

  it("without area it is byte-identical: no calculator, no effect, no extra options", async () => {
    const { combat, caster, target, stat } = setup({ covers: [[2, 0]] });
    await rollSaveWithReactions(combat, caster, target, "reflex", 20, {});
    await rollSaveWithReactions(combat, caster, target, "reflex", 20);
    expect(stat.calls.map((c) => c.args)).toEqual([
      { dc: { value: 20 }, createMessage: true },
      { dc: { value: 20 }, createMessage: true },
    ]);
    expect(fromUuid).not.toHaveBeenCalled();
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a non-reflex save with area gets no cover", async () => {
    const { combat, caster, target } = setup({ covers: [[2, 0]] });
    await rollSaveWithReactions(combat, caster, target, "fortitude", 20, { area: { origin: { gx: 0, gy: 0 }, shape: "emanation" } });
    expect(target.actor.saves.fortitude.calls[0].args).toEqual({ dc: { value: 20 }, createMessage: true, extraRollOptions: ["area-effect"] }); // #4005: area-effect for every save type, cover stays Reflex-only
    expect(target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a throwing roll still deletes the temporary effect", async () => {
    const { combat, caster, target } = setup({ covers: [[2, 0]], saveThrows: true });
    await expect(
      rollSaveWithReactions(combat, caster, target, "reflex", 20, { area: { origin: { gx: 0, gy: 0 }, shape: "emanation" } }),
    ).rejects.toThrow("roll boom");
    expect(target.actor.created[0].delete).toHaveBeenCalledOnce();
  });
});

// ---- classified call sites (assert on the target's reflex roll) ----
const spellOf = (area, extra = {}) => ({
  id: "sp",
  name: "Spell",
  system: { area, damage: { d1: { type: "fire", formula: "4d6" } }, time: { value: "1 to 3" }, traits: { value: [] }, description: { value: "" }, ...extra },
  rollDamage: async () => ({ total: 10, alter: async () => ({ total: 5 }) }),
});
function giveSpell(caster, spell) {
  caster.actor.spellcasting = {
    contents: [{ id: "en", statistic: { dc: { value: 20 } }, cast: async () => {}, spells: { contents: [spell] }, tradition: "arcane" }],
  };
}
const live = (stat) => stat.calls.map((c) => c.live);
const AREA_EFFECT = ["area-effect"];

describe("a tier, auto-hit or no-save area spell rolls its damage once (#4485)", () => {
  const countRolls = () => {
    const made = [];
    const Base = globalThis.CONFIG.Dice.rolls[0];
    globalThis.CONFIG.Dice.rolls = [class DamageRoll extends Base { constructor(f) { super(f); made.push(f); } }];
    return made;
  };
  const twoTargets = (a) => { const b = { ...a.target, id: "tgt2" }; return [a.target, b]; };
  it("castTierScalingAreaSpellAndApplySaves: two failing targets, one DamageRoll", async () => {
    const a = setup({ covers: [] });
    giveSpell(a.caster, spellOf({ type: "emanation", value: 10 }));
    const made = countRolls();
    await castTierScalingAreaSpellAndApplySaves(a.caster, twoTargets(a), "sp", "en", "reflex", 1, { centerType: "self" });
    expect(made).toHaveLength(1);
  });
  it("castAutoHitAreaSpellAndApplyDamage (save tier): two failing targets, one DamageRoll", async () => {
    const desc = '<span class="action-glyph">1</span> @Template[type:burst|distance:10] deals 2d6 fire damage.';
    const a = setup({ cx: 1 });
    giveSpell(a.caster, spellOf({ type: "burst", value: 10 }, { description: { value: desc } }));
    const made = countRolls();
    await castAutoHitAreaSpellAndApplyDamage(a.caster, twoTargets(a), "sp", "en", "reflex", 1, { centerType: "opponent", centerId: "cc" });
    expect(made).toHaveLength(1);
  });
});

describe("area call sites pass area with the right origin", () => {
  it("castAreaSpellAndApplySaves, burst: origin is the burst center, not the caster", async () => {
    // cover item at (2,0) is on the caster's line only; center cc at (3,0) is adjacent to the target at (4,0)
    const a = setup({ cx: 3, covers: [[2, 0]] });
    giveSpell(a.caster, spellOf({ type: "burst", value: 10 }));
    await castAreaSpellAndApplySaves(a.caster, [a.target], "sp", "en", "reflex", { centerType: "opponent", centerId: "cc" });
    expect(live(a.stat)).toEqual([[]]);
    expect(a.stat.calls[0].args.extraRollOptions).toEqual(AREA_EFFECT);
    // center two cells before the cover item: now it is between the burst center and the target
    const b = setup({ cx: 1, covers: [[2, 0]] });
    giveSpell(b.caster, spellOf({ type: "burst", value: 10 }));
    await castAreaSpellAndApplySaves(b.caster, [b.target], "sp", "en", "reflex", { centerType: "opponent", centerId: "cc" });
    expect(live(b.stat)).toEqual([["standard"]]);
  });

  it("castAreaSpellAndApplySaves, emanation: origin is the caster", async () => {
    const a = setup({ covers: [[2, 0]] });
    giveSpell(a.caster, spellOf({ type: "emanation", value: 30 }));
    await castAreaSpellAndApplySaves(a.caster, [a.target], "sp", "en", "reflex", { centerType: "self", centerId: null });
    expect(live(a.stat)).toEqual([["standard"]]);
  });

  it("castAreaSpellAndApplySaves without a burst center or with an unknown shape passes no area", async () => {
    const a = setup({ cx: 1, covers: [[2, 0]] });
    giveSpell(a.caster, spellOf({ type: "burst", value: 10 }));
    await castAreaSpellAndApplySaves(a.caster, [a.target], "sp", "en", "reflex");
    expect(a.stat.calls[0].args.extraRollOptions).toEqual(["area-effect"]); // #4005: the spell has an area (pf2e adds the option), the origin is unknown so no cover
    expect(live(a.stat)).toEqual([[]]);
    const b = setup({ covers: [[2, 0]] });
    giveSpell(b.caster, spellOf({ type: "square", value: 10 }));
    await castAreaSpellAndApplySaves(b.caster, [b.target], "sp", "en", "reflex", { centerType: "self" });
    expect(b.stat.calls[0].args.extraRollOptions).toEqual(["area-effect"]); // #4005
    expect(live(b.stat)).toEqual([[]]);
  });

  it("castTierScalingAreaSpellAndApplySaves: emanation origin is the caster", async () => {
    const a = setup({ covers: [[2, 0]] });
    giveSpell(a.caster, spellOf({ type: "emanation", value: 10 }));
    await castTierScalingAreaSpellAndApplySaves(a.caster, [a.target], "sp", "en", "reflex", 1, { centerType: "self" });
    expect(live(a.stat)).toEqual([["standard"]]);
  });

  it("castAutoHitAreaSpellAndApplyDamage (save tier): burst origin is the center", async () => {
    const desc = '<span class="action-glyph">1</span> @Template[type:burst|distance:10] deals 2d6 fire damage.';
    const a = setup({ cx: 1, covers: [[2, 0]] });
    giveSpell(a.caster, spellOf({ type: "burst", value: 10 }, { description: { value: desc } }));
    await castAutoHitAreaSpellAndApplyDamage(a.caster, [a.target], "sp", "en", "reflex", 1, { centerType: "opponent", centerId: "cc" });
    expect(live(a.stat)).toEqual([["standard"]]);
    const b = setup({ cx: 3, covers: [[2, 0]] });
    giveSpell(b.caster, spellOf({ type: "burst", value: 10 }, { description: { value: desc } }));
    await castAutoHitAreaSpellAndApplyDamage(b.caster, [b.target], "sp", "en", "reflex", 1, { centerType: "opponent", centerId: "cc" });
    expect(live(b.stat)).toEqual([[]]);
  });

  it("castDualAreaAndApply: harm targets save against an emanation from the caster", async () => {
    const a = setup({ covers: [[2, 0]] });
    giveSpell(a.caster, spellOf({ type: "emanation", value: 30 }));
    await castDualAreaAndApply(a.caster, [a.target], [], "sp", "en", "reflex");
    expect(live(a.stat)).toEqual([["standard"]]);
  });

  it("castBreathWeaponAndApplyDamage: a cone from the caster", async () => {
    const a = setup({ covers: [[2, 0]] });
    a.caster.actor.items = { get: () => ({ name: "Breath", system: { traits: { value: [] } } }) };
    await castBreathWeaponAndApplyDamage(a.combat, a.caster, [a.target], "i", "4d6", "fire", "reflex", 20, null);
    expect(live(a.stat)).toEqual([["standard"]]);
  });

  it("executePointAreaSave: the point-centered burst's origin is its center", async () => {
    const mk = (cx) => {
      const a = setup({ covers: [[2, 0]] });
      a.target.actor.type = "npc";
      a.target.actor.applyDamage = vi.fn(async () => {});
      return { ...a, center: { x: cx * G, y: 0, width: 1, height: 1 } };
    };
    const near = mk(3); // burst center adjacent to the target: no cover
    await executePointAreaSave(near.combat, near.caster, { name: "Wave", system: { traits: { value: [] } } }, {
      center: near.center, shape: "burst", feet: 15, formula: "2d6", save: "reflex", dc: 20, damageType: "void", exclude: [near.caster.id],
    });
    expect(live(near.stat)).toEqual([[]]);
    expect(near.stat.calls[0].args.extraRollOptions).toContain("area-effect");
    const far = mk(0);
    await executePointAreaSave(far.combat, far.caster, { name: "Wave", system: { traits: { value: [] } } }, {
      center: far.center, shape: "burst", feet: 25, formula: "2d6", save: "reflex", dc: 20, damageType: "void", exclude: [far.caster.id],
    });
    expect(live(far.stat)).toEqual([["standard"]]);
  });
});

describe("single-target callers do not pass area", () => {
  it("castSpellAndApplySave", async () => {
    const a = setup({ covers: [[2, 0]] });
    giveSpell(a.caster, spellOf(undefined));
    await castSpellAndApplySave(a.caster, a.target, "sp", "en", "reflex");
    expect(a.stat.calls[0].args).toEqual({ dc: { value: 20 }, createMessage: true });
    expect(live(a.stat)).toEqual([[]]);
  });
});

describe("area trap saves use the registered wrapper (dungeon-combat registers withSaveCover)", () => {
  it("a cover item between the trap and the creature gives the +2 effect during the Reflex roll", async () => {
    const a = setup({ tx: 4, covers: [[2, 0]] });
    // trap at (0,0); the target is the only creature in the scene
    const hazardToken = { id: "hz", x: 0, y: 0, width: 1, height: 1, getFlag: () => undefined, actor: { type: "hazard" } };
    a.combat.scene.tokens.push(hazardToken);
    a.combat.scene.tokens = a.combat.scene.tokens.filter((t) => t.id !== "tcas");
    const action = { type: "action", name: "Steam", system: { description: { value: "<p>dealing @Damage[3d6[fire]] (@Check[reflex|dc:24|basic]) to all creatures within 25 feet.</p>" } } };
    const hazard = { id: "h", name: "Trap", system: { actions: [] }, items: [action], getFlag: () => undefined, setFlag: vi.fn() };
    const scene = { ...a.combat.scene, tokens: a.combat.scene.tokens.map((t) => (t.id === "ttgt" ? { ...t, object: t } : t)) };
    await triggerTrap(hazard, { actor: a.target.actor, token: a.target.token }, { hazardToken, scene });
    expect(a.stat.calls).toHaveLength(1);
    expect(a.stat.calls[0].live).toEqual(["standard"]);
    expect(a.stat.calls[0].args.extraRollOptions).toContain("area-effect");
    expect(a.target.actor.created[0].delete).toHaveBeenCalledOnce();
  });
});
