import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { applyAgentDecision, sweepExpiredNpcAbilityConditions, getNpcAbilityImmunityUntil } from "../scripts/dungeon-combat.mjs";

// #2390: coupled and trait-conditional conditions, through the real pf2e 8.7.2 items (tests/fixtures/npc-coupled-slice.json)
// and the real #915 executor. Row content is exactly the owner-approved content (#2390 comment 7851721160).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-coupled-slice.json", import.meta.url), "utf8")).entries;
const SHIPPED = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const { entries: TABLE, problems } = validateSaveOverridesTable(SHIPPED);
const byHash = (h) => SLICE.find((e) => e.descriptionHash === h);
const itemOf = (h) => structuredClone(byHash(h).item);
const parse = (h) => parseSaveAbility(itemOf(h));
const conds = (d) => d.conditions.map((c) => [c.slug, c.value, c.durationSeconds, ...(c.requiresTrait ? [c.requiresTrait] : [])]);

const PIERCING = ["004649907bd38d", "043fa381fd9c45", "0558e5e84998b4", "13413991591252", "17c3da4f372356", "1ee9b2cb1ab990"];
const REGAL = ["14d55575bfbccf", "1cdfbc8e79be67"], SICKENING = ["0cc0be59c89ebc", "18b58a5c744147"];
const TRUMPET = "191901136349ca", FASCINATING = "104026f53b4df9", RADIANT = "0c516c149df1d3";
const ALL = [...PIERCING, ...REGAL, ...SICKENING, TRUMPET, FASCINATING, RADIANT];

beforeEach(() => setSaveOverridesTable(TABLE));
afterEach(() => setSaveOverridesTable([]));

describe("the shipped rows (#2390)", () => {
  it("validate with no problems and hold the 13 approved texts alongside the earlier six", () => {
    expect(problems).toEqual([]);
    for (const h of ALL) {
      const e = TABLE.find((x) => x.descriptionHash === h);
      expect(e, h).toBeTruthy();
      expect(e.approvedBy).toBe("https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/2390#issuecomment-7851721160");
      expect(descriptionHash(byHash(h).item.system.description.value)).toBe(h);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: h });
    }
    expect(TABLE).toHaveLength(6 + ALL.length + 2 + 1 + 4 + 1 + 4 + 1 + 3); // + #2764 the three Snapdrake Spray Pollen rows (snapdrake-pollen.test.mjs), #2885 Derghodaemon's Stare, #2874 the four Poltergeist Frighten rows, #2449 Funereal Dirge (batch 1), the two #2450 burst rows, #2447 Blinding Mane and the four #2448 rolled-duration rows
  });
  it.each(ALL)("%s is offered automatically from the reviewed table, no longer report-only", (h) => {
    const d = parse(h);
    expect(d).toMatchObject({ mode: "auto", family: "override", reportReasons: [] });
  });
});

describe("parsed degrees are as approved", () => {
  it.each(PIERCING)("Piercing Shriek %s: Sickened 1/2, crit failure adds Slowed 1 while sickened; mandragora spared", (h) => {
    const d = parse(h);
    expect(d.save).toBe("will");
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 30 });
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(conds(d.degrees.success)).toEqual([["sickened", 1, null]]);
    expect(conds(d.degrees.failure)).toEqual([["sickened", 2, null]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["sickened", 2, null], ["slowed", 1, "while:sickened"]]);
    expect(d.degrees.criticalFailure.gmNote).toMatch(/can't be reduced below 1/);
    expect(d.targetFilter.excludeNames).toContain("mandragora");
    expect(d.frequency).toMatchObject({ max: 1, per: "day" });
  });
  it.each(REGAL)("Regal Shriek %s: immune 10 minutes whatever the result; animals Slowed / Paralyzed while frightened", (h) => {
    const d = parse(h);
    expect(d.dc).toBe(20);
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 60 });
    expect(d.immuneSeconds).toBe(600);
    expect(conds(d.degrees.success)).toEqual([["frightened", 1, null]]);
    expect(conds(d.degrees.failure)).toEqual([["frightened", 2, null], ["slowed", 1, "while:frightened", "animal"]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["frightened", 3, null], ["paralyzed", null, "while:frightened", "animal"]]);
  });
  it.each(SICKENING)("Sickening Display %s: immune 1 minute; Off-Guard until next turn / while sickened", (h) => {
    const d = parse(h);
    expect(d.immuneSeconds).toBe(60);
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 10 });
    expect(conds(d.degrees.success)).toEqual([["off-guard", null, "untilNextTurn"]]);
    expect(conds(d.degrees.failure)).toEqual([["sickened", 1, null], ["off-guard", null, "while:sickened"]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["sickened", 2, null], ["off-guard", null, "while:sickened"]]);
  });
  it("Trumpet Blast: Fortitude, 100 ft, archons spared, immune 10 minutes", () => {
    const d = parse(TRUMPET);
    expect(d).toMatchObject({ save: "fortitude", dc: 34, immuneSeconds: 600 });
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 100 });
    expect(d.targetFilter.excludeTraits).toContain("archon");
    expect(conds(d.degrees.success)).toEqual([["off-guard", null, null]]);
    expect(conds(d.degrees.failure)).toEqual([["stunned", 1, null], ["off-guard", null, "while:stunned"]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["paralyzed", null, 6]]);
  });
  it("Fascinating Display: immune 1 minute; Fascinated 1 minute then Sickened", () => {
    const d = parse(FASCINATING);
    expect(d.immuneSeconds).toBe(60);
    expect(conds(d.degrees.success)).toEqual([["sickened", 1, null]]);
    expect(conds(d.degrees.failure)).toEqual([["fascinated", null, 60]]);
    expect(d.degrees.failure.after).toEqual({ slug: "fascinated", conditions: [{ slug: "sickened", value: 1, durationSeconds: null }] });
    expect(d.degrees.criticalFailure.after.conditions).toEqual([{ slug: "sickened", value: 2, durationSeconds: null }]);
    expect(d.degrees.criticalFailure.gmNote).toMatch(/reactions/);
  });
  it("Radiant Wings: enemies; crit success unaffected and immune 24 hours; Stunned 3 only if unholy", () => {
    const d = parse(RADIANT);
    expect(d.affectsAllies).toBe(false);
    expect(d.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(conds(d.degrees.success)).toEqual([["dazzled", null, 6]]);
    expect(conds(d.degrees.failure)).toEqual([["dazzled", null, 60]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["dazzled", null, 60], ["stunned", 3, null, "unholy"]]);
  });
});

// ---- execution through the real executor ----
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
function makeCombatant({ id, name = id, gx, gy, disposition, outcome = "failure", items = [], traits = undefined }) {
  const flags = { agentControlled: true };
  const conditions = [];
  const roll = (stat) => ({ roll: vi.fn(async () => { (globalThis.game.messages.contents).push({ flags: { pf2e: { context: { outcome: DEGREES[DEGREES.indexOf(outcome)] } } } }); return { degreeOfSuccess: DEGREES.indexOf(outcome) }; }) });
  const actor = {
    type: "npc", level: 5, conditions, items, itemTypes: { weapon: [], action: items, feat: [], effect: [] }, skills: {},
    attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async () => {}), isImmuneTo: vi.fn(() => false),
    saves: { will: roll("will"), fortitude: roll("fortitude"), reflex: roll("reflex") },
    system: { actions: [], traits: { size: { value: "med" }, ...(traits?.array ? { value: traits.array } : {}) }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
    ...(traits?.set ? { traits: traits.set } : {}),
  };
  return { id, name, isDefeated: false, token: { x: gx * G, y: gy * G, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => flags[k], actor };
}
function abilityItem(h) {
  const src = itemOf(h);
  return { id: "ab1", name: src.name, slug: null, type: "action", system: { ...src.system }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function setup(h, targets) {
  const item = abilityItem(h);
  const npc = makeCombatant({ id: "npc", gx: 0, gy: 0, disposition: -1, items: [item] });
  const pcs = targets.map((t, i) => makeCombatant({ id: t.id, gx: 1, gy: i, disposition: 1, ...t }));
  const slug = item.name.toLowerCase().replace(/ /g, "-");
  const flags = { dungeonSlot: "slot-1", agentTurnState: { combatantId: "npc", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "npcAbility", slug, targetId: null, rationale: "r" }], counter: 1 } };
  const combatants = [npc, ...pcs];
  const combat = {
    id: "c1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async (_t, d) => d.map((x, i) => ({ id: `t${i}`, ...x }))), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  return { npc, pcs, combat, flags, item };
}
beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x", auditory: "x", primal: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }, combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((...a) => { if (process.env.DBG) process.stderr.write(a.join(" ") + "\n"); });
});
const run = (combat) => applyAgentDecision(combat, "npc", "npcAbility:ab1", "r");
const incs = (pc) => pc.actor.increaseCondition.mock.calls.map((c) => [c[0], c[1]?.value ?? null]);

describe("Regal Shriek: the animal gate, on both live trait shapes", () => {
  it("a critical failure Paralyzes an animal (Set) and an animal read from source data (Array) but not another creature or one whose traits cannot be read", async () => {
    const { pcs, combat, flags } = setup(REGAL[0], [
      { id: "wolf", outcome: "criticalFailure", traits: { set: new Set(["animal"]) } },
      { id: "boar", outcome: "criticalFailure", traits: { array: ["animal", "beast"] } },
      { id: "elf", outcome: "criticalFailure", traits: { set: new Set(["humanoid"]) } },
      { id: "blank", outcome: "criticalFailure" },
    ]);
    await run(combat);
    expect(incs(pcs[0])).toEqual([["frightened", 3], ["paralyzed", null]]);
    expect(incs(pcs[1])).toEqual([["frightened", 3], ["paralyzed", null]]);
    expect(incs(pcs[2])).toEqual([["frightened", 3]]);
    expect(incs(pcs[3])).toEqual([["frightened", 3]]);
    const tracked = flags.npcAbilityExpiry.filter((e) => e.conditionSlug === "paralyzed");
    expect(tracked.map((e) => [e.targetId, e.expiry])).toEqual([["wolf", { whileCondition: "frightened" }], ["boar", { whileCondition: "frightened" }]]);
    expect(getNpcAbilityImmunityUntil(combat, "ab1", "elf")).toBe(1600);
  });
  it("a failure Slows an animal only", async () => {
    const { pcs, combat } = setup(REGAL[1], [{ id: "wolf", outcome: "failure", traits: { set: new Set(["animal"]) } }, { id: "elf", outcome: "failure", traits: { set: new Set(["humanoid"]) } }]);
    await run(combat);
    expect(incs(pcs[0])).toEqual([["frightened", 2], ["slowed", 1]]);
    expect(incs(pcs[1])).toEqual([["frightened", 2]]);
  });
});

describe("Radiant Wings: Stunned 3 only when unholy", () => {
  it("critical failure: unholy (Array on source data) stunned, a non-unholy and an unreadable target only dazzled", async () => {
    const { pcs, combat, flags } = setup(RADIANT, [
      { id: "fiend", outcome: "criticalFailure", traits: { array: ["fiend", "unholy"] } },
      { id: "elf", outcome: "criticalFailure", traits: { set: new Set(["humanoid"]) } },
      { id: "blank", outcome: "criticalFailure" },
    ]);
    await run(combat);
    expect(incs(pcs[0])).toEqual([["dazzled", null], ["stunned", 3]]);
    expect(incs(pcs[1])).toEqual([["dazzled", null]]);
    expect(incs(pcs[2])).toEqual([["dazzled", null]]);
    expect(flags.npcAbilityExpiry.filter((e) => e.conditionSlug === "dazzled")).toHaveLength(3);
  });
});

describe("Fascinating Display: the Sickened rider waits for the fascination to end", () => {
  it("failure applies Fascinated for a minute and no Sickened yet; the tracked end applies Sickened 1", async () => {
    const { pcs, combat, flags } = setup(FASCINATING, [{ id: "pc1", outcome: "failure" }]);
    await run(combat);
    expect(incs(pcs[0])).toEqual([["fascinated", null]]);
    expect(flags.npcAbilityExpiry).toHaveLength(1);
    expect(flags.npcAbilityExpiry[0]).toMatchObject({ targetId: "pc1", conditionSlug: "fascinated", expiresAtWorldTime: 1060, then: [{ slug: "sickened", value: 1, durationSeconds: null }] });
    pcs[0].actor.decreaseCondition = vi.fn(async () => {});
    globalThis.game.time.worldTime = 1061;
    combat.round = 20;
    await sweepExpiredNpcAbilityConditions(combat);
    expect(pcs[0].actor.decreaseCondition).toHaveBeenCalledWith("fascinated", { forceRemove: true });
    expect(incs(pcs[0])).toEqual([["fascinated", null], ["sickened", 1]]);
    expect(flags.npcAbilityExpiry).toEqual([]);
  });
  it("critical failure leaves Sickened 2 for the end of the fascination", async () => {
    const { pcs, combat, flags } = setup(FASCINATING, [{ id: "pc1", outcome: "criticalFailure" }]);
    await run(combat);
    expect(flags.npcAbilityExpiry[0].then).toEqual([{ slug: "sickened", value: 2, durationSeconds: null }]);
    pcs[0].actor.decreaseCondition = vi.fn(async () => {});
    globalThis.game.time.worldTime = 1061;
    combat.round = 20;
    await sweepExpiredNpcAbilityConditions(combat);
    expect(incs(pcs[0])).toEqual([["fascinated", null], ["sickened", 2]]);
  });
  it("success applies Sickened 1 at once, with no rider tracked", async () => {
    const { pcs, combat, flags } = setup(FASCINATING, [{ id: "pc1", outcome: "success" }]);
    await run(combat);
    expect(incs(pcs[0])).toEqual([["sickened", 1]]);
    expect(flags.npcAbilityExpiry ?? []).toEqual([]);
  });
  it("when a target fails to leave the combat, the end of the fascination applies nothing and throws nothing", async () => {
    const { combat, flags } = setup(FASCINATING, [{ id: "pc1", outcome: "failure" }]);
    await run(combat);
    combat.combatants = combat.combatants.filter((c) => c.id !== "pc1");
    globalThis.game.time.worldTime = 1061;
    combat.round = 20;
    await expect(sweepExpiredNpcAbilityConditions(combat)).resolves.toBeUndefined();
    expect(flags.npcAbilityExpiry).toEqual([]);
  });
});

describe("Piercing Shriek / Sickening Display / Trumpet Blast: coupled conditions are tracked, never applied as a bare duplicate", () => {
  it("Piercing Shriek critical failure: Sickened 2 and Slowed 1 tied to sickened, with the floor note for the GM", async () => {
    const { pcs, combat, flags } = setup(PIERCING[2], [{ id: "pc1", outcome: "criticalFailure" }]);
    await run(combat);
    expect(incs(pcs[0])).toEqual([["sickened", 2], ["slowed", 1]]);
    expect(flags.npcAbilityExpiry).toEqual([expect.objectContaining({ conditionSlug: "slowed", expiry: { whileCondition: "sickened" } })]);
    expect(ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n")).toMatch(/can't be reduced below 1/);
  });
  it("Sickening Display: success Off-Guard until its next turn; failure Sickened 1 with Off-Guard while sickened; immune 1 minute", async () => {
    const a = setup(SICKENING[0], [{ id: "pc1", outcome: "success" }]);
    await run(a.combat);
    expect(incs(a.pcs[0])).toEqual([["off-guard", null]]);
    expect(a.flags.npcAbilityExpiry).toEqual([expect.objectContaining({ conditionSlug: "off-guard", expiry: { untilRoundTurn: { round: 2, turn: 0 } } })]);
    const b = setup(SICKENING[0], [{ id: "pc1", outcome: "failure" }]);
    await run(b.combat);
    expect(incs(b.pcs[0])).toEqual([["sickened", 1], ["off-guard", null]]);
    expect(b.flags.npcAbilityExpiry).toEqual([expect.objectContaining({ conditionSlug: "off-guard", expiry: { whileCondition: "sickened" } })]);
    expect(getNpcAbilityImmunityUntil(b.combat, "ab1", "pc1")).toBe(1060);
  });
  it("Trumpet Blast: failure Stunned 1 with Off-Guard while stunned; critical failure Paralyzed for one round", async () => {
    const a = setup(TRUMPET, [{ id: "pc1", outcome: "failure" }]);
    await run(a.combat);
    expect(a.pcs[0].actor.saves.fortitude.roll).toHaveBeenCalled();
    expect(incs(a.pcs[0])).toEqual([["stunned", 1], ["off-guard", null]]);
    expect(a.flags.npcAbilityExpiry).toEqual([expect.objectContaining({ conditionSlug: "off-guard", expiry: { whileCondition: "stunned" } })]);
    const b = setup(TRUMPET, [{ id: "pc1", outcome: "criticalFailure" }]);
    await run(b.combat);
    expect(incs(b.pcs[0])).toEqual([["paralyzed", null]]);
    expect(getNpcAbilityImmunityUntil(b.combat, "ab1", "pc1")).toBe(1600);
  });
});
