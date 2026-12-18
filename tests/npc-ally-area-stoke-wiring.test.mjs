import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { withForcedStrike } from "../scripts/combat-leaves-2.mjs";
import { validateAllyAreaTable, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #2835 wiring: the REAL vocabulary builder, executor and candidate chain. A Tormentor with two allies and a foe is offered Stoke the Fervent;
// choosing it puts the effect and the marker on all three; then the next decision of an affected ally on its last action without a Strike is
// narrowed to Strikes (and not earlier, not after a Strike, not for a creature the module does not drive).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const TORMENTOR = "14464a6d191561";

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 5; return this; }
    async toMessage() {}
  };
  const docs = {};
  for (const [id, e] of Object.entries(slice.effects)) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: e.name, system: { rules: e.rules, duration: e.duration },
      toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...e.duration } } }; },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

const stokeItem = () => ({ ...structuredClone(slice.entries.find((f) => f.descriptionHash === TORMENTOR).item), id: "st1", slug: null, uuid: "Actor.npc.Item.st1", getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
const claw = (owner) => makeStrike(makeWeapon({ id: `claw-${owner}`, slug: "claw" }));
function creature(id, gx, gy, { disposition = -1, agent = true, strike = true } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition, actions: strike ? [claw(id)] : [] });
  c.actor.flags = {};
  c.actor.system.details = { level: { value: 5 } };
  if (!agent) c.getFlag = () => undefined;
  return c;
}
/** What the effect creation leaves on the ally in a live world: the created data as an effect item in itemTypes.effect (an Array). */
const land = (c) => {
  const docs = c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, d]) => d);
  c.actor.itemTypes.effect.push(...docs.map((d, i) => ({ id: `fx${i}`, ...d })));
  return docs;
};

describe("Stoke the Fervent: offered, applied, and the forced Strike (#2835)", () => {
  it("is offered to the Tormentor with the user and both allies affected, applies the effect and marker to all three", async () => {
    const item = stokeItem();
    const npc = creature("npc", 1, 1);
    npc.actor.itemTypes.action = [item];
    npc.actor.items = [item];
    const a = creature("a", 3, 1);
    const b = creature("b", 4, 1);
    const foe = creature("foe", 9, 1, { disposition: 1 });
    const combat = makeCombat(npc, [a, b, foe], { picks: [], actionsRemaining: 3, width: 40 });
    combat.turns = [npc, a, b, foe];
    const offer = (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.slug === "stoke-the-fervent");
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 2 });
    expect(offer.affectedIds).toEqual(["npc", "a", "b"]);
    const r = await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "st1" });
    expect(r.performed).toBe(true);
    for (const c of [npc, a, b]) expect(land(c)[0].flags[MODULE_ID].forcedStrike).toEqual({ source: "Stoke the Fervent", sourceId: "st1" });
    expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  /** An affected ally acting with `actionsRemaining` left; `others` are the creatures around it. */
  const turnOf = async ({ actionsRemaining = 1, attackActionUsed = false, marked = true, agent = true, others = [], strike = true }) => {
    const me = creature("me", 2, 1, { agent, strike });
    if (marked) me.actor.itemTypes.effect.push({ id: "fx", name: "Effect: Stoke the Fervent", flags: { [MODULE_ID]: { agentSelfEffect: true, forcedStrike: { source: "Stoke the Fervent", sourceId: "st1" } } } });
    const combat = makeCombat(me, others, { picks: [], actionsRemaining, width: 40 });
    combat.turns = [me, ...others];
    if (attackActionUsed) combat.getFlag(MODULE_ID, "agentTurnState").attackActionUsed = true;
    return (await getPendingAgentTurn(combat)).candidates;
  };
  const foeAt = (id, gx) => creature(id, gx, 1, { disposition: 1, strike: false });
  const allyAt = (id, gx) => creature(id, gx, 1, { strike: false });

  it("on its last action without a Strike the creature is narrowed to Strikes against the enemy", async () => {
    const out = await turnOf({ others: [foeAt("foe", 3), allyAt("friend", 1)] });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((c) => c.type === "strike")).toBe(true);
    expect(out.map((c) => c.targetId)).toEqual(["foe"]);
  });
  it("is not narrowed with two actions left, after a Strike, or with no marker", async () => {
    for (const over of [{ actionsRemaining: 2 }, { attackActionUsed: true }, { marked: false }]) {
      const out = await turnOf({ ...over, others: [foeAt("foe", 8), allyAt("friend", 3)] });
      expect(out.some((c) => c.type !== "strike"), JSON.stringify(over)).toBe(true);
    }
  });
  it("with no enemy in reach it Strikes an adjacent ally", async () => {
    const out = await turnOf({ others: [foeAt("foe", 30), allyAt("friend", 3)] });
    expect(out.map((c) => c.type)).toEqual(["strike"]);
    expect(out[0].targetId).toBe("friend");
  });
  it("with nothing in reach at all it ends the turn", async () => {
    const out = await turnOf({ others: [foeAt("foe", 30)] });
    expect(out.map((c) => c.type)).toEqual(["endTurn"]);
  });
  it("a creature with no ready Strike is not forced (if able)", async () => {
    const out = await turnOf({ strike: false, others: [foeAt("foe", 3)] });
    expect(out.some((c) => c.type === "endTurn")).toBe(true);
  });

  describe("withForcedStrike, the wrapper the candidate chain calls", () => {
    const marked = (agent) => {
      const me = creature("me", 2, 1, { agent });
      me.actor.itemTypes.effect.push({ id: "fx", flags: { [MODULE_ID]: { forcedStrike: { source: "Stoke the Fervent", sourceId: "st1" } } } });
      return me;
    };
    const list = [{ id: "stride:x", type: "stride" }, { id: "strike:claw:foe", type: "strike", targetId: "foe" }, { id: "endTurn", type: "endTurn" }];
    const state = { actionsRemaining: 1, attackActionUsed: false, mapIncrement: 0 };
    const combat = { id: "c1", round: 1 };
    const ready = [{ slug: "claw", label: "claw", variantCount: 3, reachSquares: 1 }];
    it("narrows a creature the module drives, and leaves a player-controlled one alone", () => {
      expect(withForcedStrike(list, combat, marked(true), state, ready, []).map((c) => c.type)).toEqual(["strike"]);
      expect(withForcedStrike(list, combat, marked(false), state, ready, [])).toBe(list);
    });
    it("leaves an unmarked creature alone and reads the turn state it is given", () => {
      expect(withForcedStrike(list, combat, creature("me", 2, 1), state, ready, [])).toBe(list);
      expect(withForcedStrike(list, combat, marked(true), { ...state, actionsRemaining: 2 }, ready, [])).toBe(list);
      expect(withForcedStrike(list, combat, marked(true), { ...state, attackActionUsed: true }, ready, [])).toBe(list);
      expect(withForcedStrike(list, combat, marked(true), state, [], [])).toBe(list);
    });
    it("builds the ally Strikes nearest first from the ally list when no enemy Strike is offered", () => {
      const out = withForcedStrike([{ id: "endTurn", type: "endTurn" }], combat, marked(true), state, ready, [{ id: "far", name: "far", distanceSquares: 1 }, { id: "near", name: "near", distanceSquares: 0 }]);
      expect(out.map((c) => c.targetId)).toEqual(["near", "far"]);
    });
    it("never throws: an unreadable combatant returns the list", () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(withForcedStrike(list, combat, null, state, ready, [])).toBe(list);
    });
  });
});
