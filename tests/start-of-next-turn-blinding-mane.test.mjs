import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { applyAgentDecision, getNpcAbilityImmunityUntil } from "../scripts/dungeon-combat.mjs";
import { maneuverRiderExpired } from "../scripts/combat-primitives.mjs";

// #2447: Blinding Mane (Grisantian Lion), through the real pf2e 8.7.2 item (tests/fixtures/npc-next-turn-start-slice.json)
// and the real #915 executor. Row content is exactly the owner-approved content (#2447 comment 7853219567).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-next-turn-start-slice.json", import.meta.url), "utf8")).entries;
const SHIPPED = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const { entries: TABLE, problems } = validateSaveOverridesTable(SHIPPED);
const MANE = "1f242daad880bb";
const itemOf = () => structuredClone(SLICE.find((e) => e.descriptionHash === MANE).item);
const conds = (d) => d.conditions.map((c) => [c.slug, c.value, c.durationSeconds]);
const APPROVED = "https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/2447#issuecomment-7853219567";

beforeEach(() => setSaveOverridesTable(TABLE));
afterEach(() => setSaveOverridesTable([]));

describe("the Blinding Mane row (#2447)", () => {
  it("validates, pins the real text and carries the owner approval", () => {
    expect(problems).toEqual([]);
    const e = TABLE.find((x) => x.descriptionHash === MANE);
    expect(e).toBeTruthy();
    expect(e.approvedBy).toBe(APPROVED);
    expect(descriptionHash(itemOf().system.description.value)).toBe(MANE);
    expect(e.fixture).toEqual({ name: "Blinding Mane", descriptionHash: MANE });
  });
  it("is offered automatically: 20-ft emanation, Fortitude DC 29, no immunity, three degrees as approved", () => {
    const d = parseSaveAbility(itemOf());
    expect(d).toMatchObject({ mode: "auto", family: "override", reportReasons: [], save: "fortitude", dc: 29 });
    expect(d.shape).toMatchObject({ areaType: "emanation", distanceFeet: 20 });
    expect(d.targetFilter ?? null).toBeNull();
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(conds(d.degrees.success)).toEqual([["blinded", null, "targetNextTurnStart"]]);
    expect(conds(d.degrees.failure)).toEqual([["blinded", null, 60]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["blinded", null, null]]);
    expect(d.frequency).toMatchObject({ max: 1, per: "day" });
    expect(d.affectsAllies).toBe(true); // "all creatures": allies in the 20 feet are in the area
  });
  it("is dropped when the text changes after review", () => {
    const item = itemOf();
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
function abilityItem() {
  // live shape: a prepared item carries `frequency.value` (the uses left, from `max`); the compendium source has none
  const src = itemOf();
  return { id: "ab1", name: src.name, slug: null, type: "action", system: { ...src.system, frequency: { ...src.system.frequency, value: src.system.frequency.max } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function setup(targets) {
  const item = abilityItem();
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


const degreeRun = async (outcome, turn = 0) => {
  const t = setup([{ id: "pc1", outcome }, { id: "pc2", outcome }]);
  t.combat.turn = turn;
  await run(t.combat);
  return t;
};

describe("Blinding Mane through the real executor", () => {
  it("success: Blinded, recorded to end as the target's next turn begins, and gone at that slot", async () => {
    const { pcs, flags, combat } = await degreeRun("success");
    expect(incs(pcs[0])).toEqual([["blinded", null]]);
    expect(incs(pcs[1])).toEqual([["blinded", null]]);
    const tracked = flags.npcAbilityExpiry.filter((e) => e.conditionSlug === "blinded");
    expect(tracked.map((e) => [e.targetId, e.expiry, e.expiresAtWorldTime])).toEqual([
      ["pc1", { untilRoundTurn: { round: 1, turn: 1 } }, null],
      ["pc2", { untilRoundTurn: { round: 1, turn: 2 } }, null],
    ]);
    expect(maneuverRiderExpired({ ...combat, round: 1, turn: 0 }, tracked[0].expiry)).toBe(false);
    expect(maneuverRiderExpired({ ...combat, round: 1, turn: 1 }, tracked[0].expiry)).toBe(true);
  });
  it("failure: Blinded for 1 minute of world time", async () => {
    const { pcs, flags } = await degreeRun("failure");
    expect(incs(pcs[0])).toEqual([["blinded", null]]);
    expect(flags.npcAbilityExpiry.filter((e) => e.conditionSlug === "blinded").map((e) => [e.targetId, e.expiresAtWorldTime])).toEqual([["pc1", 1060], ["pc2", 1060]]);
  });
  it("critical failure: Blinded permanently, no expiry recorded", async () => {
    const { pcs, flags } = await degreeRun("criticalFailure");
    expect(incs(pcs[0])).toEqual([["blinded", null]]);
    expect((flags.npcAbilityExpiry ?? []).filter((e) => e.conditionSlug === "blinded")).toEqual([]);
  });
  it("critical success: unaffected", async () => {
    const { pcs, flags } = await degreeRun("criticalSuccess");
    expect(incs(pcs[0])).toEqual([]);
    expect((flags.npcAbilityExpiry ?? []).filter((e) => e.conditionSlug === "blinded")).toEqual([]);
  });
});
