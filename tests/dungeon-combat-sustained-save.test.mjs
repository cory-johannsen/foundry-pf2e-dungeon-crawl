import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn, sweepSustainedEffects, clearSustainingForCombat, handleAttackEndsCompulsion, runSustainedTurnStart, markSustainedSourceMoved } from "../scripts/dungeon-combat.mjs";
import { readSustaining } from "../scripts/sustained-effects.mjs";
import { flagActor } from "./helpers/flag-actor.mjs";

// #1102: sustainable save abilities end to end through the real
// getPendingAgentTurn / applyAgentDecision path (harness from
// dungeon-combat-npc-save-outcomes.test.mjs), with the real ability texts.

const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const realItem = (actor, name, id = "ab1") => {
  const e = entries.find((x) => x.actor === actor && x.name === name);
  return {
    id, name, slug: null, type: "action", uuid: `Actor.src.Item.${id}`, img: "icons/x.webp",
    system: { ...e.item.system, actionType: { value: "action" } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
};

/** An actor `items` collection: iterable, with `contents` and `get`. */
const itemList = (arr, byId = {}) => Object.assign([...arr], { contents: arr, get: (id) => byId[id] ?? null });

function makeCombatant({ id, gx, gy, disposition, outcome = "failure", items = [], traits = [], agent = true }) {
  const flags = agent ? { agentControlled: true } : {};
  const conditions = [];
  const flagged = flagActor();
  const actor = {
    ...flagged,
    type: "npc",
    level: 1,
    conditions,
    items: itemList(items),
    itemTypes: { weapon: [], action: items, feat: [], effect: [] },
    skills: {},
    attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async (slug, { value } = {}) => {
      const existing = conditions.find((c) => c.slug === slug);
      if (existing) existing.value = (existing.value ?? 0) + (value ?? 0);
      else conditions.push({ slug, value: value ?? null });
    }),
    decreaseCondition: vi.fn(async (slug) => {
      const i = conditions.findIndex((c) => c.slug === slug);
      if (i >= 0) conditions.splice(i, 1);
    }),
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => ({ ...d, id: `eff${i}` }))),
    uuid: `Actor.${id}`,
    signature: `sig-${id}`,
    traits: new Set(traits),
    isImmuneTo: vi.fn(() => false),
    saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) }, reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  return {
    id, name: id, tokenId: `tok-${id}`, isDefeated: false,
    token: { id: `tok-${id}`, x: gx * G, y: gy * G, disposition, width: 1, height: 1, update: vi.fn(), move: vi.fn() },
    getFlag: (_m, k) => flags[k], actor,
  };
}

const slugOf = (item) => item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const turnState = (item, round, actionsRemaining, counter) => ({
  combatantId: "src", round, turn: 0, actionsRemaining, mapIncrement: 0, counter,
  // An area ability is picked with no target; a single-target one names it.
  maneuverPicks: [{ type: "npcAbility", slug: slugOf(item), targetId: item.name === "Mark Target" ? "pc1" : null, rationale: "r" }],
});

function setup({ item, outcomes = { pc1: "failure" }, pcTraits = {} } = {}) {
  const npc = makeCombatant({ id: "src", gx: 0, gy: 0, disposition: -1, items: [item] });
  const pcs = Object.entries(outcomes).map(([id, outcome], i) => makeCombatant({ id, gx: 1, gy: i, disposition: 1, outcome, traits: pcTraits[id] ?? [] }));
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: turnState(item, 1, 3, 1),
  };
  const combatants = [npc, ...pcs];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: npc, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, regions: [], createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => ({ id: `t${i}`, ...d }))), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  return { npc, pcs, combat, flags };
}

const abilityCandidate = (pending) => pending.candidates.find((c) => c.type === "npcAbility");

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: { incapacitation: "x", mental: "x" } } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    users: { activeGM: { isSelf: true }, filter: () => [] },
    combats: { has: () => false, contents: [] },
    messages: { contents: [] },
    time: { worldTime: 1000 },
    scenes: { viewed: { id: "s" } },
    packs: new Map(),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const expiries = (flags) => flags.npcAbilityExpiry ?? [];

describe("Haunting Melody (#1102)", () => {
  it("fascinates failed targets until the end of the nosoi's next turn, spares psychopomps, records the use", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "failure", pc2: "criticalFailure", pc3: "failure" }, pcTraits: { pc3: ["psychopomp", "undead"] } });
    const pending = await getPendingAgentTurn(s.combat);
    const candidate = abilityCandidate(pending);
    expect(candidate).toBeTruthy();
    expect(candidate.affectedIds).toEqual(expect.arrayContaining(["pc1", "pc2"]));
    expect(candidate.affectedIds).not.toContain("pc3");
    await applyAgentDecision(s.combat, "src", candidate.id, "r");
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeTruthy();
    expect(s.pcs[1].actor.getCondition("fascinated")).toBeTruthy();
    expect(s.pcs[2].actor.getCondition("fascinated")).toBeNull();
    // Each carries an expiry tagged for the source, ending right after the source's next turn.
    const tagged = expiries(s.flags).filter((e) => e.sustain?.sourceId === "src");
    expect(tagged.map((e) => e.targetId).sort()).toEqual(["pc1", "pc2"]);
    expect(tagged[0].expiry.untilRoundTurn).toEqual({ round: 2, turn: 1 });
    const entry = readSustaining(s.npc.actor)["haunting-melody"];
    expect(entry.targets).toEqual([
      { id: "pc1", outcome: "failure" },
      { id: "pc2", outcome: "criticalFailure", compelled: true },
    ]);
    expect(entry.until).toEqual({ round: 2, turn: 1 });
  });

  it("a creature that succeeds is temporarily immune for 24 hours and is not recorded", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "success" } });
    const candidate = abilityCandidate(await getPendingAgentTurn(s.combat));
    await applyAgentDecision(s.combat, "src", candidate.id, "r");
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeNull();
    expect(s.flags.npcAbilityImmunity.ab1.pc1).toBe(1000 + 86400);
    expect(readSustaining(s.npc.actor)).toEqual({});
  });

  it("a mindless undead is affected despite its mental immunity", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "failure" }, pcTraits: { pc1: ["undead", "mindless"] } });
    s.pcs[0].actor.attributes.immunities = [{ type: "mental" }];
    s.pcs[0].actor.isImmuneTo = vi.fn(() => true);
    const candidate = abilityCandidate(await getPendingAgentTurn(s.combat));
    expect(candidate.affectedIds).toContain("pc1");
    await applyAgentDecision(s.combat, "src", candidate.id, "r");
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeTruthy();
  });

  it("offers Sustain next turn; sustaining refreshes the expiry and not sustaining lets the effect lapse", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "failure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    // Next round, the source's turn again.
    s.combat.round = 2;
    s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], 2, 3, 2);
    const pending = await getPendingAgentTurn(s.combat);
    const sustain = pending.candidates.find((c) => c.type === "sustain");
    expect(sustain).toMatchObject({ id: "sustain:haunting-melody", cost: 1, affectedCount: 1 });
    await applyAgentDecision(s.combat, "src", sustain.id, "r");
    const tagged = expiries(s.flags).filter((e) => e.sustain?.sourceId === "src");
    expect(tagged).toHaveLength(1);
    expect(tagged[0].expiry.untilRoundTurn).toEqual({ round: 3, turn: 1 });
    expect(readSustaining(s.npc.actor)["haunting-melody"]).toMatchObject({ roundsSustained: 1, until: { round: 3, turn: 1 } });

    // Not sustained: at the source's turn end the record lapses.
    s.combat.round = 3;
    s.combat.turn = 1;
    await sweepSustainedEffects(s.combat);
    expect(readSustaining(s.npc.actor)).toEqual({});
  });

  it("the source dying removes its effects at once", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "failure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    s.npc.isDefeated = true;
    await sweepSustainedEffects(s.combat);
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeNull();
    expect(expiries(s.flags)).toEqual([]);
    expect(readSustaining(s.npc.actor)).toEqual({});
  });

  it("an attack on a compelled creature ends the compulsion and the fascination", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "criticalFailure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    globalThis.game.combats.contents = [s.combat];
    s.combat.scene = { ...s.combat.scene };
    // isModuleCombat needs the dungeon slot flag the harness sets.
    await handleAttackEndsCompulsion({ flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-pc1" } } } }, speaker: { scene: "s" } });
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeNull();
    expect(readSustaining(s.npc.actor)).toEqual({});
    expect(expiries(s.flags)).toEqual([]);
  });

  it("#3297: the same attack removes the victim's Fascinated exactly once and also frees a Fascinated ally (the unmatched attacker counts on the signal alone)", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "criticalFailure", pc2: "criticalFailure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    globalThis.game.combats.contents = [s.combat];
    s.pcs[0].actor.decreaseCondition.mockClear();
    s.pcs[1].actor.decreaseCondition.mockClear();
    await handleAttackEndsCompulsion({ flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-pc1" } } } }, speaker: { scene: "s" } });
    const fascinatedCalls = (a) => a.decreaseCondition.mock.calls.filter(([slug]) => slug === "fascinated").length;
    expect(fascinatedCalls(s.pcs[0].actor)).toBe(1);
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeNull();
    expect(s.pcs[1].actor.getCondition("fascinated")).toBeNull(); // an ally of the attacked creature (#3297)
  });

  it("combat end clears the record", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "failure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    await clearSustainingForCombat(s.combat);
    expect(readSustaining(s.npc.actor)).toEqual({});
  });
});

describe("Soul Scream (#1102)", () => {
  it("critical success is unaffected + 24 h immune, success is a 1-round Stupefied 1, failure Stupefied 1, critical failure Stupefied 2", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "criticalSuccess", pc2: "success", pc3: "failure", pc4: "criticalFailure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    const [a, b, c, d] = s.pcs.map((p) => p.actor.getCondition("stupefied")?.value ?? null);
    expect([a, b, c, d]).toEqual([null, 1, 1, 2]);
    expect(s.flags.npcAbilityImmunity.ab1.pc1).toBe(1000 + 86400);
    const entry = readSustaining(s.npc.actor)["soul-scream"];
    expect(entry.targets.map((t) => t.id)).toEqual(["pc2", "pc3", "pc4"]);
    expect(entry.maxRounds).toBe(6);
    expect(entry.targets[2].values).toEqual({ stupefied: 2 });
  });

  it("a second failure raises that creature's value (+1), a critical failure +2, capped at 4; another creature is unaffected", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "failure", pc2: "failure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    // A second use (another irnakurse's, or after a rest of the frequency) escalates only pc1.
    s.pcs[0].actor.saves.will.roll = vi.fn(async () => ({ degreeOfSuccess: 0 }));
    s.pcs[1].actor.saves.will.roll = vi.fn(async () => ({ degreeOfSuccess: 2 }));
    s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], 1, 3, 5);
    s.npc.actor.itemTypes.action[0].system.frequency = { max: 2, per: "day", value: 2 };
    globalThis.game.time.worldTime = 5000;
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    expect(s.pcs[0].actor.getCondition("stupefied").value).toBe(3);
    expect(s.pcs[1].actor.getCondition("stupefied").value).toBe(1);
    const entry = readSustaining(s.npc.actor)["soul-scream"];
    expect(entry.targets.find((t) => t.id === "pc1").values).toEqual({ stupefied: 3 });
  });

  it("an aberration is not affected", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "failure", pc2: "failure" }, pcTraits: { pc2: ["aberration"] } });
    const candidate = abilityCandidate(await getPendingAgentTurn(s.combat));
    expect(candidate.affectedIds).toEqual(["pc1"]);
  });

  it("Sustain repeats the effect with no new save, keeps the escalated value, and stops being offered after 6 rounds", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "criticalFailure", pc2: "success" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    const rolls = () => s.pcs.reduce((n, p) => n + p.actor.saves.will.roll.mock.calls.length, 0);
    const before = rolls();
    for (let round = 2; round <= 8; round += 1) {
      s.combat.round = round;
      s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], round, 3, round);
      const pending = await getPendingAgentTurn(s.combat);
      const sustain = pending.candidates.find((c) => c.type === "sustain");
      if (round === 8) {
        expect(sustain).toBeUndefined();
        break;
      }
      expect(sustain).toBeTruthy();
      await applyAgentDecision(s.combat, "src", sustain.id, "r");
    }
    expect(rolls()).toBe(before);
    expect(s.pcs[0].actor.getCondition("stupefied").value).toBe(2);
    expect(readSustaining(s.npc.actor)["soul-scream"].roundsSustained).toBe(6);
  });

  // #1627 (ruling 2026-12-04): a Sustain makes no save, so it is not a "further
  // failed save" and never escalates Stupefied. These pin that.
  const useAgain = async (s, outcomes) => {
    // A second use (another irnakurse's, or a fresh use) is a fresh save outcome.
    s.pcs.forEach((p, i) => { p.actor.saves.will.roll = vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcomes[i]) })); });
    s.npc.actor.itemTypes.action[0].system.frequency = { max: 9, per: "day", value: 9 };
    s.combat.round = 1;
    s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], 1, 3, 20);
    globalThis.game.time.worldTime += 5000;
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
  };
  const sustainOnce = async (s, round) => {
    s.combat.round = round;
    s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], round, 3, 40 + round);
    const sustain = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "sustain");
    expect(sustain).toBeTruthy();
    await applyAgentDecision(s.combat, "src", sustain.id, "r");
  };
  const stupefied = (s, i) => s.pcs[i].actor.getCondition("stupefied")?.value ?? null;

  it("Sustain leaves a target escalated to Stupefied 3 at 3", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "failure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    await useAgain(s, ["criticalFailure"]);
    expect(stupefied(s, 0)).toBe(3);
    await sustainOnce(s, 2);
    expect(stupefied(s, 0)).toBe(3);
  });

  it("Sustain leaves a critical-failure target (Stupefied 2) at 2", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "criticalFailure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    await sustainOnce(s, 2);
    expect(stupefied(s, 0)).toBe(2);
  });

  it("Sustain renews a success target's 1-round Stupefied 1 without raising it", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "success" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    expect(stupefied(s, 0)).toBe(1);
    await sustainOnce(s, 2);
    expect(stupefied(s, 0)).toBe(1);
  });

  it("Sustain performs no save and raises no target over consecutive Sustains up to the cap", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "failure", pc2: "criticalFailure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    const rolls = () => s.pcs.reduce((n, p) => n + p.actor.saves.will.roll.mock.calls.length, 0);
    const before = rolls();
    const start = [stupefied(s, 0), stupefied(s, 1)];
    for (let round = 2; round <= 7; round += 1) {
      await sustainOnce(s, round);
      expect([stupefied(s, 0), stupefied(s, 1)]).toEqual(start);
    }
    expect(rolls()).toBe(before);
  });

  it("a new failed save after a Sustain still escalates by 1 (critical failure by 2), capped at 4", async () => {
    const s = setup({ item: realItem("Irnakurse", "Soul Scream"), outcomes: { pc1: "criticalFailure", pc2: "failure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    await sustainOnce(s, 2);
    expect([stupefied(s, 0), stupefied(s, 1)]).toEqual([2, 1]);
    await useAgain(s, ["failure", "criticalFailure"]);
    expect([stupefied(s, 0), stupefied(s, 1)]).toEqual([3, 3]);
    await useAgain(s, ["criticalFailure", "criticalFailure"]);
    expect([stupefied(s, 0), stupefied(s, 1)]).toEqual([4, 4]);
  });
});

describe("Hypnosis (#1102)", () => {
  it("fascinates, and a critical failure also drops what the creature holds; a compelled creature that the naga outpaces is released", async () => {
    const s = setup({ item: realItem("Lunar Naga", "Hypnosis"), outcomes: { pc1: "criticalFailure" } });
    const held = { system: { equipped: { carryType: "held", handsHeld: 1 } }, update: vi.fn(async () => {}) };
    s.pcs[0].actor.items = itemList([held]);
    const candidate = abilityCandidate(await getPendingAgentTurn(s.combat));
    await applyAgentDecision(s.combat, "src", candidate.id, "r");
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeTruthy();
    expect(held.update).toHaveBeenCalledWith({ "system.equipped.carryType": "dropped", "system.equipped.handsHeld": 0 });
    expect(readSustaining(s.npc.actor).hypnosis.actionName).toBe("Sustain a Spell");
    expect(readSustaining(s.npc.actor).hypnosis.sourceMoved).toBe(false);
    expect(readSustaining(s.npc.actor).hypnosis).not.toHaveProperty("sourcePos");
  });
});

describe("Mark Target (#1102)", () => {
  const prepare = (outcome) => {
    const s = setup({ item: realItem("Venator", "Mark Target"), outcomes: { pc1: outcome } });
    const effect = { id: "mark1", name: "Effect: Venator's Mark", system: { rules: [{ key: "FlatModifier" }] }, update: vi.fn(async () => {}) };
    s.pcs[0].actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => ({ ...d, id: "mark1" })));
    s.pcs[0].actor.items = itemList([effect], { mark1: effect });
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ _id: "x", name: "Effect: Venator's Mark", type: "effect", system: { rules: [] }, flags: {} }) }));
    return { ...s, effect };
  };

  it("a failed save grants the mark effect (flagged with the source) and records it with no turn-end lapse", async () => {
    const s = prepare("failure");
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    const [created] = s.pcs[0].actor.createEmbeddedDocuments.mock.calls[0][1];
    expect(created.name).toBe("Effect: Venator's Mark");
    expect(created.flags[MODULE].sustained).toMatchObject({ sustainable: true, sourceTokenId: "tok-src", abilitySlug: "mark-target" });
    const entry = readSustaining(s.npc.actor)["mark-target"];
    expect(entry.until).toBeNull();
    expect(entry.targets).toEqual([{ id: "pc1", outcome: "failure", effectId: "mark1" }]);
    // Survives any number of turn changes, even the source dying.
    s.combat.round = 40;
    s.npc.isDefeated = true;
    await sweepSustainedEffects(s.combat);
    expect(readSustaining(s.npc.actor)["mark-target"]).toBeTruthy();
  });

  it("a successful save marks nothing", async () => {
    const s = prepare("success");
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    expect(s.pcs[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(readSustaining(s.npc.actor)).toEqual({});
  });

  it("Sustain designates the nearest trusted allies and extends the mark's penalties to them", async () => {
    const s = prepare("failure");
    const ally = makeCombatant({ id: "orc", gx: 0, gy: 1, disposition: -1 });
    s.combat.combatants.push(ally);
    s.combat.turns.push(ally);
    globalThis.canvas = { ...globalThis.canvas, walls: { checkCollision: () => false } };
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], 1, 2, 3);
    const sustain = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "sustain");
    expect(sustain).toBeTruthy();
    await applyAgentDecision(s.combat, "src", sustain.id, "r");
    expect(readSustaining(s.npc.actor)["mark-target"].trustedAllies).toEqual(["tok-orc"]);
    const update = s.effect.update.mock.calls[0][0];
    expect(update["system.rules"].some((r) => JSON.stringify(r).includes("target:signature:sig-orc"))).toBe(true);
    expect(update[`flags.${MODULE}.trustedAllies`]).toEqual(["tok-orc"]);
  });

  it("Dismiss is offered only when no marked enemy is still a threat, and removes the mark", async () => {
    const s = prepare("failure");
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    s.flags.agentTurnState = turnState(s.npc.actor.itemTypes.action[0], 1, 2, 3);
    expect((await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "dismissMark")).toBeUndefined();
    s.pcs[0].isDefeated = true;
    s.pcs[0].actor.deleteEmbeddedDocuments = vi.fn(async () => {});
    const dismiss = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "dismissMark");
    expect(dismiss).toMatchObject({ id: "dismiss:mark-target", cost: 1 });
    await applyAgentDecision(s.combat, "src", dismiss.id, "r");
    expect(s.pcs[0].actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["mark1"]);
    expect(readSustaining(s.npc.actor)).toEqual({});
  });
});

describe("regression: abilities without sustain are unchanged", () => {
  it("records nothing for an ordinary save ability", async () => {
    const item = realItem("Gnome Bard", "Do a Jig!");
    const s = setup({ item, outcomes: { pc1: "failure" } });
    const candidate = abilityCandidate(await getPendingAgentTurn(s.combat));
    if (candidate) await applyAgentDecision(s.combat, "src", candidate.id, "r");
    expect(readSustaining(s.npc.actor)).toEqual({});
  });
});

describe("compelled movement end to end (#1102)", () => {
  const compel = async (slug, outcome, itemName, actorName) => {
    const s = setup({ item: realItem(actorName, itemName), outcomes: { pc1: outcome } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    // Now pc1's turn: it is far from the source.
    s.pcs[0].token.x = 5 * G;
    s.combat.combatant = s.pcs[0];
    s.combat.turn = 1;
    s.flags.agentTurnState = { combatantId: "pc1", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null, counter: 9 };
    return s;
  };

  it("a critical-failure Haunting Melody victim's candidates are only moving toward the nosoi (or ending the turn); a plain failure is not narrowed", async () => {
    const crit = await compel("haunting-melody", "criticalFailure", "Haunting Melody", "Nosoi");
    const ids = (await getPendingAgentTurn(crit.combat)).candidates.map((c) => c.id);
    expect(ids).toEqual(["stride:approach:src", "endTurn"]);
    expect((await getPendingAgentTurn(crit.combat)).candidates[0].summary).toContain("Compelled by Haunting Melody");
    const plain = await compel("haunting-melody", "failure", "Haunting Melody", "Nosoi");
    expect((await getPendingAgentTurn(plain.combat)).candidates[0].summary).not.toContain("Compelled");
  });

  it("adjacent to the nosoi the compelled creature stays still: only ending the turn", async () => {
    const s = await compel("haunting-melody", "criticalFailure", "Haunting Melody", "Nosoi");
    s.pcs[0].token.x = 1 * G;
    expect((await getPendingAgentTurn(s.combat)).candidates.map((c) => c.id)).toEqual(["endTurn"]);
  });

  it("with no approach path (the nosoi isn't a reachable opponent) it takes no action and the GM is told", async () => {
    const s = await compel("haunting-melody", "criticalFailure", "Haunting Melody", "Nosoi");
    s.npc.isDefeated = true; // no longer an opponent to approach
    const ids = (await getPendingAgentTurn(s.combat)).candidates.map((c) => c.id);
    expect(ids).toEqual(["endTurn"]);
  });

  it("Hypnosis only compels once the naga has moved, and ends for a creature out of range at its turn", async () => {
    const s = await compel("hypnosis", "failure", "Hypnosis", "Lunar Naga");
    // The naga has not moved: no narrowing.
    expect((await getPendingAgentTurn(s.combat)).candidates[0].summary).not.toContain("Compelled");
    // The naga moves away (the move handler marks the record): the compulsion binds.
    s.npc.token.x = 20 * G;
    expect(await markSustainedSourceMoved(s.npc.token, { x: 20 * G }, { isActiveGm: () => true, combat: () => s.combat, previousPosition: () => ({ x: 0, y: 0 }) })).toBe(1);
    s.pcs[0].token.x = 1 * G;
    s.flags.agentTurnState = { ...s.flags.agentTurnState, counter: 10 };
    const narrowed = (await getPendingAgentTurn(s.combat)).candidates;
    expect(narrowed.map((c) => c.id)).toEqual(["stride:approach:src", "endTurn"]);
    expect(narrowed[0].summary).toContain("Compelled by Hypnosis");
    // Too far to end its turn within 30 feet: the effect ends for it.
    s.pcs[0].token.x = 0;
    s.npc.token.x = 60 * G;
    await runSustainedTurnStart(s.combat);
    expect(s.pcs[0].actor.getCondition("fascinated")).toBeNull();
    expect(readSustaining(s.npc.actor)).toEqual({});
  });
});

describe("narrowing precedence (#1102 vs #987)", () => {
  it("a creature both compelled and restricted keeps the #987 escape-save narrowing", async () => {
    const s = setup({ item: realItem("Nosoi", "Haunting Melody"), outcomes: { pc1: "criticalFailure" } });
    await applyAgentDecision(s.combat, "src", abilityCandidate(await getPendingAgentTurn(s.combat)).id, "r");
    s.pcs[0].token.x = 5 * G;
    s.combat.combatant = s.pcs[0];
    s.combat.turn = 1;
    s.pcs[0].actor.itemTypes.effect = [{ id: "m1", flags: { [MODULE]: { saveOutcome: { kind: "restrictActions", save: "will", dc: 20, abilityName: "Drown", restricts: ["action"] } } } }];
    s.flags.agentTurnState = { combatantId: "pc1", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null, counter: 9 };
    expect((await getPendingAgentTurn(s.combat)).candidates.map((c) => c.id)).toEqual(["saveOutcomeEscape", "endTurn"]);
  });
});
