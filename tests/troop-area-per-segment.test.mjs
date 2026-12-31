import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeNpcAbilityCandidate } from "../scripts/combat-npc-abilities.mjs";

// #4383: an area ability against a troop makes ONE save per caught segment (Troop Defenses, NPC Core p. 231: "make any checks or saves separately for each segment"), and a
// condition lands on each failing segment's own actor. Fixture shape: the #4306 npcAbility executor fixture with a LIVE-shaped troop (flags.pf2e.troop, CombatantPF2e#tokens =
// own token + every scene token, each segment its own synthetic actor with its own save roll).
const G = 100;
const MODULE_ID = "pf2e-dungeon-crawl";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const CHORUS = '<p>Each creature in an @Template[emanation|distance:30] must attempt a @Check[will|dc:20] save. Regardless of the result, creatures are temporarily immune for 1 minute.</p><hr /><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is frightened 1.</p><p><strong>Critical Failure</strong> The creature is frightened 2.</p>';

function makeToken({ x, y, disposition }) {
  return { x, y, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() };
}

function makeCombatant({ id, gx, gy, disposition, level = 1, outcome = "failure", items = [] }) {
  const flags = { agentControlled: true };
  const conditions = [];
  const actor = {
    type: "npc",
    level,
    conditions,
    items,
    itemTypes: { weapon: [], action: items, feat: [], effect: [] },
    skills: {},
    attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async () => {}),
    isImmuneTo: vi.fn(() => false),
    saves: {
      will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) },
    },
    system: {
      actions: [],
      traits: { size: { value: "med" } },
      attributes: { hp: { value: 20, max: 20 } },
      movement: { speeds: { land: { value: 30 } } },
    },
  };
  return { id, name: id, isDefeated: false, token: makeToken({ x: gx * G, y: gy * G, disposition }), getFlag: (_m, k) => flags[k], actor };
}

function abilityItem({ id = "ab1", name = "Hag Touch", description = TOUCH_AUTO, traits = [], frequency = null } = {}) {
  return {
    id, name, slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: traits }, frequency, description: { value: description } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

function setup({ item = abilityItem(), outcomes = { pc1: "failure" }, pick = { type: "npcAbility", slug: "hag-touch", targetId: "pc1", rationale: "r" } } = {}) {
  const npc = makeCombatant({ id: "hag", gx: 0, gy: 0, disposition: -1, level: 5, items: [item] });
  const pcs = Object.entries(outcomes).map(([id, outcome], i) => makeCombatant({ id, gx: 1, gy: i, disposition: 1, outcome }));
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "hag", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [pick], counter: 1 },
  };
  const combatants = [npc, ...pcs];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: {
      id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [],
      createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => ({ id: `t${i}`, ...d }))),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
  return { npc, pcs, combat, item, flags };
}


function abilityItem2() { return abilityItem({ name: "Frightful Chorus", description: CHORUS }); }

function makeTroop(c, cells, { outcomes = [] } = {}) {
  const troopId = `troop-${c.id}`;
  c.actor.system.traits = { ...c.actor.system.traits, value: ["animal", "troop"] };
  c.actor.system.attributes.hp = { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] };
  c.flags = { pf2e: { troop: troopId } };
  const tokens = cells.map(([gx, gy], i) => {
    const own = i === 0;
    const outcome = outcomes[i] ?? "failure";
    const roll = vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) }));
    const actor = own ? c.actor : { ...c.actor, id: `${c.id}-s${i}`, uuid: `Actor.${c.id}-s${i}`, system: { ...c.actor.system, attributes: { ...c.actor.system.attributes } }, increaseCondition: vi.fn(async () => {}), saves: { will: { roll } } };
    if (own) c.actor.saves = { will: { roll } };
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

beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    combats: { has: () => false },
    messages: { contents: [] },
    time: { worldTime: 1000 },
    scenes: { viewed: { id: "s" } },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((...a) => { if (process.env.DBG4393) process.stderr.write(a.join(" ") + "\n"); });
});



const segActors = (c) => [c.actor, ...c.actor.otherSegments];
const callsOf = (c) => segActors(c).map((a) => a.saves.will.roll.mock.calls.length);
const emanation = (c, ids) => executeNpcAbilityCandidate(c.combat, c.npc, { type: "npcAbility", itemId: "ab1", slug: "frightful-chorus", affectedIds: ids });
const BURST = CHORUS.replace("Each creature in an @Template[emanation|distance:30]", "Each creature in an @Template[burst|distance:20]{20-foot burst} centered on a point within 60 feet");

describe("an area ability against a troop saves once per caught segment (#4383)", () => {
  const build = (item, outcomes) => {
    const s = setup({ item, outcomes: { pc1: "failure", pc2: "failure" } });
    makeTroop(s.pcs[0], [[1, 0], [1, 3]], { outcomes });
    return s;
  };
  it("an emanation catching two segments rolls two Will saves, one on each segment's own actor", async () => {
    const s = build(abilityItem({ name: "Frightful Chorus", description: CHORUS }), ["failure", "failure"]);
    const r = await emanation(s, ["pc1", "pc2"]);
    expect(r.performed).toBe(true);
    expect(callsOf(s.pcs[0])).toEqual([1, 1]);
    expect(s.pcs[1].actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
  it("each segment gets its own degree and its own result line, named by segment", async () => {
    const s = build(abilityItem({ name: "Frightful Chorus", description: CHORUS }), ["failure", "success"]);
    const r = await emanation(s, ["pc1", "pc2"]);
    expect(callsOf(s.pcs[0])).toEqual([1, 1]);
    const lines = r.results.filter((x) => x.targetId === "pc1");
    expect(lines.map((x) => x.segment)).toEqual(["segment 1 of 2", "segment 2 of 2"]);
    expect(lines.map((x) => x.outcome)).toEqual(["failure", "success"]);
  });
  it("the condition lands on each FAILED segment's own actor and not on a segment that saved", async () => {
    const s = build(abilityItem({ name: "Frightful Chorus", description: CHORUS }), ["failure", "success"]);
    await emanation(s, ["pc1", "pc2"]);
    const [own, other] = segActors(s.pcs[0]);
    expect(own.increaseCondition.mock.calls.length + (own.createEmbeddedDocuments?.mock?.calls.length ?? 0)).toBeGreaterThan(0);
    expect(other.increaseCondition).not.toHaveBeenCalled();
  });
  it("two failing segments: the condition on both segment actors", async () => {
    const s = build(abilityItem({ name: "Frightful Chorus", description: CHORUS }), ["failure", "failure"]);
    await emanation(s, ["pc1", "pc2"]);
    const [own, other] = segActors(s.pcs[0]);
    expect(own.increaseCondition).toHaveBeenCalled();
    expect(other.increaseCondition).toHaveBeenCalled();
  });
  it("a burst catching two segments rolls two saves too", async () => {
    const s = build(abilityItem({ name: "Frightful Burst", description: BURST }), ["failure", "failure"]);
    await executeNpcAbilityCandidate(s.combat, s.npc, { type: "npcAbility", itemId: "ab1", slug: "frightful-burst", affectedIds: ["pc1", "pc2"], centerType: "opponent", centerId: "pc2" });
    expect(callsOf(s.pcs[0])).toEqual([1, 1]);
  });
  it("a creature before the troop keeps its own line: only the troop's segments carry a segment name (added late: mutant N5)", async () => {
    const s = setup({ item: abilityItem({ name: "Frightful Chorus", description: CHORUS }), outcomes: { pc1: "failure", pc2: "failure" } });
    makeTroop(s.pcs[1], [[1, 1], [1, 3]]);
    const r = await emanation(s, ["pc1", "pc2"]);
    expect(r.results.map((x) => [x.targetId, x.segment ?? null])).toEqual([["pc1", null], ["pc2", "segment 1 of 2"], ["pc2", "segment 2 of 2"]]);
  });
  it("the temporary-immunity window is written once for the troop, not once per segment (added late: mutant N3)", async () => {
    const s = setup({ item: abilityItem({ name: "Frightful Chorus", description: CHORUS }), outcomes: { pc1: "failure", pc2: "failure" } });
    makeTroop(s.pcs[0], [[1, 0], [1, 3]]);
    const spy = vi.spyOn(s.combat, "setFlag");
    await emanation(s, ["pc1", "pc2"]);
    const writes = spy.mock.calls.filter(([, key]) => key === "npcAbilityImmunity");
    expect(writes).toHaveLength(2); // pc1 (both segments, once) and pc2
  });
  it("each segment that rolled gets the immunity window on its OWN actor, written after all saves (#4393: live observation, segment 2 had none)", async () => {
    const s = setup({ item: abilityItem({ name: "Frightful Chorus", description: CHORUS }), outcomes: { pc1: "success", pc2: "success" } });
    makeTroop(s.pcs[0], [[1, 0], [1, 3]]);
    const [own, other] = segActors(s.pcs[0]);
    const order = [];
    s.npc.actor.uuid ??= "Actor.npc"; s.npc.actor.items.get = (id) => (id === s.item.id ? s.item : undefined); // the immunity record resolves the source item and is keyed by its uuid
    for (const a of [own, other]) { a.createEmbeddedDocuments = vi.fn(async () => []); a.items = Object.assign([], { find: () => undefined, get: () => undefined }); }
    for (const a of [own, other]) { a.getFlag = () => undefined; a.setFlag = vi.fn(async () => { order.push(a === own ? "own" : "other"); }); }
    for (const a of [own, other]) a.saves.will.roll = vi.fn(async (...args) => { order.push(`save-${a === own ? "own" : "other"}`); return { degreeOfSuccess: 2, total: 20, dice: [{ total: 10 }] }; });
    await emanation(s, ["pc1", "pc2"]);
    expect(own.setFlag).toHaveBeenCalledTimes(1);
    expect(other.setFlag).toHaveBeenCalledTimes(1);
    expect(own.createEmbeddedDocuments.mock.calls.length).toBeGreaterThan(0); // the 'Immune:' effect (display mirror) on each segment actor
    expect(other.createEmbeddedDocuments.mock.calls.length).toBeGreaterThan(0);
    expect(order.lastIndexOf("save-other")).toBeLessThan(order.indexOf("own")); // read-before, write-after-all
  });
  it("a non-troop target still rolls exactly one save (unchanged)", async () => {
    const s = setup({ item: abilityItem({ name: "Frightful Chorus", description: CHORUS }), outcomes: { pc1: "failure", pc2: "failure" } });
    await emanation(s, ["pc1", "pc2"]);
    expect(s.pcs[0].actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(s.pcs[1].actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
});

// ---- #4393: a CONE npcAbility, through the real turn builder (the placement records the caught segments, the candidate carries them) ----
describe("an npcAbility cone saves once per caught segment (#4393)", () => {
  const CONE = CHORUS.replace("Each creature in an @Template[emanation|distance:30]", "Each creature in a @Template[cone|distance:30]{30-foot cone}");
  const cone = async (troop) => {
    const item = abilityItem({ name: "Frightful Cone", description: CONE });
    const s = setup({ item, outcomes: { pc1: "failure", pc2: "failure" }, pick: { type: "npcAbility", slug: "frightful-cone", targetId: null, rationale: "r" } });
    if (troop) makeTroop(s.pcs[0], [[1, 0], [1, 3]]);
    const { getPendingAgentTurn, applyAgentDecision } = await import("../scripts/dungeon-combat.mjs");
    const cand = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.id === "npcAbility:ab1");
    await applyAgentDecision(s.combat, "hag", "npcAbility:ab1", "r");
    return { s, cand };
  };
  it("the offered candidate carries the troop's caught segment tokens, and the cone rolls one Will save per segment", async () => {
    const { s, cand } = await cone(true);
    expect(cand.affectedSegments.pc1).toHaveLength(2);
    expect(callsOf(s.pcs[0])).toEqual([1, 1]);
    expect(s.pcs[1].actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
  it("no troop: no segment record and one save each", async () => {
    const { s, cand } = await cone(false);
    expect("affectedSegments" in cand).toBe(false);
    expect(s.pcs[0].actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
});
