// #1966: Catchy Slogan -- the prose entry, its offer gate and its execution (Violent/Unruly/Rowdy/Murderous Crowd).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, matchProseEntry, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";
import { buffableHazardsInEmanation, applyHazardBuff, opposingCanReach, HAZARD_BUFF_FLAG } from "../scripts/hazard-buffs.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const MID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const slice = load("tests/fixtures/npc-self-ability-slice.json").entries;
const shipped = table.find((e) => e.key === "catchy-slogan|crowd");
const data = checkPf2eDataDir();
const EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.wFpKEx9KSjoVg9xq";
const CROWDS = ["violent", "unruly", "rowdy", "murderous"];
const crowdItem = (n) => JSON.parse(readFileSync(`${data.packsDir}/pfs-season-7-bestiary/7-04/${n}-crowd.json`, "utf8")).items.find((i) => i.name === "Catchy Slogan");
const sliceItem = () => slice.find((r) => r.actor === "Violent Crowd" && r.name === "Catchy Slogan").item;

describe("Catchy Slogan entry", () => {
  it("is shipped, valid and pinned to the real crowd text", () => {
    expect(shipped).toBeTruthy();
    expect(validateProseEntry(shipped)).toEqual([]);
    expect(shipped).toMatchObject({ name: "Catchy Slogan", cost: 1, requirements: [], source: "pfs-season-7-bestiary" });
    expect(shipped.fixture).toEqual({ name: "Catchy Slogan", cost: 1, descriptionHash: "17a47eefa66506" });
    expect(shipped.steps).toEqual([{ op: "buffHazards", radiusFeet: 30, effect: EFFECT_UUID, seconds: 6 }]);
    expect(shipped.toggleVia).toBeUndefined();
  });

  it("states what it does not model", () => {
    const text = shipped.limitations.join(" | ");
    expect(text).toMatch(/basic-save/);
    expect(text).toMatch(/fired|disabled/);
  });

  it("the table as a whole still validates", () => {
    expect(validateProseTable(table).problems).toEqual([]);
  });

  it("matches the slice's compendium-shape item and not a drifted copy", () => {
    expect(matchProseEntry(table, sliceItem()).entry?.key).toBe("catchy-slogan|crowd");
    const drifted = structuredClone(sliceItem());
    drifted.system.description.value = drifted.system.description.value.replace("+1", "+2");
    const r = matchProseEntry(table, drifted);
    expect(r.entry).toBeNull();
    expect(r.stale?.name).toBe("Catchy Slogan");
  });

  it.skipIf(data.missing)("all four crowd items (real pack text) match the one entry", () => {
    requirePf2eDataDir();
    for (const n of CROWDS) {
      const real = crowdItem(n);
      expect(matchProseEntry(table, real).entry?.key, n).toBe("catchy-slogan|crowd");
      expect(descriptionHash(real.system.description.value), n).toBe(shipped.fixture.descriptionHash);
      expect(real.system.actions.value, n).toBe(shipped.cost);
    }
    expect(shipped.reviewer).toContain("violent-crowd");
  });

  it.skipIf(data.missing)("the step's effect uuid is the real pack effect and its text is the buff the reviewer read", () => {
    requirePf2eDataDir();
    const eff = JSON.parse(readFileSync(`${data.packsDir}/bestiary-effects/effect-catchy-slogan.json`, "utf8"));
    expect(`Compendium.pf2e.bestiary-effects.Item.${eff._id}`).toBe(shipped.steps[0].effect);
    expect(eff.system.rules).toEqual([{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 1 }]);
  });
});

// ---- the pure reach helper -------------------------------------------------------------------------------
const GRID = { size: 100, distance: 5 };
const tok = (gx, gy = 0) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1 });
/** Compendium/source shape: `attributes.speed.value`. Live (prepared) shape: `movement.speeds.land.value`. */
const sourceSpeed = (v) => ({ system: { attributes: { speed: { value: v } } } });
const liveSpeed = (v) => ({ system: { movement: { speeds: { land: { value: v } } }, attributes: { speed: { total: v, value: v } } } });

describe("opposingCanReach (#1966)", () => {
  const trap = { token: tok(6) };
  it("is true when an opposing creature's land Speed reaches the hazard's footprint, in either Speed shape", () => {
    // 30 ft to the trap square (the gap): Speed 30 reaches it.
    expect(opposingCanReach([{ ...tok(0), actor: liveSpeed(30) }], [trap], GRID)).toBe(true);
    expect(opposingCanReach([{ ...tok(0), actor: sourceSpeed(30) }], [trap], GRID)).toBe(true);
  });
  it("is false when the Speed falls short, with no Speed, or with no opponents", () => {
    expect(opposingCanReach([{ ...tok(0), actor: liveSpeed(25) }], [trap], GRID)).toBe(false);
    expect(opposingCanReach([{ ...tok(0), actor: { system: {} } }], [trap], GRID)).toBe(false);
    expect(opposingCanReach([], [trap], GRID)).toBe(false);
    expect(opposingCanReach([{ ...tok(0), actor: liveSpeed(30) }], [], GRID)).toBe(false);
  });
  it("skips a missing opponent or hazard token instead of throwing", () => {
    expect(opposingCanReach([null, { ...tok(0), actor: liveSpeed(60) }], [{}, { token: tok(6) }], GRID)).toBe(true);
  });
});

// ---- the offer gate and the execution --------------------------------------------------------------------
const itemHtml = () => sliceItem().system.description.value;

/** A hazard in the live shape: Array system.actions, itemTypes.effect Array, getFlag, createEmbeddedDocuments. */
function liveHazard(id, gx) {
  const effects = [];
  const actor = {
    id: `a-${id}`, type: "hazard", name: id, system: { actions: [{ type: "strike", ready: true, variants: [{ roll: vi.fn() }] }] }, items: [],
    itemTypes: { effect: effects }, getFlag: () => undefined,
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const doc = { ...d, delete: vi.fn(async () => effects.splice(effects.indexOf(doc), 1)) }; effects.push(doc); return doc; })),
  };
  return { id, x: gx * 100, y: 0, width: 1, height: 1, actor, getFlag: () => undefined };
}
const EFFECT_SOURCE = {
  _id: "wFpKEx9KSjoVg9xq", name: "Effect: Catchy Slogan", type: "effect",
  system: { duration: { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 }, rules: [{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 1 }], start: { initiative: null, value: 0 } },
};

function setup({ hazards = [liveHazard("trap", 3)], reach = true, actions = 1 } = {}) {
  const item = { id: "i1", name: "Catchy Slogan", system: { description: { value: itemHtml() }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Violent Crowd", uuid: "Actor.crowd1", type: "npc", level: 9, system: {}, getFlag: () => undefined, items: new Map(), itemTypes: { effect: [] } };
  const combatant = { id: "c1", actor, token: { id: "crowdTok" } };
  const combat = { round: 2, scene: { id: "sc1" } };
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: () => "catchy-slogan",
    isAbilityRecharged: () => true,
    buffableHazardsNear: vi.fn(() => hazards.map((h) => ({ token: h, actor: h.actor }))),
    opposingCanReach: vi.fn(() => reach),
    loadEffectSource: vi.fn(async () => structuredClone(EFFECT_SOURCE)),
    applyHazardBuff,
    worldTime: () => 5000,
  };
  return { item, actor, combatant, combat, deps, actions, hazards };
}
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, s.actions, s.deps);
const cand = { type: "npcSelf", family: "prose", itemId: "i1", entryKey: "catchy-slogan|crowd", mode: "on", cost: 1 };
const run = (s) => executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);

describe("Catchy Slogan offer gate", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("is offered once, with the live count, when a buffable hazard is near and an enemy can reach it", () => {
    const s = setup({ hazards: [liveHazard("a", 1), liveHazard("b", 2)] });
    const out = vocab(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ entryKey: "catchy-slogan|crowd", mode: "on", cost: 1 });
    expect(out[0].summary).toBe("Catchy Slogan: 2 hazards within 30 ft gain a +1 status bonus to attack and damage rolls for 1 round");
    expect(s.deps.buffableHazardsNear).toHaveBeenCalledWith(s.combatant, 30);
  });

  it("says 'hazard' for one", () => {
    expect(vocab(setup())[0].summary).toContain("1 hazard within 30 ft");
  });

  it("is not offered with no buffable hazard", () => {
    expect(vocab(setup({ hazards: [] }))).toEqual([]);
  });

  it("is not offered when no opposing creature can reach a hazard", () => {
    const s = setup({ reach: false });
    expect(vocab(s)).toEqual([]);
    expect(s.deps.opposingCanReach).toHaveBeenCalled();
  });

  it("is not offered when the deps cannot see hazards at all", () => {
    const s = setup();
    delete s.deps.buffableHazardsNear;
    expect(vocab(s)).toEqual([]);
    const t = setup();
    delete t.deps.opposingCanReach;
    expect(vocab(t)).toEqual([]);
  });

  it("is not offered with too few actions", () => {
    expect(vocab(setup({ actions: 0 }))).toEqual([]);
  });
});

describe("Catchy Slogan execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("gives each hazard in range exactly one effect with a 6-second world-time clock", async () => {
    const s = setup({ hazards: [liveHazard("a", 1), liveHazard("b", 2)] });
    const res = await run(s);
    expect(res).toMatchObject({ performed: true, tone: "success" });
    for (const h of s.hazards) {
      expect(h.actor.itemTypes.effect).toHaveLength(1);
      const e = h.actor.itemTypes.effect[0];
      expect(e.system.rules).toEqual(EFFECT_SOURCE.system.rules);
      expect(e.system.duration).toEqual({ value: 6, unit: "seconds", expiry: null, sustained: false });
      expect(e.flags[MID][HAZARD_BUFF_FLAG]).toMatchObject({ expiresAtWorldTime: 5006, sourceActorUuid: "Actor.crowd1" });
    }
    expect(s.deps.loadEffectSource).toHaveBeenCalledWith(EFFECT_UUID);
    expect(res.text).toContain("Catchy Slogan");
    expect(s.item.toMessage).toHaveBeenCalled();
  });

  it("a second use refreshes the effect instead of stacking", async () => {
    const s = setup();
    await run(s);
    s.deps.worldTime = () => 5004;
    await run(s);
    expect(s.hazards[0].actor.itemTypes.effect).toHaveLength(1);
    expect(s.hazards[0].actor.itemTypes.effect[0].flags[MID][HAZARD_BUFF_FLAG].expiresAtWorldTime).toBe(5010);
  });

  it("with the real finder: a hazard outside the emanation gets nothing", async () => {
    const near = liveHazard("near", 3);
    const far = liveHazard("far", 9);
    const scene = { grid: GRID, tokens: Object.assign(new Map([["near", near], ["far", far]]), { contents: [near, far] }) };
    const s = setup({ hazards: [] });
    s.deps.buffableHazardsNear = (combatant, feet) => buffableHazardsInEmanation(scene, tok(0), feet);
    expect(vocab(s)).toHaveLength(1);
    await run(s);
    expect(near.actor.itemTypes.effect).toHaveLength(1);
    expect(far.actor.itemTypes.effect).toHaveLength(0);
  });

  it("one hazard failing to take the effect does not stop the others and adds a GM note", async () => {
    const a = liveHazard("a", 1);
    const b = liveHazard("b", 2);
    a.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const s = setup({ hazards: [a, b] });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(b.actor.itemTypes.effect).toHaveLength(1);
    expect(res.gmNote).toMatch(/a: .*not buffed|could not buff a/);
    expect(res.text).toContain("1");
  });

  it("aborts unspent when the live re-read finds no hazard, and when none could be buffed", async () => {
    const none = setup();
    none.deps.buffableHazardsNear = vi.fn(() => []);
    expect(await run(none)).toEqual({ performed: false });
    expect(none.item.toMessage).not.toHaveBeenCalled();
    const a = liveHazard("a", 1);
    a.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const failed = setup({ hazards: [a] });
    expect(await run(failed)).toEqual({ performed: false });
  });

  it("aborts unspent when the pack effect cannot be loaded", async () => {
    const s = setup();
    s.deps.loadEffectSource = vi.fn(async () => null);
    expect(await run(s)).toEqual({ performed: false });
    expect(s.hazards[0].actor.itemTypes.effect).toHaveLength(0);
  });

  it("a drifted item text is never run", async () => {
    const s = setup();
    s.item.system.description.value = itemHtml().replace("+1", "+2");
    expect(await run(s)).toEqual({ performed: false });
  });
});
