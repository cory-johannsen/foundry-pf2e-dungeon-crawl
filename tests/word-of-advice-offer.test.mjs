import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateWordTable, wordAllies, wordOfAdviceEntries, setWordTable, wordEntryFor } from "../scripts/word-of-advice.mjs";
import { wordSetup, realCore, wordItem, pf2eDistanceFeet, G } from "./helpers/word-of-advice-fixture.mjs";

// #2831 Task 1: who is offered Word of Advice. The Vizier dragon item is the real pf2e 8.7.2 one; the collaborators are the real leaf readers
// (combatantAllies, pf2eDistanceFeet, actorHasCondition, npcStrikeActions, isAbilityRecharged ...), run on a plain board and on the live
// shapes (a Collection of combatants and conditions, a prepared item with its use counter).
const { entries } = validateWordTable(JSON.parse(readFileSync(new URL("../data/npc-word-of-advice.json", import.meta.url), "utf8")));
const entryFor = (item) => wordEntryFor(item, entries);
beforeAll(() => setWordTable(entries));
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

const ids = (list) => list.map((c) => c.id);
const offer = (s, { actions = 3, core = realCore(s).core } = {}) => wordOfAdviceEntries(s.combat, s.dragon, s.item, entryFor(s.item), actions, core);
const eligible = (s, core = realCore(s).core) => wordAllies(s.combat, s.dragon, entryFor(s.item), core);

describe.each([[false], [true]])("who is eligible (live shape %s)", (live) => {
  it("an AI-controlled ally within 60 feet with a ready melee Strike is offered once, as one entry", () => {
    const s = wordSetup({ live });
    const out = offer(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ itemId: s.item.id, slug: "word-of-advice", name: "Word of Advice", family: "wordOfAdvice", cost: 1, targetId: "ally", affectedIds: ["ally"] });
    expect(out[0].summary).toBe("Word of Advice: ally Strides once and Strikes once, +2d6 fire on a hit");
    expect(out[0].traits).toEqual(["auditory", "linguistic", "mental", "occult"].filter((t) => out[0].traits.includes(t)));
  });
  it("the extra dice in the summary follow the tier", () => {
    expect(offer(wordSetup({ tier: "archdragon", live }))[0].summary).toMatch(/\+6d6 fire/);
    expect(offer(wordSetup({ tier: "ancient", live }))[0].summary).toMatch(/\+4d6 fire/);
    expect(offer(wordSetup({ tier: "adult", live }))[0].summary).toMatch(/\+3d6 fire/);
  });
  it("is not offered for the dragon itself, an enemy, a player-controlled ally, a defeated, Dying or Unconscious ally, or one without an actor", () => {
    const s = wordSetup({
      live,
      allies: [
        { id: "player", gx: 3, agent: false }, { id: "dead", gx: 3, defeated: true }, { id: "dying", gx: 3, conditions: ["dying"] },
        { id: "out", gx: 3, conditions: ["unconscious"] }, { id: "ghost", gx: 3, noActor: true }, { id: "ok", gx: 3 },
      ],
      foes: [{ id: "foe", gx: 4 }],
    });
    expect(ids(eligible(s))).toEqual(["ok"]);
    expect(offer(s).map((e) => e.targetId)).toEqual(["ok"]);
  });
  it("a prone or otherwise hampered ally is still offered (only Dying and Unconscious bar it)", () => {
    expect(ids(eligible(wordSetup({ live, allies: [{ id: "ally", gx: 3, conditions: ["prone", "frightened"] }] })))).toEqual(["ally"]);
  });
  it("a distance is measured in feet by the system's rule: 60 feet is offered, 65 is not", () => {
    const near = wordSetup({ live, allies: [{ id: "edge", gx: 12 }], foes: [{ id: "foe", gx: 13 }] });
    const far = wordSetup({ live, allies: [{ id: "far", gx: 13 }], foes: [{ id: "foe", gx: 14 }] });
    expect(pf2eDistanceFeet(near.dragon.token, near.allies[0].token, G, 5)).toBe(60);
    expect(pf2eDistanceFeet(far.dragon.token, far.allies[0].token, G, 5)).toBe(65);
    expect(ids(eligible(near))).toEqual(["edge"]);
    expect(ids(eligible(far))).toEqual([]);
  });
  it("an ally with no ready Strike (none, only a ranged one, or one that is not ready) is not offered", () => {
    expect(ids(eligible(wordSetup({ live, allies: [{ id: "a", gx: 3, strikes: [] }] })))).toEqual([]);
    expect(ids(eligible(wordSetup({ live, allies: [{ id: "a", gx: 3, rangedOnly: true }] })))).toEqual([]);
    const s = wordSetup({ live });
    s.strikes[0].ready = false;
    expect(ids(eligible(s))).toEqual([]);
  });
  it("an ally with no foe to act on is not offered (nothing would happen)", () => {
    expect(ids(eligible(wordSetup({ live, foes: [] })))).toEqual([]);
  });
  it("an ally with no Speed and no foe in reach is not offered; one with a foe in reach is", () => {
    expect(ids(eligible(wordSetup({ live, allies: [{ id: "a", gx: 3, speed: 0 }], foes: [{ id: "foe", gx: 8 }] })))).toEqual([]);
    expect(ids(eligible(wordSetup({ live, allies: [{ id: "a", gx: 3, speed: 0 }], foes: [{ id: "foe", gx: 4 }] })))).toEqual(["a"]);
  });
  it("allies are listed nearest-to-a-foe first, then by id", () => {
    const s = wordSetup({ live, allies: [{ id: "b", gx: 2 }, { id: "a", gx: 2 }, { id: "c", gx: 6 }], foes: [{ id: "foe", gx: 9 }] });
    expect(ids(eligible(s))).toEqual(["c", "a", "b"]);
  });
});

describe("what hides the whole entry", () => {
  it("is not offered with no action left", () => {
    expect(offer(wordSetup(), { actions: 0 })).toEqual([]);
    expect(offer(wordSetup(), { actions: 1 })).toHaveLength(1);
  });
  it("is not offered while the one-round recharge is set, and is offered again the next round", async () => {
    const s = wordSetup({ live: true });
    const { core } = realCore(s);
    await core.setAbilityRecharge(s.combat, "dragon", core.actionItemSlug(s.item), "1");
    expect(offer(s, { core })).toEqual([]);
    s.combat.round += 1;
    expect(offer(s, { core })).toHaveLength(1);
  });
  it("the use counter is irrelevant: a per-round zero still offers it (the system never restores a per-round counter)", () => {
    const s = wordSetup({ live: true });
    s.item.system.frequency.value = 0;
    expect(offer(s)).toHaveLength(1);
  });
  it("an item with no matching entry, and a throwing collaborator, offer nothing", () => {
    const s = wordSetup();
    expect(wordOfAdviceEntries(s.combat, s.dragon, s.item, null, 3, realCore(s).core)).toEqual([]);
    const { core } = realCore(s, { core: { combatantAllies: () => { throw new Error("boom"); } } });
    expect(offer(s, { core })).toEqual([]);
  });
  it("two Word of Advice items would each be offered under their own item id", () => {
    const s = wordSetup();
    const other = wordItem("young", { id: "woa2" });
    expect(wordOfAdviceEntries(s.combat, s.dragon, other, entryFor(other), 3, realCore(s).core)[0].itemId).toBe("woa2");
  });
});
