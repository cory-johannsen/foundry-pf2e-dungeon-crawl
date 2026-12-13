import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyInitiativeReactions, ANCHORITE_FLAG } from "../scripts/npc-ambush.mjs";
import { warningHootAtInitiative } from "../scripts/dungeon-combat.mjs";
import { reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import {
  validateInitiativeActionsTable,
  setInitiativeActionsTable,
  HOOT_FLAG,
  planHoot,
  useWarningHoot,
} from "../scripts/npc-initiative-actions.mjs";

// #2051 Task 3: Warning Hoot, run from applyInitiativeReactions after every total is set. Cases run the REAL pack
// items of the two owl stat blocks (tests/fixtures/npc-initiative-actions-slice.json, pf2e 8.7.2). Live shapes:
// combat.combatants is a Collection (filter() returns an Array), combatant.initiative is a number (null before a
// roll), combatant.flags.pf2e.initiativeStatistic is "perception" / "stealth" (pf2e Combat#setMultipleInitiatives
// writes it), combat.getFlag returns the stored Array, and Combat#setInitiative(id, value, statistic) is what
// sets a total (without a statistic it resets it to the actor's default).
const MOD = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: slice } = load("tests/fixtures/npc-initiative-actions-slice.json");
const { entries: table } = validateInitiativeActionsTable(load("data/npc-initiative-actions.json"));
const owlEntries = slice.filter((e) => e.item.name === "Warning Hoot");

class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
  filter(fn) {
    return Array.from(this.values()).filter(fn);
  }
}
const liveItem = (i) => ({ id: i._id, name: i.name, type: i.type, system: structuredClone(i.system), flags: {} });
const owlOf = (e, id, over = {}) => ({
  id: `cb-${id}`,
  name: `${e.actor} ${id}`,
  isDefeated: false,
  initiative: 12,
  token: { id: `tok-${id}`, disposition: -1 },
  flags: { pf2e: { initiativeStatistic: "perception" } },
  actor: { id, uuid: `Actor.${id}`, type: "npc", system: { initiative: { statistic: "perception" } }, items: new Collection([[e.item._id, liveItem(e.item)]]) },
  ...over,
});
const ally = (id, initiative, over = {}) => ({
  id: `cb-${id}`,
  name: id,
  isDefeated: false,
  initiative,
  token: { id: `tok-${id}`, disposition: -1 },
  flags: { pf2e: { initiativeStatistic: "perception" } },
  actor: { id, uuid: `Actor.${id}`, type: "npc", system: { initiative: { statistic: "perception" } }, items: new Collection() },
  ...over,
});
const foe = (id, initiative) => ({ ...ally(id, initiative), token: { id: `tok-${id}`, disposition: 1 }, actor: { id, type: "character", items: new Collection() } });

function makeCombat(combatants, flags = {}) {
  const store = { ...flags };
  const combat = {
    id: "cbt1",
    combatants: new Collection(combatants.map((c) => [c.id, c])),
    getFlag: vi.fn((m, k) => store[`${m}.${k}`]),
    setFlag: vi.fn(async (m, k, v) => { store[`${m}.${k}`] = v; }),
    unsetFlag: vi.fn(async () => {}),
    setInitiative: vi.fn(async (id, value, statistic) => { combat.combatants.get(id).initiative = value; combat.lastStatistic = statistic; }),
    store,
  };
  return combat;
}
const withOwlStep = (combat) => ({ warningHoot: (c) => warningHootAtInitiative(combat, c) });

beforeEach(() => {
  setInitiativeActionsTable(table);
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.foundry = { utils: { escapeHTML: (v) => String(v) } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
});

describe("planHoot (pure)", () => {
  const owl = { id: "o" };
  const allies = [ally("a", 10), ally("b", 14), { ...ally("o2", 9), id: "o" }];
  const base = { owl, allies, anchoriteIds: [], hootedIds: [], statistic: "perception" };
  it("gives each ally but the owl +1 circumstance when the owl rolled Perception", () => {
    const r = planHoot(base);
    expect(r.bonuses).toEqual([{ id: "cb-a", bonus: 1 }, { id: "cb-b", bonus: 1 }]);
    expect(r.skipped).toEqual([]);
  });
  it("triggers on Perception or Survival (the item's own words) and on nothing else", () => {
    expect(planHoot({ ...base, statistic: "survival" }).bonuses).toHaveLength(2);
    for (const s of ["stealth", "athletics", null, undefined]) expect(planHoot({ ...base, statistic: s }).bonuses, String(s)).toEqual([]);
  });
  it("an ally with the anchorite's +4 keeps the larger circumstance bonus (live Array flag), one already hooted gets nothing more", () => {
    const r = planHoot({ ...base, anchoriteIds: ["cb-a"], hootedIds: ["cb-b"] });
    expect(r.bonuses).toEqual([]);
    expect(r.skipped).toEqual([{ id: "cb-a", reason: "larger-circumstance" }, { id: "cb-b", reason: "already-hooted" }]);
  });
  it("accepts Sets and missing lists, skips an ally that has not rolled or is defeated", () => {
    const r = planHoot({ owl, allies: [ally("a", null), ally("b", 5, { isDefeated: true }), ally("c", 0), ally("d", NaN)], anchoriteIds: new Set(), hootedIds: undefined, statistic: "perception" });
    expect(r.bonuses).toEqual([{ id: "cb-c", bonus: 1 }]);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(["defeated", "not-rolled", "not-rolled"]);
  });
});

describe("useWarningHoot (stubbed deps)", () => {
  const item = liveItem(owlEntries[0].item);
  const setup = (over = {}) => {
    const o = owlOf(owlEntries[0], "o1");
    const a = ally("a", 10);
    const b = ally("b", 14);
    const state = { hooted: [] };
    const deps = {
      statistic: () => "perception",
      allies: () => [a, b],
      anchoriteIds: () => [],
      hootedIds: () => state.hooted,
      setInitiative: vi.fn(async (c, value) => { c.initiative = value; }),
      recordHooted: vi.fn(async (ids) => { state.hooted = ids; }),
      chat: vi.fn(async () => {}),
      esc: (s) => s,
      ...over,
    };
    return { o, a, b, deps, state };
  };
  it("sets each ally to current + 1, records them on the flag and posts one public line", async () => {
    const { o, a, b, deps } = setup();
    const r = await useWarningHoot(o, item, deps);
    expect(r).toEqual({ hooted: true, ids: ["cb-a", "cb-b"] });
    expect([a.initiative, b.initiative]).toEqual([11, 15]);
    expect(deps.recordHooted).toHaveBeenCalledWith(["cb-a", "cb-b"]);
    expect(deps.chat).toHaveBeenCalledTimes(1);
    const html = deps.chat.mock.calls[0][0];
    expect(html).toContain(o.name);
    expect(html).toMatch(/\+1 circumstance/);
    expect(html).toContain("a");
  });
  it("adds to the ids already on the flag", async () => {
    const { o, deps, state } = setup();
    state.hooted = ["cb-z"];
    await useWarningHoot(o, item, deps);
    expect(deps.recordHooted).toHaveBeenCalledWith(["cb-z", "cb-a", "cb-b"]);
  });
  it("a Stealth owl does nothing: no roll change, no flag, no chat", async () => {
    const { o, a, deps } = setup({ statistic: () => "stealth" });
    expect(await useWarningHoot(o, item, deps)).toEqual({ hooted: false });
    expect(a.initiative).toBe(10);
    expect(deps.recordHooted).not.toHaveBeenCalled();
    expect(deps.chat).not.toHaveBeenCalled();
  });
  it("one ally whose setInitiative throws does not stop the next, and is not recorded", async () => {
    const { o, a, b, deps } = setup({ setInitiative: vi.fn(async (c, v) => { if (c.id === "cb-a") throw new Error("boom"); c.initiative = v; }) });
    const r = await useWarningHoot(o, item, deps);
    expect(r).toEqual({ hooted: true, ids: ["cb-b"] });
    expect([a.initiative, b.initiative]).toEqual([10, 15]);
    expect(deps.recordHooted).toHaveBeenCalledWith(["cb-b"]);
  });
  it("a throwing dep never escapes", async () => {
    const { o, deps } = setup({ allies: () => { throw new Error("no allies"); } });
    expect(await useWarningHoot(o, item, deps)).toEqual({ hooted: false });
    expect(console.error).toHaveBeenCalled();
  });
  it("nothing to hoot (every ally skipped) posts nothing", async () => {
    const { o, deps } = setup({ anchoriteIds: () => ["cb-a", "cb-b"] });
    expect(await useWarningHoot(o, item, deps)).toEqual({ hooted: false });
    expect(deps.chat).not.toHaveBeenCalled();
  });
});

describe("the real owl items through applyInitiativeReactions (the dungeon-combat wiring)", () => {
  it("the real items (both stat blocks) are not in-turn abilities: no reaction lookup, no self-parse", () => {
    expect(owlEntries).toHaveLength(2);
    for (const e of owlEntries) {
      expect(reactionItemsFor(owlOf(e, "x").actor).filter((f) => f.item.name === "Warning Hoot"), e.actor).toHaveLength(0);
      expect(parseSelfAbility(e.item), e.actor).toBeNull();
    }
  });
  for (const e of owlEntries) {
    it(`${e.actor}: allies +1 via combat.setInitiative keeping their statistic; the owl and the opponents unchanged; the flag records them`, async () => {
      const owl = owlOf(e, "o1");
      const g1 = ally("g1", 10);
      const g2 = ally("g2", 17, { flags: { pf2e: { initiativeStatistic: "stealth" } } });
      const pc = foe("pc1", 12);
      const combat = makeCombat([owl, g1, g2, pc]);
      const result = await applyInitiativeReactions(combat, [owl, g1, g2], { partyIds: new Set(["pc1"]), ...withOwlStep(combat) });
      expect(result.hoots).toEqual([owl.id]);
      expect([owl.initiative, g1.initiative, g2.initiative, pc.initiative]).toEqual([12, 11, 18, 12]);
      expect(combat.setInitiative).toHaveBeenCalledWith("cb-g2", 18, "stealth"); // not reset to the actor's default
      expect(combat.setInitiative).toHaveBeenCalledWith("cb-g1", 11, "perception");
      expect(combat.setInitiative).toHaveBeenCalledTimes(2);
      expect(combat.store[`${MOD}.${HOOT_FLAG}`]).toEqual(["cb-g1", "cb-g2"]);
      expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });
  }
  it("an owl that rolled Stealth hoots nothing", async () => {
    const owl = owlOf(owlEntries[0], "o1", { flags: { pf2e: { initiativeStatistic: "stealth" } } });
    const g1 = ally("g1", 10);
    const combat = makeCombat([owl, g1]);
    const result = await applyInitiativeReactions(combat, [owl, g1], { ...withOwlStep(combat) });
    expect(result.hoots).toEqual([]);
    expect(g1.initiative).toBe(10);
    expect(combat.setInitiative).not.toHaveBeenCalled();
  });
  it("falls back to the actor's own initiative statistic when the combatant flag is unset", async () => {
    const owl = owlOf(owlEntries[0], "o1", { flags: { pf2e: { initiativeStatistic: null } } });
    const g1 = ally("g1", 10);
    const combat = makeCombat([owl, g1]);
    await applyInitiativeReactions(combat, [owl, g1], { ...withOwlStep(combat) });
    expect(g1.initiative).toBe(11);
  });
  it("the anchorite's +4 is not stacked: it keeps 14, a plain ally gets 11 (the real anchorite step runs first)", async () => {
    const owl = owlOf(owlEntries[0], "o1");
    const anchorite = ally("an", 10);
    anchorite.actor.items = new Collection([["i1", { id: "i1", name: "All This Has Happened Before", type: "action", system: { actionType: { value: "reaction" }, frequency: { value: 1, max: 1 } }, update: vi.fn(async () => {}) }]]);
    const g1 = ally("g1", 10);
    const combat = makeCombat([owl, anchorite, g1]);
    const result = await applyInitiativeReactions(combat, [owl, anchorite, g1], { ...withOwlStep(combat) });
    expect(result.anchorites).toEqual(["cb-an"]);
    expect([anchorite.initiative, g1.initiative]).toEqual([14, 11]);
    expect(combat.store[`${MOD}.${ANCHORITE_FLAG}`]).toEqual(["cb-an"]);
    expect(combat.store[`${MOD}.${HOOT_FLAG}`]).toEqual(["cb-g1"]);
  });
  it("two owls: each ally gets +1 once, each owl +1 from the other; a second pass in the same combat adds nothing", async () => {
    const o1 = owlOf(owlEntries[0], "o1");
    const o2 = owlOf(owlEntries[1], "o2", { initiative: 8 });
    const g1 = ally("g1", 10);
    const combat = makeCombat([o1, o2, g1]);
    await applyInitiativeReactions(combat, [o1, o2, g1], { ...withOwlStep(combat) });
    expect([o1.initiative, o2.initiative, g1.initiative]).toEqual([13, 9, 11]);
    await applyInitiativeReactions(combat, [o1, o2, g1], { ...withOwlStep(combat) });
    expect([o1.initiative, o2.initiative, g1.initiative]).toEqual([13, 9, 11]);
  });
  it("a party-side owl and a changed text hoot nothing", async () => {
    const party = owlOf(owlEntries[0], "o1");
    const changed = owlOf(owlEntries[1], "o2");
    Array.from(changed.actor.items)[0].system.description.value += "<p>changed</p>";
    const g1 = ally("g1", 10);
    const combat = makeCombat([party, changed, g1]);
    await applyInitiativeReactions(combat, [party, changed, g1], { partyIds: new Set(["o1"]), ...withOwlStep(combat) });
    expect(g1.initiative).toBe(10);
  });
  it("an ally that has not rolled (initiative null) is left alone", async () => {
    const owl = owlOf(owlEntries[0], "o1");
    const g1 = ally("g1", null);
    const combat = makeCombat([owl, g1]);
    await applyInitiativeReactions(combat, [owl, g1], { ...withOwlStep(combat) });
    expect(g1.initiative).toBeNull();
    expect(combat.setInitiative).not.toHaveBeenCalled();
  });
  it("a setInitiative failure for one ally leaves the others hooted and combat start intact", async () => {
    const owl = owlOf(owlEntries[0], "o1");
    const g1 = ally("g1", 10);
    const g2 = ally("g2", 10);
    const combat = makeCombat([owl, g1, g2]);
    const real = combat.setInitiative;
    combat.setInitiative = vi.fn(async (id, ...rest) => { if (id === "cb-g1") throw new Error("boom"); return real(id, ...rest); });
    const result = await applyInitiativeReactions(combat, [owl, g1, g2], { ...withOwlStep(combat) });
    expect(result.hoots).toEqual([owl.id]);
    expect([g1.initiative, g2.initiative]).toEqual([10, 11]);
  });
  it("without the dep nothing changes and result.hoots is empty", async () => {
    const owl = owlOf(owlEntries[0], "o1");
    const g1 = ally("g1", 10);
    const result = await applyInitiativeReactions(makeCombat([owl, g1]), [owl, g1], {});
    expect(result.hoots).toEqual([]);
  });
});
