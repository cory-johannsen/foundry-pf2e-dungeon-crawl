// #2846 (live fix): Thrash failed live although PR #2860's tests passed, because they built an `npc` actor by hand and primed the table
// with setAreaDegreeTable. This file runs the REAL pf2e 8.7.2 Zogototaru (a `hazard` actor) and its REAL Thrash and Roar items through the
// real entry points: getPendingAgentTurn (offer) and applyAgentDecision (execution), the table loaded by the module's own fetch.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setAreaDegreeTable } from "../scripts/npc-area-degree.mjs";
import { thrashSetup, pending, thrashPick, packItem, realAction, ZOGOTOTARU, THRASH_HASH } from "./helpers/area-degree-fixture.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-area-degree-abilities": load("data/npc-area-degree-abilities.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setAreaDegreeTable(null));
afterEach(() => { setAreaDegreeTable(null); vi.restoreAllMocks(); });

const thrash = (p) => p.npcSelfVocabulary.filter((e) => e.family === "areaDegree");
const decide = (s, entry) => api.applyAgentDecision(s.combat, "zog", `npcSelf:${entry.itemId}:${entry.targetId}`, "r");

describe("the fixture is the real pack item", () => {
  it("Zogototaru is a hazard in the pack and Thrash still hashes to the table pin", () => {
    expect(ZOGOTOTARU.type).toBe("hazard");
    expect(descriptionHash(packItem("Thrash").system.description.value)).toBe(THRASH_HASH);
  });
});

describe.each([["hazard"], ["npc"]])("the real turn builder offers Thrash to a %s actor", (actorType) => {
  describe.each([[false], [true]])("(live shape %s)", (live) => {
    const setup = (o = {}) => thrashSetup({ live, actorType, ...o });
    it("offers one Thrash entry that names both creatures in the cone", async () => {
      const entries = thrash(await pending(api, setup()));
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ type: "npcSelf", family: "areaDegree", name: "Thrash", cost: 1 });
      expect([...entries[0].affectedIds].sort()).toEqual(["e1", "e2"]);
    });
    it("is not offered with nobody in reach, with a changed text, or with no ally-free placement", async () => {
      expect(thrash(await pending(api, setup({ foes: [{ id: "far", gx: 12 }] })))).toEqual([]);
      expect(thrash(await pending(api, setup({ item: (i) => { i.system.description.value += "<p>Extra.</p>"; } })))).toEqual([]);
      expect(thrash(await pending(api, setup({ foes: [{ id: "e1", gx: 2 }], allies: [{ id: "friend", gx: 3 }] })))).toEqual([]);
    });
    it("Roar is still offered next to it (a breath cone), so the builder runs for this actor", async () => {
      const p = await pending(api, setup());
      expect(p.candidates.map((c) => c.id)).toContain("breathWeapon:roar:opponent:e1");
    });
    it("a chosen Thrash executes: every creature in the cone rolls Reflex and takes its degree", async () => {
      const s = setup();
      s.state.degrees = { e1: 1, e2: 0 };
      const [entry] = thrash(await pending(api, s, thrashPick()));
      await decide(s, entry);
      expect(s.state.damage).toEqual([
        { id: "e1", formula: "(4d6)[fire],(4d6)[bludgeoning]" },
        { id: "e2", formula: "(6d6)[fire],(6d6)[bludgeoning]" },
      ]);
      expect(s.who("e1").actor.getCondition("clumsy").value).toBe(1);
      expect(s.item.toMessage).toHaveBeenCalledTimes(1);
    });
  });
});

describe.each([[false], [true]])("who the npcSelf builder serves (live shape %s)", (live) => {
  it("a hazard is offered only its reviewed area-degree item, never the rest of its actions (Roar is a breath, not an npcSelf entry)", async () => {
    const s = thrashSetup({ live, actorType: "hazard" });
    const entries = (await pending(api, s)).npcSelfVocabulary;
    expect(entries.map((e) => e.name)).toEqual(["Thrash"]);
  });
  it("a hazard is not offered another self ability on it (Fiendish Healing is offered to a hurt npc, not to a hurt hazard)", async () => {
    const hurt = (actorType) => {
      const s = thrashSetup({ live, actorType, extraActions: [realAction("pathfinder-monster-core/imp.json", "Fiendish Healing")] });
      s.zog.actor.system.attributes.hp.value = 100;
      return pending(api, s).then((p) => p.npcSelfVocabulary.map((e) => e.name));
    };
    expect(await hurt("npc")).toContain("Fiendish Healing"); // the control: the same item on an npc is offered
    expect(await hurt("hazard")).toEqual(["Thrash"]);
  });
  it("an actor that is neither npc nor hazard (a character) is offered nothing", async () => {
    const s = thrashSetup({ live, actorType: "character" });
    expect((await pending(api, s)).npcSelfVocabulary).toEqual([]);
  });
  it("a hazard whose Thrash text changed is offered nothing", async () => {
    const s = thrashSetup({ live, actorType: "hazard", item: (i) => { i.system.description.value = i.system.description.value.replace("dc:29", "dc:28"); } });
    expect((await pending(api, s)).npcSelfVocabulary).toEqual([]);
  });
});
