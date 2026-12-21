import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, setAllySingleTable, descriptorFromSingleEntry, allySingleEntryFor } from "../scripts/npc-ally-single-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #2725: a single-ally entry whose item is "once per round" (frequency { max: 1, per: "round" }) must be offered again next round. pf2e never
// restores a per-round counter, so the descriptor takes the module's one-round recharge from the item's own frequency (no per-entry flag to
// forget) and drops the counter. Items are the REAL pf2e 8.7.2 documents (tests/fixtures/npc-ally-single-slice.json); each runs through the real
// offer (getPendingAgentTurn) and the real single-ally executor (executeNpcSelfCandidate), in the compendium shape (frequency without a value) and
// the LIVE shape (a prepared item: frequency.value a Number, spent by item.update). The round advances as the module reads it: combat.round.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
const slugOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const isPerRound = (f) => f.item.system.frequency?.per === "round" && f.item.system.frequency.max === 1;
const PER_ROUND = slice.entries.filter(isPerRound);
const OFFER_FLOW = PER_ROUND.filter((f) => f.name !== "Raise Defenses"); // Raise Defenses (a troop, adjacency) has its own wiring test in dungeon-combat-raise-defenses.test.mjs
const SHAPES = [["plain", false], ["live", true]];

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = Number(this.formula) || 1; return this; } async toMessage() {} };
  const docs = {};
  for (const e of slice.effects) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${e.id}`] = {
      slug: slugOf(e.name), name: e.name, system: { rules: e.system.rules, duration: e.system.duration },
      toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(e.system.rules), duration: { ...e.system.duration } } }; },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllySingleTable(entries);
});
afterEach(() => setAllySingleTable(null));

function realItem(fixture, live) {
  const item = structuredClone(fixture.item);
  if (item.system.frequency) {
    if (live) item.system.frequency.value = item.system.frequency.max ?? 1;
    else delete item.system.frequency.value;
  }
  const full = {
    ...item, id: "ab1", slug: live ? slugOf(item.name) : null, uuid: "Actor.npc.Item.ab1", getOriginData: () => ({ rollOptions: [] }),
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; }),
  };
  return full;
}

function member(id, gx, gy, { disposition = -1 } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.system.traits.value = ["humanoid"];
  a.system.details = { level: { value: 1 }, languages: { value: ["common"] } };
  a.system.attributes.hp = { value: 10, max: 20, temp: 0 };
  a.attributes.immunities = [];
  a.conditions = [];
  a.flags = {};
  a.update = vi.fn(async () => {});
  a.setFlag = vi.fn(async (_m, key, value) => { a.flags[MODULE_ID] = { ...(a.flags[MODULE_ID] ?? {}), [key]: value }; });
  return c;
}

function setup(item) {
  const npc = member("npc", 1, 1);
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const ally = member("ally", 3, 1);
  if (item.name === "Artificer's Command") { // #1949: one construct of lower level than hers
    npc.actor.system.details = { level: { value: 11 }, languages: { value: ["common"] } };
    ally.actor.system.traits.value = ["construct"];
  }
  const combat = makeCombat(npc, [ally], { picks: [], actionsRemaining: 3, width: 24 });
  combat.turns = [npc, ally];
  combat.round = 1;
  return { npc, ally, combat };
}
const offered = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.filter((v) => v.family === "allyEffectSingle");
const run = (combat, npc, item, effect) => executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectSingle", itemId: item.id, targetId: "ally", ...(effect ? { effect } : {}) });
// the effect the first use created lasts a round (it expires live); the fixture's create now lands it on the ally, so drop it with the round
const nextRound = (combat) => { combat.round += 1; for (const c of combat.combatants) c.actor?.itemTypes?.effect && (c.actor.itemTypes.effect.length = 0); };

describe("the per-round entries of the single-ally table (real items)", () => {
  it("are the Commands and Words the issue lists", () => {
    expect(PER_ROUND.map((f) => f.name).sort()).toEqual([
      "Artificer's Command", "Bosun's Command", "Captain's Command", "Leader's Command", "Plunderer's Command", "Raise Defenses",
      "Word of Caution", "Word of Caution", "Word of Caution", "Word of Caution", "Word of Heroism", "Word of Heroism",
    ]);
    for (const f of PER_ROUND) expect(allySingleEntryFor(f.item, entries), f.name).toBeTruthy();
  });
});

describe.each(SHAPES)("a per-round entry is offered again next round (%s shape)", (_n, live) => {
  it.each(OFFER_FLOW.map((f) => [`${f.name} (${f.actors[0]})`, f]))("%s: used in round 1, blocked for the rest of round 1, offered again in round 2", async (_label, fixture) => {
    const item = realItem(fixture, live);
    const s = setup(item);
    const first = await offered(s.combat);
    expect(first.length).toBeGreaterThan(0);
    const result = await run(s.combat, s.npc, item, first[0].effect);
    expect(result.performed).toBe(true);
    expect(await offered(s.combat)).toEqual([]); // the recharge flag blocks a second use in the same round
    nextRound(s.combat);
    expect((await offered(s.combat)).map((v) => [v.targetId, v.effect])).toContainEqual([first[0].targetId, first[0].effect]);
  });
});

describe("what a per-round descriptor carries", () => {
  it.each(PER_ROUND.map((f) => [f.name, f]))("%s: the one-round recharge and no counter", (_n, fixture) => {
    const entry = allySingleEntryFor(fixture.item, entries);
    for (const live of [false, true]) {
      const d = descriptorFromSingleEntry(entry, realItem(fixture, live));
      expect(d).toMatchObject({ frequency: null, rechargeFormula: "1" });
    }
  });
  it("an entry that is not per-round gets no recharge: Words of Encouragement, Sting of the Lash, Medic!, Damned Restoration, Inspiring Display", () => {
    for (const name of ["Words of Encouragement", "Sting of the Lash", "Medic!", "Damned Restoration", "Inspiring Display"]) {
      const f = slice.entries.find((x) => x.name === name);
      const d = descriptorFromSingleEntry(allySingleEntryFor(f.item, entries), realItem(f, false));
      expect(d.rechargeFormula, name).toBeNull();
    }
  });
  it("the oncePerRound flag (Spotlight) still gives the recharge when no item frequency is at hand", () => {
    const spotlight = entries.find((e) => e.oncePerRound === true);
    expect(spotlight.name).toBe("Spotlight");
    expect(descriptorFromSingleEntry(spotlight, null)).toMatchObject({ frequency: null, rechargeFormula: "1" });
  });
  it("a per-round frequency with max above 1 is not a once-per-round ability and keeps its counter", () => {
    const f = OFFER_FLOW[0];
    const item = realItem(f, true);
    item.system.frequency = { max: 2, per: "round", value: 2 };
    expect(descriptorFromSingleEntry(allySingleEntryFor(f.item, entries), item)).toMatchObject({ frequency: { max: 2, per: "round", value: 2 }, rechargeFormula: null });
  });
});
