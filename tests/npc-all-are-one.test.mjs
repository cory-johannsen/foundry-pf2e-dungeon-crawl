// #2266: the Warden of Oceans and Rivers' All Are One on the reviewed gated self table (`stacks`), through the REAL entry points the game uses:
// getPendingAgentTurn (the offer) -> applyAgentDecision (the execution), on the Warden's real pf2e 8.7.2 items and the real `Effect: All Are One`
// (tests/helpers/warden-fixture.mjs, read through tools/lib/pf2e-data-dir.mjs). Nothing here calls the executor or the candidate builder directly.
//
// OWNER-REVIEW points (also in the entry's reviewer note, the README and the code): (1) each use is its OWN effect with its own minute (the
// system's `count: true` model), not the spec's single refreshing stack; (2) the Bioluminescent Maelstrom aura (#2545, scripts/npc-aura-enter.mjs) reads the radius flag the system
// writes (the card says so); (3) the cap of 3 comes from "a maximum of an additional 30 feet" at 10 feet per use.
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { validateGatedTable, gatedEntryFor, setGatedTable } from "../scripts/npc-gated-self.mjs";
import { npcMeleeReachFeet } from "../scripts/combat-primitives.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { wardenSetup, aaoEffect, pending, turnState, WARDEN, AAO_EFFECT, AAO_EFFECT_UUID, MODULE_ID, preparedTentacleTraits, countedRollOptions, predicateHolds } from "./helpers/warden-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = load("data/npc-gated-self-abilities.json");
const SCHEMA = load("data/schema/npc-gated-self-abilities.schema.json");
const KEY = "gated-self|all-are-one";
const PIN = "00cdcc562b0e1c";

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-gated-self-abilities") ? RAW : { version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setGatedTable(null));
afterEach(() => { setGatedTable(null); vi.restoreAllMocks(); });

const PICK = { type: "npcSelf", slug: "all-are-one", targetId: null, rationale: "extend the influence" };
const gated = (p) => p.npcSelfVocabulary.filter((e) => e.family === "gatedSelf");
const created = (s) => s.actor.createEmbeddedDocuments.mock.calls.flatMap(([, sources]) => sources);
const decide = (s) => api.applyAgentDecision(s.combat, "warden", `npcSelf:${s.items.aao.id}`, "r");
const cards = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content).join("\n");
const reach = (s) => npcMeleeReachFeet(s.actor);
const SHAPES = [{ live: false }, { live: true }];

/** Starts the turn of round `round` (3 actions, no picks) and uses All Are One through the real path; returns the pending turn of that round. */
async function useIn(s, round) {
  s.combat.round = round;
  Object.assign(turnState(s.combat), { round, actionsRemaining: 3, maneuverPicks: [PICK] });
  const p = await pending(api, s);
  expect(gated(p), `round ${round}`).toHaveLength(1);
  await decide(s);
  turnState(s.combat).maneuverPicks = [];
  return p;
}

describe("the pins: the real items hash to the table's pin", () => {
  it("the Warden's All Are One hashes to the pin and matches exactly its own entry; a changed word matches none", () => {
    const s = wardenSetup();
    expect(descriptionHash(s.items.aao.system.description.value)).toBe(PIN);
    const table = validateGatedTable(RAW).entries;
    expect(gatedEntryFor(s.items.aao, table)?.key).toBe(KEY);
    const changed = { ...s.items.aao, system: { ...s.items.aao.system, description: { value: s.items.aao.system.description.value.replace("10 feet", "15 feet") } } };
    expect(gatedEntryFor(changed, table)).toBeNull();
  });
  it("the shipped entry carries the pack's cost, the effect's own id, no gate, a stack cap of 3 and validates (runtime validator and JSON schema)", () => {
    const s = wardenSetup();
    const { entries, problems } = validateGatedTable(RAW);
    expect(problems).toEqual([]);
    const entry = entries.find((e) => e.key === KEY);
    expect(entry).toMatchObject({ name: "All Are One", abilitySlug: "all-are-one", cost: s.items.aao.system.actions.value, gate: { kind: "none" }, effectUuid: AAO_EFFECT_UUID, heldBy: ["Warden of Oceans and Rivers"] });
    expect(entry.stacks.max).toBe(3);
    expect(entry.stacks.feetPerStack).toBe(10);
    expect(s.items.aao.system.frequency).toMatchObject({ max: 1, per: "turn" });
    expect(s.items.aao.system.rules).toEqual([]);
    expect(new Ajv({ allErrors: true, strict: false }).compile(SCHEMA)(RAW)).toBe(true);
  });
  it("the cap follows the text: 'increase by 10 feet ... to a maximum of an additional 30 feet' is 3 uses at 10 feet", () => {
    const text = wardenSetup().items.aao.system.description.value;
    expect(text).toMatch(/increase by 10 feet for 1 minute, to a maximum of an additional 30 feet/);
    const entry = validateGatedTable(RAW).entries.find((e) => e.key === KEY);
    expect(entry.stacks.max * entry.stacks.feetPerStack).toBe(30);
  });
});

describe("the pack effect: one instance per use, counted by the system", () => {
  it("is one RollOption count:true rule and one ActiveEffectLike +10 on the Maelstrom radius, 1 minute", () => {
    expect(AAO_EFFECT.system.rules).toEqual([
      { key: "RollOption", option: "all-are-one", count: true },
      { key: "ActiveEffectLike", mode: "add", path: "flags.system.bioluminescentMaelstrom.radius", value: 10 },
    ]);
    expect(AAO_EFFECT.system.duration).toMatchObject({ value: 1, unit: "minutes", expiry: "turn-start" });
  });
  it("count:true gives all-are-one:<n> for n live instances, never the bare option", () => {
    const fx = (n) => Array.from({ length: n }, (_, i) => aaoEffect(`e${i}`));
    expect([...countedRollOptions(fx(0))]).toEqual([]);
    expect([...countedRollOptions(fx(1))]).toEqual(["all-are-one:1"]);
    expect([...countedRollOptions(fx(3))]).toEqual(["all-are-one:3"]);
  });
});

describe("the Tentacle's REAL ItemAlteration predicates give the widened reach the AI reads (npcMeleeReachFeet over prepared traits)", () => {
  for (const shape of SHAPES) {
    it(`0, 1, 2 and 3 live instances give reach-30/40/50/60 and npcMeleeReachFeet 30/40/50/60 (${shape.live ? "live" : "compendium"} shape)`, () => {
      const out = [];
      for (const n of [0, 1, 2, 3]) {
        const s = wardenSetup({ ...shape, effects: Array.from({ length: n }, (_, i) => aaoEffect(`e${i}`)) });
        const traits = s.items.tentacle.system.traits.value;
        out.push([n, traits.filter((t) => /^reach-/.test(t)), reach(s)]);
        expect(traits).toEqual(expect.arrayContaining(["agile", "magical", "unarmed"]));
        if (shape.live) expect([...s.items.tentacle.traits].sort()).toEqual([...traits].sort());
      }
      expect(out).toEqual([[0, ["reach-30"], 30], [1, ["reach-40"], 40], [2, ["reach-50"], 50], [3, ["reach-60"], 60]]);
    });
  }
  it("only the Tentacle widens: the Horned Crown keeps its own traits at every count", () => {
    const s = wardenSetup({ effects: [aaoEffect("a"), aaoEffect("b")] });
    expect(s.items.crown.system.traits.value).toEqual(WARDEN.items.find((i) => i.name === "Horned Crown").system.traits.value);
  });
  it("the predicates are the pack's own (reach-60 needs a count of 3 or more; reach-30 the absence of the bare option)", () => {
    const rules = WARDEN.items.find((i) => i.name === "Tentacle").system.rules.filter((r) => r.key === "ItemAlteration");
    expect(rules.map((r) => r.value)).toEqual(["reach-60", "reach-50", "reach-40", "reach-30"]);
    expect(predicateHolds(rules[0].predicate, new Set(["item:slug:tentacle", "all-are-one:2"]))).toBe(false);
    expect(predicateHolds(rules[0].predicate, new Set(["item:slug:tentacle", "all-are-one:3"]))).toBe(true);
    expect(preparedTentacleTraits(WARDEN.items.find((i) => i.name === "Tentacle"), [aaoEffect("a")]).filter((t) => /^reach-/.test(t))).toEqual(["reach-40"]);
  });
});

describe("the real turn builder offers All Are One by its live stack count", () => {
  for (const shape of SHAPES) {
    const label = shape.live ? "live" : "compendium";
    for (const n of [0, 1, 2]) {
      it(`offers one 1-action gated self entry at ${n} live stacks (${label} shape)`, async () => {
        const s = wardenSetup({ ...shape, effects: Array.from({ length: n }, (_, i) => aaoEffect(`e${i}`)) });
        expect(gated(await pending(api, s))).toEqual([expect.objectContaining({ name: "All Are One", slug: "all-are-one", family: "gatedSelf", cost: 1, itemId: s.items.aao.id })]);
      });
    }
    it(`does not offer it at 3 live stacks (${label} shape)`, async () => {
      const s = wardenSetup({ ...shape, effects: [aaoEffect("a"), aaoEffect("b"), aaoEffect("c")] });
      expect(gated(await pending(api, s))).toEqual([]);
    });
  }
  it("counts a stack in every shape a live effect has: the module's own flag, sourceId, _stats.compendiumSource and flags.core.sourceId", async () => {
    for (const shape of ["flag", "sourceId", "compendiumSource", "coreSourceId"]) {
      const three = wardenSetup({ effects: [aaoEffect("a", shape), aaoEffect("b", shape), aaoEffect("c", shape)] });
      expect(gated(await pending(api, three)), shape).toEqual([]);
      const two = wardenSetup({ effects: [aaoEffect("a", shape), aaoEffect("b", shape)] });
      expect(gated(await pending(api, two)), shape).toHaveLength(1);
    }
  });
  it("mixed shapes count together (a module-made effect and a GM-dropped one)", async () => {
    const s = wardenSetup({ effects: [aaoEffect("a", "flag"), aaoEffect("b", "sourceId"), aaoEffect("c", "compendiumSource")] });
    expect(gated(await pending(api, s))).toEqual([]);
  });
  it("a same-named effect from another source does not count toward the cap", async () => {
    const s = wardenSetup({ effects: [aaoEffect("a", "foreign"), aaoEffect("b", "foreign"), aaoEffect("c", "foreign")] });
    expect(gated(await pending(api, s))).toHaveLength(1);
    const mixed = wardenSetup({ effects: [aaoEffect("a", "flag"), aaoEffect("b", "flag"), aaoEffect("c", "foreign")] });
    expect(gated(await pending(api, mixed))).toHaveLength(1);
  });
  it("is not offered with no action left, and a changed description disables it", async () => {
    expect(gated(await pending(api, wardenSetup({ actions: 0 })))).toEqual([]);
    const s = wardenSetup();
    s.items.aao.system.description.value += "<p>Also heals.</p>";
    expect(gated(await pending(api, s))).toEqual([]);
  });
  it("a spent live use counter (value 0) does not hide it: once per turn is the module's recharge flag (per: turn, as Wallow's per: round)", async () => {
    const s = wardenSetup({ live: true });
    s.items.aao.system.frequency.value = 0;
    expect(gated(await pending(api, s))).toHaveLength(1);
  });
});

describe("the real decision path executes All Are One", () => {
  for (const shape of SHAPES) {
    it(`creates the compendium effect with the gated flag (not agentSelfEffect), removes nothing, spends 1 action, posts the usage card (${shape.live ? "live" : "compendium"} shape)`, async () => {
      const s = wardenSetup({ ...shape, picks: [PICK] });
      await pending(api, s);
      await decide(s);
      const [effect, ...rest] = created(s);
      expect(rest).toEqual([]);
      expect(effect).toMatchObject({ name: AAO_EFFECT.name, system: { rules: AAO_EFFECT.system.rules, duration: AAO_EFFECT.system.duration } });
      expect(effect.flags[MODULE_ID].gatedSelfEffect).toBe("all-are-one");
      expect(effect.flags[MODULE_ID]).not.toHaveProperty("agentSelfEffect");
      expect(s.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
      expect(turnState(s.combat).actionsRemaining).toBe(2);
      expect(s.items.aao.toMessage).toHaveBeenCalledTimes(1);
    });
  }
  it("the card names the stack reached, the added reach and the added aura radius, and says the aura reads this radius", async () => {
    const s = wardenSetup({ picks: [PICK] });
    await pending(api, s);
    await decide(s);
    const card = cards();
    expect(card).toContain("stack 1 of 3");
    expect(card).toContain("+10 ft");
    expect(card).toMatch(/tentacle reach/i);
    expect(card).toMatch(/Bioluminescent Maelstrom radius/i);
    expect(card).toMatch(/aura reads this radius/i);
  });
  it("the card counts what is live: with two stacks already there, the third use reads stack 3 of 3, +30 ft", async () => {
    const s = wardenSetup({ picks: [PICK], effects: [aaoEffect("a"), aaoEffect("b")] });
    await pending(api, s);
    await decide(s);
    expect(cards()).toContain("stack 3 of 3");
    expect(cards()).toContain("+30 ft");
  });
  for (const shape of SHAPES) {
    it(`three uses over three turns add three separate effects and never remove one; the Tentacle reads 40, 50, 60 ft; the fourth is not offered (${shape.live ? "live" : "compendium"} shape)`, async () => {
      const s = wardenSetup(shape);
      expect(reach(s)).toBe(30);
      const reaches = [];
      for (const round of [1, 2, 3]) {
        await useIn(s, round);
        reaches.push([s.actor.itemTypes.effect.length, reach(s)]);
      }
      expect(reaches).toEqual([[1, 40], [2, 50], [3, 60]]);
      expect(created(s)).toHaveLength(3);
      expect(s.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
      s.combat.round = 4;
      Object.assign(turnState(s.combat), { round: 4, actionsRemaining: 3, maneuverPicks: [] });
      expect(gated(await pending(api, s))).toEqual([]);
      expect(reach(s)).toBe(60);
    });
  }
  it("a second use the same turn is refused by the module's recharge flag (not by the use counter), and it is offered again the next turn", async () => {
    for (const shape of SHAPES) {
      const s = wardenSetup({ ...shape, picks: [PICK] });
      await pending(api, s);
      await decide(s);
      expect(s.combat.getFlag(MODULE_ID, "abilityRecharge").warden["all-are-one"]).toEqual({ availableAtRound: 2 });
      turnState(s.combat).maneuverPicks = [];
      expect(gated(await pending(api, s)), "same turn").toEqual([]);
      expect(created(s)).toHaveLength(1);
      s.combat.round = 2;
      Object.assign(turnState(s.combat), { round: 2, actionsRemaining: 3 });
      expect(gated(await pending(api, s)), "next turn").toHaveLength(1);
    }
  });
  it("in the live shape the use counter is spent to 0 and the ability is still offered next turn (the counter is never restored)", async () => {
    const s = wardenSetup({ live: true, picks: [PICK] });
    await pending(api, s);
    await decide(s);
    expect(s.items.aao.system.frequency.value).toBe(0);
    s.combat.round = 2;
    Object.assign(turnState(s.combat), { round: 2, actionsRemaining: 3, maneuverPicks: [] });
    expect(gated(await pending(api, s))).toHaveLength(1);
  });
  it("a compendium effect that does not resolve spends nothing and creates nothing", async () => {
    const s = wardenSetup({ picks: [PICK] });
    globalThis.fromUuid = vi.fn(async () => null);
    await pending(api, s);
    await decide(s);
    expect(created(s)).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(s.combat.getFlag(MODULE_ID, "abilityRecharge")).toBeUndefined();
  });
  it("a failed creation says so, posts no stack count and adds no stack", async () => {
    const s = wardenSetup({ picks: [PICK] });
    s.actor.createEmbeddedDocuments.mockImplementation(async () => { throw new Error("refused"); });
    await pending(api, s);
    await decide(s);
    expect(s.actor.itemTypes.effect).toHaveLength(0);
    expect(cards()).not.toMatch(/stack \d of 3/);
  });
});

describe("the stack cap is re-checked at execution (a stack that appeared since the offer refuses; nothing is spent)", () => {
  it("a third effect arriving between the offer and the use is not exceeded", async () => {
    const s = wardenSetup({ picks: [PICK], effects: [aaoEffect("a"), aaoEffect("b")] });
    await pending(api, s);
    s.actor.itemTypes.effect.push(aaoEffect("c"));
    await decide(s);
    expect(created(s)).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
});
