import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { applyAgentDecision, getNpcAbilityImmunityUntil } from "../scripts/dungeon-combat.mjs";

// #2448: the four rolled-duration rows (Melody On The Wind, Melodic Squall, Torturous Buzz, Light Pulse), through the real pf2e 8.7.2 items
// (tests/fixtures/rolled-duration-slice.json) and the real #915 executor; each affected creature rolls its own duration.
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/rolled-duration-slice.json", import.meta.url), "utf8")).entries;
const SHIPPED = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const { entries: TABLE, problems } = validateSaveOverridesTable(SHIPPED);
const APPROVED = "https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/2448#issuecomment-7853447483";
const WIND = "016918cb30401c", SQUALL = "1a7e6566b7e94c", BUZZ = "01963a4ce20344", PULSE = "14105d754eefee";
const itemOf = (hash) => structuredClone(SLICE.find((e) => e.descriptionHash === hash).item);
const conds = (d) => d.conditions.map((c) => [c.slug, c.value, c.durationSeconds]);
const D4 = { dice: "1d4", unit: "rounds" };
let rollCalls = [];
let rollQueue = [];

beforeEach(() => { setSaveOverridesTable(TABLE); rollCalls = []; rollQueue = []; });
afterEach(() => setSaveOverridesTable([]));

describe("the four rows (#2448)", () => {
  it("validate, pin the real text and carry the owner approval", () => {
    expect(problems).toEqual([]);
    for (const h of [WIND, SQUALL, BUZZ, PULSE]) {
      const e = TABLE.find((x) => x.descriptionHash === h);
      expect(e, h).toBeTruthy();
      expect(e.approvedBy).toBe(APPROVED);
      expect(descriptionHash(itemOf(h).system.description.value)).toBe(h);
      expect(e.fixture.descriptionHash).toBe(h);
    }
  });
  it.each([[WIND, 30], [SQUALL, 36]])("Mesmerizing Melody %s: Will DC %i, 30-ft emanation; any success is immune 24 h; failure and (no Critical Failure line) critical failure are Fascinated 1d4 rounds", (h, dc) => {
    const d = parseSaveAbility(itemOf(h));
    expect(d).toMatchObject({ mode: "auto", family: "override", reportReasons: [], save: "will", dc });
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 30 });
    expect(d.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(conds(d.degrees.success)).toEqual([["fascinated", null, 6]]);
    expect(d.degrees.success.immuneSeconds).toBe(86400);
    for (const k of ["failure", "criticalFailure"]) {
      expect(conds(d.degrees[k])).toEqual([["fascinated", null, D4]]);
      expect(d.degrees[k].immuneSeconds).toBeNull();
    }
  });
  it("Torturous Buzz: Will DC 26, 20-ft emanation; critical success immune 1 minute; success unaffected; failure Confused 1 round; critical failure Confused 1d4 rounds", () => {
    const d = parseSaveAbility(itemOf(BUZZ));
    expect(d).toMatchObject({ mode: "auto", family: "override", reportReasons: [], save: "will", dc: 26 });
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 20 });
    expect(d.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 60 });
    expect(d.degrees.success).toMatchObject({ none: true, immuneSeconds: null });
    expect(conds(d.degrees.failure)).toEqual([["confused", null, 6]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["confused", null, D4]]);
  });
  it("Light Pulse: Fortitude DC 23, 50-ft emanation, not Moonflowers, recharge 1d4; failure Dazzled 1d4; critical failure Blinded 1d4", () => {
    const d = parseSaveAbility(itemOf(PULSE));
    expect(d).toMatchObject({ mode: "auto", family: "override", reportReasons: [], save: "fortitude", dc: 23, rechargeFormula: "1d4" });
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 50 });
    expect(d.targetFilter.excludeNames.map((n) => n.toLowerCase())).toEqual(["moonflower"]);
    expect(d.degrees.success.none).toBe(true);
    expect(conds(d.degrees.failure)).toEqual([["dazzled", null, D4]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["blinded", null, D4]]);
  });
  it.each([WIND, SQUALL, BUZZ, PULSE])("%s is dropped when its text changes after review", (h) => {
    const item = itemOf(h);
    item.system.description.value = item.system.description.value.replace("must attempt", "must each attempt");
    expect(parseSaveAbility(item)).not.toMatchObject({ family: "override" });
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
    name,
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
function abilityItem(hash) {
  // live shape: a prepared item carries `frequency.value` (the uses left, from `max`); the compendium source has none
  const src = itemOf(hash);
  return { id: "ab1", name: src.name, slug: null, type: "action", system: { ...src.system, ...(src.system.frequency ? { frequency: { ...src.system.frequency, value: src.system.frequency.max } } : {}) }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function setup(targets, hash) {
  const item = abilityItem(hash);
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
  globalThis.Roll = class { constructor(f) { this.f = f; rollCalls.push(f); } async evaluate() { this.total = rollQueue.shift() ?? 1; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }, combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((...a) => { if (process.env.DBG) process.stderr.write(a.join(" ") + "\n"); });
});
const run = (combat) => applyAgentDecision(combat, "npc", "npcAbility:ab1", "r");
const incs = (pc) => pc.actor.increaseCondition.mock.calls.map((c) => [c[0], c[1]?.value ?? null]);
const expiries = (flags, slug) => (flags.npcAbilityExpiry ?? []).filter((e) => e.conditionSlug === slug).map((e) => [e.targetId, e.expiresAtWorldTime]);
const cardText = () => globalThis.ChatMessage.create.mock.calls.map((c) => String(c[0]?.content ?? "")).join("\n");
const two = (outcome, hash) => setup([{ id: "pc1", outcome }, { id: "pc2", outcome }], hash);

async function use(hash, outcomes, rolls = []) {
  rollQueue = [...rolls];
  const t = setup(outcomes.map((outcome, n) => (typeof outcome === "string" ? { id: `pc${n + 1}`, outcome } : { id: `pc${n + 1}`, ...outcome })), hash);
  await run(t.combat);
  return t;
}

describe("one roll per affected creature, through the real executor (#2448)", () => {
  it("Torturous Buzz critical failure on two creatures: each rolls its own Confused duration, and the card says so", async () => {
    const { pcs, flags, combat } = await use(BUZZ, ["criticalFailure", "criticalFailure"], [2, 3]);
    expect(rollCalls).toEqual(["1d4", "1d4"]);
    expect(incs(pcs[0])).toEqual([["confused", null]]);
    expect(incs(pcs[1])).toEqual([["confused", null]]);
    expect(expiries(flags, "confused")).toEqual([["pc1", 1012], ["pc2", 1018]]);
    expect(cardText()).toContain("confused for 2 rounds");
    expect(cardText()).toContain("confused for 3 rounds");
    void combat;
  });
  it("a degree with no rolled duration rolls nothing: Buzz failure is Confused for 1 round (6 s)", async () => {
    const { pcs, flags } = await use(BUZZ, ["failure", "failure"], [4, 4]);
    expect(rollCalls).toEqual([]);
    expect(incs(pcs[0])).toEqual([["confused", null]]);
    expect(expiries(flags, "confused")).toEqual([["pc1", 1006], ["pc2", 1006]]);
  });
  it("Buzz: a creature that critically succeeds is unaffected and immune for 1 minute; one that succeeds is just unaffected", async () => {
    const { pcs, combat } = await use(BUZZ, ["criticalSuccess", "success"]);
    expect(rollCalls).toEqual([]);
    expect(incs(pcs[0])).toEqual([]);
    expect(incs(pcs[1])).toEqual([]);
    expect(getNpcAbilityImmunityUntil(combat, "ab1", "pc1")).toBe(1060);
    expect(getNpcAbilityImmunityUntil(combat, "ab1", "pc2") ?? 0).toBe(0);
  });
  it.each([[WIND], [SQUALL]])("Mesmerizing Melody %s: a failure and a critical failure each roll Fascinated 1d4 rounds; any success is immune for 24 hours", async (hash) => {
    const fail = await use(hash, ["failure", "criticalFailure"], [4, 1]);
    expect(rollCalls).toEqual(["1d4", "1d4"]);
    expect(expiries(fail.flags, "fascinated")).toEqual([["pc1", 1024], ["pc2", 1006]]);
    expect(getNpcAbilityImmunityUntil(fail.combat, "ab1", "pc1") ?? 0).toBe(0);
    rollCalls = [];
    const ok = await use(hash, ["success", "criticalSuccess"]);
    expect(rollCalls).toEqual([]);
    expect(incs(ok.pcs[0])).toEqual([["fascinated", null]]);
    expect(expiries(ok.flags, "fascinated")).toEqual([["pc1", 1006]]);
    expect(incs(ok.pcs[1])).toEqual([]);
    expect(getNpcAbilityImmunityUntil(ok.combat, "ab1", "pc1")).toBe(1000 + 86400);
    expect(getNpcAbilityImmunityUntil(ok.combat, "ab1", "pc2")).toBe(1000 + 86400);
  });
  it("Light Pulse: failure Dazzled and critical failure Blinded, each its own 1d4; a Moonflower in the area is left alone", async () => {
    const { pcs, flags } = await use(PULSE, ["failure", "criticalFailure", { outcome: "criticalFailure", name: "Moonflower" }], [3, 2, 4]); // the recharge 1d4 rolls first, then one duration per affected creature
    expect(rollCalls).toEqual(["1d4", "1d4", "1d4"]); // the Moonflower, filtered out, rolls nothing
    expect(incs(pcs[0])).toEqual([["dazzled", null]]);
    expect(incs(pcs[1])).toEqual([["blinded", null]]);
    expect(incs(pcs[2])).toEqual([]);
    expect(expiries(flags, "dazzled")).toEqual([["pc1", 1012]]);
    expect(expiries(flags, "blinded")).toEqual([["pc2", 1024]]);
  });
  it("a roll that throws or returns a non-number uses the maximum and says so, per creature", async () => {
    const { pcs, flags } = await use(BUZZ, ["criticalFailure", "criticalFailure"], [Number.NaN, 2]);
    expect(incs(pcs[0])).toEqual([["confused", null]]);
    expect(expiries(flags, "confused")).toEqual([["pc1", 1024], ["pc2", 1012]]);
    expect(cardText()).toContain("rolling 1d4 failed, used the maximum (4 rounds)");
  });
});
