/**
 * #3339: Take Cover with the cover level derived from cover-calc (pf2e 8.7.2).
 * Items come from the REAL packs (Effect: Cover, the Prone condition, Shield Wall), never typed. Live shapes read from pf2e and the module, not recalled:
 * `actor.conditions` is a ConditionCollection (a Map of id -> item, `.values()`), `itemTypes.condition` an Array of the same items; `actor.items` is a
 * Collection (iterable, here a Set); the pack's Effect: Cover has no `system.slug` (pf2e's live slug is the sluggified name, "effect-cover") and its
 * ChoiceSet values are OBJECTS `{ bonus, level }`; a token carries pixels `x`/`y`; an unlinked token's actor is synthetic (isToken, `actor.token`).
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { takeCoverLevel, takeCoverLevels, standardCoverFromSurroundings, takeCoverEffectsOf, TAKE_COVER_FLAG } from "../scripts/take-cover-level.mjs";
import { takeCoverEntry, executeTakeCover, TAKE_COVER_ID, buildTakeCoverSource } from "../scripts/take-cover.mjs";
import { onTakeCoverTokenUpdated, onTakeCoverChatMessage, onTakeCoverItemCreated, registerTakeCoverHooks } from "../scripts/take-cover-watch.mjs";
import { testPredicate } from "../scripts/feat-effect-choices.mjs";
import { coverBetween } from "../scripts/cover-calc.mjs";
import { existingCoverLevel } from "../scripts/combat-leaves.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/combat-leaves-4.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { buildShieldWallEffect, setShieldWallPin } from "../scripts/shield-wall.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const pack = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8"));
const COVER = pack("other-effects/effect-cover.json");
const COVER_UUID = `Compendium.pf2e.other-effects.Item.${COVER._id}`; // the real pack id, resolved from the pack
const PRONE = pack("conditions/prone.json");
const UNCONSCIOUS = pack("conditions/unconscious.json");
const RECORD = JSON.parse(readFileSync(new URL("./fixtures/cover-feats-review.json", import.meta.url), "utf8"));

let n = 0;
let scene;

function makeItem(owner, source, extra = {}) {
  const it = { ...structuredClone(source), id: `it${String(++n).padStart(14, "0")}`, parent: owner, flags: structuredClone(source.flags ?? {}), ...extra };
  it.delete = vi.fn(async () => { owner.items.delete(it); owner.conditions.delete(it.id); });
  return it;
}
/** A live-shaped actor: items a Set, `conditions` a Map (ConditionCollection), `itemTypes` derived, a mocked create/delete. */
function makeActor(id, name, { type = "character", synthetic = false, prone = false, flags = {} } = {}) {
  const actor = { id, name, type, isToken: synthetic, token: null, items: new Set(), conditions: new Map(), flags: { [MODULE]: flags }, system: { attributes: { hp: { value: 30, max: 30 } }, traits: { size: { value: "med" } } } };
  Object.defineProperty(actor, "itemTypes", { get: () => ({ action: [], feat: [], effect: [...actor.items].filter((i) => i.type === "effect"), condition: [...actor.conditions.values()] }) });
  actor.getFlag = (m, k) => actor.flags[m]?.[k];
  actor.getRollOptions = () => [...(prone || [...actor.conditions.values()].some((c) => c.slug === "prone") ? ["self:condition:prone"] : [])];
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
    const it = makeItem(actor, s, { slug: s.system?.slug ?? slugOf(s.name), sourceId: s._stats?.compendiumSource ?? null });
    actor.items.add(it);
    if (it.type === "condition") actor.conditions.set(it.id, it);
    return it;
  }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const it of [...actor.items]) if (ids.includes(it.id)) actor.items.delete(it); return []; });
  if (prone) addCondition(actor, PRONE);
  return actor;
}
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function addCondition(actor, source) {
  const it = makeItem(actor, source, { slug: source.system.slug ?? slugOf(source.name), type: "condition" });
  actor.items.add(it);
  actor.conditions.set(it.id, it);
  return it;
}
/** The effect-cover item as pf2e builds it: no system.slug in the pack, the sluggified name live, the choice mirrored into rulesSelections. */
function addCoverEffect(actor, level, bonus, extraFlags = {}) {
  const it = makeItem(actor, COVER, { type: "effect", slug: "effect-cover", sourceId: COVER_UUID, _stats: { compendiumSource: COVER_UUID }, flags: { pf2e: { rulesSelections: { cover: { level, bonus } } }, ...extraFlags } });
  actor.items.add(it);
  return it;
}
function token(id, gx, gy, actor, { disposition = 1, flags = {} } = {}) {
  const t = { id, x: gx * G, y: gy * G, width: 1, height: 1, disposition, actor, parent: scene, uuid: `Scene.s.Token.${id}`, name: actor?.name, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags: {} };
  if (actor?.isToken) actor.token = t;
  scene.tokens.push(t);
  return t;
}
function world({ walls = [] } = {}) {
  scene = { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: walls }, tokens: [] };
  const combat = { id: "k1", round: 2, turn: 0, started: true, scene, combatants: [], getFlag: () => undefined };
  const add = (tok, { defeated = false } = {}) => {
    const c = { id: `c-${tok.id}`, name: tok.name, tokenId: tok.id, token: tok, actor: tok.actor, isDefeated: defeated, combat, getFlag: () => undefined, initiative: 10 };
    combat.combatants.push(c);
    return c;
  };
  return { combat, add };
}
const coverItemToken = (id, gx, gy) => {
  const a = makeActor(`cv-${id}`, "Barrel", { type: "hazard" });
  return token(id, gx, gy, a, { disposition: 0, flags: { coverItem: true } });
};
const hWall = (gx0, gx1, gy) => ({ move: 20, door: 0, ds: 0, c: [gx0 * G, gy * G, gx1 * G, gy * G] });

/** A hero at (4, 3) and a goblin at (0, 3) in a clear row. */
function arena({ walls = [], heroProne = false, heroSynthetic = false } = {}) {
  const w = world({ walls });
  const hero = makeActor("hero", "Valeros", { prone: heroProne, synthetic: heroSynthetic });
  const goblin = makeActor("gob", "Goblin", { type: "npc" });
  const ht = token("th", 4, 3, hero, { disposition: 1 });
  const gt = token("tg", 0, 3, goblin, { disposition: -1 });
  const hc = w.add(ht);
  const gc = w.add(gt);
  return { ...w, hero, goblin, ht, gt, hc, gc };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.game = { users: { activeGM: { isSelf: true } }, i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => undefined }, combats: [], modules: { get: () => ({ version: "0" }) }, time: { worldTime: 0 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
  globalThis.fromUuid = vi.fn(async (uuid) => (String(uuid).endsWith(COVER._id) || String(uuid).endsWith("Effect: Cover") ? { name: COVER.name, slug: "effect-cover", toObject: () => structuredClone(COVER) } : null));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); setShieldWallPin(null); });

describe("the pack facts this code stands on (pf2e 8.7.2)", () => {
  it("Effect: Cover's ChoiceSet values are objects {bonus, level}, so applyChoice cannot bake them (selectChoice does)", () => {
    const choices = COVER.system.rules[0].choices;
    expect(COVER.system.rules[0]).toMatchObject({ key: "ChoiceSet", flag: "cover" });
    expect(choices.map((c) => c.value)).toEqual([{ bonus: 1, level: "lesser" }, { bonus: 2, level: "standard" }, { bonus: 4, level: "greater" }, { bonus: 4, level: "greater-prone" }]);
    expect(COVER.system.slug).toBeUndefined();
  });
  it("Take Cover's own text is the rule the level follows", () => {
    const text = pack("actions/basic/take-cover.json").system.description.value;
    expect(text).toContain("If you would have standard cover, you instead gain greater cover");
    expect(text).toContain("Otherwise, you gain standard cover");
    expect(text).toContain("If you're prone, you gain greater cover against ranged attacks");
    expect(text).toContain("Take Cover lasts until you move from your current space, use an attack action, become");
  });
});

describe("takeCoverLevel", () => {
  it("a creature that already has standard cover gets greater (a cover item on the line)", () => {
    const s = arena();
    coverItemToken("barrel", 2, 3);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater");
  });
  it("one beside a wall with no cover from the foe gets standard", () => {
    const s = arena({ walls: [hWall(3, 6, 4)] }); // a wall under the hero's square, off the line of fire
    expect(takeCoverLevel(s.hero, s.combat)).toBe("standard");
  });
  it("one beside a cover item (adjacent, off the line) gets standard", () => {
    const s = arena();
    coverItemToken("crate", 4, 4);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("standard");
  });
  it("a prone creature in the open gets greater-prone", () => {
    const s = arena({ heroProne: true });
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater-prone");
  });
  it("a prone creature that already has standard cover gets greater (it covers every attack, greater-prone only ranged ones)", () => {
    const s = arena({ heroProne: true });
    coverItemToken("barrel", 2, 3);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater");
  });
  it("a creature in the open and not prone is not offered it", () => {
    const s = arena();
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("standard cover is read against ANY opponent, not the nearest", () => {
    const s = arena();
    const second = makeActor("gob2", "Archer", { type: "npc" });
    s.add(token("tg2", 4, 9, second, { disposition: -1 }));
    coverItemToken("crate", 4, 6); // between the hero (4,3) and the far archer (4,9), nothing on the goblin's line
    const near = s.gc;
    expect(near.token.x).toBe(0);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater");
  });
  it("an ally between the hero and a foe is Lesser cover, which is not standard: nothing to offer", () => {
    const s = arena();
    s.add(token("ta", 2, 3, makeActor("ally", "Kyra"), { disposition: 1 }));
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("a creature two sizes larger on the line is standard cover: greater", () => {
    const s = arena();
    const ogre = makeActor("ogre", "Ogre", { type: "npc" });
    ogre.system.traits.size.value = "huge";
    s.add(token("to", 2, 3, ogre, { disposition: 0 }));
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater");
  });
  it("a wall on the line is no line of effect, so it is no cover: nothing to offer", () => {
    const s = arena({ walls: [{ move: 20, door: 0, ds: 0, c: [2 * G, 2 * G, 2 * G, 5 * G] }] });
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("works for an unlinked token's synthetic actor", () => {
    const s = arena({ heroProne: true, heroSynthetic: true });
    expect(s.hero.isToken).toBe(true);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater-prone");
  });
  it("two unlinked tokens of one actor share actor.id: each is read at its own token, never the other's", () => {
    const w = world();
    const shared = (token) => { const a = makeActor("same-id", "Skeleton", { type: "npc", synthetic: true }); a.token = token; return a; };
    const wallSide = shared(null);
    const openSide = shared(null);
    const t1 = token("t1", 4, 3, wallSide, { disposition: 1 });
    wallSide.token = t1;
    const t2 = token("t2", 8, 8, openSide, { disposition: 1 });
    openSide.token = t2;
    scene.walls.contents.push(hWall(3, 6, 4)); // under t1 only
    w.add(t1); w.add(t2); w.add(token("tg", 0, 3, makeActor("gob", "Goblin", { type: "npc" }), { disposition: -1 }));
    w.add(token("tg8", 0, 8, makeActor("gob8", "Goblin", { type: "npc" }), { disposition: -1 }));
    expect(takeCoverLevel(wallSide, w.combat)).toBe("standard");
    expect(takeCoverLevel(openSide, w.combat)).toBeNull();
  });
  it("is null for an actor with no combatant in the combat", () => {
    const s = arena();
    expect(takeCoverLevel(makeActor("x", "Nobody"), s.combat)).toBeNull();
    expect(takeCoverLevel(null, s.combat)).toBeNull();
  });
  it("is null (never throws) on a broken combat", () => {
    expect(takeCoverLevel(makeActor("x", "Nobody"), null)).toBeNull();
    expect(takeCoverLevel(makeActor("x", "Nobody"), { combatants: 5 })).toBeNull();
  });
});

describe("a second Take Cover, and the level never steps up its own effect", () => {
  it("is refused while a Take Cover effect is active, wherever it stands", () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    addCoverEffect(s.hero, "standard", 2, { [MODULE]: { takeCover: { level: "standard" } } });
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("is refused while any Effect: Cover is on the creature (the system's own item stacks nothing under it)", () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    addCoverEffect(s.hero, "lesser", 1);
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("standardCoverFromSurroundings ignores the creature's own Effect: Cover (open ground stays open)", () => {
    const s = arena();
    addCoverEffect(s.hero, "greater", 4, { [MODULE]: { takeCover: { level: "greater" } } });
    expect(existingCoverLevel(s.hero)).toBe("greater"); // the calculator WOULD count it ...
    expect(standardCoverFromSurroundings(s.hero, s.combat)).toBe(false); // ... this read does not
  });
  it("standardCoverFromSurroundings sees real standard cover through its own Effect: Cover", () => {
    const s = arena();
    coverItemToken("barrel", 2, 3);
    addCoverEffect(s.hero, "standard", 2);
    expect(standardCoverFromSurroundings(s.hero, s.combat)).toBe(true);
  });
});

describe("Shield Wall and We Are One", () => {
  it("Shield Wall's standard cover steps up to greater", () => {
    const s = arena();
    const eff = buildShieldWallEffect({ self: { name: "Valeros" }, other: { name: "Kyra" }, pairId: "p1" });
    s.hero.items.add({ ...eff, id: "sw1", type: "effect", slug: eff.system.slug, parent: s.hero, flags: eff.flags });
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater");
  });
  it("We Are One's Lesser cover is not standard: in the open it offers nothing, beside a wall it is standard, never greater", () => {
    const lord = makeActor("lord", "Beast Lord", { flags: { unitedCompanion: { actorId: "wolf", tokenId: "tw" } } });
    const wolf = makeActor("wolf", "Wolf", { type: "npc", flags: { unitedCompanion: { actorId: "lord", tokenId: "tl" } } });
    const open = world();
    const tl = token("tl", 4, 3, lord);
    const tw = token("tw", 4, 3, wolf); // the same square: they share a space
    open.add(tl); open.add(tw);
    const foe = open.add(token("tf", 0, 3, makeActor("gob", "Goblin", { type: "npc" }), { disposition: -1 }));
    expect(foe.token.x).toBe(0);
    expect(takeCoverLevel(lord, open.combat)).toBeNull();
    const walled = world({ walls: [hWall(3, 6, 4)] });
    const tl2 = token("tl", 4, 3, lord);
    const tw2 = token("tw", 4, 3, wolf);
    walled.add(tl2); walled.add(tw2); walled.add(token("tf", 0, 3, makeActor("gob", "Goblin", { type: "npc" }), { disposition: -1 }));
    expect(takeCoverLevel(lord, walled.combat)).toBe("standard");
  });
});

describe("the Barrier Shield extension point", () => {
  it("a barrier is a cover FEATURE: it makes Take Cover standard in the open, never greater alone", () => {
    const s = arena();
    expect(takeCoverLevel(s.hero, s.combat, { extraNearFeatures: 1 })).toBe("standard");
    expect(takeCoverLevel(s.hero, s.combat, { extraNearFeatures: true })).toBe("standard");
    expect(takeCoverLevel(s.hero, s.combat, { extraNearFeatures: 0 })).toBeNull();
  });
  it("a barrier plus real standard cover steps up to greater", () => {
    const s = arena();
    coverItemToken("barrel", 2, 3);
    expect(takeCoverLevel(s.hero, s.combat, { extraNearFeatures: 1 })).toBe("greater");
  });
  it("extraStandardCover is existing standard cover from a source cover-calc cannot see: greater", () => {
    const s = arena();
    expect(takeCoverLevel(s.hero, s.combat, { extraStandardCover: true })).toBe("greater");
    expect(takeCoverLevel(s.hero, s.combat, { extraStandardCover: false })).toBeNull();
  });
  it("neither option lets a second Take Cover through", () => {
    const s = arena();
    addCoverEffect(s.hero, "standard", 2, { [MODULE]: { takeCover: { level: "standard" } } });
    expect(takeCoverLevel(s.hero, s.combat, { extraNearFeatures: 1, extraStandardCover: true })).toBeNull();
  });
});

describe("the offer and the effect it applies", () => {
  it("takeCoverEntry names Take Cover, 1 action, with the derived level in its summary; none without an action or without a level", () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    const e = takeCoverEntry(s.hero, 3, s.combat);
    expect(e).toMatchObject({ itemId: TAKE_COVER_ID, slug: "take-cover", name: "Take Cover", cost: 1, level: "standard", replacesStance: null });
    expect(e.effectSummary).toMatch(/standard cover.*\+2/);
    expect(takeCoverEntry(s.hero, 0, s.combat)).toBeNull();
    expect(takeCoverEntry(arena().hero, 3, arena().combat)).toBeNull();
  });
  it("computeSelfEffectVocabularyEntries carries it for a character in the combat, found through actor.combatant", async () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    s.hero.combatant = { combat: s.combat };
    const entries = await computeSelfEffectVocabularyEntries(s.hero, 2);
    expect(entries.map((e) => e.slug)).toContain("take-cover");
    expect(await computeSelfEffectVocabularyEntries(s.hero, 0)).toEqual([]);
  });
  it("the entry becomes a selfEffect feat candidate the agent can pick", () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    const entry = takeCoverEntry(s.hero, 3, s.combat);
    const vocab = buildFeatVocabulary({ selfEffectEntries: [entry] });
    const [c] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: "take-cover", targetId: null }] });
    expect(c).toMatchObject({ kind: "selfEffect", slug: "take-cover", itemId: TAKE_COVER_ID, cost: 1 });
  });
  it("buildTakeCoverSource bakes {bonus, level} into the ChoiceSet and its mirror, and flags the effect for the watch and the combat-end sweep", () => {
    const src = buildTakeCoverSource(structuredClone(COVER), "greater", { actorUuid: "Actor.hero" });
    expect(src.system.rules[0].selection).toEqual({ bonus: 4, level: "greater" });
    expect(src.flags.pf2e.rulesSelections.cover).toEqual({ bonus: 4, level: "greater" });
    expect(src.flags[MODULE]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true, takeCover: { level: "greater" } });
    expect(src._id).toBeUndefined();
    expect(buildTakeCoverSource(structuredClone(COVER), "nonsense", {})).toBeNull();
    expect(buildTakeCoverSource({ system: { rules: [] } }, "standard", {})).toBeNull();
  });
  it("executeTakeCover creates ONE Effect: Cover at the derived level that the existing cover code reads", async () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    const r = await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(s.hero.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(globalThis.fromUuid).toHaveBeenCalledWith(COVER_UUID);
    expect(existingCoverLevel(s.hero)).toBe("standard");
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
    expect((await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID })).performed).toBe(false); // a second Take Cover
    expect(s.hero.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("executeTakeCover at greater when standard cover already stands", async () => {
    const s = arena();
    coverItemToken("barrel", 2, 3);
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    expect(existingCoverLevel(s.hero)).toBe("greater");
  });
  it("takeCoverLevels: greater-prone is two effects (standard + greater-prone), every other level one", () => {
    expect(takeCoverLevels("greater-prone")).toEqual(["standard", "greater-prone"]);
    expect(takeCoverLevels("standard")).toEqual(["standard"]);
    expect(takeCoverLevels("greater")).toEqual(["greater"]);
    expect(takeCoverLevels(null)).toEqual([]);
  });
  it("prone without standard cover creates TWO effects (standard + greater-prone) in one call, tagged as one Take Cover", async () => {
    const s = arena({ heroProne: true });
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    expect(s.hero.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const fx = takeCoverEffectsOf(s.hero);
    expect(fx.map((f) => f.flags.pf2e.rulesSelections.cover).sort((a, b) => a.bonus - b.bonus)).toEqual([{ bonus: 2, level: "standard" }, { bonus: 4, level: "greater-prone" }]);
    const groups = new Set(fx.map((f) => f.flags[MODULE][TAKE_COVER_FLAG].group));
    expect(groups.size).toBe(1);
    expect([...groups][0]).toBeTruthy();
    for (const f of fx) expect(f.sourceId ?? f._stats?.compendiumSource).toBe(COVER_UUID);
  });
  it("those two effects give +2 against melee and +4 against ranged: the pack's own predicates, the highest circumstance bonus applies", () => {
    const acMod = COVER.system.rules.find((r) => r.key === "FlatModifier" && r.selector === "ac");
    const bonusFor = (level, bonus, { prone, ranged }) => {
      const opts = new Set([`self:cover-level:${level}`, `self:cover-bonus:${bonus}`]);
      if (prone) opts.add("self:condition:prone");
      if (ranged) opts.add("item:ranged");
      return testPredicate(acMod.predicate, opts) ? bonus : 0;
    };
    const total = (ctx) => Math.max(bonusFor("standard", 2, ctx), bonusFor("greater-prone", 4, ctx));
    expect(total({ prone: true, ranged: false })).toBe(2);
    expect(total({ prone: true, ranged: true })).toBe(4);
    expect(bonusFor("greater-prone", 4, { prone: true, ranged: false })).toBe(0); // greater-prone alone loses the melee half: why there are two
  });
  // #4078: pf2e roll options are ACTOR-WIDE, so the greater-prone copy's `self:cover-level:greater-prone` switched the standard copy's
  // `not self:cover-level:greater-prone` clauses off: AC 15 before and after for a melee attack. The two effects must hold up TOGETHER.
  describe("both copies on one actor (#4078): the options are actor-wide", () => {
    const subst = (text, cover) => String(text).replace(/\{item\|flags\.system\.rulesSelections\.cover\.(bonus|level)\}|@item\.flags\.system\.rulesSelections\.cover\.(bonus|level)/g, (_m, a, b) => String(cover[a ?? b]));
    /** The bonus a set of created Effect: Cover items gives on `selector` for `attackOptions`, read the way pf2e does: every RollOption of EVERY effect joins one actor-wide set, then each FlatModifier's predicate is tested against it; circumstance bonuses do not stack, the highest applies. */
    const bonusOn = (fx, selector, attackOptions) => {
      const options = new Set(["self:condition:prone", ...attackOptions]);
      for (const f of fx) {
        const cover = f.flags.pf2e.rulesSelections.cover;
        for (const r of f.system.rules) if (r.key === "RollOption") options.add(subst(r.option, cover));
      }
      // #4078 (live: melee still failed): pf2e's StatisticModifier keeps ONE modifier per slug, the larger absolute value winning even when the larger one is
      // DISABLED by its predicate (pf2e.mjs, StatisticModifier constructor: `!e[slug]?.enabled || Math.abs(t.modifier) > Math.abs(e[slug].modifier)`), and a FlatModifier's slug is the
      // rule's own `slug` else the sluggified label ("cover" for every rule of Effect: Cover). The old helper took the best passing modifier over ALL rules and so could not see a
      // collision. The type stacking after that: the highest enabled circumstance bonus applies.
      const bySlug = {};
      for (const f of fx) {
        const cover = f.flags.pf2e.rulesSelections.cover;
        for (const r of f.system.rules) {
          if (r.key !== "FlatModifier" || r.selector !== selector) continue;
          const mod = { slug: r.slug ?? "cover", modifier: Number(subst(r.value, cover)) || 0, enabled: testPredicate(r.predicate ?? [], options) };
          const have = bySlug[mod.slug];
          if (!have?.enabled || Math.abs(mod.modifier) > Math.abs(have.modifier)) bySlug[mod.slug] = mod;
        }
      }
      const best = Math.max(0, ...Object.values(bySlug).filter((m) => m.enabled).map((m) => m.modifier));
      return best;
    };
    const proneFx = async () => {
      const s = arena({ heroProne: true });
      await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
      return takeCoverEffectsOf(s.hero);
    };
    it("a prone Take Cover (live shape: both copies created) gives AC +2 against a melee attack and +4 against a ranged one", async () => {
      const fx = await proneFx();
      expect(fx).toHaveLength(2);
      expect(bonusOn(fx, "ac", ["item:melee"])).toBe(2);
      expect(bonusOn(fx, "ac", ["item:ranged"])).toBe(4);
      expect(bonusOn(fx, "ac", [])).toBe(2); // no attack type named: the standard half
    });
    it("the two copies' modifiers carry DISTINCT slugs on every selector (pf2e keeps one modifier per slug); the standard copy keeps the pack's default", async () => {
      const fx = await proneFx();
      const slugsOf = (level) => fx.find((f) => f.flags.pf2e.rulesSelections.cover.level === level).system.rules.filter((r) => r.key === "FlatModifier").map((r) => r.slug ?? "cover");
      const standard = slugsOf("standard");
      const prone = slugsOf("greater-prone");
      expect(standard).toEqual(["cover", "cover", "cover", "cover"]);
      expect(prone).toHaveLength(4);
      for (const slug of prone) expect(standard).not.toContain(slug);
      // only the FlatModifiers are re-slugged: every other rule of the greater-prone copy is as the pack's baked rule
      const gp = fx.find((f) => f.flags.pf2e.rulesSelections.cover.level === "greater-prone");
      for (const r of gp.system.rules.filter((x) => x.key !== "FlatModifier")) expect("slug" in r).toBe(false);
    });
    it("the standard half still reaches Reflex against an area effect, Stealth to hide or sneak, and initiative to avoid notice", async () => {
      const fx = await proneFx();
      expect(bonusOn(fx, "reflex", ["area-effect"])).toBe(2);
      expect(bonusOn(fx, "stealth", ["action:hide"])).toBe(2);
      expect(bonusOn(fx, "initiative", ["action:avoid-notice"])).toBe(2);
    });
    it("the greater-prone copy alone is still ranged-only (why there are two), and a lone standard or greater effect is unchanged", async () => {
      const fx = await proneFx();
      const greaterProne = fx.filter((f) => f.flags.pf2e.rulesSelections.cover.level === "greater-prone");
      expect(bonusOn(greaterProne, "ac", ["item:melee"])).toBe(0);
      expect(bonusOn(greaterProne, "ac", ["item:ranged"])).toBe(4);
      const s = arena({ walls: [hWall(3, 6, 4)] });
      await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
      const lone = takeCoverEffectsOf(s.hero);
      expect(lone).toHaveLength(1);
      expect(bonusOn(lone, "ac", ["item:melee"])).toBe(2);
    });
    it("a standard or greater effect NOT paired with a greater-prone copy keeps the pack's rules exactly (only the prone pair's standard half is rewritten)", () => {
      for (const level of ["standard", "greater"]) {
        const alone = buildTakeCoverSource(structuredClone(COVER), level, {});
        const paired = buildTakeCoverSource(structuredClone(COVER), level, { pairedWithGreaterProne: level === "standard" });
        expect(JSON.stringify(alone.system.rules)).toContain("self:cover-level:greater-prone");
        expect(JSON.stringify(paired.system.rules).includes("self:cover-level:greater-prone")).toBe(level !== "standard");
      }
      const gp = buildTakeCoverSource(structuredClone(COVER), "greater-prone", { pairedWithGreaterProne: true });
      expect(JSON.stringify(gp.system.rules)).toContain("self:cover-level:greater-prone");
    });
    it("the standard copy no longer depends on `self:cover-level:greater-prone`; the greater-prone copy keeps the pack's predicates", async () => {
      const fx = await proneFx();
      const std = fx.find((f) => f.flags.pf2e.rulesSelections.cover.level === "standard");
      const gp = fx.find((f) => f.flags.pf2e.rulesSelections.cover.level === "greater-prone");
      expect(JSON.stringify(std.system.rules)).not.toContain("self:cover-level:greater-prone");
      expect(JSON.stringify(gp.system.rules)).toContain("self:cover-level:greater-prone");
    });
  });
  it("existingCoverLevel and coverBetween with the two effects: the calculator reads the standard one (greater-prone is ranged-only and ignored), once", () => {
    const s = arena({ heroProne: true });
    addCoverEffect(s.hero, "standard", 2);
    addCoverEffect(s.hero, "greater-prone", 4);
    expect(existingCoverLevel(s.hero)).toBe("standard");
    expect(coverBetween({ attacker: { id: "a", gx: 0, gy: 3, size: "med" }, target: { id: "b", gx: 4, gy: 3, size: "med" }, targetEffectLevel: existingCoverLevel(s.hero) })).toMatchObject({ level: "standard", bonus: 2 });
  });
  it("prone WITH standard cover still gives a single greater effect", async () => {
    const s = arena({ heroProne: true });
    coverItemToken("barrel", 2, 3);
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    const fx = takeCoverEffectsOf(s.hero);
    expect(fx).toHaveLength(1);
    expect(fx[0].flags.pf2e.rulesSelections.cover).toEqual({ bonus: 4, level: "greater" });
  });
  it("a second Take Cover is refused with either of the two effects present", async () => {
    const s = arena({ heroProne: true });
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    const [first, second] = takeCoverEffectsOf(s.hero);
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
    s.hero.items.delete(first);
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
    s.hero.items.add(first);
    s.hero.items.delete(second);
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("executeTakeCover spends nothing when the level is gone (stale offer) or the pack effect cannot be read", async () => {
    const s = arena();
    expect((await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID })).performed).toBe(false);
    const t = arena({ walls: [hWall(3, 6, 4)] });
    globalThis.fromUuid = vi.fn(async () => null);
    expect((await executeTakeCover(t.hc, { itemId: TAKE_COVER_ID })).performed).toBe(false);
    expect(t.hero.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a drifted pack effect (no cover ChoiceSet) creates nothing", async () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ name: "Effect: Cover", system: { rules: [] } }) }));
    expect((await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID })).performed).toBe(false);
    expect(s.hero.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("the prone entry's summary names both halves", () => {
    const s = arena({ heroProne: true });
    expect(takeCoverEntry(s.hero, 3, s.combat).effectSummary).toMatch(/standard cover \(\+2.*every attack\).*greater cover against ranged attacks.*\+4/);
  });
  it("executeSelfEffectFeat routes the take-cover offer to it (no actor item behind it)", async () => {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    const r = await executeSelfEffectFeat(s.hc, { kind: "selfEffect", itemId: TAKE_COVER_ID, slug: "take-cover" });
    expect(r.performed).toBe(true);
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
  });
});

describe("the effect ends", () => {
  async function covered() {
    const s = arena({ walls: [hWall(3, 6, 4)] });
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
    return s;
  }
  it("when the creature moves to another space", async () => {
    const s = await covered();
    await onTakeCoverTokenUpdated(s.ht, { x: 5 * G });
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
  });
  it("on a movement update (_movement) too, and for a synthetic actor's token", async () => {
    const s = arena({ walls: [hWall(3, 6, 4)], heroSynthetic: true });
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    await onTakeCoverTokenUpdated(s.ht, { _movement: { s1: {} } });
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
  });
  it("not for a change that leaves the space alone (rotation, a hidden flag)", async () => {
    const s = await covered();
    await onTakeCoverTokenUpdated(s.ht, { rotation: 90 });
    await onTakeCoverTokenUpdated(s.ht, { hidden: true });
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
  });
  it("a prone creature's two effects are both removed by a move, an attack roll and Unconscious", async () => {
    for (const end of [(s) => onTakeCoverTokenUpdated(s.ht, { x: 5 * G }), (s) => onTakeCoverChatMessage({ actor: s.hero, flags: { pf2e: { context: { type: "attack-roll" } } } }), (s) => onTakeCoverItemCreated(addCondition(s.hero, UNCONSCIOUS))]) {
      const s = arena({ heroProne: true });
      await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
      expect(takeCoverEffectsOf(s.hero)).toHaveLength(2);
      await end(s);
      expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
    }
  });
  it("both go at combat end too", async () => {
    const s = arena({ heroProne: true });
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    await cleanupAgentSelfEffectsPass(s.combat);
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
  });
  it("another creature moving leaves it", async () => {
    const s = await covered();
    await onTakeCoverTokenUpdated(s.gt, { x: 2 * G });
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
  });
  it("when the creature makes an attack roll (Strike or spell attack), not for a save or another creature's attack", async () => {
    const s = await covered();
    const msg = (type, actor) => ({ actor, flags: { pf2e: { context: { type } } }, speaker: { actor: actor.id } });
    await onTakeCoverChatMessage(msg("saving-throw", s.hero));
    await onTakeCoverChatMessage(msg("attack-roll", s.goblin));
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
    await onTakeCoverChatMessage(msg("attack-roll", s.hero));
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
    await executeTakeCover(s.hc, { itemId: TAKE_COVER_ID });
    await onTakeCoverChatMessage(msg("spell-attack-roll", s.hero));
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
  });
  it("when the creature becomes unconscious, not for another condition", async () => {
    const s = await covered();
    await onTakeCoverItemCreated(addCondition(s.hero, PRONE));
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
    await onTakeCoverItemCreated(addCondition(s.hero, UNCONSCIOUS));
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
  });
  it("only the active GM's client removes it", async () => {
    const s = await covered();
    globalThis.game.users.activeGM = { isSelf: false };
    await onTakeCoverTokenUpdated(s.ht, { x: 5 * G });
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(1);
  });
  it("a system Effect: Cover that is not Take Cover's is never removed by the watch", async () => {
    const s = arena();
    addCoverEffect(s.hero, "standard", 2);
    await onTakeCoverTokenUpdated(s.ht, { x: 5 * G });
    expect(s.hero.items.size).toBe(1);
  });
  it("at combat end (the sweep removes an agent effect flagged endsWithCombat)", async () => {
    const s = await covered();
    await cleanupAgentSelfEffectsPass(s.combat);
    expect(takeCoverEffectsOf(s.hero)).toHaveLength(0);
  });
  it("registerTakeCoverHooks wires updateToken, createChatMessage and createItem", () => {
    const hooks = { on: vi.fn() };
    registerTakeCoverHooks(hooks);
    expect(hooks.on.mock.calls.map((c) => c[0]).sort()).toEqual(["createChatMessage", "createItem", "updateToken"]);
  });
  it("the Take Cover flag is the marker the helpers read", () => {
    expect(TAKE_COVER_FLAG).toBe("takeCover");
  });
});

describe("the reviewed record of the four cover feats", () => {
  const row = (slug) => RECORD.rows.find((r) => r.slug === slug);
  const text = (rel) => pack(rel).system.description.value.replace(/<[^>]+>/g, "");
  it("has exactly Take Cover, Shield Wall, Barrier Shield and We Are One, each with a route, a reason and the pack text it cites", () => {
    expect(RECORD.rows.map((r) => r.slug).sort()).toEqual(["barrier-shield", "shield-wall", "take-cover", "we-are-one"]);
    for (const r of RECORD.rows) {
      expect(["offered", "reaction", "never offered", "not a Take Cover source"], r.slug).toContain(r.route);
      expect(r.reason.length, r.slug).toBeGreaterThan(40);
      expect(r.packText.length, r.slug).toBeGreaterThan(10);
    }
  });
  it("every cited pack text is still in the pack", () => {
    const files = { "take-cover": "actions/basic/take-cover.json", "shield-wall": "feats/class/shared-class-feats/level-6/shield-wall.json", "barrier-shield": "feats/archetype/spell-trickster/barrier-shield.json", "we-are-one": "feats/archetype/beast-lord/level-14/we-are-one.json" };
    for (const r of RECORD.rows) expect(text(files[r.slug]), r.slug).toContain(r.packText);
  });
  it("Shield Wall is NOT never-offered (it has its own reaction, #3983) and Take Cover reads its cover", () => {
    expect(row("shield-wall").route).toBe("reaction");
    expect(row("shield-wall").reason).toMatch(/shieldWallCoverLevel/);
  });
  it("Barrier Shield is never offered because cover-calc cannot see a spell barrier, with the extension point as the follow-up", () => {
    expect(row("barrier-shield").route).toBe("never offered");
    expect(row("barrier-shield").reason).toMatch(/extraNearFeatures/);
  });
  it("We Are One is not a Take Cover source: its Lesser cover is counted and is not standard", () => {
    expect(row("we-are-one").route).toBe("not a Take Cover source");
    expect(row("we-are-one").reason).toMatch(/Lesser/);
  });
  it("Take Cover is offered", () => {
    expect(row("take-cover").route).toBe("offered");
  });
});

describe("module wiring", () => {
  it("module.mjs registers the Take Cover hooks through safeRegister", () => {
    const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(mod).toMatch(/safeRegister\("registerTakeCoverHooks", \(\) => registerTakeCoverHooks\(Hooks\)\)/);
    expect(mod).toMatch(/from "\.\/take-cover-watch\.mjs"/);
  });
});

describe("module rules", () => {
  it("the new modules never import dungeon-combat.mjs and read no game at load", () => {
    for (const f of ["take-cover-level.mjs", "take-cover.mjs", "take-cover-watch.mjs"]) {
      const src = readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
      expect(src, f).not.toMatch(/from\s+"\.\/dungeon-combat\.mjs"/);
    }
  });
});
