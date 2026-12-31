import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { computeNpcAbilityVocabulary } from "../scripts/combat-leaves-4.mjs";
import { buildNpcAbilityCandidates } from "../scripts/agent-candidates.mjs";
import { npcAbilityBurstPlacements } from "../scripts/scratch-area-placements.mjs";
import { createBurstCenterProvider } from "../scripts/scratch-burst-centers.mjs";
import { setBurstCenter, clearBurstCenter } from "../scripts/scratch-burst-center.mjs";

// #4521: Zoaem's Behold! ("the zoaem's choice of a @Template[emanation|distance:10] or a @Template[burst|distance:5] within 60 feet", the pack's real text via the committed slice) is offered
// as TWO entries, one per shape, sharing the item's one use ("once per hour": ONE `system.frequency.value`). Live shapes: the item's derived `frequency.value`, a caster whose `itemTypes.action`
// holds the item, foes whose `traits` is a Set (the live prepared shape) beside the Array in `system.traits.value`.
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8")).entries;
const realItem = (actor, name) => { const e = SLICE.find((x) => x.actor === actor && x.name === name); return { ...structuredClone(e.item), name: e.name }; };

function liveItem(src, { id = "ab1", uses = 1 } = {}) {
  const item = { ...structuredClone(src), id, type: "action", slug: null };
  item.system.frequency = { max: 1, per: "PT1H", value: uses };
  item.update = vi.fn(async (u) => { for (const [k, v] of Object.entries(u)) if (k === "system.frequency.value") item.system.frequency.value = v; });
  item.toMessage = vi.fn(async () => {});
  return item;
}

function makeCombatant({ id, gx, gy = 0, disposition, level = 1, outcome = "failure", items = [] }) {
  const flags = { agentControlled: true };
  const conditions = [];
  const actor = {
    type: "npc", level, conditions, items, id: `a-${id}`,
    itemTypes: { weapon: [], action: items, feat: [], effect: [] },
    traits: new Set(["humanoid"]), // live: a Set
    skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async () => {}),
    isImmuneTo: vi.fn(() => false),
    saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    system: { actions: [], traits: { value: ["humanoid"], size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  const token = { id: `t-${id}`, x: gx * G, y: gy * G, disposition, width: 1, height: 1, actor, update: vi.fn(), move: vi.fn(), flags: {} };
  return { id, name: id, isDefeated: false, token, getFlag: (_m, k) => flags[k], actor };
}

function setup({ foes = { a: 2 }, item = liveItem(realItem("Zoaem", "Behold!")), picks = [{ type: "npcAbility", slug: "behold", targetId: null, rationale: "r" }] } = {}) {
  const zoaem = makeCombatant({ id: "zoaem", gx: 0, disposition: -1, level: 5, items: [item] });
  const pcs = Object.entries(foes).map(([id, gx]) => makeCombatant({ id, gx, disposition: 1 }));
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "zoaem", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: picks, counter: 1 },
  };
  const combatants = [zoaem, ...pcs];
  let n = 0; const radii = new Map();
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: zoaem, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: {
      id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 4 * G, walls: { contents: [] }, regions: [],
      createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d) => { const id = `tpl${++n}`; radii.set(id, d.distance); return { id, ...d }; })),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
  // a template is a circle of its own `distance` (feet) in template-local pixels
  globalThis.canvas = { templates: { get: (id) => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= (radii.get(id) / 5) * G } }) } };
  return { zoaem, pcs, combat, item, flags };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x", illusion: "x", visual: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.game = {
    i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const vocab = async ({ zoaem, pcs, combat }) => computeNpcAbilityVocabulary(combat, zoaem, pcs, [], pcs, 3, G);
function makeTroop(c, cells) {
  const troopId = `troop-${c.id}`;
  c.actor.system.traits = { ...c.actor.system.traits, value: ["animal", "troop"] };
  c.actor.system.attributes.hp = { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] };
  c.flags = { pf2e: { troop: troopId } };
  const tokens = cells.map(([gx, gy], i) => {
    const own = i === 0;
    const actor = own ? c.actor : { ...c.actor, id: `${c.id}-s${i}`, uuid: `Actor.${c.id}-s${i}`, system: { ...c.actor.system, attributes: { ...c.actor.system.attributes } }, increaseCondition: vi.fn(async () => {}), isImmuneTo: vi.fn(() => false) };
    if (!own) actor.saves = c.actor.saves;
    const token = own ? c.token : { ...c.token, id: `${c.token.id ?? "t"}-s${i}` };
    token.id ??= `t-${c.id}`;
    token.x = gx * G; token.y = gy * G; token.width = 2; token.height = 2; token.actor = actor;
    token.flags = { pf2e: { troop: { id: troopId, linked: false } } };
    return token;
  });
  Object.defineProperty(c, "tokens", { get: () => [tokens[0], ...tokens] });
  c.actor.otherSegments = tokens.slice(1).map((t) => t.actor);
  return tokens;
}

const slugsOf = (v) => v.map((e) => e.slug).sort();

describe("both shapes of a 'choice of' ability are ready entries (#4521)", () => {
  it("the ready list has the emanation (unchanged: no shapeKey) and a burst entry with its own slug, name, range", () => {
    const { zoaem, pcs, combat } = setup();
    const { readyAreaAbilities } = computeReadyNpcAbilities(combat, zoaem, pcs);
    expect(readyAreaAbilities).toHaveLength(2);
    const [primary, alt] = readyAreaAbilities;
    expect(primary).toMatchObject({ itemId: "ab1", slug: "behold", name: "Behold!", areaType: "emanation", distanceFeet: 10, rangeFeet: null });
    expect("shapeKey" in primary).toBe(false);
    expect(alt).toMatchObject({ itemId: "ab1", slug: "behold--alternate", name: "Behold! (burst)", areaType: "burst", distanceFeet: 5, rangeFeet: 60, shapeKey: "alternate" });
  });
  it("a spent frequency (value 0) removes BOTH: one item, one use", () => {
    const { zoaem, pcs, combat } = setup({ item: liveItem(realItem("Zoaem", "Behold!"), { uses: 0 }) });
    expect(computeReadyNpcAbilities(combat, zoaem, pcs).readyAreaAbilities).toEqual([]);
  });
  it("an ability with ONE template, and one with two templates but no 'choice of', give exactly one entry and no shapeKey", () => {
    const one = liveItem(realItem("Megaprimatus", "Terrifying Display"));
    one.system.frequency = null;
    const a = setup({ item: one });
    const ready = computeReadyNpcAbilities(a.combat, a.zoaem, a.pcs).readyAreaAbilities;
    expect(ready).toHaveLength(1);
    expect("shapeKey" in ready[0]).toBe(false);
    const two = liveItem(realItem("Zoaem", "Behold!"));
    two.system.description.value = two.system.description.value.replace("choice of a @Template", "pick of a @Template");
    const b = setup({ item: two });
    expect(computeReadyNpcAbilities(b.combat, b.zoaem, b.pcs).readyAreaAbilities).toHaveLength(1);
  });
});

describe("the vocabulary offers each shape by reach (#4521)", () => {
  it("a foe 10 ft away: both entries; the burst is centred on the foe and catches it", async () => {
    const s = setup({ foes: { a: 2 } });
    const v = await vocab(s);
    expect(slugsOf(v)).toEqual(["behold", "behold--alternate"]);
    const burst = v.find((e) => e.slug === "behold--alternate");
    expect(burst).toMatchObject({ itemId: "ab1", shapeKey: "alternate", centerType: "opponent", centerId: "a", affectedIds: ["a"], name: "Behold! (burst)" });
    expect(v.find((e) => e.slug === "behold").affectedIds).toEqual(["a"]);
    expect("shapeKey" in v.find((e) => e.slug === "behold")).toBe(false);
  });
  it("a foe 30 ft away: only the burst entry (the emanation cannot reach it)", async () => {
    const v = await vocab(setup({ foes: { b: 6 } }));
    expect(slugsOf(v)).toEqual(["behold--alternate"]);
    expect(v[0]).toMatchObject({ centerId: "b", affectedIds: ["b"] });
  });
  it("a foe 70 ft away: neither", async () => {
    expect(await vocab(setup({ foes: { c: 14 } }))).toEqual([]);
  });
  it("an ally within the burst's 5 ft keeps that centre from being chosen (reported, as #4483)", async () => {
    const s = setup({ foes: { b: 6 } });
    const ally = makeCombatant({ id: "ally", gx: 7, disposition: -1 });
    s.combat.combatants.push(ally);
    const v = await computeNpcAbilityVocabulary(s.combat, s.zoaem, s.pcs, [ally], s.pcs, 3, G);
    expect(v.find((e) => e.slug === "behold--alternate")).toBeUndefined();
  });
});

describe("candidates never collide (#4521)", () => {
  it("a pick by slug names exactly one entry; the ids are npcAbility:<itemId> and npcAbility:<itemId>:alternate", async () => {
    const s = setup({ foes: { a: 2 } });
    const v = await vocab(s);
    const pickOf = (slug) => ({ type: "npcAbility", slug, targetId: null, rationale: "r" });
    const p = buildNpcAbilityCandidates({ npcAbilityVocabulary: v, picks: [pickOf("behold")] });
    const q = buildNpcAbilityCandidates({ npcAbilityVocabulary: v, picks: [pickOf("behold--alternate")] });
    expect(p.map((c) => c.id)).toEqual(["npcAbility:ab1"]);
    expect(q.map((c) => c.id)).toEqual(["npcAbility:ab1:alternate"]);
    expect(q[0]).toMatchObject({ shapeKey: "alternate", slug: "behold--alternate", centerType: "opponent", centerId: "a" });
    expect("shapeKey" in p[0]).toBe(false);
    expect(buildNpcAbilityCandidates({ npcAbilityVocabulary: v, picks: [pickOf("behold"), pickOf("behold--alternate")] }).map((c) => c.id)).toEqual(["npcAbility:ab1", "npcAbility:ab1:alternate"]);
  });
});

describe("running an entry applies ITS shape and spends the one use (#4521)", () => {
  const picks = (slug) => [{ type: "npcAbility", slug, targetId: null, rationale: "r" }];
  it("the burst entry saves only the foe it caught and spends the frequency once; neither entry is offered after", async () => {
    const s = setup({ foes: { a: 2, b: 6 }, picks: picks("behold--alternate") });
    const [a, b] = s.pcs;
    await applyAgentDecision(s.combat, "zoaem", "npcAbility:ab1:alternate", "r");
    const rolled = [a, b].filter((p) => p.actor.saves.will.roll.mock.calls.length);
    expect(rolled).toHaveLength(1); // one burst, one foe in it (the two are 20 ft apart)
    expect(s.item.update).toHaveBeenCalledTimes(1);
    expect(s.item.system.frequency.value).toBe(0);
    expect(await vocab(s)).toEqual([]);
  });
  it("the emanation entry saves the foe within 10 ft only (not the foe 30 ft away) and also spends the one use", async () => {
    const s = setup({ foes: { a: 2, b: 6 }, picks: picks("behold") });
    const [a, b] = s.pcs;
    await applyAgentDecision(s.combat, "zoaem", "npcAbility:ab1", "r");
    expect(a.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(b.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(s.item.update).toHaveBeenCalledTimes(1);
    expect(s.item.system.frequency.value).toBe(0);
    expect(await vocab(s)).toEqual([]);
  });
  it("a TROOP caught by the burst: the GM geometry note names the 5 ft burst (the alternate's shape), not the 10 ft emanation; the emanation entry still names the emanation", async () => {
    const burst = setup({ foes: { a: 2 }, picks: picks("behold--alternate") });
    makeTroop(burst.pcs[0], [[2, 0], [2, 1]]);
    await applyAgentDecision(burst.combat, "zoaem", "npcAbility:ab1:alternate", "r");
    const text = ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
    expect(text).toMatch(/5 ft burst/);
    expect(text).not.toMatch(/10 ft emanation from/);
    ChatMessage.create.mockClear();
    const em = setup({ foes: { a: 2 }, picks: picks("behold") });
    makeTroop(em.pcs[0], [[2, 0], [2, 1]]);
    await applyAgentDecision(em.combat, "zoaem", "npcAbility:ab1", "r");
    const text2 = ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
    expect(text2).toMatch(/10 ft emanation from/);
    expect(text2).not.toMatch(/5 ft burst/);
  });
});

describe("the alternate burst's centre is chosen like #4483's (#4521)", () => {
  const alt = (zoaem) => ({ type: "npcAbility", itemId: "ab1", slug: "behold--alternate", shapeKey: "alternate", cost: 2, centerType: "opponent" });
  it("one placement per foe within the 60 ft range, each catching what its 5 ft burst holds; a foe at 70 ft has none", async () => {
    const s = setup({ foes: { a: 2, b: 6, c: 14 } });
    const placements = await npcAbilityBurstPlacements(s.combat, s.zoaem, alt());
    expect(placements.map((p) => [p.centerId, p.affected.map((o) => o.id)])).toEqual([["a", ["a"]], ["b", ["b"]]]);
  });
  it("an ally within the burst is listed as caught", async () => {
    const s = setup({ foes: { b: 6 } });
    s.combat.combatants.push(makeCombatant({ id: "ally", gx: 7, disposition: -1 }));
    const [p] = await npcAbilityBurstPlacements(s.combat, s.zoaem, alt());
    expect(p.affectedAllies.map((o) => o.id)).toEqual(["ally"]);
  });
  it("the placements are the ALTERNATE's own radius, even when the primary is a burst too (a 5 ft primary, a 10 ft alternate)", async () => {
    const item = liveItem(realItem("Zoaem", "Behold!"));
    item.system.description.value = item.system.description.value.replace("@Template[emanation|distance:10]", "@Template[burst|distance:5]").replace("@Template[burst|distance:5] within", "@Template[burst|distance:10] within");
    const s = setup({ item, foes: { a: 2, d: 4 } });
    const placements = await npcAbilityBurstPlacements(s.combat, s.zoaem, alt());
    expect(placements.find((p) => p.centerId === "a").affected.map((o) => o.id).sort()).toEqual(["a", "d"]); // 10 ft = two squares: the 5 ft primary would hold only "a"
  });
  it("a creature the entry's immunity list names is dropped from what the burst catches; an 'each enemy' ability reports no allies", async () => {
    const s = setup({ foes: { a: 2, d: 4 } });
    s.pcs[0].actor.isImmuneTo = vi.fn(() => true);
    const [pa] = await npcAbilityBurstPlacements(s.combat, s.zoaem, alt());
    expect(pa.centerId).toBe("a");
    expect(pa.affected.map((o) => o.id)).not.toContain("a");
    const item = liveItem(realItem("Zoaem", "Behold!"));
    item.system.description.value = item.system.description.value.replace("Each creature", "Each enemy");
    const t = setup({ item, foes: { b: 6 } });
    t.combat.combatants.push(makeCombatant({ id: "ally", gx: 7, disposition: -1 }));
    const [pb] = await npcAbilityBurstPlacements(t.combat, t.zoaem, alt());
    expect(pb.affectedAllies).toEqual([]);
  });
  it("module.mjs hands the provider this reader, in a lambda (no load-time game read)", () => {
    const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(mod).toMatch(/import \{ areaSpellPlacementsForCandidate, npcAbilityBurstPlacements \} from "\.\/scratch-area-placements\.mjs"/);
    expect(mod).toMatch(/npcBurstPlacements: \(combat, combatant, picked\) => npcAbilityBurstPlacements\(combat, combatant, picked\)/);
  });
  it("null when the item, or its alternate shape, is gone (a spent frequency; a one-template ability)", async () => {
    const spent = setup({ item: liveItem(realItem("Zoaem", "Behold!"), { uses: 0 }) });
    expect(await npcAbilityBurstPlacements(spent.combat, spent.zoaem, alt())).toBeNull();
    const none = setup();
    expect(await npcAbilityBurstPlacements(none.combat, none.zoaem, { ...alt(), itemId: "nope" })).toBeNull();
  });
  it("END TO END: the chosen centre runs through the real executor: the burst on the FAR foe saves that foe and not the near one", async () => {
    const s = setup({ foes: { a: 2, b: 6 }, picks: [{ type: "npcAbility", slug: "behold--alternate", targetId: null, rationale: "r" }] });
    const provider = createBurstCenterProvider({ npcBurstPlacements: npcAbilityBurstPlacements });
    const found = await provider.burstCenters(s.combat, s.zoaem, alt());
    const onB = found.legal.find((l) => l.id === "b");
    expect(found.legal.map((l) => l.id)).toEqual(["a", "b"]);
    setBurstCenter(s.combat.id, "zoaem", "npcAbility:ab1:alternate", onB.patch);
    try { await applyAgentDecision(s.combat, "zoaem", "npcAbility:ab1:alternate", "r"); } finally { clearBurstCenter(s.combat.id); }
    const [a, b] = s.pcs;
    expect(b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(a.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(s.item.system.frequency.value).toBe(0);
  });
});
