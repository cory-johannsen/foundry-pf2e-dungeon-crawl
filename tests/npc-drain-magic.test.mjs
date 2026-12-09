import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { describeStrikePlus } from "../scripts/npc-strike-shapes.mjs";
import { setSpellRiderTable } from "../scripts/npc-spell-riders.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #1047: Drain Magic (vanyver): after a successful jaws Strike, Dispel Magic on the same
// target; a counteract grants temp HP equal to double the counteracted rank.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
const table = JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"));
const real = fixture.entries.find((e) => e.actor === "vanyver").item;

const buff = (name, rank) => ({
  id: name,
  name,
  system: { rank: { value: rank }, context: { origin: { actor: "Actor.party1", spellcasting: { id: "sc1" } } } },
  remainingDuration: { remaining: 60 },
  origin: { system: { attributes: { spellDC: { value: 30 } } } },
  delete: vi.fn(async () => {}),
});

function board({ limb = "jaws", outcomes = ["success"], effects = [buff("Haste", 3), buff("Bless", 1)], temp = 0, innate = true, tempOnTarget = false } = {}) {
  const bite = strike(limb, { outcomes });
  const item = ability({ name: "Drain Magic", description: real.system.description.value, cost: 1 });
  const pc = opponent("pc", 2, 1);
  pc.actor.itemTypes = { effect: effects, condition: [] };
  const { npc, combat } = setup({ item, strikes: [bite], opponents: [pc], picks: [{ type: "npcStrike", slug: "drain-magic", targetId: "pc" }] });
  const dispel = { id: "sp1", slug: "dispel-magic", rank: 6, system: { location: { heightenedLevel: 6 }, level: { value: 2 } } };
  const entry = { id: "e1", system: { prepared: { value: "innate" } }, spells: { contents: [dispel] }, statistic: { dc: { value: 34 }, check: { mod: 26 } }, cast: vi.fn(async () => {}) };
  npc.actor.spellcasting = { contents: innate ? [entry] : [] };
  npc.actor.system.attributes.hp = { value: 100, max: 100, temp };
  npc.actor.update = vi.fn(async (changes) => {
    if ("system.attributes.hp.temp" in changes) npc.actor.system.attributes.hp.temp = changes["system.attributes.hp.temp"];
  });
  return { npc, combat, pc, entry, bite };
}

const biteThenOffer = async (w, id = "strike:jaws:pc") => {
  await applyAgentDecision(w.combat, "npc", id, "r");
  return (await getPendingAgentTurn(w.combat)).npcStrikeVocabulary ?? [];
};

beforeEach(() => {
  installStrikeGlobals();
  setSpellRiderTable(table.entries);
});

describe("Drain Magic: gating", () => {
  it("is offered after a successful jaws Strike, on the struck target", async () => {
    const w = board();
    const vocab = await biteThenOffer(w);
    expect(vocab).toEqual([expect.objectContaining({ shape: "lastActionDispel", slug: "drain-magic", targetId: "pc", targetIds: ["pc"], cost: 1 })]);
  });
  it("is not offered at the start of the turn, after a miss or after a non-jaws Strike", async () => {
    expect((await getPendingAgentTurn(board().combat)).npcStrikeVocabulary ?? []).toEqual([]);
    expect(await biteThenOffer(board({ outcomes: ["failure"] }))).toEqual([]);
    expect(await biteThenOffer(board({ limb: "talon" }), "strike:talon:pc")).toEqual([]);
  });
  it("is not offered without an innate Dispel Magic or with nothing to dispel", async () => {
    expect(await biteThenOffer(board({ innate: false }))).toEqual([]);
    expect(await biteThenOffer(board({ effects: [] }))).toEqual([]);
  });
  it("reads as a deterministic summary", () => {
    const descriptor = { shape: "lastActionDispel", params: { spellSlug: "dispel-magic", limb: "jaws", tempHpMultiplier: 2 } };
    expect(describeStrikePlus(descriptor, ["Sera"])).toMatch(/jaws.*Dispel Magic.*Sera.*temp HP/);
  });
});

describe("Drain Magic: executing", () => {
  // The counteract d20 is the only Math.random the executor reads: 0.99 is a natural 20
  // (a success or better against DC 30), 0 a natural 1 (never counteracts).
  async function drain(w, face) {
    await biteThenOffer(w);
    const spy = vi.spyOn(Math, "random").mockReturnValue(face);
    try {
      await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:pc", "r");
    } finally {
      spy.mockRestore();
    }
  }

  it("on a counteract of rank R, deletes the effect and sets temp HP to 2R", async () => {
    const w = board();
    await drain(w, 0.99);
    expect(w.entry.cast).toHaveBeenCalledTimes(1);
    expect(w.pc.actor.itemTypes.effect[0].delete).toHaveBeenCalledTimes(1);
    expect(w.npc.actor.system.attributes.hp.temp).toBe(6);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 1 });
  });
  it("changes nothing on a failed counteract", async () => {
    const w = board();
    await drain(w, 0);
    expect(w.entry.cast).toHaveBeenCalledTimes(1);
    expect(w.pc.actor.itemTypes.effect[0].delete).not.toHaveBeenCalled();
    expect(w.npc.actor.update).not.toHaveBeenCalled();
  });
  it("never lowers higher existing temp HP", async () => {
    const w = board({ temp: 10 });
    await drain(w, 0.99);
    expect(w.npc.actor.system.attributes.hp.temp).toBe(10);
  });
});
