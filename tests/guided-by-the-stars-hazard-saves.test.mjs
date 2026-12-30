import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const { triggerTrap, attemptTrapDisableForScene } = await import("../scripts/trap-combat.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { setHazardReactionTable, validateHazardReactionTable, resetHazardDriftWarnings } = await import("../scripts/hazard-reactions.mjs");
const { liveHazard } = await import("./helpers/hazard-pack.mjs");
const env = await import("./helpers/hazard-runtime-env.mjs");
const { guidedBeforeHazardSave } = await import("../scripts/guided-hazard-save.mjs");
const { guidedByTheStarsForToken } = await import("../scripts/trigger-timed-live.mjs");
const { installGlobals: featGlobals } = await import("./helpers/feat-execution-fixture.mjs");
const { installGlobals, creature, tokenDoc, makeScene, hazardToken, MODULE_ID } = env;

// #4112: Guided by the Stars (#3319, #4104) on the four hazard and trap save rolls the two save funnels never see: an area trap's save (trap-combat doSave), a
// choice-save (Apple Turnover), a degree-save (By the Horns' Toss) and the Dance of Death's Prelude. The save is rolled by `statistic.roll`, so the effect has to exist
// BEFORE the call: each test records what sat on the actor when its save was rolled. Live shapes: the character is `type: "character"` with its feat in an Array, effects in
// `itemTypes.effect`, a placeable whose id is its token document's id (`token.object.id`), the combatant found by `tokenId`, the origin the hazard ACTOR (not a combatant).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const guidedFeat = pack("feats", "ancestry", "lizardfolk", "level-5", "guided-by-the-stars.json");
const guidedEffect = pack("feat-effects", "effect-guided-by-the-stars.json");
const GUIDED_ID_UUID = "Compendium.pf2e.feat-effects.Item.raLQ458uiyd3lI2K"; // live: only the id-style uuid resolves
const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;
const move = (t) => ({ x: t.x });

let rolls;
let g;

function guidedFeatItem(value) {
  return {
    id: "gbs", slug: "guided-by-the-stars", name: "Guided by the Stars", type: "feat", uuid: "Actor.x.Item.gbs",
    system: { ...structuredClone(guidedFeat.system), slug: "guided-by-the-stars", frequency: { value, max: 1, per: "day" }, selfEffect: { name: "Effect: Guided by the Stars", uuid: GUIDED_ID_UUID } },
    update: vi.fn(async function (data) { if (data["system.frequency.value"] !== undefined) this.system.frequency.value = data["system.frequency.value"]; }),
  };
}

/** A live-shaped character: creature() from the hazard env, its saves wrapped to record the effects on the actor at the roll (the real RollTwice effect removes itself on the roll). */
function guided(id, { feat = true, value = 1, mods = { reflex: 5, fortitude: 8, will: 6 }, effects = [] } = {}) {
  const actor = creature(id, id, { mods, type: "character" });
  const store = {};
  const featItem = feat ? guidedFeatItem(value) : null;
  Object.assign(actor, {
    uuid: `Actor.${id}`, items: featItem ? [featItem] : [], featItem,
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    itemTypes: { ...actor.itemTypes, effect: [...effects], weapon: [] },
  });
  actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
    const made = docs.map((d, i) => ({ ...d, id: `e${actor.itemTypes.effect.length + i}`, type: "effect", slug: d.system?.slug ?? String(d.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") /* live: the slug is the sluggified name */ }));
    actor.itemTypes.effect.push(...made);
    return made;
  });
  actor.deleteEmbeddedDocuments = vi.fn(async () => {});
  for (const [slug, stat] of Object.entries(actor.saves)) {
    const inner = stat.roll;
    stat.roll = vi.fn(async (...a) => {
      rolls.push({ actor: id, save: slug, effects: actor.itemTypes.effect.map((e) => e.slug) });
      actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => e.slug !== "effect-guided-by-the-stars");
      return inner(...a);
    });
  }
  return actor;
}

/** The token with the live placeable shape: the placeable's id IS the document's id. */
const tokenOf = (actor, gx, gy) => {
  const t = tokenDoc(actor, gx, gy);
  t.object.id = t.id;
  return t;
};

/** A combat holding one combatant per `{ actor, tok, ai }`; set as game.combat. */
function combatOf(members) {
  const cs = members.map(({ actor, tok, ai = true }) => ({
    id: `cb-${actor.id}`, name: actor.name, tokenId: tok.id, token: tok, actor, isDefeated: false,
    getFlag: (m, k) => (m === MODULE_ID && k === "agentControlled" ? ai : undefined),
  }));
  const combat = { id: "combat1", round: 1, turn: 0, started: true, combatants: Object.assign([...cs], { get: (id) => cs.find((c) => c.id === id) }), getFlag: () => undefined };
  g = globalThis.game;
  globalThis.game.combat = combat;
  return combat;
}

beforeEach(() => {
  rolls = [];
  featGlobals(); // the `foundry.utils` stub the choice-baking reads; the hazard env then replaces game, chat and CONFIG
  g = installGlobals();
  globalThis.game.time.worldTime = 1000;
  globalThis.CONFIG.PF2E = { actionTraits: {} };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === GUIDED_ID_UUID ? { name: guidedEffect.name, toObject: () => structuredClone({ ...guidedEffect, flags: guidedEffect.flags ?? {} }) } : null));
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// --- site 1: the area trap save (trap-combat doSave) ---------------------------------------------------------------------------------------------------------

const AREA_DESC = `<p><strong>Effect</strong> Steam erupts, dealing @Damage[3d6[fire]] (@Check[reflex|dc:24|basic]) to all creatures within 15 feet.</p>`;
function trapWorld({ a = guided("pcA"), b = guided("pcB", { feat: false }) } = {}) {
  const hzActor = { id: "h", name: "Steam Trap", type: "hazard", system: { actions: [] }, getFlag: () => undefined, setFlag: vi.fn(), items: [{ type: "action", name: "Steam", system: { description: { value: AREA_DESC } } }] };
  const hz = tokenDoc(hzActor, 0, 0);
  const tokA = tokenOf(a, 1, 0);
  const tokB = tokenOf(b, 2, 0);
  const scene = makeScene([hz, tokA, tokB]);
  return { hzActor, hz, a, b, tokA, tokB, scene, areaTargets: [{ actor: a, token: tokA.object }, { actor: b, token: tokB.object }] };
}
const fire = (w, combat) => triggerTrap(w.hzActor, { actor: w.a, token: w.tokA.object }, { hazardToken: w.hz, scene: w.scene, areaTargets: w.areaTargets, combat });

describe("an area trap's save (trap-combat)", () => {
  it("the AI character with the feat has the effect on it when the save is rolled, the day's use is spent; a target without the feat gets nothing", async () => {
    const w = trapWorld();
    const combat = combatOf([{ actor: w.a, tok: w.tokA }, { actor: w.b, tok: w.tokB }]);
    await fire(w, combat);
    expect(rolls).toEqual([{ actor: "pcA", save: "reflex", effects: ["effect-guided-by-the-stars"] }, { actor: "pcB", save: "reflex", effects: [] }]);
    expect(w.a.featItem.system.frequency.value).toBe(0);
    expect(globalThis.fromUuid).toHaveBeenCalledTimes(1);
    expect(w.b.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a second save the same day does not re-apply it (the use is spent)", async () => {
    const w = trapWorld();
    const combat = combatOf([{ actor: w.a, tok: w.tokA }, { actor: w.b, tok: w.tokB }]);
    await fire(w, combat);
    await fire(w, combat);
    expect(rolls.filter((r) => r.actor === "pcA").map((r) => r.effects)).toEqual([["effect-guided-by-the-stars"], []]);
    expect(globalThis.fromUuid).toHaveBeenCalledTimes(1);
  });
  it("skipped, with the save unchanged: out of combat, a player-controlled character, no use left, the effect already on it", async () => {
    for (const [label, build, inCombat, ai] of [
      ["out of combat", () => trapWorld(), false, true],
      ["player-controlled", () => trapWorld(), true, false],
      ["no use left", () => trapWorld({ a: guided("pcA", { value: 0 }) }), true, true],
      ["already has it", () => trapWorld({ a: guided("pcA", { effects: [{ id: "old", slug: "effect-guided-by-the-stars", type: "effect" }] }) }), true, true],
    ]) {
      rolls = [];
      globalThis.fromUuid.mockClear();
      globalThis.game.combat = null;
      const w = build();
      const combat = inCombat ? combatOf([{ actor: w.a, tok: w.tokA, ai }, { actor: w.b, tok: w.tokB }]) : null;
      await fire(w, combat);
      expect(rolls.find((r) => r.actor === "pcA"), label).toBeTruthy(); // the save still rolls
      expect(w.a.featItem.update, label).not.toHaveBeenCalled();
      expect(w.a.createEmbeddedDocuments, label).not.toHaveBeenCalled();
      if (label !== "already has it") expect(rolls.find((r) => r.actor === "pcA").effects, label).toEqual([]);
    }
  });
  it("a failure inside the helper does not stop the save (the effect cannot be loaded)", async () => {
    const w = trapWorld();
    const combat = combatOf([{ actor: w.a, tok: w.tokA }, { actor: w.b, tok: w.tokB }]);
    globalThis.fromUuid.mockRejectedValue(new Error("boom"));
    await fire(w, combat);
    expect(rolls.map((r) => r.actor)).toEqual(["pcA", "pcB"]);
    expect(w.a.featItem.update).not.toHaveBeenCalled();
  });
});

// --- sites 2-4: the hazard-reaction runtime ---------------------------------------------------------------------------------------------------------------

describe("a choice-save (Apple Turnover, detection failed)", () => {
  it("offers it before the better save is rolled", async () => {
    const hz = liveHazard("topple-apple-turnover");
    const hzTok = hazardToken(hz, 5, 5);
    const pc = guided("pc1");
    const pcTok = tokenOf(pc, 6, 5);
    const scene = makeScene([hzTok, pcTok]);
    combatOf([{ actor: pc, tok: pcTok }]);
    await runtime.onDetectionFailed({ hazardToken: hzTok, hazardActor: hz, tokenDoc: pcTok, scene }, {});
    expect(rolls).toEqual([{ actor: "pc1", save: "fortitude", effects: ["effect-guided-by-the-stars"] }]);
    expect(pc.featItem.system.frequency.value).toBe(0);
  });
  it("out of combat: nothing created, nothing spent, the save still rolls", async () => {
    const hz = liveHazard("topple-apple-turnover");
    const hzTok = hazardToken(hz, 5, 5);
    const pc = guided("pc1");
    const pcTok = tokenOf(pc, 6, 5);
    const scene = makeScene([hzTok, pcTok]);
    await runtime.onDetectionFailed({ hazardToken: hzTok, hazardActor: hz, tokenDoc: pcTok, scene }, {});
    expect(rolls).toEqual([{ actor: "pc1", save: "fortitude", effects: [] }]);
    expect(pc.featItem.update).not.toHaveBeenCalled();
  });
});

describe("a degree-save (By the Horns' Toss, a disable attempt)", () => {
  it("offers it before the Fortitude save is rolled", async () => {
    const ox = liveHazard("toss-by-the-horns");
    const oxTok = hazardToken(ox, 5, 5);
    const pc = guided("pc1");
    const pcTok = tokenOf(pc, 6, 5);
    const scene = makeScene([oxTok, pcTok]);
    globalThis.game.actors.get = (id) => (id === pc.id ? pc : null);
    globalThis.game.pf2e = { ConditionManager: { getCondition: () => ({ toObject: () => ({ type: "condition", system: { slug: "persistent-damage", persistent: { formula: "", damageType: "", dc: 0 } } }) }) } };
    combatOf([{ actor: pc, tok: pcTok }]);
    const deps = { rollTrapDisableAttempt: vi.fn(async () => ({ disabled: false, outcome: "failure", dc: 27, skill: "athletics" })), announce: vi.fn(async () => {}), playTrapSound: vi.fn() };
    await attemptTrapDisableForScene(scene.id, "pc1", "athletics", deps);
    expect(rolls).toEqual([{ actor: "pc1", save: "fortitude", effects: ["effect-guided-by-the-stars"] }]);
    expect(pc.featItem.system.frequency.value).toBe(0);
  });
});

describe("the Dance of Death's Prelude (a Will save on approach)", () => {
  it("offers it before the Will save is rolled", async () => {
    const haunt = liveHazard("dance-of-death");
    const hTok = hazardToken(haunt, 10, 5, { id: "htok-dance" });
    const pc = guided("pc1");
    const pcTok = tokenOf(pc, 14, 5);
    makeScene([hTok, pcTok]);
    combatOf([{ actor: pc, tok: pcTok }]);
    const deps = { joinHazard: vi.fn(async () => ({ joined: true })), lockReactions: vi.fn(async () => true), isGM: () => true };
    await runtime.handleHazardApproach(pcTok, move(pcTok), deps);
    expect(rolls).toEqual([{ actor: "pc1", save: "will", effects: ["effect-guided-by-the-stars"] }]);
    expect(pc.featItem.system.frequency.value).toBe(0);
  });
});

// --- the helper and the lazy-import leaf -----------------------------------------------------------------------------------------------------------------

describe("guidedByTheStarsForToken and the leaf's lazy import", () => {
  it("resolves the combatant from the token id and applies it with the hazard actor as origin", async () => {
    const pc = guided("pc1");
    const tok = tokenOf(pc, 1, 1);
    const combat = combatOf([{ actor: pc, tok }]);
    await guidedByTheStarsForToken({ id: "hz", type: "hazard" }, { actor: pc, token: tok.object }, "reflex", combat);
    expect(pc.itemTypes.effect.map((e) => e.slug)).toEqual(["effect-guided-by-the-stars"]);
  });
  it("the leaf's `import()` really resolves trigger-timed-live and gets the same result", async () => {
    const pc = guided("pc1");
    const tok = tokenOf(pc, 1, 1);
    const combat = combatOf([{ actor: pc, tok }]);
    await guidedBeforeHazardSave({ id: "hz", type: "hazard" }, { actor: pc, token: tok.object }, "will", combat);
    expect(pc.itemTypes.effect.map((e) => e.slug)).toEqual(["effect-guided-by-the-stars"]);
  });
  it("no combatant for the token, no combat, a missing token or actor, or a non-save slug: nothing happens and nothing throws", async () => {
    const pc = guided("pc1");
    const tok = tokenOf(pc, 1, 1);
    const stranger = tokenOf(guided("pc9"), 3, 3);
    const combat = combatOf([{ actor: pc, tok }]);
    const hz = { id: "hz", type: "hazard" };
    for (const args of [[hz, { actor: pc, token: stranger.object }, "reflex", combat], [hz, { actor: pc, token: tok.object }, "reflex", null], [hz, { actor: pc }, "reflex", combat], [hz, null, "reflex", combat], [hz, { actor: pc, token: tok.object }, "stealth", combat]]) {
      globalThis.game.combat = null;
      await expect(guidedByTheStarsForToken(...args)).resolves.toBeUndefined();
      await expect(guidedBeforeHazardSave(...args)).resolves.toBeUndefined();
    }
    expect(pc.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

// --- wiring: one awaited line before each of the four statistic rolls ---------------------------------------------------------------------------------------

describe("wiring (source pins)", () => {
  const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("each of the four save rolls is preceded by the awaited call, with its own save slug", () => {
    const trap = src("trap-combat.mjs");
    expect(trap).toMatch(/await guidedBeforeHazardSave\(hazardActor, \{ actor, token \}, parsed\.save, deps\.combat\);[^\n]*\n\s*return saveStat\.roll\(\{|await guidedBeforeHazardSave\(hazardActor, \{ actor, token \}, parsed\.save, deps\.combat\)/);
    const rt = src("hazard-reaction-runtime.mjs");
    const lines = rt.split("\n");
    const calls = lines.map((l, i) => (l.includes("await guidedBeforeHazardSave(") ? i : -1)).filter((i) => i >= 0);
    expect(calls).toHaveLength(3);
    for (const i of calls) expect(lines.slice(i + 1, i + 3).join("\n")).toMatch(/rollStatisticForActor\(actor, `save:/); // #2863: the save roll goes through the relay helper now (was stat.roll)
    expect(rt).toMatch(/guidedBeforeHazardSave\(hazardActor, \{ actor, token: mover\.object \?\? mover \}, save\)/);
    expect(rt).toMatch(/guidedBeforeHazardSave\(hazardActor, \{ actor, token \}, spec\.save\)/);
    expect(rt).toMatch(/guidedBeforeHazardSave\(hazardActor, \{ actor, token: mover\.object \?\? mover \}, spec\.save\)/);
  });
  it("the leaf has no static import of trigger-timed-live (the cycle through combat-leaves and trap-combat)", () => {
    const leaf = src("guided-hazard-save.mjs");
    expect(leaf).not.toMatch(/^import .*trigger-timed-live/m);
    expect(leaf).toMatch(/await import\("\.\/trigger-timed-live\.mjs"\)/);
  });
});
