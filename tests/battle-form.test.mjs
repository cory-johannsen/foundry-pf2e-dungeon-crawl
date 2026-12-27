import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  inBattleForm,
  battleFormRestricts,
  spiritGuideBlocks,
  hugeFootprintFits,
  HUGE_SQUARES,
  SIZE_SQUARES,
  squaresOfSize,
  SPIRIT_GUIDE_OTHER_ACTIONS,
  BATTLE_FORM_ROLL_OPTION,
} from "../scripts/battle-form.mjs";
import { dropFormRestricted, formExecutionRefusal } from "../scripts/form-state.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #3316: Spirit Guide Form and Worm Form (battle-form feats) through the choice-effect route; the system's own rule elements do the
// statistics. Live shapes (pf2e 8.7.2, BattleForm rule element source): the actor raises `polymorph` and `battle-form` in
// `actor.rollOptions.all` (an object of booleans; `getRollOptions()` is an Array of strings); each BattleForm rule is a rule element
// with `key`, `ignored` and `canCast` (the pack's non-chosen rule is `ignored`); the applied effect keeps the pack slug.
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const wormFeat = pack("feats", "archetype", "worm-caller", "worm-form.json");
const spiritFeat = pack("feats", "archetype", "scions-of-domora", "spirit-guide-form.json");
const effects = { "worm-form": pack("feat-effects", "effect-worm-form.json"), "spirit-guide-form": pack("feat-effects", "effect-spirit-guide-form.json") };
const FEATS = { "worm-form": wormFeat, "spirit-guide-form": spiritFeat };

const rule = (canCast, ignored = false) => ({ key: "BattleForm", canCast, ignored });
const inForm = ({ canCast = false, via = "object" } = {}) => ({
  type: "character",
  rollOptions: { all: via === "object" ? { "polymorph": true, "battle-form": true } : {} },
  getRollOptions: () => (via === "array" ? ["polymorph", "battle-form"] : []),
  rules: [rule(canCast, false)], // live (verifier): ONE active BattleForm rule, the chosen one
  itemTypes: { effect: [] },
});
const plain = () => ({ type: "character", rollOptions: { all: {} }, getRollOptions: () => [], rules: [], itemTypes: { effect: [] } });
const spiritEffect = { id: "sg", type: "effect", slug: "effect-spirit-guide-form", system: { slug: "effect-spirit-guide-form" } };

describe("inBattleForm (#3316)", () => {
  it("is true on the battle-form roll option in either live shape, and with the Spirit Guide effect applied", () => {
    expect(BATTLE_FORM_ROLL_OPTION).toBe("battle-form");
    expect(inBattleForm(inForm({ via: "object" }))).toBe(true);
    expect(inBattleForm(inForm({ via: "array" }))).toBe(true);
    expect(inBattleForm({ ...plain(), itemTypes: { effect: [spiritEffect] } })).toBe(true);
  });
  it("is false with none of those, with no actor, and with only the polymorph option", () => {
    expect(inBattleForm(plain())).toBe(false);
    expect(inBattleForm(null)).toBe(false);
    expect(inBattleForm({ ...plain(), rollOptions: { all: { polymorph: true } } })).toBe(false);
  });
});

describe("battleFormRestricts (#3316)", () => {
  it("forbids spells in a battle form that cannot cast, not in the hybrid (canCast), and nothing outside a form", () => {
    expect(battleFormRestricts(inForm({ canCast: false }))).toEqual(["cast-spell"]);
    expect(battleFormRestricts(inForm({ canCast: true }))).toEqual([]);
    expect(battleFormRestricts(plain())).toEqual([]);
  });
  it("fails closed: a battle form whose rules cannot be read forbids spells", () => {
    const a = inForm({ canCast: true });
    delete a.rules;
    expect(battleFormRestricts(a)).toEqual(["cast-spell"]);
  });
  it("Spirit Guide Form forbids nothing of its own through the restriction list", () => {
    expect(battleFormRestricts({ ...plain(), itemTypes: { effect: [spiritEffect] } })).toEqual([]);
  });
});

describe("an NPC actor: the system ignores BattleForm there, so the module's own effect decides (#3316)", () => {
  // Live (verifier): on an NPC no battle-form option and no active rule; the applied effect keeps ONE slug whatever the choice, and its
  // ChoiceSet selection is stored in flags.pf2e.rulesSelections.wormForm.
  const wormEffect = (selection) => ({
    id: "wf",
    type: "effect",
    slug: "effect-worm-form",
    flags: { pf2e: { rulesSelections: selection ? { wormForm: selection } : {} } },
    system: { slug: "effect-worm-form", rules: structuredClone(effects["worm-form"].system.rules) },
  });
  const npc = (selection) => ({ type: "npc", rollOptions: { all: {} }, getRollOptions: () => [], rules: [], itemTypes: { effect: [wormEffect(selection)] } });
  const spell = { type: "cast", spellId: "s1", slug: "fireball" };
  const strike = { type: "strike", slug: "strike" };
  it("is in a battle form by the effect alone (one slug for both choices)", () => {
    expect(inBattleForm(npc("hybrid"))).toBe(true);
    expect(inBattleForm(npc("purple-worm"))).toBe(true);
    expect(inBattleForm({ ...npc("hybrid"), itemTypes: { effect: [] } })).toBe(false);
  });
  it("the purple worm forbids spells; the hybrid keeps them; an unreadable or missing choice fails closed", () => {
    expect(battleFormRestricts(npc("purple-worm"))).toEqual(["cast-spell"]);
    expect(battleFormRestricts(npc("hybrid"))).toEqual([]);
    expect(battleFormRestricts(npc(null))).toEqual(["cast-spell"]);
    expect(battleFormRestricts(npc("nonsense"))).toEqual(["cast-spell"]);
  });
  it("the skip place drops spells for an NPC purple worm and keeps Strikes; the hybrid keeps spells", () => {
    expect(dropFormRestricted([spell, strike], npc("purple-worm"))).toEqual([strike]);
    expect(dropFormRestricted([spell, strike], npc("hybrid"))).toEqual([spell, strike]);
    expect(formExecutionRefusal(npc("purple-worm"), spell)).toMatch(/cannot cast spells/);
    expect(formExecutionRefusal(npc("hybrid"), spell)).toBeNull();
  });
  it("a character that has the effect but no system option (not yet prepared) is also read through the effect", () => {
    const c = { ...npc("purple-worm"), type: "character" };
    expect(battleFormRestricts(c)).toEqual(["cast-spell"]);
  });
});

describe("Spirit Guide Form blocks the archetype's other actions (#3316)", () => {
  const dir = join(PACKS, "feats", "archetype", "scions-of-domora");
  const packActions = readdirSync(dir)
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
    .filter((j) => j.type === "feat" && j.system.actionType?.value && j.system.actionType.value !== "passive" && j.system.slug !== "spirit-guide-form" && j.name !== "Spirit Guide Form")
    .map((j) => j.name.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))
    .sort();
  it("the reviewed list is exactly the other action feats of the Scions of Domora archetype in the pack", () => {
    expect([...SPIRIT_GUIDE_OTHER_ACTIONS].sort()).toEqual(packActions);
    expect(packActions.length).toBeGreaterThan(0);
  });
  it("blocks those by slug or base slug, only while the Spirit Guide effect is on", () => {
    const sg = { ...plain(), itemTypes: { effect: [spiritEffect] } };
    for (const slug of SPIRIT_GUIDE_OTHER_ACTIONS) {
      expect(spiritGuideBlocks(sg, { type: "feat", slug }), slug).toBe(true);
      expect(spiritGuideBlocks(sg, { type: "feat", slug: `${slug}:x`, baseSlug: slug }), slug).toBe(true);
      expect(spiritGuideBlocks(plain(), { type: "feat", slug }), slug).toBe(false);
    }
    expect(spiritGuideBlocks(sg, { type: "feat", slug: "rage" })).toBe(false);
    expect(spiritGuideBlocks(sg, { type: "strike" })).toBe(false);
  });
});

describe("form-state drops what a battle form forbids (#3316)", () => {
  const spell = { type: "cast", spellId: "s1", slug: "fireball" };
  const strike = { type: "strike", slug: "strike" };
  const archetypeAction = { type: "feat", kind: "selfEffect", slug: SPIRIT_GUIDE_OTHER_ACTIONS[0] };
  it("a purple-worm-like form drops spells and keeps Strikes; the hybrid keeps spells", () => {
    expect(dropFormRestricted([spell, strike], inForm({ canCast: false }))).toEqual([strike]);
    expect(dropFormRestricted([spell, strike], inForm({ canCast: true }))).toEqual([spell, strike]);
    expect(formExecutionRefusal(inForm({ canCast: false }), spell)).toMatch(/cannot cast spells/);
    expect(formExecutionRefusal(inForm({ canCast: true }), spell)).toBeNull();
  });
  it("Spirit Guide Form drops the archetype's other actions, at offer and at execution; ending it restores them", () => {
    const sg = { ...plain(), itemTypes: { effect: [spiritEffect] } };
    expect(dropFormRestricted([archetypeAction, strike], sg)).toEqual([strike]);
    expect(formExecutionRefusal(sg, archetypeAction)).toBeTruthy();
    expect(dropFormRestricted([archetypeAction, strike], plain())).toEqual([archetypeAction, strike]);
    expect(formExecutionRefusal(plain(), archetypeAction)).toBeNull();
  });
});

describe("hugeFootprintFits: the 3x3 block from the token's top-left (#3316, #4012)", () => {
  const G = 100;
  const tok = (id, gx, gy, w = 1, h = 1, extra = {}) => ({ id, x: gx * G, y: gy * G, width: w, height: h, ...extra });
  const scene = (tokens, walls = [], { width = 2000, height = 2000 } = {}) => ({ width, height, grid: { size: G }, tokens, walls: { contents: walls } });
  const wall = (x1, y1, x2, y2) => ({ c: [x1, y1, x2, y2], move: 20, door: 0, ds: 0 });
  beforeEach(() => {
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  });
  const me = tok("me", 5, 5);
  const check = (tokens, walls, dims) => {
    const s = scene([me, ...tokens], walls, dims);
    return hugeFootprintFits({ ...me, parent: s }, s);
  };
  it("fits in open space", () => expect(check([], [])).toBe(true));
  it("does not fit with another creature's token in any of the 3x3 squares (a hidden token too)", () => {
    expect(check([tok("o", 7, 7)], [])).toBe(false);
    expect(check([tok("o", 7, 7, 1, 1, { hidden: true })], [])).toBe(false);
    expect(check([tok("big", 6, 6, 2, 2)], [])).toBe(false);
    expect(check([tok("o", 8, 8)], [])).toBe(true); // just outside the block (the old 4x4's corner)
    expect(check([tok("o", 8, 5)], [])).toBe(true); // the 4th column
    expect(check([tok("o", 5, 8)], [])).toBe(true); // the 4th row
  });
  it("Huge is a 3x3 footprint from one squares-per-size source (#4012)", () => {
    expect(HUGE_SQUARES).toEqual({ gw: 3, gh: 3 });
    expect(HUGE_SQUARES).toEqual({ gw: SIZE_SQUARES.huge, gh: SIZE_SQUARES.huge });
    expect(squaresOfSize("lg")).toEqual({ gw: 2, gh: 2 });
    expect(squaresOfSize("huge")).toEqual({ gw: 3, gh: 3 });
    expect(squaresOfSize("grg")).toEqual({ gw: 4, gh: 4 });
    expect(squaresOfSize("med")).toBeNull();
    expect(squaresOfSize(undefined)).toBeNull();
  });
  it("battle-form-spells reads the single source, with no second SIZE_SQUARES definition", () => {
    const src = readFileSync(new URL("../scripts/battle-form-spells.mjs", import.meta.url), "utf8");
    expect(src).not.toMatch(/(const|let|var)\s+SIZE_SQUARES\s*=/);
    expect(src).not.toMatch(/(const|let|var)\s+squaresOf\s*=/);
  });
  it("does not fit with a wall inside the block (between two of its squares), and fits with a wall on its outer edge", () => {
    expect(check([], [wall(7 * G, 5 * G, 7 * G, 6 * G)])).toBe(false);
    expect(check([], [wall(5 * G, 7 * G, 6 * G, 7 * G)])).toBe(false);
    expect(check([], [wall(8 * G, 5 * G, 8 * G, 8 * G)])).toBe(true); // the block's east edge
    expect(check([], [wall(5 * G, 5 * G, 5 * G, 8 * G)])).toBe(true); // its west edge
    expect(check([], [wall(8 * G, 5 * G, 8 * G, 6 * G)])).toBe(true); // between the old 4x4's 3rd and 4th columns
  });
  it("a door standing open is not a wall; a closed one is", () => {
    expect(check([], [{ c: [7 * G, 5 * G, 7 * G, 6 * G], move: 20, door: 1, ds: 1 }])).toBe(true);
    expect(check([], [{ c: [7 * G, 5 * G, 7 * G, 6 * G], move: 20, door: 1, ds: 0 }])).toBe(false);
  });
  it("does not fit when any square is off the scene, and fails closed on an unreadable scene or token", () => {
    expect(check([], [], { width: 700, height: 2000 })).toBe(false); // 5+3 = 8 columns needed
    expect(check([], [], { width: 800, height: 2000 })).toBe(true);
    expect(check([], [], { width: 800, height: 800 })).toBe(true);
    expect(hugeFootprintFits(null, scene([]))).toBe(false);
    expect(hugeFootprintFits(me, null)).toBe(false);
    expect(hugeFootprintFits(me, { ...scene([me]), width: undefined })).toBe(false);
  });
});

describe("the offer: allowed choices only, a space guard, no stacking (#3316)", () => {
  const G = 100;
  const featItem = (slug) => ({
    id: `${slug}-id`,
    uuid: `Actor.a.Item.${slug}-id`,
    slug,
    name: FEATS[slug].name,
    type: "feat",
    system: { actionType: { value: "action" }, actions: { value: 2 }, selfEffect: { uuid: `Compendium.pf2e.feat-effects.Item.${slug}` }, frequency: FEATS[slug].system.frequency ? { ...FEATS[slug].system.frequency, value: 1 } : null, traits: structuredClone(FEATS[slug].system.traits), description: { value: FEATS[slug].system.description.value }, rules: [] },
    flags: { pf2e: { rulesSelections: {} } },
  });
  function actorFor(slug, { tokens = [], walls = [], inFormAlready = false, width = 2000 } = {}) {
    const me = { id: "me", x: 5 * G, y: 5 * G, width: 1, height: 1 };
    const scene = { width, height: 2000, grid: { size: G }, tokens: [me, ...tokens], walls: { contents: walls } };
    const doc = { ...me, parent: scene };
    const base = inFormAlready ? inForm({ canCast: false }) : plain();
    return {
      ...base,
      id: "a1",
      type: "character",
      items: [],
      conditions: [],
      getActiveTokens: () => [{ document: doc }],
      itemTypes: { action: [], feat: [featItem(slug)], effect: base.itemTypes.effect },
      createEmbeddedDocuments: vi.fn(async () => []),
    };
  }
  beforeEach(() => {
    installGlobals();
    globalThis.CONST = { ...globalThis.CONST, WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
    globalThis.fromUuid = vi.fn(async (uuid) => {
      const slug = Object.keys(effects).find((k) => uuid.endsWith(`.${k}`));
      const src = effects[slug];
      return { slug: `effect-${slug}`, system: structuredClone(src.system), toObject: () => ({ _id: "src", name: src.name, type: "effect", system: { ...structuredClone(src.system), traits: { value: [] } } }) };
    });
  });
  const offered = async (a) => (await computeSelfEffectVocabularyEntries(a, 3)).map((e) => e.choice?.value).sort();

  it("both feats have an allow-list entry (the choices are the feat text's) and Worm Form keeps its space guard flag", () => {
    for (const slug of ["worm-form", "spirit-guide-form"]) {
      expect(CHOICE_EFFECT_ALLOWLIST[slug]?.noOtherBattleForm, slug).toBe(true);
      expect(CHOICE_EFFECT_ALLOWLIST[slug].allowedChoices, slug).toBeUndefined();
    }
    expect(CHOICE_EFFECT_ALLOWLIST["worm-form"].needsSquares).toEqual({ gw: 3, gh: 3 });
    expect(CHOICE_EFFECT_ALLOWLIST["worm-form"].needsSquares).toEqual(HUGE_SQUARES);
    expect(CHOICE_EFFECT_ALLOWLIST["spirit-guide-form"].needsSquares).toBeUndefined();
  });
  it("Spirit Guide Form is offered with claw and jaws, anywhere (no space guard)", async () => {
    expect(await offered(actorFor("spirit-guide-form", { tokens: [{ id: "o", x: 6 * G, y: 6 * G, width: 1, height: 1 }] }))).toEqual(["claw", "jaws"]);
  });
  it("Worm Form is offered with purple-worm and hybrid in open space and declined with a token or wall in the 3x3 block", async () => {
    expect(await offered(actorFor("worm-form"))).toEqual(["hybrid", "purple-worm"]);
    expect(await offered(actorFor("worm-form", { tokens: [{ id: "o", x: 7 * G, y: 7 * G, width: 1, height: 1 }] }))).toEqual([]);
    expect(await offered(actorFor("worm-form", { tokens: [{ id: "o", x: 8 * G, y: 8 * G, width: 1, height: 1 }] }))).toEqual(["hybrid", "purple-worm"]); // the 4th row/column is free now
    expect(await offered(actorFor("worm-form", { walls: [{ c: [7 * G, 5 * G, 7 * G, 6 * G], move: 20, door: 0, ds: 0 }] }))).toEqual([]);
    expect(await offered(actorFor("worm-form", { width: 700 }))).toEqual([]);
  });
  it("neither is offered while any battle form is active (no stacking)", async () => {
    expect(await offered(actorFor("worm-form", { inFormAlready: true }))).toEqual([]);
    expect(await offered(actorFor("spirit-guide-form", { inFormAlready: true }))).toEqual([]);
    const sg = actorFor("worm-form");
    sg.itemTypes.effect = [spiritEffect];
    expect(await offered(sg)).toEqual([]);
  });
  it("execution re-checks the guards: a form that began, or space that closed, since the pick creates nothing", async () => {
    const pick = { itemId: "worm-form-id", slug: "worm-form", choice: { ruleIndex: 0, value: "hybrid", label: "Hybrid" } };
    const ok = actorFor("worm-form");
    await executeSelfEffectFeat({ id: "c1", actor: ok, token: ok.getActiveTokens()[0].document }, pick).catch(() => {});
    expect(ok.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const crowded = actorFor("worm-form", { tokens: [{ id: "o", x: 7 * G, y: 7 * G, width: 1, height: 1 }] });
    await executeSelfEffectFeat({ id: "c1", actor: crowded, token: crowded.getActiveTokens()[0].document }, pick).catch(() => {});
    expect(crowded.createEmbeddedDocuments).not.toHaveBeenCalled();
    const formed = actorFor("worm-form", { inFormAlready: true });
    await executeSelfEffectFeat({ id: "c1", actor: formed, token: formed.getActiveTokens()[0].document }, pick).catch(() => {});
    expect(formed.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
